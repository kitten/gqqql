import type { TokenKind } from './tokenKind';

export interface SourceLocation {
  line: number;
  column: number;
}

export class Source {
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

  get [Symbol.toStringTag](): string { return 'Source'; }
}

export function isSource(value: unknown): value is Source {
  return value instanceof Source;
}

export function getLocation(source: Source, position: number): SourceLocation {
  const lines = /\r\n|[\r\n]/g;
  let line = 1;
  let start = 0;
  for (let match = lines.exec(source.body); match && match.index < position; match = lines.exec(source.body)) {
    line++;
    start = lines.lastIndex;
  }
  return { line, column: position + 1 - start };
}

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

  get [Symbol.toStringTag](): string { return 'Token'; }

  toJSON(): { kind: TokenKind; value?: string; line: number; column: number } {
    const { kind, value, line, column } = this;
    return { kind, value, line, column };
  }
}

export class Location {
  readonly start: number;
  readonly end: number;

  constructor(readonly startToken: Token, readonly endToken: Token, readonly source: Source) {
    this.start = startToken.start;
    this.end = endToken.end;
  }

  get [Symbol.toStringTag](): string { return 'Location'; }

  toJSON(): { start: number; end: number } {
    return { start: this.start, end: this.end };
  }
}
