import { deferredPromise } from '../../../../verification/helpers/deferred';
import { parse } from '@gqqql/query-parser';
import { expect, it, vi } from 'vitest';
import { buildTestSchema } from '../../../../verification/helpers/schema';
import { createLoader, execute, fieldFailure } from '../index';
import { operationDeadline } from '../deadline';

const schema = buildTestSchema(
  'type Query { left: Node right: Node } type Node { value: Int required: Int! child: Node }',
);

it.each([
  [false, false],
  [false, true],
  [true, false],
  [true, true],
])(
  'contains inspection errors during lazy abstract resolution (async batch: %s, async resolver: %s)',
  async (deferred, rejected) => {
    const schema = buildTestSchema(
      'type Query { item: Item sibling: Int } interface Item { id: Int } type Row implements Item { id: Int }',
    );
    const loader = createLoader({ batch: () => (deferred ? Promise.resolve([{}]) : [{}]) });
    const cause = Object.defineProperty(new Error('resolution failed'), 'extensions', {
      get() {
        throw new Error('extensions failed');
      },
    });
    expect(
      await execute({
        schema,
        document: parse('{ item { id } sibling }'),
        root: { item: loader.load(1), sibling: 2 },
        abstractResolvers: {
          Item: () => {
            if (rejected) return Promise.reject(cause);
            throw cause;
          },
        },
      }),
    ).toEqual({
      data: { item: null, sibling: 2 },
      errors: [
        { message: 'extensions failed', path: ['item'], extensions: { coordinate: 'Query.item' } },
      ],
    });
  },
);

it.each([false, true])(
  'keeps sibling data when a loader failure cannot be inspected (async batch: %s)',
  async deferred => {
    const cause = {
      get message(): never {
        throw new Error('message failed');
      },
    };
    const loader = createLoader({
      batch: () => {
        if (deferred) return Promise.reject(cause);
        throw cause;
      },
    });
    expect(
      await execute({
        schema,
        document: parse('{ left { value } right { value } }'),
        root: { left: loader.load(1), right: { value: 2 } },
      }),
    ).toEqual({
      data: { left: null, right: { value: 2 } },
      errors: [
        { message: 'message failed', path: ['left'], extensions: { coordinate: 'Query.left' } },
      ],
    });
  },
);

it.each([false, true])(
  'contains inspection errors in fieldFailure values (promised: %s)',
  async deferred => {
    const failure = fieldFailure({
      get message(): never {
        throw new Error('message failed');
      },
    });
    expect(
      await execute({
        schema,
        document: parse('{ left { value } right { value } }'),
        root: { left: deferred ? Promise.resolve(failure) : failure, right: { value: 2 } },
      }),
    ).toEqual({
      data: { left: null, right: { value: 2 } },
      errors: [
        { message: 'message failed', path: ['left'], extensions: { coordinate: 'Query.left' } },
      ],
    });
  },
);

it('keeps a deduplicated batch signal live until all destinations are dead', async () => {
  const fetch = deferredPromise<readonly number[]>();
  const failure = deferredPromise<number>();
  let signal!: AbortSignal;
  const batch = vi.fn((_keys: readonly string[], _ctx: unknown, shared: AbortSignal) => {
    signal = shared;
    return fetch.promise;
  });
  const loader = createLoader({ batch });
  const result = execute({
    schema,
    document: parse('{ left { value required } right { value required } }'),
    root: { left: { fail: true }, right: {} },
    plainResolvers: {
      'Node.value': () => loader.load('same'),
      'Node.required': parent => ((parent as { fail?: boolean }).fail ? failure.promise : 1),
    },
  });
  failure.reject(new Error('left failed'));
  await Promise.resolve();
  await Promise.resolve();
  expect(signal.aborted).toBe(false);
  fetch.resolve([5]);
  expect(await result).toMatchObject({
    data: { left: null, right: { value: 5, required: 1 } },
    errors: [{ path: ['left', 'required'] }],
  });
  expect(batch).toHaveBeenCalledTimes(1);
});

it('evicts abandoned pending keys instead of attaching a later live destination to an aborted batch', async () => {
  const first = deferredPromise<readonly number[]>();
  const failure = deferredPromise<number>();
  const right = deferredPromise<object>();
  const signals: AbortSignal[] = [];
  const batch = vi.fn((_keys: readonly string[], _ctx: unknown, signal: AbortSignal) => {
    signals.push(signal);
    return signals.length === 1 ? first.promise : [9];
  });
  const loader = createLoader({ batch });
  const result = execute({
    schema,
    document: parse('{ left { value required } right { value } }'),
    root: { left: {}, right: right.promise },
    plainResolvers: {
      'Node.value': () => loader.load('same'),
      'Node.required': () => failure.promise,
    },
  });
  failure.reject(new Error('left failed'));
  await Promise.resolve();
  await Promise.resolve();
  expect(signals[0].aborted).toBe(true);
  right.resolve({});
  expect(await result).toMatchObject({ data: { left: null, right: { value: 9 } } });
  expect(batch).toHaveBeenCalledTimes(2);
  first.resolve([1]);
});

it('publishes synchronous deduplicated failures in destination order rather than canonical key order', () => {
  const failureSchema = buildTestSchema('type Query { nodes: [Node] } type Node { a: Int b: Int }');
  const batch = vi.fn((keys: readonly string[]) => keys.map(key => fieldFailure(new Error(key))));
  const loader = createLoader({ batch });
  const result = execute({
    schema: failureSchema,
    document: parse('{ nodes { a b } }'),
    root: { nodes: [{ key: 'first' }, { key: 'second' }] },
    plainResolvers: {
      'Node.a': parent => loader.load((parent as { key: string }).key),
      'Node.b': () => loader.load('first'),
    },
  });
  expect(result).toMatchObject({
    errors: [
      { path: ['nodes', 0, 'a'] },
      { path: ['nodes', 1, 'a'] },
      { path: ['nodes', 0, 'b'] },
      { path: ['nodes', 1, 'b'] },
    ],
  });
});

it('keeps destination order when an asynchronous batch returns duplicate-key failures', async () => {
  const failureSchema = buildTestSchema('type Query { nodes: [Node] } type Node { a: Int b: Int }');
  const loader = createLoader({
    batch: async (keys: readonly string[]) => keys.map(key => fieldFailure(new Error(key))),
  });
  const result = await execute({
    schema: failureSchema,
    document: parse('{ nodes { a b } }'),
    root: { nodes: [{ key: 'first' }, { key: 'second' }] },
    plainResolvers: {
      'Node.a': parent => loader.load((parent as { key: string }).key),
      'Node.b': () => loader.load('first'),
    },
  });
  expect(result).toMatchObject({
    errors: [
      { path: ['nodes', 0, 'a'] },
      { path: ['nodes', 1, 'a'] },
      { path: ['nodes', 0, 'b'] },
      { path: ['nodes', 1, 'b'] },
    ],
  });
});

it('aborts a shared batch and suppresses its late result when the execution is cancelled', async () => {
  const fetch = deferredPromise<readonly number[]>();
  const controller = new AbortController();
  let signal!: AbortSignal;
  const loader = createLoader({
    batch: (_keys: readonly string[], _ctx: unknown, shared: AbortSignal) => {
      signal = shared;
      return fetch.promise;
    },
  });
  const result = execute({
    schema,
    document: parse('{ left { value } right { value } }'),
    root: { left: {}, right: {} },
    signal: controller.signal,
    plainResolvers: { 'Node.value': () => loader.load('same') },
  });
  controller.abort();
  expect(signal.aborted).toBe(true);
  const cancelled = await result;
  fetch.resolve([42]);
  await Promise.resolve();
  expect(cancelled).toMatchObject({ data: null });
});

it('does not cache rejected per-key promises for a later live wave', async () => {
  const right = deferredPromise<object>();
  let calls = 0;
  const loader = createLoader({
    batch: (keys: readonly string[]) =>
      keys.map(() => (++calls === 1 ? Promise.reject(new Error('row rejected')) : 7)),
  });
  const result = execute({
    schema,
    document: parse('{ left { value } right { value } }'),
    root: { left: {}, right: right.promise },
    plainResolvers: { 'Node.value': () => loader.load('same') },
  });
  await Promise.resolve();
  await Promise.resolve();
  right.resolve({});
  expect(await result).toMatchObject({
    data: { left: { value: null }, right: { value: 7 } },
    errors: [{ message: 'row rejected', path: ['left', 'value'] }],
  });
  expect(calls).toBe(2);
});

it('reattaches a live destination to an outstanding row while another key keeps its batch signal live', async () => {
  const rowA = deferredPromise<number>();
  const rowB = deferredPromise<number>();
  const leftFailure = deferredPromise<number>();
  const child = deferredPromise<object>();
  let calls = 0;
  const loader = createLoader({
    batch: (keys: readonly string[]) => {
      calls++;
      return keys.map(key => (calls === 1 ? (key === 'a' ? rowA.promise : rowB.promise) : 9));
    },
  });
  const result = execute({
    schema,
    document: parse('{ left { value required } right { value child { value } } }'),
    root: { left: { id: 'a' }, right: { id: 'b', child: child.promise } },
    plainResolvers: {
      'Node.value': parent => loader.load((parent as { id: string }).id),
      'Node.required': () => leftFailure.promise,
    },
  });
  leftFailure.reject(new Error('left failed'));
  await Promise.resolve();
  await Promise.resolve();
  child.resolve({ id: 'a' });
  await Promise.resolve();
  await Promise.resolve();
  rowB.resolve(8);
  rowA.resolve(1);
  expect(await result).toMatchObject({
    data: { left: null, right: { value: 8, child: { value: 1 } } },
  });
  expect(calls).toBe(1);
});

it('publishes ready failures across loader identities in global destination order', () => {
  const failureSchema = buildTestSchema(
    'type Query { node: Node } type Node { a: Int b: Int! c: Int! }',
  );
  const first = createLoader({
    batch: (keys: readonly string[]) => keys.map(key => fieldFailure(new Error(key))),
  });
  const second = createLoader({
    batch: (keys: readonly string[]) => keys.map(key => fieldFailure(new Error(key))),
  });
  const result = execute({
    schema: failureSchema,
    document: parse('{ node { a b c } }'),
    root: { node: {} },
    plainResolvers: {
      'Node.a': () => first.load('a'),
      'Node.b': () => second.load('b'),
      'Node.c': () => first.load('c'),
    },
  });
  expect(result).toMatchObject({
    data: { node: null },
    errors: [
      { message: 'a', path: ['node', 'a'] },
      { message: 'b', path: ['node', 'b'] },
    ],
  });
});

it.each([false, true])(
  'publishes undefined and duplicate results around a pending key (async batch=%s)',
  async asyncBatch => {
    const late = deferredPromise<number>();
    const values = [undefined, late.promise, 7];
    const loader = createLoader({
      batch: (_keys: readonly string[]) => (asyncBatch ? Promise.resolve(values) : values),
    });
    const left = {};
    const seen: unknown[] = [];
    const select = (value: unknown) => {
      seen.push(value);
      return value ?? 1;
    };
    const result = execute({
      schema,
      document: parse('{ left { value required } right { value required } }'),
      root: { left, right: {} },
      plainResolvers: {
        'Node.value': () => loader.load('missing', select),
        'Node.required': parent => loader.load(parent === left ? 'late' : 'ready', select),
      },
    });
    await Promise.resolve();
    expect(seen).toEqual([undefined, undefined, 7]);
    late.resolve(2);
    expect(await result).toEqual({
      data: { left: { value: 1, required: 2 }, right: { value: 1, required: 7 } },
    });
    expect(seen).toEqual([undefined, undefined, 7, 2]);
  },
);

it('removes completed destinations from the shared signal while other per-key rows remain pending', async () => {
  const rowA = deferredPromise<number>();
  const failure = deferredPromise<number>();
  let signal!: AbortSignal;
  const loader = createLoader({
    batch: (keys: readonly string[], _ctx: unknown, shared: AbortSignal) => {
      signal = shared;
      return keys.map(key => (key === 'a' ? rowA.promise : 7));
    },
  });
  const result = execute({
    schema,
    document: parse('{ left { value required } right { value } }'),
    root: { left: { id: 'a' }, right: { id: 'b' } },
    plainResolvers: {
      'Node.value': parent => loader.load((parent as { id: string }).id),
      'Node.required': () => failure.promise,
    },
  });
  failure.reject(new Error('left failed'));
  await Promise.resolve();
  await Promise.resolve();
  expect(signal.aborted).toBe(true);
  expect(await result).toMatchObject({ data: { left: null, right: { value: 7 } } });
  rowA.resolve(1);
});

it('aborts a batch when its last live row settles after another row became dead', async () => {
  const rowA = deferredPromise<number>();
  const rowB = deferredPromise<number>();
  const failure = deferredPromise<number>();
  const child = deferredPromise<object>();
  let signal!: AbortSignal;
  const loader = createLoader({
    batch: (keys: readonly string[], _ctx: unknown, shared: AbortSignal) => {
      signal = shared;
      return keys.map(key => (key === 'a' ? rowA.promise : rowB.promise));
    },
  });
  const result = execute({
    schema,
    document: parse('{ left { value required } right { value child { __typename } } }'),
    root: { left: { id: 'a' }, right: { id: 'b', child: child.promise } },
    plainResolvers: {
      'Node.value': parent => loader.load((parent as { id: string }).id),
      'Node.required': () => failure.promise,
    },
  });
  failure.reject(new Error('left failed'));
  await Promise.resolve();
  await Promise.resolve();
  expect(signal.aborted).toBe(false);
  rowB.resolve(7);
  await Promise.resolve();
  await Promise.resolve();
  expect(signal.aborted).toBe(true);
  child.resolve({});
  expect(await result).toMatchObject({
    data: { left: null, right: { value: 7, child: { __typename: 'Node' } } },
    errors: [{ path: ['left', 'required'] }],
  });
  rowA.reject(new Error('late abandoned row'));
});

it('observes abandoned rows without keeping their operation active', async () => {
  const outer = deferredPromise<readonly Promise<number>[]>();
  const row = deferredPromise<number>();
  const failure = deferredPromise<number>();
  const right = deferredPromise<object>();
  const loader = createLoader({ batch: (_keys: readonly string[]) => outer.promise });
  const result = execute({
    schema,
    document: parse('{ left { value required } right { __typename } }'),
    root: { left: {}, right: right.promise },
    plainResolvers: {
      'Node.value': () => loader.load('same'),
      'Node.required': () => failure.promise,
    },
  });
  failure.reject(new Error('left failed'));
  await Promise.resolve();
  await Promise.resolve();
  outer.resolve([row.promise]);
  await Promise.resolve();
  await Promise.resolve();
  right.resolve({});
  expect(await result).toMatchObject({ data: { left: null, right: { __typename: 'Node' } } });
  row.resolve(1);
});

it('observes per-key rejections returned by a late outer batch after execution finishes', async () => {
  const outer = deferredPromise<readonly Promise<number>[]>();
  const controller = new AbortController();
  const loader = createLoader({ batch: (_keys: readonly string[]) => outer.promise });
  const result = execute({
    schema,
    document: parse('{ left { value } }'),
    root: { left: {} },
    signal: controller.signal,
    plainResolvers: { 'Node.value': () => loader.load('same') },
  });
  controller.abort();
  const cancelled = await result;
  outer.resolve([Promise.reject(new Error('late discarded row'))]);
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(cancelled).toMatchObject({ data: null });
});

it('cuts off the next depth wave when a loader projection exhausts the deadline', () => {
  let now = 0;
  const clock = vi.spyOn(performance, 'now').mockImplementation(() => now);
  const loader = createLoader({
    batch: (keys: readonly string[]) => keys.map(() => ({ value: 1 })),
  });
  const value = vi.fn((parent: unknown) => (parent as { value: number }).value);
  try {
    const request = {
      schema,
      document: parse('{ left { child { value } } right { child { value } } }'),
      root: { left: {}, right: {} },
      [operationDeadline]: 100,
      plainResolvers: {
        'Node.child': (parent: unknown) =>
          loader.load('same', resolved => {
            if (parent === request.root.left) now = 101;
            return resolved;
          }),
        'Node.value': value,
      },
    };
    expect(execute(request)).toMatchObject({
      data: { left: { child: { value: null } }, right: { child: { value: null } } },
      errors: [
        { path: ['left', 'child', 'value'], extensions: { code: 'OPERATION_TIMEOUT' } },
        { path: ['right', 'child', 'value'], extensions: { code: 'OPERATION_TIMEOUT' } },
      ],
    });
    expect(value).not.toHaveBeenCalled();
  } finally {
    clock.mockRestore();
  }
});

it('stops reading synchronous rows when an async batch settles after the deadline', async () => {
  const clock = vi.spyOn(performance, 'now').mockReturnValue(0);
  const first = vi.fn(() => 1);
  const later = vi.fn(() => 2);
  const rows = [1, 2];
  Object.defineProperty(rows, 0, { get: first });
  Object.defineProperty(rows, 1, { get: later });
  const pendingBatch = deferredPromise<number[]>();
  const loader = createLoader({ batch: () => pendingBatch.promise });
  try {
    const execution = execute({
      schema,
      document: parse('{ left { value } right { value } }'),
      ...{ [operationDeadline]: 100 },
      root: { left: { value: loader.load('a') }, right: { value: loader.load('b') } },
    });
    clock.mockReturnValue(100);
    pendingBatch.resolve(rows);
    const result = await execution;
    expect(first).not.toHaveBeenCalled();
    expect(later).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      data: { left: { value: null }, right: { value: null } },
      errors: ['left', 'right'].map(key => ({
        path: [key, 'value'],
        extensions: { code: 'OPERATION_TIMEOUT' },
      })),
    });
  } finally {
    clock.mockRestore();
  }
});

it('removes synchronous batch positions in linear work', () => {
  const count = 1_000;
  const loadSchema = buildTestSchema('type Query { nodes: [Node] } type Node { value: Int }');
  const loader = createLoader({ batch: (keys: readonly number[]) => keys });
  let checks = 0;
  const original = Set.prototype.has;
  const has = vi.spyOn(Set.prototype, 'has').mockImplementation(function (
    this: Set<unknown>,
    value: unknown,
  ) {
    checks++;
    return original.call(this, value);
  });
  try {
    const result = execute({
      schema: loadSchema,
      document: parse('{ nodes { value } }'),
      root: { nodes: Array.from({ length: count }, (_, id) => ({ id })) },
      plainResolvers: { 'Node.value': parent => loader.load((parent as { id: number }).id) },
    });
    expect(result).toMatchObject({
      data: {
        nodes: [{ value: 0 }, ...Array.from({ length: count - 1 }, (_, id) => ({ value: id + 1 }))],
      },
    });
    expect(checks).toBeLessThan(count * 20);
  } finally {
    has.mockRestore();
  }
});

it('stops backend dispatch when cache key normalization exhausts the deadline', () => {
  let now = 0;
  const clock = vi.spyOn(performance, 'now').mockImplementation(() => now);
  const batch = vi.fn((keys: readonly string[]) => keys.map(() => 1));
  const normalize = vi.fn((key: string) => {
    if (key === 'burn') now = 101;
    return key;
  });
  const loader = createLoader({ batch, cacheKey: normalize });
  try {
    const target = buildTestSchema('type Query { nodes: [Node] } type Node { value: Int }');
    const result = execute({
      schema: target,
      document: parse('{ nodes { value } }'),
      root: { nodes: [{ id: 'early' }, { id: 'burn' }, { id: 'later' }] },
      ...{ [operationDeadline]: 100 },
      plainResolvers: { 'Node.value': parent => loader.load((parent as { id: string }).id) },
    });
    expect(normalize.mock.calls).toEqual([['early'], ['burn'], ['later']]);
    expect(batch).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      errors: [
        { path: ['nodes', 0, 'value'], extensions: { code: 'OPERATION_TIMEOUT' } },
        { path: ['nodes', 1, 'value'], extensions: { code: 'OPERATION_TIMEOUT' } },
        { path: ['nodes', 2, 'value'], extensions: { code: 'OPERATION_TIMEOUT' } },
      ],
    });
  } finally {
    clock.mockRestore();
  }
});

it('keeps queued timeouts in loader order before the wave detaches', () => {
  const clock = vi.spyOn(performance, 'now').mockReturnValue(0);
  const schema = buildTestSchema('type Query { a: Int b: Int c: Int d: Int }');
  const batch = vi.fn((keys: readonly string[]) => keys.map(() => 1));
  const first = createLoader({ batch });
  const second = createLoader({ batch });
  try {
    const result = execute({
      schema,
      document: parse('{ a b c d }'),
      ...{ [operationDeadline]: 10 },
      root: {
        a: first.load('a'),
        b: second.load('b'),
        c: first.load('c'),
      },
      batchResolvers: {
        'Query.d': () => {
          clock.mockReturnValue(10);
          return [1];
        },
      },
    });
    expect(result).toMatchObject({
      data: { a: null, b: null, c: null, d: null },
      errors: ['a', 'c', 'b', 'd'].map(key => ({
        path: [key],
        extensions: { code: 'OPERATION_TIMEOUT' },
      })),
    });
    expect(batch).not.toHaveBeenCalled();
  } finally {
    clock.mockRestore();
  }
});

it('orders detached flush timeouts by destination across interleaved loader sources', () => {
  let now = 0;
  const clock = vi.spyOn(performance, 'now').mockImplementation(() => now);
  const target = buildTestSchema('type Query { node: Node } type Node { a: Int b: Int! c: Int! }');
  const firstBatch = vi.fn((keys: readonly string[]) => keys.map(() => 1));
  const secondBatch = vi.fn((keys: readonly string[]) => keys.map(() => 2));
  const first = createLoader({
    batch: firstBatch,
    cacheKey: (key: string) => {
      now = 101;
      return key;
    },
  });
  const second = createLoader({ batch: secondBatch });
  try {
    const result = execute({
      schema: target,
      document: parse('{ node { a b c } }'),
      root: { node: {} },
      ...{ [operationDeadline]: 100 },
      plainResolvers: {
        'Node.a': () => first.load('a'),
        'Node.b': () => second.load('b'),
        'Node.c': () => first.load('c'),
      },
    });
    expect(firstBatch).not.toHaveBeenCalled();
    expect(secondBatch).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      data: { node: null },
      errors: [
        { path: ['node', 'a'], extensions: { code: 'OPERATION_TIMEOUT' } },
        { path: ['node', 'b'], extensions: { code: 'OPERATION_TIMEOUT' } },
        { path: ['node', 'c'], extensions: { code: 'OPERATION_TIMEOUT' } },
      ],
    });
  } finally {
    clock.mockRestore();
  }
});

it.each(['[Node]', '[Node!]', '[Node]!', '[Node!]!'])(
  'keeps list timeout ownership with unrelated object loaders for %s',
  listType => {
    const local = buildTestSchema(
      `type Query { nodes: ${listType} } type Node { value: Int } type User { id: ID }`,
    );
    let now = 0;
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => now);
    const batch = vi.fn((_keys: readonly unknown[]) => []);
    const loader = createLoader({ batch });
    const value = vi.fn((parent: unknown) => (parent as { value: number }).value);
    const run = (configured: boolean, explicit: boolean) => {
      now = 0;
      const nodes = [{ value: 1 }, { value: 2 }, { value: 3 }];
      Object.defineProperty(nodes, 1, {
        get: () => {
          now = 101;
          return { value: 2 };
        },
      });
      const request = {
        schema: local,
        document: parse('{ nodes { value } }'),
        root: { nodes },
        [operationDeadline]: 100,
        ...(explicit ? { plainResolvers: { 'Node.value': value } } : {}),
        ...(configured ? { objectLoaders: { User: { loader, isKey: () => false } } } : {}),
      };
      return execute(request);
    };
    try {
      for (const explicit of [false, true]) {
        const ordinary = run(false, explicit);
        expect(run(true, explicit)).toEqual(ordinary);
        expect(ordinary).toMatchObject(
          explicit
            ? {
                data: { nodes: [{ value: null }, { value: null }, { value: null }] },
                errors: [0, 1, 2].map(index => ({
                  path: ['nodes', index, 'value'],
                  extensions: { code: 'OPERATION_TIMEOUT' },
                })),
              }
            : {
                data: listType.endsWith('!') ? null : { nodes: null },
                errors: [{ path: ['nodes'], extensions: { code: 'OPERATION_TIMEOUT' } }],
              },
        );
      }
      expect(batch).not.toHaveBeenCalled();
      expect(value).not.toHaveBeenCalled();
    } finally {
      clock.mockRestore();
    }
  },
);
