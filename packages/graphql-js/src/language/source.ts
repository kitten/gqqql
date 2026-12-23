import type { TokenKind } from './tokenKind';

/** A one-based line and column in GraphQL source. */
export interface SourceLocation {
  line: number;
  column: number;
}

const lineIndex = Symbol();

class LineIndex {
  readonly starts = [0];
  offset = 0;

  scan(body: string, end: number, line = Infinity): void {
    let i = this.offset;
    while (i < end && this.starts.length < line) {
      const code = body.charCodeAt(i++);
      if (code === 13 && body.charCodeAt(i) === 10) i++;
      if (code === 10 || code === 13) this.starts.push(i);
    }
    this.offset = i;
  }
}

/** GraphQL text with a source name and starting location. */
export class Source {
  declare readonly [lineIndex]?: LineIndex;

  constructor(
    public body: string,
    public name = 'GraphQL request',
    public locationOffset: SourceLocation = { line: 1, column: 1 },
  ) {
    if (typeof body !== 'string') throw new TypeError('Source body must be a string.');
    if (!(locationOffset.line > 0) || !(locationOffset.column > 0)) {
      throw new Error('Source location offsets must be positive.');
    }
  }

  get [Symbol.toStringTag](): string {
    return 'Source';
  }
}

/** Tests whether a value is a GraphQL source instance. */
export function isSource(value: unknown): value is Source {
  return value instanceof Source;
}

function indexFor(source: Source): LineIndex {
  if (source[lineIndex]) return source[lineIndex];
  const index = new LineIndex();
  if (Object.isExtensible(source)) Object.defineProperty(source, lineIndex, { value: index });
  return index;
}

/** Converts a source offset to a line and column. */
export function getLocation(source: Source, position: number): SourceLocation {
  const index = indexFor(source);
  const { starts } = index;
  if (position > index.offset) {
    const { body } = source;
    index.scan(body, Math.min(position, body.length));
  }
  let line = starts.length;
  if (position < starts[line - 1]) {
    let low = 1;
    while (low < line) {
      const middle = Math.floor((low + line) / 2);
      if (starts[middle] <= position) low = middle + 1;
      else line = middle;
    }
  }
  return { line, column: position + 1 - starts[line - 1] };
}

export function sourceLine(source: Source, line: number): string | undefined {
  const { body } = source;
  const index = indexFor(source);
  index.scan(body, body.length, line + 1);
  const start = index.starts[line - 1];
  if (start === undefined) return;

  const next = index.starts[line];
  if (next === undefined) return body.slice(start);
  return body.slice(start, next - (next - start >= 2 && body.charCodeAt(next - 2) === 13 ? 2 : 1));
}

/** A lexical unit with its source range and links to adjacent tokens. */
export class Token {
  prev: Token | null = null;
  next: Token | null = null;
  readonly value: string;

  constructor(
    readonly kind: TokenKind,
    readonly start: number,
    readonly end: number,
    readonly line: number,
    readonly column: number,
    value?: string,
  ) {
    this.value = value as string;
  }

  get [Symbol.toStringTag](): string {
    return 'Token';
  }

  toJSON(): { kind: TokenKind; value?: string; line: number; column: number } {
    const { kind, value, line, column } = this;
    return { kind, value, line, column };
  }
}

/** The source span and boundary tokens of a syntax node. */
export class Location {
  readonly start: number;
  readonly end: number;

  constructor(
    readonly startToken: Token,
    readonly endToken: Token,
    readonly source: Source,
  ) {
    this.start = startToken.start;
    this.end = endToken.end;
  }

  get [Symbol.toStringTag](): string {
    return 'Location';
  }

  toJSON(): { start: number; end: number } {
    return { start: this.start, end: this.end };
  }
}
