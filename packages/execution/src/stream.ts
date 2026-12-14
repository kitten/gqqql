// @ref LLP 0009#executor
import type { ExecutionResult } from './response';
import { pending, type PromiseOrValue } from './resolvers';
import { ExecutionDeadline, hasTimeout } from './deadline';

const done = { done: true, value: undefined } as const;

export function isSourceStream(value: unknown): value is AsyncIterable<unknown> {
  return value !== null && typeof value === 'object' &&
    Symbol.asyncIterator in value && typeof value[Symbol.asyncIterator] === 'function';
}

interface Cancellable { abort(): void }

export class StreamCancellation {
  private active?: Set<Cancellable>;
  private controller?: AbortController;
  #aborted = false;
  #reason?: unknown;

  get aborted(): boolean { return this.#aborted; }
  get reason(): unknown { return this.#reason; }

  get signal(): AbortSignal {
    if (!this.controller) {
      this.controller = new AbortController();
      if (this.aborted) this.controller.abort(this.reason);
    }
    return this.controller.signal;
  }

  add(work: Cancellable): void {
    if (this.aborted) work.abort();
    else (this.active ??= new Set()).add(work);
  }

  delete(work: Cancellable): void {
    this.active?.delete(work);
  }

  abort(reason?: unknown): void {
    if (this.#aborted) return;
    this.#aborted = true;
    this.#reason = reason;
    const active = this.active;
    this.active = undefined;
    this.controller?.abort(reason);
    if (active) for (const work of active) work.abort();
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

  function release(): void {
    while (head) {
      head.resolve(done);
      const current = head;
      head = current.next;
      current.next = undefined;
    }
    tail = pulling = undefined;
  }

  async function close(cancelPending = true): Promise<typeof done> {
    if (cancellation.aborted) return done;
    signal?.removeEventListener('abort', abort);
    cancellation.abort(signal?.reason);
    if (cancelPending) release();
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
      const reject = () => current.reject(result.error);
      void close(false).then(reject, reject).finally(release);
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

  if (signal?.aborted) abort();
  else signal?.addEventListener('abort', abort, { once: true });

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
    return: () => close(),
    async throw(cause) {
      await close();
      throw cause;
    },
  };
}
