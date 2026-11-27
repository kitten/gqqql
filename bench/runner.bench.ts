import { createSchema, createYoga } from 'graphql-yoga';
import { bench, describe, expect } from 'vitest';
import { matrixOptions } from './execution-preflight.js';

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

const mediaType = 'application/graphql-response+json';
const endpoint = 'http://localhost/graphql';
const headers = { accept: mediaType };
const getURL = endpoint + '?' + new URLSearchParams({ query: '{ greeting }' });
const postBody = JSON.stringify({
  query: 'query Items($limit: Int!) { results: items(limit: $limit) { id label } }',
  operationName: 'Items',
  variables: { limit: 2 },
});

const workloads = [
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

const handlers: { name: string; handle: Handler }[] = [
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

for (const { name, request, expected } of workloads) {
  for (const { name: implementation, handle } of handlers) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const response = await handle(request());
      const label = name + ' / ' + implementation;
      expect(response.status, label).toBe(200);
      const contentType = response.headers.get('content-type')?.split(';')[0].trim();
      expect(contentType, label).toBe(mediaType);
      expect(await response.json(), label).toEqual(expected);
    }
  }

  describe('Fetch ' + name, () => {
    for (const { name: implementation, handle } of handlers) {
      bench(implementation, async () => {
        const response = await handle(request());
        await response.arrayBuffer();
      }, matrixOptions);
    }
  });
}
