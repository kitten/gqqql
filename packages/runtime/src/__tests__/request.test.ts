// @ref LLP 0018#adapter
import { buildTestSchema } from '../../../../verification/helpers/schema';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { createRunner, type Runner } from '../runner';

const endpoint = 'https://example.test/graphql';
const legacy = 'application/json';
const encoder = new TextEncoder();
const schema = buildTestSchema('type Query { greeting: String! }');
const greetingPayload = JSON.stringify({ query: '{ greeting }' });
const greetingBytes = encoder.encode(greetingPayload);
const socketAddress = { address: '127.0.0.1', family: 'IPv4', port: 1234 };

type HostFetchHandler = (request: Request, host?: unknown) => Promise<Response>;

function invoke(run: Runner, request: Request, host?: unknown): Promise<Response> {
  return (run as HostFetchHandler)(request, host);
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
  options?: {
    url?: string;
    method?: string;
    headers?: HeadersInit;
  },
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

function bunServer(
  tag = 'HTTPServer',
  requestIP: (request: Request) => unknown = () => socketAddress,
) {
  return {
    [Symbol.toStringTag]: tag,
    requestIP,
  };
}

function forbidBodyAccess(request: Request) {
  const getter = vi.fn(() => {
    throw new Error('request.body should not be accessed');
  });
  Object.defineProperty(request, 'body', { configurable: true, get: getter });
  return getter;
}

describe('Web Fetch body limits', () => {
  test('accepts a buffered POST body at exact maxBodyBytes and rejects one byte over with 413', async () => {
    const exact = createRunner({
      schema,
      root: { greeting: 'Hello' },
      security: { http: { maxBodyBytes: greetingBytes.byteLength } },
    });
    const ok = await exact(
      new Request(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': legacy },
        body: greetingPayload,
      }),
    );
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ data: { greeting: 'Hello' } });

    const tight = createRunner({
      schema,
      root: { greeting: 'Hello' },
      security: { http: { maxBodyBytes: greetingBytes.byteLength - 1 } },
    });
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
    const run = createRunner({
      schema,
      root: { greeting: 'Hello' },
      security: { http: { maxBodyBytes: greetingBytes.byteLength } },
    });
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

  test('rejects a multi-chunk streaming POST body without Content-Length one byte over maxBodyBytes and cancels early', async () => {
    const maxBodyBytes = 25;
    const run = createRunner({
      schema,
      root: { greeting: 'Hello' },
      security: { http: { maxBodyBytes } },
    });
    const { request, tracked } = streamRequest(oversizedChunks(maxBodyBytes));
    const response = await run(request);
    expect(response.status).toBe(413);
    expect(tracked.cancelled).toBe(true);
    expect(tracked.pulls).toBe(2);
  });

  test('rejects a POST stream with dishonest Content-Length and cancels early', async () => {
    const maxBodyBytes = 25;
    const run = createRunner({
      schema,
      root: { greeting: 'Hello' },
      security: { http: { maxBodyBytes } },
    });
    const { request, tracked } = streamRequest(oversizedChunks(maxBodyBytes), {
      headers: { 'Content-Type': legacy, 'Content-Length': '10' },
    });
    const response = await run(request);
    expect(response.status).toBe(413);
    expect(tracked.cancelled).toBe(true);
    expect(tracked.pulls).toBe(2);
  });

  test('rejects dishonest Content-Length with 413 before 405 on PUT and cancels early', async () => {
    const maxBodyBytes = 25;
    const run = createRunner({
      schema,
      root: { greeting: 'Hello' },
      security: { http: { maxBodyBytes } },
    });
    const { request, tracked } = streamRequest(oversizedChunks(maxBodyBytes), {
      method: 'PUT',
      headers: { 'Content-Type': legacy, 'Content-Length': '10' },
    });
    const response = await run(request);
    expect(response.status).toBe(413);
    expect(tracked.cancelled).toBe(true);
    expect(tracked.pulls).toBe(2);
  });

  test.each<{ label: string; url: string; headers: Record<string, string> }>([
    {
      label: '415 invalid Content-Type',
      url: endpoint,
      headers: { 'Content-Type': 'text/plain', 'Content-Length': '10' },
    },
    {
      label: '406 invalid Accept',
      url: endpoint,
      headers: { 'Content-Type': legacy, Accept: 'text/plain', 'Content-Length': '10' },
    },
    {
      label: '414 oversized URL',
      url: endpoint + '/' + 'a'.repeat(64),
      headers: { 'Content-Type': legacy, 'Content-Length': '10' },
    },
  ])('rejects dishonest Content-Length with 413 before $label', async ({ url, headers }) => {
    const maxBodyBytes = 25;
    const run = createRunner({
      schema,
      root: { greeting: 'Hello' },
      security: { http: { maxBodyBytes, maxRequestTargetBytes: 32 } },
    });
    const { request, tracked } = streamRequest(oversizedChunks(maxBodyBytes), { url, headers });
    const response = await run(request);
    expect(response.status).toBe(413);
    expect(tracked.cancelled).toBe(true);
    expect(tracked.pulls).toBe(2);
  });

  test('counts actual bytes and rejects with 413 on duplicate Content-Length headers', async () => {
    const maxBodyBytes = 25;
    const run = createRunner({
      schema,
      root: { greeting: 'Hello' },
      security: { http: { maxBodyBytes } },
    });
    const headers = new Headers({ 'Content-Type': legacy });
    headers.append('Content-Length', '8');
    headers.append('Content-Length', '8');
    expect(headers.get('content-length')).toBe('8, 8');

    const { request, tracked } = streamRequest(oversizedChunks(maxBodyBytes), { headers });
    const response = await run(request);
    expect(response.status).toBe(413);
    expect(tracked.cancelled).toBe(true);
    expect(tracked.pulls).toBe(2);
  });

  test('returns 400 on invalid UTF-8 bodies', async () => {
    const run = createRunner({
      schema,
      root: { greeting: 'Hello' },
      security: { http: { maxBodyBytes: 64 } },
    });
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

  test('ignores a spoofed Bun server host when globalThis.Bun is absent', async () => {
    expect((globalThis as { Bun?: unknown }).Bun).toBeUndefined();
    const maxBodyBytes = 25;
    const run = createRunner({
      schema,
      root: { greeting: 'Hello' },
      security: { http: { maxBodyBytes } },
    });
    const { request, tracked } = streamRequest(oversizedChunks(maxBodyBytes), {
      headers: { 'Content-Type': legacy, 'Content-Length': '10' },
    });
    const response = await invoke(run, request, bunServer('HTTPServer'));
    expect(response.status).toBe(413);
    expect(tracked.cancelled).toBe(true);
    expect(tracked.pulls).toBe(2);
  });
});

describe('Bun fixed-frame fast path', () => {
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
    return createBunRunner({
      schema,
      root: { greeting: 'Hello' },
      security: {
        http: {
          maxBodyBytes: options?.maxBodyBytes ?? 25,
          maxRequestTargetBytes: options?.maxRequestTargetBytes,
        },
      },
    });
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
    const run = await loadBunRunner({ maxBodyBytes: 25 });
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
      const run = await loadBunRunner({ maxBodyBytes: 25, maxRequestTargetBytes: 32 });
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

  test('falls back to bounded stream reading when Content-Length is missing', async () => {
    const maxBodyBytes = 25;
    const run = await loadBunRunner({ maxBodyBytes });
    const { request, tracked } = streamRequest(oversizedChunks(maxBodyBytes));

    const response = await invoke(run, request, bunServer('HTTPServer'));
    expect(response.status).toBe(413);
    expect(tracked.cancelled).toBe(true);
    expect(tracked.pulls).toBe(2);
  });

  test('falls back to bounded stream reading when Transfer-Encoding is present alongside Content-Length', async () => {
    const maxBodyBytes = 25;
    const run = await loadBunRunner({ maxBodyBytes });
    const { request, tracked } = streamRequest(oversizedChunks(maxBodyBytes), {
      headers: {
        'Content-Type': legacy,
        'Content-Length': '20',
        'Transfer-Encoding': 'chunked',
      },
    });

    const response = await invoke(run, request, bunServer('HTTPServer'));
    expect(response.status).toBe(413);
    expect(tracked.cancelled).toBe(true);
    expect(tracked.pulls).toBe(2);
  });

  test('falls back to bounded stream reading on duplicate Content-Length headers', async () => {
    const maxBodyBytes = 25;
    const run = await loadBunRunner({ maxBodyBytes });
    const headers = new Headers({ 'Content-Type': legacy });
    headers.append('Content-Length', '20');
    headers.append('Content-Length', '20');
    expect(headers.get('content-length')).toBe('20, 20');

    const { request, tracked } = streamRequest(oversizedChunks(maxBodyBytes), { headers });
    const response = await invoke(run, request, bunServer('HTTPServer'));
    expect(response.status).toBe(413);
    expect(tracked.cancelled).toBe(true);
    expect(tracked.pulls).toBe(2);
  });

  test.each(['+20', '00000000000000020'])(
    'falls back to bounded stream reading on non-canonical Content-Length %s',
    async contentLength => {
      const maxBodyBytes = 25;
      const run = await loadBunRunner({ maxBodyBytes });
      const { request, tracked } = streamRequest(oversizedChunks(maxBodyBytes), {
        headers: { 'Content-Type': legacy, 'Content-Length': contentLength },
      });

      const response = await invoke(run, request, bunServer('HTTPServer'));
      expect(response.status).toBe(413);
      expect(tracked.cancelled).toBe(true);
      expect(tracked.pulls).toBe(2);
    },
  );

  test('falls back to bounded stream reading when host.requestIP returns null', async () => {
    const maxBodyBytes = 25;
    const run = await loadBunRunner({ maxBodyBytes });
    const { request, tracked } = streamRequest(oversizedChunks(maxBodyBytes), {
      headers: { 'Content-Type': legacy, 'Content-Length': '20' },
    });

    const response = await invoke(
      run,
      request,
      bunServer('HTTPServer', () => null),
    );
    expect(response.status).toBe(413);
    expect(tracked.cancelled).toBe(true);
    expect(tracked.pulls).toBe(2);
  });

  test('falls back to bounded stream reading when host.requestIP throws', async () => {
    const maxBodyBytes = 25;
    const run = await loadBunRunner({ maxBodyBytes });
    const { request, tracked } = streamRequest(oversizedChunks(maxBodyBytes), {
      headers: { 'Content-Type': legacy, 'Content-Length': '20' },
    });

    const response = await invoke(
      run,
      request,
      bunServer('HTTPServer', () => {
        throw new TypeError('invalid request');
      }),
    );
    expect(response.status).toBe(413);
    expect(tracked.cancelled).toBe(true);
    expect(tracked.pulls).toBe(2);
  });

  test.each([
    ['unrecognized host tag', bunServer('Env')],
    ['omitted host', undefined],
  ])('falls back to bounded stream reading for %s', async (_label, host) => {
    const maxBodyBytes = 25;
    const run = await loadBunRunner({ maxBodyBytes });
    const { request, tracked } = streamRequest(oversizedChunks(maxBodyBytes), {
      headers: { 'Content-Type': legacy, 'Content-Length': '20' },
    });

    const response = await invoke(run, request, host);
    expect(response.status).toBe(413);
    expect(tracked.cancelled).toBe(true);
    expect(tracked.pulls).toBe(2);
  });
});
