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
    ['....', 3],
    ['.....', 3],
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
  for (const [input, position] of [
    ['1...F', 2],
    ['1.5...F', 3],
    ['1e2...F', 3],
    ['-1...F', 3],
  ] as const) {
    expect(() => stripIgnoredCharacters(input)).toThrow(
      expect.objectContaining({ positions: [position] }),
    );
    const lexer = new Lexer(new Source(input));
    expect(() => {
      while (lexer.advance().kind !== TokenKind.EOF) continue;
    }).toThrow(expect.objectContaining({ positions: [position] }));
  }
  expect(() => parse('{ a .', { maxTokens: 2 })).toThrow('Unexpected character: ".".');
  expect(() => parse('{ a ...F }', { maxTokens: 2 })).toThrow(
    'Document contains more than 2 tokens.',
  );
});

it('handles BOM, separators, comments, block strings and invalid characters consistently across Lexer and compaction', () => {
  expect(
    stripIgnoredCharacters('\uFEFFa\uFEFFb 1.5\uFEFF...F # \t\uFEFF\u00A0\n"x"\r\n"""\\"""a"""'),
  ).toBe('a b 1.5 ...F "x" """\\"""a"""');
  const blockLexer = new Lexer(new Source('"""a\r\nb\rc"""\r\ntail'));
  const blockToken = blockLexer.advance();
  expect(blockToken).toMatchObject({
    kind: TokenKind.BLOCK_STRING,
    value: 'a\nb\nc',
    line: 1,
    column: 1,
  });
  expect(blockLexer.advance()).toMatchObject({
    kind: TokenKind.NAME,
    value: 'tail',
    line: 4,
    column: 1,
  });

  for (const [input, position] of [
    ['\u00A0', 0],
    ['\u2028', 0],
    ['\u2029', 0],
    ['\u0000', 0],
    ['\u001F', 0],
    ['\u007F', 0],
    ['\uD800', 0],
    ['\uDC00', 0],
    ['# \uDC00', 2],
    ['"\uD800"', 1],
    ['"""\uD800"""', 3],
    ['"', 0],
    ['"a\nb"', 0],
    ['"""', 0],
    ['"""a\\"""', 0],
    ['""""', 0],
  ] as const) {
    expect(() => stripIgnoredCharacters(input)).toThrow(
      expect.objectContaining({ positions: [position] }),
    );
    const lexer = new Lexer(new Source(input));
    expect(() => {
      while (lexer.advance().kind !== TokenKind.EOF) continue;
    }).toThrow(expect.objectContaining({ positions: [position] }));
  }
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
