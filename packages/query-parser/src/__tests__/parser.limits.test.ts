// @ref LLP 0018#parser
import { requiresFragmentArguments, requiresIncrementalDelivery } from '@gqqql/ast';
import { ParsedRoot } from '@gqqql/ast/internal';
import { expect, test } from 'vitest';
import { parseBounded, parseCounted, parseWithFragmentArguments, parserAdmissionBounds } from '../internal';
import { parse, parseConstValue, parseType, parseValue, ParserLimitError } from '..';

test('a token-limit failure at a spread argument list is terminal', () => {
  const query = '{ ...F(n: 1) } fragment F($n: Int) on Query { one }';
  expect(() => parseBounded(query, {
    maxSourceCodeUnits: 100, maxTokens: 3, maxSyntaxNesting: 128,
  }, true)).toThrow(expect.objectContaining({ limit: 'maxTokens', offset: query.indexOf('(') }));
  expect(parseWithFragmentArguments(query).definitions).toHaveLength(2);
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

test('a nesting limit applies at the spread argument opener', () => {
  const query = '{ ...F(n: 1) } fragment F($n: Int) on Query { one }';
  expect(() => parseBounded(query, { maxSourceCodeUnits: 100, maxTokens: 64, maxSyntaxNesting: 1 }, true)).toThrow(
    expect.objectContaining({ message: 'GraphQL source exceeds maxSyntaxNesting.', locations: [{ line: 1, column: 7 }] }),
  );
});


test.each([
  { maxSourceCodeUnits: 200, maxTokens: 8, maxSyntaxNesting: 128 },
  { maxSourceCodeUnits: 200, maxTokens: 100, maxSyntaxNesting: 2 },
])('proposal parses retain parser ceilings and reset their mode', limits => {
  const source = '{ ...F(n: 1) } fragment F($n: [[Int]]) on Query { one }';
  expect(() => parseBounded(source, limits, true, true)).toThrow(ParserLimitError);
  expect(parseWithFragmentArguments(source).definitions).toHaveLength(2);
  expect(() => parseBounded(source, { maxSourceCodeUnits: 200, maxTokens: 100, maxSyntaxNesting: 128 }, false)).toThrow();
});

test.each([
  ['{ one(n: 1) }', false],
  ['query Q($n: Int) { ...F } fragment F on Query { one(n: $n) }', false],
  ['{ one } fragment F($n: Int) on Query { one }', true],
  ['{ parent { ... on Query { ...F(n: 1) } } }', true],
] as const)('tracks the syntax actually used by %s', (source, required) => {
  const limits = { maxSourceCodeUnits: 100, maxTokens: 100, maxSyntaxNesting: 128 };
  const bounded = parseBounded(source, limits, true, true);
  expect(Object.hasOwn(bounded, parserAdmissionBounds)).toBe(!required);
  const document = parseWithFragmentArguments(source);
  for (const root of [bounded, document, parseCounted(source, true, 100).document]) {
    expect(ParsedRoot.fragmentArguments(root)).toBe(required);
    expect(requiresFragmentArguments(root)).toBe(required);
  }
  const ordinary = parse('{ one }');
  expect(ParsedRoot.fragmentArguments(ordinary)).toBe(false);
  expect(ParsedRoot.fragmentArguments(parseBounded('{ one }', limits, false, true))).toBe(false);
  expect(ParsedRoot.fragmentArguments({ ...ordinary })).toBeUndefined();
  expect(Reflect.ownKeys(document)).toEqual(['kind', 'definitions']);
  expect(requiresFragmentArguments({ ...ordinary, definitions: document.definitions })).toBe(required);
  expect(requiresFragmentArguments({ ...document, definitions: ordinary.definitions })).toBe(false);
});

test('counts comments and tokens once through a late proposal argument', () => {
  const source = '{ one # comment\n ...F(n: 1) }';
  expect(parseCounted(source, true, 10, 1).tokenCount).toBe(10);
  expect(() => parseCounted(source, true, 9, 1)).toThrow(expect.objectContaining({ limit: 'maxTokens' }));
  expect(() => parseCounted(source, true, 10, 0)).toThrow(expect.objectContaining({ limit: 'maxComments' }));
});

test('checks delivery independently of grammar facts across fragments and nested fields', () => {
  const document = parseWithFragmentArguments('{ ...F(n: 2) } fragment F($n: Int) on Query { a { b @stream } }');
  expect(requiresFragmentArguments(document)).toBe(true);
  expect(requiresIncrementalDelivery(document)).toBe(true);
  expect(requiresIncrementalDelivery(parse('{ ... on Query @defer { x } }'))).toBe(true);
  expect(requiresIncrementalDelivery(parse('{ a { b } }'))).toBe(false);
});

test.each([10_000, Infinity, NaN])('bounds recursive descent even with maxSyntaxNesting %s', maxSyntaxNesting => {
  const limits = { maxSourceCodeUnits: Infinity, maxTokens: Infinity, maxSyntaxNesting };
  for (const [open, prefix, close] of [
    ['{ f ', '', '}'], ['{ ... ', '', '}'], ['[', '{ f(x: ', ']'], ['{ x: ', '{ f(x: ', '}'],
  ]) {
    const depth = prefix ? 254 : 256;
    const boundary = prefix + open.repeat(depth);
    const tail = (prefix ? '0' : open === '{ ... ' ? 'F' : '') + close.repeat(depth) + (prefix ? ') }' : '');
    for (const proposal of [false, true]) {
      expect(parseBounded(boundary + tail, limits, proposal).definitions).toHaveLength(1);
      expect(() => parseBounded(boundary + open.repeat(8192) + tail, limits, proposal))
        .toThrow(expect.objectContaining({ limit: 'maxSyntaxNesting', offset: boundary.length }));
      expect(parseBounded('{ ok }', limits, proposal).definitions).toHaveLength(1);
    }
  }
});

test('guards standalone and counted recursion independently of request limits', () => {
  const source = '{ f '.repeat(8192) + '}'.repeat(8192);
  for (const read of [parse, parseWithFragmentArguments, (text: string) => parseCounted(text, false, Infinity)]) {
    expect(() => read(source)).toThrow(expect.objectContaining({ limit: 'maxSyntaxNesting', offset: 256 * 4 }));
    expect(() => read('{ f '.repeat(256) + '}'.repeat(256))).not.toThrow();
  }
  for (const read of [parseValue, parseConstValue, parseType]) {
    expect(() => read('['.repeat(8192) + 'Int' + ']'.repeat(8192)))
      .toThrow(expect.objectContaining({ limit: 'maxSyntaxNesting', offset: 256 }));
  }
  expect(parse('{' + 'f '.repeat(8192) + '}').definitions).toHaveLength(1);
});
