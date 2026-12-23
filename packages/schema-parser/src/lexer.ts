// @ref LLP 0007#sdl-parsing
// @ref LLP 0006#design-notes
import { Kind, type LeafValue, type StringValue } from '@gqqql/ast';
import { syntaxError } from '@gqqql/errors';
const state = { source: '', length: 0, offset: 0, lookahead: 0 };
const isWellFormed = (String.prototype as { isWellFormed?: (this: string) => boolean })
  .isWellFormed;
const loneSurrogate = /[\uD800-\uDFFF]/u;
const nameContinue = new Uint8Array(128);
for (let code = 0; code < nameContinue.length; code++) {
  if (isNameStart(code) || isDigit(code)) nameContinue[code] = 1;
}

function codeAt(cursor: number): number {
  return cursor < state.length ? state.source.charCodeAt(cursor) : 0;
}

export function start(source: string): void {
  if (!isWellFormed?.call(source)) {
    const invalid = source.search(loneSurrogate);
    if (invalid !== -1) throw syntaxError(source, invalid, 'Invalid Unicode source character.');
  }
  state.source = source;
  state.length = source.length;
  state.offset = 0;
  skipIgnored();
}

export function finish(): void {
  state.source = '';
  state.length = state.offset = state.lookahead = 0;
}

export function position(): number {
  return state.offset;
}

export function fail(expected: string, at = state.offset): never {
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

function skipIgnored(): void {
  advance(state.offset, codeAt(state.offset));
}

function advance(cursor: number, code: number): void {
  while (code <= 44 || code === 0xfeff) {
    if (code === 35) {
      while (++cursor < state.length) {
        code = state.source.charCodeAt(cursor);
        if (code === 10 || code === 13) break;
      }
    } else if (
      code === 32 ||
      code === 44 ||
      code === 9 ||
      code === 10 ||
      code === 13 ||
      code === 0xfeff
    ) {
      cursor++;
    } else break;
    code = codeAt(cursor);
  }
  state.offset = cursor;
  state.lookahead = code;
}

export function name(): string {
  const start = state.offset;
  let cursor = start;
  let code = state.lookahead;
  if (!isNameStart(code)) fail('a name');
  do {
    code = codeAt(++cursor);
  } while (code < 128 && nameContinue[code]);

  advance(cursor, code);
  return state.source.slice(start, cursor);
}

export function eatKeyword(keyword: string): boolean {
  if (!state.source.startsWith(keyword, state.offset)) return false;

  const end = state.offset + keyword.length;
  const code = codeAt(end);
  if (code < 128 && nameContinue[code]) return false;
  advance(end, code);
  return true;
}

function take(code: number): boolean {
  if (codeAt(state.offset) !== code) return false;
  state.offset++;
  return true;
}

export function eat(code: number): boolean {
  if (state.lookahead !== code) return false;
  consumePunctuator();
  return true;
}

export function consumePunctuator(): void {
  state.offset++;
  skipIgnored();
}

export function expect(code: number): void {
  if (!eat(code)) fail(JSON.stringify(String.fromCharCode(code)));
}

export function numericValue(): LeafValue {
  const start = state.offset;
  let cursor = start;
  let code = state.lookahead;
  if (code === 45) code = codeAt(++cursor);
  if (!isDigit(code)) fail('a complete numeric literal', start);
  if (code === 48) code = codeAt(++cursor);
  else {
    do {
      code = codeAt(++cursor);
    } while (isDigit(code));
  }

  let kind: typeof Kind.Int | typeof Kind.Float = Kind.Int;
  if (code === 46) {
    kind = Kind.Float;
    code = codeAt(++cursor);
    if (!isDigit(code)) fail('a complete numeric literal', start);
    do {
      code = codeAt(++cursor);
    } while (isDigit(code));
  }
  if (code === 69 || code === 101) {
    kind = Kind.Float;
    code = codeAt(++cursor);
    if (code === 43 || code === 45) code = codeAt(++cursor);
    if (!isDigit(code)) fail('a complete numeric literal', start);
    do {
      code = codeAt(++cursor);
    } while (isDigit(code));
  }
  if (code === 46 || isDigit(code) || isNameStart(code)) {
    fail('a complete numeric literal', start);
  }
  advance(cursor, code);
  return { kind, value: state.source.slice(start, cursor) };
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
