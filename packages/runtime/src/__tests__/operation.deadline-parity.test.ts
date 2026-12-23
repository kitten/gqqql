import { createFetchHandler } from '@gqqql/runtime/fetch';
import { createGraphQL } from '../index';
import { buildTestSchema } from '../../../../verification/helpers/schema';
import { withIncrementalDirectives } from '@gqqql/schema/internal';
import { afterEach, expect, test, vi } from 'vitest';
import { createRunner } from '../runner';
import * as operation from '../operation';

const plain = buildTestSchema(
  'type Query { one: Int row: Row rows: [Row] vs: [Int!] } type Row { value: Int }',
);
const schema = withIncrementalDirectives(plain);
const security = { deadlines: { queryMs: 10 }, maskErrors: false };
const host = {};
const timeout = {
  message: 'The GraphQL operation deadline was exceeded.',
  extensions: { code: 'OPERATION_TIMEOUT' },
};
const fieldTimeout = { ...timeout, path: ['one'] };

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

function clock() {
  let count = 0;
  let cutoff = Infinity;
  vi.spyOn(performance, 'now').mockImplementation(() => (++count >= cutoff ? 10 : 0));
  return {
    start(at: number) {
      count = 0;
      cutoff = at;
    },
    stop() {
      cutoff = Infinity;
      return count;
    },
  };
}

function post(query: string, accept = 'application/json', signal?: AbortSignal) {
  return new Request('http://localhost/graphql', {
    method: 'POST',
    signal,
    headers: { 'content-type': 'application/json', accept },
    body: JSON.stringify({ query }),
  });
}

test.each(['row', 'rows'])(
  'checks %s at depth boundaries and publication on recipe hits',
  async field => {
    const time = clock();
    const value = vi.fn(() => 1);
    const runner = createRunner({
      schema,
      security,
      root: { row: {}, rows: [{}] },
      resolvers: { 'Row.value': value },
    });
    const runFetch = createFetchHandler(runner);
    const query = '{ ' + field + ' { value } }';
    const list = field === 'rows';
    const path = list ? ['rows', 0, 'value'] : ['row', 'value'];
    for (let i = 0; i < 6; i++) await runner.run({ query }, host);
    for (const cutoff of [2, 3, 4]) {
      const request = post(query);
      value.mockClear();
      time.start(cutoff);
      const response = await runFetch(request);
      expect(time.stop()).toBe(cutoff);
      expect(value).toHaveBeenCalledTimes(cutoff === 4 ? 1 : 0);
      expect(response.status).toBe(294);
      if (cutoff === 2) {
        expect(await response.json()).toEqual({
          data: { [field]: null },
          errors: [{ ...timeout, path: [field] }],
        });
      } else {
        const row = { value: cutoff === 4 ? 1 : null };
        expect(await response.json()).toEqual({
          data: { [field]: list ? [row] : row },
          errors: [cutoff === 4 ? timeout : { ...timeout, path }],
        });
      }
    }
  },
);

test.each([
  ['SSE', 3],
  ['SSE', 4],
  ['SSE', 5],
  ['inline', 3],
  ['inline', 4],
  ['inline', 5],
] as const)(
  'reuses a plain-schema recipe across transports after %s warmup at sample %i',
  async (warmup, cutoff) => {
    const time = clock();
    const query = '{ row { value } }';
    const sse = 'text/event-stream';
    const warmSSE = warmup === 'SSE';
    const value = vi.fn(() => 1);
    const runner = createRunner({
      schema: plain,
      security,
      root: { row: {} },
      resolvers: { 'Row.value': value },
    });
    const runFetch = createFetchHandler(runner);
    for (let i = 0; i < 6; i++) {
      if (warmSSE) await (await runFetch(post(query, sse))).text();
      else await runner.run({ query }, host);
    }
    const request = post(query, warmSSE ? 'application/json' : sse);
    value.mockClear();
    time.start(cutoff);
    const response = await runFetch(request);
    expect(time.stop()).toBe(Math.min(cutoff, 4));
    expect(value).toHaveBeenCalledTimes(cutoff === 3 ? 0 : 1);
    expect(response.status).toBe(warmSSE && cutoff < 5 ? 294 : 200);
    const result = warmSSE
      ? await response.json()
      : JSON.parse((await response.text()).split('\n')[1].slice(6));
    expect(result).toEqual({
      data: { row: { value: cutoff === 3 ? null : 1 } },
      ...(cutoff < 5 && {
        errors: [cutoff === 3 ? { ...timeout, path: ['row', 'value'] } : timeout],
      }),
    });
  },
);

test.each(['text/event-stream', 'multipart/mixed', 'application/json'])(
  'checks every deadline for %s after untimed staged reuse',
  async accept => {
    const time = clock();
    const query = '{ row { value } }';
    const value = vi.fn(() => 1);
    const settings = {
      schema,
      root: { row: {} },
      resolvers: { 'Row.value': value },
      security: { ...security, limits: { maxOperationCost: 10 } },
    };
    // NOTE(@kitten): Keep the same FIFO and validation proof when switching from untimed to timed requests.
    const prepared = operation.prepareRunner<unknown, unknown>(settings);
    const deadline = vi.fn(prepared.deadlineAt).mockReturnValue(undefined);
    vi.spyOn(operation, 'prepareRunner').mockReturnValueOnce({ ...prepared, deadlineAt: deadline });
    const runner = createRunner(settings);
    const runFetch = createFetchHandler(runner);
    for (let i = 0; i < 5; i++) await (await runFetch(post(query, 'text/event-stream'))).text();
    deadline.mockImplementation(prepared.deadlineAt);

    async function sample(candidate: typeof runner, cutoff: number) {
      const request = post(query, accept);
      value.mockClear();
      time.start(cutoff);
      const response = await createFetchHandler(candidate)(request);
      return {
        samples: time.stop(),
        calls: value.mock.calls.length,
        status: response.status,
        body: await response.text(),
      };
    }
    const end = accept === 'application/json' ? 7 : 9;
    for (let cutoff = 2; cutoff <= end + 1; cutoff++) {
      const cold = await sample(createRunner(settings), cutoff);
      const warm = await sample(runner, cutoff);
      expect(warm).toEqual(cold);
      expect(warm.samples).toBe(Math.min(cutoff, end));
      expect(warm.status).toBe(
        cutoff <= 4 ? 408 : accept === 'text/event-stream' || cutoff > end ? 200 : 294,
      );
      expect(warm.body.includes(timeout.message)).toBe(cutoff <= end);
    }
  },
);

test('staged responses check every collection scope after inline recipe reuse', async () => {
  const time = clock();
  const runner = createRunner({
    schema,
    security,
    root: { row: {} },
    resolvers: { 'Row.value': () => 1 },
  });
  const runFetch = createFetchHandler(runner);
  const query = '{ row { value } }';
  for (let i = 0; i < 6; i++) await runner.run({ query }, host);
  const request = post(query, 'text/event-stream');
  time.start(5);
  const response = await runFetch(request);
  expect(time.stop()).toBe(5);
  expect(response.status).toBe(200);
  expect(JSON.parse((await response.text()).split('\n')[1].slice(6))).toEqual({
    data: { row: { value: null } },
    errors: [{ ...timeout, path: ['row', 'value'] }],
  });
});

test.each([plain, schema])(
  'preserves the scalar deadline boundaries for each schema profile %#',
  async active => {
    const time = clock();
    const one = vi.fn(() => 1);
    const runner = createRunner({ schema: active, security, plainResolvers: { 'Query.one': one } });
    const input = { query: '{ one }' };
    for (let i = 0; i < 6; i++) await runner.run(input, host);
    for (const cutoff of [2, 3, 4]) {
      one.mockClear();
      time.start(cutoff);
      const { result } = await runner.run(input, host);
      const incremental = active === schema;
      expect(time.stop()).toBe(incremental && cutoff > 2 ? 3 : 2);
      expect(one).toHaveBeenCalledTimes(incremental && cutoff === 2 ? 0 : 1);
      if (cutoff === 2) {
        expect(result).toEqual({ data: { one: null }, errors: [fieldTimeout] });
      } else if (incremental && cutoff === 3) {
        expect(result).toEqual({ data: { one: 1 }, errors: [timeout] });
      } else {
        expect(result).toEqual({ data: { one: 1 } });
      }
    }
  },
);

test('discards a returned thenable when the deadline expires before settlement', async () => {
  const time = clock();
  const then = vi.fn((resolve: (value: number) => void) => resolve(1));
  const runner = createRunner({
    schema,
    security,
    plainResolvers: {
      'Query.one': () => {
        time.start(1);
        return { then };
      },
    },
  });
  const { result } = await runner.run({ query: '{ one }' }, host);
  expect(time.stop()).toBe(1);
  expect(then).toHaveBeenCalledOnce();
  expect(result).toEqual({ data: { one: null }, errors: [fieldTimeout] });
});

test('checks a resolved promise before and after publishing its scalar', async () => {
  const time = clock();
  for (const cutoff of [2, 3]) {
    const runner = createRunner({
      schema,
      security,
      plainResolvers: {
        'Query.one': () => {
          time.start(cutoff);
          return Promise.resolve(1);
        },
      },
    });
    const { result } = await runner.run({ query: '{ one }' }, host);
    expect(time.stop()).toBe(cutoff);
    expect(result).toEqual(
      cutoff === 2
        ? { data: { one: null }, errors: [fieldTimeout] }
        : { data: { one: 1 }, errors: [timeout] },
    );
  }
});

test('settles a synchronously nulled stream before dispatching its sibling', async () => {
  const time = clock();
  let closed = false;
  let closedBeforeSibling = false;
  const vs = {
    *[Symbol.iterator]() {
      try {
        time.start(1);
        yield null;
      } finally {
        closed = true;
      }
    },
  };
  const run = createFetchHandler(
    createRunner({
      schema,
      security,
      root: { vs },
      plainResolvers: {
        'Query.one': () => {
          closedBeforeSibling = closed;
          return 1;
        },
      },
    }),
  );
  const response = await run(post('{ vs @stream(initialCount: 1) one }', 'text/event-stream'));
  expect(closedBeforeSibling).toBe(true);
  expect(time.stop()).toBe(1);
  expect(response.status).toBe(200);
  expect(JSON.parse((await response.text()).split('\n')[1].slice(6))).toEqual({
    data: { vs: null, one: 1 },
    errors: [
      {
        message: 'Cannot return null for non-nullable field Query.vs.',
        path: ['vs', 0],
        extensions: { coordinate: 'Query.vs' },
      },
      timeout,
    ],
  });
});

test.each([0, 6])(
  'publishes all timeouts before iterator cleanup can abort the request after %i runs',
  async warm => {
    const time = clock();
    const controller = new AbortController();
    const vs = {
      [Symbol.asyncIterator]() {
        return {
          next: () => new Promise(() => {}),
          return() {
            controller.abort('cleanup');
            return Promise.resolve({ done: true });
          },
        };
      },
    };
    let expire = false;
    const runner = createRunner({
      schema,
      security,
      resolvers: {
        'Query.row': () => {
          if (expire) time.start(1);
          return {};
        },
        'Row.value': () => 1,
        'Query.vs': () => (expire ? vs : [1]),
      },
    });
    const input = { query: '{ vs row { value } }' };
    for (let i = 0; i < warm; i++) await runner.run(input, host);
    expire = true;
    const { result } = await runner.run(input, { ...host, signal: controller.signal });
    time.stop();
    expect(result).toEqual({
      data: null,
      errors: [
        { ...timeout, path: ['vs'] },
        { ...timeout, path: ['row', 'value'] },
        { message: 'Execution was aborted.' },
      ],
    });
  },
);

test.each([
  ['return', 0, 3, 408],
  ['return', 1, 3, 408],
  ['return', 2, 4, 294],
  ['return', 3, 5, 200],
  ['throw', 0, 3, 408],
  ['throw', 1, 3, 408],
  ['throw', 2, 3, 422],
  ['resolve', 2, 3, 408],
  ['resolve', 3, 3, 408],
  ['resolve', 4, 4, 294],
  ['resolve', 5, 5, 200],
  ['reject', 2, 3, 408],
  ['reject', 3, 3, 408],
  ['reject', 4, 3, 422],
] as const)(
  'preserves Fetch context %s ordering at microtask %i',
  async (mode, delay, samples, expiryStatus) => {
    const schema = buildTestSchema('type Query { one: Int } type Mutation { one: Int }');
    const time = vi.spyOn(performance, 'now');
    for (const abort of [false, true]) {
      const controller = new AbortController();
      const one = vi.fn(() => 1);
      const run = createFetchHandler(
        createRunner({
          schema,
          security: { deadlines: { mutationMs: 10 }, maskErrors: false },
          plainResolvers: { 'Mutation.one': one },
          createContext() {
            function interrupt(steps: number) {
              if (steps) queueMicrotask(() => interrupt(steps - 1));
              else if (abort) controller.abort();
              else time.mockReturnValue(10);
            }
            interrupt(delay);
            if (mode === 'throw') throw new Error('late');
            if (mode === 'reject') return Promise.reject(new Error('late'));
            return mode === 'resolve' ? Promise.resolve(false) : false;
          },
        }),
      );
      const request = post('mutation { one }', 'application/json', controller.signal);
      time.mockClear().mockReturnValue(0);
      const response = await run(request);
      expect(time).toHaveBeenCalledTimes(delay === 0 && !abort ? 3 : samples + 1);
      const status = abort && expiryStatus === 408 ? 500 : expiryStatus;
      expect(response.status).toBe(status);
      expect(one).toHaveBeenCalledTimes(status === 200 ? 1 : 0);
      if (status === 408) expect(await response.json()).toEqual({ errors: [timeout] });
      else if (status === 422)
        expect(await response.json()).toEqual({ errors: [{ message: 'late' }] });
      else if (status === 500)
        expect(await response.text()).toBe('Unable to produce a GraphQL response.');
      else if (status === 200) expect(await response.json()).toEqual({ data: { one: 1 } });
      else {
        expect(await response.json()).toEqual(
          abort
            ? { data: null, errors: [{ message: 'Execution was aborted.' }] }
            : { data: { one: null }, errors: [fieldTimeout] },
        );
      }
    }
  },
);

test.each(['plainResolvers', 'resolvers'] as const)(
  'keeps the Fetch deadline ahead of an equal-time abort from %s',
  async registry => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    const controller = new AbortController();
    const run = createFetchHandler(
      createRunner({
        schema: plain,
        security,
        createContext: () => false,
        [registry]: {
          'Query.one': () => {
            setTimeout(() => controller.abort(), 10);
            return new Promise<number>(() => {});
          },
        },
      }),
    );
    const request = post('{ one }', 'application/json', controller.signal);
    const time = vi.spyOn(performance, 'now');
    const pending = run(request);
    await vi.advanceTimersByTimeAsync(10);
    const response = await pending;
    expect(time).toHaveBeenCalledTimes(registry === 'plainResolvers' ? 7 : 6);
    expect(response.status).toBe(294);
    expect(await response.json()).toEqual({ data: { one: null }, errors: [fieldTimeout] });
  },
);

test.each([8, 9])(
  'preserves pending Fetch completion after synchronous context at sample %i',
  async cutoff => {
    const time = clock();
    const run = createFetchHandler(
      createRunner({
        schema: plain,
        security,
        createContext: () => false,
        plainResolvers: { 'Query.one': () => Promise.resolve(1) },
      }),
    );
    const request = post('{ one }');
    time.start(cutoff);
    const response = await run(request);
    expect(time.stop()).toBe(8);
    expect(response.status).toBe(cutoff === 8 ? 294 : 200);
    expect(await response.json()).toEqual({
      data: { one: 1 },
      ...(cutoff === 8 && { errors: [timeout] }),
    });
  },
);

test.each([2, 3, 4])('checks a cancellable plain root at sample %i', async cutoff => {
  const time = clock();
  const one = vi.fn(() => 1);
  const runner = createRunner({ schema: plain, security, plainResolvers: { 'Query.one': one } });
  const runFetch = createFetchHandler(runner);
  for (let i = 0; i < 6; i++) await runner.run({ query: '{ one }' }, host);
  one.mockClear();
  const request = post('{ one }');
  time.start(cutoff);
  const response = await runFetch(request);
  expect(time.stop()).toBe(cutoff === 2 ? 2 : 4);
  expect(one).toHaveBeenCalledTimes(cutoff === 2 ? 0 : 1);
  expect(response.status).toBe(294);
  expect(await response.json()).toEqual({
    data: { one: cutoff === 4 ? 1 : null },
    errors: [cutoff === 4 ? timeout : fieldTimeout],
  });
});

test.each(['abort', 'expire', 'throw'])(
  'checks completion and settlement when scalar serialization ends in %s',
  async mode => {
    const schema = buildTestSchema('scalar Token type Query { one: Token }');
    const controller = new AbortController();
    const time = vi.spyOn(performance, 'now').mockReturnValue(0);
    const coerceResult = vi.fn(() => {
      if (mode === 'abort') controller.abort();
      else time.mockReturnValue(10);
      if (mode === 'throw') throw new Error('late');
      return 'ok';
    });
    const run = createFetchHandler(
      createRunner({
        schema,
        security,
        plainResolvers: { 'Query.one': () => 'ok' },
        scalars: new Map([['Token', { coerceResult }]]),
      }),
    );
    const request = post('{ one }', 'application/json', controller.signal);
    time.mockClear();
    const response = await run(request);
    expect(time).toHaveBeenCalledTimes(mode === 'abort' ? 5 : mode === 'expire' ? 4 : 3);
    expect(coerceResult).toHaveBeenCalledOnce();
    expect(response.status).toBe(294);
    expect(await response.json()).toEqual(
      mode === 'abort'
        ? { data: null, errors: [{ message: 'Execution was aborted.' }] }
        : { data: { one: null }, errors: [fieldTimeout] },
    );
  },
);

test('discards a cancellable plain root thenable after its deadline', async () => {
  const time = clock();
  const then = vi.fn((resolve: (value: number) => void) => resolve(1));
  const run = createFetchHandler(
    createRunner({
      schema: plain,
      security,
      plainResolvers: {
        'Query.one': () => {
          time.start(1);
          return { then };
        },
      },
    }),
  );
  const response = await run(post('{ one }'));
  time.stop();
  expect(response.status).toBe(294);
  expect(await response.json()).toEqual({ data: { one: null }, errors: [fieldTimeout] });
  expect(then).not.toHaveBeenCalled();
});

test('keeps the Fetch deadline through synchronous context and streamed leaf coercion', async () => {
  const time = vi.spyOn(performance, 'now').mockReturnValue(0);
  const schema = withIncrementalDirectives(
    buildTestSchema('scalar Token type Query { tokens: [Token] }'),
  );
  const run = createFetchHandler(
    createRunner({
      schema,
      security,
      createContext: () => {
        time.mockReturnValue(4);
        return false;
      },
      root: { tokens: ['late'] },
      scalars: new Map([
        [
          'Token',
          {
            coerceResult() {
              time.mockReturnValue(10);
              return 'late';
            },
          },
        ],
      ]),
    }),
  );
  const response = await run(post('{ tokens @stream }', 'text/event-stream'));
  expect(response.status).toBe(200);
  const frames = (await response.text()).split('\n').filter(line => line.startsWith('data: {'));
  expect(frames.map(line => JSON.parse(line.slice(6)))).toEqual([
    { data: { tokens: [] }, pending: [{ id: '0', path: ['tokens'] }], hasNext: true },
    {
      incremental: [
        { id: '0', subPath: [0], items: [null], errors: [{ ...timeout, path: ['tokens', 0] }] },
      ],
      completed: [{ id: '0' }],
      hasNext: false,
    },
  ]);
});

test.each(['decoded', 'fetch'])('skips expired %s context without observers', async mode => {
  const time = clock();
  const createContext = vi.fn();
  const runner = createRunner({ schema: plain, security, createContext });
  const handle = createFetchHandler(runner);
  const request = post('{ one }');
  time.start(2);
  const result =
    mode === 'decoded'
      ? (await runner.run({ query: '{ one }' })).result
      : await (await handle(request)).json();
  expect(result).toEqual({ errors: [timeout] });
  expect(createContext).not.toHaveBeenCalled();
});

test('timed staged recipes check uncached abstract policy boundaries before dispatch', async () => {
  const api = createGraphQL({ features: { incrementalDelivery: true } });
  const schema = api.schemaFromSDL(
    api.parseSchema(
      'type Query {item:Item} interface Item {value:Int} type A implements Item {value:Int} type B implements Item {value:Int}',
    ),
    { fieldPolicies: { 'Query.item': { costWeight: 2 } } },
  );
  const runner = api.createRunner({
    schema,
    security,
    trustedDocuments: new Map([['q', '{item{value}}']]),
    root: { item: { __typename: 'A', value: 1 } },
  });
  const request = new Request('http://localhost/graphql', {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'text/event-stream' },
    body: JSON.stringify({ documentId: 'q' }),
  });
  const time = clock();
  const handle = createFetchHandler(runner);
  time.start(6);
  const response = await handle(request);
  time.stop();
  expect(response.status).toBe(408);
});
