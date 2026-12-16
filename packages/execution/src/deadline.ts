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

export function deadlinePassed(deadline: DeadlineOptions[typeof operationDeadline]): boolean {
  return typeof deadline === 'number'
    ? performance.now() >= deadline
    : deadline?.expired() === true;
}

export function fieldTimeout(path: ResponsePath): ResponseError {
  return { ...deadlineError, path };
}

export function hasTimeout(result: { readonly errors?: readonly ResponseError[] }): boolean {
  return result.errors?.some(error => error.extensions === deadlineError.extensions) === true;
}

export class ExecutionDeadline {
  private controller: AbortController | undefined;
  private composed: AbortSignal | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly parent: AbortSignal | undefined,
    private readonly end: number,
  ) {}

  get signal(): AbortSignal {
    if (this.composed) return this.composed;
    const signal = (this.controller ??= new AbortController()).signal;
    return (this.composed = this.parent ? AbortSignal.any([this.parent, signal]) : signal);
  }

  get activeSignal(): AbortSignal | undefined {
    return this.composed;
  }

  expired(): boolean {
    return this.composed?.reason === deadlineExceeded || performance.now() >= this.end;
  }

  expire(): void {
    this.controller?.abort(deadlineExceeded);
  }

  watch(): AbortSignal {
    const signal = this.signal;
    if (!signal.aborted && this.timer === undefined) this.arm(this.end - performance.now());
    return signal;
  }

  private arm(remaining: number): void {
    if (remaining <= 0) this.controller!.abort(deadlineExceeded);
    else {
      this.timer = setTimeout(
        () => this.arm(this.end - performance.now()),
        Math.min(2_147_483_647, Math.ceil(remaining)),
      );
    }
  }

  stop(): void {
    if (this.timer !== undefined) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
  }

  wait<T>(work: PromiseOrValue<T>, discard?: (value: T) => void): PromiseOrValue<T> {
    const remaining = this.end - performance.now();
    const expired = remaining <= 0;
    if (!pending(work)) {
      if (expired || this.composed?.reason === deadlineExceeded) {
        this.controller?.abort(deadlineExceeded);
        discard?.(work);
        throw deadlineExceeded;
      }
      return work;
    }
    const signal = this.signal;
    if (expired) this.controller!.abort(deadlineExceeded);
    if (!signal.aborted && this.timer === undefined) this.arm(remaining);
    return new Promise<T>((resolve, reject) => {
      const aborted = () => reject(signal.reason);
      if (signal.aborted) aborted();
      else signal.addEventListener('abort', aborted, { once: true });
      Promise.resolve(work).then(
        value => {
          signal.removeEventListener('abort', aborted);
          if (performance.now() >= this.end) this.controller!.abort(deadlineExceeded);
          if (signal.aborted) {
            aborted();
            discard?.(value);
          } else resolve(value);
        },
        error => {
          signal.removeEventListener('abort', aborted);
          if (performance.now() >= this.end) this.controller!.abort(deadlineExceeded);
          reject(signal.aborted ? signal.reason : error);
        },
      );
    });
  }
}
