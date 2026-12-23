import { Kind as NativeKind } from '@gqqql/ast';
import { parseValue } from '@gqqql/query-parser';
import { scanNumber } from '@gqqql/query-parser/internal';
import { Source, Token } from './source';
import { languageSyntaxError, rethrowSyntaxError } from './syntax';
import { TokenKind } from './tokenKind';

/** The parser’s view of the current token, source position and lookahead. */
export interface LexerInterface {
  source: Source;
  lastToken: Token;
  token: Token;
  line: number;
  lineStart: number;
  _maxComments?: number | undefined;
  _commentCount?: number | undefined;
  advance(): Token;
  lookahead(): Token;
}

const punctuators = new Set<string>('!$&():=@[]{|}');
/** Tests whether a token kind represents GraphQL punctuation. */
export function isPunctuatorTokenKind(kind: TokenKind): boolean {
  return kind === TokenKind.DOT || kind === TokenKind.SPREAD || punctuators.has(kind);
}

/** Creates a token using source offsets and the lexer's current line. */
export function createToken(
  lexer: LexerInterface,
  kind: TokenKind,
  start: number,
  end: number,
  value?: string,
): Token {
  return new Token(kind, start, end, lexer.line, start - lexer.lineStart + 1, value);
}

/** Formats the character at a source offset or the end-of-file marker. */
export function printCodePointAt(lexer: LexerInterface, location: number): string {
  const code = lexer.source.body.codePointAt(location);
  return code === undefined ? TokenKind.EOF : JSON.stringify(String.fromCodePoint(code));
}

const namePattern = /[_A-Za-z][_0-9A-Za-z]*/y;
const quotedPattern = /"(?:[^"\\\r\n]|\\[^\r\n])*"/y;
const ignoredPattern = /[ \t,\uFEFF]+|\r\n|[\r\n]/y;
const commentPattern = /#[^\r\n]*/y;
const linePattern = /\r\n|[\r\n]/g;

function match(pattern: RegExp, body: string, start: number): string | undefined {
  pattern.lastIndex = start;
  return pattern.exec(body)?.[0];
}

function readBlock(body: string, start: number): string | undefined {
  let end = body.indexOf('"""', start + 3);
  while (end !== -1 && body[end - 1] === '\\') end = body.indexOf('"""', end + 3);
  return end === -1 ? undefined : body.slice(start, end + 3);
}

/** Reads a GraphQL name token starting at the given source offset. */
export function readName(lexer: LexerInterface, start: number): Token {
  const name = match(namePattern, lexer.source.body, start);
  if (name === undefined) throw languageSyntaxError(lexer.source, start, 'Expected a name.');
  return createToken(lexer, TokenKind.NAME, start, start + name.length, name);
}

/** Scans GraphQL source into linked tokens with lookahead. */
export class Lexer implements LexerInterface {
  readonly source: Source;
  lastToken = new Token(TokenKind.SOF, 0, 0, 0, 0);
  token = this.lastToken;
  line = 1;
  lineStart = 0;
  _maxComments: number | undefined;
  _commentCount = 0;

  constructor(source: Source) {
    this.source = source;
  }

  get [Symbol.toStringTag](): string {
    return 'Lexer';
  }

  advance(): Token {
    this.lastToken = this.token;
    return (this.token = this.lookahead());
  }

  lookahead(): Token {
    const limit = this._maxComments ?? Infinity;
    if (this._commentCount > 0 && this._commentCount > limit) {
      throw languageSyntaxError(
        this.source,
        this.exceedingCommentOffset(limit),
        'Document contains too many comments.',
      );
    }

    let token = this.token;
    if (token.kind === TokenKind.EOF) return token;
    do {
      if (!token.next) {
        const next = this.readToken(token.end);
        next.prev = token;
        token.next = next;
      }
      token = token.next;
    } while (token.kind === TokenKind.COMMENT);

    return token;
  }

  private exceedingCommentOffset(limit: number): number {
    let token = this.token;
    while (token.prev) token = token.prev;
    let count = 0;
    for (let cursor: Token | null = token; cursor; cursor = cursor.next) {
      if (cursor.kind === TokenKind.COMMENT && ++count > limit) return cursor.start;
    }
    return this.token.start;
  }

  private readToken(start: number): Token {
    const { source } = this;
    const { body } = source;
    const prevLine = this.line;
    const prevLineStart = this.lineStart;
    for (
      let ignored = match(ignoredPattern, body, start);
      ignored;
      ignored = match(ignoredPattern, body, start)
    ) {
      start += ignored.length;
      if (ignored[0] === '\n' || ignored[0] === '\r') {
        this.line++;
        this.lineStart = start;
      }
    }

    if (start === body.length) return createToken(this, TokenKind.EOF, start, start);

    const character = body[start];
    if (character === '#') {
      const text = match(commentPattern, body, start)!;
      const invalid = text.search(/[\uD800-\uDFFF]/u);
      if (invalid !== -1) {
        this.line = prevLine;
        this.lineStart = prevLineStart;
        throw languageSyntaxError(source, start + invalid, 'Invalid Unicode source character.');
      }
      if (this._commentCount + 1 > (this._maxComments ?? Infinity)) {
        this.line = prevLine;
        this.lineStart = prevLineStart;
        throw languageSyntaxError(source, start, 'Document contains too many comments.');
      }
      this._commentCount++;
      return createToken(this, TokenKind.COMMENT, start, start + text.length, text.slice(1));
    }
    if (character === '.' && body.startsWith('...', start)) {
      return createToken(this, TokenKind.SPREAD, start, start + 3);
    }
    if (punctuators.has(character)) {
      return createToken(this, character as TokenKind, start, start + 1);
    }
    if (/[_A-Za-z]/.test(character)) return readName(this, start);
    if (character === '"' || /[-0-9]/.test(character)) {
      try {
        if (character !== '"') {
          const { kind, value } = scanNumber(body, start);
          return createToken(
            this,
            kind === NativeKind.Int ? TokenKind.INT : TokenKind.FLOAT,
            start,
            start + value.length,
            value,
          );
        }
        const block = body.startsWith('"""', start);
        const text = block ? readBlock(body, start) : match(quotedPattern, body, start);
        if (text === undefined) throw languageSyntaxError(source, start, 'Unterminated string.');

        const native = parseValue(text);
        if (native.kind === NativeKind.String) {
          const token = createToken(
            this,
            block ? TokenKind.BLOCK_STRING : TokenKind.STRING,
            start,
            start + text.length,
            native.value,
          );
          if (block) {
            linePattern.lastIndex = 0;
            for (let line = linePattern.exec(text); line; line = linePattern.exec(text)) {
              this.line++;
              this.lineStart = start + linePattern.lastIndex;
            }
          }
          return token;
        }
      } catch (error) {
        rethrowSyntaxError(error, source, character === '"' ? start : 0);
      }
    }
    throw languageSyntaxError(
      source,
      start,
      'Unexpected character: ' + printCodePointAt(this, start) + '.',
    );
  }
}

// NOTE(@kitten): The native cursor budgets lookahead before validating it.
/** Checks for a lexical error starting at the given source offset. */
export function checkTokenStart(source: Source, offset: number): void {
  const character = source.body[offset];
  if (punctuators.has(character) || /[_A-Za-z]/.test(character)) return;
  const lexer = new Lexer(source);
  lexer.token = new Token(TokenKind.SOF, offset, offset, 0, 0);
  lexer.lookahead();
}

export { Token, TokenKind };
