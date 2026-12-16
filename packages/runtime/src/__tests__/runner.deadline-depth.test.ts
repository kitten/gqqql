import { deferredPromise } from '../../../../verification/helpers/deferred';
import { buildTestSchema } from '../../../../verification/helpers/schema';
import { deadlineExceeded } from '@gqqql/execution/internal';
import { schemaFromSDL } from '@gqqql/schema';
import { parseSchema } from '@gqqql/schema-parser';
import { afterEach, expect, test, vi } from 'vitest';
import { createRunner } from '../runner';
import { createWebSocketRunner, graphqlTransportWs } from '../websocket';

const endpoint = 'http://localhost/graphql';
const host = { context: undefined };
const timeout = {
  message: 'The GraphQL operation deadline was exceeded.',
  extensions: { code: 'OPERATION_TIMEOUT' },
};

function post(query: string, accept = 'application/graphql-response+json'): Request {
  return new Request(endpoint, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept,
    },
    body: JSON.stringify({ query }),
  });
}

function busyWait(ms: number): void {
  const until = performance.now() + ms;
  let spins = 0;
  while (performance.now() < until) spins++;
  void spins;
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

test('prevents later mutation root writes when an earlier mutation exceeds mutationMs', async () => {
  const schema = buildTestSchema(
    'type Query { ok: Int } type Mutation { first: String second: String }',
  );
  const second = vi.fn(() => 'written-second');
  const run = createRunner({
    schema,
    security: { deadlines: { mutationMs: 15 }, maskErrors: false },
    plainResolvers: {
      'Mutation.first': () => {
        busyWait(25);
        return 'written-first';
      },
      'Mutation.second': second,
    },
  });

  const response = await run(post('mutation { first second }'));
  expect(second).not.toHaveBeenCalled();
  expect(response.status).toBe(294);
  expect(await response.json()).toEqual({
    data: { first: 'written-first', second: null },
    errors: [{ ...timeout, path: ['second'] }],
  });
});

test('prevents later mutation root writes when an async mutation resolves past mutationMs before its timer fires', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const clock = vi.spyOn(performance, 'now').mockReturnValue(0);
  const schema = buildTestSchema(
    'type Query { ok: Int } type Mutation { first: String second: String }',
  );
  const started = deferredPromise<void>();
  const pending = deferredPromise<string>();
  const second = vi.fn(() => 'written-second');
  const run = createRunner({
    schema,
    security: { deadlines: { mutationMs: 15 }, maskErrors: false },
    plainResolvers: {
      'Mutation.first': () => {
        started.resolve();
        return pending.promise;
      },
      'Mutation.second': second,
    },
  });

  const responsePromise = run(post('mutation { first second }'));
  await started.promise;
  clock.mockReturnValue(20);
  pending.resolve('written-first');
  const response = await responsePromise;

  expect(second).not.toHaveBeenCalled();
  expect(response.status).toBe(294);
  expect(await response.json()).toEqual({
    data: { first: null, second: null },
    errors: [
      { ...timeout, path: ['first'] },
      { ...timeout, path: ['second'] },
    ],
  });
  expect(vi.getTimerCount()).toBe(0);
});

test('reports publication timeout with HTTP 294 for a flat wall-clock query exceeding queryMs', async () => {
  const schema = buildTestSchema('type Query { rows: [Row!]! } type Row { value: Int! }');
  const run = createRunner({
    schema,
    security: { deadlines: { queryMs: 15 }, maskErrors: false },
    root: { rows: [{ value: 1 }, { value: 2 }] },
    plainResolvers: {
      'Row.value': (row: { value: number }) => {
        if (row.value === 1) busyWait(25);
        return row.value;
      },
    },
  });

  const response = await run(post('{ rows { value } }'));
  expect(response.status).toBe(294);
  expect(await response.json()).toEqual({
    data: { rows: [{ value: 1 }, { value: 2 }] },
    errors: [timeout],
  });
});

test('stops an infinite synchronous iterable via the 1024-item check, closes the generator, and returns HTTP 294', async () => {
  const schema = buildTestSchema('type Query { numbers: [Int!] }');
  let yielded = 0;
  let closed = false;
  const run = createRunner({
    schema,
    security: { deadlines: { queryMs: 15 }, maskErrors: false },
    plainResolvers: {
      'Query.numbers': () =>
        (function* () {
          try {
            while (true) {
              yielded++;
              yield 1;
            }
          } finally {
            closed = true;
          }
        })(),
    },
  });

  const response = await run(post('{ numbers }'));
  expect(closed).toBe(true);
  expect(yielded).toBeGreaterThanOrEqual(1024);
  expect(yielded % 1024).toBe(0);
  expect(response.status).toBe(294);
  expect(await response.json()).toEqual({
    data: { numbers: null },
    errors: [{ ...timeout, path: ['numbers'] }],
  });
});

test('stops policy traversal over a wide union before opening remaining types and returns HTTP 408', async () => {
  const memberCount = 24;
  const members = Array.from({ length: memberCount }, (_, i) => `M${i}`);
  const sdl = [
    `union Entry = ${members.join(' | ')}`,
    ...members.map(name => `type ${name} { value: Int }`),
    'type Query { entry: Entry }',
  ].join('\n');

  const opened: string[] = [];
  let active = false;
  let now = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  const schema = schemaFromSDL(parseSchema(sdl), {
    fieldPolicies: Object.fromEntries(
      members.map(name => [
        `${name}.value`,
        {
          get costWeight() {
            if (active) {
              opened.push(name);
              if (opened.length >= 3) now = 10;
            }
            return 1;
          },
        },
      ]),
    ),
  });

  const entry = vi.fn(() => ({ __typename: 'M0', value: 1 }));
  const run = createRunner({
    schema,
    security: {
      deadlines: { queryMs: 10 },
      limits: { maxOperationCost: 100 },
      maskErrors: false,
    },
    plainResolvers: { 'Query.entry': entry },
  });
  const query = `{ entry { ${members.map(name => `... on ${name} { value }`).join(' ')} } }`;

  opened.length = 0;
  now = 0;
  active = true;
  const decoded = await run.runOperation({ query }, host);
  expect(decoded.phase).toBe('input');
  expect(decoded.result).toEqual({ errors: [timeout] });
  expect(decoded.result).not.toHaveProperty('data');
  expect(opened).toHaveLength(3);
  expect(entry).not.toHaveBeenCalled();

  opened.length = 0;
  now = 0;
  const response = await run(post(query));
  expect(response.status).toBe(408);
  const body = await response.json();
  expect(body).toEqual({ errors: [timeout] });
  expect(body).not.toHaveProperty('data');
  expect(opened).toHaveLength(3);
  expect(entry).not.toHaveBeenCalled();
});

test('aborts a pending resolver signal with deadlineExceeded and returns HTTP 294 with partial data', async () => {
  const schema = buildTestSchema('type Query { fast: Int slow: Int }');
  let capturedSignal: AbortSignal | undefined;
  const run = createRunner({
    schema,
    security: { deadlines: { queryMs: 25 }, maskErrors: false },
    resolvers: {
      'Query.fast': () => 42,
      'Query.slow': (_source, _args, _context, info) => {
        capturedSignal = info.signal;
        return new Promise<number>(() => {});
      },
    },
  });

  const response = await run(post('{ fast slow }'));
  expect(capturedSignal?.aborted).toBe(true);
  expect(capturedSignal?.reason).toBe(deadlineExceeded);
  expect(response.status).toBe(294);
  expect(await response.json()).toEqual({
    data: { fast: 42, slow: null },
    errors: [{ ...timeout, path: ['slow'] }],
  });
});

test('makes zero performance.now() calls and arms zero timers by default for HTTP and decoded operations', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const schema = buildTestSchema(
    'type Query { hello: String! items: [Item!]! } type Item { id: ID! label: String! }',
  );
  const items = Array.from({ length: 10_000 }, (_, i) => ({
    id: String(i),
    label: `item-${i}`,
  }));
  const runners = [
    createRunner({ schema, root: { hello: 'world', items } }),
    createRunner({
      schema,
      root: { hello: 'world', items },
      resolvers: { 'Item.label': (item: { label: string }) => item.label },
    }),
  ];

  const now = vi.spyOn(performance, 'now');
  for (const run of runners) {
    now.mockClear();
    const listResponse = await run(post('{ items { id label } }'));
    expect(listResponse.status).toBe(200);
    expect(now).toHaveBeenCalledTimes(0);
    expect(vi.getTimerCount()).toBe(0);
    const listBody = (await listResponse.json()) as {
      data: { items: { id: string; label: string }[] };
    };
    expect(listBody.data.items).toHaveLength(10_000);
    expect(listBody.data.items[0]).toEqual({ id: '0', label: 'item-0' });
    expect(listBody.data.items[9_999]).toEqual({ id: '9999', label: 'item-9999' });

    now.mockClear();
    const listDecoded = await run.runOperation({ query: '{ items { id label } }' }, host);
    expect(listDecoded.phase).toBe('execution');
    expect(now).toHaveBeenCalledTimes(0);
    expect(vi.getTimerCount()).toBe(0);
    const decodedItems = (listDecoded.result.data as { items: { id: string; label: string }[] })
      .items;
    expect(decodedItems).toHaveLength(10_000);
    expect(decodedItems[0]).toEqual({ id: '0', label: 'item-0' });
    expect(decodedItems[9_999]).toEqual({ id: '9999', label: 'item-9999' });

    now.mockClear();
    const scalarResponse = await run(post('{ hello }'));
    expect(scalarResponse.status).toBe(200);
    expect(now).toHaveBeenCalledTimes(0);
    expect(vi.getTimerCount()).toBe(0);
    expect(await scalarResponse.json()).toEqual({ data: { hello: 'world' } });

    now.mockClear();
    const scalarDecoded = await run.runOperation({ query: '{ hello }' }, host);
    expect(scalarDecoded.phase).toBe('execution');
    expect(now).toHaveBeenCalledTimes(0);
    expect(vi.getTimerCount()).toBe(0);
    expect(scalarDecoded.result).toEqual({ data: { hello: 'world' } });
  }
});

test('arms zero timers and does not time out past 60,000 ms by default across queries, mutations, context, WebSocket, and subscriptions', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
  const now = vi.spyOn(performance, 'now');
  const schema = buildTestSchema(
    'type Query { slow: String } type Mutation { write: String } type Subscription { tick: String }',
  );

  const queryStarted = deferredPromise<AbortSignal>();
  const queryPending = deferredPromise<string>();
  const mutationStarted = deferredPromise<AbortSignal>();
  const mutationPending = deferredPromise<string>();
  const subEventStarted = deferredPromise<AbortSignal>();
  const subEventPending = deferredPromise<string>();
  const run = createRunner({
    schema,
    resolvers: {
      'Query.slow': (_root, _args, _context, info) => {
        queryStarted.resolve(info.signal);
        return queryPending.promise;
      },
      'Mutation.write': (_root, _args, _context, info) => {
        mutationStarted.resolve(info.signal);
        return mutationPending.promise;
      },
      'Subscription.tick': (_root, _args, _context, info) => {
        subEventStarted.resolve(info.signal);
        return subEventPending.promise;
      },
    },
    subscribeResolvers: {
      'Subscription.tick': async function* () {
        yield { tick: 'raw' };
      },
    },
  });

  const httpQuery = run(post('{ slow }'));
  const querySignal = await queryStarted.promise;
  expect(vi.getTimerCount()).toBe(0);
  expect(now).toHaveBeenCalledTimes(0);
  await vi.advanceTimersByTimeAsync(120_000);
  expect(querySignal.aborted).toBe(false);
  expect(vi.getTimerCount()).toBe(0);
  expect(now).toHaveBeenCalledTimes(0);
  queryPending.resolve('query-ok');
  const queryResponse = await httpQuery;
  expect(queryResponse.status).toBe(200);
  expect(await queryResponse.json()).toEqual({ data: { slow: 'query-ok' } });
  expect(now).toHaveBeenCalledTimes(0);

  const decodedQueryPending = deferredPromise<string>();
  const decodedQueryRun = createRunner({
    schema,
    resolvers: { 'Query.slow': () => decodedQueryPending.promise },
  });
  const decodedQuery = decodedQueryRun.runOperation({ query: '{ slow }' }, host);
  expect(vi.getTimerCount()).toBe(0);
  expect(now).toHaveBeenCalledTimes(0);
  await vi.advanceTimersByTimeAsync(120_000);
  expect(vi.getTimerCount()).toBe(0);
  expect(now).toHaveBeenCalledTimes(0);
  decodedQueryPending.resolve('decoded-ok');
  expect(await decodedQuery).toMatchObject({
    phase: 'execution',
    result: { data: { slow: 'decoded-ok' } },
  });
  expect(now).toHaveBeenCalledTimes(0);

  const httpMutation = run(post('mutation { write }'));
  const mutationSignal = await mutationStarted.promise;
  expect(vi.getTimerCount()).toBe(0);
  expect(now).toHaveBeenCalledTimes(0);
  await vi.advanceTimersByTimeAsync(120_000);
  expect(mutationSignal.aborted).toBe(false);
  expect(vi.getTimerCount()).toBe(0);
  expect(now).toHaveBeenCalledTimes(0);
  mutationPending.resolve('mutation-ok');
  const mutationResponse = await httpMutation;
  expect(mutationResponse.status).toBe(200);
  expect(await mutationResponse.json()).toEqual({ data: { write: 'mutation-ok' } });
  expect(now).toHaveBeenCalledTimes(0);

  const contextStarted = deferredPromise<void>();
  const contextPending = deferredPromise<{ value: string }>();
  const contextRun = createRunner({
    schema,
    context: () => {
      contextStarted.resolve();
      return contextPending.promise;
    },
    resolvers: {
      'Query.slow': (_root, _args, context) => context.value,
    },
  });
  const contextResponsePromise = contextRun(post('{ slow }'));
  await contextStarted.promise;
  expect(vi.getTimerCount()).toBe(0);
  expect(now).toHaveBeenCalledTimes(0);
  await vi.advanceTimersByTimeAsync(120_000);
  expect(vi.getTimerCount()).toBe(0);
  expect(now).toHaveBeenCalledTimes(0);
  contextPending.resolve({ value: 'context-ok' });
  const contextResponse = await contextResponsePromise;
  expect(contextResponse.status).toBe(200);
  expect(await contextResponse.json()).toEqual({ data: { slow: 'context-ok' } });
  expect(now).toHaveBeenCalledTimes(0);

  const sseResponse = await run(post('subscription { tick }', 'text/event-stream'));
  expect(sseResponse.status).toBe(200);
  const sseTextPromise = sseResponse.text();
  const subSignal = await subEventStarted.promise;
  expect(vi.getTimerCount()).toBe(0);
  expect(now).toHaveBeenCalledTimes(0);
  await vi.advanceTimersByTimeAsync(120_000);
  expect(subSignal.aborted).toBe(false);
  expect(vi.getTimerCount()).toBe(0);
  expect(now).toHaveBeenCalledTimes(0);
  subEventPending.resolve('event-ok');
  const sseText = await sseTextPromise;
  expect(sseText).toContain('{"data":{"tick":"event-ok"}}');
  expect(sseText).toContain('event: complete');
  expect(sseText).not.toContain('OPERATION_TIMEOUT');
  expect(now).toHaveBeenCalledTimes(0);

  const wsQueryStarted = deferredPromise<AbortSignal>();
  const wsQueryPending = deferredPromise<string>();
  const wsMutationStarted = deferredPromise<AbortSignal>();
  const wsMutationPending = deferredPromise<string>();
  const wsSubStarted = deferredPromise<AbortSignal>();
  const wsSubPending = deferredPromise<string>();
  const frames: unknown[] = [];
  let completed = 0;
  const allCompleted = deferredPromise<void>();
  const connection = createWebSocketRunner({
    schema,
    resolvers: {
      'Query.slow': (_root, _args, _context, info) => {
        wsQueryStarted.resolve(info.signal);
        return wsQueryPending.promise;
      },
      'Mutation.write': (_root, _args, _context, info) => {
        wsMutationStarted.resolve(info.signal);
        return wsMutationPending.promise;
      },
      'Subscription.tick': (_root, _args, _context, info) => {
        wsSubStarted.resolve(info.signal);
        return wsSubPending.promise;
      },
    },
    subscribeResolvers: {
      'Subscription.tick': async function* () {
        yield { tick: 'raw' };
      },
    },
  })({
    protocol: graphqlTransportWs,
    close: vi.fn(),
    send(text) {
      const frame = JSON.parse(text) as { type?: string };
      frames.push(frame);
      if (frame.type === 'complete' && ++completed === 3) allCompleted.resolve();
    },
  });
  await connection.receive('{"type":"connection_init"}');
  expect(vi.getTimerCount()).toBe(0);
  now.mockClear();

  await connection.receive(
    JSON.stringify({ type: 'subscribe', id: 'q', payload: { query: '{ slow }' } }),
  );
  await connection.receive(
    JSON.stringify({ type: 'subscribe', id: 'm', payload: { query: 'mutation { write }' } }),
  );
  await connection.receive(
    JSON.stringify({ type: 'subscribe', id: 's', payload: { query: 'subscription { tick }' } }),
  );
  const [wsQuerySignal, wsMutationSignal, wsSubSignal] = await Promise.all([
    wsQueryStarted.promise,
    wsMutationStarted.promise,
    wsSubStarted.promise,
  ]);
  expect(vi.getTimerCount()).toBe(0);
  expect(now).toHaveBeenCalledTimes(0);

  await vi.advanceTimersByTimeAsync(120_000);
  expect(wsQuerySignal.aborted).toBe(false);
  expect(wsMutationSignal.aborted).toBe(false);
  expect(wsSubSignal.aborted).toBe(false);
  expect(vi.getTimerCount()).toBe(0);
  expect(now).toHaveBeenCalledTimes(0);
  expect(frames).toEqual([{ type: 'connection_ack' }]);

  wsQueryPending.resolve('ws-query-ok');
  wsMutationPending.resolve('ws-mutation-ok');
  wsSubPending.resolve('ws-event-ok');
  await allCompleted.promise;
  connection.closed();

  expect(frames).toEqual(
    expect.arrayContaining([
      { type: 'connection_ack' },
      { type: 'next', id: 'q', payload: { data: { slow: 'ws-query-ok' } } },
      { type: 'complete', id: 'q' },
      { type: 'next', id: 'm', payload: { data: { write: 'ws-mutation-ok' } } },
      { type: 'complete', id: 'm' },
      { type: 'next', id: 's', payload: { data: { tick: 'ws-event-ok' } } },
      { type: 'complete', id: 's' },
    ]),
  );
  expect(frames).toHaveLength(7);
  expect(now).toHaveBeenCalledTimes(0);
  expect(vi.getTimerCount()).toBe(0);
});

test('samples performance.now() exactly 4 times for a 10,000-row synchronous query under an explicit finite queryMs', async () => {
  const schema = buildTestSchema(
    'type Query { items: [Item!]! } type Item { id: ID! label: String! }',
  );
  const items = Array.from({ length: 10_000 }, (_, i) => ({
    id: String(i),
    label: `item-${i}`,
  }));
  const runners = [
    createRunner({ schema, root: { items }, security: { deadlines: { queryMs: 15_000 } } }),
    createRunner({
      schema,
      root: { items },
      security: { deadlines: { queryMs: 15_000 } },
      resolvers: { 'Item.label': (item: { label: string }) => item.label },
    }),
  ];

  const now = vi.spyOn(performance, 'now');
  for (const run of runners) {
    now.mockClear();
    const response = await run(post('{ items { id label } }'));
    expect(response.status).toBe(200);
    expect(now).toHaveBeenCalledTimes(4);
    const body = (await response.json()) as { data: { items: { id: string; label: string }[] } };
    expect(body.data.items).toHaveLength(10_000);
    expect(body.data.items[0]).toEqual({ id: '0', label: 'item-0' });
    expect(body.data.items[9_999]).toEqual({ id: '9999', label: 'item-9999' });
  }
});

test('enforces explicit queryMs, mutationMs, and subscriptionEventMs across HTTP 294, HTTP 408, and WebSocket', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
  const schema = buildTestSchema(
    'scalar SlowKey type Query { slow(key: SlowKey): String } type Mutation { write: String } type Subscription { tick: String }',
  );
  const security = {
    deadlines: { queryMs: 15, mutationMs: 25, subscriptionEventMs: 35 },
    maskErrors: false,
  };
  const coerceInput = (value: unknown) => {
    vi.advanceTimersByTime(15);
    return value;
  };
  const stall = () => new Promise<string>(() => {});

  const contextRun = createRunner({
    schema,
    security,
    context: () => new Promise<undefined>(() => {}),
  });
  const contextResponsePromise = contextRun(post('{ slow }'));
  await vi.advanceTimersByTimeAsync(15);
  const contextResponse = await contextResponsePromise;
  expect(contextResponse.status).toBe(408);
  expect(await contextResponse.json()).toEqual({ errors: [timeout] });

  const run = createRunner({
    schema,
    security,
    scalars: new Map([['SlowKey', { coerceInput }]]),
    resolvers: {
      'Query.slow': stall,
      'Mutation.write': stall,
      'Subscription.tick': stall,
    },
    subscribeResolvers: {
      'Subscription.tick': async function* () {
        yield { tick: 'raw' };
      },
    },
  });

  const queryResponsePromise = run(post('{ slow }'));
  await vi.advanceTimersByTimeAsync(15);
  const queryResponse = await queryResponsePromise;
  expect(queryResponse.status).toBe(294);
  expect(await queryResponse.json()).toEqual({
    data: { slow: null },
    errors: [{ ...timeout, path: ['slow'] }],
  });

  const mutationResponsePromise = run(post('mutation { write }'));
  await vi.advanceTimersByTimeAsync(25);
  const mutationResponse = await mutationResponsePromise;
  expect(mutationResponse.status).toBe(294);
  expect(await mutationResponse.json()).toEqual({
    data: { write: null },
    errors: [{ ...timeout, path: ['write'] }],
  });

  const sseResponse = await run(post('subscription { tick }', 'text/event-stream'));
  expect(sseResponse.status).toBe(200);
  const sseTextPromise = sseResponse.text();
  await vi.advanceTimersByTimeAsync(35);
  const sseText = await sseTextPromise;
  const sseData = /^data: (\{.*\})$/m.exec(sseText);
  expect(sseData).not.toBeNull();
  expect(JSON.parse(sseData![1]!)).toEqual({
    data: { tick: null },
    errors: [{ ...timeout, path: ['tick'] }],
  });
  expect(sseText).toContain('event: complete');

  const frames: unknown[] = [];
  const connection = createWebSocketRunner({
    schema,
    security,
    scalars: new Map([['SlowKey', { coerceInput }]]),
    resolvers: {
      'Query.slow': stall,
      'Mutation.write': stall,
      'Subscription.tick': stall,
    },
    subscribeResolvers: {
      'Subscription.tick': async function* () {
        yield { tick: 'raw' };
      },
    },
  })({
    protocol: graphqlTransportWs,
    close: vi.fn(),
    send(text) {
      frames.push(JSON.parse(text));
    },
  });
  await connection.receive('{"type":"connection_init"}');
  await connection.receive(
    JSON.stringify({
      type: 'subscribe',
      id: 'input',
      payload: { query: 'query($k: SlowKey) { slow(key: $k) }', variables: { k: 'x' } },
    }),
  );
  await connection.receive(
    JSON.stringify({ type: 'subscribe', id: 'q', payload: { query: '{ slow }' } }),
  );
  await connection.receive(
    JSON.stringify({ type: 'subscribe', id: 'm', payload: { query: 'mutation { write }' } }),
  );
  await connection.receive(
    JSON.stringify({ type: 'subscribe', id: 's', payload: { query: 'subscription { tick }' } }),
  );

  await vi.advanceTimersByTimeAsync(15);
  expect(frames).toEqual([
    { type: 'connection_ack' },
    { type: 'error', id: 'input', payload: [timeout] },
    {
      type: 'next',
      id: 'q',
      payload: { data: { slow: null }, errors: [{ ...timeout, path: ['slow'] }] },
    },
    { type: 'complete', id: 'q' },
  ]);

  await vi.advanceTimersByTimeAsync(10);
  expect(frames.slice(4)).toEqual([
    {
      type: 'next',
      id: 'm',
      payload: { data: { write: null }, errors: [{ ...timeout, path: ['write'] }] },
    },
    { type: 'complete', id: 'm' },
  ]);

  await vi.advanceTimersByTimeAsync(10);
  expect(frames.slice(6)).toEqual([
    {
      type: 'next',
      id: 's',
      payload: { data: { tick: null }, errors: [{ ...timeout, path: ['tick'] }] },
    },
    { type: 'complete', id: 's' },
  ]);

  connection.closed();
  expect(vi.getTimerCount()).toBe(0);
});
