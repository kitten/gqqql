import { createFetchHandler } from '../fetch';
// @ref LLP 0018#adapter
import { buildTestSchema } from '../../../../verification/helpers/schema';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { createRunner } from '../runner';

const endpoint = 'https://example.test/graphql';
const legacy = 'application/json';
const encoder = new TextEncoder();
const schema = buildTestSchema('type Query { greeting: String! }');
const greetingPayload = JSON.stringify({ query: '{ greeting }' });
const greetingBytes = encoder.encode(greetingPayload);
const socketAddress = { address: '127.0.0.1', family: 'IPv4', port: 1234 };
const defaultMaxBodyBytes = 25;

type HostFetchHandler = (request: Request, host?: unknown) => Promise<Response>;
type HeaderSource = HeadersInit | (() => HeadersInit);

function invoke(run: HostFetchHandler, request: Request, host?: unknown): Promise<Response> {
  return host === undefined ? run(request) : (run as HostFetchHandler)(request, host);
}

function createGreetingRunner(http: { maxBodyBytes: number; maxRequestTargetBytes?: number }) {
  return createFetchHandler(
    createRunner<unknown, unknown>({ schema, root: { greeting: 'Hello' } }),
    { http },
  );
}

function trackedStream(chunks: readonly Uint8Array[]) {
  let index = 0;
  let pulls = 0;
  let cancelled = false;
  const body = new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        pulls++;
        if (index < chunks.length) {
          controller.enqueue(chunks[index++]);
        } else {
          controller.close();
        }
      },
      cancel() {
        cancelled = true;
      },
    },
    { highWaterMark: 0 },
  );
  return {
    body,
    get pulls() {
      return pulls;
    },
    get cancelled() {
      return cancelled;
    },
  };
}

function streamRequest(
  chunks: readonly Uint8Array[],
  options?: { url?: string; method?: string; headers?: HeadersInit },
) {
  const tracked = trackedStream(chunks);
  const request = new Request(options?.url ?? endpoint, {
    method: options?.method ?? 'POST',
    headers: options?.headers ?? { 'Content-Type': legacy },
    body: tracked.body,
    duplex: 'half',
  } as RequestInit);
  return { request, tracked };
}

function oversizedChunks(maxBodyBytes: number) {
  const first = Math.floor(maxBodyBytes / 2);
  const second = maxBodyBytes - first + 1;
  return [
    new Uint8Array(first).fill(0x61),
    new Uint8Array(second).fill(0x62),
    new Uint8Array(16).fill(0x63),
  ];
}

function duplicateContentLength(value: string) {
  const headers = new Headers({ 'Content-Type': legacy });
  headers.append('Content-Length', value);
  headers.append('Content-Length', value);
  expect(headers.get('content-length')).toBe(`${value}, ${value}`);
  return headers;
}

function resolveHeaders(headers?: HeaderSource): HeadersInit | undefined {
  return typeof headers === 'function' ? headers() : headers;
}

function bunServer(
  tag = 'HTTPServer',
  requestIP: (request: Request) => unknown = () => socketAddress,
) {
  return { [Symbol.toStringTag]: tag, requestIP };
}

function forbidBodyAccess(request: Request) {
  const getter = vi.fn(() => {
    throw new Error('request.body should not be accessed');
  });
  Object.defineProperty(request, 'body', { configurable: true, get: getter });
  return getter;
}

async function expectEarly413(
  run: HostFetchHandler,
  options?: {
    url?: string;
    method?: string;
    headers?: HeadersInit;
    host?: unknown;
  },
) {
  const { request, tracked } = streamRequest(oversizedChunks(defaultMaxBodyBytes), options);
  const response = await invoke(run, request, options?.host);
  expect(response.status).toBe(413);
  expect(tracked.cancelled).toBe(true);
  expect(tracked.pulls).toBe(2);
}

describe('Web Fetch body limits', () => {
  test('accepts a buffered POST body at exact maxBodyBytes and rejects one byte over with 413', async () => {
    const exact = createGreetingRunner({ maxBodyBytes: greetingBytes.byteLength });
    const ok = await exact(
      new Request(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': legacy },
        body: greetingPayload,
      }),
    );
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ data: { greeting: 'Hello' } });

    const tight = createGreetingRunner({ maxBodyBytes: greetingBytes.byteLength - 1 });
    const tooLarge = await tight(
      new Request(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': legacy },
        body: greetingPayload,
      }),
    );
    expect(tooLarge.status).toBe(413);
    expect(await tooLarge.text()).toBe('The request body is too large.');
  });

  test('accepts a multi-chunk streaming POST body without Content-Length at exact maxBodyBytes', async () => {
    const run = createGreetingRunner({ maxBodyBytes: greetingBytes.byteLength });
    const chunks = [
      greetingBytes.subarray(0, 8),
      greetingBytes.subarray(8, 16),
      greetingBytes.subarray(16),
    ];
    const { request, tracked } = streamRequest(chunks);
    const response = await run(request);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ data: { greeting: 'Hello' } });
    expect(tracked.cancelled).toBe(false);
    expect(tracked.pulls).toBe(chunks.length + 1);
  });

  test.each<{
    label: string;
    url?: string;
    method?: string;
    headers?: HeaderSource;
    host?: unknown;
    maxRequestTargetBytes?: number;
    assertBefore?: () => void;
  }>([
    { label: 'streaming POST without Content-Length' },
    {
      label: 'POST stream with dishonest Content-Length',
      headers: { 'Content-Type': legacy, 'Content-Length': '10' },
    },
    {
      label: 'PUT stream with dishonest Content-Length before 405',
      method: 'PUT',
      headers: { 'Content-Type': legacy, 'Content-Length': '10' },
    },
    {
      label: 'dishonest Content-Length before 415 invalid Content-Type',
      headers: { 'Content-Type': 'text/plain', 'Content-Length': '10' },
    },
    {
      label: 'dishonest Content-Length before 406 invalid Accept',
      headers: { 'Content-Type': legacy, Accept: 'text/plain', 'Content-Length': '10' },
    },
    {
      label: 'dishonest Content-Length before 414 oversized URL',
      url: endpoint + '/' + 'a'.repeat(64),
      headers: { 'Content-Type': legacy, 'Content-Length': '10' },
      maxRequestTargetBytes: 32,
    },
    {
      label: 'duplicate Content-Length headers',
      headers: () => duplicateContentLength('8'),
    },
    {
      label: 'spoofed Bun server host when globalThis.Bun is absent',
      headers: { 'Content-Type': legacy, 'Content-Length': '10' },
      host: bunServer('HTTPServer'),
      assertBefore: () => expect((globalThis as { Bun?: unknown }).Bun).toBeUndefined(),
    },
  ])(
    'rejects $label with 413 and cancels early',
    async ({ url, method, headers, host, maxRequestTargetBytes, assertBefore }) => {
      assertBefore?.();
      const run = createGreetingRunner({
        maxBodyBytes: defaultMaxBodyBytes,
        maxRequestTargetBytes,
      });
      await expectEarly413(run, { url, method, headers: resolveHeaders(headers), host });
    },
  );

  test('returns 400 on invalid UTF-8 bodies', async () => {
    const run = createGreetingRunner({ maxBodyBytes: 64 });
    const buffered = await run(
      new Request(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': legacy },
        body: Uint8Array.of(0xc3, 0x28),
      }),
    );
    expect(buffered.status).toBe(400);

    const { request } = streamRequest([Uint8Array.of(0x7b, 0xc3), Uint8Array.of(0x28, 0x7d)]);
    const streamed = await run(request);
    expect(streamed.status).toBe(400);
  });
});

describe('Bun fixed-frame fast path', () => {
  const defaultBunHeaders = { 'Content-Type': legacy, 'Content-Length': '20' };

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  async function loadBunRunner(options?: {
    maxBodyBytes?: number;
    maxRequestTargetBytes?: number;
  }) {
    vi.stubGlobal('Bun', {});
    vi.resetModules();
    const { createRunner: createBunRunner } = await import('../runner');
    return createFetchHandler(
      createBunRunner<unknown, unknown>({
        schema,
        root: { greeting: 'Hello' },
      }),
      {
        http: {
          maxBodyBytes: options?.maxBodyBytes ?? defaultMaxBodyBytes,
          maxRequestTargetBytes: options?.maxRequestTargetBytes,
        },
      },
    );
  }

  test.each(['HTTPServer', 'HTTPSServer', 'DebugHTTPServer', 'DebugHTTPSServer'])(
    'reads proven Bun %s wire requests via arrayBuffer without accessing request.body',
    async tag => {
      const run = await loadBunRunner({ maxBodyBytes: greetingBytes.byteLength });
      const request = new Request(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': legacy,
          'Content-Length': String(greetingBytes.byteLength),
        },
        body: greetingPayload,
      });
      const bodyGetter = forbidBodyAccess(request);
      const arrayBufferSpy = vi.spyOn(request, 'arrayBuffer');
      const requestIP = vi.fn(() => socketAddress);

      const response = await invoke(run, request, bunServer(tag, requestIP));
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ data: { greeting: 'Hello' } });
      expect(bodyGetter).not.toHaveBeenCalled();
      expect(arrayBufferSpy).toHaveBeenCalledTimes(1);
      expect(requestIP).toHaveBeenCalledWith(request);
    },
  );

  test('rejects with 413 as defense-in-depth if arrayBuffer resolves past maxBodyBytes', async () => {
    const run = await loadBunRunner({ maxBodyBytes: defaultMaxBodyBytes });
    const oversizedBody = JSON.stringify({ query: '{ greeting }', extra: 'x'.repeat(32) });
    const request = new Request(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': legacy, 'Content-Length': '10' },
      body: oversizedBody,
    });
    const bodyGetter = forbidBodyAccess(request);
    const arrayBufferSpy = vi.spyOn(request, 'arrayBuffer');

    const response = await invoke(run, request, bunServer('HTTPServer'));
    expect(response.status).toBe(413);
    expect(bodyGetter).not.toHaveBeenCalled();
    expect(arrayBufferSpy).toHaveBeenCalledTimes(1);
  });

  test.each<{
    label: string;
    method: string;
    url: string;
    headers: Record<string, string>;
    expectedStatus: number;
  }>([
    {
      label: 'PUT 405',
      method: 'PUT',
      url: endpoint,
      headers: { 'Content-Type': legacy },
      expectedStatus: 405,
    },
    {
      label: 'POST 415 invalid Content-Type',
      method: 'POST',
      url: endpoint,
      headers: { 'Content-Type': 'text/plain' },
      expectedStatus: 415,
    },
    {
      label: 'POST 406 invalid Accept',
      method: 'POST',
      url: endpoint,
      headers: { 'Content-Type': legacy, Accept: 'text/plain' },
      expectedStatus: 406,
    },
    {
      label: 'POST 414 oversized URL',
      method: 'POST',
      url: endpoint + '/' + 'a'.repeat(64),
      headers: { 'Content-Type': legacy },
      expectedStatus: 414,
    },
  ])(
    'skips request.body for fixed-framed $label within limit and still rejects over-limit with 413',
    async ({ method, url, headers, expectedStatus }) => {
      const run = await loadBunRunner({
        maxBodyBytes: defaultMaxBodyBytes,
        maxRequestTargetBytes: 32,
      });
      const host = bunServer('HTTPServer');

      const withinLimit = new Request(url, {
        method,
        headers: { ...headers, 'Content-Length': '10' },
        body: '0123456789',
      });
      const withinBodyGetter = forbidBodyAccess(withinLimit);
      const rejected = await invoke(run, withinLimit, host);
      expect(rejected.status).toBe(expectedStatus);
      expect(withinBodyGetter).not.toHaveBeenCalled();

      const overLimit = new Request(url, {
        method,
        headers: { ...headers, 'Content-Length': '26' },
        body: 'x'.repeat(26),
      });
      const overBodyGetter = forbidBodyAccess(overLimit);
      const tooLarge = await invoke(run, overLimit, host);
      expect(tooLarge.status).toBe(413);
      expect(overBodyGetter).not.toHaveBeenCalled();
    },
  );

  test.each<{
    label: string;
    headers?: HeaderSource;
    host?: unknown;
  }>([
    { label: 'missing Content-Length', headers: { 'Content-Type': legacy } },
    {
      label: 'Transfer-Encoding alongside Content-Length',
      headers: { ...defaultBunHeaders, 'Transfer-Encoding': 'chunked' },
    },
    { label: 'duplicate Content-Length headers', headers: () => duplicateContentLength('20') },
    {
      label: 'non-canonical Content-Length +20',
      headers: { 'Content-Type': legacy, 'Content-Length': '+20' },
    },
    {
      label: 'non-canonical Content-Length 00000000000000020',
      headers: { 'Content-Type': legacy, 'Content-Length': '00000000000000020' },
    },
    { label: 'host.requestIP returning null', host: bunServer('HTTPServer', () => null) },
    {
      label: 'host.requestIP throwing',
      host: bunServer('HTTPServer', () => {
        throw new TypeError('invalid request');
      }),
    },
    {
      label: 'host throwing on property access',
      host: new Proxy(
        {},
        {
          get() {
            throw new TypeError('blocked');
          },
        },
      ),
    },
    { label: 'unrecognized host tag', host: bunServer('Env') },
    { label: 'omitted host', host: undefined },
  ])('falls back to bounded stream reading on $label', async row => {
    const run = await loadBunRunner({ maxBodyBytes: defaultMaxBodyBytes });
    await expectEarly413(run, {
      headers: resolveHeaders(row.headers) ?? defaultBunHeaders,
      host: 'host' in row ? row.host : bunServer('HTTPServer'),
    });
  });

  test.each<{
    label: string;
    host: unknown;
  }>([
    {
      label: 'Symbol.toStringTag access',
      host: new Proxy(
        {},
        {
          get() {
            throw new TypeError('blocked');
          },
        },
      ),
    },
    {
      label: 'requestIP getter access',
      host: {
        [Symbol.toStringTag]: 'HTTPServer',
        get requestIP() {
          throw new TypeError('blocked');
        },
      },
    },
  ])('falls back to bounded stream reading when host throws on $label', async ({ host }) => {
    const run = await loadBunRunner({ maxBodyBytes: greetingBytes.byteLength });
    const post = streamRequest([greetingBytes], {
      headers: {
        'Content-Type': legacy,
        'Content-Length': String(greetingBytes.byteLength),
      },
    });
    const arrayBufferSpy = vi.spyOn(post.request, 'arrayBuffer');
    const ok = await invoke(run, post.request, host);
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ data: { greeting: 'Hello' } });
    expect(arrayBufferSpy).not.toHaveBeenCalled();
    expect(post.tracked.cancelled).toBe(false);
    expect(post.tracked.pulls).toBe(2);

    const put = streamRequest([encoder.encode('0123456789')], {
      method: 'PUT',
      headers: { 'Content-Type': legacy, 'Content-Length': '10' },
    });
    const rejected = await invoke(run, put.request, host);
    expect(rejected.status).toBe(405);
    expect(put.tracked.cancelled).toBe(false);
    expect(put.tracked.pulls).toBe(2);
  });
});
