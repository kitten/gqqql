import { createFetchHandler } from '@gqqql/runtime/fetch';
import { buildTestSchema } from '../../../../verification/helpers/schema';
// @ref LLP 0016#verification-and-completion
import { withIncrementalDirectives } from '@gqqql/schema/internal';
import { createRequest, makeOperation } from '@urql/core';
import { makeFetchBody, makeFetchOptions, makeFetchSource } from '@urql/core/internal';
import { expect, test, vi } from 'vitest';
import { toAsyncIterable } from 'wonka';
import { createRunner } from '../runner';

const url = 'https://example.test/graphql';
const json = 'application/graphql-response+json';
const sse = 'text/event-stream';
const multipart = 'multipart/mixed';
const schema = buildTestSchema(`
  type Query { viewer: Person! }
  type Person { name: String!, bio: String! }
  type Subscription { greeting: String! }
`);
const root = { viewer: { name: 'Zoë', bio: 'First\nline' } };
const deferredQuery = '{ viewer { name ... @defer(label: "Bio") { bio } } }';
const subscription = 'subscription { greeting }';
const greetings = ['Bonjour', 'こんにちは'];

async function* greetingEvents() {
  for (const greeting of greetings) yield { greeting };
}

function post(query: string, accept?: string) {
  const headers = new Headers({ 'Content-Type': 'application/json' });
  if (accept !== undefined) headers.set('Accept', accept);
  return new Request(url, { method: 'POST', headers, body: JSON.stringify({ query }) });
}

function fetchResults(
  run: (request: Request) => Promise<Response>,
  kind: 'query' | 'subscription',
  query: string,
  accept: string,
) {
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const response = await run(new Request(input, init));
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')?.split(';')[0].trim()).toBe(accept);
    return response;
  });
  const operation = makeOperation(kind, createRequest(query, {}), {
    url,
    requestPolicy: 'network-only',
    fetch,
    fetchOptions: { headers: { accept } },
  });
  const options = makeFetchOptions(operation, makeFetchBody(operation));
  return { fetch, results: toAsyncIterable(makeFetchSource(operation, url, options)) };
}

test.each([multipart, sse])('urql assembles deferred execution over %s', async accept => {
  const bio = vi.fn(() => root.viewer.bio);
  const runner = createRunner({
    schema: withIncrementalDirectives(schema),
    root,
    resolvers: { 'Person.bio': bio },
  });
  const { fetch, results } = fetchResults(
    createFetchHandler(runner),
    'query',
    deferredQuery,
    accept,
  );
  const snapshots = [];
  for await (const { data, hasNext, error } of results) {
    expect(error).toBeUndefined();
    if (snapshots.length === 0) expect(bio).not.toHaveBeenCalled();
    snapshots.push({ data, hasNext });
  }
  expect(snapshots).toEqual([
    { data: { viewer: { name: 'Zoë' } }, hasNext: true },
    { data: { viewer: root.viewer }, hasNext: false },
  ]);
  expect(bio).toHaveBeenCalledTimes(1);
  expect(fetch).toHaveBeenCalledTimes(1);
});

test('urql receives each subscription result and completes after the SSE response ends', async () => {
  const subscribe = vi.fn(greetingEvents);
  const runner = createRunner({
    schema,
    subscribeResolvers: { 'Subscription.greeting': subscribe },
  });
  const { fetch, results } = fetchResults(
    createFetchHandler(runner),
    'subscription',
    subscription,
    sse,
  );
  const snapshots = [];
  for await (const { data, hasNext, error } of results) {
    expect(error).toBeUndefined();
    snapshots.push({ data, hasNext });
  }
  expect(snapshots).toEqual([
    ...greetings.map(greeting => ({ data: { greeting }, hasNext: true })),
    { data: { greeting: greetings.at(-1) }, hasNext: false },
  ]);
  expect(subscribe).toHaveBeenCalledTimes(1);
  expect(fetch).toHaveBeenCalledTimes(1);
});

test('subscription wire format emits next events followed by complete', async () => {
  const run = createFetchHandler(
    createRunner({
      schema,
      subscribeResolvers: { 'Subscription.greeting': greetingEvents },
    }),
  );
  const response = await run(post(subscription, sse));
  expect(response.status).toBe(200);
  expect(response.headers.get('Content-Type')?.split(';')[0].trim()).toBe(sse);
  const events = (await response.text()).trimEnd().split(/\r?\n\r?\n/);
  expect(events).toHaveLength(greetings.length + 1);
  for (const [index, greeting] of greetings.entries()) {
    const [event, data] = events[index].split(/\r?\n/);
    expect(event).toMatch(/^event: ?next$/);
    expect(data).toMatch(/^data:/);
    expect(JSON.parse(data.slice('data:'.length))).toEqual({ data: { greeting } });
  }
  expect(events.at(-1)?.split(/\r?\n/)[0]).toMatch(/^event: ?complete$/);
});

test.each([undefined, '*/*', multipart, `${sse};q=0, */*`])(
  'rejects subscriptions without explicit acceptable SSE in %s',
  async accept => {
    const subscribe = vi.fn(greetingEvents);
    const run = createFetchHandler(
      createRunner({
        schema,
        subscribeResolvers: { 'Subscription.greeting': subscribe },
      }),
    );
    expect((await run(post(subscription, accept))).status).toBe(406);
    expect(subscribe).not.toHaveBeenCalled();
  },
);

test.each([
  [`${multipart};q=0.3, ${sse};q=0.9`, sse],
  [`${sse};q=0.3, ${multipart};q=0.9`, multipart],
  [`${multipart};q=0, ${sse};q=0.9`, sse],
])('prefers the highest-quality incremental transport in %s', async (accept, expected) => {
  const response = await createFetchHandler(
    createRunner({ schema: withIncrementalDirectives(schema), root }),
  )(post(deferredQuery, accept));
  expect(response.status).toBe(200);
  expect(response.headers.get('Content-Type')?.split(';')[0].trim()).toBe(expected);
  expect(await response.text()).toContain('"hasNext":false');
});

test.each([false, true])(
  'uses JSON for a query without pending work with incremental=%s',
  async incremental => {
    const run = createFetchHandler(
      createRunner({
        schema: incremental ? withIncrementalDirectives(schema) : schema,
        root,
      }),
    );
    const response = await run(
      post('{ viewer { name } }', `${multipart}, ${sse};q=0.9, ${json};q=0.5`),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')?.split(';')[0].trim()).toBe(json);
    expect(await response.json()).toEqual({ data: { viewer: { name: 'Zoë' } } });
  },
);

test.each([undefined, '*/*', `${multipart};q=0, ${sse};q=0, ${json}`])(
  'uses an ordinary GraphQL response when Accept %s does not explicitly enable incremental delivery',
  async accept => {
    const run = createFetchHandler(
      createRunner({ schema: withIncrementalDirectives(schema), root }),
    );
    const response = await run(post(deferredQuery, accept));
    expect(response.headers.get('Content-Type')?.split(';')[0].trim()).toBe(json);
    expect(await response.json()).not.toHaveProperty('hasNext');
  },
);

test('rejects incremental directives with the option disabled even when a stream is accepted', async () => {
  const run = createFetchHandler(createRunner({ schema, root }));
  const response = await run(post(deferredQuery, `${multipart}, ${json}`));
  expect(response.status).toBe(422);
  expect(response.headers.get('Content-Type')?.split(';')[0].trim()).toBe(json);
  expect(await response.json()).toEqual({
    errors: [expect.objectContaining({ message: expect.stringContaining('@defer') })],
  });
});

test('a subscription validation error uses next and complete in an accepted SSE connection', async () => {
  const subscribe = vi.fn(greetingEvents);
  const run = createFetchHandler(
    createRunner({ schema, subscribeResolvers: { 'Subscription.greeting': subscribe } }),
  );
  const response = await run(post('subscription { unknown }', `${json}, ${sse}`));
  expect(response.status).toBe(200);
  expect(response.headers.get('Content-Type')).toContain(sse);
  const [next, complete] = (await response.text()).split('\n\n');
  expect(next).toContain('event: next');
  expect(next).toContain('"errors"');
  expect(complete).toBe('event: complete\ndata:');
  expect(subscribe).not.toHaveBeenCalled();
});

test('cancelling a Fetch subscription forwards return during a blocked source read', async () => {
  let start!: () => void;
  const reading = new Promise<void>(resolve => {
    start = resolve;
  });
  const returned = vi.fn(async () => ({ done: true, value: undefined }));
  const run = createFetchHandler(
    createRunner({
      schema,
      subscribeResolvers: {
        'Subscription.greeting': () => ({
          [Symbol.asyncIterator]() {
            return {
              next() {
                start();
                return new Promise(() => {});
              },
              return: returned,
            };
          },
        }),
      },
    }),
  );
  const response = await run(post(subscription, sse));
  const reader = response.body!.getReader();
  const pending = reader.read();
  await reading;
  await reader.cancel();
  expect((await pending).done).toBe(true);
  expect(returned).toHaveBeenCalledTimes(1);
});

test('JSON delivery inlines an async list without losing elements', async () => {
  const streamSchema = buildTestSchema('type Query { numbers: [Int!]! }');
  const run = createFetchHandler(
    createRunner({
      schema: withIncrementalDirectives(streamSchema),
      resolvers: {
        'Query.numbers': async function* () {
          yield 1;
          yield 2;
        },
      },
    }),
  );
  const response = await run(post('{ numbers @stream(initialCount: 1) }', json));
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ data: { numbers: [1, 2] } });
});

test('incremental status is selected from the initial result', async () => {
  const partialSchema = buildTestSchema('type Query { before: String, after: String }');
  for (const failing of ['before', 'after']) {
    const run = createFetchHandler(
      createRunner({
        schema: withIncrementalDirectives(partialSchema),
        root: { before: 'first', after: 'next' },
        resolvers: {
          ['Query.' + failing]: () => {
            throw new Error('failed field');
          },
        },
      }),
    );
    const response = await run(post('{ before ... @defer { after } }', multipart));
    expect(response.status).toBe(failing === 'before' ? 294 : 200);
    expect(await response.text()).toContain('"message":"Internal server error."');
  }
});

test('an unserialisable initial incremental result fails before committing streaming headers', async () => {
  const scalarSchema = buildTestSchema(
    'scalar Custom type Query { initial: Custom, later: String }',
  );
  const later = vi.fn(() => 'next');
  const run = createFetchHandler(
    createRunner({
      schema: withIncrementalDirectives(scalarSchema),
      root: { initial: 1n },
      scalars: new Map([['Custom', { coerceResult: value => value }]]),
      resolvers: { 'Query.later': later },
    }),
  );
  const response = await run(post('{ initial ... @defer { later } }', multipart));
  expect(response.status).toBe(500);
  expect(response.headers.get('Content-Type')).toContain('text/plain');
  expect(later).not.toHaveBeenCalled();
});

test('urql reconstructs a streamed list from multipart item patches and completion', async () => {
  const streamSchema = buildTestSchema('type Query { numbers: [Int!]! }');
  const runner = createRunner({
    schema: withIncrementalDirectives(streamSchema),
    resolvers: {
      'Query.numbers': async function* () {
        yield 1;
        yield 2;
        yield 3;
      },
    },
  });
  const query = '{ numbers @stream(initialCount: 1) }';
  const { results } = fetchResults(createFetchHandler(runner), 'query', query, multipart);
  const snapshots = [];
  for await (const { data, hasNext, error } of results) {
    expect(error).toBeUndefined();
    snapshots.push({ data, hasNext });
  }
  expect(snapshots).toEqual([
    { data: { numbers: [1] }, hasNext: true },
    { data: { numbers: [1, 2] }, hasNext: true },
    { data: { numbers: [1, 2, 3] }, hasNext: true },
    { data: { numbers: [1, 2, 3] }, hasNext: false },
  ]);
});

test.each([multipart, sse])(
  'urql assembles multi-item @stream patches with combined completed over %s',
  async accept => {
    const streamSchema = buildTestSchema('type Query { numbers: [Int!]! }');
    const numbers = Array.from({ length: 140 }, (_, index) => index + 1);
    const runner = createRunner({
      schema: withIncrementalDirectives(streamSchema),
      root: { numbers },
    });
    const { results } = fetchResults(
      createFetchHandler(runner),
      'query',
      '{ numbers @stream(initialCount: 2) }',
      accept,
    );
    const snapshots = [];
    for await (const { data, hasNext, error } of results) {
      expect(error).toBeUndefined();
      snapshots.push({ data: { numbers: [...data.numbers] }, hasNext });
    }
    expect(snapshots).toEqual([
      { data: { numbers: numbers.slice(0, 2) }, hasNext: true },
      { data: { numbers: numbers.slice(0, 66) }, hasNext: true },
      { data: { numbers: numbers.slice(0, 130) }, hasNext: true },
      { data: { numbers }, hasNext: false },
    ]);
  },
);

test.each([multipart, sse])(
  'urql assembles coalesced sibling @defer and multi-item @stream payloads over %s',
  async accept => {
    const mixedSchema = buildTestSchema(`
      type Query { viewer: Person! numbers: [Int!]! }
      type Person { name: String! bio: String! role: String! }
    `);
    const runner = createRunner({
      schema: withIncrementalDirectives(mixedSchema),
      root: {
        viewer: { name: 'Zoë', bio: 'Writer', role: 'Editor' },
        numbers: [10, 20, 30, 40],
      },
    });
    const query = `
      {
        viewer {
          name
          ... @defer(label: "Bio") { bio }
          ... @defer(label: "Role") { role }
        }
        numbers @stream(initialCount: 1, label: "Nums")
      }
    `;
    const { results } = fetchResults(createFetchHandler(runner), 'query', query, accept);
    const snapshots = [];
    for await (const { data, hasNext, error } of results) {
      expect(error).toBeUndefined();
      snapshots.push({ data, hasNext });
    }
    expect(snapshots).toEqual([
      { data: { viewer: { name: 'Zoë' }, numbers: [10] }, hasNext: true },
      {
        data: {
          viewer: { name: 'Zoë', bio: 'Writer', role: 'Editor' },
          numbers: [10, 20, 30, 40],
        },
        hasNext: false,
      },
    ]);
  },
);

test.each([multipart, sse])(
  'urql assembles staggered async @defer and @stream coalesced via flushWindowMs over %s',
  async accept => {
    const mixedSchema = buildTestSchema(`
      type Query { viewer: Person! numbers: [Int!]! }
      type Person { name: String! bio: String! }
    `);
    const runner = createRunner({
      schema: withIncrementalDirectives(mixedSchema),
      root: { viewer: { name: 'Zoë' } },
      resolvers: {
        'Person.bio': async () => {
          await new Promise(resolve => setTimeout(resolve, 2));
          return 'Async bio';
        },
        'Query.numbers': async function* () {
          yield 1;
          await new Promise(resolve => setTimeout(resolve, 2));
          yield 2;
          await new Promise(resolve => setTimeout(resolve, 2));
          yield 3;
        },
      },
      incremental: { flushWindowMs: 25 },
    });
    const query = '{ viewer { name ... @defer { bio } } numbers @stream(initialCount: 1) }';
    const { results } = fetchResults(createFetchHandler(runner), 'query', query, accept);
    const snapshots = [];
    for await (const { data, hasNext, error } of results) {
      expect(error).toBeUndefined();
      snapshots.push({ data, hasNext });
    }
    expect(snapshots.at(0)).toEqual({
      data: { viewer: { name: 'Zoë' }, numbers: [1] },
      hasNext: true,
    });
    expect(snapshots.at(-1)).toEqual({
      data: { viewer: { name: 'Zoë', bio: 'Async bio' }, numbers: [1, 2, 3] },
      hasNext: false,
    });
    expect(snapshots.length).toBeLessThanOrEqual(3);
  },
);
