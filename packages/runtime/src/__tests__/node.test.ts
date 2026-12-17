import { deferredPromise } from '../../../../verification/helpers/deferred';
import { buildTestSchema } from '../../../../verification/helpers/schema';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import {
  createServer,
  IncomingMessage,
  request as send,
  ServerResponse,
  type RequestListener,
  type Server,
} from 'node:http';
import {
  connect,
  constants,
  createServer as createHttp2Server,
  createSecureServer,
  type Http2ServerRequest,
} from 'node:http2';
import { Socket } from 'node:net';
import { withIncrementalDirectives } from '@gqqql/schema/internal';
import { afterEach, expect, test, vi } from 'vitest';
import { createRunner } from '../runner';
import { createNodeHandler } from '../node';
import { attachTransport } from '../transport';

let server: Server | undefined;

async function listen(listener: RequestListener) {
  server = createServer(listener).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Expected a TCP address');
  return `http://127.0.0.1:${address.port}`;
}

afterEach(async () => {
  if (server) {
    const closed = new Promise<void>((resolve, reject) => {
      server!.close(error => (error ? reject(error) : resolve()));
    });
    server.closeAllConnections();
    await closed;
    server = undefined;
  }
});

test('preserves the mounted URL and Node header semantics', async () => {
  const handler = createNodeHandler(request => {
    const headers = new Headers();
    headers.append('set-cookie', 'a=1; Path=/');
    headers.append('set-cookie', 'b=2; Expires=Wed, 21 Oct 2015 07:28:00 GMT');
    return new Response(
      JSON.stringify({
        url: request.url,
        cookie: request.headers.get('cookie'),
        list: request.headers.get('x-list'),
        body: request.body,
      }),
      { status: 202, statusText: 'Queued', headers },
    );
  });
  const base = await listen((incoming, outgoing) => {
    Object.assign(incoming, { originalUrl: incoming.url });
    incoming.url = '/graphql?operation=ignored';
    handler(incoming, outgoing);
  });
  const client = send(base + '/api/graphql?operation=selected', {
    headers: [
      'Host',
      new URL(base).host,
      'Cookie',
      'x=1',
      'Cookie',
      'y=2',
      'X-List',
      'a',
      'X-List',
      'b',
    ],
  });
  client.end();
  const [response] = await once(client, 'response');
  const chunks: Buffer[] = [];
  for await (const chunk of response) chunks.push(chunk);
  expect(response.statusCode).toBe(202);
  expect(response.statusMessage).toBe('Queued');
  expect(response.headers['set-cookie']).toEqual([
    'a=1; Path=/',
    'b=2; Expires=Wed, 21 Oct 2015 07:28:00 GMT',
  ]);
  expect(JSON.parse(Buffer.concat(chunks).toString())).toEqual({
    url: base + '/api/graphql?operation=selected',
    cookie: 'x=1; y=2',
    list: 'a, b',
    body: null,
  });
});

test('the shared Node transport accepts mixed-case header lookups from other runner builds', async () => {
  const handler = attachTransport(
    () => new Response(null, { status: 500 }),
    async (request, reply) =>
      reply(200, 'text/plain', request.headers.get('AcCePt') ?? '', request.signal),
    Infinity,
  );
  const base = await listen(createNodeHandler(handler));
  const response = await fetch(base, { headers: { accept: 'application/json' } });
  expect(await response.text()).toBe('application/json');
});

test('accepts absolute request targets and rejects credentials before a native POST', async () => {
  const hello = vi.fn(() => 'Hello');
  const schema = buildTestSchema('type Query { hello: String! }');
  const base = await listen(
    createNodeHandler(createRunner({ schema, plainResolvers: { 'Query.hello': hello } })),
  );
  const body = JSON.stringify({ query: '{ hello }' });
  async function post(path: string, host = new URL(base).host) {
    const client = send(base, {
      method: 'POST',
      path,
      headers: {
        host,
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(body),
      },
    });
    client.end(body);
    const [response] = await once(client, 'response');
    response.resume();
    await once(response, 'end');
    return response.statusCode;
  }
  for (const host of ['example.test:65536', '999.999.999.999', '0x100000000', 'bad%host', '[::']) {
    expect(await post('/graphql', host)).toBe(400);
    expect(await post(base + '/graphql', host)).toBe(400);
  }
  expect(await post(base + '/graphql')).toBe(200);
  expect(await post(base.replace('://', '://user:pass@') + '/graphql')).toBe(400);
  expect(hello).toHaveBeenCalledOnce();
});

test('streams a response while the upload is still in progress', async () => {
  const base = await listen(createNodeHandler(request => new Response(request.body)));
  const client = send(base, { method: 'POST' });
  client.write('first');
  const [response] = await once(client, 'response');
  const [first] = await once(response, 'data');
  expect(first.toString()).toBe('first');
  const rest: Buffer[] = [];
  response.on('data', (chunk: Buffer) => rest.push(chunk));
  const ended = once(response, 'end');
  client.end('second');
  await ended;
  expect(Buffer.concat(rest).toString()).toBe('second');
});

test('can cancel an upload and still send a response', async () => {
  const base = await listen(
    createNodeHandler(async request => {
      await request.body?.cancel();
      return new Response('discarded');
    }),
  );
  const response = await fetch(base, { method: 'POST', body: 'unused' });
  expect(await response.text()).toBe('discarded');
});

test.each([16, 128 * 1024])(
  'waits for borrowed writes of %i bytes before pulling more chunks',
  async size => {
    const blocked = deferredPromise<void>();
    const chunk = new Uint8Array(size);
    let pulls = 0;
    const base = await listen((incoming, outgoing) => {
      const handler = createNodeHandler(
        () =>
          new Response(
            new ReadableStream({
              pull(stream) {
                if (++pulls === 1) {
                  outgoing.cork();
                  setImmediate(() => {
                    blocked.resolve();
                    setImmediate(() => outgoing.uncork());
                  });
                }
                stream.enqueue(chunk);
                if (pulls === 4) stream.close();
              },
            }),
          ),
      );
      handler(incoming, outgoing);
    });
    const response = fetch(base);
    await blocked.promise;
    expect(pulls).toBeLessThanOrEqual(2);
    expect((await (await response).arrayBuffer()).byteLength).toBe(4 * chunk.byteLength);
  },
);

test('aborts the request and cancels an idle response stream on disconnect', async () => {
  const aborted = deferredPromise<unknown>();
  const canceled = deferredPromise<unknown>();
  const base = await listen(
    createNodeHandler(request => {
      request.signal.addEventListener('abort', () => aborted.resolve(request.signal.reason));
      return new Response(
        new ReadableStream({
          start(stream) {
            stream.enqueue(new TextEncoder().encode('first'));
          },
          pull() {
            return new Promise<void>(() => {});
          },
          cancel(reason) {
            canceled.resolve(reason);
          },
        }),
      );
    }),
  );
  const client = send(base);
  client.end();
  const [response] = await once(client, 'response');
  await once(response, 'data');
  client.destroy();
  const reason = await aborted.promise;
  expect(reason).toMatchObject({ name: 'AbortError' });
  expect(await canceled.promise).toBe(reason);
});

test('aborts a partial upload and cancels a response returned after disconnect', async () => {
  const reading = deferredPromise<void>();
  const aborted = deferredPromise<unknown>();
  const canceled = deferredPromise<unknown>();
  const base = await listen(
    createNodeHandler(async request => {
      request.signal.addEventListener('abort', () => aborted.resolve(request.signal.reason));
      const reader = request.body!.getReader();
      await reader.read();
      reading.resolve();
      try {
        await reader.read();
      } catch {
      } finally {
        reader.releaseLock();
      }
      return new Response(
        new ReadableStream({
          cancel(reason) {
            canceled.resolve(reason);
          },
        }),
      );
    }),
  );
  const client = send(base, { method: 'POST' });
  client.on('error', () => {});
  client.write('partial');
  await reading.promise;
  client.destroy();
  const reason = await aborted.promise;
  expect(reason).toMatchObject({ name: 'AbortError' });
  expect(await canceled.promise).toBe(reason);
});

test('suppresses and cancels HEAD bodies and handles a handler rejection', async () => {
  const canceled = deferredPromise<void>();
  const base = await listen(
    createNodeHandler(request => {
      if (request.method === 'HEAD') {
        return new Response(new ReadableStream({ cancel: () => canceled.resolve() }), {
          headers: { 'Content-Length': '12' },
        });
      }
      throw new Error('handler failed');
    }),
  );
  const response = await fetch(base, { method: 'HEAD' });
  expect(response.headers.get('content-length')).toBe('12');
  expect(await response.text()).toBe('');
  await canceled.promise;
  expect((await fetch(base)).status).toBe(500);
});

const schema = buildTestSchema(`
  type Query { greeting: String! item: Item numbers: [Int!]! }
  type Item { label: String! broken: String! }
  type Mutation { greet: String! }
  type Subscription { greeting: String! }
`);
const root = { greeting: 'Olá 🚀', item: { label: 'Bean' }, numbers: [1, 2, 3], greet: 'Updated' };
const json = 'application/graphql-response+json';
const sse = 'text/event-stream';
const multipart = 'multipart/mixed';
const subscription = 'subscription { greeting }';
const deferred = '{ item { label ... @defer { broken } } numbers @stream(initialCount: 1) }';
const query = (source: string) => '?' + new URLSearchParams({ query: source });

async function read(url: string, options?: Parameters<typeof send>[1], body?: string | Buffer) {
  const request = send(url, options ?? {});
  request.end(body);
  const [response] = await once(request, 'response');
  const chunks: Buffer[] = [];
  for await (const chunk of response) chunks.push(chunk);
  const { date, connection, 'keep-alive': keepAlive, ...headers } = response.headers;
  return {
    status: response.statusCode,
    statusText: response.statusMessage,
    headers,
    body: Buffer.concat(chunks),
  };
}

test('shares a consumed Node request across batch contexts and checks envelopes before writes', async () => {
  const inputs: Request[] = [];
  const write = vi.fn(() => 'updated');
  const run = createRunner<number>({
    schema,
    batching: { maxOperations: 3, maxConcurrency: 2 },
    security: { http: { maxBodyBytes: 128 } },
    context(request, index) {
      inputs.push(request);
      return index!;
    },
    resolvers: {
      'Query.greeting': (_, _args, index) => 'hello ' + index,
      'Mutation.greet': write,
    },
  });
  const base = await listen(createNodeHandler(run));
  const post = (body: unknown, accept = 'application/json', media = 'application/json') =>
    read(
      base,
      { method: 'POST', headers: { accept, 'content-type': media } },
      JSON.stringify(body),
    );
  const change = { query: 'mutation { greet }' };
  const hello = { query: '{ greeting }' };
  expect((await post([change, null])).status).toBe(400);
  expect((await post([change], json)).status).toBe(406);
  expect((await post([change], 'application/json', 'text/plain')).status).toBe(415);
  expect((await post([change, { query: ' '.repeat(128) }])).status).toBe(413);
  expect(inputs).toHaveLength(0);
  expect(write).not.toHaveBeenCalled();
  const response = await post([hello, { query: '{' }, hello]);
  expect(response.status).toBe(200);
  expect(response.headers['content-type']).toBe('application/json; charset=utf-8');
  expect(JSON.parse(response.body.toString())).toMatchObject([
    { data: { greeting: 'hello 0' } },
    { errors: [expect.anything()] },
    { data: { greeting: 'hello 2' } },
  ]);
  expect(inputs).toHaveLength(2);
  expect(inputs[0]).toBe(inputs[1]);
  expect(inputs[0].bodyUsed).toBe(true);
});

test('Node disconnect stops queued batch members and cancels every active resolver', async () => {
  const active: AbortSignal[] = [];
  const started = deferredPromise<void>();
  const finished = deferredPromise<void>();
  const handle = createNodeHandler(
    createRunner({
      schema,
      batching: { maxOperations: 3, maxConcurrency: 2 },
      resolvers: {
        'Query.greeting': (_, _args, _context, { signal }) => {
          active.push(signal);
          if (active.length === 2) started.resolve();
          return new Promise<string>(() => {});
        },
      },
    }),
  );
  const base = await listen(async (incoming, outgoing) => {
    await handle(incoming, outgoing);
    finished.resolve();
  });
  const client = send(base, { method: 'POST', headers: { 'content-type': 'application/json' } });
  client.on('error', () => {});
  client.end(JSON.stringify(Array(3).fill({ query: '{ greeting }' })));
  await started.promise;
  client.destroy();
  await finished.promise;
  expect(active).toHaveLength(2);
  expect(active.every(signal => signal.aborted)).toBe(true);
});

test('decodes native GET targets with the same query boundaries as Fetch', async () => {
  const run = createRunner({ schema, root });
  const direct = createNodeHandler(run);
  const wrapped = createNodeHandler(request => run(request));
  const base = await listen((incoming, outgoing) => {
    const target = decodeURIComponent(incoming.url!.slice(1));
    Object.assign(incoming, { originalUrl: target });
    return (incoming.headers.direct ? direct : wrapped)(incoming, outgoing);
  });
  const headers = { 'GraphQL-Require-Preflight': '1' };
  for (const target of [
    '/??query=%7Bgreeting%7D',
    '/#?query=x',
    '/?query={greeting}#&variables=bad',
    '/?qu\tery={greeting}',
    '/?query=%7Bgreeting%7D&operationName= ',
  ]) {
    const url = base + '/' + encodeURIComponent(target);
    expect(await read(url, { headers: { ...headers, direct: '1' } })).toEqual(
      await read(url, { headers }),
    );
  }
});

test('uses configured fallbacks for missing field and subscription resolvers on Fetch and Node', async () => {
  const fallbackSubscribeResolver = vi.fn(async function* () {
    yield { greeting: 'event' };
  });
  const handle = createRunner({
    schema,
    fallbackResolver: (parent, _args, _context, field) =>
      field.coordinate === 'Subscription.greeting'
        ? (parent as { greeting: string }).greeting
        : field.coordinate === 'Query.item'
          ? {}
          : 'fallback',
    fallbackSubscribeResolver,
    resolvers: { 'Query.greeting': () => 'explicit' },
  });
  const base = await listen(createNodeHandler(handle));
  const selection = query('{ greeting item { label } }');
  const fetchQuery = await handle(
    new Request(base + selection, { headers: { 'GraphQL-Require-Preflight': '1' } }),
  );
  const nodeQuery = await read(base + selection, { headers: { 'GraphQL-Require-Preflight': '1' } });
  expect(nodeQuery.status).toBe(200);
  expect(JSON.parse(nodeQuery.body.toString())).toEqual({
    data: { greeting: 'explicit', item: { label: 'fallback' } },
  });
  expect(await fetchQuery.text()).toBe(nodeQuery.body.toString());

  const init = { headers: { accept: sse, 'GraphQL-Require-Preflight': '1' } };
  const fetchStream = await handle(new Request(base + query(subscription), init));
  const nodeStream = await read(base + query(subscription), init);
  expect(nodeStream.status).toBe(200);
  expect(nodeStream.body.toString()).toBe(
    'event: next\ndata: {"data":{"greeting":"event"}}\n\nevent: complete\ndata:\n\n',
  );
  expect(await fetchStream.text()).toBe(nodeStream.body.toString());
  expect(fallbackSubscribeResolver).toHaveBeenCalledTimes(2);
});

test('runs ordinary native GET and POST without constructing Fetch objects', async () => {
  const handle = createRunner({ schema, root });
  const base = await listen(createNodeHandler(handle));
  const fail = vi.fn(() => {
    throw new Error('Unexpected Fetch construction');
  });
  const unavailable = function () {
    return fail();
  };
  vi.stubGlobal('Request', unavailable);
  vi.stubGlobal('Response', unavailable);
  try {
    const get = await read(base + query('{ greeting }'), {
      headers: { 'GraphQL-Require-Preflight': '1' },
    });
    const post = await read(
      base,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Transfer-Encoding': 'chunked' },
      },
      JSON.stringify({ query: '{ greeting }' }),
    );
    expect(get.status).toBe(200);
    expect(post).toEqual(get);
    expect(get.body.toString()).toBe('{"data":{"greeting":"Olá 🚀"}}');
    expect(fail).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
  }
});

test('does not bypass a custom callable wrapping a runner', async () => {
  const handle = createRunner({ schema, root });
  const custom = vi.fn((request: Request) => {
    expect(request).toBeInstanceOf(Request);
    return new Response('before GraphQL', { status: 403, statusText: 'Denied' });
  });
  const wrapped = new Proxy(handle, { apply: (_target, _self, [request]) => custom(request) });
  const base = await listen(createNodeHandler(wrapped));
  const response = await read(base + query('{ greeting }'));
  expect(response.status).toBe(403);
  expect(response.statusText).toBe('Denied');
  expect(response.body.toString()).toBe('before GraphQL');
  expect(custom).toHaveBeenCalledOnce();
});

test('a native POST context receives the mounted Fetch request with a consumed body', async () => {
  const context = vi.fn(async (request: Request) => {
    expect(request).toBeInstanceOf(Request);
    expect(request.method).toBe('POST');
    expect(new URL(request.url).pathname).toBe('/mount/graphql');
    expect(request.headers.get('x-list')).toBe('a, b');
    expect(request.bodyUsed).toBe(true);
    expect(request.body?.locked).toBe(true);
    await expect(request.text()).rejects.toBeInstanceOf(TypeError);
    return request.headers.get('x-list');
  });
  const handler = createNodeHandler(
    createRunner({
      schema,
      context,
      resolvers: { 'Query.greeting': (_parent, _args, value) => value },
    }),
  );
  const base = await listen((incoming, outgoing) => {
    Object.assign(incoming, { originalUrl: incoming.url });
    incoming.url = '/graphql';
    handler(incoming, outgoing);
  });
  const response = await read(
    base + '/mount/graphql',
    {
      method: 'POST',
      headers: [
        'Host',
        new URL(base).host,
        'Content-Type',
        'application/json',
        'Transfer-Encoding',
        'chunked',
        'X-List',
        'a',
        'X-List',
        'b',
      ],
    },
    '{"query":"{ greeting }"}',
  );
  expect(response.body.toString()).toBe('{"data":{"greeting":"a, b"}}');
  expect(context).toHaveBeenCalledOnce();
});

test('matches Fetch response headers and bytes for JSON, errors, HEAD and all streaming representations', async () => {
  const run = createRunner({
    schema: withIncrementalDirectives(schema),
    root,
    resolvers: {
      'Item.broken': () => {
        throw new Error('broken');
      },
    },
    subscribeResolvers: {
      'Subscription.greeting': async function* () {
        yield { greeting: 'First' };
        yield { greeting: '最後' };
      },
    },
  });
  const direct = createNodeHandler(run);
  const wrapped = createNodeHandler(request => run(request));
  const base = await listen((incoming, outgoing) => {
    (incoming.url?.startsWith('/direct') ? direct : wrapped)(incoming, outgoing);
  });
  const cases = [
    { source: '{ second: greeting first: numbers }', accept: json },
    { source: '{ item { broken } greeting }', accept: json },
    { source: '{ unknown }', accept: 'application/json' },
    { source: '{', accept: json },
    { source: 'mutation { greet }', accept: json },
    { source: '{ greeting }', accept: json, method: 'HEAD' },
    { source: '{ greeting }', accept: json, method: 'TRACE' },
    { source: '{ greeting }', accept: 'image/png' },
    { source: subscription, accept: sse },
    { source: deferred, accept: sse },
    { source: deferred, accept: multipart },
    { source: deferred, accept: json },
  ];
  for (const { source, accept, method } of cases) {
    const native = await read(base + '/direct' + query(source), {
      method,
      headers: { accept, 'GraphQL-Require-Preflight': '1' },
    });
    const fetch = await read(base + '/fetch' + query(source), {
      method,
      headers: { accept, 'GraphQL-Require-Preflight': '1' },
    });
    expect(native, source + ' ' + accept + ' ' + method).toEqual(fetch);
  }
  for (const body of ['{broken', Buffer.from([0xc0, 0xaf])]) {
    const options = {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'transfer-encoding': 'chunked' },
    };
    expect(await read(base + '/direct', options, body)).toEqual(
      await read(base + '/fetch', options, body),
    );
  }
});

test('waits for Node drain before pulling another native SSE frame', async () => {
  const blocked = deferredPromise<{ pulls: number; needsDrain: boolean }>();
  const release = deferredPromise<void>();
  let pulls = 0;
  const event = 'x'.repeat(128 * 1024);
  const run = createRunner({
    schema,
    subscribeResolvers: {
      'Subscription.greeting': async function* () {
        pulls++;
        yield { greeting: 'first' };
        pulls++;
        yield { greeting: event };
        pulls++;
        yield { greeting: 'last' };
      },
    },
  });
  const handler = createNodeHandler(run);
  const base = await listen((incoming, outgoing) => {
    void release.promise.then(() => outgoing.uncork());
    const write = outgoing.write;
    outgoing.write = (...args) => {
      if (pulls === 2) outgoing.cork();
      const ready = Reflect.apply(write, outgoing, args);
      if (!ready) blocked.resolve({ pulls, needsDrain: outgoing.writableNeedDrain });
      return ready;
    };
    handler(incoming, outgoing);
  });
  const response = read(base + query(subscription), {
    headers: { accept: sse, 'GraphQL-Require-Preflight': '1' },
  });
  try {
    expect(await blocked.promise).toEqual({ pulls: 2, needsDrain: true });
    await new Promise(resolve => setImmediate(resolve));
    expect(pulls).toBe(2);
  } finally {
    release.resolve();
  }
  expect((await response).body.toString()).toBe(
    'event: next\ndata: {"data":{"greeting":"first"}}\n\n' +
      'event: next\ndata: {"data":{"greeting":"' +
      event +
      '"}}\n\n' +
      'event: next\ndata: {"data":{"greeting":"last"}}\n\nevent: complete\ndata:\n\n',
  );
});

async function http2Client(handler: RequestListener, secure = false) {
  const psk = secure && randomBytes(32);
  const tls = { ciphers: 'TLS_AES_128_GCM_SHA256', minVersion: 'TLSv1.3' } as const;
  const server = psk ? createSecureServer({ ...tls, pskCallback: () => psk }) : createHttp2Server();
  server.on('request', handler).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Expected a TCP address');
  const client = psk
    ? connect('https://127.0.0.1:' + address.port, {
        ...tls,
        servername: 'localhost',
        pskCallback: () => ({ identity: 'test', psk }),
      })
    : connect('http://127.0.0.1:' + address.port);
  client.once('close', () => server.close());
  return client;
}

test('preserves request and execution error envelopes on HTTP/1 and HTTP/2', async () => {
  const schema = buildTestSchema(
    'scalar Key type Query { a(k: Key, n: Int): Int fail: Int required: Int! }',
  );
  const fail = () => {
    throw new Error('private');
  };
  const open = createNodeHandler(
    createRunner({
      schema,
      root: { a: 1, fail, required: fail },
      scalars: new Map([['Key', { coerceInput: fail }]]),
    }),
  );
  const trusted = createNodeHandler(
    createRunner({ schema, trustedDocuments: new Map([['read', '{a}']]) }),
  );
  const handle: RequestListener = (req, res) => (req.url === '/trusted' ? trusted : open)(req, res);
  const base = await listen(handle);
  const client = await http2Client(handle);
  const extensions = { code: 'INTERNAL_SERVER_ERROR' };
  const masked = { message: 'Internal server error.', extensions };
  try {
    for (const [request, status, result] of [
      [
        { query: '{' },
        400,
        { errors: [{ message: 'Expected a name.', locations: [{ line: 1, column: 2 }] }] },
      ],
      [
        { query: '{missing}' },
        422,
        {
          errors: [
            {
              message: 'Field missing is not defined on Query.',
              extensions: { coordinate: 'Query' },
            },
          ],
        },
      ],
      [{ documentId: 'missing' }, 422, { errors: [{ message: 'Unknown documentId.' }] }],
      [
        { query: '{a fail}' },
        294,
        { data: { a: 1, fail: null }, errors: [{ ...masked, path: ['fail'] }] },
      ],
      [{ query: '{required}' }, 294, { data: null, errors: [{ ...masked, path: ['required'] }] }],
      [
        { query: 'query($n:Int){a(n:$n)}', variables: { n: 'no' } },
        422,
        {
          errors: [
            {
              message: 'Expected an input value of type "Int".',
              extensions: { inputPath: ['n'] },
            },
          ],
        },
      ],
      [
        { query: 'query($k:Key){a(k:$k)}', variables: { k: 'no' } },
        422,
        {
          errors: [{ message: 'Invalid GraphQL input.', extensions }],
        },
      ],
    ] as const) {
      const path = 'documentId' in request ? '/trusted' : '/';
      const body = JSON.stringify(request);
      const headers = {
        accept: json,
        'content-type': 'application/json',
        'content-length': body.length,
      };
      const response = await read(base + path, { method: 'POST', headers }, body);
      expect(response.status).toBe(status);
      expect(JSON.parse(response.body.toString())).toEqual(result);
      const stream = client.request({ ...headers, ':method': 'POST', ':path': path });
      stream.end(body);
      const [fields] = await once(stream, 'response');
      expect(fields[':status']).toBe(status);
      expect(fields['content-type']).toBe(response.headers['content-type']);
      let text = '';
      for await (const chunk of stream) text += chunk;
      expect(text).toBe(response.body.toString());
    }
  } finally {
    client.destroy();
  }
});

test.each([false, true])(
  'aborts an idle subscription on HTTP/2 reset with an open session (TLS %s)',
  async secure => {
    const pulling = deferredPromise<AbortSignal>();
    const closed = vi.fn();
    const client = await http2Client(
      createNodeHandler(
        createRunner({
          schema,
          subscribeResolvers: {
            'Subscription.greeting': async function* (_root, _args, _context, field) {
              try {
                yield { greeting: 'first' };
                pulling.resolve(field.signal);
                await once(field.signal, 'abort');
              } finally {
                closed();
              }
            },
          },
        }),
      ),
      secure,
    );
    try {
      const stream = client.request({
        ':path': '/' + query(subscription),
        accept: sse,
        'graphql-require-preflight': '1',
      });
      await once(stream, 'data');
      const signal = await pulling.promise;
      stream.close(constants.NGHTTP2_CANCEL);
      await vi.waitFor(() => expect(signal.aborted).toBe(true));
      expect(closed).toHaveBeenCalledOnce();
    } finally {
      client.destroy();
    }
  },
);

test.each(['context', 'custom'])(
  'builds a Fetch request from HTTP/2 headers for %s handlers',
  async mode => {
    const body = JSON.stringify({ query: '{ greeting }' });
    const inspect = vi.fn((request: Request) => [
      request.url,
      request.headers.get('x-test'),
      request.bodyUsed,
    ]);
    const client = await http2Client(
      createNodeHandler(
        mode === 'context'
          ? createRunner({ schema, root, context: inspect })
          : async request => {
              inspect(request);
              return new Response(await request.text());
            },
      ),
    );
    try {
      const stream = client.request({
        ':method': 'POST',
        ':authority': 'example.test',
        ':path': '/graphql',
        'x-test': 'value',
        'content-type': 'application/json',
        'content-length': body.length,
      });
      stream.end(body);
      const [headers] = await once(stream, 'response');
      expect(headers[':status']).toBe(200);
      expect(inspect.mock.results[0].value).toEqual([
        'http://example.test/graphql',
        'value',
        mode === 'context',
      ]);
      let text = '';
      for await (const chunk of stream) text += chunk;
      expect(text).toBe(
        mode === 'context' ? JSON.stringify({ data: { greeting: root.greeting } }) : body,
      );
    } finally {
      client.destroy();
    }
  },
);

test.each(['direct', 'custom'])('accepts bodyless HTTP/2 requests with %s handling', async mode => {
  const run = createRunner({ schema, root });
  const client = await http2Client(
    createNodeHandler(mode === 'direct' ? run : request => run(request)),
  );
  try {
    for (const method of ['GET', 'get', 'head']) {
      for (const [framing, options] of [
        [{}, { endStream: true }],
        [{}, undefined],
        [{ 'content-length': '0' }, { endStream: false }],
      ] as const) {
        const stream = client.request(
          {
            ':method': method,
            ':path': '/' + query('{ greeting }'),
            'graphql-require-preflight': '1',
            ...framing,
          },
          options,
        );
        stream.end();
        const [headers] = await once(stream, 'response');
        expect(headers[':status']).toBe(200);
        let text = '';
        for await (const chunk of stream) text += chunk;
        expect(text).toBe(
          method === 'head' ? '' : JSON.stringify({ data: { greeting: root.greeting } }),
        );
      }
    }
  } finally {
    client.destroy();
  }
});

test('exposes a null Fetch body for HTTP/2 Content-Length zero', async () => {
  const handle = vi.fn((request: Request) => new Response(request.body));
  const client = await http2Client(createNodeHandler(handle));
  try {
    const stream = client.request({ ':method': 'POST', 'content-length': '0' });
    stream.end();
    await once(stream, 'response');
    expect(handle.mock.calls[0][0].body).toBeNull();
  } finally {
    client.destroy();
  }
});

test.each(['direct', 'context', 'custom'])(
  'reads and limits lengthless HTTP/2 DATA with %s handling',
  async mode => {
    const body = JSON.stringify({ query: 'mutation { greet }' });
    const greet = vi.fn(() => 'done');
    const context = vi.fn((_request: Request) => undefined);
    const run = createRunner({
      schema,
      plainResolvers: { 'Mutation.greet': greet },
      security: { http: { maxBodyBytes: body.length } },
      context: mode === 'context' ? context : undefined,
    });
    const client = await http2Client(
      createNodeHandler(mode === 'custom' ? request => run(request) : run),
    );
    try {
      const methods = mode === 'custom' ? ['POST'] : ['POST', 'GET', 'HEAD', 'get', 'head'];
      for (const method of methods) {
        const stream = client.request(
          { ':method': method, 'content-type': 'application/json' },
          { endStream: false },
        );
        stream.write(body);
        stream.end(' ');
        const [headers] = await once(stream, 'response');
        expect(headers[':status']).toBe(413);
        stream.resume();
      }
      expect(greet).not.toHaveBeenCalled();
      expect(context).not.toHaveBeenCalled();
      const stream = client.request({ ':method': 'POST', 'content-type': 'application/json' });
      stream.write(body);
      stream.end();
      const [headers] = await once(stream, 'response');
      expect(headers[':status']).toBe(200);
      expect(greet).toHaveBeenCalledOnce();
      if (mode === 'context') expect(context.mock.calls[0][0].bodyUsed).toBe(true);
    } finally {
      client.destroy();
    }
  },
);

test('aborts an idle native subscription and closes its source on disconnect', async () => {
  const pulling = deferredPromise<void>();
  const aborted = deferredPromise<unknown>();
  const closed = deferredPromise<void>();
  let pulls = 0;
  const finish = vi.fn(async () => {
    closed.resolve();
    return { done: true, value: undefined } as const;
  });
  const base = await listen(
    createNodeHandler(
      createRunner({
        schema,
        context(request) {
          request.signal.addEventListener('abort', () => aborted.resolve(request.signal.reason), {
            once: true,
          });
        },
        subscribeResolvers: {
          'Subscription.greeting': () => ({
            [Symbol.asyncIterator]() {
              return this;
            },
            async next() {
              if (++pulls === 1) return { done: false, value: { greeting: 'first' } };
              pulling.resolve();
              return new Promise<IteratorResult<unknown>>(() => {});
            },
            return: finish,
          }),
        },
      }),
    ),
  );
  const client = send(base + query(subscription), {
    headers: { accept: sse, 'GraphQL-Require-Preflight': '1' },
  });
  client.end();
  const [response] = await once(client, 'response');
  await once(response, 'data');
  await pulling.promise;
  client.destroy();
  await closed.promise;
  expect(await aborted.promise).toMatchObject({ name: 'AbortError' });
  expect(finish).toHaveBeenCalledOnce();
});

test('trims joined headers without running a replacement regex over interior whitespace', async () => {
  const base = await listen(createNodeHandler(createRunner({ schema, root })));
  const value = 'a' + ' '.repeat(4096) + 'b';
  using replace = vi.spyOn(RegExp.prototype, Symbol.replace);
  const response = await read(base + query('{ greeting }'), {
    headers: { 'GraphQL-Require-Preflight': [value, ''] },
  });
  expect(response.status).toBe(200);
  expect(replace).not.toHaveBeenCalledWith(value + ', ', '');
});

test('normalizes methods and header whitespace supplied by Node middleware', async () => {
  const run = createRunner({ schema, root });
  const direct = createNodeHandler(run);
  const wrapped = createNodeHandler(request => run(request));
  const base = await listen((incoming, outgoing) => {
    incoming.method = 'post';
    incoming.headers['content-encoding'] = ' identity\t';
    (incoming.url === '/direct' ? direct : wrapped)(incoming, outgoing);
  });
  const body = '{"query":"{ greeting }"}';
  const options = { method: 'POST', headers: { 'content-type': 'application/json' } };
  const native = await read(base + '/direct', options, body);
  expect(native.status).toBe(200);
  expect(native).toEqual(await read(base + '/fetch', options, body));
});

test('yields to the event loop while streaming a ready list over multipart', async () => {
  const run = createRunner({
    schema: withIncrementalDirectives(schema),
    root: { numbers: Array.from({ length: 20_000 }, (_, i) => i) },
  });
  const handler = createNodeHandler(run);
  const streaming = deferredPromise<boolean>();
  const base = await listen((incoming, outgoing) => {
    handler(incoming, outgoing);
    setImmediate(() => streaming.resolve(outgoing.headersSent && !outgoing.writableEnded));
  });
  const url = base + query('{ numbers @stream(initialCount: 0) }');
  const headers = { accept: multipart, 'GraphQL-Require-Preflight': '1' };
  const response = await read(url, { headers });
  expect(await streaming.promise).toBe(true);
  expect(response.headers['content-type']).toContain(multipart);
  const expected = await run(new Request(url, { headers }));
  expect(response.body.toString()).toBe(await expected.text());
});

test('closes a pending incremental list source when a multipart client disconnects', async () => {
  const pending = deferredPromise<void>();
  const closed = deferredPromise<void>();
  let pulls = 0;
  const finish = vi.fn(async () => {
    closed.resolve();
    return { done: true, value: undefined } as const;
  });
  const base = await listen(
    createNodeHandler(
      createRunner({
        schema: withIncrementalDirectives(schema),
        resolvers: {
          'Query.numbers': () => ({
            [Symbol.asyncIterator]() {
              return this;
            },
            async next() {
              if (++pulls === 1) return { done: false, value: 1 };
              pending.resolve();
              return new Promise<IteratorResult<number>>(() => {});
            },
            return: finish,
          }),
        },
      }),
    ),
  );
  const client = send(base + query('{ numbers @stream(initialCount: 1) }'), {
    headers: { accept: multipart, 'GraphQL-Require-Preflight': '1' },
  });
  client.end();
  const [response] = await once(client, 'response');
  expect(response.headers['content-type']).toContain('multipart/mixed');
  await once(response, 'data');
  await pending.promise;
  client.destroy();
  await closed.promise;
  expect(finish).toHaveBeenCalledOnce();
});

function pendingResponse() {
  const socket = new Socket();
  let flush!: (error?: Error | null) => void;
  socket._write = (_data, _encoding, callback) => {
    flush = callback;
  };
  socket.on('error', () => {});
  const incoming = new IncomingMessage(socket);
  incoming.method = 'GET';
  incoming.url = '/' + query(subscription);
  incoming.headers = { host: 'localhost', accept: sse, 'graphql-require-preflight': '1' };
  incoming.httpVersionMajor = incoming.httpVersionMinor = 1;
  incoming.complete = true;
  incoming.push(null);
  const outgoing = new ServerResponse(incoming);
  outgoing.assignSocket(socket);
  return { incoming, outgoing, socket, fail: (error: Error) => flush(error) };
}

function thenableError() {
  const promise = Promise.resolve();
  return Object.assign(new Error('write failed'), { then: vi.fn(promise.then.bind(promise)) });
}

test.each([
  ['disconnect', 'blocked'],
  ['disconnect', 'finite'],
  ['callback error', 'blocked'],
  ['callback error', 'finite'],
  ['thenable error', 'blocked'],
  ['thenable error', 'finite'],
])('cancels an accepted SSE write on %s before advancing a %s source', async (failure, source) => {
  const release = deferredPromise<void>();
  const events: string[] = [];
  const handler = createNodeHandler(
    createRunner({
      schema,
      subscribeResolvers: {
        'Subscription.greeting': async function* (_root, _args, _context, field) {
          field.signal.addEventListener('abort', () => events.push('abort'));
          try {
            yield { greeting: 'first' };
            if (source === 'blocked') await release.promise;
          } finally {
            events.push('finally');
          }
        },
      },
    }),
  );

  const { incoming, outgoing, socket, fail } = pendingResponse();
  const write = vi.spyOn(outgoing, 'write');
  try {
    const settled = Promise.resolve(handler(incoming, outgoing)).then(() => events.push('settled'));
    await new Promise(resolve => setImmediate(resolve));
    expect(write).toHaveReturnedWith(true);
    if (failure === 'disconnect') outgoing.destroy();
    else fail(failure === 'thenable error' ? thenableError() : new Error('write failed'));
    await settled;
    expect(events).toEqual(['abort', 'finally', 'settled']);
    expect(outgoing.writableEnded).toBe(false);
    expect(write).toHaveBeenCalledOnce();
  } finally {
    release.resolve();
    socket.destroy();
  }
});

test.each([16, 128 * 1024])(
  'preserves the callback error when canceling a borrowed %i-byte write',
  async size => {
    const { incoming, outgoing, socket, fail } = pendingResponse();
    const error = thenableError();
    const cancel = vi.fn();
    const handler = createNodeHandler(
      () =>
        new Response(
          new ReadableStream({
            start(stream) {
              stream.enqueue(new Uint8Array(size));
            },
            cancel,
          }),
        ),
    );
    try {
      const settled = Promise.resolve(handler(incoming, outgoing));
      await new Promise(resolve => setImmediate(resolve));
      fail(error);
      await settled;
      expect(error.then).not.toHaveBeenCalled();
      expect(cancel).toHaveBeenCalledOnce();
      expect(cancel.mock.calls[0][0]).toBe(error);
      expect(outgoing.writableEnded).toBe(false);
    } finally {
      socket.destroy();
    }
  },
);

test('cancels a custom Fetch response with the Node write failure', async () => {
  const canceled = deferredPromise<unknown>();
  const failure = new Error('write failed');
  const handler = createNodeHandler(
    () =>
      new Response(
        new ReadableStream({
          start(stream) {
            stream.enqueue(new Uint8Array([1]));
          },
          cancel(reason) {
            canceled.resolve(reason);
          },
        }),
      ),
  );
  const base = await listen((incoming, outgoing) => {
    outgoing.write = () => {
      throw failure;
    };
    handler(incoming, outgoing);
  });
  const client = send(base, response => {
    response.on('error', () => {});
    response.resume();
  });
  client.on('error', () => {});
  client.end();
  expect(await canceled.promise).toBe(failure);
});

test.each([false, true])(
  'decodes UTF-8 JSON across native upload chunks (paused: %s)',
  async paused => {
    const handler = createNodeHandler(createRunner({ schema, root }));
    const base = await listen((incoming, outgoing) => {
      if (paused) incoming.pause();
      handler(incoming, outgoing);
    });
    const body = Buffer.from(JSON.stringify({ query: '{ greeting } # 🚀' }));
    const split = body.indexOf(Buffer.from('🚀')) + 2;
    const client = send(base, { method: 'POST', headers: { 'content-type': 'application/json' } });
    const response = once(client, 'response');
    await new Promise<void>((resolve, reject) => {
      client.write(body.subarray(0, split), error => (error ? reject(error) : resolve()));
    });
    await new Promise<void>(resolve => setImmediate(resolve));
    client.end(body.subarray(split));
    const [incoming] = await response;
    expect(incoming.statusCode).toBe(200);
    const chunks: Buffer[] = [];
    for await (const chunk of incoming) chunks.push(chunk);
    expect(Buffer.concat(chunks).toString()).toBe('{"data":{"greeting":"Olá 🚀"}}');
  },
);

test('abandons an incomplete native POST before resolving fields', async () => {
  const closed = deferredPromise<void>();
  const started = deferredPromise<void>();
  const greeting = vi.fn(() => 'Olá 🚀');
  const handler = createNodeHandler(
    createRunner({ schema, resolvers: { 'Query.greeting': greeting } }),
  );
  const base = await listen((incoming, outgoing) => {
    incoming.once('close', () => closed.resolve());
    handler(incoming, outgoing);
    started.resolve();
  });
  const headers = { 'content-type': 'application/json' };
  const client = send(base, { method: 'POST', headers });
  client.on('error', () => {});
  client.write('{"query":"{ greeting }"');
  await started.promise;
  client.destroy();
  await closed.promise;
  expect(greeting).not.toHaveBeenCalled();

  const response = await fetch(base, { method: 'POST', headers, body: '{"query":"{ greeting }"}' });
  expect(await response.text()).toBe('{"data":{"greeting":"Olá 🚀"}}');
  expect(greeting).toHaveBeenCalledOnce();
});

test('accepts IPv4, loopback IPv6 and 5-digit ports, normalizes context URLs and rejects invalid hosts', async () => {
  const direct = createNodeHandler(createRunner({ schema, root }));
  const withContext = createNodeHandler(
    createRunner({
      schema,
      context: request => request.url,
      resolvers: { 'Query.greeting': (_root, _args, url) => url },
    }),
  );
  const base = await listen((incoming, outgoing) =>
    (incoming.url === '/context' ? withContext : direct)(incoming, outgoing),
  );
  const body = JSON.stringify({ query: '{ greeting }' });
  const post = (path: string, host: string) => {
    const headers = { host, 'content-type': 'application/json', 'content-length': body.length };
    return read(base, { method: 'POST', path, headers }, body);
  };
  const validHosts =
    '127.0.0.1 127.0.0.1:54321 0.0.0.0:65535 255.255.255.255:0 [::1] [::1]:54321 localhost:54321 123.example.test:65535';
  for (const host of validHosts.split(' ')) {
    const response = await post('/graphql', host);
    expect(response.status, host).toBe(200);
    expect(response.body.toString(), host).toBe('{"data":{"greeting":"Olá 🚀"}}');
  }
  for (const [host, expected] of [
    ['127.0.0.1:', 'http://127.0.0.1/context'],
    ['[::1]:', 'http://[::1]/context'],
    ['127.0.0.01:8080', 'http://127.0.0.1:8080/context'],
    ['localhost:080', 'http://localhost/context'],
    ['xn--nxasmq6b.com', 'http://xn--nxasmq6b.com/context'],
  ] as const) {
    const response = await post('/context', host);
    expect(response.status, host).toBe(200);
    expect(JSON.parse(response.body.toString())).toEqual({ data: { greeting: expected } });
  }
  const invalidHosts =
    '127.0.0.1:65536 [::1]:65536 [::1]x 256.0.0.1 example.123 :8080 127.0.0.1:1:2';
  for (const host of invalidHosts.split(' ')) {
    expect((await post('/graphql', host)).status, host).toBe(400);
    expect((await post(base + '/graphql', host)).status, host).toBe(400);
  }
});

test('aborts async direct resolvers and plain leaf queries on disconnect without reading signal', async () => {
  const started = [deferredPromise<void>(), deferredPromise<void>()];
  const aborted = deferredPromise<unknown>();
  const leafSettled = deferredPromise<void>();
  const never = () => new Promise<string>(() => {});
  const resolver = createNodeHandler(
    createRunner({
      schema,
      resolvers: {
        'Query.greeting': (_root, _args, _context, { signal }) => {
          signal.addEventListener('abort', () => aborted.resolve(signal.reason), { once: true });
          started[0].resolve();
          return never();
        },
      },
    }),
  );
  const leaf = createNodeHandler(
    createRunner({
      schema,
      plainResolvers: { 'Query.greeting': () => (started[1].resolve(), never()) },
    }),
  );
  const base = await listen((incoming, outgoing) => {
    if (incoming.url === '/leaf') {
      void Promise.resolve(leaf(incoming, outgoing)).then(() => leafSettled.resolve());
    } else resolver(incoming, outgoing);
  });
  const body = JSON.stringify({ query: '{ greeting }' });
  const headers = { 'content-type': 'application/json', 'content-length': body.length };
  for (const [i, path] of ['/', '/leaf'].entries()) {
    const client = send(base + path, { method: 'POST', headers });
    client.on('error', () => {});
    client.end(body);
    await started[i].promise;
    client.destroy();
  }
  expect(await aborted.promise).toMatchObject({ name: 'AbortError' });
  await leafSettled.promise;
});

test.each([false, true])(
  'decodes UTF-8 BOM/U+FFFD, rejects invalid UTF-8 and limits oversized bodies (paused: %s)',
  async paused => {
    const echo = vi.fn((_root: unknown, args: { text: string }) => args.text);
    const run = createRunner({
      schema: buildTestSchema('type Query { echo(text: String!): String! }'),
      resolvers: { 'Query.echo': echo },
      security: { http: { maxBodyBytes: 64 } },
    });
    const direct = createNodeHandler(run);
    const wrapped = createNodeHandler(request => run(request));
    const base = await listen((incoming, outgoing) => {
      if (paused) incoming.pause();
      return (incoming.url === '/direct' ? direct : wrapped)(incoming, outgoing);
    });
    const post = (path: string, body: Buffer) => {
      const headers = { 'content-type': 'application/json', 'content-length': body.byteLength };
      return read(base + path, { method: 'POST', headers }, body);
    };
    const cases: [number, Buffer][] = [
      [200, Buffer.from(JSON.stringify({ query: '{ echo(text: "replace \ufffd ok") }' }))],
      [
        200,
        Buffer.from([
          0xef,
          0xbb,
          0xbf,
          ...Buffer.from(JSON.stringify({ query: '{ echo(text: "bom") }' })),
        ]),
      ],
      ...[
        [],
        [0xc0, 0xaf],
        [0x80],
        [0xed, 0xa0, 0x80],
        [0xe2, 0x82],
        [0xef, 0xbb],
        [0xf4, 0x90, 0x80, 0x80],
        [0xef, 0xbb, 0xbf, 0xc0, 0xaf],
      ].map((bytes): [number, Buffer] => [400, Buffer.from(bytes)]),
    ];
    for (const [status, body] of cases) {
      const response = await post('/direct', body);
      expect(response.status).toBe(status);
      expect(response).toEqual(await post('/fetch', body));
    }
    echo.mockClear();
    const headers = { 'content-type': 'application/json', 'transfer-encoding': 'chunked' };
    const oversized = Buffer.from(JSON.stringify({ query: `{ echo(text: "${'x'.repeat(64)}") }` }));
    expect((await read(base + '/direct', { method: 'POST', headers }, oversized)).status).toBe(413);
    expect(echo).not.toHaveBeenCalled();
  },
);

test('aborts an HTTP/2 request reset before watchClose or during an async resolver', async () => {
  const greeting = vi.fn(() => 'Olá 🚀');
  const started = deferredPromise<void>();
  const aborted = deferredPromise<unknown>();
  const earlyRunner = createRunner({ schema, resolvers: { 'Query.greeting': greeting } });
  const earlyDirect = createNodeHandler(earlyRunner);
  const earlyWrapped = createNodeHandler(request => earlyRunner(request));
  const earlyPlain = createNodeHandler(
    createRunner({ schema, plainResolvers: { 'Query.greeting': greeting } }),
  );
  const asyncDirect = createNodeHandler(
    createRunner({
      schema,
      resolvers: {
        'Query.greeting': (_root, _args, _context, field) => {
          field.signal.addEventListener('abort', () => aborted.resolve(field.signal.reason), {
            once: true,
          });
          started.resolve();
          return new Promise<string>(() => {});
        },
      },
    }),
  );
  const earlyDone: Promise<void>[] = [];
  const writes = vi.fn();
  const client = await http2Client((incoming, outgoing) => {
    if (incoming.url?.startsWith('/async')) {
      asyncDirect(incoming, outgoing);
      return;
    }
    const stream = (incoming as IncomingMessage & Http2ServerRequest).stream;
    const writeHead = outgoing.writeHead.bind(outgoing);
    outgoing.writeHead = ((...args: Parameters<typeof writeHead>) => {
      writes();
      return writeHead(...args);
    }) as typeof outgoing.writeHead;
    earlyDone.push(
      (stream.closed ? Promise.resolve() : once(stream, 'close')).then(() =>
        (incoming.url?.startsWith('/plain')
          ? earlyPlain
          : incoming.url?.startsWith('/wrapped')
            ? earlyWrapped
            : earlyDirect)(incoming, outgoing),
      ),
    );
  });
  try {
    for (const path of ['/direct', '/plain', '/wrapped']) {
      const stream = client.request(
        { ':path': path + query('{ greeting }'), 'graphql-require-preflight': '1' },
        { endStream: true },
      );
      stream.close(constants.NGHTTP2_CANCEL);
    }
    await vi.waitFor(() => expect(earlyDone).toHaveLength(3));
    await Promise.all(earlyDone);
    expect(greeting).not.toHaveBeenCalled();
    expect(writes).not.toHaveBeenCalled();

    const body = JSON.stringify({ query: '{ greeting }' });
    const stream = client.request({
      ':method': 'POST',
      ':path': '/async',
      'content-type': 'application/json',
      'content-length': Buffer.byteLength(body),
    });
    stream.end(body);
    await started.promise;
    stream.close(constants.NGHTTP2_CANCEL);
    expect(await aborted.promise).toMatchObject({ name: 'AbortError' });
  } finally {
    client.destroy();
  }
});

test('accepts a mock request without a socket', async () => {
  const { incoming, outgoing, socket } = pendingResponse();
  Object.defineProperty(incoming, 'socket', { value: undefined });
  const handle = vi.fn(() => new Response(null));
  try {
    await createNodeHandler(handle)(incoming, outgoing);
    expect(handle).toHaveBeenCalledOnce();
    expect(outgoing.statusCode).toBe(200);
  } finally {
    socket.destroy();
  }
});
