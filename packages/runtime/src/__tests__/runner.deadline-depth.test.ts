import { createFetchHandler } from '@gqqql/runtime/fetch';
import { deferredPromise } from '../../../../verification/helpers/deferred';
import { buildTestSchema } from '../../../../verification/helpers/schema';
import { deadlineExceeded } from '@gqqql/execution/internal';
import { schemaFromSDL } from '@gqqql/schema';
import { parseSchema } from '@gqqql/schema-parser';
import { afterEach, expect, test, vi } from 'vitest';
import { createRunner } from '../runner';
import { createWebSocketRunner, graphqlTransportWs } from '../websocket';
import type { RunnerSecurityPolicy } from '../security';

const endpoint = 'http://localhost/graphql';

const timeout = {
  message: 'The GraphQL operation deadline was exceeded.',
  extensions: { code: 'OPERATION_TIMEOUT' },
};
const mutationSchema = buildTestSchema(
  'type Query { ok: Int } type Mutation { first: String second: String }',
);
const opsSchema = buildTestSchema(
  'scalar SlowKey type Query { fast: Int slow(key: SlowKey): String } type Mutation { write: String } type Subscription { tick: String }',
);

function post(query: string, accept = 'application/graphql-response+json'): Request {
  return new Request(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept },
    body: JSON.stringify({ query }),
  });
}

function pendingGate() {
  const started = deferredPromise<AbortSignal>();
  const pending = deferredPromise<string>();
  return {
    started,
    pending,
    resolver: (
      _root: unknown,
      _args: unknown,
      _context: unknown,
      info: { signal: AbortSignal },
    ) => {
      started.resolve(info.signal);
      return pending.promise;
    },
  };
}

async function openWs(
  options: Parameters<typeof createWebSocketRunner>[0],
  onFrame?: (frame: { type?: string }) => void,
) {
  const frames: unknown[] = [];
  const connection = createWebSocketRunner(options)({
    protocol: graphqlTransportWs,
    close: vi.fn(),
    send(text) {
      const frame = JSON.parse(text) as { type?: string };
      frames.push(frame);
      onFrame?.(frame);
    },
  });
  await connection.receive('{"type":"connection_init"}');
  return {
    frames,
    subscribe: (id: string, payload: Record<string, unknown>) =>
      connection.receive(JSON.stringify({ type: 'subscribe', id, payload })),
    closed: () => connection.closed(),
  };
}

function itemsRunners(security?: RunnerSecurityPolicy) {
  const schema = buildTestSchema(
    'type Query { hello: String! items: [Item!]! } type Item { id: ID! label: String! }',
  );
  const items = Array.from({ length: 10_000 }, (_, i) => ({ id: String(i), label: `item-${i}` }));
  return [
    createRunner({ schema, root: { hello: 'world', items }, security }),
    createRunner({
      schema,
      root: { hello: 'world', items },
      security,
      resolvers: { 'Item.label': (item: { label: string }) => item.label },
    }),
  ];
}

function expectItems(items: { id: string; label: string }[]): void {
  expect(items).toHaveLength(10_000);
  expect(items[0]).toEqual({ id: '0', label: 'item-0' });
  expect(items[9_999]).toEqual({ id: '9999', label: 'item-9999' });
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

test.each([
  ['context', 100],
  ['execution', 100],
  ['context', Infinity],
  ['execution', Infinity],
] as const)(
  'observes cancellation during %s even when a caller stops propagation (queryMs=%s)',
  async (phase, queryMs) => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    const parent = new AbortController();
    parent.signal.addEventListener('abort', event => event.stopImmediatePropagation());
    const started = deferredPromise<void>();
    const stall = () => {
      started.resolve();
      return new Promise<number>(() => {});
    };
    const runner = createRunner({
      schema: opsSchema,
      security: { deadlines: { queryMs } },
      createContext: phase === 'context' ? stall : () => 1,
      plainResolvers: { 'Query.fast': stall },
    });
    const result = runner.run({ query: '{fast}' }, { signal: parent.signal });
    await started.promise;
    const settled = result.then(
      outcome => outcome.result.errors?.[0]?.message,
      error => error,
    );
    parent.abort('closed');
    await vi.advanceTimersByTimeAsync(0);
    expect(await Promise.race([settled, 'pending'])).toBe(
      phase === 'context' ? 'closed' : 'Execution was aborted.',
    );
    expect(vi.getTimerCount()).toBe(0);
  },
);

test.each([100, Infinity])(
  'stops serial writes on synchronous abort despite stopped propagation (mutationMs=%s)',
  async mutationMs => {
    for (const context of ['absent', 'unread', 'read']) {
      const parent = new AbortController();
      parent.signal.addEventListener('abort', event => event.stopImmediatePropagation());
      const second = vi.fn(() => 'written-second');
      const runner = createRunner({
        schema: mutationSchema,
        security: { deadlines: { mutationMs } },
        createContext:
          context === 'absent'
            ? undefined
            : input => {
                if (context === 'read') input.signal.throwIfAborted();
              },
        plainResolvers: {
          'Mutation.first': () => {
            parent.abort('closed');
            return 'written-first';
          },
          'Mutation.second': second,
        },
      });
      const { result } = await runner.run(
        { query: 'mutation { first second }' },
        { signal: parent.signal },
      );
      expect(second, context).not.toHaveBeenCalled();
      expect(result).toMatchObject({ data: null, errors: [{ message: 'Execution was aborted.' }] });
    }
  },
);

test.each(['context', 'execution'])(
  'enforces the %s deadline when the context stops abort propagation',
  async phase => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    for (const transport of ['decoded', 'with parent', 'fetch']) {
      const started = deferredPromise<void>();
      const stall = () => {
        started.resolve();
        return new Promise<number>(() => {});
      };
      const stop = vi.fn((event: Event) => event.stopImmediatePropagation());
      let read!: () => AbortSignal;
      const runner = createRunner({
        schema: opsSchema,
        security: { deadlines: { queryMs: 100 } },
        createContext(input) {
          read = () => input.signal;
          input.signal.addEventListener('abort', stop);
          return phase === 'context' ? stall() : 1;
        },
        plainResolvers: { 'Query.fast': stall },
      });
      const result =
        transport === 'fetch'
          ? createFetchHandler(runner)(post('{fast}')).then(response => response.json())
          : runner
              .run(
                { query: '{fast}' },
                transport === 'with parent' ? { signal: new AbortController().signal } : {},
              )
              .then(outcome => outcome.result);
      await started.promise;
      await vi.advanceTimersByTimeAsync(100);
      expect(stop).toHaveBeenCalledOnce();
      expect(stop.mock.calls[0][0].target).toBe(read());
      expect(read().reason).toBe(deadlineExceeded);
      expect(await Promise.race([result, 'still pending']), transport).toMatchObject({
        errors: [phase === 'execution' ? { ...timeout, path: ['fast'] } : timeout],
      });
      expect(vi.getTimerCount()).toBe(0);
    }
  },
);

test.each(['context', 'execution', 'success'])(
  'preserves the first reason on late context signal access after %s',
  async phase => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    const parent = new AbortController();
    const started = deferredPromise<void>();
    const stall = () => {
      started.resolve();
      return new Promise<number>(() => {});
    };
    let read!: () => AbortSignal;
    const runner = createRunner({
      schema: opsSchema,
      security: { deadlines: { queryMs: 100 } },
      createContext(input) {
        read = () => input.signal;
        return phase === 'context' ? stall() : 1;
      },
      plainResolvers: { 'Query.fast': phase === 'execution' ? stall : () => 1 },
    });
    const pending = runner.run({ query: '{fast}' }, { signal: parent.signal });
    if (phase !== 'success') {
      await started.promise;
      await vi.advanceTimersByTimeAsync(100);
      expect((await pending).result.errors?.[0]).toMatchObject(timeout);
    } else expect((await pending).result.data).toEqual({ fast: 1 });
    expect(vi.getTimerCount()).toBe(0);
    parent.abort('closed');
    expect(read()).toBe(read());
    expect(read().reason).toBe(phase === 'success' ? 'closed' : deadlineExceeded);
  },
);

test('prevents later mutation root writes when an earlier mutation exceeds mutationMs', async () => {
  let now = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  const second = vi.fn(() => 'written-second');
  const run = createFetchHandler(
    createRunner({
      schema: mutationSchema,
      security: { deadlines: { mutationMs: 15 }, maskErrors: false },
      plainResolvers: {
        'Mutation.first': () => {
          now = 20;
          return 'written-first';
        },
        'Mutation.second': second,
      },
    }),
  );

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
  const started = deferredPromise<void>();
  const pending = deferredPromise<string>();
  const second = vi.fn(() => 'written-second');
  const run = createFetchHandler(
    createRunner({
      schema: mutationSchema,
      security: { deadlines: { mutationMs: 15 }, maskErrors: false },
      plainResolvers: {
        'Mutation.first': () => {
          started.resolve();
          return pending.promise;
        },
        'Mutation.second': second,
      },
    }),
  );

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

test('stops an infinite synchronous iterable at 1024 items, closes it, and returns HTTP 294', async () => {
  let now = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  const schema = buildTestSchema('type Query { numbers: [Int!] }');
  let yielded = 0;
  let closed = false;
  const run = createFetchHandler(
    createRunner({
      schema,
      security: { deadlines: { queryMs: 15 }, maskErrors: false },
      plainResolvers: {
        'Query.numbers': () =>
          (function* () {
            try {
              while (true) {
                if (++yielded === 1) now = 15;
                yield 1;
              }
            } finally {
              closed = true;
            }
          })(),
      },
    }),
  );

  const response = await run(post('{ numbers }'));
  expect(closed).toBe(true);
  expect(yielded).toBe(1024);
  expect(response.status).toBe(294);
  expect(await response.json()).toEqual({
    data: { numbers: null },
    errors: [{ ...timeout, path: ['numbers'] }],
  });
});

test('stops policy traversal over a wide union before opening remaining types and returns HTTP 408', async () => {
  const members = Array.from({ length: 24 }, (_, i) => `M${i}`);
  const sdl = [
    `union Entry = ${members.join(' | ')}`,
    ...members.map(name => `type ${name} { value: Int }`),
    'type Query { entry: Entry }',
  ].join('\n');

  const opened: string[] = [];
  let now = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  const schema = schemaFromSDL(parseSchema(sdl), {
    fieldPolicies: Object.fromEntries(
      members.map(name => [
        `${name}.value`,
        {
          get costWeight() {
            opened.push(name);
            if (opened.length >= 3) now = 10;
            return 1;
          },
        },
      ]),
    ),
  });

  const entry = vi.fn(() => ({ __typename: 'M0', value: 1 }));
  const runner = createRunner({
    schema,
    security: {
      deadlines: { queryMs: 10 },
      limits: { maxOperationCost: 100 },
      maskErrors: false,
    },
    plainResolvers: { 'Query.entry': entry },
  });
  const runFetch = createFetchHandler(runner);
  const query = `{ entry { ${members.map(name => `... on ${name} { value }`).join(' ')} } }`;

  opened.length = 0;
  now = 0;
  const decoded = await runner.run({ query });
  expect(decoded.phase).toBe('input');
  expect(decoded.result).toEqual({ errors: [timeout] });
  expect(decoded.result).not.toHaveProperty('data');
  expect(opened).toHaveLength(3);
  expect(entry).not.toHaveBeenCalled();

  opened.length = 0;
  now = 0;
  const response = await runFetch(post(query));
  expect(response.status).toBe(408);
  const body = await response.json();
  expect(body).toEqual({ errors: [timeout] });
  expect(body).not.toHaveProperty('data');
  expect(opened).toHaveLength(3);
  expect(entry).not.toHaveBeenCalled();
});

test('makes zero performance.now() calls by default and exactly 4 under explicit finite queryMs across 10,000 rows', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const now = vi.spyOn(performance, 'now');

  for (const run of itemsRunners()) {
    for (const query of ['{ items { id label } }', '{ hello }']) {
      now.mockClear();
      const response = await createFetchHandler(run)(post(query));
      expect(response.status).toBe(200);
      expect(now).toHaveBeenCalledTimes(0);
      expect(vi.getTimerCount()).toBe(0);
      const body = (await response.json()) as {
        data: { hello?: string; items?: { id: string; label: string }[] };
      };
      if (body.data.items) expectItems(body.data.items);
      else expect(body).toEqual({ data: { hello: 'world' } });

      now.mockClear();
      const decoded = await run.run({ query });
      expect(decoded.phase).toBe('execution');
      expect(now).toHaveBeenCalledTimes(0);
      expect(vi.getTimerCount()).toBe(0);
      const data = decoded.result.data as {
        hello?: string;
        items?: { id: string; label: string }[];
      };
      if (data.items) expectItems(data.items);
      else expect(decoded.result).toEqual({ data: { hello: 'world' } });
    }
  }

  for (const run of itemsRunners({ deadlines: { queryMs: 15_000 } })) {
    now.mockClear();
    const response = await createFetchHandler(run)(post('{ items { id label } }'));
    expect(response.status).toBe(200);
    expect(now).toHaveBeenCalledTimes(4);
    expect(vi.getTimerCount()).toBe(0);
    const body = (await response.json()) as { data: { items: { id: string; label: string }[] } };
    expectItems(body.data.items);
  }
});

test('arms zero timers and does not time out past 60,000 ms by default across HTTP, decoded, context, SSE, and WebSocket', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
  const now = vi.spyOn(performance, 'now');
  const assertIdlePast60s = async (...signals: AbortSignal[]) => {
    expect(vi.getTimerCount()).toBe(0);
    expect(now).toHaveBeenCalledTimes(0);
    await vi.advanceTimersByTimeAsync(120_000);
    for (const signal of signals) expect(signal.aborted).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    expect(now).toHaveBeenCalledTimes(0);
  };

  let queryGate = pendingGate();
  const mutationGate = pendingGate();
  const sseGate = pendingGate();
  const runner = createRunner({
    schema: opsSchema,
    resolvers: {
      'Query.slow': (...args) => queryGate.resolver(...args),
      'Mutation.write': mutationGate.resolver,
      'Subscription.tick': sseGate.resolver,
    },
    subscribeResolvers: {
      'Subscription.tick': async function* () {
        yield { tick: 'raw' };
      },
    },
  });
  const runFetch = createFetchHandler(runner);

  const httpQuery = runFetch(post('{ slow }'));
  await assertIdlePast60s(await queryGate.started.promise);
  queryGate.pending.resolve('query-ok');
  const queryRes = await httpQuery;
  expect(queryRes.status).toBe(200);
  expect(await queryRes.json()).toEqual({ data: { slow: 'query-ok' } });

  queryGate = pendingGate();
  const decodedQuery = runner.run({ query: '{ slow }' });
  await assertIdlePast60s(await queryGate.started.promise);
  queryGate.pending.resolve('decoded-ok');
  expect(await decodedQuery).toMatchObject({
    phase: 'execution',
    result: { data: { slow: 'decoded-ok' } },
  });

  const httpMutation = runFetch(post('mutation { write }'));
  await assertIdlePast60s(await mutationGate.started.promise);
  mutationGate.pending.resolve('mutation-ok');
  const mutationRes = await httpMutation;
  expect(mutationRes.status).toBe(200);
  expect(await mutationRes.json()).toEqual({ data: { write: 'mutation-ok' } });

  const ctxStarted = deferredPromise<void>();
  const ctxPending = deferredPromise<{ value: string }>();
  const ctxRun = createFetchHandler(
    createRunner({
      schema: opsSchema,
      createContext: () => {
        ctxStarted.resolve();
        return ctxPending.promise;
      },
      resolvers: { 'Query.slow': (_root, _args, context) => context.value },
    }),
  );
  const ctxPromise = ctxRun(post('{ slow }'));
  await ctxStarted.promise;
  await assertIdlePast60s();
  ctxPending.resolve({ value: 'context-ok' });
  const ctxRes = await ctxPromise;
  expect(ctxRes.status).toBe(200);
  expect(await ctxRes.json()).toEqual({ data: { slow: 'context-ok' } });

  const sseRes = await runFetch(post('subscription { tick }', 'text/event-stream'));
  expect(sseRes.status).toBe(200);
  const sseTextPromise = sseRes.text();
  await assertIdlePast60s(await sseGate.started.promise);
  sseGate.pending.resolve('event-ok');
  const sseText = await sseTextPromise;
  expect(sseText).toContain('{"data":{"tick":"event-ok"}}');
  expect(sseText).toContain('event: complete');
  expect(sseText).not.toContain('OPERATION_TIMEOUT');

  const wsQuery = pendingGate();
  const wsMutation = pendingGate();
  const wsSub = pendingGate();
  let completed = 0;
  const allCompleted = deferredPromise<void>();
  const ws = await openWs(
    {
      schema: opsSchema,
      resolvers: {
        'Query.slow': wsQuery.resolver,
        'Mutation.write': wsMutation.resolver,
        'Subscription.tick': wsSub.resolver,
      },
      subscribeResolvers: {
        'Subscription.tick': async function* () {
          yield { tick: 'raw' };
        },
      },
    },
    frame => {
      if (frame.type === 'complete' && ++completed === 3) allCompleted.resolve();
    },
  );
  now.mockClear();

  await ws.subscribe('q', { query: '{ slow }' });
  await ws.subscribe('m', { query: 'mutation { write }' });
  await ws.subscribe('s', { query: 'subscription { tick }' });
  const wsSignals = await Promise.all([
    wsQuery.started.promise,
    wsMutation.started.promise,
    wsSub.started.promise,
  ]);
  await assertIdlePast60s(...wsSignals);
  expect(ws.frames).toEqual([{ type: 'connection_ack' }]);

  wsQuery.pending.resolve('ws-query-ok');
  wsMutation.pending.resolve('ws-mutation-ok');
  wsSub.pending.resolve('ws-event-ok');
  await allCompleted.promise;
  ws.closed();

  expect(ws.frames).toEqual(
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
  expect(ws.frames).toHaveLength(7);
  expect(now).toHaveBeenCalledTimes(0);
  expect(vi.getTimerCount()).toBe(0);
});

test('enforces explicit queryMs, mutationMs, and subscriptionEventMs across HTTP 408, HTTP 294, SSE, and WebSocket', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
  const security = {
    deadlines: { queryMs: 15, mutationMs: 25, subscriptionEventMs: 35 },
    maskErrors: false,
  };
  let capturedSignal: AbortSignal | undefined;
  const stall = () => new Promise<string>(() => {});
  const shared = {
    schema: opsSchema,
    security,
    scalars: new Map([
      [
        'SlowKey',
        {
          coerceInput: (value: unknown) => {
            vi.advanceTimersByTime(15);
            return value;
          },
        },
      ],
    ]),
    resolvers: {
      'Query.fast': () => 42,
      'Query.slow': (
        _root: unknown,
        _args: unknown,
        _ctx: unknown,
        info: { signal: AbortSignal },
      ) => {
        capturedSignal = info.signal;
        return new Promise<string>(() => {});
      },
      'Mutation.write': stall,
      'Subscription.tick': stall,
    },
    subscribeResolvers: {
      'Subscription.tick': async function* () {
        yield { tick: 'raw' };
      },
    },
  };

  const ctxRun = createFetchHandler(
    createRunner({
      schema: opsSchema,
      security,
      createContext: () => new Promise<undefined>(() => {}),
    }),
  );
  const ctxPromise = ctxRun(post('{ slow }'));
  await vi.advanceTimersByTimeAsync(15);
  const ctxRes = await ctxPromise;
  expect(ctxRes.status).toBe(408);
  expect(await ctxRes.json()).toEqual({ errors: [timeout] });

  const run = createFetchHandler(createRunner(shared));
  const queryPromise = run(post('{ fast slow }'));
  await vi.advanceTimersByTimeAsync(15);
  const queryRes = await queryPromise;
  expect(capturedSignal?.aborted).toBe(true);
  expect(capturedSignal?.reason).toBe(deadlineExceeded);
  expect(queryRes.status).toBe(294);
  expect(await queryRes.json()).toEqual({
    data: { fast: 42, slow: null },
    errors: [{ ...timeout, path: ['slow'] }],
  });

  const mutationPromise = run(post('mutation { write }'));
  await vi.advanceTimersByTimeAsync(25);
  const mutationRes = await mutationPromise;
  expect(mutationRes.status).toBe(294);
  expect(await mutationRes.json()).toEqual({
    data: { write: null },
    errors: [{ ...timeout, path: ['write'] }],
  });

  const sseRes = await run(post('subscription { tick }', 'text/event-stream'));
  expect(sseRes.status).toBe(200);
  const sseTextPromise = sseRes.text();
  await vi.advanceTimersByTimeAsync(35);
  const sseText = await sseTextPromise;
  const sseData = /^data: (\{.*\})$/m.exec(sseText);
  expect(sseData).not.toBeNull();
  expect(JSON.parse(sseData![1]!)).toEqual({
    data: { tick: null },
    errors: [{ ...timeout, path: ['tick'] }],
  });
  expect(sseText).toContain('event: complete');

  const ws = await openWs(shared);
  await ws.subscribe('input', {
    query: 'query($k: SlowKey) { slow(key: $k) }',
    variables: { k: 'x' },
  });
  await ws.subscribe('q', { query: '{ slow }' });
  await ws.subscribe('m', { query: 'mutation { write }' });
  await ws.subscribe('s', { query: 'subscription { tick }' });

  await vi.advanceTimersByTimeAsync(15);
  expect(ws.frames).toEqual([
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
  expect(ws.frames.slice(4)).toEqual([
    {
      type: 'next',
      id: 'm',
      payload: { data: { write: null }, errors: [{ ...timeout, path: ['write'] }] },
    },
    { type: 'complete', id: 'm' },
  ]);

  await vi.advanceTimersByTimeAsync(10);
  expect(ws.frames.slice(6)).toEqual([
    {
      type: 'next',
      id: 's',
      payload: { data: { tick: null }, errors: [{ ...timeout, path: ['tick'] }] },
    },
    { type: 'complete', id: 's' },
  ]);

  ws.closed();
  expect(vi.getTimerCount()).toBe(0);
});

test('preserves timeout path and non-null propagation when a decoded plain scalar root expires before returning a thenable', async () => {
  for (const [sdl, expectedData] of [
    ['type Query { one: Int }', { one: null }],
    ['type Query { one: Int! }', null],
  ] as const) {
    let now = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const then = vi.fn();
    const runner = createRunner({
      schema: buildTestSchema(sdl),
      security: { deadlines: { queryMs: 10 }, maskErrors: false },
      plainResolvers: {
        'Query.one': () => {
          now = 15;
          return { then };
        },
      },
    });

    const outcome = await runner.run({ query: '{ one }' });
    expect(then).not.toHaveBeenCalled();
    expect(outcome.phase).toBe('execution');
    expect(outcome.result).toEqual({
      data: expectedData,
      errors: [{ ...timeout, path: ['one'] }],
    });
  }
});

test('terminates a subscription and closes its source when a non-null event fails synchronously past subscriptionEventMs', async () => {
  let now = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  const schema = buildTestSchema('type Query { ok: Int } type Subscription { item: String! }');
  let yielded = 0;
  let closed = false;
  const run = createFetchHandler(
    createRunner({
      schema,
      security: { deadlines: { subscriptionEventMs: 10 }, maskErrors: false },
      plainResolvers: {
        'Subscription.item': (event: { item: string }) => {
          now = 20;
          if (event.item === 'first') throw new Error('boom');
          return event.item;
        },
      },
      subscribeResolvers: {
        'Subscription.item': async function* () {
          try {
            yielded++;
            yield { item: 'first' };
            yielded++;
            yield { item: 'second' };
          } finally {
            closed = true;
          }
        },
      },
    }),
  );

  const response = await run(post('subscription { item }', 'text/event-stream'));
  expect(response.status).toBe(200);
  const text = await response.text();
  const events = Array.from(text.matchAll(/^data: (\{.*\})$/gm), match => JSON.parse(match[1]!));
  expect(events).toEqual([
    {
      data: null,
      errors: [
        { message: 'boom', path: ['item'], extensions: { coordinate: 'Subscription.item' } },
        timeout,
      ],
    },
  ]);
  expect(text).toContain('event: complete');
  expect(closed).toBe(true);
  expect(yielded).toBe(1);
});

test('a cost-only subscription keeps its input deadline on SSE and WebSocket', async () => {
  let now = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  const schema = schemaFromSDL(
    parseSchema('scalar Key type Query { ok: Int } type Subscription { tick(key:Key): Int }'),
    {
      fieldPolicies: { 'Subscription.tick': { costWeight: 2 } },
    },
  );
  const open = vi.fn(async function* () {
    yield { tick: 1 };
  });
  const options = {
    schema,
    security: { deadlines: { subscriptionEventMs: 10 } },
    subscribeResolvers: { 'Subscription.tick': open },
    scalars: new Map([
      [
        'Key',
        {
          coerceInput: (v: unknown) => {
            now += 11;
            return v;
          },
        },
      ],
    ]),
  };
  const payload = { query: 'subscription($k:Key){tick(key:$k)}', variables: { k: 'a' } };
  const response = await createFetchHandler(createRunner(options))(
    new Request(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'text/event-stream' },
      body: JSON.stringify(payload),
    }),
  );
  expect(response.status).toBe(200);
  expect(await response.text()).toMatch(/event: next.*OPERATION_TIMEOUT.*event: complete/s);
  const ws = await openWs(options);
  try {
    await ws.subscribe('s', payload);
    expect(ws.frames).toEqual([
      { type: 'connection_ack' },
      { type: 'error', id: 's', payload: [timeout] },
    ]);
  } finally {
    ws.closed();
  }
  expect(open).not.toHaveBeenCalled();
});

// @ref LLP 0018#execution-and-delivery
test('a queued abort during synchronous timed context adoption prevents a mutation write', async () => {
  const controller = new AbortController();
  const write = vi.fn(() => 1);
  const runner = createRunner({
    schema: buildTestSchema('type Query { read: Int } type Mutation { write: Int }'),
    security: { deadlines: { mutationMs: 9000 } },
    createContext() {
      queueMicrotask(() => queueMicrotask(() => controller.abort()));
      return {};
    },
    plainResolvers: { 'Mutation.write': write },
  });
  const outcome = await runner.run({ query: 'mutation { write }' }, { signal: controller.signal });
  expect(outcome.result.errors).toEqual([{ message: 'Execution was aborted.' }]);
  expect(write).not.toHaveBeenCalled();
});
