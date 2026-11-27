// @ref LLP 0009#executor
import type { ExecutionResult } from '@gqqql/response';
import type { PromiseOrValue } from './resolvers';

const done = { done: true, value: undefined } as const;

export function isSourceStream(value: unknown): value is AsyncIterable<unknown> {
  return value !== null && typeof value === 'object' &&
    Symbol.asyncIterator in value && typeof value[Symbol.asyncIterator] === 'function';
}

export function responseStream(
  source: AsyncIterable<unknown>,
  execute: (event: unknown, signal: AbortSignal) => PromiseOrValue<ExecutionResult>,
  signal?: AbortSignal,
): AsyncIterableIterator<ExecutionResult> {
  const iterator = source[Symbol.asyncIterator]();
  const controller = new AbortController();
  let stopped = false;
  let sourceClosed = false;
  let pulls: Promise<unknown> = Promise.resolve();
  let deliveries: Promise<unknown> = Promise.resolve();
  let release!: (value: typeof done) => void;
  const cancelled = new Promise<typeof done>(resolve => { release = resolve; });

  async function close(cancelPending = true): Promise<typeof done> {
    if (stopped) return done;
    stopped = true;
    signal?.removeEventListener('abort', abort);
    controller.abort(signal?.reason);
    if (cancelPending) release(done);
    if (!sourceClosed) {
      sourceClosed = true;
      await iterator.return?.();
    }
    return done;
  }

  function abort(): void {
    void close().catch(() => undefined);
  }

  if (signal?.aborted) abort();
  else signal?.addEventListener('abort', abort, { once: true });

  return {
    [Symbol.asyncIterator]() { return this; },
    next() {
      if (stopped) return Promise.resolve(done);
      const pull = pulls.then(async () => {
        if (stopped || sourceClosed) return done;
        try {
          const result = await Promise.race([iterator.next(), cancelled]);
          if (result.done) sourceClosed = true;
          return result;
        } catch (cause) {
          sourceClosed = true;
          throw cause;
        }
      });
      pulls = pull.catch(() => undefined);
      const event = pull.then(async result => {
        if (stopped || result.done) return done;
        const value = await execute(result.value, controller.signal);
        return stopped ? done : { done: false, value } as const;
      });
      // Start event work as soon as the source yields, and keep response
      // delivery in source order even when a later event settles first.
      const outcome = event.then(value => ({ value } as const), error => ({ error } as const));
      const ordered = deliveries.then(async () => {
        const result = await outcome;
        if (stopped) return done;
        if ('error' in result) {
          await close(false);
          throw result.error;
        }
        if (result.value.done) await close(false);
        return result.value;
      });
      deliveries = ordered.catch(() => undefined);
      return Promise.race([ordered, cancelled]);
    },
    return: () => close(),
    async throw(cause) {
      await close();
      throw cause;
    },
  };
}
