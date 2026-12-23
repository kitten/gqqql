// @ref LLP 0018#parser
import { Kind, type SelectionSet } from '@gqqql/ast';
import { requiresFragmentArguments, requiresIncrementalDelivery } from '@gqqql/ast/internal';
import { observeDocument, ParsedRoot } from '@gqqql/ast/internal';
import { expect, test } from 'vitest';
import {
  parseBounded,
  parseCounted,
  parseWithFragmentArguments,
  parserAdmissionBounds,
} from '../internal';
import {
  parse,
  parseConstValue,
  parseSchemaCoordinate,
  parseType,
  parseValue,
  ParserLimitError,
  type ParserLimits,
} from '..';

test('a token-limit failure at a spread argument list is terminal', () => {
  const query = '{ ...F(n: 1) } fragment F($n: Int) on Query { one }';
  expect(() =>
    parseBounded(
      query,
      {
        maxSourceCodeUnits: 100,
        maxTokens: 3,
        maxSyntaxNesting: 128,
      },
      true,
    ),
  ).toThrow(expect.objectContaining({ limit: 'maxTokens', offset: query.indexOf('(') }));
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
] as const)(
  'preserves limit precedence and location for %j',
  (query, maxTokens, maxSyntaxNesting, limit, line, column) => {
    expect(() =>
      parseBounded(query, { maxSourceCodeUnits: 100, maxTokens, maxSyntaxNesting }, false),
    ).toThrow(
      expect.objectContaining({
        message: 'GraphQL source exceeds ' + limit + '.',
        locations: [{ line, column }],
      }),
    );
  },
);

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
  expect(
    parseBounded(query, { maxSourceCodeUnits: 100, maxTokens: 11, maxSyntaxNesting: 2 }, false)
      .definitions,
  ).toHaveLength(1);
  expect(
    parseBounded('{v} #tail', { maxSourceCodeUnits: 100, maxTokens: 3, maxSyntaxNesting: 1 }, false)
      .definitions,
  ).toHaveLength(1);
});

test('a nesting limit applies at the spread argument opener', () => {
  const query = '{ ...F(n: 1) } fragment F($n: Int) on Query { one }';
  expect(() =>
    parseBounded(query, { maxSourceCodeUnits: 100, maxTokens: 64, maxSyntaxNesting: 1 }, true),
  ).toThrow(
    expect.objectContaining({
      message: 'GraphQL source exceeds maxSyntaxNesting.',
      locations: [{ line: 1, column: 7 }],
    }),
  );
});

test.each([
  { maxSourceCodeUnits: 200, maxTokens: 8, maxSyntaxNesting: 128 },
  { maxSourceCodeUnits: 200, maxTokens: 100, maxSyntaxNesting: 2 },
])('proposal parses retain parser ceilings and reset their mode', limits => {
  const source = '{ ...F(n: 1) } fragment F($n: [[Int]]) on Query { one }';
  expect(() => parseBounded(source, limits, true, true)).toThrow(ParserLimitError);
  expect(parseWithFragmentArguments(source).definitions).toHaveLength(2);
  expect(() =>
    parseBounded(source, { maxSourceCodeUnits: 200, maxTokens: 100, maxSyntaxNesting: 128 }, false),
  ).toThrow();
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
  expect(requiresFragmentArguments({ ...ordinary, definitions: document.definitions })).toBe(
    required,
  );
  expect(requiresFragmentArguments({ ...document, definitions: ordinary.definitions })).toBe(false);
});

test.each([
  ['{ ...F @defer } fragment F on Query { one }', true],
  ['{ one @skip(if: false) @stream(if: false) }', true],
  ['query Q @stream { one }', false],
  ['{ stream: defer }', false],
] as const)('records selection directives on the exact parsed root for %s', (source, expected) => {
  const limits = { maxSourceCodeUnits: 100, maxTokens: 100, maxSyntaxNesting: 128 };
  for (const root of [
    parse(source),
    parseBounded(source, limits, false, true),
    parseCounted(source, true, 100).document,
  ]) {
    expect(ParsedRoot.incrementalDelivery(root)).toBe(expected);
    expect(ParsedRoot.incrementalDelivery({ ...root })).toBeUndefined();
    expect(requiresIncrementalDelivery({ ...root })).toBe(expected);
  }
  expect(() => parse('{ one @stream(')).toThrow();
  expect(requiresIncrementalDelivery(parse('{ one }'))).toBe(false);
});

test('only standalone parsers mark repeat executions, with either grammar', () => {
  const source = '{ one }';
  const limits = { maxSourceCodeUnits: 100, maxTokens: 100, maxSyntaxNesting: 128 };
  for (const doc of [
    parse(source),
    parseWithFragmentArguments(source),
    parseCounted(source, true, 100).document,
  ]) {
    expect(observeDocument(doc)).toBe(false);
    expect(observeDocument(doc)).toBe(true);
    expect(observeDocument({ ...doc })).toBeUndefined();
  }
  for (const enabled of [true, false]) {
    expect(observeDocument(parseBounded(source, limits, enabled))).toBeUndefined();
  }
});

test('counts comments and tokens once through a late proposal argument', () => {
  const source = '{ one # comment\n ...F(n: 1) }';
  expect(parseCounted(source, true, 10, 1).tokenCount).toBe(10);
  expect(() => parseCounted(source, true, 9, 1)).toThrow(
    expect.objectContaining({ limit: 'maxTokens' }),
  );
  expect(() => parseCounted(source, true, 10, 0)).toThrow(
    expect.objectContaining({ limit: 'maxComments' }),
  );
});

test('checks delivery independently of grammar facts across fragments and nested fields', () => {
  const document = parseWithFragmentArguments(
    '{ ...F(n: 2) } fragment F($n: Int) on Query { a { b @stream } }',
  );
  expect(requiresFragmentArguments(document)).toBe(true);
  expect(requiresIncrementalDelivery(document)).toBe(true);
  expect(requiresIncrementalDelivery(parse('{ ... on Query @defer { x } }'))).toBe(true);
  expect(requiresIncrementalDelivery(parse('{ a { b } }'))).toBe(false);
});

test.each([10_000, Infinity, NaN])(
  'bounds recursive descent even with maxSyntaxNesting %s',
  maxSyntaxNesting => {
    const limits = { maxSourceCodeUnits: Infinity, maxTokens: Infinity, maxSyntaxNesting };
    for (const [open, prefix, close] of [
      ['{ f ', '', '}'],
      ['{ ... ', '', '}'],
      ['[', '{ f(x: ', ']'],
      ['{ x: ', '{ f(x: ', '}'],
    ]) {
      const depth = prefix ? 254 : 256;
      const boundary = prefix + open.repeat(depth);
      const tail =
        (prefix ? '0' : open === '{ ... ' ? 'F' : '') + close.repeat(depth) + (prefix ? ') }' : '');
      for (const proposal of [false, true]) {
        expect(parseBounded(boundary + tail, limits, proposal).definitions).toHaveLength(1);
        expect(() => parseBounded(boundary + open.repeat(8192) + tail, limits, proposal)).toThrow(
          expect.objectContaining({ limit: 'maxSyntaxNesting', offset: boundary.length }),
        );
        expect(parseBounded('{ ok }', limits, proposal).definitions).toHaveLength(1);
      }
    }
  },
);

test('guards standalone and counted recursion independently of request limits', () => {
  const source = '{ f '.repeat(8192) + '}'.repeat(8192);
  for (const read of [
    parse,
    parseWithFragmentArguments,
    (text: string) => parseCounted(text, false, Infinity),
  ]) {
    expect(() => read(source)).toThrow(
      expect.objectContaining({ limit: 'maxSyntaxNesting', offset: 256 * 4 }),
    );
    expect(() => read('{ f '.repeat(256) + '}'.repeat(256))).not.toThrow();
  }
  for (const read of [parseValue, parseConstValue, parseType]) {
    expect(() => read('['.repeat(8192) + 'Int' + ']'.repeat(8192))).toThrow(
      expect.objectContaining({ limit: 'maxSyntaxNesting', offset: 256 }),
    );
  }
  expect(parse('{' + 'f '.repeat(8192) + '}').definitions).toHaveLength(1);
});

const nameLimits = {
  maxSourceCodeUnits: Infinity,
  maxTokens: Infinity,
  maxNameCodeUnits: 8,
  maxSyntaxNesting: Infinity,
};

test.each([
  ['alias', (name: string) => `{ ${name}: v }`],
  ['field', (name: string) => `{ a: ${name} }`],
  ['argument', (name: string) => `{ v(${name}: 1) }`],
  ['object field', (name: string) => `{ v(a: { ${name}: 1 }) }`],
  ['enum value', (name: string) => `{ v(a: [${name}]) }`],
  ['variable definition', (name: string) => `query ($${name}: Int) { v }`],
  ['variable reference', (name: string) => `{ v(a: $${name}) }`],
  ['named type', (name: string) => `query ($a: [${name}!]) { v }`],
  ['directive', (name: string) => `{ v @${name} }`],
  ['directive argument', (name: string) => `{ v @d(${name}: 1) }`],
  ['operation name', (name: string) => `query ${name} { v }`],
  ['definition keyword', (name: string) => `${name} { v }`],
  ['fragment name', (name: string) => `fragment ${name} on Query { v }`],
  ['fragment type condition', (name: string) => `fragment F on ${name} { v }`],
  ['fragment spread', (name: string) => `{ ...${name} }`],
  ['inline type condition', (name: string) => `{ ... on ${name} { v } }`],
] as const)('bounds a name used as %s', (_site, write) => {
  const at = 'n'.repeat(nameLimits.maxNameCodeUnits);
  const above = write(at + '_');
  if (_site !== 'definition keyword')
    expect(parseBounded(write(at), nameLimits, false).definitions).toHaveLength(1);
  expect(() => parseBounded(above, nameLimits, false)).toThrow(
    expect.objectContaining({
      message: 'GraphQL source exceeds maxNameCodeUnits.',
      locations: [{ line: 1, column: above.indexOf(at) + 1 }],
      extensions: { code: 'OPERATION_LIMIT_EXCEEDED' },
    }),
  );
  expect(() => parseBounded(above, nameLimits, false)).toThrow(ParserLimitError);
  expect(() =>
    parseBounded(above, { ...nameLimits, maxNameCodeUnits: Infinity }, false),
  ).not.toThrow(ParserLimitError);
});

test.each([
  [2, 'maxTokens'],
  [3, 'maxNameCodeUnits'],
] as const)('charges a name as a token before measuring it with %i tokens', (maxTokens, limit) => {
  expect(() =>
    parseBounded('{ a\n  toolong b }', { ...nameLimits, maxTokens, maxNameCodeUnits: 6 }, false),
  ).toThrow(
    expect.objectContaining({
      message: 'GraphQL source exceeds ' + limit + '.',
      locations: [{ line: 2, column: 3 }],
    }),
  );
});

test.each([
  ['fragment', '# 🚀\r\n  fragment F on T { v }', 8, 2, 3],
  ['on', '{ ... on T { v } }', 6, 1, 7],
] as const)(
  'checks %s before advancing past the keyword',
  (keyword, source, offset, line, column) => {
    for (const fragments of [false, true]) {
      const limits = { ...nameLimits, maxNameCodeUnits: keyword.length - 1 };
      expect(() => parseBounded(source, limits, fragments)).toThrow(
        expect.objectContaining({
          limit: 'maxNameCodeUnits',
          offset,
          locations: [{ line, column }],
        }),
      );
      expect(
        parseBounded(source, { ...limits, maxNameCodeUnits: keyword.length }, fragments)
          .definitions,
      ).toHaveLength(1);
    }
  },
);

test('checks names before and after a spread argument list', () => {
  const tail = ' fragment F($n: Int) on Query { one }';
  expect(() => parseBounded('{ toolonger ...F(n: 1) }' + tail, nameLimits, true)).toThrow(
    expect.objectContaining({
      message: 'GraphQL source exceeds maxNameCodeUnits.',
      locations: [{ line: 1, column: 3 }],
    }),
  );
  expect(() => parseBounded('{ ...F(n: 1) toolonger }' + tail, nameLimits, true)).toThrow(
    expect.objectContaining({
      message: 'GraphQL source exceeds maxNameCodeUnits.',
      locations: [{ line: 1, column: 14 }],
    }),
  );
});

test('a bounded parse leaves standalone entry points without a name ceiling', () => {
  const name = 'n'.repeat(100_000);
  expect(() => parseBounded(`{ ${name} }`, nameLimits, false)).toThrow(ParserLimitError);
  const limits: ParserLimits = { maxSourceCodeUnits: Infinity, maxTokens: 3, maxSyntaxNesting: 1 };
  expect(parseBounded(`{ ${name} }`, limits, false).definitions).toHaveLength(1);
  expect(parseCounted(`{ ${name} }`, false, 3).tokenCount).toBe(3);
  expect(parse(`{ ${name}: ${name} }`).definitions).toHaveLength(1);
  expect(parseWithFragmentArguments(`{ ...${name}(${name}: 1) }`).definitions).toHaveLength(1);
  expect(parseSchemaCoordinate(`${name}.${name}(${name}:)`)).toMatchObject({
    type: name,
    member: name,
    argument: name,
  });
});

test('scans deferred siblings and deep imported selections independently of parser facts', () => {
  const document = parseWithFragmentArguments('{ a { ...F(n: 1) @other @defer } b { c } }');
  const operation = document.definitions[0];
  let selectionSet: SelectionSet = operation.selectionSet;
  for (let i = 0; i < 20_000; i++) {
    selectionSet = {
      kind: Kind.SelectionSet,
      selections: [
        { kind: Kind.Field, name: 'a', alias: null, arguments: [], directives: [], selectionSet },
      ],
    };
  }
  const imported = { ...document, definitions: [{ ...operation, selectionSet }] };
  expect(requiresFragmentArguments(imported)).toBe(true);
  expect(requiresIncrementalDelivery(imported)).toBe(true);
});
