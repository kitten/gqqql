import { deferredPromise } from '../../../../verification/helpers/deferred';
import { parse } from '@gqqql/query-parser';
import { withIncrementalDirectives } from '@gqqql/schema/internal';
import { expect, it, vi } from 'vitest';
import { buildTestSchema } from '../../../../verification/helpers/schema';
import { createLoader, execute, executeIncrementally } from '../index';
import { ExecutionDeadline, operationDeadline, deadlineExceeded } from '../internal';

// @ref LLP 0009#executor
const schema = buildTestSchema(`
  type Query { groups: [Group] items: [Item] }
  type Group { items: [Item] }
  type Item {
    id: Int
    slow: String
    batched: String
    loaded: String
    posts: [Int]
    optional(scale: Int! = 1): Int
    required(scale: Int! = 1): Int!
    child: Child!
  }
  type Child { required: Int! }
`);

interface Item {
  readonly id: number;
  readonly child: object;
  readonly posts?: Iterable<number>;
}

function items(count: number, posts?: (id: number) => Iterable<number>): Item[] {
  return Array.from({ length: count }, (_, id) => ({ id, child: {}, posts: posts?.(id) }));
}

function failEven(parent: unknown): number {
  const id = (parent as Item).id;
  if (id % 2 === 0) throw new Error('even');
  return id;
}

it('keeps unrelated per-position signals live across many field failures', async () => {
  const gate = deferredPromise<string>();
  const signals: AbortSignal[] = [];
  const result = execute({
    schema,
    document: parse('query($scale: Int) { groups { items { slow optional(scale: $scale) } } }'),
    variables: { scale: null },
    root: { groups: Array.from({ length: 100 }, () => ({ items: items(200) })) },
    resolvers: {
      'Item.slow': (_parent, _args, _context, field) => {
        signals.push(field.signal);
        return gate.promise;
      },
    },
  });
  expect(signals).toHaveLength(20_000);
  expect(signals.some(signal => signal.aborted)).toBe(false);
  gate.resolve('done');
  const { data, errors } = (await result) as {
    data: { groups: { items: object[] }[] };
    errors: object[];
  };
  expect(errors).toHaveLength(20_000);
  expect(data.groups[99].items[199]).toEqual({ slow: 'done', optional: null });
});

it('aborts exactly the per-position signals beneath each nulled boundary', async () => {
  const gate = deferredPromise<string>();
  const signals: AbortSignal[] = [];
  const result = execute({
    schema,
    document: parse('{ items { slow child { required } } }'),
    root: { items: items(20_000) },
    resolvers: {
      'Item.slow': (_parent, _args, _context, field) => {
        signals.push(field.signal);
        return gate.promise;
      },
    },
    plainResolvers: { 'Item.child': parent => parent, 'Child.required': failEven },
  });
  await Promise.resolve();
  expect(signals).toHaveLength(20_000);
  expect(signals.every((signal, id) => signal.aborted === (id % 2 === 0))).toBe(true);
  gate.resolve('done');
  const { data, errors } = (await result) as { data: { items: unknown[] }; errors: object[] };
  expect(errors).toHaveLength(10_000);
  expect(data.items.slice(0, 2)).toEqual([null, { slow: 'done', child: { required: 1 } }]);
  expect(signals[1].aborted).toBe(false);
});

it('keeps a batch signal live until its last parent is nulled', async () => {
  const count = 60_000;
  const gate = deferredPromise<string[]>();
  let signal!: AbortSignal;
  let first!: AbortSignal;
  let last!: AbortSignal;
  const run = (survivor: number) =>
    execute({
      schema,
      document: parse('{ items { batched child { required } } }'),
      root: { items: items(count) },
      batchResolvers: {
        'Item.batched': field => {
          signal = field.signal;
          first = field.signalAt(0);
          last = field.signalAt(count - 1);
          expect([signal.aborted, first.aborted, last.aborted]).toEqual([false, false, false]);
          return gate.promise;
        },
      },
      plainResolvers: {
        'Item.child': parent => parent,
        'Child.required': parent => {
          if ((parent as Item).id !== survivor) throw new Error('nulled');
          return 1;
        },
      },
    });

  const all = (await run(-1)) as { data: { items: unknown[] }; errors: object[] };
  expect([signal.aborted, first.aborted, last.aborted]).toEqual([true, true, true]);
  expect(all.errors).toHaveLength(count);
  expect(all.data.items.every(item => item === null)).toBe(true);

  const partial = run(count - 1);
  await Promise.resolve();
  expect(first.aborted).toBe(true);
  expect(last.aborted).toBe(false);
  expect(signal.aborted).toBe(false);
  gate.resolve(Array.from({ length: count }, () => 'kept'));
  const { data } = (await partial) as { data: { items: unknown[] } };
  expect(signal.aborted).toBe(false);
  expect(data.items[count - 2]).toBeNull();
  expect(data.items[count - 1]).toEqual({ batched: 'kept', child: { required: 1 } });
});

it('aborts a loader batch once every destination is nulled', async () => {
  const count = 40_000;
  const gate = deferredPromise<string[]>();
  let signal!: AbortSignal;
  const loader = createLoader({
    batch: (_keys: readonly number[], _context: unknown, shared: AbortSignal) => {
      signal = shared;
      return gate.promise;
    },
  });
  const { data, errors } = (await execute({
    schema,
    document: parse('{ items { loaded child { required } } }'),
    root: { items: items(count) },
    plainResolvers: {
      'Item.loaded': parent => loader.load((parent as Item).id),
      'Item.child': parent => parent,
      'Child.required': () => {
        throw new Error('nulled');
      },
    },
  })) as { data: { items: unknown[] }; errors: object[] };
  expect(signal.aborted).toBe(true);
  expect(errors).toHaveLength(count);
  expect(data.items.every(item => item === null)).toBe(true);
});

it('closes exactly the stream sources beneath each nulled boundary', async () => {
  const count = 15_000;
  const closed = new Set<number>();
  let returns = 0;
  const posts = (id: number): Iterable<number> => ({
    [Symbol.iterator]: () => ({
      next: () => ({ done: false, value: id }),
      return: () => {
        returns++;
        closed.add(id);
        return { done: true, value: undefined };
      },
    }),
  });
  const result = await executeIncrementally({
    schema: withIncrementalDirectives(schema),
    document: parse('{ items { posts @stream(initialCount: 0) child { required } } }'),
    root: { items: items(count, posts) },
    plainResolvers: { 'Item.child': parent => parent, 'Child.required': failEven },
  });
  if (!('next' in result)) throw new Error('Expected incremental delivery.');
  const initial = await result.next();
  expect(initial.value).toMatchObject({ hasNext: true });
  expect(initial.value.errors).toHaveLength(count / 2);
  expect(closed.size).toBe(count / 2);
  expect([...closed].every(id => id % 2 === 0)).toBe(true);
  await result.return?.();
  await result.return?.();
  expect(closed.size).toBe(count);
  expect(returns).toBe(count);
});

it('keeps open stream sources across unrelated stream argument failures', async () => {
  const result = await executeIncrementally({
    schema: withIncrementalDirectives(schema),
    document: parse(`query($count: Int!) {
      groups { items { open: posts @stream(initialCount: 0) failing: posts @stream(initialCount: $count) } }
    }`),
    variables: { count: -1 },
    root: { groups: Array.from({ length: 100 }, () => ({ items: items(150, () => [1, 2]) })) },
  });
  if (!('next' in result)) throw new Error('Expected incremental delivery.');
  const initial = await result.next();
  expect(initial.value.errors).toHaveLength(15_000);
  expect(initial.value).toMatchObject({
    hasNext: true,
    data: { groups: { 99: { items: { 149: { open: [], failing: null } } } } },
  });
  expect('pending' in initial.value && initial.value.pending).toHaveLength(15_000);
  await result.return?.();
});

it('keeps swapped and appended loader destinations live until the final subscriber settles', async () => {
  const rows = items(3).map(() => deferredPromise<string>());
  const failures = items(3).map(() => deferredPromise<number>());
  const extra = deferredPromise<Item[]>();
  const joined = deferredPromise<void>();
  let signal!: AbortSignal;
  const batch = vi.fn((keys: readonly number[], _context: unknown, shared: AbortSignal) => {
    signal = shared;
    return keys.map(key => rows[key].promise);
  });
  const loader = createLoader({ batch });
  const result = execute({
    schema,
    document: parse('{ items { loaded required } extra: items { loaded } }'),
    resolvers: {
      'Query.items': (_parent, _args, _context, field) =>
        field.responseKey === 'extra' ? extra.promise : items(3),
      'Item.required': parent => failures[(parent as Item).id].promise,
      'Item.loaded': parent => {
        if ((parent as Item).id === 3) joined.resolve();
        return loader.load((parent as Item).id % 3);
      },
    },
  });
  failures[0].reject(new Error('first'));
  failures[1].resolve(1);
  await Promise.resolve();
  rows[1].resolve('second');
  await Promise.resolve();
  expect(signal.aborted).toBe(false);
  extra.resolve([{ id: 3, child: {} }]);
  await joined.promise;
  failures[2].reject(new Error('third'));
  await Promise.resolve();
  expect(signal.aborted).toBe(false);
  rows[0].resolve('joined');
  expect(await result).toMatchObject({
    data: { items: [null, { loaded: 'second', required: 1 }, null], extra: [{ loaded: 'joined' }] },
    errors: [{ path: ['items', 0, 'required'] }, { path: ['items', 2, 'required'] }],
  });
  expect(signal.aborted).toBe(true);
  expect(batch).toHaveBeenCalledTimes(1);
  rows[2].reject(new Error('late'));
});

it('expires only the remaining live batch destinations after a local failure', async () => {
  const deadline = new ExecutionDeadline(undefined, performance.now() + 60000);
  const gate = deferredPromise<string[]>();
  let signals!: AbortSignal[];
  try {
    const result = execute({
      schema,
      document: parse('{ items { batched required } }'),
      root: { items: items(2) },
      ...{ [operationDeadline]: deadline },
      batchResolvers: {
        'Item.batched': field => {
          signals = [field.signal, field.signalAt(0), field.signalAt(1)];
          return gate.promise;
        },
      },
      plainResolvers: { 'Item.required': failEven },
    });
    expect(signals.map(signal => signal.aborted)).toEqual([false, true, false]);
    const reason = signals[1].reason;
    deadline.expire();
    expect(await result).toMatchObject({
      data: { items: [null, { batched: null, required: 1 }] },
      errors: [
        { message: 'even', path: ['items', 0, 'required'] },
        { path: ['items', 1, 'batched'], extensions: { code: 'OPERATION_TIMEOUT' } },
      ],
    });
    expect(signals.map(signal => signal.reason)).toEqual([
      deadlineExceeded,
      reason,
      deadlineExceeded,
    ]);
  } finally {
    gate.resolve(['late', 'late']);
    deadline.stop();
  }
});
