// @ref LLP 0004#tests-that-are-not-model-checking
import assert from 'node:assert/strict';
import * as shim from '@gqqql/graphql-js';
import * as stock from 'graphql';
import { test } from 'vitest';
import { fixedLanguageSeeds, makeLanguageCase } from '../language';

interface TokenSnapshot {
  readonly kind: string;
  readonly start: number;
  readonly end: number;
  readonly line: number;
  readonly column: number;
  readonly value: string | undefined;
}

function snapshot(token: {
  kind: string;
  start: number;
  end: number;
  line: number;
  column: number;
  value?: string;
}): TokenSnapshot {
  return {
    kind: token.kind,
    start: token.start,
    end: token.end,
    line: token.line,
    column: token.column,
    value: token.value,
  };
}

function lexAll(
  LexerCtor: typeof shim.Lexer | typeof stock.Lexer,
  SourceCtor: typeof shim.Source | typeof stock.Source,
  body: string,
): { tokens: TokenSnapshot[]; chain: TokenSnapshot[] } {
  const lexer = new LexerCtor(new SourceCtor(body));
  const tokens: TokenSnapshot[] = [];
  for (;;) {
    const peek = lexer.lookahead();
    assert.equal(lexer.lookahead(), peek, 'lookahead is idempotent');
    const token = lexer.advance();
    assert.equal(token, peek, 'advance returns lookahead token');
    tokens.push(snapshot(token));
    if (token.kind === '<EOF>') break;
  }
  const chain: TokenSnapshot[] = [];
  let cursor = lexer.token;
  while (cursor.prev) cursor = cursor.prev;
  for (let node: typeof cursor | null = cursor.next; node; node = node.next) {
    chain.push(snapshot(node));
  }
  return { tokens, chain };
}

function semanticTokens(tokens: readonly TokenSnapshot[]) {
  return tokens.map(({ kind, value }) => ({ kind, value }));
}

function capture<T>(fn: () => T) {
  try {
    return { ok: true, value: fn() } as const;
  } catch (error) {
    return { ok: false, error } as const;
  }
}

const exactCompactionInputs = [
  '',
  '   \t,\n\r\r\n\uFEFF  ',
  'A ! $ & ( ) : = @ [ ] { | } B _1 ... C',
  'a b 1 2 -0 0 1.5 -2.3e+4 1e-2',
  '1 ...F',
  '1.5 ...F',
  '1e2 ...F',
  '-1 ...F',
  'a ...F',
  'a...F',
  '"s" ...F',
  '"s"...F',
  '"""b""" ...F',
  '"""b"""...F',
  '...F ...G',
  '"a" "b" a "b" "a" b',
  '"""a""" b a """b""" """a""" """b"""',
  '"""a"""{"""b"""}',
  '\uFEFFquery Q { a\uFEFFb 1\uFEFF2 a\uFEFF...F }',
  '# leading comment',
  '# first\n# second\r\n# third\r{ a } # trailing',
  'a # comment\nb 1 # comment\n...F { # comment\na }',
  '# 🌍 \t \uFEFF \u00A0 \u2028 \u2029\n{ a }',
  '# \u0000\u0007\u0008\u000B\u000C\u001F\u007F\n{ a }',
  '"" "hello" "a\\"b\\\\c\\/d\\b\\f\\n\\r\\t" "\\u0041\\uD83D\\uDE00\\u{1F600}\\u{000041}"',
  '"🌍" "\uFEFF" "\u00A0\u2028\u2029" "\u0000\u0008\u001F\u007F"',
  '"""""" """hello""" """a"b""c"""',
  '"""\\"""leading"""',
  '"""middle \\""" quote"""',
  '"""trailing \\""" """',
  '"""backslash \\\\"""still inside"""',
  '"""# not a comment\t\uFEFF🌍\u00A0\u2028\u2029\u0000\u0007\u000B\u001F\u007F"""',
];

const multilineBlockStringInputs = [
  '"""\n  first\r\n  second\r  third\n"""',
  '"""\n\n    indented\n      more\n\n"""',
  'query Q($a: [Int!]! = [1, 2]) @dir(x: """\n  a\n  b\n""") { alias: field(s: "ok") ... on Query { __typename } }',
];

const exactPositionInvalidInputs = [
  '.',
  '..',
  '....',
  '.....',
  '{ a . .. b }',
  '{ a(x: [1 . 5]) }',
  '.5',
  '-.5',
  '1.',
  '1..5',
  '1...F',
  '1.5...F',
  '1e2...F',
  '-1...F',
  '1.5e+2...F',
  '01',
  '-01',
  '12x',
  '1.e1',
  '1e+',
  '-',
  '--1',
  '+1',
  '?',
  '~',
  ';',
  '`',
  "'single'",
  '\u00A0',
  '\u2028',
  '\u2029',
  '\u0085',
  '\u3000',
  '{ a \u00A0 b }',
  '{ a \u2028 b }',
  '{ a \u2029 b }',
  '\u0000',
  '\u0007',
  '\u0008',
  '\u000B',
  '\u000C',
  '\u001F',
  '\u007F',
  '\uD800',
  '\uDC00',
  '\uDC00\uD800',
  '# \uD800',
  '# \uDC00',
  '# \uDC00\uD800',
  '"\uD800"',
  '"\uDC00"',
  '"\uDC00\uD800"',
  '"\\uD800"',
  '"\\uDC00"',
  '"\\u{D800}"',
  '"\\u{110000}"',
  '"""\uD800"""',
  '"""\uDC00"""',
  '"""\uDC00\uD800"""',
  '"\\x"',
  '"\\u123"',
  '"\\u123G"',
  '"\\u{}"',
  '"\\u{123G}"',
];

const unterminatedStringInputs = [
  '"',
  '"unterminated',
  '"line\nbreak"',
  '"line\rbreak"',
  '"dangling\\"',
  '"""',
  '"""unterminated',
  '"""almost""',
  '"""escaped\\"""',
  '""""',
  '"""""""',
];

test('Lexer and stripIgnoredCharacters agree with GraphQL.js on valid lexical edge cases', () => {
  for (const input of [...exactCompactionInputs, ...multilineBlockStringInputs]) {
    const compatLex = lexAll(shim.Lexer, shim.Source, input);
    const stockLex = lexAll(stock.Lexer, stock.Source, input);
    assert.deepEqual(compatLex.tokens, stockLex.tokens, `Lexer tokens for ${JSON.stringify(input)}`);
    assert.deepEqual(
      compatLex.chain,
      stockLex.chain,
      `Lexer comment chain for ${JSON.stringify(input)}`,
    );

    const compatCompact = shim.stripIgnoredCharacters(input);
    const stockCompact = stock.stripIgnoredCharacters(input);
    assert.equal(
      shim.stripIgnoredCharacters(new shim.Source(input)),
      compatCompact,
      `stripIgnoredCharacters(Source) for ${JSON.stringify(input)}`,
    );
    assert.equal(
      shim.stripIgnoredCharacters(compatCompact),
      compatCompact,
      `stripIgnoredCharacters idempotency for ${JSON.stringify(input)}`,
    );
    if (exactCompactionInputs.includes(input)) {
      assert.equal(
        compatCompact,
        stockCompact,
        `stripIgnoredCharacters exact match for ${JSON.stringify(input)}`,
      );
    } else {
      assert.deepEqual(
        semanticTokens(lexAll(shim.Lexer, shim.Source, compatCompact).tokens),
        semanticTokens(lexAll(stock.Lexer, stock.Source, stockCompact).tokens),
        `stripIgnoredCharacters token equivalence for ${JSON.stringify(input)}`,
      );
    }
  }
});

test('Lexer and stripIgnoredCharacters agree with GraphQL.js on invalid lexical inputs', () => {
  for (const [strictPosition, inputs] of [
    [true, exactPositionInvalidInputs],
    [false, unterminatedStringInputs],
  ] as const) {
    for (const input of inputs) {
      const compatLex = capture(() => lexAll(shim.Lexer, shim.Source, input));
      const stockLex = capture(() => lexAll(stock.Lexer, stock.Source, input));
      assert.equal(compatLex.ok, false, `Expected shim Lexer syntax error for ${JSON.stringify(input)}`);
      assert.equal(stockLex.ok, false, `Expected stock Lexer syntax error for ${JSON.stringify(input)}`);
      assert.ok(compatLex.error instanceof shim.GraphQLError);
      assert.ok(stockLex.error instanceof stock.GraphQLError);
      assert.equal(compatLex.error.locations?.length, 1);
      assert.equal(stockLex.error.locations?.length, 1);

      const compatStrip = capture(() => shim.stripIgnoredCharacters(input));
      const stockStrip = capture(() => stock.stripIgnoredCharacters(input));
      assert.equal(
        compatStrip.ok,
        false,
        `Expected shim stripIgnoredCharacters syntax error for ${JSON.stringify(input)}`,
      );
      assert.equal(
        stockStrip.ok,
        false,
        `Expected stock stripIgnoredCharacters syntax error for ${JSON.stringify(input)}`,
      );
      assert.ok(compatStrip.error instanceof shim.GraphQLError);
      assert.ok(stockStrip.error instanceof stock.GraphQLError);
      assert.equal(compatStrip.error.locations?.length, 1);
      assert.equal(stockStrip.error.locations?.length, 1);
      assert.deepEqual(
        compatStrip.error.positions,
        compatLex.error.positions,
        `shim Lexer and stripIgnoredCharacters positions agree for ${JSON.stringify(input)}`,
      );
      if (strictPosition) {
        assert.deepEqual(
          compatLex.error.positions,
          stockLex.error.positions,
          `Lexer error position for ${JSON.stringify(input)}`,
        );
        assert.deepEqual(
          compatStrip.error.positions,
          stockStrip.error.positions,
          `stripIgnoredCharacters error position for ${JSON.stringify(input)}`,
        );
      }
    }
  }
});

test('Lexer and stripIgnoredCharacters agree with GraphQL.js across the seeded language corpus', () => {
  for (const seed of fixedLanguageSeeds) {
    const { source, syntaxValid } = makeLanguageCase(seed);
    if (!syntaxValid) continue;
    const compatLex = lexAll(shim.Lexer, shim.Source, source);
    const stockLex = lexAll(stock.Lexer, stock.Source, source);
    assert.deepEqual(compatLex.tokens, stockLex.tokens, `Seed ${seed} Lexer tokens`);
    assert.deepEqual(compatLex.chain, stockLex.chain, `Seed ${seed} Lexer chain`);

    const compatCompact = shim.stripIgnoredCharacters(source);
    const stockCompact = stock.stripIgnoredCharacters(source);
    assert.equal(shim.stripIgnoredCharacters(compatCompact), compatCompact, `Seed ${seed} idempotency`);
    if (!source.includes('"""')) {
      assert.equal(compatCompact, stockCompact, `Seed ${seed} stripIgnoredCharacters`);
    } else {
      assert.deepEqual(
        semanticTokens(lexAll(shim.Lexer, shim.Source, compatCompact).tokens),
        semanticTokens(lexAll(stock.Lexer, stock.Source, stockCompact).tokens),
        `Seed ${seed} compacted token equivalence`,
      );
    }
  }
});
