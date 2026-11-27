// @ref LLP 0016#scope
import { serialize, type GraphQLResult } from '@gqqql/response';

type Chunk = Uint8Array<ArrayBuffer>;
const done = { done: true, value: undefined } as const;
const encoder = new TextEncoder();

export function streamBody(
  chunks: AsyncIterable<Chunk>, signal: AbortSignal,
): ReadableStream<Chunk> {
  const iterator = chunks[Symbol.asyncIterator]();
  let closed = false;
  let abort: () => void;

  function stop(): boolean {
    if (closed) return false;
    closed = true;
    signal.removeEventListener('abort', abort);
    return true;
  }

  return new ReadableStream<Chunk>({
    start(controller) {
      abort = () => {
        if (!stop()) return;
        controller.close();
        void iterator.return?.().catch(() => undefined);
      };
      if (signal.aborted) abort();
      else signal.addEventListener('abort', abort, { once: true });
    },
    async pull(controller) {
      try {
        const chunk = await iterator.next();
        if (closed) return;
        if (chunk.done) {
          stop();
          controller.close();
        } else {
          controller.enqueue(chunk.value);
        }
      } catch (error) {
        if (stop()) {
          controller.error(error);
          void iterator.return?.().catch(() => undefined);
        }
      }
    },
    async cancel() {
      if (stop()) await iterator.return?.();
    },
  }, { highWaterMark: 0 });
}

export function prepend<T>(initial: T, source?: AsyncIterator<T>): AsyncIterableIterator<T> {
  let first = true;
  let closed = false;
  return {
    [Symbol.asyncIterator]() { return this; },
    next() {
      if (closed) return Promise.resolve(done);
      if (first) {
        first = false;
        return Promise.resolve({ done: false, value: initial });
      }
      return source?.next() ?? Promise.resolve(done);
    },
    async return() {
      if (!closed) {
        closed = true;
        await source?.return?.();
      }
      return done;
    },
  };
}

export function subscriptionEvents(source: AsyncIterator<GraphQLResult>): AsyncIterableIterator<Chunk> {
  let closed = false;
  let complete = false;
  return {
    [Symbol.asyncIterator]() { return this; },
    async next() {
      if (closed) return done;
      if (complete) {
        closed = true;
        // Empty data dispatches the named event in EventSource without
        // appearing as another JSON value to urql's Fetch client.
        return { done: false, value: encoder.encode('event: complete\ndata:\n\n') };
      }
      let result: IteratorResult<GraphQLResult>;
      try {
        result = await source.next();
      } catch {
        if (closed) return done;
        complete = true;
        return { done: false, value: nextEvent({ errors: [{ message: 'The subscription source failed.' }] }) };
      }
      if (closed) return done;
      if (result.done) {
        closed = true;
        return { done: false, value: encoder.encode('event: complete\ndata:\n\n') };
      }
      return { done: false, value: nextEvent(result.value) };
    },
    async return() {
      if (!closed) {
        closed = true;
        await source.return?.();
      }
      return done;
    },
  };
}

function nextEvent(result: GraphQLResult): Chunk {
  return encoder.encode('event: next\ndata: ' + serialize(result) + '\n\n');
}
