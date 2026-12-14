import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import * as graphql from 'graphql';
import { checkMercuriusWorkload, mercuriusWorkloads, startMercurius } from './mercurius-workloads.mjs';

const typeDefs = `
  type Query { greeting: String! denial: String }
  type Mutation { set(value: String!): String! }
  type Subscription { values: String! }
`;
const json = 'application/graphql-response+json';

async function schemaFixture() {
  const { makeExecutableSchema } = await import('@graphql-tools/schema');
  let greeting = 'héllo';
  let closed = false;
  const schema = makeExecutableSchema({
    typeDefs,
    resolvers: {
      Query: {
        greeting: () => greeting,
        denial: () => { throw new graphql.GraphQLError('Access denied', { extensions: { code: 'DENIED' } }); },
      },
      Mutation: { set: (_root, args) => (greeting = args.value) },
      Subscription: { values: { async *subscribe() {
        try {
          yield { values: 'one' };
          yield { values: 'two' };
        } finally {
          closed = true;
        }
      } } },
    },
  });
  return { schema, closed: () => closed };
}

async function checkHTTP(url, requestErrorData = undefined) {
  const send = async (query, variables) => {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: json },
      body: JSON.stringify({ query, variables }),
      signal: AbortSignal.timeout(5000),
    });
    assert.ok(response.status < 500, `HTTP ${response.status} for ${query}`);
    assert.match(response.headers.get('content-type') ?? '', /^application\/(?:graphql-response\+)?json\b/);
    return response.json();
  };

  assert.deepEqual(await send('{ aliased: greeting }'), { data: { aliased: 'héllo' } });
  assert.deepEqual(await send('mutation Set($input: String!) { set(value: $input) }', { input: 'updated' }),
    { data: { set: 'updated' } });
  const partial = await send('{ greeting denial }');
  assert.deepEqual(partial.data, { greeting: 'updated', denial: null });
  assert.equal(partial.errors?.[0]?.message, 'Access denied');
  assert.deepEqual(partial.errors[0].path, ['denial']);
  const invalid = await send('{ absent }');
  assert.equal(invalid.data, requestErrorData);
  assert.equal(typeof invalid.errors?.[0]?.message, 'string');
  const badVariables = await send('mutation Set($input: String!) { set(value: $input) }', { input: 42 });
  assert.equal(badVariables.data, requestErrorData);
  assert.equal(typeof badVariables.errors?.[0]?.message, 'string');
  assert.deepEqual(await send('{ greeting }'), { data: { greeting: 'updated' } });
  const introspection = await send(graphql.getIntrospectionQuery());
  assert.equal(introspection.errors, undefined);
  const clientSchema = graphql.buildClientSchema(introspection.data);
  assert.deepEqual(graphql.validate(clientSchema, graphql.parse('{ greeting }')), []);
}

async function listen(server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return '127.0.0.1:' + server.address().port;
}

async function close(server) {
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
}

export async function checkGraphQLHTTP() {
  const { createHandler } = await import('graphql-http/lib/use/http');
  const { schema } = await schemaFixture();
  const server = createServer(createHandler({ schema }));
  try {
    await checkHTTP('http://' + await listen(server) + '/graphql');
  } finally {
    await close(server);
  }
}

export async function checkGraphQLTools() {
  const { schema } = await schemaFixture();
  const { createYoga } = await import('graphql-yoga');
  const server = createServer(createYoga({ schema, logging: false }));
  try {
    await checkHTTP('http://' + await listen(server) + '/graphql');
  } finally {
    await close(server);
  }
}

async function withWebSocketClient(url, run) {
  const { createClient } = await import('graphql-ws');
  const { WebSocket } = await import('ws');
  const client = createClient({ url, webSocketImpl: WebSocket, retryAttempts: 0, connectionAckWaitTimeout: 5000 });
  async function all(query) {
    const replies = [];
    for await (const reply of client.iterate({ query })) replies.push(reply);
    return replies;
  }
  let timeout;
  try {
    await Promise.race([
      run(all),
      new Promise((_, reject) => {
        timeout = setTimeout(() => reject(new Error('GraphQL WebSocket probe timed out')), 5000);
      }),
    ]);
  } finally {
    clearTimeout(timeout);
    await client.dispose();
  }
}

async function checkSubscription(all, fixture) {
  assert.deepEqual(await all('subscription { values }'), [{ data: { values: 'one' } }, { data: { values: 'two' } }]);
  assert.equal(fixture.closed(), true);
}

export async function checkGraphQLWS() {
  const { useServer } = await import('graphql-ws/use/ws');
  const { WebSocketServer } = await import('ws');
  const server = createServer();
  const sockets = new WebSocketServer({ server, path: '/graphql' });
  const fixture = await schemaFixture();
  const subscriptionServer = useServer({ schema: fixture.schema }, sockets, 0);
  try {
    await withWebSocketClient('ws://' + await listen(server) + '/graphql', async all => {
      assert.deepEqual(await all('{ greeting }'), [{ data: { greeting: 'héllo' } }]);
      assert.deepEqual(await all('mutation { set(value: "changed") }'), [{ data: { set: 'changed' } }]);
      await checkSubscription(all, fixture);
      await assert.rejects(() => all('{ absent }'), error => Array.isArray(error) && typeof error[0]?.message === 'string');
    });
  } finally {
    await subscriptionServer.dispose();
    await close(server);
  }
}

export async function checkMercurius() {
  const { default: fastify } = await import('fastify');
  const { default: mercurius } = await import('mercurius');
  const server = fastify();
  const fixture = await schemaFixture();
  try {
    const maxTokens = 1024;
    await server.register(mercurius, {
      schema: fixture.schema, jit: 0, subscription: true, graphql: { parseOptions: { maxTokens } },
    });
    const prefix = '{ ' + 'greeting '.repeat(maxTokens - 1);
    const response = await server.inject({ method: 'POST', url: '/graphql', payload: { query: prefix + 'greeting }' } });
    assert.equal(response.statusCode, 400);
    const [error] = response.json().errors;
    assert.equal(error.message, `Syntax Error: Document contains more than ${maxTokens} tokens. Parsing aborted.`);
    assert.deepEqual(error.locations, [{ line: 1, column: prefix.length + 1 }]);
    const url = await server.listen({ port: 0, host: '127.0.0.1' }) + '/graphql';
    await checkHTTP(url, null);
    await withWebSocketClient(url.replace('http:', 'ws:'), all => checkSubscription(all, fixture));
  } finally {
    await server.close();
  }

  const { server: routingServer, url } = await startMercurius();
  try {
    for (const workload of Object.values(mercuriusWorkloads)) {
      await checkMercuriusWorkload(url, workload);
    }
    routingServer.graphql.defineResolvers({
      User: { name: source => 'Updated ' + source.name },
    });
    const { wide } = mercuriusWorkloads;
    await checkMercuriusWorkload(url, {
      ...wide,
      data: { users: wide.data.users.map(user => ({ ...user, name: 'Updated ' + user.name })) },
    });
    routingServer.graphql.extendSchema('extend type Query { added: String! }');
    routingServer.graphql.defineResolvers({ Query: { added: () => 'added' } });
    await checkMercuriusWorkload(url, { query: '{ hello added }', data: { hello: 'hello', added: 'added' } });
  } finally {
    await routingServer.close();
  }
}
