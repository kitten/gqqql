import { deferredPromise } from '../../../../verification/helpers/deferred';
import { parse } from '@gqqql/query-parser';
import { withIncrementalDirectives } from '@gqqql/schema/internal';
import { expect, it } from 'vitest';
import { buildTestSchema } from '../../../../verification/helpers/schema';
import { createLoader, execute, executeIncrementally, type ResolverField } from '../index';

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
    schema, document: parse('query($scale: Int) { groups { items { slow optional(scale: $scale) } } }'),
    variables: { scale: null },
    root: { groups: Array.from({ length: 100 }, () => ({ items: items(200) })) },
    resolvers: { 'Item.slow': (_parent, _args, _context, field) => {
      signals.push(field.signal);
      return gate.promise;
    } },
  });
  expect(signals).toHaveLength(20_000);
  expect(signals.some(signal => signal.aborted)).toBe(false);
  gate.resolve('done');
  const { data, errors } = await result as { data: { groups: { items: object[] }[] }; errors: object[] };
  expect(errors).toHaveLength(20_000);
  expect(data.groups[99].items[199]).toEqual({ slow: 'done', optional: null });
});

it('aborts exactly the per-position signals beneath each nulled boundary', async () => {
  const gate = deferredPromise<string>();
  const signals: AbortSignal[] = [];
  const result = execute({
    schema, document: parse('{ items { slow child { required } } }'),
    root: { items: items(20_000) },
    resolvers: { 'Item.slow': (_parent, _args, _context, field) => {
      signals.push(field.signal);
      return gate.promise;
    } },
    plainResolvers: { 'Item.child': parent => parent, 'Child.required': failEven },
  });
  await Promise.resolve();
  expect(signals).toHaveLength(20_000);
  expect(signals.every((signal, id) => signal.aborted === (id % 2 === 0))).toBe(true);
  gate.resolve('done');
  const { data, errors } = await result as { data: { items: unknown[] }; errors: object[] };
  expect(errors).toHaveLength(10_000);
  expect(data.items.slice(0, 2)).toEqual([null, { slow: 'done', child: { required: 1 } }]);
  expect(signals[1].aborted).toBe(false);
});

it('keeps a batch signal live until its last parent is nulled', async () => {
  const count = 60_000;
  const gate = deferredPromise<string[]>();
  let view!: ResolverField;
  const run = (survivor: number) => execute({
    schema, document: parse('{ items { batched child { required } } }'),
    root: { items: items(count) },
    batchResolvers: { 'Item.batched': field => {
      view = field;
      return gate.promise;
    } },
    plainResolvers: {
      'Item.child': parent => parent,
      'Child.required': parent => {
        if ((parent as Item).id !== survivor) throw new Error('nulled');
        return 1;
      },
    },
  });

  const all = await run(-1) as { data: { items: unknown[] }; errors: object[] };
  expect(view.signal.aborted).toBe(true);
  expect(all.errors).toHaveLength(count);
  expect(all.data.items.every(item => item === null)).toBe(true);

  const partial = run(count - 1);
  await Promise.resolve();
  const signal = view.signal;
  expect(signal.aborted).toBe(false);
  gate.resolve(Array.from({ length: count }, () => 'kept'));
  const { data } = await partial as { data: { items: unknown[] } };
  expect(signal.aborted).toBe(false);
  expect(data.items[count - 2]).toBeNull();
  expect(data.items[count - 1]).toEqual({ batched: 'kept', child: { required: 1 } });
});

it('aborts a loader batch once every destination is nulled', async () => {
  const count = 40_000;
  const gate = deferredPromise<string[]>();
  let signal!: AbortSignal;
  const loader = createLoader({ batch: (_keys: readonly number[], _context: unknown, shared: AbortSignal) => {
    signal = shared;
    return gate.promise;
  } });
  const { data, errors } = await execute({
    schema, document: parse('{ items { loaded child { required } } }'),
    root: { items: items(count) },
    plainResolvers: {
      'Item.loaded': parent => loader.load((parent as Item).id),
      'Item.child': parent => parent,
      'Child.required': () => { throw new Error('nulled'); },
    },
  }) as { data: { items: unknown[] }; errors: object[] };
  expect(signal.aborted).toBe(true);
  expect(errors).toHaveLength(count);
  expect(data.items.every(item => item === null)).toBe(true);
});

it('closes exactly the stream sources beneath each nulled boundary', async () => {
  const count = 15_000;
  const closed = new Set<number>();
  const posts = (id: number): Iterable<number> => ({
    [Symbol.iterator]: () => ({
      next: () => ({ done: false, value: id }),
      return: () => {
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
  expect(closed.size).toBe(count);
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
  expect(initial.value).toMatchObject({ hasNext: true, data: { groups: { 99: { items: { 149: { open: [], failing: null } } } } } });
  expect('pending' in initial.value && initial.value.pending).toHaveLength(15_000);
  await result.return?.();
});
