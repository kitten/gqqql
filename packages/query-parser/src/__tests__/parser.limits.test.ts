import { parseBounded, parseWithFragmentArguments, parserAdmissionBounds } from '../internal';
// @ref LLP 0018#parser
import { expect, test, vi } from 'vitest';
import { ParserLimitError } from '..';

const starts = vi.hoisted(() => vi.fn());

vi.mock('../lexer', async importOriginal => {
  const lexer = await importOriginal<typeof import('../lexer')>();
  return { ...lexer, start(...args: Parameters<typeof lexer.start>) {
    starts();
    return lexer.start(...args);
  } };
});

test('a token-limit failure at a grammar retry point is terminal', () => {
  const query = '{ ...F(n: 1) } fragment F($n: Int) on Query { one }';
  expect(() => parseBounded(query, {
    maxSourceCodeUnits: 100, maxTokens: 3, maxSyntaxNesting: 128,
  }, true)).toThrow(ParserLimitError);
  expect(starts).toHaveBeenCalledTimes(1);
  expect(parseWithFragmentArguments(query).definitions).toHaveLength(2);
  expect(starts).toHaveBeenCalledTimes(3);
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

test('retains the UTF-16 offset and computes the native scalar column on demand', () => {
  const source = '{ f(x:"😀") }';
  try {
    parseBounded(source, { maxSourceCodeUnits: 100, maxTokens: 7, maxSyntaxNesting: 2 }, false);
    throw new Error('Expected a token limit error.');
  } catch (error) {
    if (!(error instanceof ParserLimitError)) throw error;
    expect(error.limit).toBe('maxTokens');
    expect(error.offset).toBe(source.indexOf('}'));
    expect(error.locations).toEqual([{ line: 1, column: 12 }]);
    expect(error.locations).toBe(error.locations);
  }
});

test('ignores delimiters in literals and comments and excludes EOF from the token budget', () => {
  const query = '{ v(s: "([{}])", x: """{()}""") } # ([';
  expect(parseBounded(query, { maxSourceCodeUnits: 100, maxTokens: 11, maxSyntaxNesting: 2 }, false).definitions).toHaveLength(1);
  expect(parseBounded('{v} #tail', { maxSourceCodeUnits: 100, maxTokens: 3, maxSyntaxNesting: 1 }, false).definitions).toHaveLength(1);
});

test('a nesting limit takes precedence over a fragment-arguments grammar retry', () => {
  starts.mockClear();
  const query = '{ ...F(n: 1) } fragment F($n: Int) on Query { one }';
  expect(() => parseBounded(query, { maxSourceCodeUnits: 100, maxTokens: 64, maxSyntaxNesting: 1 }, true)).toThrow(
    expect.objectContaining({ message: 'GraphQL source exceeds maxSyntaxNesting.', locations: [{ line: 1, column: 7 }] }),
  );
  expect(starts).toHaveBeenCalledTimes(1);
});


test.each([
  { maxSourceCodeUnits: 200, maxTokens: 8, maxSyntaxNesting: 128 },
  { maxSourceCodeUnits: 200, maxTokens: 100, maxSyntaxNesting: 2 },
])('proposal retries retain parser ceilings and reset their mode', limits => {
  starts.mockClear();
  const source = '{ ...F(n: 1) } fragment F($n: [[Int]]) on Query { one }';
  expect(() => parseBounded(source, limits, true, true)).toThrow(ParserLimitError);
  expect(starts).toHaveBeenCalledTimes(2);
  expect(parseWithFragmentArguments(source).definitions).toHaveLength(2);
  expect(() => parseBounded(source, { maxSourceCodeUnits: 200, maxTokens: 100, maxSyntaxNesting: 128 }, false)).toThrow();
});

test('proposal retry documents carry no standard grammar admission proof', () => {
  const source = '{ ...F(n: 1) } fragment F($n: Int) on Query { one }';
  const document = parseBounded(source, { maxSourceCodeUnits: 100, maxTokens: 100, maxSyntaxNesting: 128 }, true, true);
  expect(Object.hasOwn(document, parserAdmissionBounds)).toBe(false);
});
