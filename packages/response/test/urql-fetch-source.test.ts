import { createRequest, makeOperation } from '@urql/core';
import { makeFetchSource } from '@urql/core/internal';
import { expect, test } from 'vitest';
import { toAsyncIterable } from 'wonka';
import { encodeEventStream, encodeMultipart, type IncrementalPayload } from '../src';

const initialData = {
  viewer: { friends: [{ name: 'Zoë', profile: { handle: 'zoe' } }] },
};
const deferredData = {
  viewer: { friends: [{ name: 'Zoë', profile: { handle: 'zoe', bio: 'First\nline' } }] },
};
const finalData = {
  viewer: { friends: [...deferredData.viewer.friends, { name: 'Inez', profile: null }] },
};

const payloads: readonly IncrementalPayload[] = [
  {
    data: initialData,
    pending: [{ id: 'profile', path: ['viewer', 'friends', 0], label: 'Profile' }],
    hasNext: true,
  },
  {
    pending: [{ id: 'friends', path: ['viewer', 'friends'], label: 'Friends' }],
    incremental: [{ id: 'profile', subPath: ['profile'], data: { bio: 'First\nline' } }],
    completed: [{ id: 'profile' }],
    hasNext: true,
  },
  {
    incremental: [{ id: 'friends', subPath: [1], items: [{ name: 'Inez', profile: null }] }],
    completed: [{ id: 'friends' }],
    extensions: { delivered: true },
    hasNext: false,
  },
];

const transports = [
  {
    contentType: 'multipart/mixed; boundary="graphql-part"',
    encode: (source: AsyncIterable<IncrementalPayload>) => encodeMultipart(source, 'graphql-part'),
  },
  { contentType: 'text/event-stream', encode: encodeEventStream },
];

function bodyFrom(chunks: AsyncIterable<Uint8Array<ArrayBuffer>>) {
  const iterator = chunks[Symbol.asyncIterator]();
  return new ReadableStream<Uint8Array<ArrayBuffer>>({
    async pull(controller) {
      const next = await iterator.next();
      if (next.done) controller.close();
      else controller.enqueue(next.value);
    },
    async cancel() {
      await iterator.return?.();
    },
  }, { highWaterMark: 0 });
}

test.each(transports)('urql assembles incremental $contentType responses', async ({ contentType, encode }) => {
  let pulls = 0;
  async function* source() {
    for (const payload of payloads) {
      pulls++;
      yield payload;
    }
  }

  const url = 'https://example.test/graphql';
  const request = createRequest('{ viewer { friends { name profile { handle bio } } } }', {});
  const operation = makeOperation('query', request, {
    url,
    requestPolicy: 'network-only',
    fetch: async () => new Response(bodyFrom(encode(source())), {
      headers: { 'Content-Type': contentType },
    }),
  });
  const results = toAsyncIterable(makeFetchSource(operation, url, {}));
  const snapshots = [];
  for await (const { data, hasNext, extensions, error } of results) {
    expect(error).toBeUndefined();
    snapshots.push({ data, hasNext, extensions });
    expect(pulls).toBe(snapshots.length);
  }
  expect(snapshots).toEqual([
    { data: initialData, hasNext: true, extensions: undefined },
    { data: deferredData, hasNext: true, extensions: undefined },
    { data: finalData, hasNext: false, extensions: { delivered: true } },
  ]);
});

test.each(transports)('cancelling $contentType returns its source iterator', async ({ encode }) => {
  let returned = false;
  async function* source() {
    try {
      yield* payloads;
    } finally {
      returned = true;
    }
  }

  const reader = bodyFrom(encode(source())).getReader();
  expect((await reader.read()).done).toBe(false);
  await reader.cancel();
  expect(returned).toBe(true);
});
