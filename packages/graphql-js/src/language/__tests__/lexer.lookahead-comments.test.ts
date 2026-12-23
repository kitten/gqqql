import { describe, expect, it } from 'vitest';
import { GraphQLError } from '../../error';
import {
  Lexer,
  parse,
  parseConstValue,
  parseType,
  parseValue,
  print,
  Source,
  TokenKind,
} from '../index';
import { Parser } from '../parser';

const entries = [
  ['parse', parse, '{ a }'],
  ['parseValue', parseValue, '[1]'],
  ['parseConstValue', parseConstValue, '[1]'],
  ['parseType', parseType, '[Int!]'],
] as const;

function captureError(run: () => unknown): GraphQLError {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(GraphQLError);
    return error as GraphQLError;
  }
  expect.unreachable('Expected syntax error');
}

describe('lexer lookahead comment limits', () => {
  it.each(entries)(
    'enforces maxComments identically on fresh and peeked lexers for %s',
    (_name, fn, body) => {
      const twoComments = new Source('# one\n# two\n' + body);
      const nativeError = captureError(() => fn(twoComments, { maxComments: 1 }));
      expect(nativeError).toMatchObject({
        message: 'Syntax Error: Document contains too many comments.',
        source: twoComments,
        positions: [6],
        locations: [{ line: 2, column: 1 }],
      });

      for (const peeks of [0, 1, 2]) {
        const lexer = new Lexer(twoComments);
        for (let i = 0; i < peeks; i++) lexer.lookahead();
        const error = captureError(() => fn(twoComments, { lexer, maxComments: 1 }));
        expect(error.message).toBe(nativeError.message);
        expect(error.source).toBe(twoComments);
        expect(error.positions).toEqual(nativeError.positions);
        expect(error.locations).toEqual(nativeError.locations);
      }

      const expectedPrinted = print(fn(twoComments, { maxComments: 2 }));
      for (const peeks of [0, 1, 2]) {
        const lexer = new Lexer(twoComments);
        for (let i = 0; i < peeks; i++) lexer.lookahead();
        expect(print(fn(twoComments, { lexer, maxComments: 2 }))).toBe(expectedPrinted);
      }
    },
  );

  it.each(entries)(
    'enforces maxComments: 0 and reports the first exceeding comment for %s',
    (_name, fn, body) => {
      const oneComment = new Source('# one\n' + body);
      for (const peeks of [0, 1, 2]) {
        const lexer = new Lexer(oneComment);
        for (let i = 0; i < peeks; i++) lexer.lookahead();
        expect(() => fn(oneComment, { lexer, maxComments: 0 })).toThrow(
          expect.objectContaining({
            message: 'Syntax Error: Document contains too many comments.',
            source: oneComment,
            positions: [0],
            locations: [{ line: 1, column: 1 }],
          }),
        );
      }

      const noComments = new Source(body);
      for (const peeks of [0, 1]) {
        const lexer = new Lexer(noComments);
        for (let i = 0; i < peeks; i++) lexer.lookahead();
        expect(print(fn(noComments, { lexer, maxComments: 0 }))).toBe(print(fn(noComments)));
      }

      const threeComments = new Source('# one\n# two\n# three\n' + body);
      const peeked = new Lexer(threeComments);
      peeked.lookahead();
      expect(() => fn(threeComments, { lexer: peeked, maxComments: 1 })).toThrow(
        expect.objectContaining({
          message: 'Syntax Error: Document contains too many comments.',
          source: threeComments,
          positions: [6],
          locations: [{ line: 2, column: 1 }],
        }),
      );
    },
  );

  it.each(entries)(
    'enforces trailing comments crossing the limit after peeked leading comments for %s',
    (_name, fn, body) => {
      const withTrailing = new Source('# one\n# two\n' + body + ' # three');
      const tailOffset = withTrailing.body.lastIndexOf('#');
      for (const peeks of [0, 1, 2]) {
        const lexer = new Lexer(withTrailing);
        for (let i = 0; i < peeks; i++) lexer.lookahead();
        expect(() => fn(withTrailing, { lexer, maxComments: 2 })).toThrow(
          expect.objectContaining({
            message: 'Syntax Error: Document contains too many comments.',
            source: withTrailing,
            positions: [tailOffset],
            locations: [{ line: 3, column: body.length + 2 }],
          }),
        );
      }

      const atLimitTrailing = new Source('# one\n' + body + ' # two');
      const peeked = new Lexer(atLimitTrailing);
      peeked.lookahead();
      expect(print(fn(atLimitTrailing, { lexer: peeked, maxComments: 2 }))).toBe(
        print(fn(atLimitTrailing)),
      );
    },
  );

  it('enforces maxComments on Parser with peeked and already-advanced lexers', () => {
    const source = new Source('# one\n# two\n{ a }');
    const peeked = new Lexer(source);
    peeked.lookahead();
    const parser = new Parser(source, { lexer: peeked, maxComments: 1 });
    expect(() => parser.parseDocument()).toThrow(
      expect.objectContaining({
        message: 'Syntax Error: Document contains too many comments.',
        source,
        positions: [6],
        locations: [{ line: 2, column: 1 }],
      }),
    );

    const advancedOver = new Lexer(source);
    advancedOver.advance();
    expect(() =>
      new Parser(source, { lexer: advancedOver, maxComments: 1 }).parseSelectionSet(),
    ).toThrow(
      expect.objectContaining({
        message: 'Syntax Error: Document contains too many comments.',
        source,
        positions: [6],
        locations: [{ line: 2, column: 1 }],
      }),
    );

    const advancedAtLimit = new Lexer(source);
    advancedAtLimit.advance();
    expect(
      print(new Parser(source, { lexer: advancedAtLimit, maxComments: 2 }).parseSelectionSet()),
    ).toBe('{\n  a\n}');

    const onlyComments = new Source('# one\n# two\n');
    const advancedEof = new Lexer(onlyComments);
    advancedEof.advance();
    expect(() =>
      new Parser(onlyComments, { lexer: advancedEof, maxComments: 1 }).expectToken(TokenKind.EOF),
    ).toThrow(
      expect.objectContaining({
        message: 'Syntax Error: Document contains too many comments.',
        source: onlyComments,
        positions: [6],
        locations: [{ line: 2, column: 1 }],
      }),
    );
  });

  it('keeps maxSourceLength precedence and preserves comment count across failed reads', () => {
    const source = new Source('# one\n# two\n{ a }');
    const peeked = new Lexer(source);
    peeked.lookahead();
    expect(() => parse(source, { lexer: peeked, maxComments: 1, maxSourceLength: 4 })).toThrow(
      /maximum source length/,
    );

    const retryLexer = new Lexer(source);
    expect(() => parse(source, { lexer: retryLexer, maxComments: 1 })).toThrow(/too many comments/);
    expect(retryLexer._commentCount).toBe(1);
    retryLexer._maxComments = 2;
    const token = retryLexer.lookahead();
    expect(token.kind).toBe(TokenKind.BRACE_L);
    expect(token.line).toBe(3);
    expect(token.column).toBe(1);
  });

  it('matches native parse for negative maxComments ceilings on comment-free and commented sources', () => {
    const cleanSource = new Source('{ a }');
    expect(print(parse(cleanSource, { maxComments: -1 }))).toBe('{\n  a\n}');
    expect(print(parse(cleanSource, { lexer: new Lexer(cleanSource), maxComments: -1 }))).toBe(
      '{\n  a\n}',
    );

    const commented = new Source('\n# first\n{ a }');
    const freshLexer = new Lexer(commented);
    expect(() => parse(commented, { lexer: freshLexer, maxComments: -1 })).toThrow(
      expect.objectContaining({
        message: 'Syntax Error: Document contains too many comments.',
        positions: [1],
        locations: [{ line: 2, column: 1 }],
      }),
    );

    const peekedLexer = new Lexer(commented);
    peekedLexer.lookahead();
    expect(() => parse(commented, { lexer: peekedLexer, maxComments: -1 })).toThrow(
      expect.objectContaining({
        message: 'Syntax Error: Document contains too many comments.',
        positions: [1],
        locations: [{ line: 2, column: 1 }],
      }),
    );
  });
});
