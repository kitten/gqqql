import { expect, it } from 'vitest';
import { Lexer, parse, Source, stripIgnoredCharacters, TokenKind } from '../index';
import { isPunctuatorTokenKind } from '../lexer';

it('separates names and spreads while compacting single-character punctuation', () => {
  expect(stripIgnoredCharacters('A ! $ & ( ) : = @ [ ] { | } B _1 ... C')).toBe(
    'A!$&():=@[]{|}B _1 ...C',
  );
  expect(isPunctuatorTokenKind(TokenKind.DOT)).toBe(true);
  expect(isPunctuatorTokenKind(TokenKind.SPREAD)).toBe(true);
});

it('rejects stray single and double dots in Lexer, stripIgnoredCharacters and token-limited parse', () => {
  for (const [input, position] of [
    ['{ a . .. b }', 4],
    ['{ a(x: [1 . 5]) }', 10],
    ['.', 0],
    ['..', 0],
    ['.5', 0],
  ] as const) {
    expect(() => stripIgnoredCharacters(input)).toThrow(
      expect.objectContaining({
        message: 'Syntax Error: Unexpected character: ".".',
        positions: [position],
      }),
    );
    const lexer = new Lexer(new Source(input));
    expect(() => {
      while (lexer.advance().kind !== TokenKind.EOF) continue;
    }).toThrow(
      expect.objectContaining({
        message: 'Syntax Error: Unexpected character: ".".',
        positions: [position],
      }),
    );
  }
  expect(() => parse('{ a .', { maxTokens: 2 })).toThrow('Unexpected character: ".".');
  expect(() => parse('{ a ...F }', { maxTokens: 2 })).toThrow(
    'Document contains more than 2 tokens.',
  );
});

it('reports the original source after lexer fallback and direct scanning', () => {
  for (const suffix of ['# \ud800', '01', '?', '.']) {
    const body = '"a\\nb" \n' + suffix;
    const source = new Source(body, 'operation', { line: 4, column: 2 });
    for (const input of [source, body]) {
      expect(() => stripIgnoredCharacters(input)).toThrow(
        expect.objectContaining({
          source: input === body ? new Source(body) : source,
          positions: [body.length - 1],
        }),
      );
    }
  }
});
