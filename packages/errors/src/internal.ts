import type { ResponseError } from './index';
import { causes, safeErrors } from './state';

export function safeError(error: unknown): ResponseError | undefined {
  return typeof error === 'object' && error !== null ? safeErrors.get(error) : undefined;
}

export function hasResponseErrorCause(error: ResponseError): boolean {
  return causes.has(error);
}
