import { createFetchHandler } from '@gqqql/runtime/fetch';
import { expect, it, vi } from 'vitest';
import { createLoader } from '@gqqql/execution';
import { createGraphQL } from '../index';

const sdl = `
  type Query { values: [Int!]!, user: User }
  type User { id: ID!, name: String! }
  type Subscription { values: [Int!]!, user: User }
`;

async function* values() {
  yield 1;
  yield 2;
}
async function* events() {
  yield { values: values(), user: 'u1' };
}

function post(query: string, accept = 'application/graphql-response+json') {
  return new Request('http://localhost/graphql', {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept },
    body: JSON.stringify({ query }),
  });
}

it('bound execute and HTTP inline completion accept async-only lists without directives', async () => {
  const runtime = createGraphQL({ features: { incrementalDelivery: true } });
  const schema = runtime.schemaFromSDL(sdl);
  const request = { schema, document: runtime.parse('{ values }'), root: { values } };
  expect(await runtime.execute(request)).toEqual({ data: { values: [1, 2] } });
  const run = createFetchHandler(runtime.createRunner({ schema, root: { values } }));
  expect(await (await run(post('{ values }'))).json()).toEqual({ data: { values: [1, 2] } });
});

it('facade and SSE subscriptions retain enabled async-list completion after standard admission', async () => {
  const runtime = createGraphQL({ features: { incrementalDelivery: true } });
  const schema = runtime.schemaFromSDL(sdl);
  const subscribeResolvers = { 'Subscription.values': () => events() };
  const direct = await runtime.subscribe({
    schema,
    document: runtime.parse('subscription { values }'),
    subscribeResolvers,
  });
  if (!('next' in direct)) throw new Error('Expected subscription stream');
  expect(await direct.next()).toEqual({ done: false, value: { data: { values: [1, 2] } } });
  await direct.return?.();
  const run = createFetchHandler(runtime.createRunner({ schema, subscribeResolvers }));
  const response = await run(post('subscription { values }', 'text/event-stream'));
  expect(response.headers.get('content-type')).toContain('text/event-stream');
  expect(await response.text()).toContain('"data":{"values":[1,2]}');
});

it('forwards object loaders through facade, HTTP and SSE subscription requests', async () => {
  const runtime = createGraphQL({ features: { incrementalDelivery: true } });
  const schema = runtime.schemaFromSDL(sdl);
  const batch = vi.fn((keys: readonly unknown[]) => keys.map(id => ({ id, name: 'name-' + id })));
  const loader = createLoader({ batch });
  const options = {
    schema,
    root: { user: 'u1' },
    objectLoaders: { User: { loader, isKey: (value: unknown) => typeof value === 'string' } },
    subscribeResolvers: { 'Subscription.user': () => events() },
  };
  expect(
    await runtime.execute({ ...options, document: runtime.parse('{ user { id name } }') }),
  ).toEqual({ data: { user: { id: 'u1', name: 'name-u1' } } });
  const run = createFetchHandler(runtime.createRunner(options));
  expect(await (await run(post('{ user { id name } }'))).json()).toEqual({
    data: { user: { id: 'u1', name: 'name-u1' } },
  });
  const response = await run(post('subscription { user { id name } }', 'text/event-stream'));
  expect(await response.text()).toContain('"user":{"id":"u1","name":"name-u1"}');
  expect(batch).toHaveBeenCalledTimes(3);
});

it('WebSocket events preserve active-profile async lists and object loaders', async () => {
  const runtime = createGraphQL({ features: { incrementalDelivery: true } });
  const schema = runtime.schemaFromSDL(sdl);
  const loader = createLoader({
    batch: (keys: readonly unknown[]) => keys.map(id => ({ id, name: 'name-' + id })),
  });
  const attach = runtime.createWebSocketRunner({
    schema,
    connectionInitWaitTimeout: 0,
    objectLoaders: { User: { loader, isKey: (value: unknown) => typeof value === 'string' } },
    subscribeResolvers: {
      'Subscription.values': () => events(),
      'Subscription.user': () => events(),
    },
  });
  const messages: { type: string; payload?: unknown }[] = [];
  let finish!: () => void;
  let complete = new Promise<void>(resolve => {
    finish = resolve;
  });
  const connection = attach({
    protocol: 'graphql-transport-ws',
    send(text) {
      const value = JSON.parse(text);
      messages.push(value);
      if (value.type === 'complete' || value.type === 'error') finish();
    },
    close() {
      finish();
    },
  });
  try {
    await connection.receive('{"type":"connection_init"}');
    await connection.receive(
      JSON.stringify({
        type: 'subscribe',
        id: 'list',
        payload: { query: 'subscription { values }' },
      }),
    );
    await complete;
    expect(messages[1]).toMatchObject({ type: 'next', payload: { data: { values: [1, 2] } } });
    messages.length = 0;
    complete = new Promise<void>(resolve => {
      finish = resolve;
    });
    await connection.receive(
      JSON.stringify({
        type: 'subscribe',
        id: 'user',
        payload: { query: 'subscription { user { id name } }' },
      }),
    );
    await complete;
    expect(messages[0]).toMatchObject({
      type: 'next',
      payload: { data: { user: { id: 'u1', name: 'name-u1' } } },
    });
  } finally {
    connection.closed();
  }
});
