import type { ErrorRecord } from '@gqqql/errors';

export type { ErrorRecord } from '@gqqql/errors';

type ReadonlyInput<T> = T extends (...args: never[]) => unknown ? T
  : T extends object ? { readonly [Key in keyof T]: ReadonlyInput<T[Key]> }
  : T;

export type ValueMap<T = Record<string, unknown>> = ReadonlyInput<T>;
export type CoercionFailure = { readonly ok: false; readonly error: ErrorRecord };
export type CoercionResult<T = unknown> =
  | { readonly ok: true; readonly value: T }
  | CoercionFailure;

export function success<T>(value: T): CoercionResult<T> {
  return { ok: true, value };
}

export function failure(message: string): CoercionFailure {
  return { ok: false, error: { message } };
}

export function atInput(result: CoercionFailure, segment: string | number): CoercionFailure {
  const { error } = result;
  const path = error.extensions?.inputPath as readonly (string | number)[] | undefined;
  return {
    ok: false,
    error: { ...error, extensions: { ...error.extensions, inputPath: [segment, ...(path ?? [])] } },
  };
}

const emptyRecord = {};

export function map(): Record<string, unknown> {
  return { ...emptyRecord, __proto__: null };
}

export const EMPTY_VALUES: ValueMap = Object.freeze(map());

export function own(record: ValueMap, key: string): unknown {
  return Object.hasOwn(record, key) ? record[key] : undefined;
}
