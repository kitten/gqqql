import { parseBounded, parseWithFragmentArguments } from '../internal';
// @ref LLP 0018#parser
import { expect, test, vi } from 'vitest';
import { ParserLimitError } from '..';

const retry = vi.hoisted(() => vi.fn());

vi.mock('../fragment-grammar', async importOriginal => {
  const original = await importOriginal<typeof import('../fragment-grammar')>();
  return {
    ...original,
    fragmentGrammar(options: Parameters<typeof original.fragmentGrammar>[0]) {
      const grammar = original.fragmentGrammar(options);
      return { ...grammar, readDocument() {
        retry();
        return grammar.readDocument();
      } };
    },
  };
});

test('a token-limit failure at a grammar retry point is terminal', () => {
  const query = '{ ...F(n: 1) } fragment F($n: Int) on Query { one }';
  expect(() => parseBounded(query, {
    maxSourceCodeUnits: 100, maxTokens: 3, maxSyntaxNesting: 128,
  }, true)).toThrow(ParserLimitError);
  expect(retry).not.toHaveBeenCalled();
  expect(parseWithFragmentArguments(query).definitions).toHaveLength(2);
  expect(retry).toHaveBeenCalledOnce();
});

test.each([
  ['{ root\r\n  { id } }', 3, 1, 'maxSyntaxNesting', 2, 3],
  ['{ root\r\n  { id } }', 2, 1, 'maxTokens', 2, 3],
  ['query Q($ids: [ID]) { value }', 100, 1, 'maxSyntaxNesting', 1, 15],
  ['{ field(x: [{v: 1}]) }', 100, 3, 'maxSyntaxNesting', 1, 13],
  ['{ root\n  @ {', 100, 1, 'maxSyntaxNesting', 2, 5],
  ['{ root\n  : [', 100, 1, 'maxSyntaxNesting', 2, 5],
  ['{v}\u0000', 3, 1, 'maxTokens', 1, 4],
] as const)('preserves limit precedence and location for %j', (query, maxTokens, maxSyntaxNesting, limit, line, column) => {
  expect(() => parseBounded(query, { maxSourceCodeUnits: 100, maxTokens, maxSyntaxNesting }, false)).toThrow(
    expect.objectContaining({ message: 'GraphQL source exceeds ' + limit + '.', locations: [{ line, column }] }),
  );
});

test('ignores delimiters in literals and comments and excludes EOF from the token budget', () => {
  const query = '{ v(s: "([{}])", x: """{()}""") } # ([';
  expect(parseBounded(query, { maxSourceCodeUnits: 100, maxTokens: 11, maxSyntaxNesting: 2 }, false).definitions).toHaveLength(1);
  expect(parseBounded('{v} #tail', { maxSourceCodeUnits: 100, maxTokens: 3, maxSyntaxNesting: 1 }, false).definitions).toHaveLength(1);
});

test('a nesting limit takes precedence over a fragment-arguments grammar retry', () => {
  retry.mockClear();
  const query = '{ ...F(n: 1) } fragment F($n: Int) on Query { one }';
  expect(() => parseBounded(query, { maxSourceCodeUnits: 100, maxTokens: 64, maxSyntaxNesting: 1 }, true)).toThrow(
    expect.objectContaining({ message: 'GraphQL source exceeds maxSyntaxNesting.', locations: [{ line: 1, column: 7 }] }),
  );
  expect(retry).not.toHaveBeenCalled();
});
