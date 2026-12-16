// @ref LLP 0019#verification-and-acceptance
import { expect, it } from 'vitest';
import { Kind, type Value } from '@gqqql/ast';
import { execute, subscribe, executeIncrementally } from '@gqqql/execution';
import { parse } from '@gqqql/query-parser';
import { parseSchema } from '@gqqql/schema-parser';
import {
  printSchema,
  profileSchemaFromSDL,
  schemaFromSDL,
  validateSchema,
} from '@gqqql/schema/internal';
import { createBuilder } from '../index';

async function collect<T>(source: AsyncIterable<T>): Promise<T[]> {
  const values: T[] = [];
  for await (const value of source) values.push(value);
  return values;
}

it('rejects duplicate union member names from widened declarations', () => {
  const t = createBuilder();
  const User = t.objectRef<{ id: string }>()('User');
  const Other = t.objectRef<{ id: string }>()('User');
  const Search = t.unionRef<{ id: string }>()('Search');
  const same: readonly (typeof User)[] = [User, User],
    distinct: readonly (typeof User)[] = [User, Other];
  for (const members of [same, distinct])
    expect(() => t.union(Search, { types: members, resolveType: () => 'User' })).toThrow(
      'Duplicate union member User',
    );
});

it('keeps the first abstract resolver when recalling interface definitions', () => {
  const t = createBuilder();
  type Model = { id: string; name: string };
  const Node = t.interfaceRef<Model>()('Node');
  const User = t.objectRef<Model>()('User');
  const first = () => 'User' as const,
    second = () => 'User' as const;
  const node = t.interface(Node, { fields: f => ({ id: f.id() }), resolveType: first });
  const recalled = t.interface(node, { fields: f => ({ name: f.string() }), resolveType: second });
  const user = t.object(User, {
    interfaces: [Node],
    fields: f => ({ id: f.id(), name: f.string() }),
  });
  const query = t.object(t.objectRef<{}>()('Query'), {
    fields: f => ({
      node: f.field({ type: Node, resolve: () => ({ id: '1', name: 'Ada' }) }),
    }),
  });
  const bundle = t.schema({ query, types: [recalled, user] });
  expect(bundle.abstractResolvers?.Node).toBe(first);
  expect(execute({ ...bundle, document: parse('{node{id name}}') })).toEqual({
    data: { node: { id: '1', name: 'Ada' } },
  });
});

it('matches SDL enum and nested input coercion, defaults and explicit nulls', async () => {
  type Filter = { term?: string | null; color?: 'RED' | 'BLUE' | null; limit: number };
  const t = createBuilder();
  const Color = t.enumRef<'RED' | 'BLUE'>()('Color');
  const Filter = t.inputRef<Filter>()('Filter');
  const color = t.enumType(Color, { values: ['RED', 'BLUE'] });
  const filter = t.inputType(Filter, {
    fields: a => ({
      term: a.string(),
      color: a.field({ type: Color }),
      limit: a.int({ nonNull: true, default: 2 }),
    }),
  });
  const Query = t.objectRef<{}>()('Query');
  const query = t.object(Query, {
    fields: f => ({
      echo: f.string({
        args: { filter: t.arg({ type: Filter }) },
        resolve: (_, args) => JSON.stringify(args.filter),
      }),
      colors: f.field({ type: [Color], resolve: () => ['RED', 'BLUE', null] as const }),
    }),
  });
  const bundle = t.schema({ query, types: [color, filter] });
  const schema = schemaFromSDL(
    parseSchema(
      'type Query { echo(filter: Filter): String colors: [Color] } enum Color { RED BLUE } input Filter { term: String color: Color limit: Int! = 2 }',
    ),
  );
  expect(printSchema(bundle.schema)).toBe(printSchema(schema));
  const plainResolvers = {
    'Query.echo': (_: unknown, args: Readonly<Record<string, unknown>>) =>
      JSON.stringify(args.filter),
    'Query.colors': () => ['RED', 'BLUE', null],
  };
  for (const [source, variables] of [
    ['{ echo(filter: {term:"Ada", color:RED}) colors }', {}],
    ['{ echo(filter: null) }', {}],
    ['query($f: Filter) { echo(filter: $f) }', { f: { color: 'BLUE', limit: 3 } }],
    ['query($f: Filter) { echo(filter: $f) }', { f: { color: 'GREEN' } }],
  ] as const) {
    const document = parse(source);
    expect(await execute({ ...bundle, document, variables })).toEqual(
      await execute({ schema, document, variables, plainResolvers }),
    );
  }
});

it('matches SDL OneOf literal and variable exclusivity', async () => {
  type Choice = { id: string; name?: never } | { id?: never; name: string };
  const t = createBuilder();
  const Choice = t.inputRef<Choice>()('Choice');
  const choice = t.input(Choice, { oneOf: true, fields: a => ({ id: a.id(), name: a.string() }) });
  const Query = t.objectRef<{}>()('Query');
  const query = t.object(Query, {
    fields: f => ({
      choose: f.string({
        args: { by: t.arg({ type: Choice, nonNull: true }) },
        resolve: (_, { by }) => by.id ?? by.name,
      }),
    }),
  });
  const bundle = t.schema({ query, types: [choice] });
  const schema = schemaFromSDL(
    parseSchema(
      'type Query { choose(by: Choice!): String } input Choice @oneOf { id: ID name: String }',
    ),
  );
  const plainResolvers = {
    'Query.choose': (_: unknown, args: Readonly<Record<string, unknown>>) => {
      const by = args.by as Choice;
      return by.id ?? by.name;
    },
  };
  expect(printSchema(bundle.schema)).toBe(printSchema(schema));
  expect(validateSchema(bundle.schema)).toEqual([]);
  for (const by of [{ id: '1' }, { name: 'Ada' }, {}, { id: '1', name: 'Ada' }, { id: null }]) {
    const document = parse('query($by: Choice!) { choose(by:$by) }');
    expect(await execute({ ...bundle, document, variables: { by } })).toEqual(
      await execute({ schema, document, variables: { by }, plainResolvers }),
    );
  }
});

it('preserves distinct scalar input/result domains and AST defaults for named inputs', async () => {
  const t = createBuilder();
  const DateRef = t.scalarRef<Date, Date, string>()('Date');
  const parseDate = (raw: unknown) => {
    if (typeof raw !== 'string') throw new Error('Expected date string');
    return new Date(raw);
  };
  const hooks = {
    coerceInput: parseDate,
    coerceLiteral: (literal: Value) => {
      if (literal.kind !== Kind.String) throw new Error('Expected date literal');
      return parseDate(literal.value);
    },
    coerceResult: (value: Date) => value.toISOString().slice(0, 10),
  };
  const date = t.scalarType(DateRef, hooks);
  const Filter = t.inputRef<{ at: Date }>()('Filter');
  const filter = t.input(Filter, {
    fields: a => ({ at: a.field({ type: DateRef, nonNull: true }) }),
  });
  const Query = t.objectRef<{}>()('Query');
  const query = t.object(Query, {
    fields: f => ({
      at: f.field({
        type: DateRef,
        args: {
          filter: t.arg({
            type: Filter,
            defaultLiteral: {
              kind: Kind.Object,
              fields: [
                {
                  kind: Kind.ObjectField,
                  name: 'at',
                  value: { kind: Kind.String, value: '2020-01-02', block: false },
                },
              ],
            },
          }),
        },
        resolve: (_, args) => args.filter?.at,
      }),
      direct: f.field({
        type: DateRef,
        args: {
          at: t.arg({
            type: DateRef,
            defaultLiteral: { kind: Kind.String, value: '2021-03-04', block: false },
          }),
        },
        resolve: (_, args) => args.at,
      }),
    }),
  });
  const bundle = t.schema({ query, types: [date, filter] });
  expect(bundle.scalars?.get('Date')).toBe(hooks);
  const schema = schemaFromSDL(
    parseSchema(
      'type Query { at(filter: Filter = {at:"2020-01-02"}): Date direct(at: Date = "2021-03-04"): Date } scalar Date input Filter { at: Date! }',
    ),
  );
  const plainResolvers = {
    'Query.at': (_: unknown, args: Readonly<Record<string, unknown>>) =>
      (args.filter as { at: Date } | null)?.at,
    'Query.direct': (_: unknown, args: Readonly<Record<string, unknown>>) => args.at,
  };
  const scalars = new Map([
    ['Date', { ...hooks, coerceResult: (value: unknown) => hooks.coerceResult(value as Date) }],
  ]);
  expect(printSchema(bundle.schema)).toBe(printSchema(schema));
  for (const [source, variables] of [
    ['{ at direct }', {}],
    ['{ at(filter:{at:"2022-05-06"}) }', {}],
    ['query($f:Filter) { at(filter:$f) }', { f: { at: '2023-07-08' } }],
    ['{ direct(at:42) }', {}],
  ] as const) {
    const document = parse(source);
    expect(await execute({ ...bundle, document, variables, validate: true })).toEqual(
      await execute({ schema, document, variables, plainResolvers, scalars, validate: true }),
    );
  }
});

it('matches SDL interface inheritance and union resolution without interface callbacks', async () => {
  type User = { __typename: 'User'; id: string; name: string };
  type Page = { __typename: 'Page'; id: string; title: string };
  const t = createBuilder();
  const Node = t.interfaceRef<User | Page>()('Node');
  const User = t.objectRef<User>()('User');
  const Page = t.objectRef<Page>()('Page');
  const Search = t.unionRef<User | Page>()('Search');
  const node = t.interfaceType(Node, {
    fields: f => ({ id: f.id({ nonNull: true }) }),
    resolveType: value => value.__typename,
  });
  const user = t.object(User, {
    interfaces: [Node],
    fields: f => ({ id: f.id({ nonNull: true }), name: f.string() }),
  });
  const page = t.object(Page, {
    interfaces: [Node],
    fields: f => ({ id: f.id({ nonNull: true }), title: f.string() }),
  });
  const search = t.unionType(Search, {
    types: [User, Page],
    resolveType: value => value.__typename,
  });
  const rows: readonly (User | Page)[] = [
    { __typename: 'User', id: 'u', name: 'Ada' },
    { __typename: 'Page', id: 'p', title: 'Home' },
  ];
  const Query = t.objectRef<{}>()('Query');
  const query = t.object(Query, {
    fields: f => ({
      nodes: f.field({ type: [Node], resolve: () => rows }),
      search: f.field({ type: [Search], resolve: () => rows }),
    }),
  });
  const bundle = t.schema({ query, types: [node, user, page, search] });
  const schema = schemaFromSDL(
    parseSchema(
      'type Query { nodes: [Node] search: [Search] } interface Node { id: ID! } type User implements Node { id: ID! name: String } type Page implements Node { id: ID! title: String } union Search = User | Page',
    ),
  );
  const document = parse(
    '{ nodes { __typename id ...on User { name } ...on Page { title } } search { __typename ...on User { name } ...on Page { title } } }',
  );
  const abstractResolvers = {
    Node: (value: unknown) => (value as User | Page).__typename,
    Search: (value: unknown) => (value as User | Page).__typename,
  };
  expect(printSchema(bundle.schema)).toBe(printSchema(schema));
  expect(bundle.resolvers).toBeUndefined();
  expect(bundle.plainResolvers?.['Node.id']).toBeUndefined();
  expect(validateSchema(bundle.schema)).toEqual([]);
  expect(await execute({ ...bundle, document })).toEqual(
    await execute({
      schema,
      document,
      abstractResolvers,
      plainResolvers: { 'Query.nodes': () => rows, 'Query.search': () => rows },
    }),
  );
});

it('types subscription event payloads and matches SDL event projection and source cleanup', async () => {
  const t = createBuilder<{ offset: number }>();
  const Query = t.objectRef<{}>()('Query');
  const Subscription = t.objectRef<{}>()('Subscription');
  const query = t.queryType(Query, { fields: f => ({ ok: f.boolean({ resolve: () => true }) }) });
  const source = async function* (
    _: unknown,
    args: { readonly count: number },
    ctx: { offset: number },
  ) {
    for (let index = 0; index < args.count; index++) yield { value: index + ctx.offset };
  };
  const subscription = t.subscriptionType(Subscription, {
    fields: f => ({
      count: f.subscription(source, {
        type: t.int,
        args: { count: t.arg({ type: t.int, nonNull: true, default: 2 }) },
        resolve: event => event.value,
      }),
    }),
  });
  const bundle = t.schema({ query, subscription, types: [] });
  expect(bundle.subscribeResolvers?.['Subscription.count']).toBe(source);
  const schema = schemaFromSDL(
    parseSchema('type Query { ok: Boolean } type Subscription { count(count: Int! = 2): Int }'),
  );
  expect(printSchema(bundle.schema)).toBe(printSchema(schema));
  const document = parse('subscription { count }');
  const actual = await subscribe({ ...bundle, document, context: { offset: 7 } });
  const expected = await subscribe({
    schema,
    document,
    context: { offset: 7 },
    subscribeResolvers: {
      'Subscription.count': (_, args, ctx) => source(_, args as { count: number }, ctx),
    },
    plainResolvers: { 'Subscription.count': parent => (parent as { value: number }).value },
  });
  if (!('next' in actual) || !('next' in expected))
    throw new Error('Expected subscription streams');
  expect(await collect(actual)).toEqual(await collect(expected));
});

it('binds incremental features for async-only lists through ordinary and staged native execution', async () => {
  const t = createBuilder({ features: { incrementalDelivery: true } });
  const Query = t.objectRef<{}>()('Query');
  async function* numbers() {
    yield 1;
    yield 2;
  }
  const query = t.object(Query, {
    fields: f => ({ numbers: f.field({ type: t.nonNull([t.nonNull(t.int)]), resolve: numbers }) }),
  });
  const bundle = t.schema({ query, types: [] });
  const schema = profileSchemaFromSDL(parseSchema('type Query { numbers: [Int!]! }'), {
    fragmentArguments: false,
    oneOf: true,
    incrementalDelivery: true,
  });
  const document = parse('{ numbers }');
  expect(await execute({ ...bundle, document })).toEqual({ data: { numbers: [1, 2] } });
  expect(await execute({ ...bundle, document })).toEqual(
    await execute({ schema, document, plainResolvers: { 'Query.numbers': numbers } }),
  );
  const streamed = parse('{ numbers @stream(initialCount: 0) }');
  const actual = await executeIncrementally({ ...bundle, document: streamed });
  const twin = await executeIncrementally({
    schema,
    document: streamed,
    plainResolvers: { 'Query.numbers': numbers },
  });
  if (!actual || !twin || !(Symbol.asyncIterator in actual) || !(Symbol.asyncIterator in twin))
    throw new Error('Expected incremental streams');
  expect(await collect(actual)).toEqual(await collect(twin));
});

it('coerces recursively referenced input objects without circular field inference', () => {
  type Search = { term?: string | null; next?: Search | null };
  const t = createBuilder();
  const Search = t.inputRef<Search>()('Search');
  const search = t.input(Search, {
    fields: a => ({ term: a.string(), next: a.field({ type: Search }) }),
  });
  const Query = t.objectRef<{}>()('Query');
  const query = t.object(Query, {
    fields: f => ({
      search: f.string({
        args: { input: t.arg({ type: Search }) },
        resolve: (_, { input }) => input?.next?.term,
      }),
    }),
  });
  const bundle = t.schema({ query, types: [search] });
  const schema = schemaFromSDL(
    parseSchema(
      'type Query { search(input: Search): String } input Search { term: String next: Search }',
    ),
  );
  expect(printSchema(bundle.schema)).toBe(printSchema(schema));
  const document = parse('{ search(input: {term:"root", next: {term:"child"}}) }');
  expect(execute({ ...bundle, document })).toEqual({ data: { search: 'child' } });
});

it('supports interface inheritance while keeping implementations on concrete fields', () => {
  type Model = { __typename: 'User'; id: string; name: string };
  const t = createBuilder();
  const Node = t.interfaceRef<Model>()('Node');
  const Named = t.interfaceRef<Model>()('Named');
  const User = t.objectRef<Model>()('User');
  const node = t.interface(Node, { fields: f => ({ id: f.id({ nonNull: true }) }) });
  const named = t.interface(Named, {
    interfaces: [Node],
    fields: f => ({ id: f.id({ nonNull: true }), name: f.string() }),
  });
  const user = t.object(User, {
    interfaces: [Node, Named],
    fields: f => ({
      id: f.id({ nonNull: true }),
      name: f.string({ resolve: parent => parent.name.toUpperCase() }),
    }),
  });
  const Query = t.objectRef<{}>()('Query');
  const query = t.object(Query, {
    fields: f => ({
      node: f.field({
        type: Node,
        resolve: () => ({ __typename: 'User' as const, id: '1', name: 'Ada' }),
      }),
    }),
  });
  const bundle = t.schema({ query, types: [node, named, user] });
  expect(validateSchema(bundle.schema)).toEqual([]);
  expect(bundle.plainResolvers?.['Named.name']).toBeUndefined();
  expect(execute({ ...bundle, document: parse('{ node { id ...on Named { name } } }') })).toEqual({
    data: { node: { id: '1', name: 'ADA' } },
  });
});

it('creates a fresh object-loader cache for each subscription event using the same context', async () => {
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
  const Subscription = t.objectRef<{}>()('Subscription');
  const query = t.object(Query, { fields: f => ({ ok: f.boolean({ resolve: () => true }) }) });
  const subscription = t.subscription(Subscription, {
    fields: f => ({
      changed: f.subscription(
        async function* (_, __, ctx) {
          ctx.version = 1;
          yield { id: 'same' };
          ctx.version = 2;
          yield { id: 'same' };
        },
        { type: Row, resolve: event => event.id },
      ),
    }),
  });
  const bundle = t.schema({ query, subscription, types: [row] });
  const context = { version: 0, calls: 0 };
  const stream = await subscribe({
    ...bundle,
    context,
    document: parse('subscription { changed { version } }'),
  });
  if (!('next' in stream)) throw new Error('Expected event stream');
  expect(await collect(stream)).toEqual([
    { data: { changed: { version: 1 } } },
    { data: { changed: { version: 2 } } },
  ]);
  expect(context.calls).toBe(2);
});
