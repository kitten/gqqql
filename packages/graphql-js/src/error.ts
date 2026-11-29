// @ref LLP 0011#shapes-at-the-boundary-decided
import { formatError, isSyntaxError, responseErrorCause, syntaxLocation, type ErrorRecord, type ResponseError } from '@gqqql/errors';
import type { ASTNode, Source, SourceLocation } from './language/index';

export interface GraphQLErrorExtensions { [attributeName: string]: unknown }
export interface GraphQLFormattedErrorExtensions { [attributeName: string]: unknown }

export interface GraphQLFormattedError {
  readonly message: string;
  readonly locations?: readonly SourceLocation[];
  readonly path?: readonly (string | number)[];
  readonly extensions?: GraphQLFormattedErrorExtensions;
}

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
  return result && typeof result === 'object' ? result as GraphQLErrorExtensions : undefined;
}

function replaceLocations(this: GraphQLError, value: readonly SourceLocation[] | undefined) {
  Object.defineProperty(this, 'locations', { value, enumerable: true, configurable: true, writable: true });
}

const emptyErrorProperties: PropertyDescriptorMap = {
  name: { value: 'GraphQLError', configurable: true, writable: true },
  message: { enumerable: true, writable: true },
  path: { value: undefined, enumerable: true, configurable: true, writable: true },
  nodes: { value: undefined, configurable: true, writable: true },
  source: { value: undefined, configurable: true, writable: true },
  positions: { value: undefined, configurable: true, writable: true },
  originalError: { value: undefined, configurable: true, writable: true },
  extensions: { value: undefined, enumerable: true, configurable: true, writable: true },
  locations: { enumerable: true, configurable: true, set: replaceLocations, get() { return undefined; } },
};

export class GraphQLError extends Error {
  declare readonly locations: readonly SourceLocation[] | undefined;
  declare readonly path: readonly (string | number)[] | undefined;
  declare readonly nodes: readonly ASTNode[] | undefined;
  declare readonly source: Source | undefined;
  declare readonly positions: readonly number[] | undefined;
  declare readonly originalError: Error | undefined;
  declare readonly extensions: GraphQLErrorExtensions;

  constructor(message: string, options: GraphQLErrorOptions = {}) {
    const cause = options.cause === undefined ? options.originalError ?? undefined : options.cause;
    super(message, cause === undefined ? undefined : { cause });
    const nodes = options.nodes == null ? undefined : [options.nodes].flat();
    const source = options.source ?? nodes?.find(node => node.loc)?.loc?.source;
    const positions = options.positions ?? nodes?.flatMap(node => node.loc ? [node.loc.start] : []);
    const extensions = options.extensions ?? extensionsOf(cause) ?? Object.create(null);
    const path = options.path ?? undefined;
    const originalError = options.originalError ?? (cause instanceof Error ? cause : undefined);
    if (!nodes && source === undefined && positions === undefined && path === undefined && originalError === undefined &&
        cause === undefined) {
      Object.defineProperties(this, emptyErrorProperties);
      this.extensions = extensions;
      return;
    }
    let locations: readonly SourceLocation[] | undefined;
    Object.defineProperties(this, {
      name: { value: 'GraphQLError', configurable: true, writable: true },
      message: { enumerable: true, writable: true },
      path: { value: path, enumerable: true, configurable: true, writable: true },
      nodes: { value: nodes?.length ? nodes : undefined, configurable: true, writable: true },
      source: { value: source, configurable: true, writable: true },
      positions: { value: positions?.length ? positions : undefined, configurable: true, writable: true },
      originalError: { value: originalError, configurable: true, writable: true },
      extensions: { value: extensions, enumerable: true, configurable: true, writable: true },
      locations: {
        enumerable: true,
        configurable: true,
        set: replaceLocations,
        get() {
          if (!source || !positions?.length) return undefined;
          if (options.positions) {
            return locations ??= positions.map(offset => location(source.body, offset));
          }
          return locations ??= nodes?.flatMap(node => node.loc ? [location(node.loc.source.body, node.loc.start)] : []) ||
            positions.map(offset => location(source.body, offset));
        },
      },
    });
  }

  get [Symbol.toStringTag]() { return 'GraphQLError'; }

  toString(): string {
    const locations = this.locations;
    return this.source && locations?.length
      ? this.message + '\n\n' + locations.map(location => printSourceLocation(this.source!, location)).join('\n\n')
      : this.message;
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

export function printSourceLocation(source: Source, location: SourceLocation): string {
  const lines = source.body.split(/\r\n|[\r\n]/);
  const first = location.line === 1;
  const row = location.line + source.locationOffset.line - 1;
  const column = location.column + (first ? source.locationOffset.column - 1 : 0);
  const width = String(row + (location.line < lines.length ? 1 : 0)).length;
  const label = (n: number) => String(n).padStart(width) + ' | ';
  const before = first ? '' : label(row - 1) + (lines[location.line - 2] ?? '') + '\n';
  const after = location.line < lines.length ? '\n' + label(row + 1) + lines[location.line] : '';
  return source.name + ':' + row + ':' + column + '\n' + before +
    label(row) + (first ? ' '.repeat(source.locationOffset.column - 1) : '') + (lines[location.line - 1] ?? '') +
    '\n' + ' '.repeat(width) + ' | ' + ' '.repeat(Math.max(0, column - 1)) + '^' + after;
}

export function printLocation(loc: NonNullable<ASTNode['loc']>): string {
  return printSourceLocation(loc.source, location(loc.source.body, loc.start));
}

function location(source: string, offset: number): SourceLocation {
  return syntaxLocation({ kind: 'syntax', message: '', source, offset });
}

export function syntaxError(source: Source, position: number, description: string): GraphQLError {
  return new GraphQLError(
    description.startsWith('Syntax Error:') ? description : 'Syntax Error: ' + description,
    { source, positions: [position] },
  );
}

export function locatedError(
  cause: unknown, nodes?: ASTNode | readonly ASTNode[] | null, path?: readonly (string | number)[] | null,
): GraphQLError {
  if (cause instanceof GraphQLError && cause.path !== undefined) return cause;
  const message = cause instanceof Error ? cause.message : typeof cause === 'string' ? cause : String(cause);
  return new GraphQLError(message, {
    cause,
    nodes: cause instanceof GraphQLError ? cause.nodes ?? nodes : nodes,
    source: cause instanceof GraphQLError ? cause.source : undefined,
    positions: cause instanceof GraphQLError ? cause.positions : undefined,
    path,
  });
}

export function fromErrorRecord(error: ErrorRecord, source?: Source): GraphQLError {
  if (isSyntaxError(error)) {
    return source ? syntaxError(source, error.offset, error.message) : fromResponseError(formatError(error), error.cause);
  }
  const { message, path, coordinate, cause } = error;
  const { extensions: recordExtensions } = error;
  let extensions: GraphQLErrorExtensions | undefined;
  if (coordinate !== undefined || recordExtensions) {
    const copy: GraphQLErrorExtensions = Object.assign(Object.create(null), recordExtensions);
    if (coordinate !== undefined) copy.coordinate = coordinate;
    extensions = copy;
  }
  const originalError = cause instanceof Error ? cause
    : cause !== undefined || path !== undefined ? new Error(message, { cause }) : undefined;
  return new GraphQLError(message, { path, extensions, cause, originalError });
}

export function fromResponseError(error: ResponseError, cause = responseErrorCause(error)): GraphQLError {
  const extensions = error.extensions && Object.assign(Object.create(null), error.extensions);
  const originalError = cause instanceof Error ? cause
    : cause !== undefined || error.path !== undefined ? new Error(error.message, { cause }) : undefined;
  const result = new GraphQLError(error.message, { path: error.path, extensions, cause, originalError });
  if (error.locations) {
    Reflect.set(result, 'locations', error.locations);
  }
  return result;
}
