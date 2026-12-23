import type { ErrorRecord } from '@gqqql/errors';

export type { ErrorRecord } from '@gqqql/errors';

type ReadonlyInput<T> = T extends (...args: never[]) => unknown
  ? T
  : T extends object
    ? { readonly [Key in keyof T]: ReadonlyInput<T[Key]> }
    : T;

/** An input map with read-only properties at every level. */
export type ValueMap<T = Record<string, unknown>> = ReadonlyInput<T>;
/** An error encountered while coercing a GraphQL value. */
export type CoercionFailure = { readonly ok: false; readonly error: ErrorRecord };
/** A coerced value or the first error encountered. */
export type CoercionResult<T = unknown> =
  | { readonly ok: true; readonly value: T }
  | CoercionFailure;

export function success<T>(value: T): CoercionResult<T> {
  return { ok: true, value };
}

export function failure(message: string): CoercionFailure {
  return { ok: false, error: { message } };
}

class InputFailure implements CoercionFailure {
  readonly ok = false;
  readonly error: ErrorRecord;
  readonly #segment: string | number;
  readonly #cause: CoercionFailure;
  readonly #extensions: ErrorRecord['extensions'];

  constructor(cause: CoercionFailure, segment: string | number) {
    this.#cause = cause;
    this.#segment = segment;
    this.#extensions = cause instanceof InputFailure ? cause.#extensions : cause.error.extensions;
    const head = this;
    this.error = {
      ...cause.error,
      extensions: {
        ...this.#extensions,
        get inputPath() {
          const path = [];
          let next: CoercionFailure = head;
          while (next instanceof InputFailure) {
            path.push(next.#segment);
            next = next.#cause;
          }
          return path;
        },
      },
    };
  }
}

export function atInput(result: CoercionFailure, segment: string | number): CoercionFailure {
  return new InputFailure(result, segment);
}

const emptyRecord = {};

export function map(): Record<string, unknown> {
  return { ...emptyRecord, __proto__: null };
}

const development = globalThis.process?.env?.NODE_ENV === 'development';

// @ref LLP 0009#field-plans
export function finishInput<T extends object>(value: T): T {
  if (development) Object.freeze(value);
  return value;
}

/** The shared empty map of input values. */
export const EMPTY_VALUES: ValueMap = finishInput(map());

export function own(record: ValueMap, key: string): unknown {
  return Object.hasOwn(record, key) ? record[key] : undefined;
}
