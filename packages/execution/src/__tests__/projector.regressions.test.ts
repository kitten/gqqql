// @ref LLP 0009#discarded-resolver-values
import { parse } from '@gqqql/query-parser';
import { expect, it, vi } from 'vitest';
import { buildTestSchema } from '../../../../verification/helpers/schema';
import { execute } from '../index';
import { responseLimits } from '../internal';

async function macrotasks(): Promise<void> {
  for (let turn = 0; turn < 3; turn++) await new Promise(resolve => setTimeout(resolve, 0));
}

async function unhandledRejections(run: () => Promise<void>): Promise<unknown[]> {
  const causes: unknown[] = [];
  const record = (cause: unknown) => {
    causes.push(cause);
  };
  process.on('unhandledRejection', record);
  try {
    await run();
    await macrotasks();
  } finally {
    process.off('unhandledRejection', record);
  }
  return causes;
}

const reproSchema = buildTestSchema(`
  type Query { root: Parent }
  type Parent { a: A, fail: Int! }
  type A { b: Int, untouched: Int }
`);

it('quiets a projected scalar promise when a later non-null sibling invalidates the parent', async () => {
  const cases = [
    {
      selection: 'a { b }',
      reads: 2,
      data: { root: { a: { b: null } } },
      path: ['root', 'a', 'b'],
      message: 'rejected field',
    },
    {
      selection: 'fail a { b }',
      reads: 0,
      data: { root: null },
      path: ['root', 'fail'],
      message: 'Cannot return null for non-nullable field Parent.fail.',
    },
    {
      selection: 'a { b } fail',
      reads: 1,
      data: { root: null },
      path: ['root', 'fail'],
      message: 'Cannot return null for non-nullable field Parent.fail.',
    },
  ] as const;

  for (const probe of cases) {
    const reason = new Error('rejected field');
    let pending: Promise<number> | undefined;
    let reads = 0;
    const untouched = vi.fn(() => 1);
    const a = {
      get b() {
        reads++;
        return (pending ??= Promise.reject(reason));
      },
      get untouched() {
        return untouched();
      },
    };
    const document = parse(`{ root { ${probe.selection} } }`);
    const leaked = await unhandledRejections(async () => {
      const result = await execute({
        schema: reproSchema,
        document,
        root: { root: { a, fail: null } },
      });
      expect(result.data).toEqual(probe.data);
      expect(result.errors).toMatchObject([{ message: probe.message, path: probe.path }]);
    });
    expect(leaked).toEqual([]);
    expect(reads).toBe(probe.reads);
    expect(untouched).not.toHaveBeenCalled();
  }
});

it('quiets projected promises across all built-in scalar and enum kinds without calling untouched getters', async () => {
  const schema = buildTestSchema(`
    enum Status { OK }
    type Query { root: Parent }
    type Parent { leaf: Leaf, fail: Int! }
    type Leaf {
      s0: String
      s1: String
      s2: String
      s3: String
      s4: String
      s5: String
      s6: String
      s7: String
      s8: String
      i: Int
      f: Float
      b: Boolean
      id: ID
      e: Status
      untouched: String
    }
  `);

  for (const target of [
    's0',
    's1',
    's2',
    's3',
    's4',
    's5',
    's6',
    's7',
    's8',
    'i',
    'f',
    'b',
    'id',
    'e',
  ]) {
    const reason = new Error(`rejected-${target}`);
    let pending: Promise<unknown> | undefined;
    let reads = 0;
    const untouched = vi.fn(() => 'nope');
    const leaf: Record<string, unknown> = {
      s0: '0',
      s1: '1',
      s2: '2',
      s3: '3',
      s4: '4',
      s5: '5',
      s6: '6',
      s7: '7',
      s8: '8',
      i: 1,
      f: 1.5,
      b: true,
      id: 'id-1',
      e: 'OK',
    };
    Object.defineProperty(leaf, target, {
      enumerable: true,
      configurable: true,
      get() {
        reads++;
        return (pending ??= Promise.reject(reason));
      },
    });
    Object.defineProperty(leaf, 'untouched', {
      enumerable: true,
      configurable: true,
      get: untouched,
    });
    const prefix = target.startsWith('s')
      ? ['s0', 's1', 's2', 's3', 's4', 's5', 's6', 's7', 's8']
          .slice(0, Number(target.slice(1)) + 1)
          .join(' ')
      : target;
    const document = parse(`{ root { leaf { ${prefix} untouched } fail } }`);
    const leaked = await unhandledRejections(async () => {
      const result = await execute({
        schema,
        document,
        root: { root: { leaf, fail: null } },
      });
      expect(result.data).toEqual({ root: null });
      expect(result.errors).toMatchObject([{ path: ['root', 'fail'] }]);
    });
    expect(leaked).toEqual([]);
    expect(reads).toBe(1);
    expect(untouched).not.toHaveBeenCalled();
  }
});

it('quiets projected scalar promises inside lists of objects and deeply nested objects', async () => {
  const schema = buildTestSchema(`
    type Query { root: Root }
    type Root { items: [Item], a: A, fail: Int! }
    type Item { a: A, fail: Int! }
    type A { b: B, leaf: Int }
    type B { c: String }
  `);

  const listLeaked = await unhandledRejections(async () => {
    let pending: Promise<number> | undefined;
    let reads = 0;
    const item = {
      a: {
        get leaf() {
          reads++;
          return (pending ??= Promise.reject(new Error('list-item-leaf')));
        },
      },
      fail: null,
    };
    const result = await execute({
      schema,
      document: parse('{ root { items { a { leaf } fail } } }'),
      root: { root: { items: [item] } },
    });
    expect(result.data).toEqual({ root: { items: [null] } });
    expect(result.errors).toMatchObject([{ path: ['root', 'items', 0, 'fail'] }]);
    expect(reads).toBe(1);
  });
  expect(listLeaked).toEqual([]);

  const parentListLeaked = await unhandledRejections(async () => {
    let pending: Promise<number> | undefined;
    let reads = 0;
    const result = await execute({
      schema,
      document: parse('{ root { items { a { leaf } } fail } }'),
      root: {
        root: {
          items: [
            {
              a: {
                get leaf() {
                  reads++;
                  return (pending ??= Promise.reject(new Error('parent-list-leaf')));
                },
              },
            },
          ],
          fail: null,
        },
      },
    });
    expect(result.data).toEqual({ root: null });
    expect(result.errors).toMatchObject([{ path: ['root', 'fail'] }]);
    expect(reads).toBe(1);
  });
  expect(parentListLeaked).toEqual([]);

  const nestedLeaked = await unhandledRejections(async () => {
    let pending: Promise<string> | undefined;
    let reads = 0;
    const result = await execute({
      schema,
      document: parse('{ root { a { b { c } } fail } }'),
      root: {
        root: {
          a: {
            b: {
              get c() {
                reads++;
                return (pending ??= Promise.reject(new Error('deep-leaf')));
              },
            },
          },
          fail: null,
        },
      },
    });
    expect(result.data).toEqual({ root: null });
    expect(result.errors).toMatchObject([{ path: ['root', 'fail'] }]);
    expect(reads).toBe(1);
  });
  expect(nestedLeaked).toEqual([]);
});

it('quiets projected list promises and early-bail arrays without invoking untouched array getters', async () => {
  const schema = buildTestSchema(`
    type Query { root: Parent }
    type Parent { a: A, fail: Int! }
    type A { nums: [Int], strict: [Int!] }
  `);

  const resolvedArrayLeaked = await unhandledRejections(async () => {
    let pending: Promise<unknown[]> | undefined;
    let reads = 0;
    const result = await execute({
      schema,
      document: parse('{ root { a { nums } fail } }'),
      root: {
        root: {
          a: {
            get nums() {
              reads++;
              return (pending ??= Promise.resolve([Promise.reject(new Error('in-promise-list'))]));
            },
          },
          fail: null,
        },
      },
    });
    expect(result.data).toEqual({ root: null });
    expect(result.errors).toMatchObject([{ path: ['root', 'fail'] }]);
    expect(reads).toBe(1);
  });
  expect(resolvedArrayLeaked).toEqual([]);

  const untouchedEntry = vi.fn(() => 99);
  const customThen = vi.fn();
  const bailArrayLeaked = await unhandledRejections(async () => {
    let stored: unknown[] | undefined;
    let reads = 0;
    const result = await execute({
      schema,
      document: parse('{ root { a { strict } fail } }'),
      root: {
        root: {
          a: {
            get strict() {
              reads++;
              return (stored ??= Object.defineProperty(
                [null, 0, { then: customThen }, Promise.reject(new Error('tail-entry'))],
                1,
                { get: untouchedEntry },
              ));
            },
          },
          fail: null,
        },
      },
    });
    expect(result.data).toEqual({ root: null });
    expect(result.errors).toMatchObject([{ path: ['root', 'fail'] }]);
    expect(reads).toBe(1);
  });
  expect(bailArrayLeaked).toEqual([]);
  expect(untouchedEntry).not.toHaveBeenCalled();
  expect(customThen).not.toHaveBeenCalled();

  const coerceBailLeaked = await unhandledRejections(async () => {
    let stored: unknown[] | undefined;
    let reads = 0;
    const result = await execute({
      schema,
      document: parse('{ root { a { nums } fail } }'),
      root: {
        root: {
          a: {
            get nums() {
              reads++;
              return (stored ??= [1.5, Promise.reject(new Error('after-invalid-item'))]);
            },
          },
          fail: null,
        },
      },
    });
    expect(result.data).toEqual({ root: null });
    expect(result.errors).toMatchObject([{ path: ['root', 'fail'] }]);
    expect(reads).toBe(1);
  });
  expect(coerceBailLeaked).toEqual([]);
});

it('does not subscribe custom non-native thenables during projection bailout', async () => {
  const schema = buildTestSchema(`
    enum Status { OK }
    type Query { root: Parent }
    type Parent { a: A, fail: Int! }
    type A { i: Int, s: String, e: Status, obj: B, list: [Int] }
    type B { x: Int }
  `);

  for (const selection of ['i', 's', 'e', 'obj { x }', 'list']) {
    const fieldName = selection.split(' ')[0];
    const then = vi.fn();
    let reads = 0;
    const a = {
      get [fieldName]() {
        reads++;
        return { then };
      },
    };
    const result = await execute({
      schema,
      document: parse(`{ root { a { ${selection} } fail } }`),
      root: { root: { a, fail: null } },
    });
    expect(result.data).toEqual({ root: null });
    expect(result.errors).toMatchObject([{ path: ['root', 'fail'] }]);
    expect(reads).toBe(1);
    expect(then).not.toHaveBeenCalled();
  }

  const liveThen = vi.fn((resolve: (value: number) => void) => {
    resolve(42);
  });
  let liveReads = 0;
  const liveResult = await execute({
    schema,
    document: parse('{ root { a { i } } }'),
    root: {
      root: {
        a: {
          get i() {
            liveReads++;
            return { then: liveThen };
          },
        },
      },
    },
  });
  expect(liveResult).toEqual({ data: { root: { a: { i: 42 } } } });
  expect(liveReads).toBe(2);
  expect(liveThen).toHaveBeenCalledTimes(1);
});

it('quiets rejected promises in arrays that bail on custom iterators or budget exits including nested lists', async () => {
  const schema = buildTestSchema(`
    type Query { root: Parent }
    type Parent { a: A, fail: Int! }
    type A { nums: [Int], matrix: [[Int]] }
  `);

  const customFlatLeaked = await unhandledRejections(async () => {
    const arr: unknown[] = [Promise.reject(new Error('custom-iter-flat'))];
    Object.defineProperty(arr, Symbol.iterator, {
      value() {
        return Array.prototype[Symbol.iterator].call(this);
      },
    });
    const result = await execute({
      schema,
      document: parse('{ root { a { nums } fail } }'),
      root: { root: { a: { nums: arr }, fail: null } },
    });
    expect(result.data).toEqual({ root: null });
    expect(result.errors).toMatchObject([{ path: ['root', 'fail'] }]);
  });
  expect(customFlatLeaked).toEqual([]);

  const customNestedLeaked = await unhandledRejections(async () => {
    const inner: unknown[] = [Promise.reject(new Error('custom-iter-nested'))];
    const outer: unknown[] = [inner];
    Object.defineProperty(outer, Symbol.iterator, {
      value() {
        return Array.prototype[Symbol.iterator].call(this);
      },
    });
    const result = await execute({
      schema,
      document: parse('{ root { a { matrix } fail } }'),
      root: { root: { a: { matrix: outer }, fail: null } },
    });
    expect(result.data).toEqual({ root: null });
    expect(result.errors).toMatchObject([{ path: ['root', 'fail'] }]);
  });
  expect(customNestedLeaked).toEqual([]);

  const budgetNestedLeaked = await unhandledRejections(async () => {
    const outer: unknown[] = [[1, 2, 3, 4], [Promise.reject(new Error('budget-nested'))]];
    const result = await execute({
      schema,
      document: parse('{ root { a { matrix } fail } }'),
      root: { root: { a: { matrix: outer }, fail: null } },
      ...{ [responseLimits]: { total: 4, ordinary: 4, introspection: Infinity } },
    });
    expect(result.data).toBeNull();
    expect(result.errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          extensions: expect.objectContaining({ code: 'OPERATION_LIMIT_EXCEEDED' }),
        }),
      ]),
    );
  });
  expect(budgetNestedLeaked).toEqual([]);

  const throwingIteratorLeaked = await unhandledRejections(async () => {
    const arr: unknown[] = [Promise.reject(new Error('throw-iter'))];
    Object.defineProperty(arr, Symbol.iterator, {
      get() {
        throw new Error('iter-getter-boom');
      },
    });
    const result = await execute({
      schema,
      document: parse('{ root { a { nums } fail } }'),
      root: { root: { a: { nums: arr }, fail: null } },
    });
    expect(result.data).toEqual({ root: null });
    expect(result.errors).toMatchObject([{ path: ['root', 'fail'] }]);
  });
  expect(throwingIteratorLeaked).toEqual([]);

  const throwingLengthLeaked = await unhandledRejections(async () => {
    const backing: unknown[] = [Promise.reject(new Error('throw-length'))];
    const proxy = new Proxy(backing, {
      get(target, prop, receiver) {
        if (prop === 'length') throw new Error('length-getter-boom');
        return Reflect.get(target, prop, receiver);
      },
    });
    const result = await execute({
      schema,
      document: parse('{ root { a { nums } fail } }'),
      root: { root: { a: { nums: proxy }, fail: null } },
    });
    expect(result.data).toEqual({ root: null });
    expect(result.errors).toMatchObject([{ path: ['root', 'fail'] }]);
  });
  expect(throwingLengthLeaked).toEqual([]);

  const invalidLengthLeaked = await unhandledRejections(async () => {
    const backing: unknown[] = [Promise.reject(new Error('invalid-length'))];
    const proxy = new Proxy(backing, {
      get(target, prop, receiver) {
        if (prop === 'length') return -1;
        return Reflect.get(target, prop, receiver);
      },
    });
    const result = await execute({
      schema,
      document: parse('{ root { a { nums } fail } }'),
      root: { root: { a: { nums: proxy }, fail: null } },
    });
    expect(result.data).toEqual({ root: null });
    expect(result.errors).toMatchObject([{ path: ['root', 'fail'] }]);
  });
  expect(invalidLengthLeaked).toEqual([]);

  let throwingThenProbes = 0;
  const throwingThenNestedLeaked = await unhandledRejections(async () => {
    const innerData: unknown[] = [Promise.reject(new Error('throw-then-nested'))];
    const inner = new Proxy(innerData, {
      getOwnPropertyDescriptor(target, prop) {
        if (prop !== 'length') throwingThenProbes++;
        return Reflect.getOwnPropertyDescriptor(target, prop);
      },
    });
    const outer: unknown[] = [inner];
    Object.defineProperty(outer, 'then', {
      get() {
        throw new Error('then-getter-boom');
      },
    });
    const result = await execute({
      schema,
      document: parse('{ root { a { matrix } fail } }'),
      root: { root: { a: { matrix: outer }, fail: null } },
    });
    expect(result.data).toEqual({ root: null });
    expect(result.errors).toMatchObject([{ path: ['root', 'fail'] }]);
  });
  expect(throwingThenNestedLeaked).toEqual([]);
  expect(throwingThenProbes).toBe(1);

  let probes = 0;
  const sharedBudgetLeaked = await unhandledRejections(async () => {
    const rowData: unknown[] = Array.from({ length: 1024 }, (_, idx) =>
      idx === 1023 ? Promise.reject(new Error('shared-row-reject')) : idx,
    );
    const sharedRow = new Proxy(rowData, {
      getOwnPropertyDescriptor(target, prop) {
        probes++;
        return Reflect.getOwnPropertyDescriptor(target, prop);
      },
    });
    const outer = Array.from({ length: 1024 }, () => sharedRow);
    const result = await execute({
      schema,
      document: parse('{ root { a { matrix } fail } }'),
      root: { root: { a: { matrix: outer }, fail: null } },
      ...{ [responseLimits]: { total: 4, ordinary: 4, introspection: Infinity } },
    });
    expect(result.data).toBeNull();
    expect(result.errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          extensions: expect.objectContaining({ code: 'OPERATION_LIMIT_EXCEEDED' }),
        }),
      ]),
    );
  });
  expect(sharedBudgetLeaked).toEqual([]);
  expect(probes).toBeLessThanOrEqual(4096);

  let sparseIndexProbes = 0;
  const sparseLeaked = await unhandledRejections(async () => {
    const sparse = new Proxy(new Array<unknown>(4096), {
      getOwnPropertyDescriptor(target, prop) {
        if (prop !== 'length') sparseIndexProbes++;
        return Reflect.getOwnPropertyDescriptor(target, prop);
      },
    });
    const result = await execute({
      schema,
      document: parse('{ root { a { nums } fail } }'),
      root: { root: { a: { nums: sparse }, fail: null } },
      ...{ [responseLimits]: { total: 4, ordinary: 4, introspection: Infinity } },
    });
    expect(result.data).toBeNull();
    expect(result.errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          extensions: expect.objectContaining({ code: 'OPERATION_LIMIT_EXCEEDED' }),
        }),
      ]),
    );
  });
  expect(sparseLeaked).toEqual([]);
  expect(sparseIndexProbes).toBe(0);

  let fulfilledProbes = 0;
  const sharedPromiseLeaked = await unhandledRejections(async () => {
    const rowData: unknown[] = Array.from({ length: 8 }, (_, idx) =>
      idx === 7 ? Promise.reject(new Error('shared-fulfilled-row-reject')) : idx,
    );
    const sharedRow = new Proxy(rowData, {
      getOwnPropertyDescriptor(target, prop) {
        fulfilledProbes++;
        return Reflect.getOwnPropertyDescriptor(target, prop);
      },
    });
    const outer = Array.from({ length: 32 }, () => Promise.resolve(sharedRow));
    const result = await execute({
      schema,
      document: parse('{ root { a { matrix } fail } }'),
      root: { root: { a: { matrix: outer }, fail: null } },
      ...{ [responseLimits]: { total: 4, ordinary: 4, introspection: Infinity } },
    });
    expect(result.data).toBeNull();
    expect(result.errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          extensions: expect.objectContaining({ code: 'OPERATION_LIMIT_EXCEEDED' }),
        }),
      ]),
    );
  });
  expect(sharedPromiseLeaked).toEqual([]);
  expect(fulfilledProbes).toBeLessThanOrEqual(16);

  const hiddenOwnKeyLeaked = await unhandledRejections(async () => {
    const backing: unknown[] = [Promise.reject(new Error('hidden-own-key')), 2];
    const proxy = new Proxy(backing, {
      ownKeys() {
        return ['1', 'length'];
      },
    });
    const result = await execute({
      schema,
      document: parse('{ root { a { nums } fail } }'),
      root: { root: { a: { nums: proxy }, fail: null } },
      ...{ [responseLimits]: { total: 4, ordinary: 4, introspection: Infinity } },
    });
    expect(result.data).toBeNull();
    expect(result.errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          extensions: expect.objectContaining({ code: 'OPERATION_LIMIT_EXCEEDED' }),
        }),
      ]),
    );
  });
  expect(hiddenOwnKeyLeaked).toEqual([]);

  const throwingLengthAndOwnKeysLeaked = await unhandledRejections(async () => {
    const backing: unknown[] = [Promise.reject(new Error('throw-len-and-ownkeys'))];
    const proxy = new Proxy(backing, {
      get(target, prop, receiver) {
        if (prop === 'length') throw new Error('length-boom');
        return Reflect.get(target, prop, receiver);
      },
      ownKeys() {
        throw new Error('ownKeys-boom');
      },
    });
    const result = await execute({
      schema,
      document: parse('{ root { a { nums } fail } }'),
      root: { root: { a: { nums: proxy }, fail: null } },
    });
    expect(result.data).toEqual({ root: null });
    expect(result.errors).toMatchObject([{ path: ['root', 'fail'] }]);
  });
  expect(throwingLengthAndOwnKeysLeaked).toEqual([]);

  const throwingProtoProxyLeaked = await unhandledRejections(async () => {
    const backing: unknown[] = [Promise.reject(new Error('throw-proto-proxy'))];
    const proxy = new Proxy(backing, {
      getPrototypeOf() {
        throw new Error('proto-boom');
      },
    });
    const result = await execute({
      schema,
      document: parse('{ root { a { nums } fail } }'),
      root: { root: { a: { nums: proxy }, fail: null } },
    });
    expect(result.data).toEqual({ root: null });
    expect(result.errors).toMatchObject([{ path: ['root', 'fail'] }]);
  });
  expect(throwingProtoProxyLeaked).toEqual([]);

  const spoofedZeroLengthLeaked = await unhandledRejections(async () => {
    const backingFlat: unknown[] = [Promise.reject(new Error('spoofed-zero-length-flat'))];
    const proxyFlat = new Proxy(backingFlat, {
      get(target, prop, receiver) {
        if (prop === 'length') return 0;
        if (prop === Symbol.iterator) return () => Array.prototype[Symbol.iterator].call(target);
        return Reflect.get(target, prop, receiver);
      },
    });
    const res1 = await execute({
      schema,
      document: parse('{ root { a { nums } fail } }'),
      root: { root: { a: { nums: proxyFlat }, fail: null } },
    });
    expect(res1.data).toEqual({ root: null });
    expect(res1.errors).toMatchObject([{ path: ['root', 'fail'] }]);

    const backingNested: unknown[] = [Promise.reject(new Error('spoofed-zero-length-nested'))];
    const proxyNested = new Proxy(backingNested, {
      get(target, prop, receiver) {
        if (prop === 'length') return 0;
        return Reflect.get(target, prop, receiver);
      },
    });
    const res2 = await execute({
      schema,
      document: parse('{ root { a { matrix } fail } }'),
      root: { root: { a: { matrix: [proxyNested, [1, 2, 3, 4]] }, fail: null } },
      ...{ [responseLimits]: { total: 4, ordinary: 4, introspection: Infinity } },
    });
    expect(res2.data).toBeNull();
  });
  expect(spoofedZeroLengthLeaked).toEqual([]);

  const zeroDescriptorLengthLeaked = await unhandledRejections(async () => {
    const target: unknown[] = [];
    Object.defineProperty(target, '0', {
      value: Promise.reject(new Error('zero-desc-len-reject')),
      configurable: true,
      enumerable: true,
      writable: true,
    });
    const proxy = new Proxy(target, {
      get(obj, prop, receiver) {
        if (prop === 'length') return 1;
        return Reflect.get(obj, prop, receiver);
      },
      getOwnPropertyDescriptor(obj, prop) {
        if (prop === 'length') {
          return { value: 0, writable: true, enumerable: false, configurable: false };
        }
        return Reflect.getOwnPropertyDescriptor(obj, prop);
      },
      ownKeys() {
        return ['0', 'length'];
      },
    });
    const result = await execute({
      schema,
      document: parse('{ root { a { nums } fail } }'),
      root: { root: { a: { nums: proxy }, fail: null } },
      ...{ [responseLimits]: { total: 4, ordinary: 4, introspection: Infinity } },
    });
    expect(result.data).toBeNull();
  });
  expect(zeroDescriptorLengthLeaked).toEqual([]);

  let deepProbes = 0;
  const depth = 64;
  const deepType = '['.repeat(depth) + 'Int' + ']'.repeat(depth);
  const deepSchema = buildTestSchema(
    `type Query { root: Holder } type Holder { deep: ${deepType} }`,
  );
  const deepLeaked = await unhandledRejections(async () => {
    let current: unknown = Promise.reject(new Error('deep-chain-reject'));
    for (let level = 0; level < depth; level++) {
      const inner = [current];
      current = new Proxy(inner, {
        getOwnPropertyDescriptor(obj, prop) {
          if (prop !== 'length') deepProbes++;
          return Reflect.getOwnPropertyDescriptor(obj, prop);
        },
      });
    }
    const result = await execute({
      schema: deepSchema,
      document: parse('{ root { deep } }'),
      root: { root: { deep: current } },
      ...{ [responseLimits]: { total: depth, ordinary: depth, introspection: Infinity } },
    });
    expect(result.data).toBeNull();
  });
  expect(deepLeaked).toEqual([]);
  expect(deepProbes).toBeGreaterThan(0);
  expect(deepProbes).toBeLessThanOrEqual(depth * 2);
});

it('quiets rejected promises past index 255 in discarded proxy arrays whose ownKeys trap throws', async () => {
  const schema = buildTestSchema('type Query { items: [Int] }');
  const controller = new AbortController();
  const leaked = await unhandledRejections(async () => {
    const backing = new Array<unknown>(257).fill(0);
    backing[256] = Promise.reject(new Error('index-256-reject'));
    const proxy = new Proxy(backing, {
      ownKeys() {
        throw new Error('ownKeys-blocked');
      },
    });
    const result = await execute({
      schema,
      document: parse('{ items }'),
      signal: controller.signal,
      resolvers: {
        'Query.items': () => {
          controller.abort('stop');
          return proxy;
        },
      },
    });
    expect(result).toEqual({ data: null, errors: [{ message: 'Execution was aborted.' }] });
  });
  expect(leaked).toEqual([]);

  let sparseProbes = 0;
  const sparseSchema = buildTestSchema('type Query { root: Holder } type Holder { nums: [Int] }');
  const sparseTarget = new Array<unknown>(100_000);
  const sparseProxy = new Proxy(sparseTarget, {
    ownKeys() {
      throw new Error('ownKeys-blocked');
    },
    getOwnPropertyDescriptor(obj, prop) {
      sparseProbes++;
      return Reflect.getOwnPropertyDescriptor(obj, prop);
    },
  });
  const sparseResult = await execute({
    schema: sparseSchema,
    document: parse('{ root { nums } }'),
    root: { root: { nums: sparseProxy } },
    ...{ [responseLimits]: { total: 4, ordinary: 4, introspection: Infinity } },
  });
  expect(sparseResult.data).toBeNull();
  expect(sparseProbes).toBeLessThanOrEqual(1030);

  let endpointSparseProbes = 0;
  const endpointSparse = new Array<unknown>(65_536);
  endpointSparse[0] = 1;
  endpointSparse[32_768] = 2;
  endpointSparse[65_535] = 3;
  const endpointProxy = new Proxy(endpointSparse, {
    getOwnPropertyDescriptor(obj, prop) {
      if (prop !== 'length') endpointSparseProbes++;
      return Reflect.getOwnPropertyDescriptor(obj, prop);
    },
  });
  const endpointResult = await execute({
    schema: sparseSchema,
    document: parse('{ root { nums } }'),
    root: { root: { nums: endpointProxy } },
    ...{ [responseLimits]: { total: 4, ordinary: 4, introspection: Infinity } },
  });
  expect(endpointResult.data).toBeNull();
  expect(endpointSparseProbes).toBeLessThanOrEqual(10);
});
