// @ref LLP 0009#executor
import type { ExecutionResult } from './response';
import { pending, type PromiseOrValue } from './resolvers';
import { ExecutionDeadline, hasTimeout } from './deadline';

const done = { done: true, value: undefined } as const;

export function isSourceStream(value: unknown): value is AsyncIterable<unknown> {
  return value !== null && typeof value === 'object' &&
    Symbol.asyncIterator in value && typeof value[Symbol.asyncIterator] === 'function';
}

export interface AbortSource {
  readonly aborted: boolean;
  readonly reason: unknown;
  addEventListener(type: 'abort', abort: () => void, options: { once: true }): void;
  removeEventListener(type: 'abort', abort: () => void): void;
}

export function onAbort(source: AbortSource | undefined, abort: () => void): void {
  if (source?.aborted) abort();
  else source?.addEventListener('abort', abort, { once: true });
}

export class StreamCancellation implements AbortSource {
  #active?: Set<() => void>;
  #controller?: AbortController;
  #aborted = false;
  #reason?: unknown;

  get aborted(): boolean { return this.#aborted; }
  get reason(): unknown { return this.#aborted && this.#reason === undefined ? this.signal.reason : this.#reason; }

  get signal(): AbortSignal {
    if (!this.#controller) {
      this.#controller = new AbortController();
      if (this.aborted) this.#controller.abort(this.#reason);
    }
    return this.#controller.signal;
  }

  addEventListener(_type: 'abort', abort: () => void): void {
    (this.#active ??= new Set()).add(abort);
  }

  removeEventListener(_type: 'abort', abort: () => void): void {
    this.#active?.delete(abort);
  }

  abort(reason?: unknown): void {
    if (this.#aborted) return;
    this.#aborted = true;
    this.#reason = reason;
    const active = this.#active;
    this.#active = undefined;
    this.#controller?.abort(reason);
    if (active) for (const abort of active) abort();
  }
}

type Result = IteratorResult<ExecutionResult>;
interface Read {
  resolve(result: Result): void;
  reject(error: unknown): void;
  next?: Read;
  outcome?: Result | { error: unknown };
}

export function responseStream(
  source: AsyncIterable<unknown>,
  execute: (event: unknown, cancellation: StreamCancellation, deadline?: ExecutionDeadline) => PromiseOrValue<ExecutionResult>,
  signal?: AbortSignal,
  deadlineMs = Infinity,
): AsyncIterableIterator<ExecutionResult> {
  const iterator = source[Symbol.asyncIterator]();
  const cancellation = new StreamCancellation();
  let exhausted = false;
  let yielding = false;
  let head: Read | undefined;
  let tail: Read | undefined;
  let pulling: Read | undefined;

  async function close(): Promise<typeof done> {
    if (cancellation.aborted) return done;
    signal?.removeEventListener('abort', abort);
    cancellation.abort(signal?.reason);
    while (head) {
      head.resolve(done);
      const current = head;
      head = current.next;
      current.next = undefined;
    }
    tail = pulling = undefined;
    if (!exhausted) await iterator.return?.();
    return done;
  }

  function abort(): void {
    void close().catch(() => undefined);
  }

  function publish(): void {
    yielding = false;
    if (!head?.outcome || cancellation.aborted) return;
    const current = head;
    const result = head.outcome;
    head = current.next;
    if (!head) tail = undefined;
    if ('error' in result) {
      try { current.reject(result.error); } finally { abort(); }
      return;
    }
    current.resolve(result);
    if (result.done || hasTimeout(result.value)) abort();
    else if (head) {
      // NOTE(@kitten): The consumer may return before the next buffered delivery.
      yielding = true;
      queueMicrotask(publish);
    }
  }

  async function pull(): Promise<void> {
    const read = pulling;
    if (!read || cancellation.aborted) return;
    let deadline: ExecutionDeadline | undefined;
    try {
      const result = await iterator.next();
      if (cancellation.aborted) return;
      if (result.done) {
        exhausted = true;
        read.outcome = done;
      } else {
        pulling = read.next;
        if (pulling) queueMicrotask(pull);
        if (deadlineMs !== Infinity) deadline = new ExecutionDeadline(undefined, performance.now() + deadlineMs);
        const value = execute(result.value, cancellation, deadline);
        read.outcome = { done: false, value: pending(value) ? await value : value };
      }
    } catch (error) {
      read.outcome = { error };
    } finally {
      deadline?.stop();
    }
    if (read === head && !yielding) publish();
  }

  onAbort(signal, abort);

  return {
    [Symbol.asyncIterator]() { return this; },
    next() {
      if (cancellation.aborted) return Promise.resolve(done);
      return new Promise<Result>((resolve, reject) => {
        const read = { resolve, reject };
        if (tail) tail.next = read;
        else head = read;
        tail = read;
        if (!pulling) {
          pulling = read;
          queueMicrotask(pull);
        }
      });
    },
    return: close,
    async throw(cause) {
      await close();
      throw cause;
    },
  };
}
