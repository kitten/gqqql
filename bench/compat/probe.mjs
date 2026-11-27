import assert from 'node:assert/strict';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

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

const packages = ['graphql-yoga', '@envelop/core', '@apollo/server'];
const seen = new Set();
function check(name, resolveFrom) {
  const paths = createRequire(resolveFrom).resolve.paths(name);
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
const required = ['buildSchema', 'execute', 'GraphQLError', 'parse', 'validate'];
const missing = required.filter(name => !(name in graphql));

async function probe(name, run) {
  try {
    await run();
    console.log(name + ' passed');
  } catch (error) {
    console.error(name + ' failed:', error);
    process.exitCode = 1;
  }
}

await probe('GraphQL Tools document compaction contract', () => {
  const source = 'query Greeting { # ignored\n greeting, __typename }';
  assert.equal(graphql.stripIgnoredCharacters(source), 'query Greeting{greeting __typename}');
});

await probe('Yoga Fetch introspection with its default engine', async () => {
  const { createYoga } = await import('graphql-yoga');
  const schema = graphql.buildSchema('type Query { greeting: String }');
  const yoga = createYoga({ schema, logging: false });
  const response = await yoga.fetch('http://yoga/graphql', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      query: '{ __typename __schema { queryType { name } } __type(name: "Query") { fields { name } } }',
    }),
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { data: {
    __typename: 'Query',
    __schema: { queryType: { name: 'Query' } },
    __type: { fields: [{ name: 'greeting' }] },
  } });
  const introspection = await yoga.fetch('http://yoga/graphql', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ query: graphql.getIntrospectionQuery() }),
  });
  const result = await introspection.json();
  assert.equal(result.errors, undefined);
  const clientSchema = graphql.buildClientSchema(result.data);
  assert.equal(clientSchema.getQueryType().name, 'Query');
  assert.equal(graphql.printSchema(clientSchema), graphql.printSchema(schema));
});
await probe('Envelop useEngine and useMaskedErrors', async () => {
  const { createDefaultMaskError, envelop, useEngine, useMaskedErrors, usePayloadFormatter } = await import('@envelop/core');
  assert.equal(missing.length, 0, 'Missing Envelop workload exports: ' + missing.join(', '));
  const schema = graphql.buildSchema('type Query { greeting: String }');
  const mask = createDefaultMaskError(false);
  const engine = envelop({
    plugins: [useEngine(graphql), useMaskedErrors({
      maskError(error, message) {
        assert(error instanceof graphql.GraphQLError);
        return mask(error, message);
      },
    }), usePayloadFormatter(result => ({ ...result, extensions: { formatted: true } }))],
  })({});
  const document = engine.parse('{ greeting }');
  assert.deepEqual(engine.validate(schema, document), []);
  const result = await engine.execute({
    schema, document,
    rootValue: { greeting() { throw new Error('private message'); } },
  });
  assert.equal(result.data?.greeting, null);
  assert.equal(result.errors?.[0]?.message, 'Unexpected error.');
  assert.deepEqual(result.extensions, { formatted: true });
  assert.deepEqual(result.errors[0].toJSON(), { message: 'Unexpected error.', extensions: undefined });

  const invalid = await engine.execute({
    schema: graphql.buildSchema('type Query { required: String! }'),
    document: engine.parse('{ required }'),
    rootValue: { required: null },
  });
  assert.equal(invalid.errors?.[0]?.message, 'Unexpected error.');
});
await probe('Apollo executeOperation', async () => {
  const { ApolloServer } = await import('@apollo/server');
  const server = new ApolloServer({
    typeDefs: 'type Query { greeting: String! }',
    resolvers: { Query: { greeting: () => 'Hello' } },
  });
  try {
    const { body } = await server.executeOperation({ query: '{ greeting }' });
    assert.equal(body.kind, 'single');
    assert.deepEqual(JSON.parse(JSON.stringify(body.singleResult)), { data: { greeting: 'Hello' } });
  } finally {
    await server.stop();
  }
});
