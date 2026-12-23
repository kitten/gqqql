// @ref LLP 0018#execution-and-delivery
import { parse } from '@gqqql/query-parser';
import { withIncrementalDirectives } from '@gqqql/schema/internal';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { deferredPromise } from '../../../../verification/helpers/deferred';
import { buildTestSchema } from '../../../../verification/helpers/schema';
import {
  deadlineError,
  deadlineExceeded,
  ExecutionDeadline,
  inputDeadlineExceeded,
  iterableDeadlineStride,
  operationDeadline,
} from '../deadline';
import { createLoader, execute, executeIncrementally } from '../index';
import { operationCost } from '../internal';

const mutationSchema = buildTestSchema(
  'type Query { ok: Int } type Mutation { first: String second: String }',
);
const nodesSchema = buildTestSchema('type Query { nodes: [Node] } type Node { value: Int }');
const incrementalNodesSchema = withIncrementalDirectives(nodesSchema);

function createStrideProbe<T>(
  clock: { mock: { calls: unknown[] } },
  onExpire: () => void,
  valueOf: (index: number) => T,
  maxYields = iterableDeadlineStride + 16,
) {
  const probe = {
    yielded: 0,
    closed: false,
    callsAtStart: 0,
    callsBeforeStride: 0,
    step(): T {
      probe.yielded++;
      if (probe.yielded > maxYields) {
        throw new Error('Exceeded stride cutoff sentinel.');
      }
      if (probe.yielded === 1) {
        probe.callsAtStart = clock.mock.calls.length;
        onExpire();
      }
      if (probe.yielded === iterableDeadlineStride) {
        probe.callsBeforeStride = clock.mock.calls.length;
      }
      return valueOf(probe.yielded);
    },
    *generator(): Generator<T, undefined> {
      try {
        while (true) yield probe.step();
      } finally {
        probe.closed = true;
      }
    },
  };
  return probe;
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('per-depth deadline enforcement', () => {
  it('makes only 3 performance.now() calls inside execute() across 50,000 synchronous rows', () => {
    const schema = buildTestSchema('type Query { rows: [Row] } type Row { id: Int label: String }');
    const document = parse('{ rows { id label } }');
    const rows = Array.from({ length: 50_000 }, (_, i) => ({ id: i, label: 'row-' + i }));
    const clock = vi.spyOn(performance, 'now');
    const deadlineAt = performance.now() + 60_000;
    const beforeExecute = clock.mock.calls.length;
    const result = execute({
      schema,
      document,
      root: { rows },
      resolvers: {
        'Row.id': parent => (parent as { id: number }).id,
        'Row.label': parent => (parent as { label: string }).label,
      },
      ...{ [operationDeadline]: deadlineAt },
    });

    expect(result).not.toHaveProperty('then');
    expect(result).toEqual({ data: { rows } });
    expect(clock.mock.calls.length - beforeExecute).toBe(3);
    expect(clock).toHaveBeenCalledTimes(4);
  });

  it('cuts off deeper depths when expiry occurs during a parent resolver', () => {
    const schema = buildTestSchema('type Query { a: A } type A { b: B } type B { c: String }');
    let now = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const resolveA = vi.fn(() => {
      now = 10;
      return {};
    });
    const resolveB = vi.fn(() => ({}));
    const resolveC = vi.fn(() => 'leaf');
    const result = execute({
      schema,
      document: parse('{ a { b { c } } }'),
      resolvers: { 'Query.a': resolveA, 'A.b': resolveB, 'B.c': resolveC },
      ...{ [operationDeadline]: 10 },
    });

    expect(result).toEqual({
      data: { a: { b: null } },
      errors: [{ ...deadlineError, path: ['a', 'b'] }],
    });
    expect(resolveA).toHaveBeenCalledTimes(1);
    expect(resolveB).not.toHaveBeenCalled();
    expect(resolveC).not.toHaveBeenCalled();
  });
});

describe('condition 1: mutation root fields and publication', () => {
  it('prevents invoking subsequent serial mutation root fields after synchronous expiry', () => {
    let now = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const first = vi.fn(() => {
      now = 10;
      return 'wrote';
    });
    const second = vi.fn(() => 'should-not-write');
    const result = execute({
      schema: mutationSchema,
      document: parse('mutation { first second }'),
      resolvers: { 'Mutation.first': first, 'Mutation.second': second },
      ...{ [operationDeadline]: 10 },
    });

    expect(result).toEqual({
      data: { first: 'wrote', second: null },
      errors: [{ ...deadlineError, path: ['second'] }],
    });
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).not.toHaveBeenCalled();
  });

  it('prevents invoking subsequent serial mutation root fields when an async field settles after deadline before timer fires', async () => {
    vi.useFakeTimers();
    let now = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const pending = deferredPromise<string>();
    const second = vi.fn(() => 'should-not-write');
    const execution = execute({
      schema: mutationSchema,
      document: parse('mutation { first second }'),
      resolvers: {
        'Mutation.first': () => pending.promise,
        'Mutation.second': second,
      },
      ...{ [operationDeadline]: 50 },
    });

    now = 100;
    pending.resolve('late');
    expect(await execution).toEqual({
      data: { first: null, second: null },
      errors: [
        { ...deadlineError, path: ['first'] },
        { ...deadlineError, path: ['second'] },
      ],
    });
    expect(second).not.toHaveBeenCalled();
  });

  it('emits publication OPERATION_TIMEOUT on a flat synchronous leaf overrun', () => {
    const schema = buildTestSchema('type Query { a: Int b: Int }');
    let now = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const result = execute({
      schema,
      document: parse('{ a b }'),
      resolvers: {
        'Query.a': () => 1,
        'Query.b': () => {
          now = 25;
          return 2;
        },
      },
      ...{ [operationDeadline]: 10 },
    });

    expect(result).toEqual({ data: { a: 1, b: 2 }, errors: [deadlineError] });
  });
});

describe('condition 2: 1,024-item synchronous iterable bound', () => {
  it('stops an infinite generic iterable at iterableDeadlineStride and closes it', () => {
    const schema = buildTestSchema('type Query { numbers: [Int] }');
    let now = 0;
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => now);
    const probe = createStrideProbe(
      clock,
      () => {
        now = 10;
      },
      index => index,
    );
    const result = execute({
      schema,
      document: parse('{ numbers }'),
      root: { numbers: probe.generator() },
      ...{ [operationDeadline]: 10 },
    });

    expect(result).toEqual({
      data: { numbers: null },
      errors: [{ ...deadlineError, path: ['numbers'] }],
    });
    expect(probe.yielded).toBe(iterableDeadlineStride);
    expect(probe.closed).toBe(true);
    expect(probe.callsBeforeStride).toBe(1);
    expect(clock).toHaveBeenCalledTimes(2);
  });

  it('stops an infinite custom-iterator array at iterableDeadlineStride and closes it', () => {
    let now = 0;
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => now);
    const probe = createStrideProbe(
      clock,
      () => {
        now = 10;
      },
      index => ({ value: index }),
    );
    const nodes: { value: number }[] = [];
    nodes[Symbol.iterator] = () => probe.generator();
    const readValue = vi.fn((parent: unknown) => (parent as { value: number }).value);
    const result = execute({
      schema: nodesSchema,
      document: parse('{ nodes { value } }'),
      root: { nodes },
      plainResolvers: { 'Node.value': readValue },
      ...{ [operationDeadline]: 10 },
    });

    expect(result).toEqual({
      data: { nodes: null },
      errors: [{ ...deadlineError, path: ['nodes'] }],
    });
    expect(probe.yielded).toBe(iterableDeadlineStride);
    expect(probe.closed).toBe(true);
    expect(readValue).not.toHaveBeenCalled();
    expect(probe.callsBeforeStride).toBe(1);
    expect(clock).toHaveBeenCalledTimes(2);
  });

  it('stops an infinite incremental sync cursor via @stream at iterableDeadlineStride and closes it', () => {
    let now = 0;
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => now);
    const probe = createStrideProbe(
      clock,
      () => {
        now = 10;
      },
      index => ({ value: index }),
    );
    const readValue = vi.fn((parent: unknown) => (parent as { value: number }).value);
    const result = executeIncrementally({
      schema: incrementalNodesSchema,
      document: parse('{ nodes @stream(initialCount: 2048) { value } }'),
      root: { nodes: probe.generator() },
      plainResolvers: { 'Node.value': readValue },
      ...{ [operationDeadline]: 10 },
    });

    expect(Symbol.asyncIterator in result).toBe(false);
    expect(result).toEqual({
      data: { nodes: null },
      errors: [{ ...deadlineError, path: ['nodes'] }],
    });
    expect(probe.yielded).toBe(iterableDeadlineStride);
    expect(probe.closed).toBe(true);
    expect(readValue).not.toHaveBeenCalled();
    expect(probe.callsBeforeStride).toBe(probe.callsAtStart);
    expect(clock).toHaveBeenCalledTimes(probe.callsAtStart + 1);
  });

  it('stops an infinite synchronous async-iterator cursor under withIncrementalDirectives at iterableDeadlineStride', () => {
    let now = 0;
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => now);
    const probe = createStrideProbe(
      clock,
      () => {
        now = 10;
      },
      index => ({ value: index }),
    );
    const nodes = {
      [Symbol.asyncIterator]() {
        return {
          next() {
            return { done: false as const, value: probe.step() };
          },
          return() {
            probe.closed = true;
            return { done: true as const, value: undefined };
          },
        };
      },
    };
    const readValue = vi.fn((parent: unknown) => (parent as { value: number }).value);
    const result = execute({
      schema: incrementalNodesSchema,
      document: parse('{ nodes { value } }'),
      root: { nodes },
      plainResolvers: { 'Node.value': readValue },
      ...{ [operationDeadline]: 10 },
    });

    expect(result).toEqual({
      data: { nodes: null },
      errors: [{ ...deadlineError, path: ['nodes'] }],
    });
    expect(probe.yielded).toBe(iterableDeadlineStride);
    expect(probe.closed).toBe(true);
    expect(readValue).not.toHaveBeenCalled();
    expect(probe.callsBeforeStride).toBe(probe.callsAtStart);
    expect(clock).toHaveBeenCalledTimes(probe.callsAtStart + 1);
  });

  it('does not re-read a changing Symbol.iterator accessor on abstract-object arrays', () => {
    const schema = buildTestSchema(
      'type Query { entries: [Entry] } union Entry = Item type Item { value: Int }',
    );
    let reads = 0;
    const entries: { __typename: string; value: number }[] = [
      { __typename: 'Item', value: 1 },
      { __typename: 'Item', value: 2 },
    ];
    Object.defineProperty(entries, Symbol.iterator, {
      get() {
        reads++;
        if (reads === 1) return Array.prototype[Symbol.iterator];
        return function* () {
          throw new Error('Must not re-read Symbol.iterator.');
        };
      },
    });
    const result = execute({
      schema,
      document: parse('{ entries { ... on Item { value } } }'),
      root: { entries },
      ...{ [operationDeadline]: performance.now() + 60_000 },
    });

    expect(reads).toBe(1);
    expect(result).toEqual({ data: { entries: [{ value: 1 }, { value: 2 }] } });
  });

  it('bounds leaf-array traversal against growing arrays and growing Proxy length', () => {
    const schema = buildTestSchema('scalar Grow type Query { grow: [Grow] proxied: [Int] }');
    const growing = [1, 2];
    let reads = 0;
    const proxied = new Proxy([10, 20], {
      get(target, prop, receiver) {
        if (prop === 'length') return 2 + reads++;
        return Reflect.get(target, prop, receiver);
      },
    });
    const result = execute({
      schema,
      document: parse('{ grow proxied }'),
      root: { grow: growing, proxied },
      scalars: new Map([
        [
          'Grow',
          {
            coerceResult(value: unknown) {
              if (growing.length < 10) growing.push(growing.length + 1);
              return value;
            },
          },
        ],
      ]),
      ...{ [operationDeadline]: performance.now() + 60_000 },
    });

    expect(result).toEqual({ data: { grow: [1, 2], proxied: [10, 20] } });
  });

  it('does not sample performance.now() per parent row for synchronous @stream cursors', () => {
    const schema = withIncrementalDirectives(
      buildTestSchema('type Query { rows: [Row!]! } type Row { items: [Int!]! }'),
    );
    const document = parse('{ rows { items @stream(initialCount: 3) } }');
    const clock = vi.spyOn(performance, 'now');
    const sampleCount = (rowCount: number) => {
      const rows = Array.from({ length: rowCount }, (_, i) => ({
        *items() {
          yield i;
          yield i + 1;
        },
      }));
      clock.mockClear();
      const result = executeIncrementally({
        schema,
        document,
        root: { rows },
        plainResolvers: { 'Row.items': (row: { items(): Generator<number> }) => row.items() },
        ...{ [operationDeadline]: performance.now() + 60_000 },
      });
      expect(Symbol.asyncIterator in result).toBe(false);
      return clock.mock.calls.length;
    };

    const smallCalls = sampleCount(2);
    const largeCalls = sampleCount(200);
    expect(largeCalls).toBe(smallCalls);
  });
});

describe('condition 3: policy walk scope checks', () => {
  it.each(['interface', 'union'] as const)(
    'checks deadline per concrete object scope and throws inputDeadlineExceeded on a wide %s',
    kind => {
      const names = Array.from({ length: 100 }, (_, i) => 'T' + i);
      const sdl =
        kind === 'interface'
          ? [
              'type Query { node: Node }',
              'interface Node { id: Int }',
              ...names.map(name => `type ${name} implements Node { id: Int }`),
            ].join('\n')
          : [
              'type Query { node: Any }',
              ...names.map(name => `type ${name} { id: Int }`),
              'union Any = ' + names.join(' | '),
            ].join('\n');
      const schema = buildTestSchema(sdl);
      const document = parse(kind === 'interface' ? '{ node { id } }' : '{ node { __typename } }');
      let ticks = 0;
      const clock = vi.spyOn(performance, 'now').mockImplementation(() => (++ticks >= 6 ? 10 : 0));
      let thrown: unknown;
      try {
        execute({
          schema,
          document,
          ...{ [operationCost]: 1000, [operationDeadline]: 10 },
        });
      } catch (error) {
        thrown = error;
      }

      expect(thrown).toBe(inputDeadlineExceeded);
      expect(clock).toHaveBeenCalledTimes(6);
    },
  );
});

describe('async timeout signal and ExecutionDeadline', () => {
  it('clears a numeric deadline after successful suspension without creating its signal', async () => {
    vi.useFakeTimers();
    const schema = buildTestSchema('type Query { slow: Int }');
    const readSignal = vi.spyOn(ExecutionDeadline.prototype, 'signal', 'get');
    const execution = execute({
      schema,
      document: parse('{ slow }'),
      signal: new AbortController().signal,
      resolvers: { 'Query.slow': async () => 1 },
      ...{ [operationDeadline]: performance.now() + 50 },
    });
    expect(vi.getTimerCount()).toBe(1);
    expect(await execution).toEqual({ data: { slow: 1 } });
    expect(vi.getTimerCount()).toBe(0);
    expect(readSignal).not.toHaveBeenCalled();
  });

  it('arms a lazy setTimeout on pending work and aborts field.signal with deadlineExceeded', async () => {
    vi.useFakeTimers();
    const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout');
    const schema = buildTestSchema('type Query { fast: Int slow: Int }');
    const syncResult = execute({
      schema,
      document: parse('{ fast }'),
      resolvers: { 'Query.fast': () => 1 },
      ...{ [operationDeadline]: performance.now() + 50 },
    });
    expect(syncResult).toEqual({ data: { fast: 1 } });
    expect(setTimeoutSpy).not.toHaveBeenCalled();

    let fieldSignal: AbortSignal | undefined;
    const execution = execute({
      schema,
      document: parse('{ slow }'),
      resolvers: {
        'Query.slow': (_parent, _args, _context, field) => {
          fieldSignal = field.signal;
          return new Promise<number>(() => {});
        },
      },
      ...{ [operationDeadline]: performance.now() + 50 },
    });
    expect(setTimeoutSpy).toHaveBeenCalledTimes(1);
    expect(fieldSignal?.aborted).toBe(false);

    await vi.advanceTimersByTimeAsync(50);
    expect(fieldSignal?.aborted).toBe(true);
    expect(fieldSignal?.reason).toBe(deadlineExceeded);
    expect(await execution).toEqual({
      data: { slow: null },
      errors: [{ ...deadlineError, path: ['slow'] }],
    });
  });

  it('skips timer arming for Infinity deadlines', async () => {
    vi.useFakeTimers();
    const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout');
    const schema = buildTestSchema('type Query { slow: String }');
    const pending = deferredPromise<string>();
    const standalone = new ExecutionDeadline(undefined, Infinity);
    expect(standalone.watch().aborted).toBe(false);
    expect(setTimeoutSpy).not.toHaveBeenCalled();

    const execution = execute({
      schema,
      document: parse('{ slow }'),
      resolvers: { 'Query.slow': () => pending.promise },
      ...{ [operationDeadline]: Infinity },
    });
    expect(setTimeoutSpy).not.toHaveBeenCalled();
    pending.resolve('done');
    expect(await execution).toEqual({ data: { slow: 'done' } });
  });

  it('expire() trips ExecutionDeadline immediately with zero extra performance.now() calls', async () => {
    vi.useFakeTimers();
    const clock = vi.spyOn(performance, 'now');
    const schema = buildTestSchema('type Query { slow: Int }');
    const standalone = new ExecutionDeadline(undefined, performance.now() + 60_000);
    const signal = standalone.watch();
    clock.mockClear();
    standalone.expire();
    expect(signal.aborted).toBe(true);
    expect(signal.reason).toBe(deadlineExceeded);
    expect(standalone.expired()).toBe(true);
    expect(clock).not.toHaveBeenCalled();
    standalone.stop();

    const deadline = new ExecutionDeadline(undefined, performance.now() + 60_000);
    let fieldSignal: AbortSignal | undefined;
    const execution = execute({
      schema,
      document: parse('{ slow }'),
      resolvers: {
        'Query.slow': (_parent, _args, _context, field) => {
          fieldSignal = field.signal;
          return new Promise<number>(() => {});
        },
      },
      ...{ [operationDeadline]: deadline },
    });
    clock.mockClear();
    deadline.expire();
    expect(fieldSignal?.aborted).toBe(true);
    expect(fieldSignal?.reason).toBe(deadlineExceeded);
    expect(await execution).toEqual({
      data: { slow: null },
      errors: [{ ...deadlineError, path: ['slow'] }],
    });
    expect(clock).not.toHaveBeenCalled();
  });

  it('stops array completion when a proxy length getter synchronously expires the watched deadline', async () => {
    vi.useFakeTimers();
    const leafSchema = buildTestSchema('scalar Tag type Query { values: [Tag] }');
    const leafDeadline = new ExecutionDeadline(undefined, performance.now() + 60_000);
    const coerceResult = vi.fn((value: unknown) => value);
    const leafPending = deferredPromise<unknown[]>();
    const leafExecution = execute({
      schema: leafSchema,
      document: parse('{ values }'),
      resolvers: { 'Query.values': () => leafPending.promise },
      scalars: new Map([['Tag', { coerceResult }]]),
      ...{ [operationDeadline]: leafDeadline },
    });
    leafPending.resolve(
      new Proxy(['a', 'b'], {
        get(target, prop, receiver) {
          if (prop === 'length') leafDeadline.expire();
          return Reflect.get(target, prop, receiver);
        },
      }),
    );

    expect(await leafExecution).toEqual({
      data: { values: null },
      errors: [{ ...deadlineError, path: ['values'] }],
    });
    expect(coerceResult).not.toHaveBeenCalled();

    const objectDeadline = new ExecutionDeadline(undefined, performance.now() + 60_000);
    const readValue = vi.fn((parent: unknown) => (parent as { value: number }).value);
    const objectPending = deferredPromise<unknown[]>();
    const objectExecution = execute({
      schema: nodesSchema,
      document: parse('{ nodes { value } }'),
      resolvers: {
        'Query.nodes': () => objectPending.promise,
        'Node.value': readValue,
      },
      ...{ [operationDeadline]: objectDeadline },
    });
    objectPending.resolve(
      new Proxy([{ value: 1 }, { value: 2 }], {
        get(target, prop, receiver) {
          if (prop === 'length') objectDeadline.expire();
          return Reflect.get(target, prop, receiver);
        },
      }),
    );

    expect(await objectExecution).toEqual({
      data: { nodes: null },
      errors: [{ ...deadlineError, path: ['nodes'] }],
    });
    expect(readValue).not.toHaveBeenCalled();
  });

  it('bounds Proxy arrays with Infinity length via iterableDeadlineStride on leaf and object arrays', () => {
    const leafSchema = buildTestSchema('type Query { numbers: [Int] }');
    let now = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    let leafReads = 0;
    const infiniteLeaf = new Proxy([] as number[], {
      get(target, prop, receiver) {
        if (prop === 'length') return Infinity;
        if (prop === '0' || (typeof prop === 'string' && /^\d+$/.test(prop))) {
          if (++leafReads === 1) now = 10;
          if (leafReads > iterableDeadlineStride + 16) throw new Error('Exceeded stride.');
          return leafReads;
        }
        return Reflect.get(target, prop, receiver);
      },
    });
    expect(
      execute({
        schema: leafSchema,
        document: parse('{ numbers }'),
        root: { numbers: infiniteLeaf },
        ...{ [operationDeadline]: 10 },
      }),
    ).toEqual({
      data: { numbers: null },
      errors: [{ ...deadlineError, path: ['numbers'] }],
    });
    expect(leafReads).toBe(iterableDeadlineStride);

    now = 0;
    let objectReads = 0;
    const infiniteObjects = new Proxy([] as { value: number }[], {
      get(target, prop, receiver) {
        if (prop === 'length') return Infinity;
        if (prop === '0' || (typeof prop === 'string' && /^\d+$/.test(prop))) {
          if (++objectReads === 1) now = 10;
          if (objectReads > iterableDeadlineStride + 16) throw new Error('Exceeded stride.');
          return { value: objectReads };
        }
        return Reflect.get(target, prop, receiver);
      },
    });
    expect(
      execute({
        schema: nodesSchema,
        document: parse('{ nodes { value } }'),
        root: { nodes: infiniteObjects },
        ...{ [operationDeadline]: 10 },
      }),
    ).toEqual({
      data: { nodes: null },
      errors: [{ ...deadlineError, path: ['nodes'] }],
    });
    expect(objectReads).toBe(iterableDeadlineStride);
  });

  it('carries admitted row count through ColumnBatch materialization for growing Proxy arrays', () => {
    let reads = 0;
    const growing = new Proxy([{ value: 1 }, { value: 2 }], {
      get(target, prop, receiver) {
        if (prop === 'length') return 2 + reads++;
        return Reflect.get(target, prop, receiver);
      },
    });
    const batchResolver = vi.fn((_field: unknown, parents: readonly unknown[]) =>
      parents.map(parent => (parent as { value: number }).value * 10),
    );
    const result = execute({
      schema: nodesSchema,
      document: parse('{ nodes { value } }'),
      root: { nodes: growing },
      batchResolvers: { 'Node.value': batchResolver },
      ...{ [operationDeadline]: performance.now() + 60_000 },
    });

    expect(result).toEqual({ data: { nodes: [{ value: 10 }, { value: 20 }] } });
    expect(batchResolver).toHaveBeenCalledTimes(1);
    expect(batchResolver.mock.calls[0]![1]).toHaveLength(2);
  });

  it('expires and closes a pending cursor when next() synchronously expires the watched deadline', async () => {
    vi.useFakeTimers();
    const deadline = new ExecutionDeadline(undefined, performance.now() + 60_000);
    const pending = deferredPromise<unknown>();
    let closed = false;
    const execution = execute({
      schema: incrementalNodesSchema,
      document: parse('{ nodes { value } }'),
      resolvers: { 'Query.nodes': () => pending.promise },
      ...{ [operationDeadline]: deadline },
    });
    pending.resolve({
      [Symbol.asyncIterator]() {
        return {
          next() {
            deadline.expire();
            return new Promise<IteratorResult<{ value: number }>>(() => {});
          },
          return() {
            closed = true;
            return { done: true as const, value: undefined };
          },
        };
      },
    });

    expect(await execution).toEqual({
      data: { nodes: null },
      errors: [{ ...deadlineError, path: ['nodes'] }],
    });
    expect(closed).toBe(true);
  });

  it('quiets a rejecting promise pulled from an indexed getter that expires the watched deadline', async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => {
      unhandled.push(reason);
    };
    process.on('unhandledRejection', onUnhandled);
    try {
      const leafSchema = buildTestSchema('type Query { numbers: [Int] }');
      const leafDeadline = new ExecutionDeadline(undefined, performance.now() + 60_000);
      const leafPending = deferredPromise<unknown[]>();
      const leafExecution = execute({
        schema: leafSchema,
        document: parse('{ numbers }'),
        resolvers: { 'Query.numbers': () => leafPending.promise },
        ...{ [operationDeadline]: leafDeadline },
      });
      const leafArray: unknown[] = new Array(1);
      Object.defineProperty(leafArray, '0', {
        enumerable: true,
        configurable: true,
        get() {
          leafDeadline.expire();
          return Promise.reject(new Error('leaf-rejected'));
        },
      });
      leafPending.resolve(leafArray);
      expect(await leafExecution).toEqual({
        data: { numbers: null },
        errors: [{ ...deadlineError, path: ['numbers'] }],
      });

      const objectDeadline = new ExecutionDeadline(undefined, performance.now() + 60_000);
      const objectPending = deferredPromise<unknown[]>();
      const objectExecution = execute({
        schema: nodesSchema,
        document: parse('{ nodes { value } }'),
        resolvers: { 'Query.nodes': () => objectPending.promise },
        ...{ [operationDeadline]: objectDeadline },
      });
      const objectArray: unknown[] = new Array(1);
      Object.defineProperty(objectArray, '0', {
        enumerable: true,
        configurable: true,
        get() {
          objectDeadline.expire();
          return Promise.reject(new Error('object-rejected'));
        },
      });
      objectPending.resolve(objectArray);
      expect(await objectExecution).toEqual({
        data: { nodes: null },
        errors: [{ ...deadlineError, path: ['nodes'] }],
      });

      await new Promise(resolve => setTimeout(resolve, 0));
      expect(unhandled).toEqual([]);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });

  it('checks deadline after cacheKey normalization on cache-only loader flushes', () => {
    const schema = buildTestSchema('type Query { first: Node } type Node { second: String }');
    let now = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    let keyCalls = 0;
    const select = vi.fn((loaded: { label: string }) => loaded.label);
    const loader = createLoader({
      cache: true,
      cacheKey(key: string) {
        if (++keyCalls >= 2) now = 10;
        return key;
      },
      batch(keys: readonly string[]) {
        return keys.map(key => ({ label: `loaded-${key}` }));
      },
    });
    const result = execute({
      schema,
      document: parse('{ first { second } }'),
      resolvers: {
        'Query.first': () => loader.load('k'),
        'Node.second': () => loader.load('k', select),
      },
      ...{ [operationDeadline]: 10 },
    });

    expect(select).not.toHaveBeenCalled();
    expect(result).toEqual({
      data: { first: { second: null } },
      errors: [{ ...deadlineError, path: ['first', 'second'] }],
    });
  });

  it('supports iterables whose Symbol.iterator function has a non-callable call property', () => {
    const schema = buildTestSchema('type Query { numbers: [Int] }');
    const iterFn = function* () {
      yield 1;
      yield 2;
    };
    Object.defineProperty(iterFn, 'call', { value: null });
    const result = execute({
      schema,
      document: parse('{ numbers }'),
      root: { numbers: { [Symbol.iterator]: iterFn } },
    });

    expect(result).toEqual({ data: { numbers: [1, 2] } });
  });

  it('reads a lazy iterator result value getter only once during async cursor settlement', async () => {
    let valueReads = 0;
    let pulled = 0;
    const nodes = {
      [Symbol.asyncIterator]() {
        return {
          next() {
            if (pulled++ > 0) return Promise.resolve({ done: true as const, value: undefined });
            const item: IteratorResult<{ value: number }> = {
              done: false,
              get value() {
                valueReads++;
                return { value: 42 };
              },
            };
            return Promise.resolve(item);
          },
        };
      },
    };
    const result = await execute({
      schema: incrementalNodesSchema,
      document: parse('{ nodes { value } }'),
      root: { nodes },
      ...{ [operationDeadline]: performance.now() + 60_000 },
    });

    expect(valueReads).toBe(1);
    expect(result).toEqual({ data: { nodes: [{ value: 42 }] } });
  });

  it('reports deadline timeout instead of backend error when a synchronous loader batch throws past expiry', () => {
    const schema = buildTestSchema('type Query { ok: String bad: String }');
    let now = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const select = vi.fn((loaded: string) => loaded);
    const okLoader = createLoader({
      batch: (keys: readonly string[]) => keys.map(key => `ok-${key}`),
    });
    const badLoader = createLoader({
      batch() {
        now = 10;
        throw new Error('backend-boom');
      },
    });
    const result = execute({
      schema,
      document: parse('{ ok bad }'),
      resolvers: {
        'Query.ok': () => okLoader.load('a', select),
        'Query.bad': () => badLoader.load('b'),
      },
      ...{ [operationDeadline]: 10 },
    });

    expect(select).not.toHaveBeenCalled();
    expect(result).toEqual({
      data: { ok: null, bad: null },
      errors: [
        { ...deadlineError, path: ['ok'] },
        { ...deadlineError, path: ['bad'] },
      ],
    });
  });
});
