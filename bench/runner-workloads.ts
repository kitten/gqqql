import { createSchema, createYoga } from 'graphql-yoga';
const sdl = `
  type Query {
    greeting: String!
    items(limit: Int!): [Item!]!
  }
  type Item {
    id: ID!
    label: String!
  }
`;

const items = [
  { id: 'a', label: 'Alpha' },
  { id: 'b', label: 'Beta' },
  { id: 'c', label: 'Gamma' },
];
const greeting = () => 'Hello';
const selectItems = async (_parent: unknown, args: Readonly<Record<string, unknown>>) =>
  items.slice(0, args.limit as number);

export const mediaType = 'application/graphql-response+json';
const endpoint = 'http://localhost/graphql';
const headers = { accept: mediaType, 'GraphQL-Require-Preflight': '1' };
const getQuery = '{ greeting }';
const getURL = endpoint + '?' + new URLSearchParams({ query: getQuery });
const post = {
  query: 'query Items($limit: Int!) { results: items(limit: $limit) { id label } }',
  operationName: 'Items',
  variables: { limit: 2 },
};
const postBody = JSON.stringify(post);

export const workloads = [
  {
    name: 'GET simple query',
    request: () => new Request(getURL, { headers }),
    expected: { data: { greeting: 'Hello' } },
  },
  {
    name: 'POST variables and async list',
    request: () => new Request(endpoint, {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body: postBody,
    }),
    expected: { data: { results: [
      { id: 'a', label: 'Alpha' },
      { id: 'b', label: 'Beta' },
    ] } },
  },
];

type Handler = (request: Request) => Response | Promise<Response>;

const packedShim = process.env.GQQQL_BENCH_SHIM === '1';
const explicitEngine = process.env.GQQQL_BENCH_ENGINE === undefined
  ? packedShim
  : process.env.GQQQL_BENCH_ENGINE === '1';
const engine = explicitEngine
  ? (await import('@envelop/core')).useEngine(await import('graphql'))
  : undefined;
const schema = createSchema({ typeDefs: sdl, resolvers: { Query: { greeting, items: selectItems } } });
const yoga = createYoga({
  schema,
  fetchAPI: { Request, Response, Headers, ReadableStream, TransformStream },
  logging: false,
  ...(engine && { plugins: [engine] }),
});

export const handlers: { name: string; handle: Handler }[] = [
  { name: packedShim ? 'Yoga + shim' : 'Yoga', handle: request => yoga.fetch(request) },
];

export async function engineCases() {
  const { execute, parse } = await import('graphql');
  const getArgs = { schema, document: parse(getQuery) };
  const postArgs = { schema, document: parse(post.query), operationName: post.operationName,
    variableValues: post.variables };
  const name = packedShim ? 'packed shim' : 'graphql-js';
  return [
    { workload: workloads[0].name, expected: workloads[0].expected,
      cases: [{ name, asynchronous: false, run: () => execute(getArgs) }] },
    { workload: workloads[1].name, expected: workloads[1].expected,
      cases: [{ name, asynchronous: true, run: () => execute(postArgs) }] },
  ];
}

if (process.env.GQQQL_BENCH_YOGA_ONLY !== '1') {
  const { createRunner } = await import('@gqqql/runner');
  const { schemaFromSDL } = await import('@gqqql/schema');
  const { parseSchema } = await import('@gqqql/schema-parser');
  handlers.unshift({
    name: 'gqqql runner',
    handle: createRunner({
      schema: schemaFromSDL(parseSchema(sdl)),
      resolvers: { 'Query.greeting': greeting, 'Query.items': selectItems },
    }),
  });
}
