// @ref LLP 0003#error-records
export interface ErrorRecord {
  readonly message: string;
  readonly locations?: readonly SourceLocation[];
  readonly path?: readonly (string | number)[];
  readonly coordinate?: string;
  readonly extensions?: Readonly<Record<string, unknown>>;
  readonly cause?: unknown;
}

export interface SyntaxErrorRecord extends ErrorRecord {
  readonly kind: 'syntax';
  readonly source: string;
  // NOTE(@kitten): Zero-based UTF-16 offset in source.
  readonly offset: number;
}

export interface SourceLocation {
  readonly line: number;
  readonly column: number;
}

export interface ResponseError {
  readonly message: string;
  readonly locations?: readonly SourceLocation[];
  readonly path?: readonly (string | number)[];
  readonly extensions?: Readonly<Record<string, unknown>>;
}

const causes = new WeakMap<ResponseError, unknown>();
const safeErrors = new WeakSet<object>();

/** @internal */
export function markSafeError<ErrorValue extends { readonly message: string }>(error: ErrorValue): ErrorValue {
  if (typeof error !== 'object' || error === null || typeof error.message !== 'string') {
    throw new TypeError('markSafeError requires an error object with a message.');
  }
  safeErrors.add(error);
  return error;
}

/** @internal */
export function isSafeError(error: unknown): error is ResponseError {
  return typeof error === 'object' && error !== null && safeErrors.has(error);
}

export function responseErrorCause(error: ResponseError): unknown {
  return causes.get(error);
}

/** @internal */
export function hasResponseErrorCause(error: ResponseError): boolean {
  return causes.has(error);
}

export function syntaxError(source: string, offset: number, message: string): SyntaxErrorRecord {
  return { kind: 'syntax', source, offset, message };
}

type SyntaxLocationFields = Pick<SyntaxErrorRecord, 'kind' | 'source' | 'offset'>;

function hasSyntaxLocation(error: unknown): error is SyntaxLocationFields {
  return error !== null && typeof error === 'object' &&
    'kind' in error && error.kind === 'syntax' &&
    'offset' in error && typeof error.offset === 'number' &&
    'source' in error && typeof error.source === 'string';
}

export function isSyntaxError(error: unknown): error is SyntaxErrorRecord {
  return hasSyntaxLocation(error) && 'message' in error && typeof error.message === 'string';
}

export function syntaxLocation({ source, offset }: SyntaxErrorRecord): SourceLocation {
  let line = 1;
  let column = 1;
  for (let index = 0; index < offset; index++) {
    const character = source.charCodeAt(index);
    if (character === 13 || character === 10) {
      if (character === 13 && index + 1 < offset && source.charCodeAt(index + 1) === 10) index++;
      line++;
      column = 1;
    } else {
      const next = source.charCodeAt(index + 1);
      if (character >= 0xd800 && character <= 0xdbff && next >= 0xdc00 && next <= 0xdfff) index++;
      column++;
    }
  }
  return { line, column };
}

export function formatError(error: ErrorRecord): ResponseError {
  const { message, path, coordinate, extensions } = error;
  const response: ResponseError = {
    message,
    ...(error.locations !== undefined ? { locations: error.locations }
      : hasSyntaxLocation(error) && typeof message === 'string' && { locations: [syntaxLocation(error)] }),
    ...(path !== undefined && { path }),
    ...(coordinate !== undefined
      ? { extensions: { ...extensions, coordinate } }
      : extensions !== undefined && { extensions }),
  };
  if (Object.hasOwn(error, 'cause')) causes.set(response, error.cause);
  return response;
}
