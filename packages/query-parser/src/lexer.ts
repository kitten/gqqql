// @ref LLP 0006#design-notes
// @ref LLP 0007#sdl-parsing
import { Kind, type StringValue } from '@gqqql/ast';
import { maxParserNesting } from '@gqqql/ast/internal';
import { syntaxError, syntaxLocation, type SourceLocation } from '@gqqql/errors';

export interface ParserLimits {
  readonly maxSourceCodeUnits: number;
  readonly maxTokens: number;
  readonly maxNameCodeUnits?: number;
  readonly maxSyntaxNesting: number;
}

export type ScannerLimits = Omit<ParserLimits, 'maxSyntaxNesting'> & {
  readonly maxSyntaxNesting?: number;
  readonly maxComments?: number;
};

export class ParserLimitError extends Error {
  readonly extensions = { code: 'OPERATION_LIMIT_EXCEEDED' };
  readonly #source: string;
  #locations?: SourceLocation[];

  constructor(readonly limit: keyof ScannerLimits, source: string, readonly offset: number) {
    super('GraphQL source exceeds ' + limit + '.');
    this.#source = source;
  }

  get locations(): SourceLocation[] {
    return this.#locations ??= [syntaxLocation(syntaxError(this.#source, this.offset, this.message))];
  }
}

const state = { source: '', offset: 0, lookahead: 0 };
let nestingLimit = Infinity;
let nameLimit = Infinity;
let tokenLimit = Infinity;
let remainingComments = Infinity;
let tokens = 0;
let nesting = 0;
let peakNesting = 0;
let peakDirectives = 0;
let boundsUnavailable = false;
let trackAdmissionBounds = false;

const surrogateCodeUnit = /[\uD800-\uDFFF]/;
const loneSurrogate = /[\uD800-\uDFFF]/u;
const quotedText = /[^"\\\r\n]+/y;
const indentation = / +/y;

export function start(input: string, budget?: ScannerLimits, trackBounds = false): void {
  if (budget && input.length > budget.maxSourceCodeUnits) {
    throw new ParserLimitError('maxSourceCodeUnits', input, 0);
  }
  if (surrogateCodeUnit.test(input)) {
    const invalid = input.search(loneSurrogate);
    if (invalid !== -1) throw syntaxError(input, invalid, 'Invalid Unicode source character.');
  }
  state.source = input;
  state.offset = 0;
  const limit = budget?.maxSyntaxNesting;
  nestingLimit = limit !== undefined && limit < maxParserNesting ? limit : maxParserNesting;
  nameLimit = budget?.maxNameCodeUnits ?? Infinity;
  tokenLimit = budget?.maxTokens ?? Infinity;
  remainingComments = budget?.maxComments ?? Infinity;
  tokens = 0;
  nesting = peakNesting = peakDirectives = 0;
  boundsUnavailable = false;
  trackAdmissionBounds = trackBounds;
}

export function finish(): void {
  state.source = '';
  state.offset = 0;
  nestingLimit = nameLimit = tokenLimit = remainingComments = Infinity;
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
  if (boundsUnavailable || tokens > 0x3fff || peakNesting > 0x3ff || peakDirectives > 0x3f) return 0;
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
  return state.offset === state.source.length;
}

export function peek(): number {
  return state.lookahead;
}

export function isNameStart(code: number): boolean {
  // NOTE(@kitten): Folding the ASCII case leaves one unsigned range test.
  return (((code | 32) - 97) >>> 0) < 26 || code === 95;
}

function isDigit(code: number): boolean {
  return code >= 48 && code <= 57;
}

export function skipIgnored(): void {
  advance(state.offset, state.source.charCodeAt(state.offset) | 0);
}

function advance(cursor: number, code: number): void {
  afterIgnored(cursor, code);
  if (tokenLimit !== Infinity && ++tokens > tokenLimit &&
      (state.lookahead || state.offset < state.source.length)) {
    throw new ParserLimitError('maxTokens', state.source, state.offset);
  }
}

function afterIgnored(cursor: number, code: number): void {
  for (;;) {
    switch (code) {
      case 9:
      case 32:
      case 44:
      case 0xfeff:
        cursor++;
        break;
      case 10:
      case 13:
        code = state.source.charCodeAt(++cursor) | 0;
        if (code === 32) code = state.source.charCodeAt(++cursor) | 0;
        if (code === 32) code = state.source.charCodeAt(++cursor) | 0;
        if (code === 32) {
          indentation.lastIndex = cursor;
          indentation.test(state.source);
          cursor = indentation.lastIndex;
          code = state.source.charCodeAt(cursor) | 0;
        }
        continue;
      case 35:
        if (--remainingComments < 0) throw new ParserLimitError('maxComments', state.source, cursor);
        do {
          cursor++;
          const next = state.source.charCodeAt(cursor);
          if (next === 10 || next === 13) break;
        } while (cursor < state.source.length);
        break;
      default:
        state.offset = cursor;
        state.lookahead = code;
        return;
    }
    code = state.source.charCodeAt(cursor) | 0;
  }
}


function readName(ignored: boolean): string {
  const start = state.offset;
  let cursor = start;
  let code = ignored ? state.lookahead : state.source.charCodeAt(cursor) | 0;
  if (!isNameStart(code)) fail('a name');
  do {
    code = state.source.charCodeAt(++cursor) | 0;
  } while (isNameStart(code) || isDigit(code));
  if (cursor - start > nameLimit) throw new ParserLimitError('maxNameCodeUnits', state.source, start);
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
  const code = state.source.charCodeAt(end) | 0;
  if (isNameStart(code) || isDigit(code)) return false;
  if (keyword.length > nameLimit) throw new ParserLimitError('maxNameCodeUnits', state.source, state.offset);
  advance(end, code);
  return true;
}

export function take(code: number): boolean {
  if (state.source.charCodeAt(state.offset) !== code) return false;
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

function match(pattern: RegExp): string | undefined {
  pattern.lastIndex = state.offset;
  if (!pattern.test(state.source)) return undefined;
  return state.source.slice(state.offset, (state.offset = pattern.lastIndex));
}

export function scanNumber(source: string, start: number) {
  let cursor = start;
  let code = source.charCodeAt(cursor);
  if (code === 45) code = source.charCodeAt(++cursor);
  if (!isDigit(code)) throw syntaxError(source, cursor, 'Expected a complete numeric literal.');
  if (code === 48) code = source.charCodeAt(++cursor);
  else do { code = source.charCodeAt(++cursor); } while (isDigit(code));

  let kind: typeof Kind.Int | typeof Kind.Float = Kind.Int;
  if (code === 46) {
    kind = Kind.Float;
    code = source.charCodeAt(++cursor);
    if (!isDigit(code)) throw syntaxError(source, cursor, 'Expected a complete numeric literal.');
    do { code = source.charCodeAt(++cursor); } while (isDigit(code));
  }
  if (code === 69 || code === 101) {
    kind = Kind.Float;
    code = source.charCodeAt(++cursor);
    if (code === 43 || code === 45) code = source.charCodeAt(++cursor);
    if (!isDigit(code)) throw syntaxError(source, cursor, 'Expected a complete numeric literal.');
    do { code = source.charCodeAt(++cursor); } while (isDigit(code));
  }
  if (code === 46 || isDigit(code) || isNameStart(code)) {
    throw syntaxError(source, cursor, 'Invalid character after a numeric literal.');
  }
  return { kind, value: source.slice(start, cursor) } as const;
}

export function numericValue() {
  const number = scanNumber(state.source, state.offset);
  const end = state.offset + number.value.length;
  advance(end, state.source.charCodeAt(end) | 0);
  return number;
}

function hexDigit(code: number): number {
  const digit = code - 48;
  if ((digit >>> 0) < 10) return digit;
  const letter = (code | 32) - 97;
  return (letter >>> 0) < 6 ? letter + 10 : -1;
}

function unicodeEscape(start: number): string {
  if (take(123)) {
    let cursor = state.offset;
    let char = state.source.charCodeAt(cursor) | 0;
    let digit = hexDigit(char);
    if (digit < 0) fail('a braced Unicode escape', start);
    let code = 0;
    do {
      code = code * 16 + digit;
      char = state.source.charCodeAt(++cursor) | 0;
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
  if (code >= 0xdc00 || !state.source.startsWith('\\u', state.offset)) fail('a Unicode scalar value', start);

  state.offset += 2;
  const low = hexCode();
  if (low < 0xdc00 || low > 0xdfff) fail('an escaped low surrogate', start);
  return String.fromCharCode(code, low);
}

function hexCode(): number {
  let value = 0;
  for (let count = 0; count < 4; count++) {
    const digit = hexDigit(state.source.charCodeAt(state.offset + count) | 0);
    if (digit < 0) return -1;
    value = value * 16 + digit;
  }
  state.offset += 4;
  return value;
}

function readEscape(): string {
  const start = state.offset - 1;
  const code = state.source.charCodeAt(state.offset++);
  switch (code) {
    case 34: return '"';
    case 47: return '/';
    case 92: return '\\';
    case 98: return '\b';
    case 102: return '\f';
    case 110: return '\n';
    case 114: return '\r';
    case 116: return '\t';
    case 117: return unicodeEscape(start);
    default: return fail('a valid string escape', start);
  }
}

function quotedString(): string {
  let value = '';
  for (;;) {
    value += match(quotedText) ?? '';
    if (take(34)) return value;
    if (!take(92)) fail('the closing quote of a string');
    value += readEscape();
  }
}

function blockStringValue(raw: string): string {
  const lines = raw.split(/\r\n|[\n\r]/);
  if (lines.length === 1) return /[^ \t]/.test(raw) ? raw : '';
  let common = Infinity;
  let first = lines.length;
  let last = -1;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    let indent = 0;
    while (line.charCodeAt(indent) === 32 || line.charCodeAt(indent) === 9) indent++;
    if (indent === line.length) continue;
    if (i !== 0 && indent < common) common = indent;
    if (first === lines.length) first = i;
    last = i;
  }
  if (common !== Infinity && common !== 0) {
    for (let i = Math.max(1, first); i <= last; i++) lines[i] = lines[i].slice(common);
  }
  const trimmed = first === 0 && last === lines.length - 1 ? lines : lines.slice(first, last + 1);
  return trimmed.join('\n');
}

function blockString(): string {
  let value = '';
  let start = state.offset;
  for (;;) {
    const delimiter = state.source.indexOf('"""', start);
    if (delimiter === -1) {
      state.offset = state.source.length;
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
  const block = state.source.startsWith('"""', state.offset);
  state.offset += block ? 3 : 1;
  const value = block ? blockString() : quotedString();
  skipIgnored();
  return { kind: Kind.String, value, block };
}
