// @ref LLP 0010#scope
import type { GraphQLResult, IncrementalPayload } from '@gqqql/execution';
import { maskDelivery } from './masking';

type Chunk = Uint8Array<ArrayBuffer>;
const done = { done: true, value: undefined } as const;
type CloseableIterator<T> = AsyncIterableIterator<T> & { return(): Promise<typeof done> };

function interruptibleSource<T>(source: AsyncIterable<T>): CloseableIterator<T> {
  const input = source[Symbol.asyncIterator]();
  let closed = false;
  let cancelRead: (() => void) | undefined;

  async function closeSource(): Promise<typeof done> {
    if (!closed) {
      closed = true;
      cancelRead?.();
      await input.return?.();
    }
    return done;
  }

  return {
    [Symbol.asyncIterator]() { return this; },
    next() {
      if (closed) return Promise.resolve(done);
      return new Promise<IteratorResult<T>>((resolve, reject) => {
        cancelRead = () => resolve(done);
        Promise.resolve().then(() => closed ? done : input.next()).then(result => {
          cancelRead = undefined;
          if (result.done) closed = true;
          resolve(result);
        }, error => {
          cancelRead = undefined;
          void closeSource().catch(() => undefined);
          reject(error);
        });
      });
    },
    return: closeSource,
  };
}

function interruptibleChunks<T>(
  source: AsyncIterable<T>,
  encode: (values: AsyncIterable<T>) => AsyncGenerator<Chunk, void, unknown>,
): AsyncIterableIterator<Chunk> {
  const input = interruptibleSource(source);
  const output = encode(input);
  let stopped = false;
  return {
    [Symbol.asyncIterator]() { return this; },
    async next() {
      if (stopped) return done;
      const result = await output.next();
      return stopped ? done : result;
    },
    async return() {
      stopped = true;
      await Promise.all([input.return(), output.return()]);
      return done;
    },
  };
}

export function encodeMultipart(
  payloads: AsyncIterable<GraphQLResult | IncrementalPayload>,
  boundary = '-',
): AsyncIterableIterator<Chunk> {
  return encodeMultipartReply(payloads, boundary, false);
}

export function encodeMultipartReply(
  payloads: AsyncIterable<GraphQLResult | IncrementalPayload>, boundary: string, mask: boolean,
): AsyncIterableIterator<Chunk> {
  return interruptibleChunks(payloads, source => multipart(source, boundary, mask));
}

async function* multipart(
  payloads: AsyncIterable<GraphQLResult | IncrementalPayload>, boundary: string, mask: boolean,
): AsyncGenerator<Chunk, void, unknown> {
  if (!boundary || boundary.length > 70 || /[^a-zA-Z0-9'()+_,.\/:? -]/.test(boundary) ||
    boundary.endsWith(' ')) {
    throw new TypeError('Invalid multipart boundary');
  }
  const encoder = new TextEncoder();
  const delimiter = `--${boundary}`;
  const headers = '\r\nContent-Type: application/json; charset=utf-8\r\n\r\n';
  let first = true;
  for await (const payload of payloads) {
    const last = !('hasNext' in payload) || !payload.hasNext;
    // NOTE(@kitten): Emit the next boundary with the current part.
    yield encoder.encode(
      `${first ? delimiter : ''}${headers}${JSON.stringify(mask ? maskDelivery(payload) : payload)}\r\n${delimiter}${last ? '--\r\n' : ''}`,
    );
    if (last) return;
    first = false;
  }
  if (!first) yield encoder.encode('--\r\n');
}

export function encodeEventStream(
  payloads: AsyncIterable<GraphQLResult | IncrementalPayload>,
): AsyncIterableIterator<Chunk> {
  return encodeEventStreamReply(payloads, false);
}

export function encodeEventStreamReply(
  payloads: AsyncIterable<GraphQLResult | IncrementalPayload>, mask: boolean,
): AsyncIterableIterator<Chunk> {
  const input = interruptibleSource(payloads);
  let encoder: TextEncoder | undefined;
  let stopped = false;
  // NOTE(@kitten): The active turn owns the input read.
  let queued: Promise<unknown> = Promise.resolve();

  return {
    [Symbol.asyncIterator]() { return this; },
    next() {
      if (stopped) return Promise.resolve(done);
      const turn = queued.then(async () => {
        if (stopped) return done;
        const result = await input.next();
        if (stopped || result.done) return done;
        try {
          const payload = mask ? maskDelivery(result.value) : result.value;
          const value = (encoder ??= new TextEncoder()).encode(`data: ${JSON.stringify(payload)}\n\n`);
          return stopped ? done : { value, done: false } as const;
        } catch (error) {
          await input.return().catch(() => undefined);
          throw error;
        }
      });
      queued = turn.catch(() => undefined);
      return turn;
    },
    async return() {
      stopped = true;
      await input.return();
      return done;
    },
  };
}
