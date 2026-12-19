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
import { createFetchHandler } from '../fetch';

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

test('the shared Node transport accepts mixed-case header lookups from other runner builds', async () => {
  const handler = createNodeHandler(createRunner({ schema, root }));
  const base = await listen(handler);
  const response = await fetch(base + query('{greeting}'), {
    headers: { AcCePt: 'application/json', 'GraphQL-Require-Preflight': '1' },
  });
  expect(response.headers.get('content-type')).toContain('application/json');
  expect(() => createNodeHandler({ ...createRunner({ schema }) })).toThrow(/compatible/);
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

test('shares invocation metadata across batch contexts and checks envelopes before writes', async () => {
  const inputs: object[] = [];
  const write = vi.fn(() => 'updated');
  const runner = createRunner<number, object>({
    schema,
    batching: { maxOperations: 3, maxConcurrency: 2 },

    createContext({ metadata, batchIndex: index }) {
      inputs.push(metadata);
      return index!;
    },
    resolvers: {
      'Query.greeting': (_, _args, index) => 'hello ' + index,
      'Mutation.greet': write,
    },
  });
  const handle = createNodeHandler(runner, { batching: true, http: { maxBodyBytes: 128 } });
  const base = await listen((req, res) => handle(req, res, {}));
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
    { batching: true },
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
  const runner = createRunner({ schema, root });
  const direct = createNodeHandler(runner);
  const wrapped = createFetchHandler(runner);
  const base = await listen((incoming, outgoing) => {
    const target = decodeURIComponent(incoming.url!.slice(1));
    Object.assign(incoming, { originalUrl: target });
    return direct(incoming, outgoing);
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
    const native = await read(url, { headers });
    const response = await wrapped(new Request(base + target, { headers }));
    expect(native.status).toBe(response.status);
    expect(native.body.toString()).toBe(await response.text());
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
  const handleFetch = createFetchHandler(handle);
  const base = await listen(createNodeHandler(handle));
  const selection = query('{ greeting item { label } }');
  const fetchQuery = await handleFetch(
    new Request(base + selection, { headers: { 'GraphQL-Require-Preflight': '1' } }),
  );
  const nodeQuery = await read(base + selection, { headers: { 'GraphQL-Require-Preflight': '1' } });
  expect(nodeQuery.status).toBe(200);
  expect(JSON.parse(nodeQuery.body.toString())).toEqual({
    data: { greeting: 'explicit', item: { label: 'fallback' } },
  });
  expect(await fetchQuery.text()).toBe(nodeQuery.body.toString());

  const init = { headers: { accept: sse, 'GraphQL-Require-Preflight': '1' } };
  const fetchStream = await handleFetch(new Request(base + query(subscription), init));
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

test('matches Fetch response headers and bytes for JSON, errors, HEAD and all streaming representations', async () => {
  const runner = createRunner({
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
  const direct = createNodeHandler(runner);
  const wrapped = createFetchHandler(runner);
  const base = await listen(direct);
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
    if (method === 'TRACE') {
      expect(native.status).toBe(400);
      continue;
    }
    const response = await wrapped(
      new Request(base + query(source), {
        method,
        headers: { accept, 'GraphQL-Require-Preflight': '1' },
      }),
    );
    expect(native.status).toBe(response.status);
    for (const [name, value] of response.headers) expect(native.headers[name]).toBe(value);
    expect(native.body).toEqual(Buffer.from(await response.arrayBuffer()));
  }
  for (const body of ['{broken', Buffer.from([0xc0, 0xaf])]) {
    const options = {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'transfer-encoding': 'chunked' },
    };
    expect(await read(base + '/direct', options, body)).toEqual(
      expect.objectContaining({
        status: (
          await wrapped(
            new Request(base, {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body,
            }),
          )
        ).status,
      }),
    );
  }
});

test('waits for Node drain before pulling another native SSE frame', async () => {
  const blocked = deferredPromise<{ pulls: number; needsDrain: boolean }>();
  const release = deferredPromise<void>();
  let pulls = 0;
  const event = 'x'.repeat(128 * 1024);
  const runner = createRunner({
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
  const handler = createNodeHandler(runner);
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

test('accepts bodyless HTTP/2 requests', async () => {
  const runner = createRunner({ schema, root });
  const client = await http2Client(createNodeHandler(runner));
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

test.each(['direct', 'context'])(
  'reads and limits lengthless HTTP/2 DATA with %s handling',
  async mode => {
    const body = JSON.stringify({ query: 'mutation { greet }' });
    const greet = vi.fn(() => 'done');
    const context = vi.fn(() => undefined);
    const runner = createRunner({
      schema,
      plainResolvers: { 'Mutation.greet': greet },

      createContext: mode === 'context' ? context : undefined,
    });
    const client = await http2Client(
      createNodeHandler(runner, { http: { maxBodyBytes: body.length } }),
    );
    try {
      const methods = ['POST', 'GET', 'HEAD', 'get', 'head'];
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
      if (mode === 'context') expect(context).toHaveBeenCalledOnce();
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
        createContext(request) {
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
  const runner = createRunner({ schema, root });
  const direct = createNodeHandler(runner);

  const base = await listen((incoming, outgoing) => {
    incoming.method = 'post';
    incoming.headers['content-encoding'] = ' identity\t';
    direct(incoming, outgoing);
  });
  const body = '{"query":"{ greeting }"}';
  const options = { method: 'POST', headers: { 'content-type': 'application/json' } };
  const native = await read(base + '/direct', options, body);
  expect(native.status).toBe(200);
  expect(JSON.parse(native.body.toString())).toEqual({ data: { greeting: root.greeting } });
});

test('yields to the event loop while streaming a ready list over multipart', async () => {
  const runner = createRunner({
    schema: withIncrementalDirectives(schema),
    root: { numbers: Array.from({ length: 20_000 }, (_, i) => i) },
  });
  const runFetch = createFetchHandler(runner);
  const handler = createNodeHandler(runner);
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
  const expected = await runFetch(new Request(url, { headers }));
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

test('accepts IPv4, loopback IPv6 and 5-digit ports, rejects invalid hosts', async () => {
  const direct = createNodeHandler(createRunner({ schema, root }));
  const base = await listen(direct);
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
  for (const host of [
    '127.0.0.1:',
    '[::1]:',
    '127.0.0.01:8080',
    'localhost:080',
    'xn--nxasmq6b.com',
  ])
    expect((await post('/graphql', host)).status).toBe(200);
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
    const runner = createRunner({
      schema: buildTestSchema('type Query { echo(text: String!): String! }'),
      resolvers: { 'Query.echo': echo },
    });
    const direct = createNodeHandler(runner, { http: { maxBodyBytes: 64 } });

    const base = await listen((incoming, outgoing) => {
      if (paused) incoming.pause();
      return direct(incoming, outgoing);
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
        (incoming.url?.startsWith('/plain') ? earlyPlain : earlyDirect)(incoming, outgoing),
      ),
    );
  });
  try {
    for (const path of ['/direct', '/plain']) {
      const stream = client.request(
        { ':path': path + query('{ greeting }'), 'graphql-require-preflight': '1' },
        { endStream: true },
      );
      stream.close(constants.NGHTTP2_CANCEL);
    }
    await vi.waitFor(() => expect(earlyDone).toHaveLength(2));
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
  const handle = createRunner({ schema, root });
  incoming.url = '/' + query('{greeting}');
  incoming.method = 'GET';
  incoming.headers.accept = json;
  try {
    await createNodeHandler(handle)(incoming, outgoing);

    expect(outgoing.statusCode).toBe(200);
  } finally {
    socket.destroy();
  }
});

test('shares one cache across decoded, Fetch and Node with independent endpoint policies', async () => {
  const cache = new Map();
  const set = vi.fn((key, value) => cache.set(key, value));
  const phases = vi.fn();
  const calls = vi.fn();
  type Metadata = { viewer: string };
  const runner = createRunner<string, Metadata>({
    schema,
    batching: { maxOperations: 2 },
    parseCache: { get: key => cache.get(key), set },
    createContext(info) {
      calls(info.metadata, info.batchIndex);
      return info.metadata.viewer;
    },
    plainResolvers: { 'Query.greeting': (_, __, viewer) => viewer },
    onPhase: phases,
  });
  const body = { query: '{greeting}' };
  const one = { viewer: 'one' },
    two = { viewer: 'two' },
    three = { viewer: 'three' };
  const single = createFetchHandler(runner);
  const limited = createFetchHandler(runner, { http: { maxBodyBytes: 1 } });
  const many = createFetchHandler(runner, { batching: true });
  const node = createNodeHandler(runner, { batching: true });
  const url = await listen((req, res) => node(req, res, three));
  const post = () =>
    new Request(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify([body]),
    });
  expect((await runner.run(body, { metadata: one })).result.data).toEqual({ greeting: 'one' });
  expect((await single(post(), two)).status).toBe(422);
  expect((await limited(post(), two)).status).toBe(413);
  phases.mockClear();
  expect(await (await many(post(), two)).json()).toEqual([{ data: { greeting: 'two' } }]);
  expect(await (await fetch(post())).json()).toEqual([{ data: { greeting: 'three' } }]);
  expect(set).toHaveBeenCalledTimes(1);
  expect(calls.mock.calls).toEqual([
    [one, undefined],
    [two, 0],
    [three, 0],
  ]);
  expect(
    phases.mock.calls
      .filter(([phase]) => phase === 'serialize')
      .map(([, , metadata, index]) => [metadata, index]),
  ).toEqual([
    [two, undefined],
    [three, undefined],
  ]);
});

test('a native disconnect releases the handler during trusted registration', async () => {
  const digest = deferredPromise<ArrayBuffer>();
  const spy = vi.spyOn(crypto.subtle, 'digest').mockReturnValueOnce(digest.promise);
  const documentId = 'sha256:' + '0'.repeat(64);
  const createContext = vi.fn();
  const { incoming, outgoing, socket } = pendingResponse();
  try {
    const runner = createRunner({
      schema,
      root,
      trustedDocuments: new Map([[documentId, '{ greeting }']]),
      createContext,
    });
    incoming.url = '/?documentId=' + documentId;
    incoming.headers.accept = 'application/json';
    const initial = outgoing.listenerCount('close');
    const response = createNodeHandler(runner)(incoming, outgoing);
    await vi.waitFor(() => expect(outgoing.listenerCount('close')).toBeGreaterThan(initial));
    socket.destroy();
    await response;
    expect(outgoing.headersSent).toBe(false);
    digest.resolve(new ArrayBuffer(32));
    await runner.ready;
    expect(createContext).not.toHaveBeenCalled();
  } finally {
    socket.destroy();
    spy.mockRestore();
  }
});
