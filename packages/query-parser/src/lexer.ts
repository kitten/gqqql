// @ref LLP 0006#design-notes
import { Kind, type LeafValue, type StringValue } from '@gqqql/ast';
import { syntaxError } from '@gqqql/errors';

let source = '';
let offset = 0;
let lookahead = 0;

const surrogateCodeUnit = /[\uD800-\uDFFF]/;
const loneSurrogate = /[\uD800-\uDFFF]/u;
const quotedText = /[^"\\\r\n]+/y;
const indentation = / +/y;

export function start(input: string): void {
  if (surrogateCodeUnit.test(input)) {
    const invalid = input.search(loneSurrogate);
    if (invalid !== -1) throw syntaxError(input, invalid, 'Invalid Unicode source character.');
  }
  source = input;
  offset = 0;
}

export function finish(): void {
  source = '';
  offset = 0;
}

export function position(): number {
  return offset;
}

export function fail(expected: string, at = offset): never {
  throw syntaxError(source, at, 'Expected ' + expected + '.');
}

export function atEnd(): boolean {
  return offset === source.length;
}

export function peek(): number {
  return lookahead;
}

export function isNameStart(code: number): boolean {
  // NOTE(@kitten): Folding the ASCII case leaves one unsigned range test.
  return (((code | 32) - 97) >>> 0) < 26 || code === 95;
}

function isDigit(code: number): boolean {
  return code >= 48 && code <= 57;
}

export function skipIgnored(): void {
  afterIgnored(offset, source.charCodeAt(offset) | 0);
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
        code = source.charCodeAt(++cursor) | 0;
        if (code === 32) code = source.charCodeAt(++cursor) | 0;
        if (code === 32) code = source.charCodeAt(++cursor) | 0;
        if (code === 32) {
          indentation.lastIndex = cursor;
          indentation.test(source);
          cursor = indentation.lastIndex;
          code = source.charCodeAt(cursor) | 0;
        }
        continue;
      case 35:
        do {
          cursor++;
          const next = source.charCodeAt(cursor);
          if (next === 10 || next === 13) break;
        } while (cursor < source.length);
        break;
      default:
        offset = cursor;
        lookahead = code;
        return;
    }
    code = source.charCodeAt(cursor) | 0;
  }
}

function readName(ignored: boolean): string {
  const start = offset;
  let cursor = start;
  let code = source.charCodeAt(cursor) | 0;
  if (!isNameStart(code)) fail('a name');
  do {
    code = source.charCodeAt(++cursor) | 0;
  } while (isNameStart(code) || isDigit(code));
  if (ignored) afterIgnored(cursor, code);
  else offset = cursor;
  return source.slice(start, cursor);
}

export function rawName(): string {
  return readName(false);
}

export function name(): string {
  return readName(true);
}

export function eatKeyword(keyword: string): boolean {
  if (!source.startsWith(keyword, offset)) return false;
  const end = offset + keyword.length;
  const code = source.charCodeAt(end) | 0;
  if (isNameStart(code) || isDigit(code)) return false;
  afterIgnored(end, code);
  return true;
}

export function take(code: number): boolean {
  if (source.charCodeAt(offset) !== code) return false;
  offset++;
  return true;
}

export function eat(code: number): boolean {
  if (lookahead !== code) return false;
  offset++;
  skipIgnored();
  return true;
}

export function consumePunctuator(): void {
  offset++;
  skipIgnored();
}

export function expect(code: number): void {
  if (!eat(code)) fail(JSON.stringify(String.fromCharCode(code)));
}

export function expectRaw(code: number): void {
  if (!take(code)) fail(JSON.stringify(String.fromCharCode(code)));
}

export function spread(): void {
  if (!source.startsWith('...', offset)) fail('"..."');
  offset += 3;
  skipIgnored();
}

function match(pattern: RegExp): string | undefined {
  pattern.lastIndex = offset;
  if (!pattern.test(source)) return undefined;
  return source.slice(offset, (offset = pattern.lastIndex));
}

export function numericValue(): LeafValue {
  const start = offset;
  let cursor = start;
  let code = source.charCodeAt(cursor);
  if (code === 45) code = source.charCodeAt(++cursor);
  if (!isDigit(code)) fail('a complete numeric literal', start);
  if (code === 48) code = source.charCodeAt(++cursor);
  else do { code = source.charCodeAt(++cursor); } while (isDigit(code));

  let kind: typeof Kind.Int | typeof Kind.Float = Kind.Int;
  if (code === 46) {
    kind = Kind.Float;
    code = source.charCodeAt(++cursor);
    if (!isDigit(code)) fail('a complete numeric literal', start);
    do { code = source.charCodeAt(++cursor); } while (isDigit(code));
  }
  if (code === 69 || code === 101) {
    kind = Kind.Float;
    code = source.charCodeAt(++cursor);
    if (code === 43 || code === 45) code = source.charCodeAt(++cursor);
    if (!isDigit(code)) fail('a complete numeric literal', start);
    do { code = source.charCodeAt(++cursor); } while (isDigit(code));
  }
  if (code === 46 || isDigit(code) || isNameStart(code)) {
    fail('a complete numeric literal', start);
  }
  afterIgnored(cursor, code | 0);
  return { kind, value: source.slice(start, cursor) };
}

function hexDigit(code: number): number {
  const digit = code - 48;
  if ((digit >>> 0) < 10) return digit;
  const letter = (code | 32) - 97;
  return (letter >>> 0) < 6 ? letter + 10 : -1;
}

function unicodeEscape(start: number): string {
  if (take(123)) {
    let cursor = offset;
    let char = source.charCodeAt(cursor) | 0;
    let digit = hexDigit(char);
    if (digit < 0) fail('a braced Unicode escape', start);
    let code = 0;
    do {
      code = code * 16 + digit;
      char = source.charCodeAt(++cursor) | 0;
      digit = hexDigit(char);
    } while (digit >= 0);
    if (char !== 125) fail('a braced Unicode escape', start);
    if (code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) {
      fail('a Unicode scalar value', start);
    }
    offset = cursor + 1;
    return String.fromCodePoint(code);
  }

  const code = hexCode();
  if (code === -1) fail('four hexadecimal digits', start);
  if (code < 0xd800 || code > 0xdfff) return String.fromCharCode(code);
  if (code >= 0xdc00 || !source.startsWith('\\u', offset)) fail('a Unicode scalar value', start);

  offset += 2;
  const low = hexCode();
  if (low < 0xdc00 || low > 0xdfff) fail('an escaped low surrogate', start);
  return String.fromCharCode(code, low);
}

function hexCode(): number {
  let value = 0;
  for (let count = 0; count < 4; count++) {
    const digit = hexDigit(source.charCodeAt(offset + count) | 0);
    if (digit < 0) return -1;
    value = value * 16 + digit;
  }
  offset += 4;
  return value;
}

function readEscape(): string {
  const start = offset - 1;
  const code = source.charCodeAt(offset++);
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
  let start = offset;
  for (;;) {
    const delimiter = source.indexOf('"""', start);
    if (delimiter === -1) {
      offset = source.length;
      return fail('the closing delimiter of a block string');
    }
    if (delimiter === start || source.charCodeAt(delimiter - 1) !== 92) {
      offset = delimiter + 3;
      return blockStringValue(value + source.slice(start, delimiter));
    }
    value += source.slice(start, delimiter - 1) + '"""';
    start = delimiter + 3;
  }
}

export function stringValue(): StringValue {
  const block = source.startsWith('"""', offset);
  offset += block ? 3 : 1;
  const value = block ? blockString() : quotedString();
  skipIgnored();
  return { kind: Kind.String, value, block };
}
