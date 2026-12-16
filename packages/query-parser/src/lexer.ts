// @ref LLP 0006#design-notes
// @ref LLP 0007#sdl-parsing
import { Kind, type StringValue } from '@gqqql/ast';
import { maxParserNesting } from '@gqqql/ast/internal';
import { syntaxError, syntaxLocation, type SourceLocation } from '@gqqql/errors';

/** Bounds on source length, token count, name length and syntax nesting. */
export interface ParserLimits {
  readonly maxSourceCodeUnits: number;
  readonly maxTokens: number;
  readonly maxNameCodeUnits?: number;
  readonly maxSyntaxNesting: number;
}

/** Scanner limits with optional bounds on comment count and nesting. */
export type ScannerLimits = Omit<ParserLimits, 'maxSyntaxNesting'> & {
  readonly maxSyntaxNesting?: number;
  readonly maxComments?: number;
};

/** An error that identifies which limit the source exceeded and where parsing stopped. */
export class ParserLimitError extends Error {
  readonly extensions = { code: 'OPERATION_LIMIT_EXCEEDED' };
  readonly #source: string;
  #locations?: SourceLocation[];

  constructor(
    readonly limit: keyof ScannerLimits,
    source: string,
    readonly offset: number,
  ) {
    super('GraphQL source exceeds ' + limit + '.');
    this.#source = source;
  }

  get locations(): SourceLocation[] {
    return (this.#locations ??= [
      syntaxLocation(syntaxError(this.#source, this.offset, this.message)),
    ]);
  }
}

const state = { source: '', length: 0, offset: 0, lookahead: 0 };
let nestingLimit: number = maxParserNesting;
let nameLimit = 0;
let tokenLimit = 0;
let remainingComments = 0;
let tokens = 0;
let nesting = 0;
let peakNesting = 0;
let peakDirectives = 0;
let boundsUnavailable = false;
let trackAdmissionBounds = false;

const isWellFormed = (String.prototype as { isWellFormed?: (this: string) => boolean })
  .isWellFormed;
const loneSurrogate = /[\uD800-\uDFFF]/u;
const nameContinue = new Uint8Array(128);
for (let code = 0; code < nameContinue.length; code++) {
  if (isNameStart(code) || isDigit(code)) nameContinue[code] = 1;
}

function codeAt(cursor: number, source = state.source): number {
  return cursor < source.length ? source.charCodeAt(cursor) : 0;
}

export function start(input: string, budget?: ScannerLimits, trackBounds = false): void {
  if (budget && input.length > budget.maxSourceCodeUnits) {
    throw new ParserLimitError('maxSourceCodeUnits', input, 0);
  }
  if (!isWellFormed?.call(input)) {
    const invalid = input.search(loneSurrogate);
    if (invalid !== -1) throw syntaxError(input, invalid, 'Invalid Unicode source character.');
  }
  state.source = input;
  state.length = input.length;
  state.offset = 0;
  const limit = budget?.maxSyntaxNesting;
  nestingLimit = limit !== undefined && limit < maxParserNesting ? limit : maxParserNesting;
  // NOTE(@kitten): Every name, token and comment consumes at least one code unit.
  nameLimit = Math.min(budget?.maxNameCodeUnits ?? input.length, input.length);
  tokenLimit = Math.min(budget?.maxTokens ?? input.length, input.length);
  remainingComments = Math.min(budget?.maxComments ?? input.length, input.length);
  tokens = 0;
  nesting = peakNesting = peakDirectives = 0;
  boundsUnavailable = false;
  trackAdmissionBounds = trackBounds;
}

export function finish(): void {
  state.source = '';
  state.length = state.offset = state.lookahead = 0;
  trackAdmissionBounds = false;
}

export function omitAdmissionBounds(): void {
  boundsUnavailable = true;
}

export function noteDirectiveGroup(length: number): void {
  if (trackAdmissionBounds && length > peakDirectives) peakDirectives = length;
}

export function significantTokens(): number {
  // NOTE(@kitten): A completed document has one terminal lookahead in its admission bound.
  return tokens - 1;
}

export function admissionBounds(): number {
  if (boundsUnavailable || tokens > 0x3fff || peakNesting > 0x3ff || peakDirectives > 0x3f) {
    return 0;
  }
  return (tokens << 16) | (peakNesting << 6) | peakDirectives;
}

export function position(): number {
  return state.offset;
}

export function fail(expected: string, at = state.offset): never {
  const code = state.lookahead;
  if (nesting >= nestingLimit && (code === 40 || code === 91 || code === 123)) {
    throw new ParserLimitError('maxSyntaxNesting', state.source, state.offset);
  }
  throw syntaxError(state.source, at, 'Expected ' + expected + '.');
}

export function atEnd(): boolean {
  return state.offset === state.length;
}

export function peek(): number {
  return state.lookahead;
}

export function isNameStart(code: number): boolean {
  // NOTE(@kitten): Folding the ASCII case leaves one unsigned range test.
  return ((code | 32) - 97) >>> 0 < 26 || code === 95;
}

function isDigit(code: number): boolean {
  return code >= 48 && code <= 57;
}

export function skipIgnored(): void {
  advance(state.offset, codeAt(state.offset));
}

function advance(cursor: number, code: number): void {
  afterIgnored(cursor, code);
  if (++tokens > tokenLimit && state.offset < state.length) {
    throw new ParserLimitError('maxTokens', state.source, state.offset);
  }
}

function afterIgnored(cursor: number, code: number): void {
  while (code <= 44 || code === 0xfeff) {
    if (code === 32) {
      do {
        cursor++;
      } while (cursor < state.length && state.source.charCodeAt(cursor) === 32);
    } else if (code === 35) {
      if (--remainingComments < 0) throw new ParserLimitError('maxComments', state.source, cursor);
      while (++cursor < state.length) {
        code = state.source.charCodeAt(cursor);
        if (code === 10 || code === 13) break;
      }
    } else if (code === 44 || code === 9 || code === 10 || code === 13 || code === 0xfeff) {
      cursor++;
    } else break;
    code = codeAt(cursor);
  }
  state.offset = cursor;
  state.lookahead = code;
}

function readName(ignored: boolean): string {
  const start = state.offset;
  let cursor = start;
  let code = ignored ? state.lookahead : codeAt(cursor);
  if (!isNameStart(code)) fail('a name');
  do {
    code = codeAt(++cursor);
  } while (code < 128 && nameContinue[code]);

  if (cursor - start > nameLimit) {
    throw new ParserLimitError('maxNameCodeUnits', state.source, start);
  }
  if (ignored) advance(cursor, code);
  else state.offset = cursor;
  return state.source.slice(start, cursor);
}

export function rawName(): string {
  return readName(false);
}

export function name(): string {
  return readName(true);
}

export function eatKeyword(keyword: string): boolean {
  if (!state.source.startsWith(keyword, state.offset)) return false;

  const end = state.offset + keyword.length;
  const code = codeAt(end);
  if (code < 128 && nameContinue[code]) return false;
  if (keyword.length > nameLimit) {
    throw new ParserLimitError('maxNameCodeUnits', state.source, state.offset);
  }
  advance(end, code);
  return true;
}

export function take(code: number): boolean {
  if (codeAt(state.offset) !== code) return false;
  state.offset++;
  return true;
}

export function eat(code: number): boolean {
  if (state.lookahead !== code) return false;
  state.offset++;
  skipIgnored();
  return true;
}

export function consumePunctuator(): void {
  state.offset++;
  skipIgnored();
}

export function consumeDelimiter(change: 1 | -1): void {
  if ((nesting += change) > nestingLimit) {
    throw new ParserLimitError('maxSyntaxNesting', state.source, state.offset);
  }
  if (trackAdmissionBounds && nesting > peakNesting) peakNesting = nesting;
  consumePunctuator();
}

export function eatDelimiter(code: number, change: 1 | -1): boolean {
  if (state.lookahead !== code) return false;
  consumeDelimiter(change);
  return true;
}

export function expectDelimiter(code: number, change: 1 | -1): void {
  if (!eatDelimiter(code, change)) fail(JSON.stringify(String.fromCharCode(code)));
}

export function expect(code: number): void {
  if (!eat(code)) fail(JSON.stringify(String.fromCharCode(code)));
}

export function expectRaw(code: number): void {
  if (!take(code)) fail(JSON.stringify(String.fromCharCode(code)));
}

export function spread(): void {
  boundsUnavailable = true;
  if (!state.source.startsWith('...', state.offset)) fail('"..."');
  state.offset += 3;
  skipIgnored();
}

export function scanNumber(source: string, start: number) {
  let cursor = start;
  let code = codeAt(cursor, source);
  if (code === 45) code = codeAt(++cursor, source);
  if (!isDigit(code)) throw syntaxError(source, cursor, 'Expected a complete numeric literal.');
  if (code === 48) code = codeAt(++cursor, source);
  else {
    do {
      code = codeAt(++cursor, source);
    } while (isDigit(code));
  }

  let kind: typeof Kind.Int | typeof Kind.Float = Kind.Int;
  if (code === 46) {
    kind = Kind.Float;
    code = codeAt(++cursor, source);
    if (!isDigit(code)) throw syntaxError(source, cursor, 'Expected a complete numeric literal.');
    do {
      code = codeAt(++cursor, source);
    } while (isDigit(code));
  }
  if (code === 69 || code === 101) {
    kind = Kind.Float;
    code = codeAt(++cursor, source);
    if (code === 43 || code === 45) code = codeAt(++cursor, source);
    if (!isDigit(code)) throw syntaxError(source, cursor, 'Expected a complete numeric literal.');
    do {
      code = codeAt(++cursor, source);
    } while (isDigit(code));
  }
  if (code === 46 || isDigit(code) || isNameStart(code)) {
    throw syntaxError(source, cursor, 'Invalid character after a numeric literal.');
  }
  return { kind, value: source.slice(start, cursor) } as const;
}

export function numericValue() {
  const number = scanNumber(state.source, state.offset);
  const end = state.offset + number.value.length;
  advance(end, codeAt(end));
  return number;
}

function hexDigit(code: number): number {
  const digit = code - 48;
  if (digit >>> 0 < 10) return digit;
  const letter = (code | 32) - 97;
  return letter >>> 0 < 6 ? letter + 10 : -1;
}

function unicodeEscape(start: number): string {
  if (take(123)) {
    let cursor = state.offset;
    let char = codeAt(cursor);
    let digit = hexDigit(char);
    if (digit < 0) fail('a braced Unicode escape', start);
    let code = 0;
    do {
      code = code * 16 + digit;
      char = codeAt(++cursor);
      digit = hexDigit(char);
    } while (digit >= 0);

    if (char !== 125) fail('a braced Unicode escape', start);
    if (code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) {
      fail('a Unicode scalar value', start);
    }
    state.offset = cursor + 1;
    return String.fromCodePoint(code);
  }

  const code = hexCode();
  if (code === -1) fail('four hexadecimal digits', start);
  if (code < 0xd800 || code > 0xdfff) return String.fromCharCode(code);
  if (code >= 0xdc00 || !state.source.startsWith('\\u', state.offset)) {
    fail('a Unicode scalar value', start);
  }

  state.offset += 2;
  const low = hexCode();
  if (low < 0xdc00 || low > 0xdfff) fail('an escaped low surrogate', start);
  return String.fromCharCode(code, low);
}

function hexCode(): number {
  let value = 0;
  for (let count = 0; count < 4; count++) {
    const digit = hexDigit(codeAt(state.offset + count));
    if (digit < 0) return -1;
    value = value * 16 + digit;
  }
  state.offset += 4;
  return value;
}

function readEscape(): string {
  const start = state.offset - 1;
  const code = codeAt(state.offset++);
  switch (code) {
    case 34:
      return '"';
    case 47:
      return '/';
    case 92:
      return '\\';
    case 98:
      return '\b';
    case 102:
      return '\f';
    case 110:
      return '\n';
    case 114:
      return '\r';
    case 116:
      return '\t';
    case 117:
      return unicodeEscape(start);
    default:
      return fail('a valid string escape', start);
  }
}

function quotedString(): string {
  let value = '';
  let start = state.offset;
  for (let cursor = start; cursor < state.length; cursor++) {
    const code = state.source.charCodeAt(cursor);
    if (code === 34) {
      state.offset = cursor + 1;
      return value + state.source.slice(start, cursor);
    }
    if (code === 92) {
      state.offset = cursor + 1;
      value += state.source.slice(start, cursor) + readEscape();
      start = state.offset;
      cursor = start - 1;
    } else if (code === 10 || code === 13) fail('the closing quote of a string', cursor);
  }
  return fail('the closing quote of a string', state.length);
}

function blockStringValue(raw: string): string {
  if (raw.includes('\r')) raw = raw.replace(/\r\n?/g, '\n');
  else if (!raw.includes('\n')) return /[^ \t]/.test(raw) ? raw : '';
  let common = raw.length;
  let first = -1,
    last = 0,
    contentLines = 0;
  for (let start = 0; start < raw.length;) {
    let end = raw.indexOf('\n', start);
    if (end < 0) end = raw.length;
    let cursor = start;
    while (cursor < end && (raw.charCodeAt(cursor) === 32 || raw.charCodeAt(cursor) === 9)) {
      cursor++;
    }

    if (cursor < end) {
      contentLines++;
      if (first < 0) first = start;
      if (start && cursor - start < common) common = cursor - start;
      last = end;
    }
    start = end + 1;
  }

  if (first < 0) return '';
  if (contentLines === 1) return raw.slice(first ? first + common : 0, last);

  const value = raw.slice(first, last);
  if (!common) return value;

  const lines = value.split('\n');
  for (let i = first ? 0 : 1; i < lines.length; i++) lines[i] = lines[i].slice(common);
  return lines.join('\n');
}

function blockString(): string {
  let value = '';
  let start = state.offset;
  for (;;) {
    const delimiter = state.source.indexOf('"""', start);
    if (delimiter === -1) {
      state.offset = state.length;
      return fail('the closing delimiter of a block string');
    }
    if (delimiter === start || state.source.charCodeAt(delimiter - 1) !== 92) {
      state.offset = delimiter + 3;
      return blockStringValue(value + state.source.slice(start, delimiter));
    }
    value += state.source.slice(start, delimiter - 1) + '"""';
    start = delimiter + 3;
  }
}

export function stringValue(): StringValue {
  const block =
    state.source.charCodeAt(state.offset + 1) === 34 &&
    state.source.charCodeAt(state.offset + 2) === 34;
  state.offset += block ? 3 : 1;
  const value = block ? blockString() : quotedString();
  skipIgnored();
  return { kind: Kind.String, value, block };
}
