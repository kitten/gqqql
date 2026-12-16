import { parse } from '@gqqql/query-parser';
import { buildTestSchema } from '../../../../verification/helpers/schema';
import { expect, it, vi } from 'vitest';
import { createLoader, execute, fieldFailure, lazy, orderResults } from '../index';
import { getLazySelect, isFieldFailure, isLazy, loaderConfiguration } from '../resolver-values';

const invalidSchema = buildTestSchema('type Query { nodes: [Node] } type Node { value: Int }');

it('creates stable readonly non-thenable handles and tokens without dispatching', () => {
  const batch = vi.fn((keys: readonly string[]) => keys.map(key => ({ key })));
  const loader = createLoader({ batch });
  const select = vi.fn((row: { key: string }) => row.key);
  const token = loader.load('one', select);
  expect(Object.isFrozen(loader)).toBe(false);
  expect(loader.batch).toBe(batch);
  expect(loader).not.toHaveProperty('then');
  expect(token).not.toHaveProperty('then');
  expect(isLazy(token)).toBe(true);
  expect(token.loader).toBe(loader);
  expect(token.key).toBe('one');
  expect(token).not.toHaveProperty('select');
  expect(getLazySelect(token)).toBe(select);
  expect(batch).not.toHaveBeenCalled();
  expect(select).not.toHaveBeenCalled();
  expect(lazy(loader, 'one', select)).toEqual(token);
  expect(loaderConfiguration(loader)?.cache).toBe(true);
  expect(loaderConfiguration(batch)).toBeUndefined();
});

it('captures configuration independently from mutable caller options', () => {
  const options = { batch: (keys: readonly string[]) => keys, cache: false };
  const loader = createLoader(options);
  options.cache = true;
  expect(loaderConfiguration(loader)?.cache).toBe(false);
});

it('orders backend rows by requested keys including duplicates and ignores extra rows', () => {
  const a = { id: 'a' },
    b = { id: 'b' };
  expect(orderResults(['b', 'a', 'b'], [a, { id: 'unused' }, b], row => row.id)).toEqual([b, a, b]);
  expect(orderResults([], [a], row => row.id)).toEqual([]);
});

it('returns per-key failures for missing rows and allows a missing-row policy', () => {
  const values = orderResults(['missing'], [], (row: { id: string }) => row.id);
  expect(isFieldFailure(values[0])).toBe(true);
  expect(
    orderResults(['missing'], [], (row: { id: string }) => row.id, { missing: id => ({ id }) }),
  ).toEqual([{ id: 'missing' }]);
  expect(
    orderResults(['missing'], [{ id: 'present' }], row => row.id, { missing: () => null }),
  ).toEqual([null]);
  const failure = fieldFailure('missing');
  expect(
    orderResults(['missing'], [], (row: { id: string }) => row.id, { missing: () => failure })[0],
  ).toBe(failure);
});

it('normalizes compound keys and rejects duplicate canonical result rows', () => {
  const value = { id: 'x', value: 1 };
  const options = { cacheKey: (key: { id: string }) => key.id };
  expect(
    orderResults([{ id: 'x' }, { id: 'x' }], [value], row => ({ id: row.id }), options),
  ).toEqual([value, value]);
  expect(() =>
    orderResults([{ id: 'x' }], [value, value], row => ({ id: row.id }), options),
  ).toThrow('Duplicate result key');
});

it('preserves SameValueZero semantics and propagates helper callback errors', () => {
  const nan = { id: NaN },
    zero = { id: -0 };
  expect(orderResults([NaN, 0], [zero, nan], row => row.id)).toEqual([nan, zero]);
  expect(() =>
    orderResults(['x'], [{ id: 'x' }], () => {
      throw new Error('key');
    }),
  ).toThrow('key');
  expect(() =>
    orderResults(['x'], [], (row: { id: string }) => row.id, {
      missing: () => {
        throw new Error('missing');
      },
    }),
  ).toThrow('missing');
});

it.each([
  { [Symbol.for('@gqqql/execution/v1/lazy-value')]: false, loader: () => [], key: 'x' },
  { [Symbol.for('@gqqql/execution/v1/lazy-value')]: true, loader: () => [] },
  { [Symbol.for('@gqqql/execution/v1/lazy-value')]: true, loader: { batch: () => [] }, key: 'x' },
  {
    [Symbol.for('@gqqql/execution/v1/lazy-value')]: true,
    loader: () => [],
    key: 'x',
    [Symbol.for('@gqqql/execution/v1/lazy-select')]: 1,
  },
])('rejects malformed reserved lazy records at their field position', value => {
  const result = execute({
    schema: invalidSchema,
    document: parse('{ nodes { value } }'),
    root: { nodes: [{ value }] },
  });
  expect(result).toMatchObject({
    data: { nodes: [{ value: null }] },
    errors: [{ path: ['nodes', 0, 'value'] }],
  });
});

it.each([
  { [Symbol.for('@gqqql/execution/v1/field-failure')]: false, cause: 'wrong tag' },
  { [Symbol.for('@gqqql/execution/v1/field-failure')]: true },
])('rejects malformed field failures at their field position', value => {
  const result = execute({
    schema: invalidSchema,
    document: parse('{ nodes { value } }'),
    root: { nodes: [{ value }] },
  });
  expect(result).toMatchObject({
    data: { nodes: [{ value: null }] },
    errors: [
      {
        message: 'Invalid field failure.',
        path: ['nodes', 0, 'value'],
      },
    ],
  });
});

it('retains a loadable position marker through nested lazy and promise completion without marking children', async () => {
  const schema = buildTestSchema('type Query { node: Node } type Node { id: ID! child: Node }');
  const row = { id: 'same', child: 'same' };
  const innerBatch = vi.fn((keys: readonly unknown[]) => keys.map(() => Promise.resolve(row)));
  const inner = createLoader({ batch: innerBatch });
  const outerBatch = vi.fn((keys: readonly unknown[]) =>
    Promise.resolve(keys.map(key => inner.load(key))),
  );
  const outer = createLoader({ batch: outerBatch });
  const classify = vi.fn(() => true);
  const result = await execute({
    schema,
    document: parse('{ node { id child { id } } }'),
    root: { node: 'same' },
    objectLoaders: { Node: { loader: outer, isKey: classify } },
  });
  expect(result).toEqual({ data: { node: { id: 'same', child: { id: 'same' } } } });
  expect(classify).toHaveBeenCalledTimes(2);
  expect(outerBatch).toHaveBeenCalledTimes(2);
  expect(innerBatch).toHaveBeenCalledTimes(1);
  expect(row).toEqual({ id: 'same', child: 'same' });
});

for (const kind of ['interface', 'union'] as const) {
  for (const resolution of ['implicit', 'sync', 'async'] as const) {
    it.each(['primitive', 'composite'] as const)(
      `rejects bare %s keys at ${kind} results with ${resolution} resolution`,
      async keyKind => {
        const schema =
          buildTestSchema(`type Query { concrete: Node abstract: Named explicit: Named full: Named }
        ${
          kind === 'interface'
            ? 'interface Named { value: Int } type Node implements Named { value: Int }'
            : 'union Named = Node type Node { value: Int }'
        }`);
        const row = { __typename: 'Node', kind: 'row', value: 7 };
        const key =
          keyKind === 'primitive' ? 'one' : { __typename: 'Node', kind: 'key', id: 'one' };
        const batch = vi.fn((keys: readonly unknown[]) => keys.map(() => row));
        const loader = createLoader({ batch });
        const child = vi.fn((parent: unknown) => (parent as typeof row).value);
        const result = await execute({
          schema,
          document: parse(
            '{ concrete { value } abstract { ... on Node { value } } explicit { ... on Node { value } } full { ... on Node { value } } }',
          ),
          root: { concrete: key, abstract: key, explicit: loader.load(key), full: row },
          plainResolvers: { 'Node.value': child },
          ...(resolution === 'implicit'
            ? {}
            : {
                abstractResolvers: {
                  Named: () => (resolution === 'sync' ? 'Node' : Promise.resolve('Node')),
                },
              }),
          objectLoaders: {
            Node: {
              loader,
              isKey: value =>
                typeof value === 'string' ||
                (value !== null &&
                  typeof value === 'object' &&
                  'kind' in value &&
                  value.kind === 'key'),
            },
          },
        });
        expect(result).toMatchObject({
          data: {
            concrete: { value: 7 },
            abstract: null,
            explicit: { value: 7 },
            full: { value: 7 },
          },
          errors: [{ path: ['abstract'] }],
        });
        expect(result.errors).toHaveLength(1);
        expect(child).toHaveBeenCalledTimes(3);
        expect(batch).toHaveBeenCalledTimes(1);
        expect(batch.mock.calls[0][0]).toEqual([key]);
      },
    );
  }
}

it.each([false, true])(
  'resolves callable abstract objects by typename with loaders configured: %s',
  async loaders => {
    const schema = buildTestSchema(
      'type Query { node: Named } interface Named { value: Int } type Node implements Named { value: Int }',
    );
    const row = Object.assign(() => undefined, { __typename: 'Node', value: 7 });
    const loader = createLoader({ batch: (keys: readonly unknown[]) => keys.map(() => row) });
    expect(
      await execute({
        schema,
        document: parse('{ node { value } }'),
        plainResolvers: { 'Query.node': () => row },
        ...(loaders
          ? {
              objectLoaders: {
                Node: { loader, isKey: (value: unknown) => typeof value === 'string' },
              },
            }
          : {}),
      }),
    ).toEqual({ data: { node: { value: 7 } } });
  },
);

it('normalizes each requested key and each result key once', () => {
  const cacheKey = vi.fn((value: string) => value.toLowerCase());
  expect(orderResults(['B', 'a', 'A'], ['a', 'b'], value => value, { cacheKey })).toEqual([
    'b',
    'a',
    'a',
  ]);
  expect(cacheKey.mock.calls.flat()).toEqual(['B', 'a', 'A', 'a', 'b']);
});
