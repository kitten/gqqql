import type { ErrorRecord, ResponseError } from './index';
import { causes, safeErrors } from './state';

export function safeError(error: unknown): ResponseError | undefined {
  return typeof error === 'object' && error !== null ? safeErrors.get(error) : undefined;
}

let wrappedCauses: WeakMap<object, unknown> | undefined;

export function wrappedErrorCause(record: unknown): unknown {
  return typeof record === 'object' && record !== null ? wrappedCauses?.get(record) : undefined;
}

// @ref LLP 0018#execution-and-delivery
export function wrapErrorPreservingDisclosure(message: string, cause: unknown): ErrorRecord {
  const record = { message, cause };
  (wrappedCauses ??= new WeakMap()).set(record, cause);
  const safe = safeError(cause);
  if (safe) safeErrors.set(record, safe);
  return record;
}

export function hasResponseErrorCause(error: ResponseError): boolean {
  return causes.has(error);
}
