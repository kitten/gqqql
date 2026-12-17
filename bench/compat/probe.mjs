import assert from 'node:assert/strict';
import { directiveConsumers } from './directive-consumers.mjs';
import { checkGraphQLHTTP, checkGraphQLTools, checkGraphQLWS, checkMercurius } from './extra-consumers.mjs';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { checkApollo, checkApolloOptions, checkEnvelop, checkYoga } from './server-requests.mjs';

const require = createRequire(import.meta.url);
const expected = process.argv[2] === 'shim' ? '@gqqql/graphql-js' : 'graphql';

function manifestFor(entry, name) {
  for (let directory = dirname(entry); directory !== dirname(directory); directory = dirname(directory)) {
    try {
      const manifest = JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8'));
      if (manifest.name === name) return { manifest, directory };
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  throw new Error('Could not find package manifest for ' + name);
}

const graphqlURL = import.meta.resolve('graphql');
const graphqlCJS = require.resolve('graphql');
const { manifest, directory } = manifestFor(fileURLToPath(graphqlURL), expected);
assert.equal(manifestFor(graphqlCJS, expected).directory, directory);
console.log('Resolved GraphQL:', manifest.name + '@' + manifest.version);

const packages = [
  'graphql-yoga', '@envelop/core', '@apollo/server', '@graphql-tools/schema', 'graphql-http', 'graphql-ws', 'mercurius',
  '@envelop/extended-validation', '@envelop/response-cache', '@graphql-yoga/plugin-apollo-usage-report', '@graphql-tools/utils',
];
const seen = new Set();
function check(name, resolveFrom) {
  const paths = createRequire(resolveFrom).resolve.paths(name + "/package.json");
  const linked = paths?.map(path => join(path, name, 'package.json')).find(existsSync);
  assert(linked, 'Missing installed dependency ' + name);
  const entry = realpathSync(linked);
  if (seen.has(entry)) return;
  seen.add(entry);
  const pkg = JSON.parse(readFileSync(entry, 'utf8'));
  const parent = pathToFileURL(entry);
  const dependencies = pkg.dependencies ?? {};
  if (pkg.peerDependencies?.graphql || dependencies.graphql) {
    assert.equal(import.meta.resolve('graphql', parent), graphqlURL, name + ' ESM resolution');
    assert.equal(createRequire(parent).resolve('graphql'), graphqlCJS, name + ' CJS resolution');
    console.log(name + '@' + pkg.version + ' shares GraphQL (peer ' + pkg.peerDependencies?.graphql + ')');
  }
  for (const dependency of Object.keys(dependencies)) {
    if (dependency !== 'graphql') check(dependency, parent);
  }
}
for (const name of packages) check(name, import.meta.url);

const graphql = await import('graphql');
if (expected === '@gqqql/graphql-js') {
  const commonJS = require('graphql');
  assert.equal(graphql.GraphQLError, commonJS.GraphQLError);
  assert.equal(graphql.GraphQLSchema, commonJS.GraphQLSchema);
  assert.equal((await import('graphql/language/lexer.js')).Lexer, graphql.Lexer);
  assert.equal(require('graphql/language/lexer').Lexer, graphql.Lexer);
  assert.equal((await import('graphql/execution')).execute, graphql.execute);
  assert.equal(require('graphql/execution').defaultFieldResolver, graphql.defaultFieldResolver);
}
async function probe(name, run) {
  try {
    await run();
    console.log(name + ' passed');
  } catch (error) {
    console.error(name + ' failed:', error);
    process.exitCode = 1;
  }
}

await probe('Leaf assertions and required input fields', async () => {
  const { GraphQLInt, GraphQLList, GraphQLNonNull, GraphQLEnumType, GraphQLInputObjectType } = graphql;
  const choice = new GraphQLEnumType({ name: 'Choice', values: { YES: {} } });
  const type = new GraphQLNonNull(GraphQLInt);
  const list = new GraphQLList(type);
  const fields = new GraphQLInputObjectType({
    name: 'Filter',
    fields: {
      required: { type },
      outer: { type: new GraphQLNonNull(list) },
      optional: { type: list },
      literal: { type, default: { literal: graphql.parseConstValue('0') } },
      value: { type, default: { value: 0 } },
      zero: { type, defaultValue: 0 },
      flag: { type: new GraphQLNonNull(graphql.GraphQLBoolean), defaultValue: false },
      empty: { type, defaultValue: null },
    },
  }).getFields();
  const paths = expected === 'graphql' ? ['graphql'] : [
    'graphql', 'graphql/index', 'graphql/index.js', 'graphql/type', 'graphql/type.js',
    'graphql/type/index', 'graphql/type/index.js', 'graphql/type/definition', 'graphql/type/definition.js',
  ];
  for (const path of paths) {
    for (const api of [await import(path), require(path)]) {
      if (expected !== 'graphql') {
        assert.equal(api.assertLeafType, graphql.assertLeafType);
        assert.equal(api.isRequiredInputField, graphql.isRequiredInputField);
      }
      for (const leaf of [GraphQLInt, choice]) assert.equal(api.assertLeafType(leaf), leaf);
      for (const other of [list, type, null]) assert.throws(() => api.assertLeafType(other), /leaf type/);
      for (const [name, field] of Object.entries(fields)) {
        assert.equal(api.isRequiredInputField(field), name === 'required' || name === 'outer', name);
      }
    }
  }
});

await probe('Object checks after abstract resolution', () => {
  const schema = graphql.buildSchema('type Query { item: Item } union Item = Row type Row { value: String }');
  schema.getType('Row').isTypeOf = (row, context) => row.owner === context.user;
  const result = graphql.executeSync({
    schema,
    document: graphql.parse('{ item { ... on Row { value } } }'),
    contextValue: { user: 'reader' },
    rootValue: { item: { __typename: 'Row', owner: 'other', value: 'private' } },
  });
  assert.equal(result.data.item, null);
  assert.deepEqual(result.errors.map(error => error.path), [['item']]);
});

await probe('Returned errors in a projected object list', async () => {
  const schema = graphql.buildSchema('type Query { rows: [Row] } type Row { message: String }');
  const denied = new Error('denied');
  const result = await graphql.execute({
    schema, document: graphql.parse('{ items: rows { message } }'),
    rootValue: { rows: [{ message: 'kept' }, denied] },
  });
  assert.deepEqual(JSON.parse(JSON.stringify(result.data)), { items: [{ message: 'kept' }, null] });
  assert.equal(result.errors.length, 1);
  assert.equal(result.errors[0].message, 'denied');
  assert.deepEqual(result.errors[0].path, ['items', 1]);
  assert.equal(result.errors[0].originalError, denied);
});

if (expected === '@gqqql/graphql-js') {
  await probe('Workspace runtime profile at the shim boundary', async () => {
    const esm = await import('@gqqql/runtime');
    const cjs = require('@gqqql/runtime');
    const sdl = 'type Query { numbers: [Int!]! item(n: Int!): Int! }';
    const stream = graphql.parse('{ numbers @stream(initialCount: 1) }');
    for (const runtime of [esm, cjs]) {
      const off = runtime.createGraphQL({ features: { oneOf: false } });
      const schema = graphql.wrapSchema(off.schemaFromSDL(sdl));
      const result = await graphql.experimentalExecuteIncrementally({
        schema, document: stream, rootValue: { numbers: [1, 2] },
      });
      assert.match(result.errors[0].message, /disabled/);
      const sorted = await graphql.experimentalExecuteIncrementally({
        schema: graphql.lexicographicSortSchema(schema), document: stream, rootValue: { numbers: [1, 2] },
      });
      assert.match(sorted.errors[0].message, /disabled/);
      const on = runtime.createGraphQL({ features: { fragmentArguments: true, incrementalDelivery: true } });
      const enabled = graphql.wrapSchema(on.schemaFromSDL(sdl));
      const invalid = graphql.parse('{ item(n: 1) @stream }');
      const unbound = graphql.buildSchema('directive @stream(initialCount: Int = 0) on FIELD ' + sdl);
      for (const target of [enabled, unbound]) {
        assert.match(graphql.validate(target, invalid)[0].message, /list field/);
        assert.deepEqual(graphql.validate(target, stream), []);
      }
      const fragment = '{ ...F(n: 3) } fragment F($n: Int!) on Query { item(n: $n) }';
      const query = await graphql.graphql({ schema: enabled, source: fragment, rootValue: { item: ({ n }) => n } });
      assert.equal(JSON.stringify(query), '{"data":{"item":3}}');
      const staged = await graphql.experimentalExecuteIncrementally({
        schema: enabled, document: stream, rootValue: { numbers: [1, 2] },
      });
      assert.equal(JSON.stringify(staged.initialResult.data), '{"numbers":[1]}');
      await staged.subsequentResults.return?.();
    }
  });
}

if (expected === '@gqqql/graphql-js') {
  await probe('Apollo options, custom validation and scalar errors', checkApolloOptions);
}

await probe('GraphQL Tools document compaction contract', () => {
  const source = 'query Greeting { # ignored\n greeting, __typename }';
  assert.equal(graphql.stripIgnoredCharacters(source), 'query Greeting{greeting __typename}');
});

for (const [name, run] of directiveConsumers(expected === '@gqqql/graphql-js')) await probe(name, run);

await probe('Yoga HTTP queries, mutations, masking, introspection, subscriptions and incremental delivery', checkYoga);
await probe('Envelop HTTP engine, masking, formatting and streaming', checkEnvelop);
await probe('Apollo HTTP queries, mutations, masking and introspection', checkApollo);

await probe('GraphQL Tools executable schema over HTTP', checkGraphQLTools);
await probe('graphql-http HTTP queries, mutations, errors and introspection', checkGraphQLHTTP);
await probe('graphql-ws queries, mutations, errors and completed subscriptions', checkGraphQLWS);
await probe('Mercurius HTTP operations, errors, introspection and WebSocket subscription', checkMercurius);
