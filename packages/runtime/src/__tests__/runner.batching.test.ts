import { createFetchHandler } from '@gqqql/runtime/fetch';
// @ref LLP 0016#http-batching
import { responseErrorCause } from '@gqqql/errors';
import { expect, test, vi } from 'vitest';
import { deferredPromise } from '../../../../verification/helpers/deferred';
import { buildTestSchema } from '../../../../verification/helpers/schema';
import { createGraphQL } from '../index';
import { createRunner, markSafeError, type RunnerOptions } from '../runner';

const schema = buildTestSchema(`
  type Query { value: Int echo(n: Int!): Int failure: Int }
  type Mutation { write: Int }
  type Subscription { tick: Int }
`);
const json = 'application/json';
const read = { query: '{ value }' };
const write = { query: 'mutation { write }' };
const batching = { maxOperations: 3 };

function post(body: unknown, accept?: string, signal?: AbortSignal, media = json) {
  const headers = new Headers({ 'content-type': media });
  if (accept) headers.set('accept', accept);
  return new Request('https://example.test/graphql', {
    method: 'POST',
    body: JSON.stringify(body),
    headers,
    signal,
  });
}

test('requires explicit bounded batching, snapshots limits and leaves single operations alone', async () => {
  for (const value of [null, true, [], {}, { maxOperations: 1, concurrency: 2 }]) {
    expect(() => createRunner({ schema, batching: value as RunnerOptions['batching'] })).toThrow();
  }
  for (const value of [0, -1, 1.5, Infinity, NaN, Number.MAX_SAFE_INTEGER + 1, null, '2']) {
    const limit = value as number;
    expect(() => createRunner({ schema, batching: { maxOperations: limit } })).toThrow(RangeError);
    expect(() =>
      createRunner({ schema, batching: { ...batching, maxConcurrency: limit } }),
    ).toThrow(RangeError);
  }
  expect((await createFetchHandler(createRunner({ schema }))(post([read]))).status).toBe(422);
  const settings = { maxOperations: 1, maxConcurrency: Number.MAX_SAFE_INTEGER };
  const context = vi.fn();
  const runner = createRunner({ schema, batching: settings, createContext: context });
  const runFetch = createFetchHandler(runner, { batching: true });
  settings.maxOperations = 2;
  expect((await runFetch(post([read, read]))).status).toBe(400);
  expect(await (await runFetch(post([read]))).json()).toEqual([{ data: { value: null } }]);
  const single = post(read);
  const result = await runFetch(single);
  expect(result.headers.get('content-type')).toContain('application/graphql-response+json');
  expect(await result.json()).toEqual({ data: { value: null } });
  expect(context).toHaveBeenLastCalledWith(expect.objectContaining({ batchIndex: undefined }));
  expect(await runner.run([read])).toMatchObject([{ phase: 'execution' }]);
});

test('checks every envelope before parsing, creating context or executing writes', async () => {
  const change = vi.fn();
  const context = vi.fn();
  const onPhase = vi.fn();
  const run = createFetchHandler(
    createRunner({
      schema,
      batching,
      createContext: context,
      onPhase,
      formatResult: ({ result }) => result,
      resolvers: { 'Mutation.write': change },
    }),
    { batching: true },
  );
  for (const bad of [
    [],
    [write, write, write, write],
    ...[
      [],
      [read],
      null,
      false,
      {},
      { query: 1 },
      { ...read, operationName: 2 },
      { ...read, variables: [] },
      { ...read, extensions: 'no' },
    ].map(member => [write, member]),
  ]) {
    expect((await run(post(bad))).status).toBe(400);
  }
  expect(context).not.toHaveBeenCalled();
  expect(change).not.toHaveBeenCalled();
  expect(onPhase).not.toHaveBeenCalled();
});

test('requires acceptable JSON and enforces the existing media and whole-body byte limits', async () => {
  const change = vi.fn(() => 1);
  const run = createFetchHandler(
    createRunner({
      schema,
      batching,
      resolvers: { 'Mutation.write': change },
    }),
    { http: { maxBodyBytes: JSON.stringify([write]).length }, batching: true },
  );
  for (const accept of [
    'application/graphql-response+json',
    'text/event-stream',
    '*/*, application/json;q=0',
  ]) {
    expect((await run(post([write], accept))).status).toBe(406);
  }
  expect((await run(post([write], json, undefined, 'text/plain'))).status).toBe(415);
  expect((await run(post([write, read]))).status).toBe(413);
  expect(change).not.toHaveBeenCalled();
  for (const accept of [
    undefined,
    'application/*',
    'application/graphql-response+json, application/json;q=0.1',
  ]) {
    const response = await run(post([write], accept));
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe(json + '; charset=utf-8');
    expect(await response.json()).toEqual([{ data: { write: 1 } }]);
  }
});

test('selects trusted IDs independently after checking the entire envelope list', async () => {
  const change = vi.fn(() => 1);
  const run = createFetchHandler(
    createRunner({
      schema,
      batching,
      trustedDocuments: new Map([['id', write.query]]),
      resolvers: { 'Mutation.write': change },
    }),
    { batching: true },
  );
  const known = { documentId: 'id' };
  for (const invalid of [read, { ...known, ...read }, { documentId: '' }]) {
    expect((await run(post([known, invalid]))).status).toBe(400);
  }
  expect(change).not.toHaveBeenCalled();
  const response = await run(post([{ documentId: 'other' }, known]));
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject([
    { errors: [{ message: 'Unknown documentId.' }] },
    { data: { write: 1 } },
  ]);
});

test('returns individual failures with original causes, one parse per member and independent formatting', async () => {
  const privateError = new Error('private field');
  const denied = new Error('private context');
  const phases: string[] = [];
  const causes: unknown[] = [];
  const parsed = vi.fn();
  const run = createFetchHandler(
    createRunner<number>({
      schema,
      batching: { maxOperations: 8 },
      parseCache: false,
      onPhase(phase) {
        if (phase === 'parse') parsed();
      },
      createContext({ batchIndex: index }) {
        if (index === 5) return Promise.reject(denied);
        return index!;
      },
      resolvers: {
        'Query.value': (_, _args, index) => index,
        'Query.failure': () => {
          throw privateError;
        },
      },
      formatResult({ phase, result }, host) {
        phases.push(phase);
        const error = result.errors?.[0];
        if (error) causes.push(responseErrorCause(error));
        if (host.context === 4) {
          return { ...result, errors: [markSafeError({ message: 'Public' }, { code: 'SAFE' })] };
        }
        return result;
      },
    }),
    { batching: true },
  );
  const response = await run(
    post([
      { query: '{' },
      { query: '{ absent }' },
      { ...read, operationName: 'Missing' },
      { query: 'query($n:Int!){echo(n:$n)}' },
      { query: '{ value failure }' },
      read,
      { query: '{ failure }' },
      read,
    ]),
  );
  expect(response.status).toBe(200);
  const results = await response.json();
  expect(parsed).toHaveBeenCalledTimes(8);
  expect(phases).toEqual([
    'parse',
    'validation',
    'operation',
    'input',
    'execution',
    'request',
    'execution',
    'execution',
  ]);
  expect(causes[4]).toBe(privateError);
  expect(causes[5]).toBe(denied);
  expect(causes[6]).toBe(privateError);
  expect(JSON.stringify(results)).not.toContain('private');
  const masked = { message: 'Internal server error.' };
  expect(results).toMatchObject([
    ...Array(4).fill({ errors: [expect.anything()] }),
    {
      data: { value: 4, failure: null },
      errors: [{ message: 'Public', extensions: { code: 'SAFE' } }],
    },
    { errors: [masked] },
    { data: { failure: null }, errors: [masked] },
    { data: { value: 7 } },
  ]);
});

test('lets a standalone operation start before expanding a concurrent batch', async () => {
  const starts: (number | undefined)[] = [];
  const gate = deferredPromise<void>();
  const runner = createRunner({
    schema,
    batching: { ...batching, maxConcurrency: 3 },
    createContext({ batchIndex }) {
      starts.push(batchIndex);
      if (batchIndex !== undefined) return gate.promise;
    },
    root: { value: 1 },
  });
  const batch = runner.run([read, read, read]);
  expect(starts).toEqual([0]);
  await Promise.resolve();
  expect((await runner.run(read)).result).toEqual({ data: { value: 1 } });
  expect(starts).toEqual([0, undefined]);
  await new Promise<void>(resolve => setImmediate(resolve));
  expect(starts).toEqual([0, undefined, 1, 2]);
  gate.resolve();
  expect(await batch).toHaveLength(3);
});

test('finishes a batch drained by its first worker without waiting for the host turn', async () => {
  const runner = createRunner({
    schema,
    batching: { ...batching, maxConcurrency: 2 },
    root: { value: 1 },
  });
  vi.useFakeTimers();
  try {
    const results = await runner.run([read, read]);
    expect(results.map(outcome => outcome.result.data)).toEqual([{ value: 1 }, { value: 1 }]);
  } finally {
    vi.useRealTimers();
  }
});

test('cancelling before the host turn prevents queued mutation contexts', async () => {
  const controller = new AbortController();
  const context = vi.fn(() => new Promise<void>(() => {}));
  const runner = createRunner({
    schema,
    batching: { ...batching, maxConcurrency: 2 },
    createContext: context,
  });
  const batch = runner.run([read, write], { signal: controller.signal });
  controller.abort(new Error('disconnect'));
  await expect(batch).rejects.toBe(controller.signal.reason);
  await new Promise<void>(resolve => setImmediate(resolve));
  expect(context).toHaveBeenCalledTimes(1);
});

test.each(['decoded', 'fetch'])(
  'bounds concurrent %s members and fills the original slots on reverse completion',
  async mode => {
    const gates = Array.from({ length: 3 }, () => deferredPromise<void>());
    const started = gates.map(() => deferredPromise<void>());
    const order: number[] = [];
    const requests: number[] = [];
    const signals: AbortSignal[] = [];
    const runner = createRunner<number>({
      schema,
      batching: { ...batching, maxConcurrency: 2 },
      createContext({ batchIndex: index }) {
        requests.push(index!);
        return index!;
      },
      resolvers: {
        async 'Query.value'(_, _args, index, field) {
          signals.push(field.signal);
          started[index].resolve();
          await gates[index].promise;
          order.push(index);
          return index;
        },
      },
    });
    const input = [read, read, read];
    const response =
      mode === 'decoded'
        ? runner.run(input).then(outcomes => outcomes.map(o => o.result))
        : createFetchHandler(runner, { batching: true })(post(input)).then(r => r.json());
    await started[1].promise;
    expect(requests).toHaveLength(2);
    gates[1].resolve();
    await started[2].promise;
    gates[2].resolve();
    await gates[2].promise;
    gates[0].resolve();
    expect(await response).toEqual([0, 1, 2].map(value => ({ data: { value } })));
    expect(order).toEqual([1, 2, 0]);
    expect(requests).toEqual([0, 1, 2]);
    expect(new Set(signals).size).toBe(3);
  },
);

test.each([0, 1000])(
  'isolates context and error signals on serial members with a %i ms deadline',
  async ms => {
    const controller = new AbortController();
    const contexts: AbortSignal[] = [];
    const errors: AbortSignal[] = [];
    const runner = createRunner({
      schema,
      batching,
      security: { deadlines: { queryMs: ms, mutationMs: ms } },
      createContext({ signal }) {
        contexts.push(signal);
      },
      formatError(error, { signal }) {
        errors.push(signal!);
        return error;
      },
      plainResolvers: {
        'Query.value'() {
          throw new Error('private');
        },
      },
    });
    const results = await runner.run([read, read, read], { signal: controller.signal });
    expect(results.map(r => r.result.errors?.[0].message)).toEqual(
      Array(3).fill('Internal server error.'),
    );
    expect(new Set(contexts).size).toBe(3);
    expect(new Set(errors).size).toBe(3);
    for (let i = 0; i < 3; i++) expect(contexts[i] === errors[i]).toBe(!ms);
    controller.abort('closed');
    for (const signal of [...contexts, ...errors]) expect(signal.reason).toBe('closed');
  },
);

test('keeps whole-result formatter signals separate even without context creation', async () => {
  const signals = new Set<AbortSignal>();
  const runner = createRunner({
    schema,
    batching,
    formatResult({ result }, { signal }) {
      signals.add(signal!);
      return result;
    },
  });
  await runner.run([read, read, read]);
  expect(signals.size).toBe(3);
});

test('defaults to serial members and preserves serial mutation root fields', async () => {
  const events: string[] = [];
  const run = createFetchHandler(
    createRunner<number>({
      schema,
      batching,
      createContext: ({ batchIndex: index }) => index!,
      resolvers: {
        async 'Mutation.write'(_, _args, index) {
          events.push('start' + index);
          await Promise.resolve();
          events.push('end' + index);
          return index;
        },
      },
    }),
    { batching: true },
  );
  await run(post([{ query: 'mutation { a: write b: write }' }, write]));
  expect(events).toEqual(['start0', 'end0', 'start0', 'end0', 'start1', 'end1']);
});

test('keeps operation budgets independent and resolves incremental fields inline without opening subscriptions', async () => {
  const graphql = createGraphQL({ features: { incrementalDelivery: true } });
  const subscribe = vi.fn();
  const run = createFetchHandler(
    graphql.createRunner({
      schema: graphql.schemaFromSDL('type Query { list: [Int] } type Subscription { tick: Int }'),
      batching: { maxOperations: 4, maxConcurrency: 2 },
      root: { list: [1, 2] },
      subscribeResolvers: { 'Subscription.tick': subscribe },
      security: { limits: { maxResponseNodes: 3 } },
    }),
    { batching: true },
  );
  const query = { query: '{ list @stream(initialCount: 1) }' };
  const response = await run(
    post(
      [query, { query: '{ a:list b:list }' }, { query: 'subscription { tick }' }, query],
      'text/event-stream, multipart/mixed, application/json',
    ),
  );
  expect(response.status).toBe(200);
  expect(response.headers.get('content-type')).toContain(json);
  const data = { data: { list: [1, 2] } };
  expect(await response.json()).toEqual([
    data,
    {
      data: null,
      errors: [expect.objectContaining({ extensions: { code: 'OPERATION_LIMIT_EXCEEDED' } })],
    },
    { errors: [{ message: 'Subscriptions require a streaming transport.' }] },
    data,
  ]);
  expect(subscribe).not.toHaveBeenCalled();
});

test('expires a stalled context independently and starts a fresh deadline after queueing', async () => {
  const run = createFetchHandler(
    createRunner<number>({
      schema,
      batching,
      security: { deadlines: { queryMs: 50 } },
      createContext: ({ batchIndex: index }) => (index ? index : new Promise<number>(() => {})),
      resolvers: { 'Query.value': (_, _args, index) => index },
    }),
    { batching: true },
  );
  const response = await run(post([read, read]));
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject([
    { errors: [{ extensions: { code: 'OPERATION_TIMEOUT' } }] },
    { data: { value: 1 } },
  ]);
});

test('disconnect aborts pending context and active work without starting queued writes', async () => {
  const controller = new AbortController();
  const started = deferredPromise<AbortSignal>();
  const pending = deferredPromise<void>();
  const context = vi.fn(({ batchIndex: index }: { batchIndex?: number }) => {
    if (index) {
      pending.resolve();
      return new Promise<void>(() => {});
    }
  });
  const change = vi.fn();
  const run = createFetchHandler(
    createRunner({
      schema,
      batching: { ...batching, maxConcurrency: 2 },
      createContext: context,
      resolvers: {
        'Mutation.write': change,
        'Query.value': (_, _args, _context, field) => {
          started.resolve(field.signal);
          return new Promise<number>(() => {});
        },
      },
    }),
    { batching: true },
  );
  const response = run(post([read, write, write], json, controller.signal));
  const active = await started.promise;
  await pending.promise;
  const reason = markSafeError(new Error('private disconnect'));
  controller.abort(reason);
  expect(active.aborted).toBe(true);
  expect(await (await response).text()).not.toContain('private');
  expect(context).toHaveBeenCalledTimes(2);
  expect(change).not.toHaveBeenCalled();
});

test('masks a context failure without rolling back or skipping other mutations', async () => {
  let writes = 0;
  const run = createFetchHandler(
    createRunner({
      schema,
      batching,
      createContext({ batchIndex: index }) {
        if (index === 1) throw new Error('private');
      },
      resolvers: { 'Mutation.write': () => ++writes },
    }),
    { batching: true },
  );
  const response = await run(post([write, write, write]));
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject([
    { data: { write: 1 } },
    { errors: [{ message: 'Internal server error.' }] },
    { data: { write: 2 } },
  ]);
});

test('stops the queue on a formatter failure and cancels its active sibling', async () => {
  let active: AbortSignal | undefined;
  const change = vi.fn();
  const run = createFetchHandler(
    createRunner({
      schema,
      batching: { ...batching, maxConcurrency: 2 },
      resolvers: {
        'Query.value': (_, _args, _context, { signal }) => {
          active = signal;
          return new Promise<number>(() => {});
        },
        'Mutation.write': change,
      },
      formatResult() {
        throw new Error('private');
      },
    }),
    { batching: true },
  );
  const response = await run(post([read, { query: '{' }, write]));
  expect(response.status).toBe(500);
  expect(await response.text()).toBe('Unable to produce a GraphQL response.');
  expect(active?.aborted).toBe(true);
  expect(change).not.toHaveBeenCalled();
});

test.each([
  ['single', 'promise', 3],
  ['batch', 'sync', 2],
  ['batch', 'promise', 3],
] as const)(
  'honors a queued abort before an untimed %s mutation with %s context',
  async (shape, mode, steps) => {
    const controller = new AbortController();
    const change = vi.fn(() => 1);
    const runner = createRunner({
      schema,
      batching,
      plainResolvers: { 'Mutation.write': change },
      createContext() {
        function interrupt(left: number) {
          if (left) queueMicrotask(() => interrupt(left - 1));
          else controller.abort();
        }
        interrupt(steps);
        return mode === 'sync' ? false : Promise.resolve(false);
      },
    });
    const handle = createFetchHandler(runner, { batching: true });
    const response = await handle(
      post(shape === 'batch' ? [write] : write, json, controller.signal),
    );
    expect(controller.signal.aborted).toBe(true);
    expect(change).not.toHaveBeenCalled();
    expect(response.status).toBe(shape === 'batch' ? 500 : 294);
  },
);
