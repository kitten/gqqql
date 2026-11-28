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
const headers = { accept: mediaType };
const getURL = endpoint + '?' + new URLSearchParams({ query: '{ greeting }' });
const postBody = JSON.stringify({
  query: 'query Items($limit: Int!) { results: items(limit: $limit) { id label } }',
  operationName: 'Items',
  variables: { limit: 2 },
});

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

const shim = process.env.GQQQL_BENCH_SHIM === '1'
  ? (await import('@envelop/core')).useEngine(await import('graphql'))
  : undefined;
const yoga = createYoga({
  schema: createSchema({ typeDefs: sdl, resolvers: { Query: { greeting, items: selectItems } } }),
  fetchAPI: { Request, Response, Headers, ReadableStream, TransformStream },
  logging: false,
  ...(shim && { plugins: [shim] }),
});

export const handlers: { name: string; handle: Handler }[] = [
  { name: shim ? 'Yoga + shim' : 'Yoga', handle: request => yoga.fetch(request) },
];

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
