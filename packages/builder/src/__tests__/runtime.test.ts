// @ref LLP 0019#verification-and-acceptance
import { expect, it } from 'vitest';
import { Kind } from '@gqqql/ast';
import { execute, fieldFailure } from '@gqqql/execution';
import { parse } from '@gqqql/query-parser';
import { parseSchema } from '@gqqql/schema-parser';
import { printSchema, schemaFromSDL, validateSchema } from '@gqqql/schema/internal';
import { validate } from '@gqqql/validation';
import { createBuilder } from '../index';

const t = createBuilder<{ prefix: string }>();

it('assembles native property reads without registries or wrappers', () => {
  const Query = t.objectRef<{ greeting: string; count: number }>()('Query');
  const definition = t.queryType(Query, {
    fields: f => ({ greeting: f.string({ nonNull: true }), count: f.int() }),
  });
  const root = { greeting: 'hello', count: 7 };
  const bundle = t.schema({ query: definition, types: [], root });
  const twin = schemaFromSDL(parseSchema('type Query { greeting: String! count: Int }'));
  expect(bundle.root).toBe(root);
  expect(bundle.plainResolvers).toBeUndefined();
  expect(bundle.resolvers).toBeUndefined();
  expect(bundle.batchResolvers).toBeUndefined();
  expect(bundle.scalars).toBeUndefined();
  expect(bundle.objectLoaders).toBeUndefined();
  expect(printSchema(bundle.schema)).toBe(printSchema(twin));
  expect(validateSchema(bundle.schema)).toEqual([]);
  expect(execute({ ...bundle, document: parse('{ greeting count }') })).toEqual({
    data: { greeting: 'hello', count: 7 },
  });
});

it('omits the abstract registry for a JavaScript union using implicit type names', () => {
  const User = t.objectRef<{ id: string }>()('User');
  const Search = t.unionRef<{ id: string }>()('Search');
  const user = t.object(User, { fields: f => ({ id: f.id() }) });
  const search = (t as any).union(Search, { types: [User] });
  const query = t.object(t.objectRef<{}>()('Query'), {
    fields: f => ({
      results: f.field({ type: [Search], resolve: () => [{ __typename: 'User', id: '1' }] }),
    }),
  });
  const bundle = t.schema({ query, types: [user, search] });
  expect(bundle).not.toHaveProperty('abstractResolvers');
  expect(execute({ ...bundle, document: parse('{ results { __typename } }') })).toEqual({
    data: { results: [{ __typename: 'User' }] },
  });
});

it('retains exact callback identities, routes by arity and honors explicit overrides', () => {
  const Query = t.objectRef<{}>()('Query');
  const plain = (_: {}, _args: {}, ctx: { prefix: string }) => ctx.prefix;
  const rich = (_: {}, _args: {}, _ctx: { prefix: string }, field: { name: string }) => field.name;
  const rest = (..._args: unknown[]) => 'rest';
  const forcedRich = () => 'rich';
  const forcedPlain = (..._args: unknown[]) => 'plain';
  const definition = t.objectType(Query, {
    fields: f => ({
      plain: f.string({ resolve: plain }),
      rich: f.string({ resolve: rich }),
      rest: f.string({ resolve: rest }),
      forcedRich: f.string({ resolve: forcedRich, plainResolver: false }),
      forcedPlain: f.string({ resolve: forcedPlain, plainResolver: true }),
    }),
  });
  const bundle = t.schema({ query: definition, types: [] });
  expect(bundle.plainResolvers?.['Query.plain']).toBe(plain);
  expect(bundle.plainResolvers?.['Query.rest']).toBe(rest);
  expect(bundle.plainResolvers?.['Query.forcedPlain']).toBe(forcedPlain);
  expect(bundle.resolvers?.['Query.rich']).toBe(rich);
  expect(bundle.resolvers?.['Query.forcedRich']).toBe(forcedRich);
  expect(
    execute({
      ...bundle,
      context: { prefix: 'hello' },
      document: parse('{ plain rich rest forcedRich forcedPlain }'),
    }),
  ).toEqual({
    data: { plain: 'hello', rich: 'rich', rest: 'rest', forcedRich: 'rich', forcedPlain: 'plain' },
  });
});

it('matches SDL argument defaults, coercion errors, validation and nullable failure paths', async () => {
  const Query = t.objectRef<{}>()('Query');
  const definition = t.object(Query, {
    fields: f => ({
      greet: f.string({
        args: {
          who: t.arg({ type: t.string, default: 'world' }),
          count: t.arg({ type: t.int, nonNull: true, default: 2 }),
        },
        resolve: (_, { who, count }, ctx) =>
          ctx.prefix + Array.from({ length: count }, () => who).join(','),
      }),
      fail: f.int({ resolve: () => fieldFailure(new Error('expected failure')) }),
    }),
  });
  const bundle = t.schema({ query: definition, types: [] });
  const schema = schemaFromSDL(
    parseSchema('type Query { greet(who: String = "world", count: Int! = 2): String fail: Int }'),
  );
  const plainResolvers = {
    'Query.greet': (_: unknown, args: Readonly<Record<string, unknown>>, ctx: { prefix: string }) =>
      ctx.prefix + Array.from({ length: Number(args.count) }, () => args.who).join(','),
    'Query.fail': () => fieldFailure(new Error('expected failure')),
  };
  expect(printSchema(bundle.schema)).toBe(printSchema(schema));
  for (const source of [
    '{ greet }',
    '{ greet(who: "Ada", count: 1) fail }',
    'query($n: Int!) { greet(count: $n) }',
  ]) {
    const document = parse(source);
    const request = { document, context: { prefix: 'Hi ' }, variables: { n: 3 }, validate: true };
    expect(await execute({ ...bundle, ...request })).toEqual(
      await execute({ schema, plainResolvers, ...request }),
    );
  }
  for (const source of ['{ absent }', '{ greet(count: "bad") }', '{ greet(unknown: 1) }']) {
    const document = parse(source);
    expect(validate(bundle.schema, document)).toEqual(validate(schema, document));
  }
});

it('combines explicit recall fragments without a mutable hidden definition registry', () => {
  const User = t.objectRef<{ id: string; name: string }>()('User');
  const id = t.object(User, { fields: f => ({ id: f.id({ nonNull: true }) }) });
  const name = t.object(User, { fields: f => ({ name: f.string() }) });
  const Query = t.objectRef<{}>()('Query');
  const query = t.object(Query, {
    fields: f => ({ user: f.field({ type: User, resolve: () => ({ id: '1', name: 'Ada' }) }) }),
  });
  const bundle = t.schema({ query, types: [id, name] });
  expect(printSchema(bundle.schema)).toBe(
    printSchema(
      schemaFromSDL(parseSchema('type Query { user: User } type User { id: ID! name: String }')),
    ),
  );
  expect(execute({ ...bundle, document: parse('{ user { id name } }') })).toEqual({
    data: { user: { id: '1', name: 'Ada' } },
  });
  const onlyId = t.schema({ query, types: [id] });
  expect(printSchema(onlyId.schema)).not.toContain('name:');
  const accumulated = t.object(id, { fields: f => ({ name: f.string() }) });
  expect(printSchema(t.schema({ query, types: [accumulated] }).schema)).toBe(
    printSchema(bundle.schema),
  );
  expect(() =>
    (t as any).object(accumulated, { fields: (f: any) => ({ name: f.string(), id: f.id() }) }),
  ).toThrow('Duplicate field User.name');
});

it('preserves root identity and serial mutation callback behavior', async () => {
  type Root = { value: number };
  const local = createBuilder();
  const Query = local.objectRef<Root>()('Query');
  const Mutation = local.objectRef<Root>()('Mutation');
  const query = local.queryType(Query, { fields: f => ({ value: f.int({ nonNull: true }) }) });
  const mutation = local.mutationType(Mutation, {
    fields: f => ({ increment: f.int({ resolve: parent => ++parent.value }) }),
  });
  const root = { value: 0 };
  const bundle = local.schema({ query, mutation, types: [], root });
  expect(
    await execute({ ...bundle, document: parse('mutation { a: increment b: increment }') }),
  ).toEqual({ data: { a: 1, b: 2 } });
  expect(root.value).toBe(2);
});

it('writes field policy metadata with native normalization and leaves it out of SDL', () => {
  const Query = t.objectRef<{}>()('Query');
  const query = t.object(Query, {
    fields: f => ({
      users: f.field({
        type: [t.id],
        args: { first: t.arg({ type: t.int }), ids: t.arg({ type: [t.id] }) },
        fieldPolicies: {
          pagination: { sizeArgument: 'first', defaultSize: 5, maxSize: 20 },
          bulkIds: { argument: 'ids', maxIds: 10 },
          costWeight: 2,
        },
        resolve: (_, args) => args.ids ?? [],
      }),
      feed: f.field({
        type: [t.id],
        args: { first: t.arg({ type: t.int }), last: t.arg({ type: t.int }) },
        fieldPolicies: { costMultiplier: ['first', 'last'], costWeight: 2 },
        resolve: () => [],
      }),
    }),
  });
  const bundle = t.schema({ query, types: [] });
  expect(bundle.schema.fieldPolicies?.['Query.users']).toEqual({
    pagination: { sizeArgument: 'first', defaultSize: 5, maxSize: 20 },
    bulkIds: { argument: 'ids', maxIds: 10 },
    costWeight: 2,
  });
  expect(bundle.schema.fieldPolicies?.['Query.feed']).toEqual({
    costMultiplier: ['first', 'last'],
    costWeight: 2,
  });
  expect(printSchema(bundle.schema)).not.toMatch(/pagination|costMultiplier/);
});

it('uses native NamedType/ListType/NonNullType nodes for nested list declarations', () => {
  const Query = t.objectRef<{}>()('Query');
  const query = t.object(Query, {
    fields: f => ({
      matrix: f.field({
        type: t.nonNull([t.nonNull([t.nonNull(t.int)])]),
        resolve: () => [[1, 2]],
      }),
    }),
  });
  const bundle = t.schema({ query, types: [] });
  const type = bundle.schema.types.get('Query');
  expect(type?.kind).toBe(Kind.ObjectType);
  if (type?.kind !== Kind.ObjectType) throw new Error('Expected Query object');
  expect(type.fields[0].type).toEqual({
    kind: Kind.NonNullType,
    type: {
      kind: Kind.ListType,
      type: {
        kind: Kind.NonNullType,
        type: {
          kind: Kind.ListType,
          type: { kind: Kind.NonNullType, type: { kind: Kind.NamedType, name: 'Int' } },
        },
      },
    },
  });
  expect(execute({ ...bundle, document: parse('{ matrix }') })).toEqual({
    data: { matrix: [[1, 2]] },
  });
});

it('retains descriptions, deprecations and all scalar shorthand types in SDL twins', () => {
  const Query = t.objectRef<{}>()('Query');
  const query = t.object(Query, {
    description: 'Root',
    fields: f => ({
      name: f.string({
        description: 'Display name',
        deprecationReason: 'Use label',
        resolve: () => 'Ada',
      }),
      id: f.id({ resolve: () => '1' }),
      int: f.int({ resolve: () => 1 }),
      float: f.float({ resolve: () => 1.5 }),
      boolean: f.boolean({ resolve: () => true }),
    }),
  });
  const bundle = t.schema({ query, types: [] });
  const twin = schemaFromSDL(
    parseSchema(
      '"""Root""" type Query { """Display name""" name: String @deprecated(reason:"Use label") id: ID int: Int float: Float boolean: Boolean }',
    ),
  );
  expect(printSchema(bundle.schema)).toBe(printSchema(twin));
});

it('uses native callable default semantics with the backing model as this', () => {
  const local = createBuilder<{ prefix: string }>();
  type Root = {
    name: string;
    greet(args: { readonly suffix?: string | null }, ctx: { prefix: string }): string;
  };
  const Query = local.objectRef<Root>()('Query');
  const query = local.object(Query, {
    fields: f => ({ greet: f.string({ args: { suffix: local.arg({ type: local.string }) } }) }),
  });
  const root: Root = {
    name: 'Ada',
    greet(args, ctx) {
      return ctx.prefix + this.name + (args.suffix ?? '');
    },
  };
  const bundle = local.schema({ query, types: [], root });
  expect(bundle.plainResolvers).toBeUndefined();
  expect(bundle.resolvers).toBeUndefined();
  expect(
    execute({ ...bundle, context: { prefix: 'Hi ' }, document: parse('{ greet(suffix:"!") }') }),
  ).toEqual({ data: { greet: 'Hi Ada!' } });
});

it('omits explicitly undefined default witnesses in arguments', () => {
  const Query = t.objectRef<{}>()('Query');
  const query = t.object(Query, {
    fields: f => ({
      value: f.string({
        args: {
          a: t.arg({ type: t.string, default: undefined }),
          b: t.arg({ type: t.string, defaultLiteral: undefined }),
        },
        resolve: (_, args) => Object.keys(args).join(','),
      }),
    }),
  });
  const bundle = t.schema({ query, types: [] });
  expect(printSchema(bundle.schema)).toBe(
    printSchema(schemaFromSDL(parseSchema('type Query { value(a: String, b: String): String }'))),
  );
  expect(execute({ ...bundle, document: parse('{ value }') })).toEqual({ data: { value: '' } });
});

it('rejects independent duplicate coordinates and same-name ref substitution at assembly', () => {
  const User = t.objectRef<{ id: string }>()('User');
  const Query = t.objectRef<{}>()('Query');
  const query = t.object(Query, {
    fields: f => ({ user: f.field({ type: User, resolve: () => ({ id: '1' }) }) }),
  });
  const a = t.object(User, { fields: f => ({ id: f.id() }) });
  const b = t.object(User, { fields: f => ({ id: f.id() }) });
  expect(() => t.schema({ query, types: [a, b] })).toThrow('Duplicate field User.id');
  const SameName = t.objectRef<{ id: string }>()('User');
  const substitute = t.object(SameName, { fields: f => ({ id: f.id() }) });
  expect(() => t.schema({ query, types: [substitute] })).toThrow('User');
  expect(() => t.schema({ query, types: [] } as never)).toThrow('Types referenced but missing');
});

it('rejects malformed declarations at JavaScript boundaries without parsing type text', () => {
  expect(() => t.objectRef<{}>()('bad-name')).toThrow('Invalid schema name');
  expect(() => t.objectRef<{}>()('__Private')).toThrow('Invalid schema name');
  expect(() => t.nonNull(t.nonNull(t.int) as never)).toThrow('already non-null');
  const Query = t.objectRef<{}>()('Query');
  const unsafe = t as any;
  for (const type of [[], [t.string, t.int], '[String!]!']) {
    expect(() => {
      const query = unsafe.object(Query, {
        fields: (f: any) => ({ value: f.field({ type, resolve: () => [] }) }),
      });
      return unsafe.schema({ query, types: [] });
    }).toThrow();
  }
});

it('rejects variable defaults and conflicting default spellings at untyped boundaries', () => {
  const Query = t.objectRef<{}>()('Query');
  const invalid = [
    { type: t.int, default: 1, defaultLiteral: { kind: Kind.Int, value: '2' } },
    { type: t.int, nonNull: true, default: null },
    { type: t.int, nonNull: true, defaultLiteral: { kind: Kind.Null } },
    { type: [t.string], default: [undefined] },
    { type: t.float, default: Infinity },
  ];
  const unsafe = t as any;
  for (const options of invalid) {
    expect(() => {
      const query = unsafe.object(Query, {
        fields: (f: any) => ({
          value: f.int({ args: { n: unsafe.arg(options) }, resolve: () => 1 }),
        }),
      });
      return unsafe.schema({ query, types: [] });
    }).toThrow();
  }
});

it('checks the exact ASCII name grammar at public ref and field boundaries', () => {
  const makeRef = t.objectRef<{}>() as (name: any) => { readonly name: string };
  const check = (name: string) => {
    const match = /^[_A-Za-z][_0-9A-Za-z]*/.exec(name);
    const valid = match?.[0] === name && !name.startsWith('__');
    if (valid) expect(makeRef(name).name).toBe(name);
    else expect(() => makeRef(name)).toThrow(TypeError);
  };
  for (let code = 0; code < 128; code++) {
    const character = String.fromCharCode(code);
    for (const name of [character, character + 'A', 'A' + character, 'A' + character + '0'])
      check(name);
  }
  for (const name of [
    '',
    '_',
    '__',
    '__x',
    '_x',
    'A0',
    'A\n',
    'A\r',
    'A\r\n',
    'A\u2028',
    'A\u2029',
    '\u00e9',
    '\u0100',
    '\ud800',
    '\udc00',
    'A\ud800',
    'A😀',
  ])
    check(name);
  for (const name of [null, undefined, 1, 1n, Symbol('name'), {}, Object('Name')])
    expect(() => makeRef(name as never)).toThrow(TypeError);
  for (const name of ['field\n', 'field\r', '0field', '__private', 'f-é']) {
    expect(() =>
      t.object(t.objectRef<{}>()('Query'), {
        fields: f => ({ [name]: f.string({ resolve: () => 'value' }) }),
      }),
    ).toThrow(TypeError);
  }
});

it('checks exact terminal ref identity through nested tuple expressions', () => {
  const unsafe = t as any;
  const Output = unsafe.objectRef()('WrappedOutput');
  const output = unsafe.nonNull([unsafe.nonNull(Output)]);
  const Substitute = unsafe.objectRef()('WrappedOutput');
  const substitute = unsafe.object(Substitute, { fields: (f: any) => ({ id: f.id() }) });
  const query = unsafe.object(unsafe.objectRef()('Query'), {
    fields: (f: any) => ({ values: f.field({ type: output, resolve: () => [] }) }),
  });
  expect(() => unsafe.schema({ query, types: [substitute] })).toThrow(
    'Types referenced but missing',
  );
});

it('rejects cyclic and malformed tuple expressions without recursive traversal', () => {
  const unsafe = t as any;
  const self: any[] = [];
  self[0] = self;
  const a: any[] = [],
    b: any[] = [];
  a[0] = b;
  b[0] = a;
  for (const type of [self, a, [a], [], [t.int, t.string], [null], [{}], [1]])
    expect(() => unsafe.nonNull(type)).toThrow(TypeError);
  expect(() => unsafe.nonNull(unsafe.nonNull(t.int))).toThrow('already non-null');
  expect(() =>
    unsafe.object(unsafe.objectRef()('Query'), {
      fields: (f: any) => ({ value: f.field({ type: self }) }),
    }),
  ).toThrow('cycle');
  let nested: any = t.int;
  for (let depth = 0; depth < 2000; depth++) nested = [nested];
  let supplied = unsafe.nonNull(nested).type;
  expect(supplied).toBe(nested);
  for (let depth = 0; depth < 2000; depth++) {
    expect(Array.isArray(supplied)).toBe(true);
    expect(Object.isFrozen(supplied)).toBe(false);
    supplied = supplied[0];
  }
  expect(supplied).toBe(t.int);
});

it('binds scalar shorthands directly while preserving override and resolver identity', () => {
  const unsafe = t as any;
  const Input = unsafe.inputRef()('ShorthandInput');
  const input = unsafe.input(Input, {
    fields: (f: any) => ({ value: f.string({ type: t.int, default: 'fallback' }) }),
  });
  const args = { n: unsafe.arg({ type: t.int, default: 2 }) };
  const resolve = (_: unknown, values: { n: number }) => String(values.n);
  const query = unsafe.object(unsafe.objectRef()('Query'), {
    fields: (f: any) => ({ value: f.string({ type: t.int, nonNull: true, args, resolve }) }),
  });
  expect(Object.isFrozen(args)).toBe(false);
  const bundle = unsafe.schema({ query, types: [input] });
  expect(bundle.plainResolvers['Query.value']).toBe(resolve);
  expect(validateSchema(bundle.schema)).toEqual([]);
  expect(bundle.schema.types.get('ShorthandInput').fieldMap.get('value').type.name).toBe('String');
  expect(execute({ ...bundle, document: parse('{value}') })).toEqual({ data: { value: '2' } });
});

it('merges recalled own-name fields before routing duplicate resolver coordinates', () => {
  const unsafe = t as any;
  const Query = unsafe.objectRef()('Query');
  const firstResolve = () => 'first',
    secondResolve = () => 'second';
  const first = unsafe.object(Query, {
    fields: (f: any) => ({ constructor: f.string({ resolve: firstResolve }) }),
  });
  const second = unsafe.object(Query, {
    fields: (f: any) => ({ toString: f.string({ resolve: secondResolve }) }),
  });
  const bundle = unsafe.schema({ query: first, types: [second] });
  expect(bundle.plainResolvers['Query.constructor']).toBe(firstResolve);
  expect(bundle.plainResolvers['Query.toString']).toBe(secondResolve);
  expect(execute({ ...bundle, document: parse('{constructor toString}') })).toEqual({
    data: { constructor: 'first', toString: 'second' },
  });
  const recalled = unsafe.object(first, {
    fields: (f: any) => ({ toString: f.string({ resolve: secondResolve }) }),
  });
  const repeated = unsafe.schema({ query: recalled, types: [first, recalled, first] });
  expect(execute({ ...repeated, document: parse('{constructor toString}') })).toEqual({
    data: { constructor: 'first', toString: 'second' },
  });
  const duplicate = unsafe.object(Query, {
    fields: (f: any) => ({ constructor: f.string({ resolve: secondResolve }) }),
  });
  expect(() => unsafe.schema({ query: first, types: [duplicate] })).toThrow(
    'Duplicate field Query.constructor',
  );
});

it.each(['input', 'interface', 'union'])(
  'checks exact missing %s dependencies while lowering',
  kind => {
    const unsafe = t as any;
    const Query = unsafe.objectRef()('Query');
    const Missing =
      kind === 'input'
        ? unsafe.inputRef()('MissingInput')
        : kind === 'interface'
          ? unsafe.interfaceRef()('MissingInterface')
          : unsafe.objectRef()('MissingMember');
    let query: any, types: any[];
    if (kind === 'input') {
      const Filter = unsafe.inputRef()('Filter');
      types = [
        unsafe.input(Filter, { fields: (f: any) => ({ child: f.field({ type: Missing }) }) }),
      ];
      query = unsafe.object(Query, {
        fields: (f: any) => ({ value: f.int({ args: { filter: unsafe.arg({ type: Filter }) } }) }),
      });
    } else if (kind === 'interface') {
      const User = unsafe.objectRef()('User');
      types = [
        unsafe.object(User, { interfaces: [Missing], fields: (f: any) => ({ id: f.id() }) }),
      ];
      query = unsafe.object(Query, { fields: (f: any) => ({ value: f.field({ type: User }) }) });
    } else {
      const Result = unsafe.unionRef()('Result');
      types = [unsafe.union(Result, { types: [Missing], resolveType: () => 'MissingMember' })];
      query = unsafe.object(Query, { fields: (f: any) => ({ value: f.field({ type: Result }) }) });
    }
    expect(() => unsafe.schema({ query, types })).toThrow(
      'Types referenced but missing from schema({ types }): ' + Missing.name,
    );
  },
);

it('deduplicates singleton bases through recall while preserving description and interface order', () => {
  type Model = { id: string; name: string; label: string };
  const User = t.objectRef<Model>()('RecallUser');
  const Node = t.interfaceRef<{ id: string }>()('RecallNode');
  const Named = t.interfaceRef<{ name: string }>()('RecallNamed');
  const node = t.interface(Node, {
    fields: f => ({ id: f.id({ nonNull: true }) }),
    resolveType: () => 'RecallUser',
  });
  const named = t.interface(Named, {
    fields: f => ({ name: f.string() }),
    resolveType: () => 'RecallUser',
  });
  const base = t.object(User, {
    description: 'first description',
    interfaces: [Node],
    fields: f => ({ id: f.id({ nonNull: true }) }),
  });
  const recalled = t.object(base, {
    description: 'later description',
    interfaces: [Named],
    fields: f => ({ name: f.string() }),
  });
  const independent = t.object(User, {
    description: 'independent description',
    interfaces: [Node],
    fields: f => ({ label: f.string() }),
  });
  const query = t.object(t.objectRef<{}>()('Query'), {
    fields: f => ({
      user: f.field({ type: User, resolve: () => ({ id: '1', name: 'Ada', label: 'author' }) }),
    }),
  });
  const bundle = t.schema({
    query,
    types: [base, base, recalled, independent, base, recalled, node, named],
  });
  const user = bundle.schema.types.get('RecallUser')!;
  expect(user.description?.value).toBe('first description');
  expect('interfaces' in user && user.interfaces).toEqual(['RecallNode', 'RecallNamed']);
  expect('fields' in user && user.fields.map(field => field.name)).toEqual(['id', 'name', 'label']);
  expect(validateSchema(bundle.schema)).toEqual([]);
  expect(execute({ ...bundle, document: parse('{user{id name label}}') })).toEqual({
    data: { user: { id: '1', name: 'Ada', label: 'author' } },
  });
});

it('preserves same-role subscription recall and rejects role changes before field callbacks', () => {
  const unsafe = t as any,
    Ref = unsafe.objectRef()('RecalledSubscription');
  const ordinary = unsafe.object(Ref, { fields: (f: any) => ({ value: f.int() }) });
  const field = (f: any) =>
    f.subscription(
      async function* () {
        yield 1;
      },
      { type: t.int, resolve: (value: number) => value },
    );
  const base = unsafe.subscription(Ref, { fields: (f: any) => ({ first: field(f) }) });
  const recalled = unsafe.subscription(base, { fields: (f: any) => ({ second: field(f) }) });
  const query = unsafe.object(unsafe.objectRef()('Query'), {
    fields: (f: any) => ({ value: f.int() }),
  });
  expect(() => unsafe.schema({ query, subscription: recalled, types: [base] })).not.toThrow();
  let calls = 0;
  expect(() =>
    unsafe.subscription(ordinary, {
      fields: () => {
        calls++;
        return {};
      },
    }),
  ).toThrow('definition roles');
  expect(() =>
    unsafe.object(base, {
      fields: () => {
        calls++;
        return {};
      },
    }),
  ).toThrow('definition roles');
  expect(calls).toBe(0);
});

const query = t.queryType(t.objectRef<{ x: number }>()('Query'), {
  fields: f => ({ x: f.int() }),
});

it('assembles repeated and independent fragments in first-seen order with bounded identity work', () => {
  const unsafe = t as any;
  const User = unsafe.objectRef()('User');
  for (const width of [4, 32, 128]) {
    const definitions = Array.from({ length: width }, (_, i) =>
      unsafe.object(User, { fields: (f: any) => ({ ['f' + i]: f.int() }) }),
    );
    const unique = new Set(definitions);
    const types = [...definitions, ...[...definitions].reverse(), ...definitions];
    const add = Set.prototype.add;
    let additions = 0;
    Set.prototype.add = function (value) {
      if (unique.has(value)) additions++;
      return add.call(this, value);
    };
    let bundle;
    try {
      bundle = unsafe.schema({ query, types });
    } finally {
      Set.prototype.add = add;
    }
    expect(additions).toBeGreaterThanOrEqual(width);
    expect(additions).toBeLessThanOrEqual(types.length);
    expect(bundle.schema.types.get('User').fields.map((field: any) => field.name)).toEqual(
      definitions.map((_, i) => 'f' + i),
    );
    const conflict = unsafe.object(unsafe.objectRef()('User'), {
      fields: (f: any) => ({ more: f.int() }),
    });
    expect(() => unsafe.schema({ query, types: [...types, conflict] })).toThrow(
      'Conflicting refs for type User',
    );
  }
});

it('does not mutate a shared prefix when combining independently recalled fragments', () => {
  const unsafe = t as any;
  const base = unsafe.object(unsafe.objectRef()('User'), {
    fields: (f: any) => ({ value: f.int() }),
  });
  const left = unsafe.object(base, { fields: (f: any) => ({ left: f.int() }) });
  const right = unsafe.object(base, { fields: (f: any) => ({ right: f.int() }) });
  const names = (...types: any[]) =>
    unsafe
      .schema({ query, types })
      .schema.types.get('User')
      .fields.map((f: any) => f.name);
  expect(names(right, base, left, right)).toEqual(['value', 'right', 'left']);
  expect(names(left, right, base)).toEqual(['value', 'left', 'right']);
  expect(names(base)).toEqual(['value']);
  expect(names(right)).toEqual(['value', 'right']);
});

it('checks dense and branching builder ancestry and retains the first failure', () => {
  const unsafe = t as any;
  const refs = Array.from({ length: 64 }, (_, i) => unsafe.interfaceRef()('I' + i));
  const define = (i: number, interfaces: any[]) =>
    unsafe.interface(refs[i], {
      interfaces,
      fields: (f: any) => ({ a: f.int() }),
      resolveType: () => 'User',
    });
  const types = refs.map((_, i) => define(i, refs.slice(0, i)));
  const user = (interfaces: any[]) =>
    unsafe.object(unsafe.objectRef()('User'), {
      interfaces,
      fields: (f: any) => ({ a: f.int() }),
    });
  expect(() =>
    unsafe.schema({ query, types: [user([...refs].reverse()), ...types] }),
  ).not.toThrow();
  expect(() => unsafe.schema({ query, types: [user([refs[63], refs[1]]), ...types] })).toThrow(
    'Invalid GraphQL schema: User must also implement I0.',
  );
  const branches = [
    define(0, []),
    define(1, []),
    define(2, [refs[1], refs[0]]),
    define(3, [refs[0]]),
  ];
  expect(() =>
    unsafe.schema({ query, types: [user(refs.slice(0, 4)), ...branches] }),
  ).not.toThrow();
  expect(() => unsafe.schema({ query, types: [user([refs[2], refs[3]]), ...branches] })).toThrow(
    'Invalid GraphQL schema: User must also implement I1.',
  );
  expect(() =>
    unsafe.schema({ query, types: [define(0, [refs[1]]), define(1, [refs[0]])] }),
  ).toThrow('Invalid GraphQL schema: Interface inheritance contains a cycle at I1.');
});
