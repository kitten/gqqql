import { Kind } from '@gqqql/ast';
import { parse } from '@gqqql/query-parser';
import { withIncrementalDirectives } from '@gqqql/schema/internal';
import { expect, it, vi } from 'vitest';
import { buildTestSchema } from '../../../../verification/helpers/schema';
import {
  createLoader,
  execute,
  executeIncrementally,
  fieldFailure,
  lazy,
  subscribe,
  type ExecutionRequest,
} from '../index';

const schema = buildTestSchema(`
  scalar Amount
  type Query { node: Node, nodes: [Node], alias: Node }
  type Mutation { first: Node, second: Node }
  type Subscription { node: Node }
  type Node { id: ID!, value: Int, other: Int, name: String, child: Node, amount(factor: Amount!): Amount }
`);
type Node = { id: string; child?: Node };
const node = { id: 'same', child: { id: 'same' } };
const valueDocument = parse('{ node { value child { value } } }');
const id = (parent: unknown) => (parent as Node).id;

it('deduplicates a synchronous wave across aliases and parents, then reuses raw results across waves', () => {
  const batch = vi.fn((keys: readonly string[]) => keys.map(() => ({ value: 7, name: 'seven' })));
  const loader = createLoader({ batch });
  const request = {
    schema,
    document: parse('{ nodes { a:value b:other name child { value name } } }'),
    root: { nodes: [node, node] },
    plainResolvers: {
      'Node.value': (parent: unknown) => loader.load(id(parent), row => row.value),
      'Node.other': (parent: unknown) => lazy(loader, id(parent), row => row.value + 1),
      'Node.name': (parent: unknown) => loader.load(id(parent), row => row.name),
    },
  };
  const result = execute(request);
  expect(result).not.toHaveProperty('then');
  expect(result).toEqual({
    data: {
      nodes: Array.from({ length: 2 }, () => ({
        a: 7,
        b: 8,
        name: 'seven',
        child: { value: 7, name: 'seven' },
      })),
    },
  });
  expect(batch).toHaveBeenCalledExactlyOnceWith(['same'], undefined, expect.any(AbortSignal));
  execute(request);
  expect(batch).toHaveBeenCalledTimes(2);
});

it('deduplicates each wave even when persistent caching is disabled or a legacy function is used', () => {
  for (const mode of ['disabled', 'legacy'] as const) {
    const batch = vi.fn((keys: readonly string[]) => keys.map(() => 4));
    const source = mode === 'disabled' ? createLoader({ batch, cache: false }) : batch;
    const result = execute({
      schema,
      document: parse('{ nodes { value child { value } } }'),
      root: { nodes: [node, node] },
      plainResolvers: { 'Node.value': parent => lazy(source, id(parent)) },
    });
    expect(result).not.toHaveProperty('then');
    expect(batch.mock.calls.map(([keys]) => keys)).toEqual([['same'], ['same']]);
  }
});

it('keeps raw key identity separate from compound canonical identity and projection', () => {
  const batch = vi.fn((keys: readonly { id: string }[]) =>
    keys.map(key => ({ id: key.id, value: 9 })),
  );
  const loader = createLoader({ batch, cacheKey: key => key.id });
  const result = execute({
    schema,
    document: valueDocument,
    root: { node },
    plainResolvers: { 'Node.value': parent => loader.load({ id: id(parent) }, row => row.value) },
  });
  expect(result).toEqual({ data: { node: { value: 9, child: { value: 9 } } } });
  expect(batch).toHaveBeenCalledTimes(1);
  expect(batch.mock.calls[0][0]).toEqual([{ id: 'same' }]);
});

it('runs projection per live destination and retains successful raw values after a projection throws', () => {
  const batch = vi.fn((keys: readonly string[]) => keys.map(() => ({ value: 6 })));
  const loader = createLoader({ batch });
  const project = vi.fn(() => {
    throw new Error('projection failed');
  });
  const result = execute({
    schema,
    document: parse('{ node { other value child { value } } }'),
    root: { node },
    plainResolvers: {
      'Node.other': parent => loader.load(id(parent), project),
      'Node.value': parent => loader.load(id(parent), value => value.value),
    },
  });
  expect(result).toMatchObject({
    data: { node: { other: null, value: 6, child: { value: 6 } } },
    errors: [{ message: 'projection failed', path: ['node', 'other'] }],
  });
  expect(batch).toHaveBeenCalledTimes(1);
  expect(project).toHaveBeenCalledTimes(1);
});

it.each(['per-key', 'throw', 'shape'] as const)('does not cache %s failures across waves', mode => {
  let calls = 0;
  const loader = createLoader({
    batch: (keys: readonly string[]) => {
      if (++calls === 1) {
        if (mode === 'throw') throw new Error('batch failed');
        if (mode === 'shape') return [];
        return keys.map(() => fieldFailure(new Error('key failed')));
      }
      return keys.map(() => 5);
    },
  });
  const result = execute({
    schema,
    document: valueDocument,
    root: { node },
    plainResolvers: { 'Node.value': parent => loader.load(id(parent)) },
  });
  expect(result).toMatchObject({
    data: { node: { value: null, child: { value: 5 } } },
    errors: [{ path: ['node', 'value'] }],
  });
  expect(calls).toBe(2);
});

it('fails only a destination whose key normalization throws', () => {
  const batch = vi.fn((keys: readonly string[]) => keys.map(() => 3));
  const loader = createLoader({
    batch,
    cacheKey: key => {
      if (key === 'bad') throw new Error('bad key');
      return key;
    },
  });
  const result = execute({
    schema,
    document: parse('{ nodes { value } }'),
    root: { nodes: [{ id: 'bad' }, { id: 'ok' }] },
    plainResolvers: { 'Node.value': parent => loader.load(id(parent)) },
  });
  expect(result).toMatchObject({
    data: { nodes: [{ value: null }, { value: 3 }] },
    errors: [{ message: 'bad key', path: ['nodes', 0, 'value'] }],
  });
  expect(batch.mock.calls[0][0]).toEqual(['ok']);
});

it('caches null and undefined raw results without confusing them with absent entries', () => {
  for (const missing of [null, undefined]) {
    const batch = vi.fn((keys: readonly string[]) => keys.map(() => missing));
    const loader = createLoader({ batch });
    const result = execute({
      schema,
      document: valueDocument,
      root: { node },
      plainResolvers: { 'Node.value': parent => loader.load(id(parent)) },
    });
    expect(result).toEqual({ data: { node: { value: null, child: { value: null } } } });
    expect(batch).toHaveBeenCalledTimes(1);
  }
});

it('settles per-key promises before projection and shares pending results across deeper work', async () => {
  let finish!: (value: { value: number }) => void;
  const promise = new Promise<{ value: number }>(resolve => {
    finish = resolve;
  });
  const batch = vi.fn((keys: readonly string[]) => keys.map(() => promise));
  const loader = createLoader({ batch });
  const result = execute({
    schema,
    document: valueDocument,
    root: { node },
    plainResolvers: { 'Node.value': parent => loader.load(id(parent), row => row.value) },
  });
  finish({ value: 11 });
  expect(await result).toEqual({ data: { node: { value: 11, child: { value: 11 } } } });
  expect(batch).toHaveBeenCalledTimes(1);
});

it('keeps fresh aliases separate from settled hits and earlier pending keys in the same wave', async () => {
  const batch = vi.fn((keys: readonly string[]) =>
    keys.map(key => (key === 'pending' ? Promise.resolve(1) : key === 'cached' ? 2 : 3)),
  );
  const loader = createLoader({ batch });
  const result = await execute({
    schema,
    root: { node },
    document: parse(
      '{ node { pending: value cached: value child { fresh: value pending: value cached: value again: value } } }',
    ),
    resolvers: {
      'Node.value': (_, __, ___, { responseKey }) =>
        loader.load(responseKey === 'again' ? 'fresh' : responseKey),
    },
  });
  expect(batch.mock.calls.map(([keys]) => keys)).toEqual([['pending', 'cached'], ['fresh']]);
  expect(result).toEqual({
    data: {
      node: {
        pending: 1,
        cached: 2,
        child: { fresh: 3, pending: 1, cached: 2, again: 3 },
      },
    },
  });
});

it('coerces batch arguments once and applies scalar result hooks after each lazy projection/cache hit', () => {
  const batch = vi.fn((keys: readonly string[]) => keys.map(() => ({ value: 3 })));
  const loader = createLoader({ batch });
  const resultHook = vi.fn((value: unknown) => (value as { value: number }).value);
  const literalHook = vi.fn((value: import('@gqqql/ast').Value) => {
    if (value.kind !== Kind.Int) throw new Error('Expected native integer literal');
    return { value: Number(value.value) };
  });
  const result = execute({
    schema,
    document: parse('{ nodes { amount(factor: 2) child { amount(factor: 3) } } }'),
    root: { nodes: [node, node] },
    scalars: new Map([['Amount', { coerceLiteral: literalHook, coerceResult: resultHook }]]),
    batchResolvers: {
      'Node.amount': (field, parents) =>
        parents.map(parent =>
          loader.load(id(parent), row => ({
            value: row.value * (field.args.factor as { value: number }).value,
          })),
        ),
    },
  });
  expect(result).toEqual({
    data: {
      nodes: [
        { amount: 6, child: { amount: 9 } },
        { amount: 6, child: { amount: 9 } },
      ],
    },
  });
  expect(batch).toHaveBeenCalledTimes(1);
  expect(literalHook).toHaveBeenCalledTimes(2);
  expect(resultHook).toHaveBeenCalledTimes(4);
});

it('resets the memo epoch before each serial root after all preceding descendants settle', () => {
  let value = 1;
  const calls: string[] = [];
  const loader = createLoader({
    batch: (keys: readonly string[]) => {
      calls.push('load:' + value);
      return keys.map(() => value);
    },
  });
  const result = execute({
    schema,
    document: parse(
      'mutation { first { value child { value } } second { value child { value } } }',
    ),
    plainResolvers: {
      'Mutation.first': () => {
        calls.push('first');
        return node;
      },
      'Mutation.second': () => {
        calls.push('second');
        value = 2;
        return node;
      },
      'Node.value': parent => loader.load(id(parent)),
    },
  });
  expect(result).not.toHaveProperty('then');
  expect(result).toEqual({
    data: {
      first: { value: 1, child: { value: 1 } },
      second: { value: 2, child: { value: 2 } },
    },
  });
  expect(calls).toEqual(['first', 'load:1', 'second', 'load:2']);
});

it('isolates subscription event caches even when every event reuses context and keys', async () => {
  let value = 1;
  const batch = vi.fn((keys: readonly string[]) => keys.map(() => value));
  const loader = createLoader({ batch });
  const context = {};
  async function* events() {
    yield { node };
    value = 2;
    yield { node };
  }
  const source = await subscribe({
    schema,
    document: parse('subscription { node { value child { value } } }'),
    context,
    subscribeResolvers: { 'Subscription.node': () => events() },
    plainResolvers: { 'Node.value': parent => loader.load(id(parent)) },
  });
  if (!('next' in source)) throw new Error('Expected a subscription source');
  const results = [];
  for await (const result of source) results.push(result);
  expect(results).toEqual([
    { data: { node: { value: 1, child: { value: 1 } } } },
    { data: { node: { value: 2, child: { value: 2 } } } },
  ]);
  expect(batch).toHaveBeenCalledTimes(2);
});

it.each(['defer', 'stream'] as const)(
  'starts a fresh loader cache for every %s Engine',
  async mode => {
    const batch = vi.fn((keys: readonly string[]) => keys.map(() => 8));
    const loader = createLoader({ batch });
    const staged = withIncrementalDirectives(schema);
    const document = parse(
      mode === 'defer'
        ? '{ node { value ... @defer { child { value } } } }'
        : '{ nodes @stream(initialCount: 1) { value } }',
    );
    const result = await executeIncrementally({
      schema: staged,
      document,
      root: { node, nodes: [node, node] },
      context: {},
      plainResolvers: { 'Node.value': parent => loader.load(id(parent)) },
    });
    if (!('next' in result)) throw new Error('Expected staged payloads');
    const payloads = [];
    for await (const payload of result) payloads.push(payload);
    expect(payloads).toHaveLength(mode === 'defer' ? 2 : 3);
    expect(batch).toHaveBeenCalledTimes(2);
  },
);

it.each(['string', 'number', 'composite'] as const)(
  'adapts %s keys and bypasses direct full objects without resolver wrappers',
  kind => {
    const key = kind === 'string' ? 'same' : kind === 'number' ? 7 : { key: 'same' };
    const row = { id: 'same', value: 12 };
    const batch = vi.fn((keys: readonly unknown[]) => keys.map(() => row));
    const source = createLoader({ batch, cacheKey: () => 'same' });
    const request: ExecutionRequest = {
      schema,
      document: parse('{ nodes { id value } }'),
      root: { nodes: [key, key, row] },
      objectLoaders: {
        Node: {
          loader: source,
          isKey: value =>
            kind === 'composite'
              ? value !== null && typeof value === 'object' && 'key' in value
              : typeof value === kind,
        },
      },
    };
    for (let run = 0; run < 4; run++) {
      expect(execute(request)).toEqual({ data: { nodes: Array.from({ length: 3 }, () => row) } });
    }
    expect(batch).toHaveBeenCalledTimes(4);
    for (const [keys] of batch.mock.calls) expect(keys).toEqual([key]);
  },
);

it('bypasses key reclassification for a loaded model even if a trusted classifier overlaps', () => {
  const batch = vi.fn((keys: readonly unknown[]) => keys.map(() => ({ id: 'same', value: 7 })));
  const loader = createLoader({ batch });
  const result = execute({
    schema,
    document: parse('{ node { id value } }'),
    root: { node: 'same' },
    objectLoaders: { Node: { loader, isKey: () => true } },
  });
  expect(result).toEqual({ data: { node: { id: 'same', value: 7 } } });
  expect(batch).toHaveBeenCalledTimes(1);
});

it('stops loader dispatch and thenable adoption after synchronous cancellation', async () => {
  for (const atKey of [true, false]) {
    const controller = new AbortController();
    const then = vi.fn();
    const batch = vi.fn(() => {
      controller.abort();
      return { then } as PromiseLike<readonly number[]>;
    });
    const loader = createLoader({
      batch,
      cacheKey(key: number) {
        if (atKey) controller.abort();
        return key;
      },
    });
    const result = await execute({
      schema,
      document: parse('{ node { value } }'),
      signal: controller.signal,
      root: { node },
      resolvers: { 'Node.value': () => loader.load(1) },
    });
    expect(result).toEqual({ data: null, errors: [{ message: 'Execution was aborted.' }] });
    expect(batch).toHaveBeenCalledTimes(atKey ? 0 : 1);
    expect(then).not.toHaveBeenCalled();
  }
});

it('uses the current root loader beside scalar siblings on recipe reuse', () => {
  const schema = buildTestSchema('type Query { label: String row: Row } type Row { value: Int }');
  const document = parse('{ label item: row { value } }');
  const request = { schema, document, root: { label: 'ok', row: { value: 1 } } };
  const adapter = {
    loader: createLoader({ batch: (keys: readonly unknown[]) => keys.map(() => ({ value: 2 })) }),
    isKey: (value: unknown) => value === request.root.row,
  };
  execute(request);
  execute(request);
  for (const target of ['Other', 'Row', 'Other']) {
    expect(execute({ ...request, objectLoaders: { [target]: adapter } })).toEqual({
      data: { label: 'ok', item: { value: target === 'Row' ? 2 : 1 } },
    });
  }
});

it('checks nested loadable targets against the current registry on a reused projection', () => {
  const schema = buildTestSchema(
    'type Query { box: Box } type Box { row: Row } type Row { value: Int }',
  );
  const document = parse('{ box { row { value } } }');
  const key = { value: 1 };
  const root = { box: { row: key } };
  const loader = createLoader({
    batch: (keys: readonly unknown[]) => keys.map(() => ({ value: 2 })),
  });
  const adapter = { loader, isKey: (value: unknown) => value === key };
  for (const target of ['Other', 'Other', 'Other', 'Row', 'Other', 'Row']) {
    expect(execute({ schema, document, root, objectLoaders: { [target]: adapter } })).toEqual({
      data: { box: { row: { value: target === 'Row' ? 2 : 1 } } },
    });
  }
});

it('reads only the resolved abstract member’s loader and locates registration failures at that item', async () => {
  const schema = buildTestSchema(`
    type Query { rows: [Item] } interface Item { id: Int }
    type A implements Item { id: Int } type B implements Item { id: Int }
  `);
  const a = { id: 1 };
  const request = {
    schema,
    document: parse('{ rows { id } }'),
    abstractResolvers: { Item: (row: unknown) => (row === a ? 'A' : 'B') },
    objectLoaders: {
      get B(): never {
        throw new Error('loader config');
      },
    },
  };
  for (const rows of [[], [a]])
    expect(await execute({ ...request, root: { rows } })).toEqual({ data: { rows } });
  expect(await execute({ ...request, root: { rows: [a, { id: 2 }] } })).toEqual({
    data: { rows: [a, null] },
    errors: [
      { message: 'loader config', path: ['rows', 1], extensions: { coordinate: 'Query.rows' } },
    ],
  });
});

it.each([false, true])(
  'rejects bare keys of abstract array members (explicit resolver=%s)',
  explicit => {
    const schema = buildTestSchema(
      'type Query { rows: [Result] } union Result = Row | Other type Row { value: Int } type Other { id: ID }',
    );
    const document = parse('{ rows { __typename } }');
    const key = { __typename: 'Row', id: 1 };
    const loader = createLoader({ batch: (keys: readonly unknown[]) => keys });
    const result = execute({
      schema,
      document,
      root: { rows: [{ __typename: 'Other' }, key, { __typename: 'Row' }] },
      abstractResolvers: explicit
        ? { Result: value => (value as { __typename: string }).__typename }
        : undefined,
      objectLoaders: { Row: { loader, isKey: value => value === key } },
    });
    expect(result).toMatchObject({
      data: { rows: [{ __typename: 'Other' }, null, { __typename: 'Row' }] },
      errors: [
        { path: ['rows', 1], message: 'Abstract type Result cannot return a bare loader key.' },
      ],
    });
  },
);
