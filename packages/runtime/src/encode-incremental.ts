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

const encoder = new TextEncoder();
const headers = '\r\nContent-Type: application/json; charset=utf-8\r\n\r\n';
const closing = encoder.encode('--\r\n');

export function encodeMultipart(
  payloads: AsyncIterable<GraphQLResult | IncrementalPayload>,
  boundary = '-',
): AsyncIterableIterator<Chunk> {
  return encodeFrames(payloads, false, boundary);
}

export function encodeEventStream(
  payloads: AsyncIterable<GraphQLResult | IncrementalPayload>,
): AsyncIterableIterator<Chunk> {
  return encodeFrames(payloads, false);
}

export function encodeFrames(
  payloads: AsyncIterable<GraphQLResult | IncrementalPayload>, mask: boolean, boundary?: string,
): AsyncIterableIterator<Chunk> {
  const input = interruptibleSource(payloads);
  let delimiter: string | undefined;
  let last = false;
  let stopped = false;
  // NOTE(@kitten): The active turn owns the input read.
  let queued: Promise<unknown> = Promise.resolve();

  return {
    [Symbol.asyncIterator]() { return this; },
    next() {
      if (stopped) return Promise.resolve(done);
      const turn = queued.then(async () => {
        if (stopped) return done;
        if (last) {
          stopped = true;
          await input.return();
          return done;
        }
        const first = delimiter === undefined;
        if (first && boundary !== undefined) {
          if (!boundary || boundary.length > 70 || /[^a-zA-Z0-9'()+_,.\/:? -]/.test(boundary) || boundary.endsWith(' ')) {
            stopped = true;
            throw new TypeError('Invalid multipart boundary');
          }
          delimiter = '--' + boundary;
        }
        try {
          const result = await input.next();
          if (stopped) return done;
          if (result.done) {
            stopped = true;
            return first ? done : { value: closing.slice(), done: false } as const;
          }
          const payload = result.value;
          last = delimiter !== undefined && (!('hasNext' in payload) || !payload.hasNext);
          const json = JSON.stringify(mask ? maskDelivery(payload) : payload);
          // NOTE(@kitten): Emit the next boundary with the current part.
          const value = encoder.encode(delimiter === undefined ? `data: ${json}\n\n` :
            `${first ? delimiter : ''}${headers}${json}\r\n${delimiter}${last ? '--\r\n' : ''}`);
          return stopped ? done : { value, done: false } as const;
        } catch (error) {
          stopped = true;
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
