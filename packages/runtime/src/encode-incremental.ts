// @ref LLP 0010#scope
import type { GraphQLResult, IncrementalPayload } from '@gqqql/execution';
import { maskDelivery } from './masking';

type Chunk = Uint8Array<ArrayBuffer>;
const done = { done: true, value: undefined } as const;
type Resolve = (result: IteratorResult<Chunk>) => void;
type Reject = (error: unknown) => void;

const invalidBoundary = /[^a-zA-Z0-9'()+_,.\/:? -]/;
const encoder = new TextEncoder();
const headers = '\r\nContent-Type: application/json; charset=utf-8\r\n\r\n';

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
  const input = payloads[Symbol.asyncIterator]();
  let delimiter: string | undefined;
  let last = false;
  let stopped = false;
  let active: Resolve | undefined;
  let failure: Reject | undefined;
  let waiting: { resolve: Resolve; reject: Reject }[] | undefined;

  function finish() {
    stopped = true;
    active = failure = undefined;
    if (waiting) for (const waiter of waiting) waiter.resolve(done);
    waiting = undefined;
  }

  async function read() {
    if (stopped) return;
    const resolve = active!;
    const reject = failure!;
    const started = delimiter !== undefined;
    let pulling = false;
    try {
      if (last) {
        stopped = true;
        await input.return?.();
        resolve(done);
        finish();
        return;
      }
      if (!started && boundary !== undefined) {
        if (!boundary || boundary.length > 70 || invalidBoundary.test(boundary) || boundary.endsWith(' ')) {
          throw new TypeError('Invalid multipart boundary');
        }
        delimiter = '--' + boundary;
      }
      pulling = true;
      const result = await input.next();
      pulling = false;
      if (stopped) return;
      if (result.done) {
        resolve(started ? { value: encoder.encode('--\r\n'), done: false } : done);
        finish();
        return;
      }
      const payload = result.value;
      last = delimiter !== undefined && (!('hasNext' in payload) || !payload.hasNext);
      const json = JSON.stringify(mask ? maskDelivery(payload) : payload);
      // NOTE(@kitten): Emit the next boundary with the current part.
      const value = encoder.encode(delimiter === undefined ? `data: ${json}\n\n` :
        `${started ? '' : delimiter}${headers}${json}\r\n${delimiter}${last ? '--\r\n' : ''}`);
      resolve({ value, done: false });
    } catch (error) {
      if (!stopped) {
        stopped = true;
        try {
          const closing = input.return?.();
          // NOTE(@kitten): A blocked return can outlive a rejected pull.
          if (pulling) void closing?.catch(() => undefined);
          else await closing;
        } catch {}
      }
      reject(error);
      finish();
      return;
    }
    active = failure = undefined;
    const next = waiting?.shift();
    if (next) request(next.resolve, next.reject);
  }

  function request(resolve: Resolve, reject: Reject) {
    if (active) {
      (waiting ??= []).push({ resolve, reject });
      return;
    }
    active = resolve;
    failure = reject;
    // NOTE(@kitten): Let the consumer cancel before entering a blocked generator.
    queueMicrotask(read);
  }

  return {
    [Symbol.asyncIterator]() { return this; },
    next() {
      return stopped ? Promise.resolve(done) : new Promise<IteratorResult<Chunk>>(request);
    },
    async return() {
      if (!stopped) {
        active?.(done);
        finish();
        await input.return?.();
      }
      return done;
    },
  };
}
