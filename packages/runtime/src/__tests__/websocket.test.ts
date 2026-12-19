import { deferredPromise } from '../../../../verification/helpers/deferred';
import { buildTestSchema } from '../../../../verification/helpers/schema';
// @ref LLP 0016#websocket-adapter
import { once, on } from 'node:events';
import { createServer } from 'node:http';
import { runInNewContext } from 'node:vm';
import { StreamCancellation } from '@gqqql/execution/internal';
import { withIncrementalDirectives } from '@gqqql/schema/internal';
import { expect, test, vi } from 'vitest';
import WebSocket, { WebSocketServer } from 'ws';
import {
  createWebSocketRunner,
  graphqlTransportWs,
  markSafeError,
  type WebSocketOptions,
} from '../websocket';

const schema = buildTestSchema(`
  type Query { greeting: String! values: [Int!]! }
  type Mutation { closeBook: Int! }
  type Subscription { number: Int! }
`);

async function withSocket(
  options: Partial<WebSocketOptions>,
  run: (client: WebSocket) => Promise<void>,
  protocol: string = graphqlTransportWs,
) {
  const attach = createWebSocketRunner({
    schema,
    root: { greeting: 'héllo', values: [3, 4, 5] },
    ...options,
  });
  const server = createServer();
  const webSocketServer = new WebSocketServer({ server });
  webSocketServer.on('connection', socket => {
    const connection = attach({
      protocol: socket.protocol,
      send: text =>
        new Promise<void>((resolve, reject) =>
          socket.send(text, error => (error ? reject(error) : resolve())),
        ),
      close: (code, reason) => socket.close(code, reason),
    });
    socket.on('message', (bytes, binary) => {
      void connection.receive(binary ? '' : bytes.toString());
    });
    socket.once('close', connection.closed);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address() as { port: number };
  const client = new WebSocket('ws://127.0.0.1:' + address.port + '/graphql', protocol);
  try {
    await once(client, 'open');
    await run(client);
  } finally {
    client.terminate();
    for (const socket of webSocketServer.clients) socket.terminate();
    await new Promise<void>(resolve => webSocketServer.close(() => resolve()));
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
}

function wire(client: WebSocket) {
  const messages = on(client, 'message');
  return {
    send(message: object) {
      client.send(JSON.stringify(message));
    },
    read: async () => {
      const { value, done } = await messages.next();
      expect(done).toBe(false);
      return JSON.parse(value[0].toString());
    },
  };
}

test('shares admitted scalar constants between WebSocket operations on the same document', async () => {
  const coerceLiteral = vi.fn(() => 'accepted');
  await withSocket(
    {
      schema: buildTestSchema('scalar Token type Query { echo(value: Token): String }'),
      scalars: new Map([['Token', { coerceLiteral }]]),
      root: { echo: ({ value }: { value: string }) => value },
    },
    async client => {
      const { send, read } = wire(client);
      send({ type: 'connection_init' });
      expect(await read()).toEqual({ type: 'connection_ack' });
      for (const id of ['a', 'b']) {
        send({ type: 'subscribe', id, payload: { query: '{ echo(value: "token") }' } });
        expect(await read()).toEqual({ type: 'next', id, payload: { data: { echo: 'accepted' } } });
        expect(await read()).toEqual({ type: 'complete', id });
      }
    },
  );
  expect(coerceLiteral).toHaveBeenCalledOnce();
});

test('acknowledges, echoes ping payload, executes requests and sends terminal errors', async () => {
  let count = 0;
  await withSocket({ resolvers: { 'Mutation.closeBook': () => ++count } }, async client => {
    const { send, read } = wire(client);
    send({ type: 'ping', payload: { stamp: 3 } });
    expect(await read()).toEqual({ type: 'pong', payload: { stamp: 3 } });
    send({ type: 'connection_init' });
    expect(await read()).toEqual({ type: 'connection_ack' });
    send({ type: 'subscribe', id: 'q', payload: { query: '{ greeting }' } });
    expect(await read()).toEqual({
      type: 'next',
      id: 'q',
      payload: { data: { greeting: 'héllo' } },
    });
    expect(await read()).toEqual({ type: 'complete', id: 'q' });
    send({ type: 'subscribe', id: 'q', payload: { query: 'mutation { closeBook }' } });
    expect(await read()).toEqual({ type: 'next', id: 'q', payload: { data: { closeBook: 1 } } });
    expect(await read()).toEqual({ type: 'complete', id: 'q' });
    send({ type: 'subscribe', id: 'bad', payload: { query: '{ absent }' } });
    expect(await read()).toMatchObject({
      type: 'error',
      id: 'bad',
      payload: [{ message: expect.any(String) }],
    });
    send({ type: 'ping' });
    expect(await read()).toEqual({ type: 'pong' });
  });
});

for (const [write, HostPromise] of [
  ['synchronous', undefined],
  ['Promise subclass', class extends Promise<unknown> {}],
  ['cross-realm', runInNewContext('Promise') as PromiseConstructor],
] as const) {
  test.each(['complete', 'ping'])(
    'publishes a same-turn query before %s chained to a ' + write + ' pong',
    async type => {
      const frames: string[] = [];
      const greeting = HostPromise ? async () => 'hello' : () => 'hello';
      const connection = createWebSocketRunner({
        schema,
        resolvers: { 'Query.greeting': greeting },
      })({
        protocol: graphqlTransportWs,
        close: vi.fn(),
        send(text) {
          const frame = JSON.parse(text).type;
          frames.push(frame);
          if (frame === 'pong') return HostPromise?.resolve();
        },
      });
      await connection.receive('{"type":"connection_init"}');
      const follow = connection
        .receive('{"type":"ping"}')
        .then(() =>
          connection.receive(
            type === 'complete' ? '{"type":"complete","id":"q"}' : '{"type":"ping"}',
          ),
        );
      await connection.receive('{"type":"subscribe","id":"q","payload":{"query":"{ greeting }"}}');
      await follow;
      expect(frames).toEqual([
        'connection_ack',
        'pong',
        'next',
        'complete',
        ...(type === 'ping' ? ['pong'] : []),
      ]);
      connection.closed();
    },
  );
}

test('rejects an operation received before the acknowledgement write starts', async () => {
  const send = vi.fn();
  const close = vi.fn();
  const greeting = vi.fn(() => 'hello');
  const connection = createWebSocketRunner({ schema, resolvers: { 'Query.greeting': greeting } })({
    protocol: graphqlTransportWs,
    send,
    close,
  });
  try {
    await Promise.all([
      connection.receive(JSON.stringify({ type: 'connection_init' })),
      connection.receive(
        JSON.stringify({
          type: 'subscribe',
          id: 'early',
          payload: { query: '{ greeting }' },
        }),
      ),
    ]);
    expect(close).toHaveBeenCalledExactlyOnceWith(4401, 'Unauthorized');
    expect(send).not.toHaveBeenCalled();
    expect(greeting).not.toHaveBeenCalled();
  } finally {
    connection.closed();
  }
});

test('orders result frames after a delivered acknowledgement with pending backpressure', async () => {
  const ack = deferredPromise<void>();
  const delivered = deferredPromise<void>();
  const completed = deferredPromise<void>();
  const frames: string[] = [];
  const close = vi.fn();
  const greeting = vi.fn(() => 'hello');
  const readResolvers = vi.fn(() => ({ 'Query.greeting': greeting }));
  const options = {
    schema,
    get resolvers() {
      return readResolvers();
    },
  };
  const attach = createWebSocketRunner(options);
  const connection = attach({
    protocol: graphqlTransportWs,
    send(text) {
      const { type } = JSON.parse(text);
      frames.push(type);
      if (type === 'connection_ack') {
        delivered.resolve();
        return ack.promise;
      }
      if (type === 'complete') completed.resolve();
    },
    close,
  });
  const pending = connection.receive(JSON.stringify({ type: 'connection_init' }));
  const operation = (id: string) =>
    JSON.stringify({ type: 'subscribe', id, payload: { query: '{ greeting }' } });
  try {
    await delivered.promise;
    await connection.receive(operation('canceled'));
    await connection.receive(JSON.stringify({ type: 'complete', id: 'canceled' }));
    await connection.receive(operation('kept'));
    expect(readResolvers).not.toHaveBeenCalled();
    expect(greeting).not.toHaveBeenCalled();
    expect(frames).toEqual(['connection_ack']);
    ack.resolve();
    await completed.promise;
    expect(close).not.toHaveBeenCalled();
    expect(readResolvers).toHaveBeenCalledTimes(1);
    expect(greeting).toHaveBeenCalledTimes(1);
    expect(frames).toEqual(['connection_ack', 'next', 'complete']);
  } finally {
    connection.closed();
    ack.resolve();
    await pending;
  }
});

test('reports only admitted WebSocket operations and keeps observer failures private', async () => {
  const frames: unknown[] = [];
  const greeting = vi.fn();
  const onOperation = vi.fn(() => {
    throw markSafeError(new Error('private host failure'));
  });
  const connection = createWebSocketRunner({
    schema,
    onOperation,
    resolvers: { 'Query.greeting': greeting },
  })({
    protocol: graphqlTransportWs,
    send(text) {
      frames.push(JSON.parse(text));
    },
    close: vi.fn(),
  });
  await connection.receive('{"type":"connection_init"}');
  for (const query of [
    'query A { greeting } query B { greeting }',
    '{ missing }',
    'query Read { greeting }',
  ]) {
    await connection.receive(JSON.stringify({ type: 'subscribe', id: 'a', payload: { query } }));
  }
  connection.closed();
  expect(onOperation).toHaveBeenCalledExactlyOnceWith({
    operationId: 'a',
    name: 'Read',
    kind: 'query',
  });
  expect(greeting).not.toHaveBeenCalled();
  expect(frames).toHaveLength(4);
  expect(frames[3]).toEqual({
    type: 'error',
    id: 'a',
    payload: [{ message: 'Internal server error.', extensions: { code: 'INTERNAL_SERVER_ERROR' } }],
  });
});

test('waits for promised result writes before pulling the next event', async () => {
  const first = deferredPromise<void>();
  const release = deferredPromise<void>();
  const complete = deferredPromise<void>();
  const pulls: number[] = [];
  const events: number[] = [];
  const onOperation = vi.fn();
  const attach = createWebSocketRunner({
    schema,
    onOperation,
    subscribeResolvers: {
      'Subscription.number': async function* () {
        for (const number of [1, 2]) {
          pulls.push(number);
          yield { number };
        }
      },
    },
  });
  const connection = attach({
    protocol: graphqlTransportWs,
    send(text) {
      const message = JSON.parse(text);
      if (message.type === 'complete') complete.resolve();
      if (message.type !== 'next') return;
      const number = message.payload.data.number;
      events.push(number);
      if (number === 1) {
        first.resolve();
        return release.promise;
      }
    },
    close: vi.fn(),
  });
  try {
    await connection.receive('{"type":"connection_init"}');
    await connection.receive(
      '{"type":"subscribe","id":"a","payload":{"query":"subscription { number }"}}',
    );
    await first.promise;
    await new Promise<void>(resolve => setImmediate(resolve));
    expect(pulls).toEqual([1]);
    release.resolve();
    await complete.promise;
    expect(events).toEqual([1, 2]);
    expect(onOperation).toHaveBeenCalledExactlyOnceWith({
      operationId: 'a',
      name: null,
      kind: 'subscription',
    });
  } finally {
    release.resolve();
    connection.closed();
  }
});

test('rejects duplicate initialization while acknowledgement is pending', async () => {
  const ack = deferredPromise<void>();
  const close = vi.fn();
  const send = vi.fn(() => ack.promise);
  const connection = createWebSocketRunner({ schema })({
    protocol: graphqlTransportWs,
    send,
    close,
  });
  const init = JSON.stringify({ type: 'connection_init' });
  const pending = connection.receive(init);
  try {
    await Promise.resolve();
    expect(send).toHaveBeenCalledWith(JSON.stringify({ type: 'connection_ack' }));
    await connection.receive(init);
    expect(close).toHaveBeenCalledWith(4429, expect.any(String));
    expect(send).toHaveBeenCalledTimes(1);
  } finally {
    ack.resolve();
    await pending;
    connection.closed();
  }
});

test('multiplexes subscriptions and cancels them on complete or disconnect', async () => {
  const returned = vi.fn();
  const aborted = vi.fn();
  await withSocket(
    {
      subscribeResolvers: {
        'Subscription.number': (_parent, _args, _context, field) => {
          field.signal.addEventListener('abort', aborted);
          let first = true;
          let finish: (step: IteratorResult<{ number: number }>) => void;
          return {
            [Symbol.asyncIterator]() {
              return this;
            },
            next() {
              if (first) {
                first = false;
                return Promise.resolve({ done: false as const, value: { number: 42 } });
              }
              return new Promise<IteratorResult<{ number: number }>>(resolve => {
                finish = resolve;
              });
            },
            return() {
              returned();
              const end = { done: true as const, value: undefined };
              finish?.(end);
              return Promise.resolve(end);
            },
          };
        },
      },
    },
    async client => {
      const { send, read } = wire(client);
      send({ type: 'connection_init' });
      expect(await read()).toEqual({ type: 'connection_ack' });
      for (const id of ['a', 'b'])
        send({ type: 'subscribe', id, payload: { query: 'subscription { number }' } });
      const frames = [await read(), await read()];
      expect(frames.map(frame => frame.id).sort()).toEqual(['a', 'b']);
      for (const frame of frames)
        expect(frame).toMatchObject({ type: 'next', payload: { data: { number: 42 } } });
      send({ type: 'complete', id: 'a' });
      send({ type: 'complete', id: 'absent' });
      send({ type: 'ping' });
      expect(await read()).toEqual({ type: 'pong' });
      await vi.waitFor(() => expect(returned).toHaveBeenCalledTimes(1));
      const close = once(client, 'close');
      client.close();
      await close;
      await vi.waitFor(() => expect(returned).toHaveBeenCalledTimes(2));
      expect(aborted).toHaveBeenCalledTimes(2);
    },
  );
});

test('yields to the event loop while sending a ready list synchronously', async () => {
  const attach = createWebSocketRunner({
    schema: withIncrementalDirectives(schema),
    root: { values: Array.from({ length: 20_000 }, (_, i) => i) },
  });
  let frames = 0;
  const sample = deferredPromise<number>();
  const complete = deferredPromise<void>();
  const connection = attach({
    protocol: graphqlTransportWs,
    close: vi.fn(),
    send(text) {
      const { type } = JSON.parse(text);
      if (type === 'next' && ++frames === 1) setImmediate(() => sample.resolve(frames));
      if (type === 'complete') complete.resolve();
    },
  });
  await connection.receive('{"type":"connection_init"}');
  await connection.receive(
    '{"type":"subscribe","id":"s","payload":{"query":"{ values @stream(initialCount: 0) }"}}',
  );
  await complete.promise;
  expect(await sample.promise).toBeLessThan(frames);
  connection.closed();
});

test('delivers incremental results before complete', async () => {
  await withSocket({ schema: withIncrementalDirectives(schema) }, async client => {
    const { send, read } = wire(client);
    send({ type: 'connection_init' });
    await read();
    const id = 's"\\\n🍓';
    send({ type: 'subscribe', id, payload: { query: '{ values @stream(initialCount: 1) }' } });
    expect(await read()).toMatchObject({
      type: 'next',
      id,
      payload: { data: { values: [3] }, hasNext: true },
    });
    const items: number[] = [];
    for (;;) {
      const frame = await read();
      expect(frame.id).toBe(id);
      expect(frame.type).toBe('next');
      for (const patch of frame.payload.incremental ?? []) items.push(...patch.items);
      if (!frame.payload.hasNext) break;
    }
    expect(items).toEqual([4, 5]);
    expect(await read()).toEqual({ type: 'complete', id });
  });
});

test('reuses the first parse across WebSocket operations', async () => {
  const documents = new Set<object>();
  await withSocket(
    {
      additionalRules: [
        context => {
          documents.add(context.document);
          return {};
        },
      ],
    },
    async client => {
      const { send, read } = wire(client);
      send({ type: 'connection_init' });
      await read();
      for (const id of ['first', 'second']) {
        send({ type: 'subscribe', id, payload: { query: '{ greeting }' } });
        expect(await read()).toMatchObject({
          type: 'next',
          id,
          payload: { data: { greeting: 'héllo' } },
        });
        expect(await read()).toEqual({ type: 'complete', id });
      }
    },
  );
  expect(documents.size).toBe(1);
  expect(Object.isFrozen([...documents][0])).toBe(process.env.NODE_ENV === 'development');
});

test('validates a cached document separately for incremental queries and subscriptions', async () => {
  await withSocket({ schema: withIncrementalDirectives(schema) }, async client => {
    const { send, read } = wire(client);
    send({ type: 'connection_init' });
    expect(await read()).toEqual({ type: 'connection_ack' });
    const query = 'query Read { values @stream(initialCount: 5) } subscription Watch { number }';
    send({ type: 'subscribe', id: 'read', payload: { query, operationName: 'Read' } });
    expect(await read()).toMatchObject({
      type: 'next',
      id: 'read',
      payload: { data: { values: [3, 4, 5] } },
    });
    expect(await read()).toEqual({ type: 'complete', id: 'read' });
    send({ type: 'subscribe', id: 'again', payload: { query, operationName: 'Read' } });
    expect(await read()).toMatchObject({
      type: 'next',
      id: 'again',
      payload: { data: { values: [3, 4, 5] } },
    });
    expect(await read()).toEqual({ type: 'complete', id: 'again' });
    send({ type: 'subscribe', id: 'watch', payload: { query, operationName: 'Watch' } });
    expect(await read()).toMatchObject({
      type: 'error',
      id: 'watch',
      payload: [{ message: expect.stringContaining('stream') }],
    });
  });
});

test.each([
  { phase: 'subscription setup', query: 'subscription { number }' },
  { phase: 'input', query: 'query($key: Key!) { field(key: $key) }', variables: { key: 'x' } },
  { phase: 'validation', query: '{ field(key: "x") }' },
])('releases the ID without retrying an unencodable $phase error', async ({ query, variables }) => {
  const fail = vi.fn(() => {
    throw markSafeError({ message: 'Failed', extensions: { value: 1n } });
  });
  const frames: unknown[] = [];
  const close = vi.fn();
  const connection = createWebSocketRunner({
    schema: buildTestSchema(
      'scalar Key type Query { field(key: Key!): Int } type Subscription { number: Int }',
    ),
    subscribeResolvers: { 'Subscription.number': fail },
    scalars: new Map([['Key', { coerceInput: fail, coerceLiteral: fail }]]),
  })({
    protocol: graphqlTransportWs,
    close,
    send(text) {
      frames.push(JSON.parse(text));
    },
  });
  await connection.receive('{"type":"connection_init"}');
  await connection.receive(
    JSON.stringify({ type: 'subscribe', id: 'q', payload: { query, variables } }),
  );
  expect(fail).toHaveBeenCalledOnce();
  expect(frames).toEqual([{ type: 'connection_ack' }]);
  await connection.receive('{"type":"subscribe","id":"q","payload":{"query":"{ __typename }"}}');
  expect(frames.slice(1)).toEqual([
    { type: 'next', id: 'q', payload: { data: { __typename: 'Query' } } },
    { type: 'complete', id: 'q' },
  ]);
  expect(close).not.toHaveBeenCalled();
  connection.closed();
});

test('closes with 1011 when a queued admission error cannot be encoded', async () => {
  const ack = deferredPromise<void>();
  const close = vi.fn();
  const send = vi.fn(() => ack.promise);
  const connection = createWebSocketRunner({ schema })({
    protocol: graphqlTransportWs,
    send,
    close,
  });
  const pending = connection.receive('{"type":"connection_init"}');
  await Promise.resolve();
  expect(send).toHaveBeenCalledExactlyOnceWith('{"type":"connection_ack"}');
  await connection.receive('{"type":"subscribe","id":"q","payload":{"query":"{"}}');
  const encode = vi.spyOn(JSON, 'stringify').mockImplementationOnce(() => {
    throw new TypeError('Encoding failed');
  });
  try {
    ack.resolve();
    await pending;
    await new Promise(resolve => setImmediate(resolve));
    expect(encode.mock.calls[0][0]).toMatchObject({ type: 'error', id: 'q' });
    expect(close).toHaveBeenCalledExactlyOnceWith(1011, 'Unable to send GraphQL response');
  } finally {
    encode.mockRestore();
    connection.closed();
  }
});

test.each(['before', 'after'])(
  'closes with 1011 for an unencodable source failure %s the first yield',
  async when => {
    const failure = markSafeError({ message: 'Failed', extensions: { value: 1n } });
    const closed = deferredPromise<[number, string]>();
    const frames: unknown[] = [];
    const connection = createWebSocketRunner({
      schema,
      subscribeResolvers: {
        'Subscription.number': async function* () {
          if (when === 'after') yield { number: 1 };
          throw failure;
        },
      },
    })({
      protocol: graphqlTransportWs,
      send(text) {
        frames.push(JSON.parse(text));
      },
      close(code, reason) {
        closed.resolve([code, reason]);
      },
    });
    await connection.receive('{"type":"connection_init"}');
    await connection.receive(
      JSON.stringify({ type: 'subscribe', id: '1', payload: { query: 'subscription { number }' } }),
    );
    expect(await closed.promise).toEqual([1011, 'Unable to send GraphQL response']);
    expect(frames).toEqual([
      { type: 'connection_ack' },
      ...(when === 'after' ? [{ type: 'next', id: '1', payload: { data: { number: 1 } } }] : []),
    ]);
  },
);

test('reserves a synchronous operation ID until its result can be published', async () => {
  const close = vi.fn();
  const send = vi.fn();
  const connection = createWebSocketRunner({ schema, root: { greeting: 'Hello' } })({
    protocol: graphqlTransportWs,
    send,
    close,
  });
  await connection.receive('{"type":"connection_init"}');
  const subscribe = JSON.stringify({
    type: 'subscribe',
    id: 'q',
    payload: { query: '{ greeting }' },
  });
  await Promise.all([connection.receive(subscribe), connection.receive(subscribe)]);
  expect(close).toHaveBeenCalledExactlyOnceWith(4409, 'Operation ID already subscribed');
  expect(send).toHaveBeenCalledExactlyOnceWith('{"type":"connection_ack"}');
});

test('cancels a synchronous result before publication and during a pending write without completing its replacement', async () => {
  const pending = deferredPromise<void>();
  const frames: unknown[] = [];
  const close = vi.fn();
  let calls = 0;
  const connection = createWebSocketRunner({
    schema,
    resolvers: { 'Query.greeting': () => String(++calls) },
  })({
    protocol: graphqlTransportWs,
    close,
    send(text) {
      const frame = JSON.parse(text);
      frames.push(frame);
      if (frame.payload?.data.greeting === '2') return pending.promise;
    },
  });
  const subscribe = JSON.stringify({
    type: 'subscribe',
    id: 'q',
    payload: { query: '{ greeting }' },
  });
  const cancel = '{"type":"complete","id":"q"}';
  await connection.receive('{"type":"connection_init"}');
  await Promise.all([connection.receive(subscribe), connection.receive(cancel)]);
  await connection.receive(subscribe);
  await connection.receive(cancel);
  await connection.receive(subscribe);
  pending.resolve();
  await pending.promise;
  await connection.receive('{"type":"ping"}');
  expect(frames).toEqual([
    { type: 'connection_ack' },
    { type: 'next', id: 'q', payload: { data: { greeting: '2' } } },
    { type: 'next', id: 'q', payload: { data: { greeting: '3' } } },
    { type: 'complete', id: 'q' },
    { type: 'pong' },
  ]);
  expect(close).not.toHaveBeenCalled();
  connection.closed();
});

test.each(['{ greeting }', 'mutation { closeBook }', '{ greeting ... @defer { values } }'])(
  'aborts pending resolver work on complete and disconnect for %s',
  async query => {
    const signals: AbortSignal[] = [];
    const frames: string[] = [];
    const coordinate = query.startsWith('mutation') ? 'Mutation.closeBook' : 'Query.greeting';
    const connection = createWebSocketRunner({
      schema: query.includes('@defer') ? withIncrementalDirectives(schema) : schema,
      resolvers: {
        [coordinate]: (_, __, ___, field) => {
          signals.push(field.signal);
          return new Promise(() => {});
        },
      },
    })({
      protocol: graphqlTransportWs,
      close: vi.fn(),
      send(text) {
        frames.push(text);
      },
    });
    await connection.receive('{"type":"connection_init"}');
    const subscribe = JSON.stringify({ type: 'subscribe', id: '1', payload: { query } });
    for (let i = 0; i < 4; i++) {
      await connection.receive(subscribe);
      expect(signals[i]).toBeInstanceOf(AbortSignal);
      expect(signals[i].aborted).toBe(false);
      if (i === 3) connection.closed();
      else await connection.receive('{"type":"complete","id":"1"}');
      expect(signals[i].aborted).toBe(true);
    }
    expect(frames).toEqual(['{"type":"connection_ack"}']);
  },
);

test('handles a rejected acknowledgement even if closing the failed socket throws', async () => {
  const close = vi.fn(() => {
    throw new Error('close failed');
  });
  const connection = createWebSocketRunner({ schema })({
    protocol: graphqlTransportWs,
    send: () => Promise.reject(new Error('send failed')),
    close,
  });
  await connection.receive('{"type":"connection_init"}');
  expect(close).toHaveBeenCalledExactlyOnceWith(1011, 'Unable to send GraphQL response');
});

test('rejects receive when the host throws closing a malformed frame', async () => {
  const error = new Error('close failed');
  const connection = createWebSocketRunner({ schema })({
    protocol: graphqlTransportWs,
    send: vi.fn(),
    close() {
      throw error;
    },
  });
  await expect(connection.receive('?')).rejects.toBe(error);
});

test('drops late results when a canceled operation ID is reused', async () => {
  const { promise: started, resolve: start } = deferredPromise<void>();
  const { promise: late, resolve: settle } = deferredPromise<string>();
  const abort = vi.fn();
  let calls = 0;
  await withSocket(
    {
      resolvers: {
        'Query.greeting': (_parent, _args, _context, field) => {
          if (calls++ > 0) return 'replacement';
          field.signal.addEventListener('abort', abort, { once: true });
          start();
          return late;
        },
      },
    },
    async client => {
      const { send, read } = wire(client);
      send({ type: 'connection_init' });
      expect(await read()).toEqual({ type: 'connection_ack' });
      const operation = { type: 'subscribe', id: 'q', payload: { query: '{ greeting }' } };
      send(operation);
      await started;
      send({ type: 'complete', id: 'q' });
      send(operation);
      expect(await read()).toEqual({
        type: 'next',
        id: 'q',
        payload: { data: { greeting: 'replacement' } },
      });
      expect(await read()).toEqual({ type: 'complete', id: 'q' });
      expect(abort).toHaveBeenCalledTimes(1);
      settle('late');
      send({ type: 'ping' });
      expect(await read()).toEqual({ type: 'pong' });
    },
  );
});

test.each([
  { code: 4400, frames: ['?'] },
  { code: 4401, frames: [{ type: 'subscribe', id: 'first', payload: { query: '{ greeting }' } }] },
  { code: 4429, frames: [{ type: 'connection_init' }, { type: 'connection_init' }] },
  {
    code: 4409,
    frames: Array.from({ length: 2 }, () => ({
      type: 'subscribe',
      id: 'same',
      payload: { query: '{ greeting }' },
    })),
  },
  { code: 4408, frames: [] },
  { code: 4406, frames: [], protocol: 'graphql-ws' },
])('closes the socket with $code', async ({ code, frames, protocol }) => {
  await withSocket(
    {
      connectionInitWaitTimeout: 150,
      resolvers: {
        'Query.greeting': (_parent, _args, _context, field) =>
          new Promise(resolve => {
            field.signal.addEventListener('abort', () => resolve('canceled'), { once: true });
          }),
      },
    },
    async client => {
      const close = once(client, 'close');
      if (code === 4409) {
        const { send, read } = wire(client);
        send({ type: 'connection_init' });
        expect(await read()).toEqual({ type: 'connection_ack' });
      }
      for (const frame of frames)
        client.send(typeof frame === 'string' ? frame : JSON.stringify(frame));
      expect((await close)[0]).toBe(code);
    },
    protocol,
  );
});

test('uses the initialization payload for connection context and forwards cache and phase options', async () => {
  const phases: string[] = [];
  const cache = new Map();
  const init = vi.fn(async payload => payload.name);
  const frames: unknown[] = [];
  const attach = createWebSocketRunner<string>({
    schema,
    parseCache: cache,
    onPhase: phase => phases.push(phase),
    onConnectionInit: init,
    resolvers: { 'Query.greeting': (_root, _args, context) => context },
  });
  const connection = attach(
    {
      protocol: graphqlTransportWs,
      send(text) {
        frames.push(JSON.parse(text));
      },
      close: vi.fn(),
    },
    'fallback',
  );
  await connection.receive('{"type":"connection_init","payload":{"name":"hello"}}');
  await connection.receive('{"type":"subscribe","id":"a","payload":{"query":"{ greeting }"}}');
  connection.closed();
  expect(init).toHaveBeenCalledExactlyOnceWith({ name: 'hello' });
  expect(frames).toEqual([
    { type: 'connection_ack' },
    { type: 'next', id: 'a', payload: { data: { greeting: 'hello' } } },
    { type: 'complete', id: 'a' },
  ]);
  expect(cache.size).toBe(1);
  expect(phases).toEqual(['parse', 'validate', 'plan', 'execute', 'serialize']);
});

test('rejects failed initialization without sending sensitive diagnostics or acknowledging', async () => {
  const close = vi.fn();
  const send = vi.fn();
  const connection = createWebSocketRunner<unknown>({
    schema,
    onConnectionInit: async () => {
      throw new Error('private');
    },
  })({ protocol: graphqlTransportWs, close, send });
  await connection.receive('{"type":"connection_init"}');
  expect(close).toHaveBeenCalledExactlyOnceWith(4403, 'Forbidden');
  expect(send).not.toHaveBeenCalled();
});

test('keeps a subscription unauthorized while connection context is pending', async () => {
  const close = vi.fn();
  const send = vi.fn();
  const pending = deferredPromise<void>();
  const connection = createWebSocketRunner({
    schema,
    onConnectionInit: () => pending.promise,
  })({ protocol: graphqlTransportWs, close, send });
  const init = connection.receive('{"type":"connection_init"}');
  await Promise.resolve();
  await connection.receive('{"type":"subscribe","id":"a","payload":{"query":"{ greeting }"}}');
  pending.resolve();
  await init;
  expect(close).toHaveBeenCalledExactlyOnceWith(4401, 'Unauthorized');
  expect(send).not.toHaveBeenCalled();
});

test.each([
  ['{', 'JSON'],
  ['[]', 'object'],
  ['{"type":"connection_init","payload":[]}', 'payload'],
  ['{"type":"subscribe","id":"a","payload":{"query":"{ greeting }","variables":[]}}', 'variables'],
  ['{"type":"subscribe","id":1}', 'string'],
  ['{"type":"unknown","id":"a"}', 'type'],
])('identifies the cause of a malformed WebSocket frame %#', async (frame, cause) => {
  const close = vi.fn();
  const connection = createWebSocketRunner({ schema })({
    protocol: graphqlTransportWs,
    close,
    send: vi.fn(),
  });
  await connection.receive(frame);
  expect(close).toHaveBeenCalledWith(4400, expect.stringContaining(cause));
});

test('binds enum inputs and property results to the WebSocket runner snapshot', async () => {
  const members = new Map([['OPEN', 'open']]);
  const seen: unknown[] = [];
  await withSocket(
    {
      schema: buildTestSchema('enum State { OPEN } type Query { echo(s:State!):State! }'),
      enumValues: new Map([['State', members]]),
      root: {
        echo: ({ s }: { s: string }) => {
          seen.push(s);
          return s;
        },
      },
    },
    async client => {
      members.clear();
      const { send, read } = wire(client);
      send({ type: 'connection_init' });
      expect(await read()).toEqual({ type: 'connection_ack' });
      for (const id of ['a', 'b']) {
        send({ type: 'subscribe', id, payload: { query: '{ echo(s:OPEN) }' } });
        expect(await read()).toEqual({ type: 'next', id, payload: { data: { echo: 'OPEN' } } });
        expect(await read()).toEqual({ type: 'complete', id });
      }
    },
  );
  expect(seen).toEqual(['open', 'open']);
});

test('scopes observer metadata to each attachment and protocol ID', async () => {
  const onOperation = vi.fn(),
    onPhase = vi.fn();
  const attach = createWebSocketRunner<undefined, { viewer: number }>({
    schema,
    onOperation,
    onPhase,
  });
  await Promise.all(
    [1, 2].map(async viewer => {
      const metadata = { viewer };
      const socket = attach(
        { protocol: graphqlTransportWs, send() {}, close() {} },
        undefined,
        metadata,
      );
      await socket.receive('{"type":"connection_init"}');
      await socket.receive(
        JSON.stringify({ type: 'subscribe', id: String(viewer), payload: { query: '{greeting}' } }),
      );
      socket.closed();
      expect(onOperation).toHaveBeenCalledWith(
        expect.objectContaining({ metadata, operationId: String(viewer) }),
      );
      expect(
        onPhase.mock.calls.some(
          ([phase, , value, , id]) =>
            phase === 'plan' && value === metadata && id === String(viewer),
        ),
      ).toBe(true);
    }),
  );
  expect(onOperation).toHaveBeenCalledTimes(2);
});

test.each(['complete', 'disconnect'])(
  'detaches a pending registration on WebSocket %s',
  async mode => {
    const digest = deferredPromise<ArrayBuffer>();
    const spy = vi.spyOn(crypto.subtle, 'digest').mockReturnValueOnce(digest.promise);
    const listen = vi.spyOn(StreamCancellation.prototype, 'addEventListener');
    const documentId = 'sha256:' + '0'.repeat(64);
    const onOperation = vi.fn();
    const send = vi.fn();
    try {
      const attach = createWebSocketRunner({
        schema,
        root: { greeting: 'hello' },
        trustedDocuments: new Map([[documentId, '{ greeting }']]),
        onOperation,
      });
      const connection = attach({ protocol: graphqlTransportWs, send, close: vi.fn() });
      await connection.receive('{"type":"connection_init"}');
      const subscribe = JSON.stringify({ type: 'subscribe', id: 'a', payload: { documentId } });
      await connection.receive(subscribe);
      expect(listen).toHaveBeenCalledOnce();
      if (mode === 'complete') {
        await connection.receive('{"type":"complete","id":"a"}');
        await connection.receive(subscribe);
      } else connection.closed();
      expect(listen.mock.instances[0]).toMatchObject({ aborted: true });
      digest.resolve(new ArrayBuffer(32));
      await new Promise(resolve => setImmediate(resolve));
      expect(onOperation).toHaveBeenCalledTimes(mode === 'complete' ? 1 : 0);
      expect(send.mock.calls.map(([text]) => JSON.parse(text).type)).toEqual(
        mode === 'complete' ? ['connection_ack', 'next', 'complete'] : ['connection_ack'],
      );
      connection.closed();
    } finally {
      listen.mockRestore();
      spy.mockRestore();
    }
  },
);
