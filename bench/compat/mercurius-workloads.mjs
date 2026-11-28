import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { argumentFieldSDL, argumentInputSDL, argumentWorkload, summarize } from './argument-workloads.mjs';

export const mercuriusSchema = `
  type Query { hello: String! users(limit: Int! = 100): [User!]! profile: Profile! ${argumentFieldSDL} }
  type User { id: ID! name: String! score: Int! active: Boolean! team: String! friends: [Friend!]! }
  type Friend { id: ID! name: String! }
  type Profile { name: String! team: String! }
  ${argumentInputSDL}
`;
const users = Array.from({ length: 100 }, (_, index) => ({
  id: String(index),
  name: 'User ' + index,
  score: index,
  active: index % 2 === 0,
  team: 'Team ' + (index % 5),
  friends: Array.from({ length: 5 }, (_, friend) => ({
    id: index + '-' + friend,
    name: 'Friend ' + friend,
  })),
}));
const selection = '{ id name score active team friends { id name } }';
const wide = '{ users ' + selection + ' }';
export const mercuriusResolvers = {
  hello: () => 'hello',
  users: (_source, args) => users.slice(0, args.limit),
  profile: () => users[0],
  summarize,
};

export const mercuriusWorkloads = {
  hello: { query: '{ hello }', data: { hello: 'hello' } },
  wide: { query: wide, data: { users } },
  variables: {
    query: 'query Wide($limit: Int!) { users(limit: $limit) ' + selection + ' }',
    variables: { limit: 100 }, data: { users },
  },
  'multi-root': {
    query: 'query Dashboard($limit: Int!) { hello viewer: profile { name team } roster: users(limit: $limit) { id name } }',
    variables: { limit: 4 },
    data: {
      hello: 'hello',
      viewer: { name: 'User 0', team: 'Team 0' },
      roster: Array.from({ length: 4 }, (_, index) => ({ id: String(index), name: 'User ' + index })),
    },
  },
  miss: { query: wide, data: { users }, miss: true },
  'wide-arguments': argumentWorkload(64, true),
  'mixed-192': argumentWorkload(192, true),
  'literal-arguments': argumentWorkload(64, false),
};
export const mercuriusHeaders = {
  'content-type': 'application/json',
  accept: 'application/json',
};

export function requestBody(workload, index = 0) {
  const { query, variables, miss } = workload;
  const suffix = miss ? ' # ' + index.toString(16).padStart(12, '0') : '';
  return JSON.stringify({ query: query + suffix, variables });
}

export async function startMercurius({ jit = 0 } = {}) {
  const { default: fastify } = await import('fastify');
  const { default: mercurius } = await import('mercurius');
  const server = fastify({ logger: false });
  try {
    await server.register(mercurius, { schema: mercuriusSchema, jit });
    server.graphql.defineResolvers({ Query: mercuriusResolvers });
    const url = await server.listen({ port: 0, host: '127.0.0.1' }) + '/graphql';
    return { server, url };
  } catch (error) {
    await server.close();
    throw error;
  }
}

export async function checkMercuriusWorkload(url, workload, index) {
  const response = await fetch(url, {
    method: 'POST', headers: mercuriusHeaders, body: requestBody(workload, index),
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type') ?? '', /^application\/json\b/);
  const bytes = await response.text();
  assert.equal(bytes, JSON.stringify({ data: workload.data }));
  return createHash('sha256').update(bytes).digest('hex');
}
