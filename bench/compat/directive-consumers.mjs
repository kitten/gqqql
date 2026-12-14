import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { ApolloServer } from '@apollo/server';
import { useEngine } from '@envelop/core';
import { useExtendedValidation, OneOfInputObjectsRule, ONE_OF_DIRECTIVE_SDL } from '@envelop/extended-validation';
import { useResponseCache } from '@envelop/response-cache';
import { getDirectiveExtensions, getDirectives, printSchemaWithDirectives } from '@graphql-tools/utils';
import { useApolloUsageReport } from '@graphql-yoga/plugin-apollo-usage-report';
import * as graphql from 'graphql';
import { createYoga } from 'graphql-yoga';

function nativeSchema(sdl) {
  const require = createRequire(import.meta.url);
  const runtime = require('@gqqql/runtime').createGraphQL();
  const { profileSchemaFromNativeTypes } = require('@gqqql/schema/internal');
  const base = profileSchemaFromNativeTypes({ roots: { query: 'Query' }, types: [] }, runtime.features);
  const native = runtime.extendSchema(base, sdl);
  assert.equal('source' in native, false);
  assert.deepEqual(runtime.validateSchema(native), []);
  return graphql.wrapSchema(native);
}

export function* directiveConsumers(shim) {
  for (const build of shim ? [graphql.buildSchema, nativeSchema] : [graphql.buildSchema]) {
    for (const check of [apolloPolicy, responseCache, oneOf, usageReport, directiveHelpers, mercuriusConfig]) {
      yield [check.name + ' (' + build.name + ')', () => check(build)];
    }
  }
}

const policy = `
  directive @cacheControl(maxAge: Int, scope: Scope, inheritMaxAge: Boolean) repeatable on OBJECT | FIELD_DEFINITION
  enum Scope { PUBLIC PRIVATE }
  type Query {
    item: Item
    other: Other
    personal: Int @cacheControl(maxAge: 10, scope: PRIVATE)
    explicit: Int
  }
  type Item @cacheControl(maxAge: 60) {
    number: Int
    fresh: Int @cacheControl(maxAge: 0)
    child: Child @cacheControl(inheritMaxAge: true)
    reset: Child @cacheControl(inheritMaxAge: false)
  }
  type Child { number: Int }
  type Other { number: Int }
`;

function policySchema(build) {
  let schema = build(policy);
  for (const age of [20, 5]) {
    schema = graphql.extendSchema(schema, graphql.parse(`
      extend type Item @cacheControl(maxAge: ${age})
      extend type Other @cacheControl(maxAge: ${age})
    `));
  }
  const fields = schema.getQueryType().getFields();
  let count = 0;
  for (const name of ['item', 'other']) {
    fields[name].resolve = () => ({ number: ++count, fresh: count, child: { number: 1 }, reset: { number: 1 } });
  }
  for (const name of ['personal', 'explicit']) fields[name].resolve = () => ++count;
  return schema;
}

async function apolloPolicy(build) {
  const server = new ApolloServer({ schema: policySchema(build) });
  try {
    for (const [query, header] of [
      ['{ item { number } }', 'max-age=60, public'],
      ['{ other { number } }', 'max-age=20, public'],
      ['{ item { child { number } } }', 'max-age=60, public'],
      ['{ item { reset { number } } }', 'no-store'],
      ['{ personal }', 'max-age=10, private'],
      ['{ item { fresh } }', 'no-store'],
    ]) {
      const result = await server.executeOperation({ query });
      assert.equal(result.body.singleResult.errors, undefined);
      assert.equal(result.http.headers.get('cache-control'), header, query);
    }
  } finally {
    await server.stop();
  }
}

async function request(yoga, query, variables, session) {
  const response = await yoga.fetch('http://localhost/graphql', {
    method: 'POST', headers: { 'content-type': 'application/json', ...(session && { 'x-session': session }) },
    body: JSON.stringify({ query, variables }),
  });
  return response.json();
}

async function responseCache(build) {
  const plugin = useResponseCache({
    session: context => context.request.headers.get('x-session'),
    includeExtensionMetadata: true,
    ttlPerSchemaCoordinate: { 'Query.explicit': 0 },
    scopePerSchemaCoordinate: { 'Query.other': 'PRIVATE' },
  });
  const yoga = createYoga({ schema: policySchema(build), logging: false, plugins: [useEngine(graphql), plugin] });
  async function read(query, session) {
    const result = await request(yoga, query, undefined, session);
    assert.equal(result.errors, undefined);
    return [result.data, result.extensions.responseCache];
  }
  const query = '{ item { number } }';
  const [first, metadata] = await read(query);
  assert.deepEqual(metadata, { hit: false, didCache: true, ttl: 5000 });
  assert.deepEqual(await read(query), [first, { hit: true }]);
  for (const uncached of ['{ item { fresh } }', '{ personal }', '{ explicit }', '{ other { number } }']) {
    const [a, meta] = await read(uncached);
    assert.deepEqual(meta, { hit: false, didCache: false });
    assert.notDeepEqual((await read(uncached))[0], a);
  }
  const [a, privateMeta] = await read('{ personal }', 'a');
  assert.deepEqual(privateMeta, { hit: false, didCache: true, ttl: 10000 });
  assert.notDeepEqual((await read('{ personal }', 'b'))[0], a);
  assert.deepEqual(await read('{ personal }', 'a'), [a, { hit: true }]);
}

async function oneOf(build) {
  for (const marker of ['@oneOf', '']) {
    const schema = build(`
      ${ONE_OF_DIRECTIVE_SDL}
      input Choice ${marker} { left: Int, right: Int }
      input Options { choices: [Choice!]! }
      type Query { choose(options: Options, other: Int): Int ${marker} }
    `);
    const field = schema.getQueryType().getFields().choose;
    if (!marker) {
      field.extensions.oneOf = true;
      schema.getType('Choice').extensions.oneOf = true;
    }
    field.resolve = () => 42;
    let rejections = 0;
    const validation = useExtendedValidation({
      rules: [OneOfInputObjectsRule],
      onValidationFailed() { rejections++; },
    });
    const yoga = createYoga({
      schema, logging: false, maskedErrors: false,
      plugins: [useEngine(graphql), validation],
    });
    const doc = 'query Choose($options: Options, $other: Int) { choose(options: $options, other: $other) }';
    const options = { choices: [{ left: 1 }] };
    assert.deepEqual(await request(yoga, doc, { options }), { data: { choose: 42 } });
    const fieldError = await request(yoga, doc, { options, other: 2 });
    assert.match(fieldError.errors[0].message, /Exactly one key must be specified for input for field/);
    const nestedError = await request(yoga, doc, { options: { choices: [{ left: 1, right: 2 }] } });
    assert.match(nestedError.errors[0].message, /OneOf Input Object "Choice" must specify exactly one key/);
    assert.deepEqual(await request(yoga, doc, { other: 3 }), { data: { choose: 42 } });
    assert.equal(rejections, 2);
  }
}

const tags = `
  scalar Token
  directive @tag(value: Token, priority: Int = 3) repeatable on SCHEMA | OBJECT | FIELD_DEFINITION
  extend schema @tag(value: ROOT)
  type Query @tag(value: RAW) @tag(value: "RAW") {
    value: Int @tag(value: FIRST) @tag(value: SECOND, priority: 1)
  }
`;

async function usageReport(build) {
  const schema = build(tags);
  const next = graphql.extendSchema(schema, graphql.parse('extend type Query @tag(value: NEW)'));
  const ids = [];
  let replace;
  const yoga = createYoga({
    schema, logging: false, plugins: [
      { onPluginInit({ setSchema }) { replace = setSchema; } },
      useApolloUsageReport({
        apiKey: 'fixture', graphRef: 'fixture@local',
        reporter: () => ({ async addTrace(id) { ids.push(id); }, async flush() {} }),
      }),
    ],
  });
  for (const current of [schema, next]) {
    if (current === next) replace(next);
    const printed = `schema @tag(value: ROOT) {
  query: Query
}

directive @tag(value: Token, priority: Int = 3) repeatable on SCHEMA | OBJECT | FIELD_DEFINITION

scalar Token

type Query @tag(value: RAW) @tag(value: "RAW")${current === next ? ' @tag(value: NEW)' : ''} {
  value: Int @tag(value: FIRST) @tag(value: SECOND, priority: 1)
}`;
    assert.equal(printSchemaWithDirectives(current), printed);
    assert.deepEqual(await request(yoga, '{ value }'), { data: { value: null } });
    assert.equal(ids.at(-1), createHash('sha256').update(printed).digest('hex'));
  }
  assert.equal(ids.length, 2);
  assert.notEqual(ids[0], ids[1]);
}

function directiveHelpers(build) {
  const schema = build(tags);
  const field = schema.getQueryType().getFields().value;
  const overlay = [{ value: 'FIRST', priority: 3 }, { value: 'EXTRA', priority: 4 }];
  field.extensions.directives = { tag: overlay };
  const expected = [...overlay, { value: 'SECOND', priority: 1 }];
  const { tag } = getDirectiveExtensions(field, schema);
  assert.deepEqual(tag.map(args => ({ ...args })), expected);
  assert.deepEqual(getDirectives(schema, field).map(({ name, args }) => [name, { ...args }]),
    expected.map(args => ['tag', args]));
}

async function mercuriusConfig(build) {
  const { default: fastify } = await import('fastify');
  const { default: mercurius } = await import('mercurius');
  const server = fastify();
  const original = build(tags);
  original.getQueryType().getFields().value.resolve = () => 7;
  const config = original.toConfig();
  const defer = new graphql.GraphQLDirective({
    name: 'defer', locations: ['FRAGMENT_SPREAD', 'INLINE_FRAGMENT'],
    args: { if: { type: graphql.GraphQLBoolean, defaultValue: true }, label: { type: graphql.GraphQLString } },
  });
  const schema = new graphql.GraphQLSchema({ ...config, directives: [...config.directives, defer] });
  try {
    // NOTE(@kitten): Mercurius requires the legacy incremental executor for its multipart transport.
    await server.register(mercurius, { schema, jit: 0, defer: typeof graphql.legacyExecuteIncrementally === 'function' });
    await server.graphql.extendSchema('extend type Query { added: Int }');
    server.graphql.defineResolvers({ Query: { added: () => 11 } });
    assert.equal(server.graphql.schema.getDirective('defer').name, 'defer');
    assert.match(printSchemaWithDirectives(server.graphql.schema), /schema @tag\(value: ROOT\)/);
    const result = await server.graphql('{ value added }');
    assert.equal(result.errors, undefined);
    assert.deepEqual({ ...result.data }, { value: 7, added: 11 });
  } finally {
    await server.close();
  }
}
