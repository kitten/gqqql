import { expect, test } from 'vitest';
import * as shim from '../index';
import * as stock from 'graphql';

// @ref LLP 0011#shapes-at-the-boundary-decided
type Library = typeof stock | typeof shim;

const denied = new Error('denied');

function build(library: Library, calls: string[]) {
  const {
    GraphQLEnumType, GraphQLInterfaceType, GraphQLList, GraphQLNonNull, GraphQLObjectType, GraphQLScalarType,
    GraphQLSchema, GraphQLString, GraphQLUnionType,
  } = library as typeof stock;
  const child = (name: string) => ({ type: GraphQLString, resolve: () => {
    calls.push(name);
    return 'ran';
  } });
  const Node = new GraphQLInterfaceType({ name: 'Node', fields: { message: { type: GraphQLString } }, resolveType: () => 'Thing' });
  const Thing = new GraphQLObjectType({
    name: 'Thing', interfaces: [Node],
    fields: { message: { type: GraphQLString }, name: { type: GraphQLString }, child: child('Thing.child') },
  });
  const Checked = new GraphQLObjectType({
    name: 'Checked', isTypeOf: () => true, fields: { message: { type: GraphQLString }, child: child('Checked.child') },
  });
  const Either = new GraphQLUnionType({ name: 'Either', types: [Thing, Checked], resolveType: () => 'Thing' });
  const Color = new GraphQLEnumType({ name: 'Color', values: { RED: { value: 1 } } });
  const Any = new GraphQLScalarType({ name: 'Any', serialize: value => ({ ...value as object }) });
  const returns = <T>(type: T) => ({ type, resolve: () => denied });
  const Query = new GraphQLObjectType({ name: 'Query', fields: {
    object: returns(Thing),
    promised: { type: Thing, resolve: () => Promise.resolve(denied) },
    required: returns(new GraphQLNonNull(Thing)),
    property: { type: Thing },
    properties: { type: new GraphQLList(Thing) },
    list: { type: new GraphQLList(Thing), resolve: () => [{ name: 'kept' }, denied, Promise.resolve(denied)] },
    requiredItems: { type: new GraphQLList(new GraphQLNonNull(Thing)), resolve: () => [{ name: 'kept' }, denied] },
    wholeList: returns(new GraphQLList(Thing)),
    node: returns(Node),
    either: returns(Either),
    checked: returns(Checked),
    color: returns(Color),
    any: returns(Any),
    text: returns(GraphQLString),
    ok: { type: GraphQLString, resolve: () => 'ok' },
  } });
  const Mutation = new GraphQLObjectType({ name: 'Mutation', fields: {
    guarded: returns(Thing),
    after: child('Mutation.after'),
  } });
  const Subscription = new GraphQLObjectType({ name: 'Subscription', fields: {
    source: { type: Thing, subscribe: () => denied },
    event: { type: Thing, subscribe: async function* () { yield { event: denied }; } },
    resolved: { type: Thing, subscribe: async function* () { yield {}; }, resolve: () => denied },
  } });
  return new GraphQLSchema({ query: Query, mutation: Mutation, subscription: Subscription });
}

const root = { property: denied, properties: [{ name: 'kept' }, denied] };

interface Outcome {
  readonly data: unknown;
  readonly errors: unknown;
  readonly calls: readonly string[];
}

async function run(library: Library, source: string): Promise<Outcome & { readonly result: stock.ExecutionResult }> {
  const calls: string[] = [];
  const execute = library.execute as typeof stock.execute;
  const result = await execute({ schema: build(library, calls) as stock.GraphQLSchema, document: library.parse(source) as stock.DocumentNode, rootValue: root });
  return { result, calls, data: result.data, errors: result.errors?.map(error => ({ message: error.message, path: error.path })) };
}

test.each([
  '{ object { message name child } ok }',
  '{ promised { message child } ok }',
  '{ required { message child } ok }',
  '{ property { message name child } ok }',
  '{ properties { message name } ok }',
  '{ list { message name child } }',
  '{ requiredItems { message name } ok }',
  '{ wholeList { message } ok }',
  '{ node { message ... on Thing { name child } } }',
  '{ either { ... on Thing { message child } ... on Checked { message child } } }',
  '{ checked { message child } }',
  '{ color any text ok }',
  'mutation { guarded { message child } after }',
])('treats a returned Error as a field error in %s', async source => {
  const expected = await run(stock, source);
  const actual = await run(shim, source);
  expect(expected.errors).not.toBeUndefined();
  expect({ data: actual.data, errors: actual.errors, calls: actual.calls })
    .toEqual({ data: expected.data, errors: expected.errors, calls: expected.calls });
  expect(JSON.stringify(actual.data)).not.toContain('denied');
  for (const error of actual.result.errors!) expect(error.originalError).toBe(denied);
});

test('treats returned Errors as subscription source and event field errors', async () => {
  for (const source of ['subscription { source { message } }', 'subscription { event { message } }', 'subscription { resolved { message } }']) {
    const outcomes: unknown[] = [];
    for (const library of [stock, shim] as const) {
      const subscribe = library.subscribe as typeof stock.subscribe;
      const result = await subscribe({ schema: build(library, []) as stock.GraphQLSchema, document: library.parse(source) as stock.DocumentNode });
      const first = Symbol.asyncIterator in result ? (await result.next()).value as stock.ExecutionResult : result;
      if (Symbol.asyncIterator in result) await result.return?.(undefined);
      outcomes.push({ data: first.data, errors: first.errors?.map(error => error.message) });
    }
    expect(outcomes[1]).toEqual(outcomes[0]);
    expect(outcomes[1]).toMatchObject({ errors: ['denied'] });
  }
});

test('treats returned Errors as field errors in deferred and streamed work', async () => {
  for (const source of ['{ ok ... @defer { object { message child } } }', '{ list @stream(initialCount: 0) { message name child } }']) {
    const calls: string[] = [];
    const schema = build(shim, calls) as unknown as shim.GraphQLSchema;
    const deferred = source.includes('@defer');
    const result = await shim.experimentalExecuteIncrementally({ schema, document: shim.parse(source) });
    if (!('initialResult' in result)) throw new Error('Expected incremental delivery.');
    const payloads: unknown[] = [result.initialResult];
    for await (const payload of result.subsequentResults) payloads.push(payload);
    const text = JSON.stringify(payloads);
    expect(text.match(/"message":"denied"/g)).toHaveLength(deferred ? 1 : 2);
    expect(calls).toEqual(deferred ? [] : ['Thing.child']);
    expect(text).not.toContain('"name":"Error"');
  }
});
