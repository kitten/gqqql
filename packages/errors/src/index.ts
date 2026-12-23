// @ref LLP 0003#error-records
import { causes, safeErrors } from './state';

/** A GraphQL error with optional source locations, response path, schema coordinate and cause. */
export interface ErrorRecord {
  readonly message: string;
  readonly locations?: readonly SourceLocation[];
  readonly path?: readonly (string | number)[];
  readonly coordinate?: string;
  readonly extensions?: Readonly<Record<string, unknown>>;
  readonly cause?: unknown;
}

/** A syntax error with the source text and a zero-based UTF-16 offset. */
export interface SyntaxErrorRecord extends ErrorRecord {
  readonly kind: 'syntax';
  readonly source: string;
  readonly offset: number;
}

/** A one-based line and column in GraphQL source text. */
export interface SourceLocation {
  readonly line: number;
  readonly column: number;
}

/** An entry in the `errors` array of a GraphQL response. */
export interface ResponseError {
  readonly message: string;
  readonly locations?: readonly SourceLocation[];
  readonly path?: readonly (string | number)[];
  readonly extensions?: Readonly<Record<string, unknown>>;
}

/** Marks the message and optional extensions as safe to expose and returns the original error. */
export function markSafeError<ErrorValue extends { readonly message: string }>(
  error: ErrorValue,
  extensions?: ResponseError['extensions'],
): ErrorValue {
  if (typeof error !== 'object' || error === null || typeof error.message !== 'string') {
    throw new TypeError('markSafeError requires an error object with a message.');
  }
  safeErrors.set(error, extensions === undefined ? error : { message: error.message, extensions });
  return error;
}

/** Returns the cause of a formatted error, or `undefined` if none was recorded. */
export function responseErrorCause(error: ResponseError): unknown {
  return causes.get(error);
}

/** Creates a syntax error record at a UTF-16 offset in the source. */
export function syntaxError(source: string, offset: number, message: string): SyntaxErrorRecord {
  return { kind: 'syntax', source, offset, message };
}

type SyntaxLocationFields = Pick<SyntaxErrorRecord, 'kind' | 'source' | 'offset'>;

function hasSyntaxLocation(error: unknown): error is SyntaxLocationFields {
  return (
    error !== null &&
    typeof error === 'object' &&
    'kind' in error &&
    error.kind === 'syntax' &&
    'offset' in error &&
    typeof error.offset === 'number' &&
    'source' in error &&
    typeof error.source === 'string'
  );
}

/** Checks whether a value is a syntax error record. */
export function isSyntaxError(error: unknown): error is SyntaxErrorRecord {
  return hasSyntaxLocation(error) && 'message' in error && typeof error.message === 'string';
}

/** Finds the line and column at a UTF-16 offset, counting columns in Unicode code points. */
export function syntaxLocation({
  source,
  offset,
}: Pick<SyntaxErrorRecord, 'source' | 'offset'>): SourceLocation {
  const prefix = source.slice(0, Math.max(0, offset));
  let line = 1,
    start = 0;
  for (let lf = prefix.indexOf('\n'); lf !== -1; lf = prefix.indexOf('\n', start)) {
    line++;
    start = lf + 1;
  }

  for (let cr = prefix.indexOf('\r'); cr !== -1; cr = prefix.indexOf('\r', cr + 1)) {
    if (prefix.charCodeAt(cr + 1) !== 10) line++;
    if (cr >= start) start = cr + 1;
  }

  let column = 1;
  for (let index = start; index < prefix.length; index++) {
    if (source.codePointAt(index)! > 0xffff) index++;
    column++;
  }

  return { line, column };
}

/** Formats an error for a GraphQL response, computing syntax locations as needed. */
export function formatError(error: ErrorRecord): ResponseError {
  const { message, path, coordinate, extensions, locations } = error;
  const response: { -readonly [K in keyof ResponseError]: ResponseError[K] } = { message };
  if (locations !== undefined) response.locations = locations;
  else if (hasSyntaxLocation(error)) response.locations = [syntaxLocation(error)];
  if (path !== undefined) response.path = path;
  if (coordinate !== undefined) {
    response.extensions = extensions === undefined ? { coordinate } : { ...extensions, coordinate };
  } else if (extensions !== undefined) response.extensions = extensions;
  if (Object.hasOwn(error, 'cause')) causes.set(response, error.cause);
  return response;
}
