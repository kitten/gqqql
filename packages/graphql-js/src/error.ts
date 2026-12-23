// @ref LLP 0011#shapes-at-the-boundary-decided
import {
  formatError,
  isSyntaxError,
  responseErrorCause,
  type ErrorRecord,
  type ResponseError,
} from '@gqqql/errors';
import { safeError, wrappedErrorCause } from '@gqqql/errors/internal';
import type { ASTNode, Source, SourceLocation } from './language/index';
import { getLocation, sourceLine } from './language/source';

/** Application metadata attached to a GraphQL error. */
export interface GraphQLErrorExtensions {
  [attributeName: string]: unknown;
}
/** Application metadata included in a formatted error response. */
export interface GraphQLFormattedErrorExtensions {
  [attributeName: string]: unknown;
}

/** The message, locations, path and extensions in a serialized GraphQL error. */
export interface GraphQLFormattedError {
  readonly message: string;
  readonly locations?: readonly SourceLocation[];
  readonly path?: readonly (string | number)[];
  readonly extensions?: GraphQLFormattedErrorExtensions;
}

/** Source details, response path, cause and extensions for a GraphQL error. */
export interface GraphQLErrorOptions {
  readonly nodes?: ASTNode | readonly ASTNode[] | null;
  readonly source?: Source | null;
  readonly positions?: readonly number[] | null;
  readonly path?: readonly (string | number)[] | null;
  readonly originalError?: (Error & { readonly extensions?: unknown }) | null;
  readonly cause?: unknown;
  readonly extensions?: GraphQLErrorExtensions | null;
}

function extensionsOf(cause: unknown): GraphQLErrorExtensions | undefined {
  if (typeof cause !== 'object' || cause === null || !('extensions' in cause)) return undefined;
  const result = cause.extensions;
  return result && typeof result === 'object' ? (result as GraphQLErrorExtensions) : undefined;
}

const nodeLocations = Symbol();

function replaceLocations(this: GraphQLError, value: readonly SourceLocation[] | undefined) {
  Object.defineProperty(this, 'locations', {
    value,
    enumerable: true,
    configurable: true,
    writable: true,
  });
}

const emptyOptions: GraphQLErrorOptions = {};
const unlocatedProperties: PropertyDescriptorMap = {
  name: { value: 'GraphQLError', configurable: true, writable: true },
  message: { enumerable: true, writable: true },
  path: { value: undefined, enumerable: true, configurable: true, writable: true },
  nodes: { value: undefined, configurable: true, writable: true },
  source: { value: undefined, configurable: true, writable: true },
  positions: { value: undefined, configurable: true, writable: true },
  originalError: { value: undefined, configurable: true, writable: true },
  extensions: { value: undefined, enumerable: true, configurable: true, writable: true },
  locations: {
    enumerable: true,
    configurable: true,
    set: replaceLocations,
    get() {
      return undefined;
    },
  },
};

/** A GraphQL error with optional source and response details. */
export class GraphQLError extends Error {
  declare readonly [nodeLocations]?: boolean;
  declare readonly locations: readonly SourceLocation[] | undefined;
  declare readonly path: readonly (string | number)[] | undefined;
  declare readonly nodes: readonly ASTNode[] | undefined;
  declare readonly source: Source | undefined;
  declare readonly positions: readonly number[] | undefined;
  declare readonly originalError: Error | undefined;
  declare readonly extensions: GraphQLErrorExtensions;

  constructor(message: string, options: GraphQLErrorOptions = emptyOptions) {
    const cause =
      options.cause === undefined ? (options.originalError ?? undefined) : options.cause;
    super(message, cause === undefined ? undefined : { cause });
    const nodes =
      options.nodes == null ? undefined : 'kind' in options.nodes ? [options.nodes] : options.nodes;
    const source = options.source ?? nodes?.find(node => node.loc)?.loc?.source;
    const positions = options.positions ?? undefined;
    const path = options.path ?? undefined;
    const originalError = options.originalError ?? (cause instanceof Error ? cause : undefined);
    const extensions = options.extensions ?? extensionsOf(originalError) ?? Object.create(null);
    if (nodes === undefined && source === undefined && positions === undefined) {
      Object.defineProperties(this, unlocatedProperties);
      this.path = path;
      this.originalError = originalError;
      this.extensions = extensions;
      return;
    }
    const byNode = nodes !== undefined && !positions;
    if (byNode) Object.defineProperty(this, nodeLocations, { value: true });
    let starts: number[] | undefined;
    let locations: readonly SourceLocation[] | undefined;
    Object.defineProperties(this, {
      name: { value: 'GraphQLError', configurable: true, writable: true },
      message: { enumerable: true, writable: true },
      path: { value: path, enumerable: true, configurable: true, writable: true },
      nodes: { value: nodes?.length ? nodes : undefined, configurable: true, writable: true },
      source: { value: source, configurable: true, writable: true },
      positions: byNode
        ? {
            configurable: true,
            get() {
              starts ??= nodes.flatMap(({ loc }) => (loc ? [loc.start] : []));
              return starts.length ? starts : undefined;
            },
            set(this: GraphQLError, value: readonly number[] | undefined) {
              Object.defineProperty(this, 'positions', {
                value,
                configurable: true,
                writable: true,
              });
            },
          }
        : { value: positions?.length ? positions : undefined, configurable: true, writable: true },
      originalError: { value: originalError, configurable: true, writable: true },
      extensions: { value: extensions, enumerable: true, configurable: true, writable: true },
      locations: {
        enumerable: true,
        configurable: true,
        set: replaceLocations,
        get() {
          if (!source) return undefined;
          if (positions?.length) {
            return (locations ??= positions.map(offset => getLocation(source, offset)));
          }
          if (!byNode) return undefined;
          locations ??= nodes.flatMap(({ loc }) =>
            loc ? [getLocation(loc.source, loc.start)] : [],
          );
          return locations.length ? locations : undefined;
        },
      },
    });
  }

  get [Symbol.toStringTag]() {
    return 'GraphQLError';
  }

  override toString(): string {
    const { source, locations } = this;
    if (!source || !locations?.length) return this.message;

    let output = this.message;
    let i = 0;
    if (this[nodeLocations] && this.nodes) {
      for (const { loc } of this.nodes) {
        if (i === locations.length) break;
        if (loc) output += '\n\n' + printSourceLocation(loc.source, locations[i++]);
      }
    }
    for (; i < locations.length; i++) output += '\n\n' + printSourceLocation(source, locations[i]);
    return output;
  }

  toJSON(): GraphQLFormattedError {
    const { message, locations, path, extensions } = this;
    return {
      message,
      ...(locations && { locations }),
      ...(path && { path }),
      ...(Object.keys(extensions).length && { extensions }),
    };
  }
}

/** Formats a source position with the surrounding lines and a caret. */
export function printSourceLocation(source: Source, location: SourceLocation): string {
  const first = location.line === 1;
  const row = location.line + source.locationOffset.line - 1;
  const column = location.column + (first ? source.locationOffset.column - 1 : 0);
  const next = sourceLine(source, location.line + 1);
  const width = String(row + (next === undefined ? 0 : 1)).length;
  const label = (n: number) => String(n).padStart(width) + ' | ';
  const line = (n: number) =>
    (n === 1 ? ' '.repeat(source.locationOffset.column - 1) : '') + (sourceLine(source, n) ?? '');
  const before = first ? '' : label(row - 1) + line(location.line - 1) + '\n';
  const after = next === undefined ? '' : '\n' + label(row + 1) + next;
  return (
    source.name +
    ':' +
    row +
    ':' +
    column +
    '\n' +
    before +
    label(row) +
    line(location.line) +
    '\n' +
    ' '.repeat(width) +
    ' | ' +
    ' '.repeat(Math.max(0, column - 1)) +
    '^' +
    after
  );
}

/** Formats a source excerpt at the start of an AST node. */
export function printLocation(loc: NonNullable<ASTNode['loc']>): string {
  return printSourceLocation(loc.source, getLocation(loc.source, loc.start));
}

function syntaxMessage(description: string): string {
  return description.startsWith('Syntax Error:') ? description : 'Syntax Error: ' + description;
}

/** Creates a GraphQL syntax error at a source offset. */
export function syntaxError(source: Source, position: number, description: string): GraphQLError {
  return new GraphQLError(syntaxMessage(description), { source, positions: [position] });
}

/** Associates a failure with the affected nodes and response path. */
export function locatedError(
  cause: unknown,
  nodes?: ASTNode | readonly ASTNode[] | null,
  path?: readonly (string | number)[] | null,
): GraphQLError {
  if (cause instanceof GraphQLError && cause.path !== undefined) return cause;
  if (cause instanceof Error) return wrapError(cause.message, { cause, nodes, path });
  const detail =
    typeof cause === 'string'
      ? JSON.stringify(cause)
      : cause !== null && typeof cause === 'object'
        ? '[object]'
        : typeof cause === 'function'
          ? '[function]'
          : String(cause);
  const originalError = new Error('Unexpected error value: ' + detail, { cause });
  return wrapError(originalError.message, { cause, originalError, nodes, path });
}

function wrapError(
  message: string,
  options: GraphQLErrorOptions,
  locations?: readonly SourceLocation[],
): GraphQLError {
  const { cause } = options;
  if (cause instanceof GraphQLError) {
    options = {
      ...options,
      nodes: cause.nodes ?? options.nodes,
      source: cause.source,
      positions: cause[nodeLocations] ? undefined : cause.positions,
    };
  }
  const result = new GraphQLError(message, options);
  if (locations) replaceLocations.call(result, locations);
  else if (cause instanceof GraphQLError) {
    // NOTE(@kitten): Preserve explicit undefined without invoking the lazy getter.
    const assigned = Object.getOwnPropertyDescriptor(cause, 'locations');
    if (assigned && 'value' in assigned) replaceLocations.call(result, assigned.value);
  }
  return result;
}

function hasCoercionPath(error: ResponseError, cause: GraphQLError): boolean {
  const { extensions } = error;
  if (!extensions || !Object.hasOwn(extensions, 'inputPath')) return false;
  // NOTE(@kitten): Resolver extensions are shallow-copied. Coercion builds its own path.
  return (
    !Object.hasOwn(cause.extensions, 'inputPath') ||
    extensions.inputPath !== cause.extensions.inputPath
  );
}

const scalarMessageLimit = 1024;

function scalarError(error: ResponseError, cause: GraphQLError, coordinate?: string): GraphQLError {
  const extensions = Object.assign(Object.create(null), cause.extensions, error.extensions);
  if (coordinate !== undefined) extensions.coordinate = coordinate;
  let message = cause.message;
  if (message.length > scalarMessageLimit) {
    const last = message.charCodeAt(scalarMessageLimit - 1);
    message =
      message.slice(
        0,
        last >= 0xd800 && last <= 0xdbff ? scalarMessageLimit - 1 : scalarMessageLimit,
      ) + '... (truncated)';
  }
  return wrapError(message, { path: error.path, cause, extensions }, error.locations);
}

/** Converts a native error record to a GraphQL error. */
export function fromErrorRecord(error: ErrorRecord, source?: Source): GraphQLError {
  const syntax = isSyntaxError(error);
  if (syntax && !source) return fromResponseError(formatError(error), error.cause);

  const { message, path, coordinate, cause } = error;
  const { extensions: recordExtensions } = error;
  if (cause instanceof GraphQLError && hasCoercionPath(error, cause)) {
    return scalarError(error, cause, coordinate);
  }

  let extensions: GraphQLErrorExtensions | undefined;
  if (coordinate !== undefined || recordExtensions) {
    const copy: GraphQLErrorExtensions = Object.assign(Object.create(null), recordExtensions);
    if (coordinate !== undefined) copy.coordinate = coordinate;
    extensions = copy;
  }
  const originalError =
    cause instanceof Error
      ? cause
      : cause !== undefined || path !== undefined
        ? new Error(message, { cause })
        : undefined;
  if (syntax) {
    const result = new GraphQLError(syntaxMessage(message), {
      source,
      positions: [error.offset],
      cause,
      originalError,
      path,
      extensions,
    });
    if (error.locations) replaceLocations.call(result, error.locations);
    return result;
  }
  return wrapError(message, { path, extensions, cause, originalError }, error.locations);
}

/** Converts a native response error and its cause to a GraphQL error. */
export function fromResponseError(
  error: ResponseError,
  cause = responseErrorCause(error),
): GraphQLError {
  const safe = safeError(error);
  if (safe) {
    const extensions = safe.extensions
      ? Object.assign(Object.create(null), safe.extensions)
      : Object.create(null);
    const originalError =
      cause instanceof Error
        ? cause
        : cause !== undefined || error.path !== undefined
          ? new Error(safe.message, { cause })
          : undefined;
    const result = new GraphQLError(safe.message, {
      path: error.path,
      extensions,
      cause,
      originalError,
    });
    if (error.locations) replaceLocations.call(result, error.locations);
    return result;
  }

  const wrapped = wrappedErrorCause(cause);
  if (wrapped instanceof GraphQLError) return scalarError(error, wrapped);
  if (cause instanceof GraphQLError && hasCoercionPath(error, cause)) {
    return scalarError(error, cause);
  }

  const extensions = error.extensions
    ? Object.assign(Object.create(null), error.extensions)
    : cause instanceof Error
      ? undefined
      : Object.create(null);
  const originalError =
    cause instanceof Error
      ? cause
      : cause !== undefined || error.path !== undefined
        ? new Error(error.message, { cause })
        : undefined;
  const path =
    error.path && cause instanceof GraphQLError ? (cause.path ?? error.path) : error.path;
  return wrapError(error.message, { path, extensions, cause, originalError }, error.locations);
}
