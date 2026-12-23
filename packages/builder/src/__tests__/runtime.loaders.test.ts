// @ref LLP 0019#context-bound-loader-handles-and-loadable-objects
import { expect, it, vi } from 'vitest';
import { createLoader, execute, fieldFailure, type LoaderHandle } from '@gqqql/execution';
import { parse } from '@gqqql/query-parser';
import { parseSchema } from '@gqqql/schema-parser';
import { printSchema, schemaFromSDL } from '@gqqql/schema/internal';
import { createBuilder } from '../index';

type User = { id: string; name: string; friend: string | null };
const rows: Readonly<Record<string, User>> = {
  a: { id: 'a', name: 'Ada', friend: 'b' },
  b: { id: 'b', name: 'Bea', friend: 'a' },
};

it('checks exact loadable ref identity even when both loader handles have identical TypeScript domains', () => {
  type C = { prefix: string };
  const t = createBuilder<C>();
  let firstCalls = 0,
    secondCalls = 0;
  const first: LoaderHandle<string, C, User> = t.loader({
    batch: (keys: readonly string[]) => {
      firstCalls++;
      return keys.map(id => ({ id, name: 'First', friend: null }));
    },
  });
  const second: LoaderHandle<string, C, User> = t.loader({
    batch: (keys: readonly string[]) => {
      secondCalls++;
      return keys.map(id => ({ id, name: 'Second', friend: null }));
    },
  });
  const RefA = t.objectRef('User', first),
    RefB = t.objectRef('User', second);
  const wrongDefinition = t.loadableObject(RefB, {
    fields: f => ({ id: f.id(), name: f.string() }),
  });
  const query = t.object(t.objectRef<{}>()('Query'), {
    fields: f => ({
      user: f.field({ type: RefA, resolve: () => 'id' }),
    }),
  });
  expect(() => t.schema({ query, types: [wrongDefinition] })).toThrow(
    'Types referenced but missing from schema({ types }): User',
  );
  expect(firstCalls).toBe(0);
  expect(secondCalls).toBe(0);
});

it('preserves the first explicit loadable classifier across recalled fragments', () => {
  const t = createBuilder();
  const loader = t.loader({
    batch: (keys: readonly string[]) => keys.map(id => ({ id, name: 'Ada' })),
  });
  const User = t.objectRef('User', loader);
  const first = (value: string | { id: string; name: string }): value is string =>
    typeof value === 'string';
  const second = (value: string | { id: string; name: string }): value is string =>
    typeof value === 'string';
  const base = t.loadableObject(User, { fields: f => ({ id: f.id() }) });
  const explicit = t.loadableObject(base, { isKey: first, fields: f => ({ name: f.string() }) });
  const recalled = t.loadableObject(explicit, { isKey: second, fields: () => ({}) });
  const query = t.object(t.objectRef<{}>()('Query'), {
    fields: f => ({ user: f.field({ type: User, resolve: () => '1' }) }),
  });
  const bundle = t.schema({ query, types: [recalled] });
  expect(bundle.objectLoaders?.User.isKey).toBe(first);
  expect(execute({ ...bundle, document: parse('{user{id name}}') })).toEqual({
    data: { user: { id: '1', name: 'Ada' } },
  });
});

it('deduplicates key-backed properties and projections by breadth wave with a cross-wave cache hit', async () => {
  type C = { calls: (readonly string[])[] };
  const t = createBuilder<C>();
  const users = t.loader({
    batch: (keys: readonly string[], ctx) => {
      ctx.calls.push([...keys]);
      return keys.map(key => rows[key]);
    },
  });
  const User = t.objectRef('User', users);
  const user = t.loadableObject(User, {
    fields: f => ({
      id: f.id({ nonNull: true }),
      name: f.string(),
      friend: f.field({ type: User }),
    }),
  });
  const Query = t.objectRef<{ users: readonly string[] }>()('Query');
  const query = t.object(Query, {
    fields: f => ({
      users: f.field({ type: [User] }),
      labels: f.field({
        type: [t.string],
        resolve: parent => parent.users.map(key => users.load(key, row => row.name)),
      }),
    }),
  });
  const root = { users: ['a', 'a'] };
  const bundle = t.schema({ query, types: [user], root });
  const schema = schemaFromSDL(
    parseSchema(
      'type Query { users: [User] labels: [String] } type User { id: ID! name: String friend: User }',
    ),
  );
  expect(printSchema(bundle.schema)).toBe(printSchema(schema));
  expect(bundle.plainResolvers?.['User.friend']).toBeUndefined();
  const document = parse('{ users { id name friend { id name friend { id name } } } labels }');
  const context: C = { calls: [] };
  const result = execute({ ...bundle, document, context });
  expect(result).not.toHaveProperty('then');
  const expectedUser = {
    id: 'a',
    name: 'Ada',
    friend: { id: 'b', name: 'Bea', friend: { id: 'a', name: 'Ada' } },
  };
  expect(result).toEqual({ data: { users: [expectedUser, expectedUser], labels: ['Ada', 'Ada'] } });
  expect(context.calls).toEqual([['a'], ['b']]);
  const nativeCalls: (readonly unknown[])[] = [];
  const native = createLoader<unknown, C, unknown>({
    batch: keys => {
      nativeCalls.push([...keys]);
      return keys.map(key => rows[String(key)]);
    },
  });
  expect(
    await execute({
      schema,
      document,
      root,
      context: { calls: [] },
      objectLoaders: { User: { loader: native, isKey: value => typeof value === 'string' } },
      plainResolvers: {
        'Query.labels': parent =>
          (parent as typeof root).users.map(key => native.load(key, raw => (raw as User).name)),
      },
    }),
  ).toEqual(result);
  expect(nativeCalls).toEqual([['a'], ['b']]);
  expect(execute({ ...bundle, document, context })).toEqual(result);
  expect(context.calls).toEqual([['a'], ['b'], ['a'], ['b']]);
});

it('awaits async loader rows before applying each destination projection', async () => {
  const t = createBuilder();
  const batch = vi.fn((keys: readonly string[]) =>
    Promise.resolve(keys.map(key => Promise.resolve(rows[key]))),
  );
  const users = t.loader({ batch });
  const User = t.objectRef('User', users);
  const user = t.loadableObject(User, { fields: f => ({ id: f.id(), name: f.string() }) });
  const Query = t.objectRef<{}>()('Query');
  const query = t.object(Query, {
    fields: f => ({
      user: f.field({ type: User, resolve: () => users.load('a') }),
      name: f.string({ resolve: () => users.load('a', row => row.name) }),
      id: f.id({ resolve: () => users.load('a', row => Promise.resolve(row.id)) }),
    }),
  });
  const bundle = t.schema({ query, types: [user] });
  expect(await execute({ ...bundle, document: parse('{ user { id name } name id }') })).toEqual({
    data: { user: { id: 'a', name: 'Ada' }, name: 'Ada', id: 'a' },
  });
  expect(batch).toHaveBeenCalledOnce();
  expect(batch.mock.calls[0][0]).toEqual(['a']);
});

it('isolates failed projections while preserving shared raw rows and native error paths', () => {
  const t = createBuilder();
  const batch = vi.fn((keys: readonly string[]) => keys.map(key => rows[key]));
  const users = t.loader({ batch });
  const Query = t.objectRef<{}>()('Query');
  const query = t.object(Query, {
    fields: f => ({
      bad: f.string({
        resolve: () =>
          users.load('a', () => {
            throw new Error('projection failed');
          }),
      }),
      good: f.string({ resolve: () => users.load('a', row => row.name) }),
      missing: f.string({ resolve: () => fieldFailure(new Error('row missing')) }),
    }),
  });
  const bundle = t.schema({ query, types: [] });
  expect(execute({ ...bundle, document: parse('{ bad good missing }') })).toMatchObject({
    data: { bad: null, good: 'Ada', missing: null },
    errors: [
      { message: 'row missing', path: ['missing'] },
      { message: 'projection failed', path: ['bad'] },
    ],
  });
  expect(batch).toHaveBeenCalledOnce();
});

it('supports custom composite classifiers and canonical cache keys while bypassing full models', () => {
  type Key = { kind: 'key'; id: string };
  type Row = { kind: 'row'; id: string; name: string };
  const t = createBuilder();
  const batch = vi.fn((keys: readonly Key[]) =>
    keys.map(key => ({ kind: 'row' as const, id: key.id, name: 'Ada' })),
  );
  const users = t.loader({ batch, cacheKey: key => key.id });
  const User = t.objectRef('User', users);
  const classified = vi.fn();
  const isKey = (value: Key | Row): value is Key => {
    classified(value);
    return value.kind === 'key';
  };
  const user = t.loadableObject(User, { isKey, fields: f => ({ id: f.id(), name: f.string() }) });
  const Query = t.objectRef<{}>()('Query');
  const query = t.object(Query, {
    fields: f => ({
      users: f.field({
        type: [User],
        resolve: () => [
          { kind: 'key' as const, id: 'a' },
          { kind: 'key' as const, id: 'a' },
          { kind: 'row' as const, id: 'b', name: 'Bea' },
        ],
      }),
    }),
  });
  const bundle = t.schema({ query, types: [user] });
  expect(bundle.objectLoaders?.User.isKey).toBe(isKey);
  expect(execute({ ...bundle, document: parse('{ users { id name } }') })).toEqual({
    data: {
      users: [
        { id: 'a', name: 'Ada' },
        { id: 'a', name: 'Ada' },
        { id: 'b', name: 'Bea' },
      ],
    },
  });
  expect(batch).toHaveBeenCalledOnce();
  expect(batch.mock.calls[0][0]).toEqual([{ kind: 'key', id: 'a' }]);
  expect(classified).toHaveBeenCalledTimes(3);
});

it('routes typed batch fields directly and lets their rows return shared lazy tokens', () => {
  const t = createBuilder();
  const names = t.loader({ batch: (keys: readonly string[]) => keys.map(key => rows[key].name) });
  const User = t.objectRef<{ id: string }>()('User');
  const resolve = (_field: unknown, parents: readonly { id: string }[]) =>
    parents.map(parent => names.load(parent.id));
  const user = t.object(User, {
    fields: f => ({ id: f.id(), name: f.batch({ type: t.string, resolve }) }),
  });
  const Query = t.objectRef<{}>()('Query');
  const query = t.object(Query, {
    fields: f => ({
      users: f.field({ type: [User], resolve: () => [{ id: 'a' }, { id: 'b' }, { id: 'a' }] }),
    }),
  });
  const bundle = t.schema({ query, types: [user] });
  expect(bundle.batchResolvers?.['User.name']).toBe(resolve);
  expect(execute({ ...bundle, document: parse('{ users { id name } }') })).toEqual({
    data: {
      users: [
        { id: 'a', name: 'Ada' },
        { id: 'b', name: 'Bea' },
        { id: 'a', name: 'Ada' },
      ],
    },
  });
});

it('keeps loadable cache epochs separate across serial mutation roots', () => {
  const t = createBuilder<{ version: number; calls: number }>();
  const rows = t.loader({
    batch: (keys: readonly string[], ctx) => {
      ctx.calls++;
      return keys.map(id => ({ id, version: ctx.version }));
    },
  });
  const Row = t.objectRef('Row', rows);
  const row = t.loadableObject(Row, { fields: f => ({ id: f.id(), version: f.int() }) });
  const Query = t.objectRef<{}>()('Query');
  const Mutation = t.objectRef<{}>()('Mutation');
  const query = t.queryType(Query, {
    fields: f => ({ row: f.field({ type: Row, resolve: () => '1' }) }),
  });
  const mutation = t.mutationType(Mutation, {
    fields: f => ({
      update: f.field({
        type: Row,
        resolve: (_, __, ctx) => {
          ctx.version++;
          return '1';
        },
      }),
    }),
  });
  const bundle = t.schema({ query, mutation, types: [row] });
  const context = { version: 0, calls: 0 };
  expect(
    execute({
      ...bundle,
      context,
      document: parse('mutation { first: update { version } second: update { version } }'),
    }),
  ).toEqual({ data: { first: { version: 1 }, second: { version: 2 } } });
  expect(context.calls).toBe(2);
});

it('constructs and projects lazy handles without starting IO before Engine consumption', () => {
  const t = createBuilder();
  const batch = vi.fn((keys: readonly string[]) => keys.map(id => ({ id, name: 'Ada' })));
  const users = t.loader({ batch });
  const value = users.load('1', row => row.name);
  expect(batch).not.toHaveBeenCalled();
  expect(value).not.toHaveProperty('then');
  const Query = t.objectRef<{}>()('Query');
  const query = t.object(Query, { fields: f => ({ name: f.string({ resolve: () => value }) }) });
  const bundle = t.schema({ query, types: [] });
  expect(batch).not.toHaveBeenCalled();
  expect(execute({ ...bundle, document: parse('{ name }') })).toEqual({ data: { name: 'Ada' } });
  expect(batch).toHaveBeenCalledOnce();
});
