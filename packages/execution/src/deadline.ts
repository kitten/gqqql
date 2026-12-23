// @ref LLP 0018#execution-and-delivery
import type { ResponseError } from '@gqqql/errors';
import type { PromiseOrValue, ResponsePath } from './resolvers';
import { pending } from './resolver-values';

export const deadlineError: ResponseError = {
  message: 'The GraphQL operation deadline was exceeded.',
  extensions: { code: 'OPERATION_TIMEOUT' },
};
export const deadlineExceeded = Symbol('GraphQL operation deadline');
export const inputDeadlineExceeded = Symbol('GraphQL input deadline');
export const operationDeadline = Symbol.for('gqqql.execution.operationDeadline');

export interface DeadlineOptions {
  [operationDeadline]?: number | ExecutionDeadline;
}

export const iterableDeadlineStride = 1024;

export function deadlinePassed(deadline: DeadlineOptions[typeof operationDeadline]): boolean {
  return typeof deadline === 'number'
    ? deadline !== Infinity && performance.now() >= deadline
    : deadline?.expired() === true;
}

export function fieldTimeout(path: ResponsePath): ResponseError {
  return { ...deadlineError, path };
}

export function hasTimeout(result: { readonly errors?: readonly ResponseError[] }): boolean {
  return result.errors?.some(error => error.extensions === deadlineError.extensions) === true;
}

export class ExecutionDeadline {
  private tripped = false;
  private controller: AbortController | undefined;
  private composed: AbortSignal | undefined;
  private guard?: AbortSignal;
  private listener?: () => void;
  private notify?: () => void;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly parent: AbortSignal | undefined,
    private readonly end: number,
  ) {}

  get signal(): AbortSignal {
    if (this.composed) return this.composed;
    const controller = (this.controller ??= new AbortController());
    if (this.tripped && !this.guard) controller.abort(deadlineExceeded);
    const signal = controller.signal;
    return (this.composed = this.parent ? AbortSignal.any([this.parent, signal]) : signal);
  }

  get activeSignal(): AbortSignal | undefined {
    return this.composed;
  }

  expired(): boolean {
    if (this.tripped) return true;
    if (this.composed?.reason === deadlineExceeded) {
      this.tripped = true;
      return true;
    }
    if (this.end === Infinity) return false;

    if (performance.now() >= this.end) {
      this.tripped = true;
      return true;
    }
    return false;
  }

  expire(): void {
    this.tripped = true;
    if ((this.guard || this.notify) && !this.composed) void this.signal;
    this.controller?.abort(deadlineExceeded);
    if (this.notify) this.wake();
  }

  private wake(): void {
    if (!this.tripped && this.guard?.reason === deadlineExceeded) this.tripped = true;
    const notify = this.notify;
    this.notify = undefined;
    notify?.();
  }

  watch(): AbortSignal {
    const signal = this.signal;
    if (!signal.aborted && this.timer === undefined && this.end !== Infinity) {
      this.arm(this.end - performance.now());
    }
    return signal;
  }

  // @ref LLP 0018#execution-and-delivery
  watchTimeout(abort: () => void): void {
    this.notify = abort;
    if (this.end !== Infinity) this.arm(this.end - performance.now());
  }

  private arm(remaining: number): void {
    if (remaining <= 0) {
      this.timer = undefined;
      this.expire();
    } else {
      this.timer = setTimeout(
        () => this.arm(this.end - performance.now()),
        Math.min(2_147_483_647, Math.ceil(remaining)),
      );
    }
  }

  stop(): void {
    if (this.listener) {
      this.guard!.removeEventListener('abort', this.listener);
      this.listener = undefined;
    }
    this.notify = undefined;
    if (this.timer !== undefined) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
  }

  // @ref LLP 0018#execution-and-delivery
  observeExecution(source: unknown, abort: () => void): boolean {
    if (!this.guard || source !== this.parent) return false;
    if (this.guard.aborted || this.composed?.aborted) abort();
    else this.notify = abort;
    return true;
  }

  private remaining(): number {
    if (this.tripped) return 0;
    const remaining = this.end === Infinity ? Infinity : this.end - performance.now();
    return this.composed?.reason === deadlineExceeded ? 0 : remaining;
  }

  wait<T>(
    work: PromiseOrValue<T>,
    discard?: (value: T, timedOut?: boolean) => void,
  ): PromiseOrValue<T> {
    const remaining = this.remaining();
    if (pending(work)) return this.suspend(work, remaining, discard);
    if (remaining <= 0) {
      this.expire();
      discard?.(work, true);
      throw deadlineExceeded;
    }
    return work;
  }

  // @ref LLP 0018#execution-and-delivery
  waitForContext<T>(work: Promise<T>, inlineParent?: 'private' | 'caller'): Promise<T> {
    return this.suspend(work, this.remaining(), undefined, inlineParent);
  }

  private finishWait(signal: AbortSignal, aborted: () => void): boolean {
    if (signal === this.guard) this.notify = undefined;
    else signal.removeEventListener('abort', aborted);
    if (this.expired()) this.expire();
    return signal.aborted || this.tripped;
  }

  private suspend<T>(
    work: PromiseLike<T>,
    remaining: number,
    discard?: (value: T, timedOut?: boolean) => void,
    inlineParent?: 'private' | 'caller',
  ): Promise<T> {
    const expired = remaining <= 0;
    const guard =
      inlineParent && this.parent && !expired
        ? (this.composed ??
          (inlineParent === 'private' ? this.parent : AbortSignal.any([this.parent])))
        : undefined;
    const signal = guard ?? this.signal;
    if (expired) this.expire();
    if (!signal.aborted && this.timer === undefined && this.end !== Infinity) this.arm(remaining);
    return new Promise<T>((resolve, reject) => {
      let outcome: 'timeout' | 'abort' | undefined;
      const aborted = () => {
        if (!outcome) {
          outcome = this.tripped || signal.reason === deadlineExceeded ? 'timeout' : 'abort';
        }
        reject(this.signal.reason);
      };
      if (signal.aborted) aborted();
      else if (guard) {
        this.guard = guard;
        this.notify = aborted;
        this.listener = this.wake.bind(this);
        guard.addEventListener('abort', this.listener, { once: true });
      } else signal.addEventListener('abort', aborted, { once: true });
      Promise.resolve(work).then(
        value => {
          if (this.finishWait(signal, aborted)) {
            aborted();
            discard?.(value, outcome === 'timeout');
          } else resolve(value);
        },
        error => {
          if (this.finishWait(signal, aborted)) aborted();
          else reject(error);
        },
      );
    });
  }
}
