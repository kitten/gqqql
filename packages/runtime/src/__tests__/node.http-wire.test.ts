import { buildTestSchema } from '../../../../verification/helpers/schema';
// @ref LLP 0016#verification-and-completion
import { once } from 'node:events';
import { createServer } from 'node:http';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { createRunner } from '../runner';
import { createNodeHandler } from '../node';

const modern = 'application/graphql-response+json';
const legacy = 'application/json';
const schema = buildTestSchema(`
  type Query { echo(text: String!): String! failure: String required: String! }
  type Mutation { change: Int! }
`);
const change = vi.fn(() => 1);
const echo = vi.fn((_root, args) => args.text);
const runner = createRunner<void, boolean>({
  schema,
  createContext({ metadata }) {
    if (metadata) throw new Error('host context failed');
  },
  resolvers: {
    'Mutation.change': change,
    'Query.echo': echo,
    'Query.failure': () => {
      throw new Error('denied by schema');
    },
  },
});
const handle = createNodeHandler(runner);
const server = createServer((request, response) => {
  if (request.url!.startsWith('/restricted?') && request.headers.authorization === undefined) {
    response.writeHead(401, { 'WWW-Authenticate': 'Bearer' }).end();
  } else {
    handle(request, response, !!request.headers['x-fail-context']);
  }
});
let endpoint: string;

beforeAll(async () => {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  endpoint = 'http://127.0.0.1:' + (server.address() as { port: number }).port;
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) =>
    server.close(error => (error ? reject(error) : resolve())),
  );
});

function get(
  query: string,
  params: Record<string, string> = {},
  accept = modern,
  route = 'graphql',
) {
  return fetch(endpoint + '/' + route + '?' + new URLSearchParams({ query, ...params }), {
    headers: { accept, 'GraphQL-Require-Preflight': '1' },
  });
}

function post(query: unknown, accept = modern, headers: Record<string, string> = {}) {
  return fetch(endpoint + '/graphql', {
    method: 'POST',
    headers: { accept, 'content-type': legacy, ...headers },
    body: JSON.stringify(query),
  });
}

test('mounts a schema and round-trips UTF-8 JSON over GET and POST', async () => {
  const variables = { s: 'α 🚲 + &' };
  const query = 'query A { required } query B($s:String!) { echo(text:$s) }';
  const params = {
    operationName: 'B',
    variables: JSON.stringify(variables),
    extensions: '{"vendor":1}',
  };
  const responses = [
    await get(query, params, modern + ', application/json;q=0.9'),
    await post({
      query,
      operationName: 'B',
      variables,
      extensions: { vendor: 1 },
      reserved: 'ignored',
    }),
  ];
  for (const response of responses) {
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe(modern + '; charset=utf-8');
    expect(await response.json()).toEqual({ data: { echo: variables.s } });
  }
  const mutation = await post({
    query: 'mutation { change }',
    operationName: null,
    variables: null,
    extensions: null,
  });
  expect(mutation.status).toBe(200);
  expect(await mutation.json()).toEqual({ data: { change: 1 } });
});

test('rejects mutations over GET with Allow and without executing', async () => {
  change.mockClear();
  const response = await get('query Read { required } mutation Write { change }', {
    operationName: 'Write',
  });
  expect(response.status).toBe(405);
  expect(response.headers.get('allow')).toBe('POST');
  expect((await response.json()).errors).toHaveLength(1);
  expect(change).not.toHaveBeenCalled();
});

test('rejects unacceptable media and sends context failures as masked GraphQL errors', async () => {
  echo.mockClear();
  const query = '{ echo(text: "hello") }';
  const refused = await get(query, {}, 'text/plain');
  expect(refused.status).toBe(406);
  await refused.text();
  expect(echo).not.toHaveBeenCalled();
  const broken = await post({ query }, modern, { 'x-fail-context': '1' });
  expect(broken.status).toBe(422);
  expect(broken.headers.get('content-type')).toBe(modern + '; charset=utf-8');
  expect(await broken.json()).toMatchObject({ errors: [{ message: 'Internal server error.' }] });
  expect(echo).not.toHaveBeenCalled();
});

test('preserves partial data and modern error payloads for legacy Accept', async () => {
  const partial = await post({ query: '{ echo(text: "ok") failure }' }, legacy);
  expect(partial.status).toBe(294);
  expect(partial.headers.get('content-type')).toBe(legacy + '; charset=utf-8');
  expect(await partial.json()).toMatchObject({
    data: { echo: 'ok', failure: null },
    errors: [{ path: ['failure'] }],
  });
  const nulled = await post({ query: '{ required }' });
  expect(nulled.status).toBe(294);
  expect(await nulled.json()).toMatchObject({ data: null, errors: [{ path: ['required'] }] });
  const invalid = await post({ query: '{ absent }' }, legacy);
  expect(invalid.status).toBe(422);
  expect(invalid.headers.get('content-type')).toBe(modern + '; charset=utf-8');
  expect(await invalid.json()).toEqual({
    errors: [expect.objectContaining({ message: expect.any(String) })],
  });
});

test('host authorization depends on headers rather than the GraphQL body', async () => {
  for (const query of ['{ required }', 'mutation {']) {
    const response = await get(query, {}, modern, 'restricted');
    expect(response.status).toBe(401);
    expect(response.headers.get('www-authenticate')).toBe('Bearer');
    await response.text();
  }
});
