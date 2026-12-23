import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { ApolloServer } from '@apollo/server';
import { startStandaloneServer } from '@apollo/server/standalone';
import { createDefaultMaskError, useEngine, useMaskedErrors, usePayloadFormatter } from '@envelop/core';
import * as graphql from 'graphql';
import { createYoga } from 'graphql-yoga';

const jsonType = 'application/graphql-response+json';
const sseType = 'text/event-stream';
const multipartType = 'multipart/mixed; incrementalSpec=v0.2';
const hidden = 'private resolver detail';
const operations = `
  type Query {
    total: Int!
    sample: Sample!
    samples: [Sample!]!
    denied: String
    secret: String
  }
  type Mutation { add(by: Int!): Int! }
  type Subscription { changes: Int! }
  type Sample { name: String!, detail: String! }
`;
const incrementalDirectives = `
  directive @defer(if: Boolean = true, label: String) on FRAGMENT_SPREAD | INLINE_FRAGMENT
  directive @stream(if: Boolean = true, label: String, initialCount: Int = 0) on FIELD
`;

function fixture(incremental) {
  const schema = graphql.buildSchema(operations + (incremental ? incrementalDirectives : ''));
  const query = schema.getQueryType().getFields();
  let total = 0;
  let closed = false;
  const paths = [];
  query.total.resolve = () => total;
  query.sample.resolve = () => ({ name: 'sample', detail: 'detail' });
  query.samples.resolve = () => [
    { name: 'first', detail: 'first detail' },
    { name: 'second', detail: 'second detail' },
  ];
  query.denied.resolve = () => {
    throw new graphql.GraphQLError('Access denied', { extensions: { code: 'DENIED' } });
  };
  query.secret.resolve = () => { throw new Error(hidden); };
  schema.getType('Sample').getFields().name.resolve = (sample, _args, _context, info) => {
    paths.push(info.path);
    return sample.name;
  };
  schema.getMutationType().getFields().add.resolve = (_source, args) => (total += args.by);
  schema.getSubscriptionType().getFields().changes.subscribe = async function* () {
    try {
      yield { changes: 3 };
      yield { changes: 4 };
    } finally {
      closed = true;
    }
  };
  return { schema, paths, subscriptionClosed: () => closed };
}

function request(url, query, variables, accept = jsonType) {
  return fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept },
    body: JSON.stringify({ query, variables }),
    signal: AbortSignal.timeout(10_000),
  });
}

async function json(response) {
  assert.match(response.headers.get('content-type') ?? '', /^application\/(?:graphql-response\+)?json\b/);
  return response.json();
}

async function checkRequests(url, state, { formatted = false, variableErrorCode } = {}) {
  const get = new URL(url);
  get.searchParams.set('query', '{ renamed: sample { label: name } total }');
  const response = await fetch(get, {
    headers: { accept: jsonType, 'apollo-require-preflight': 'true' },
    signal: AbortSignal.timeout(10_000),
  });
  const query = await json(response);
  assert.equal(response.status, 200, JSON.stringify(query));
  assert.deepEqual(query.data, { renamed: { label: 'sample' }, total: 0 });
  assert.equal(query.errors, undefined);
  if (formatted) assert.equal(query.extensions?.formatted, true);
  assert.deepEqual(state.paths.shift(), {
    key: 'label', typename: 'Sample',
    prev: { key: 'renamed', typename: 'Query', prev: undefined },
  });

  const mutation = await request(url, 'mutation Add($value: Int!) { add(by: $value) }', { value: 3 });
  assert.equal(mutation.status, 200);
  const updated = await json(mutation);
  assert.deepEqual(updated.data, { add: 3 });
  assert.equal(updated.errors, undefined);

  for (const [invalid, variables] of [
    ['query {', undefined],
    ['{ unknownField }', undefined],
    ['mutation Add($value: Int!) { add(by: $value) }', { value: 'invalid' }],
  ]) {
    const reply = await request(url, invalid, variables);
    if (variables === undefined || variableErrorCode) assert.ok(reply.status >= 400 && reply.status < 500);
    else assert.ok(reply.status < 500);
    const result = await json(reply);
    assert.equal(result.data, undefined);
    assert.equal(typeof result.errors?.[0]?.message, 'string');
    if (variables && variableErrorCode) assert.equal(result.errors[0].extensions?.code, variableErrorCode);
  }

  const errors = await json(await request(url, '{ total denied secret }'));
  assert.deepEqual(errors.data, { total: 3, denied: null, secret: null });
  assert.equal(errors.errors.length, 2);
  const denied = errors.errors.find(error => error.path?.[0] === 'denied');
  assert.equal(denied?.message, 'Access denied');
  assert.equal(denied?.extensions?.code, 'DENIED');
  assert.ok(errors.errors.some(error => error.message === 'Unexpected error.'));
  assert.ok(!JSON.stringify(errors).includes(hidden));
  if (formatted) assert.equal(errors.extensions?.formatted, true);

  const introspection = await json(await request(url, graphql.getIntrospectionQuery()));
  assert.equal(introspection.errors, undefined);
  const clientSchema = graphql.buildClientSchema(introspection.data);
  assert.equal(clientSchema.getQueryType().name, 'Query');
  assert.equal(clientSchema.getMutationType().name, 'Mutation');
  assert.equal(clientSchema.getSubscriptionType().name, 'Subscription');
  assert.deepEqual(Object.keys(clientSchema.getQueryType().getFields()), Object.keys(state.schema.getQueryType().getFields()));
  assert.equal(graphql.printSchema(clientSchema), graphql.printSchema(state.schema));
  assert.deepEqual(graphql.validate(clientSchema, graphql.parse('{ sample { name } total }')), []);
}

async function checkSubscription(url, state) {
  const response = await request(url, 'subscription { changed: changes }', undefined, sseType);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type') ?? '', /^text\/event-stream\b/);
  const events = (await response.text()).split(/\r?\n\r?\n/).filter(frame => frame.startsWith('event:'));
  assert.deepEqual(events.map(frame => frame.split(/\r?\n/, 1)[0]), [
    'event: next', 'event: next', 'event: complete',
  ]);
  assert.deepEqual(events.slice(0, 2).map(frame => JSON.parse(frame.split(/\r?\n/)[1].slice('data: '.length)).data), [
    { changed: 3 }, { changed: 4 },
  ]);
  assert.equal(state.subscriptionClosed(), true);
}

async function checkIncremental(url) {
  const response = await request(url, `{
    sample { name ... @defer(label: "details") { detail } }
    samples @stream(initialCount: 1, label: "samples") { name }
  }`, undefined, multipartType);
  assert.equal(response.status, 200);
  const contentType = response.headers.get('content-type') ?? '';
  assert.match(contentType, /^multipart\/mixed\b/);
  const boundary = /boundary="?([^";\s]+)/i.exec(contentType)?.[1];
  assert.ok(boundary);
  const frames = (await response.text()).split('--' + boundary);
  const payloads = frames.flatMap(frame => {
    const separator = frame.indexOf('\r\n\r\n');
    return separator < 0 ? [] : [JSON.parse(frame.slice(separator + 4))];
  });
  assert.deepEqual(payloads[0].data, { sample: { name: 'sample' }, samples: [{ name: 'first' }] });
  assert.equal(payloads[0].hasNext, true);
  assert.equal(payloads.at(-1).hasNext, false);
  assert.ok(payloads.every(payload => !payload.errors));
  const announce = payloads.flatMap(payload => payload.pending ?? []);
  const defer = announce.find(entry => entry.label === 'details');
  const stream = announce.find(entry => entry.label === 'samples');
  assert.deepEqual(defer?.path, ['sample']);
  assert.deepEqual(stream?.path, ['samples']);
  const patches = payloads.flatMap(payload => payload.incremental ?? []);
  assert.ok(patches.every(patch => !patch.errors));
  assert.deepEqual(patches.find(patch => patch.id === defer.id)?.data, { detail: 'detail' });
  assert.deepEqual(patches.find(patch => patch.id === stream.id)?.items, [{ name: 'second' }]);
  const completed = payloads.flatMap(payload => payload.completed ?? []);
  assert.ok(completed.every(entry => !entry.errors));
  assert.ok(completed.some(entry => entry.id === defer.id));
  assert.ok(completed.some(entry => entry.id === stream.id));
  assert.ok(frames.at(-1).trim().startsWith('--'));
}

async function withYoga(plugins, check, incremental = true) {
  const state = fixture(incremental);
  const handler = createYoga({
    schema: state.schema, plugins, logging: false, maskedErrors: plugins.length === 0,
  });
  const server = createServer(handler);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    await check('http://127.0.0.1:' + server.address().port + '/graphql', state);
  } finally {
    await new Promise((resolve, reject) => {
      server.close(error => error ? reject(error) : resolve());
      server.closeAllConnections();
    });
  }
}

export async function checkYoga() {
  await withYoga([], async (url, state) => {
    await checkRequests(url, state);
    await checkSubscription(url, state);
    await checkIncremental(url);
  });
}

async function execute(args) {
  if (!args.contextValue.request.headers.get('accept')?.startsWith('multipart/mixed')) {
    return graphql.execute(args);
  }
  const result = await graphql.experimentalExecuteIncrementally(args);
  if (!('initialResult' in result)) return result;
  return (async function* () {
    try {
      yield result.initialResult;
      yield* result.subsequentResults;
    } finally {
      await result.subsequentResults.return?.();
    }
  })();
}

export async function checkEnvelop() {
  const mask = createDefaultMaskError(false);
  const located = graphql.locatedError(hidden, undefined, ['secret']);
  assert.equal(mask(located, 'Unexpected error.').message, 'Unexpected error.');
  let masked = false;
  const plugins = [
    useEngine({ ...graphql, execute }),
    useMaskedErrors({
      maskError(error, message) {
        assert.ok(error instanceof graphql.GraphQLError);
        const result = mask(error, message);
        if (error.message === hidden && result.message === 'Unexpected error.') masked = true;
        return result;
      },
    }),
    usePayloadFormatter(result => ({ ...result, extensions: { ...result.extensions, formatted: true } })),
  ];
  await withYoga(plugins, async (url, state) => {
    await checkRequests(url, state, { formatted: true });
    assert.equal(masked, true);
    await checkSubscription(url, state);
  }, false);
  await withYoga(plugins, checkIncremental);
}

export async function checkApollo() {
  const state = fixture(false);
  const server = new ApolloServer({
    schema: state.schema,
    includeStacktraceInErrorResponses: false,
    formatError(error) {
      return error.extensions?.code === 'INTERNAL_SERVER_ERROR' ? { ...error, message: 'Unexpected error.' } : error;
    },
  });
  try {
    const { url } = await startStandaloneServer(server, { listen: { port: 0, host: '127.0.0.1' } });
    await checkRequests(url, state, { variableErrorCode: 'BAD_USER_INPUT' });
  } finally {
    await server.stop();
  }
}

export async function checkApolloOptions() {
  const schema = graphql.buildSchema(`
    scalar Size
    type Query { echo(size: Size): Int sizes: [Size] grid: [[Int]] bad: Int }
  `);
  const scalar = schema.getType('Size');
  const code = 'GRAPHQL_VALIDATION_FAILED';
  const reject = () => {
    throw new graphql.GraphQLError('Invalid size', { extensions: { code, unit: 'bytes' } });
  };
  scalar.parseLiteral = reject;
  scalar.parseValue = reject;
  scalar.serialize = reject;
  const fields = schema.getQueryType().getFields();
  fields.sizes.resolve = () => [0];
  fields.grid.resolve = () => [[1, 2]];
  fields.bad.resolve = () => { throw new Error(hidden); };
  const seen = [];
  let checked = 0;
  const server = new ApolloServer({
    schema,
    includeStacktraceInErrorResponses: false,
    parseOptions: { maxSourceLength: 80, maxTokens: 32, maxComments: 1 },
    validationOptions: { maxErrors: 2 },
    validationRules: [context => ({
      Field(node) {
        checked++;
        if (node.alias?.value === 'blocked') context.reportError(new graphql.GraphQLError('Blocked'));
      },
    })],
    executionOptions: { maxFieldErrors: 1, maxNestedListExpansion: 2, maxResponseNodes: 4 },
    plugins: [{
      async requestDidStart() {
        return { async didEncounterErrors({ errors }) { seen.push(errors[0]); } };
      },
    }],
  });
  try {
    await server.start();
    async function run(query, variables) {
      const response = await server.executeOperation({ query, variables });
      assert.equal(response.body.kind, 'single');
      return response.body.singleResult;
    }
    const exact = '# ok\n{ bad }'.padEnd(80);
    for (let i = 0; i < 2; i++) assert.equal((await run(exact)).data.bad, null);
    assert.equal(checked, 1);
    for (const [source, reason] of [
      [exact + ' ', /source length/],
      ['# one\n# two\n{ bad }', /too many comments/],
      ['{ ' + 'a '.repeat(31) + '}', /more than 32 tokens/],
    ]) {
      const { errors } = await run(source);
      assert.equal(errors[0].extensions.code, 'GRAPHQL_PARSE_FAILED');
      assert.match(errors[0].message, reason);
    }
    const invalid = await run('{ a b c }');
    assert.equal(invalid.errors.length, 3);
    assert.match(invalid.errors[2].message, /aborted/i);
    assert.equal((await run('{ blocked: bad }')).errors[0].message, 'Blocked');
    for (const [query, variables] of [
      ['{ echo(size: -1) }'],
      ['query($n: Size) { echo(size: $n) }', { n: -1 }],
      ['{ output: sizes }'],
    ]) {
      const { errors } = await run(query, variables);
      assert.equal(errors[0].extensions.code, code);
      assert.equal(errors[0].extensions.unit, 'bytes');
      assert.match(errors[0].message, /Invalid size/);
      assert.equal(seen.at(-1).extensions.code, code);
    }
    for (const cause of [new graphql.GraphQLError('Invalid'), new Error(hidden)]) {
      scalar.parseValue = scalar.serialize = () => { throw cause; };
      const input = await run('query($n: Size) { echo(size: $n) }', { n: -1 });
      const output = await run('{ output: sizes }');
      assert.equal(input.errors[0].extensions.code, 'BAD_USER_INPUT');
      assert.equal(output.errors[0].extensions.code, 'INTERNAL_SERVER_ERROR');
      assert.deepEqual(output.errors[0].path, ['output', 0]);
      assert.ok(!JSON.stringify([input, output]).includes(hidden));
    }
    for (const [source, limit] of [
      ['{ bad b: bad }', 'maxFieldErrors'],
      ['{ grid }', 'maxNestedListExpansion'],
      ['{ a: __typename b: __typename c: __typename d: __typename e: __typename }', 'maxResponseNodes'],
    ]) {
      const result = await run(source);
      assert.equal(result.data, null);
      assert.equal(result.errors.length, 1);
      assert.equal(result.errors[0].extensions.code, 'OPERATION_LIMIT_EXCEEDED');
      assert.ok(result.errors[0].message.includes(limit));
    }
  } finally {
    await server.stop();
  }
}
