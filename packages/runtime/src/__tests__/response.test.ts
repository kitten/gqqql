import { createRequest, makeOperation } from '@urql/core';
import { makeFetchSource } from '@urql/core/internal';
import { expect, test } from 'vitest';
import { toAsyncIterable } from 'wonka';
import type { IncrementalPayload } from '@gqqql/execution';
import { encodeEventStream, encodeMultipart } from '../response';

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

test.each(transports)('cancelling $contentType interrupts a blocked payload read', async ({ encode }) => {
  let started!: () => void;
  const reading = new Promise<void>(resolve => { started = resolve; });
  let returned = 0;
  const source: AsyncIterable<IncrementalPayload> = {
    [Symbol.asyncIterator]() {
      return {
        next() {
          started();
          return new Promise(() => {});
        },
        async return() {
          returned++;
          return { done: true, value: undefined };
        },
      };
    },
  };
  const output = encode(source);
  const pending = output.next();
  await reading;
  expect(await output.return!()).toEqual({ done: true, value: undefined });
  expect(await pending).toEqual({ done: true, value: undefined });
  expect(returned).toBe(1);
});

test('serialises concurrent SSE reads and preserves frame order', async () => {
  let reads = 0;
  let release!: (result: IteratorResult<IncrementalPayload>) => void;
  let start!: () => void;
  const started = new Promise<void>(resolve => { start = resolve; });
  const first = new Promise<IteratorResult<IncrementalPayload>>(resolve => { release = resolve; });
  const output = encodeEventStream({
    [Symbol.asyncIterator]() {
      return {
        async next() {
          reads++;
          if (reads === 1) {
            start();
            return first;
          }
          return reads === 2 ? { value: payloads[1], done: false } : { value: undefined, done: true };
        },
      };
    },
  });

  const results = Promise.all([output.next(), output.next(), output.next()]);
  await started;
  expect(reads).toBe(1);
  release({ value: payloads[0], done: false });
  expect(await results).toEqual([
    { value: new TextEncoder().encode(`data: ${JSON.stringify(payloads[0])}\n\n`), done: false },
    { value: new TextEncoder().encode(`data: ${JSON.stringify(payloads[1])}\n\n`), done: false },
    { value: undefined, done: true },
  ]);
});

test('queued multipart reads close the source after the terminal part without another pull', async () => {
  let closed = 0;
  async function* source() {
    try {
      yield payloads[0];
      yield payloads[2];
      throw new Error('Read past terminal part');
    } finally {
      closed++;
    }
  }
  const output = encodeMultipart(source(), 'part');
  const [first, last, done] = await Promise.all([output.next(), output.next(), output.next()]);
  const decoder = new TextDecoder();
  expect(decoder.decode(first.value)).toMatch(/^--part\r\n/);
  expect(decoder.decode(last.value)).toMatch(/\r\n--part--\r\n$/);
  expect(done.done).toBe(true);
  expect(closed).toBe(1);
});

test('multipart closes a truncated sequence once and propagates source failures', async () => {
  async function* source(fail: boolean) {
    yield payloads[0];
    if (fail) throw new Error('Failed');
  }
  const truncated = encodeMultipart(source(false));
  await truncated.next();
  expect(new TextDecoder().decode((await truncated.next()).value)).toBe('--\r\n');
  expect((await truncated.next()).done).toBe(true);
  const failed = encodeMultipart(source(true));
  await failed.next();
  await expect(failed.next()).rejects.toThrow('Failed');
  expect((await failed.next()).done).toBe(true);
});

test('invalid multipart boundaries close the source without a pull', async () => {
  let closed = 0;
  const output = encodeMultipart({
    [Symbol.asyncIterator]() {
      return {
        async next() { throw new Error('Unexpected pull'); },
        async return() {
          closed++;
          return { done: true, value: undefined };
        },
      };
    },
  }, 'bad\r\nboundary');
  await expect(output.next()).rejects.toThrow('Invalid multipart boundary');
  expect((await output.next()).done).toBe(true);
  expect(closed).toBe(1);
});
