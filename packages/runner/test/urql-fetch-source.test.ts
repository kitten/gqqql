// @ref LLP 0016#verification-and-completion
import { schemaFromSDL } from '@gqqql/schema';
import { parseSchema } from '@gqqql/schema-parser';
import { createRequest, makeOperation } from '@urql/core';
import { makeFetchBody, makeFetchOptions, makeFetchSource } from '@urql/core/internal';
import { expect, test, vi } from 'vitest';
import { toAsyncIterable } from 'wonka';
import { createRunner } from '../src';

const url = 'https://example.test/graphql';
const json = 'application/graphql-response+json';
const sse = 'text/event-stream';
const multipart = 'multipart/mixed';
const schema = schemaFromSDL(parseSchema(`
  type Query { viewer: Person! }
  type Person { name: String!, bio: String! }
  type Subscription { greeting: String! }
`));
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
  run: (request: Request) => Promise<Response>, kind: 'query' | 'subscription', query: string, accept: string,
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
  const run = createRunner({ schema, root, incremental: true, resolvers: { 'Person.bio': bio } });
  const { fetch, results } = fetchResults(run, 'query', deferredQuery, accept);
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
  const run = createRunner({ schema, subscribeResolvers: { 'Subscription.greeting': subscribe } });
  const { fetch, results } = fetchResults(run, 'subscription', subscription, sse);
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
  const run = createRunner({ schema, subscribeResolvers: { 'Subscription.greeting': greetingEvents } });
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
    const run = createRunner({ schema, subscribeResolvers: { 'Subscription.greeting': subscribe } });
    expect((await run(post(subscription, accept))).status).toBe(406);
    expect(subscribe).not.toHaveBeenCalled();
  },
);

test.each([
  [`${multipart};q=0.3, ${sse};q=0.9`, sse],
  [`${sse};q=0.3, ${multipart};q=0.9`, multipart],
  [`${multipart};q=0, ${sse};q=0.9`, sse],
])('prefers the highest-quality incremental transport in %s', async (accept, expected) => {
  const response = await createRunner({ schema, root, incremental: true })(post(deferredQuery, accept));
  expect(response.status).toBe(200);
  expect(response.headers.get('Content-Type')?.split(';')[0].trim()).toBe(expected);
  expect(await response.text()).toContain('"hasNext":false');
});

test.each([false, true])('uses JSON for a query without pending work with incremental=%s', async incremental => {
  const run = createRunner({ schema, root, incremental });
  const response = await run(post('{ viewer { name } }', `${multipart}, ${sse};q=0.9, ${json};q=0.5`));
  expect(response.status).toBe(200);
  expect(response.headers.get('Content-Type')?.split(';')[0].trim()).toBe(json);
  expect(await response.json()).toEqual({ data: { viewer: { name: 'Zoë' } } });
});

test.each([undefined, '*/*', `${multipart};q=0, ${sse};q=0, ${json}`])(
  'uses an ordinary GraphQL response when Accept %s does not explicitly enable incremental delivery',
  async accept => {
    const run = createRunner({ schema, root, incremental: true });
    const response = await run(post(deferredQuery, accept));
    expect(response.headers.get('Content-Type')?.split(';')[0].trim()).toBe(json);
    expect(await response.json()).not.toHaveProperty('hasNext');
  },
);

test('rejects incremental directives with the option disabled even when a stream is accepted', async () => {
  const run = createRunner({ schema, root });
  const response = await run(post(deferredQuery, `${multipart}, ${json}`));
  expect(response.status).toBe(422);
  expect(response.headers.get('Content-Type')?.split(';')[0].trim()).toBe(json);
  expect(await response.json()).toEqual({ errors: [expect.objectContaining({ message: expect.stringContaining('@defer') })] });
});
