import { literalLocations, parseWithFragmentArguments } from '../internal';
import { EMPTY, Kind, type Field } from '@gqqql/ast';
import { formatError, isSyntaxError } from '@gqqql/errors';
import { expect, it } from 'vitest';
import { parse, parseConstValue, parseSchemaCoordinate, parseType, parseValue } from '../index';

it('keeps names bare, lists present, and node shapes independent of source offsets', () => {
  const document = parse('query Demo($a: [Int!]! = [1]) { alias: field(a: $a) {} none }');
  const operation = document.definitions[0];
  const [field, none] = operation.selectionSet.selections as readonly Field[];
  expect(operation).toMatchObject({ kind: Kind.Operation, name: 'Demo', operation: 'query' });
  expect(operation.directives).toBe(EMPTY);
  expect(field).toEqual({
    kind: Kind.Field,
    name: 'field',
    alias: 'alias',
    arguments: [{ kind: Kind.Argument, name: 'a', value: { kind: Kind.Variable, name: 'a' } }],
    directives: EMPTY,
    selectionSet: { kind: Kind.SelectionSet, selections: EMPTY },
  });
  expect(none.selectionSet).toBeNull();
  expect(none.arguments).toBe(EMPTY);
  expect(document).not.toHaveProperty('loc');
  expect(field).not.toHaveProperty('offset');
});

it('recognizes query, fragment and variable descriptions while rejecting descriptions on shorthand', () => {
  const [query, fragment] = parse('"op" query Example("note" $v: Int) { f } "fragment" fragment F on T {}').definitions;
  expect(query).toMatchObject({ description: { value: 'op' }, variables: [{ description: { value: 'note' } }] });
  expect(fragment).toMatchObject({ description: { value: 'fragment' }, typeCondition: 'T' });
  expect(() => parse('"description" { f }')).toThrow();
});

it('reads aliased fields with arguments, directives and a nested selection before a spread', () => {
  const { selectionSet } = parse('{ a:f(x:1)@d(y:true)@e{ child } ...F bare }').definitions[0];
  expect(selectionSet.selections).toMatchObject([
    {
      kind: Kind.Field,
      name: 'f',
      alias: 'a',
      arguments: [{ name: 'x', value: { kind: Kind.Int, value: '1' } }],
      directives: [{ name: 'd', arguments: [{ name: 'y' }] }, { name: 'e', arguments: [] }],
      selectionSet: { selections: [{ name: 'child' }] },
    },
    { kind: Kind.FragmentSpread, name: 'F' },
    { kind: Kind.Field, name: 'bare', alias: null, arguments: [], directives: [], selectionSet: null },
  ]);
});

it('recognizes fragment keywords only at full name boundaries', () => {
  const { selectionSet } = parse('{ ...on2 ...on_Type ... on T { value } }').definitions[0];
  expect(selectionSet.selections).toMatchObject([
    { kind: Kind.FragmentSpread, name: 'on2' },
    { kind: Kind.FragmentSpread, name: 'on_Type' },
    { kind: Kind.InlineFragment, typeCondition: 'T' },
  ]);
  expect(() => parse('fragment2 F on T {}')).toThrow(expect.objectContaining({ offset: 0 }));
  expect(() => parse('fragment F on_Type T {}')).toThrow(expect.objectContaining({ offset: 11 }));
});

it('keeps the RFC fragment argument grammar opt-in for each parse', () => {
  const source = 'query Q($v: Int) { ...F(a: $v) } fragment F($a: Int = 0) on T { f(a: $a) }';
  expect(() => parse(source)).toThrow();
  const [query, fragment] = parseWithFragmentArguments(source).definitions;
  expect(query.selectionSet.selections[0]).toMatchObject({
    kind: Kind.FragmentSpread,
    arguments: [{ name: 'a', value: { kind: Kind.Variable, name: 'v' } }],
  });
  expect(fragment.variables[0]).toMatchObject({ name: 'a', defaultValue: { kind: Kind.Int, value: '0' } });
  expect(() => parse(source)).toThrow();
});

it('locates repeated literals by identity and UTF-16 column in any lookup order', () => {
  const source = '{\r\na(x:"😀",y:1)\rb(x:2)\nc(x:3) }';
  const document = parse(source);
  const [a, b, c] = document.definitions[0].selectionSet.selections as readonly Field[];
  const locate = literalLocations(source, document);
  expect(locate(parseValue('1'))).toBeUndefined();
  expect(locate(b.arguments[0].value)).toEqual({ line: 3, column: 5 });
  expect(locate(a.arguments[1].value)).toEqual({ line: 2, column: 12 });
  expect(locate(c.arguments[0].value)).toEqual({ line: 4, column: 5 });
  expect(locate(a.arguments[0].value)).toEqual({ line: 2, column: 5 });
  expect(locate(b.arguments[0].value)).toEqual({ line: 3, column: 5 });
  expect(literalLocations(source.replace('x:2', 'x:9'), document)(b.arguments[0].value)).toBeUndefined();

  const single = '{ f(a:"😀", b:2) }';
  const flat = parse(single);
  const [field] = flat.definitions[0].selectionSet.selections as readonly Field[];
  const onLine = literalLocations(single, flat);
  expect(onLine(field.arguments[1].value)).toEqual({ line: 1, column: 15 });
  expect(onLine(field.arguments[0].value)).toEqual({ line: 1, column: 7 });
  expect(onLine(field.arguments[1].value)).toEqual({ line: 1, column: 15 });
});

it('replays literal locations with fragment arguments enabled', () => {
  const source = 'query Q { ...F(a: 7) }\nfragment F($a: Int = 0) on T { f }';
  const document = parseWithFragmentArguments(source);
  const [query, fragment] = document.definitions;
  const spread = query.selectionSet.selections[0];
  if (spread.kind !== Kind.FragmentSpread) throw new Error('Expected a fragment spread.');
  const locate = literalLocations(source, document, true);
  expect(locate(fragment.variables[0].defaultValue!)).toEqual({ line: 2, column: 22 });
  expect(locate(spread.arguments[0].value)).toEqual({ line: 1, column: 19 });
});

it('reads constants and nested type references without coercion or float rounding', () => {
  expect(parseType('[[Foo!]!]!')).toEqual({
    kind: Kind.NonNullType,
    type: { kind: Kind.ListType, type: {
      kind: Kind.NonNullType,
      type: { kind: Kind.ListType, type: {
        kind: Kind.NonNullType,
        type: { kind: Kind.NamedType, name: 'Foo' },
      } },
    } },
  });
  expect(parseValue('1e400')).toEqual({ kind: Kind.Float, value: '1e400' });
  expect(parseConstValue('{ flags: [true, null, VALUE] }')).toEqual({
    kind: Kind.Object,
    fields: [{ kind: Kind.ObjectField, name: 'flags', value: { kind: Kind.List, items: [
      { kind: Kind.Boolean, value: true }, { kind: Kind.Null }, { kind: Kind.Enum, value: 'VALUE' },
    ] } }],
  });
  expect(() => parseConstValue('{ flags: [$v] }')).toThrow();
  expect(() => parse('query Q($x: Int @test(arg: $x)) {}')).toThrow();
  expect(() => parseType('[[X]]!!')).toThrow();
});

it.each(['01', '-01', '1e+', '.5', '1.e1', '2.3.4', '0x10', '1_000', '+1'])(
  'rejects the malformed numeric literal %s',
  source => expect(() => parseValue(source)).toThrow(),
);

it('handles ignored tokens, zero-length selections and explicit lexical boundaries', () => {
  expect(parse('\ufeff, #\u0000😀\r\n { first, # comment\r second ,}')).toEqual(parse('{ first second }'));
  expect(parse('{}').definitions[0].selectionSet.selections).toBe(EMPTY);
  for (const source of ['', '# just a comment', '{ 3f }', '{ f() }', 'fragment on on T {}', '{. . .F}']) {
    expect(() => parse(source)).toThrow();
  }
});

it('keeps the next token and EOF after scanning names and comments', () => {
  expect(parse('{ _aZ09#\u0000😀\rnext }#\u0000 at EOF')).toEqual(parse('{ _aZ09 next }'));
  expect(parseValue('_aZ09')).toEqual({ kind: Kind.Enum, value: '_aZ09' });
  expect(parseSchemaCoordinate('Query._aZ09')).toMatchObject({ member: '_aZ09' });
  expect(() => parse('{ 9field }')).toThrow(expect.objectContaining({ offset: 2 }));
  expect(() => parse('{ field # at EOF')).toThrow(expect.objectContaining({ offset: 16 }));
  expect(() => parse('# 😀\ud800\n{}')).toThrow(expect.objectContaining({ offset: 4 }));
});

it('decodes raw, variable-width and surrogate-pair Unicode into the same value', () => {
  const expected = { kind: Kind.String, value: '🚀', block: false };
  expect(parseValue('"🚀"')).toEqual(expected);
  expect(parseValue('"\\u{1f680}"')).toEqual(expected);
  expect(parseValue('"\\ud83d\\ude80"')).toEqual(expected);
  for (const source of ['"\\ud83d"', '"\\ude80"', '"\\ud83d\\u0000"', '"\\u{d800}"', '"\\u{110000}"', '"\\v"']) {
    expect(() => parseValue(source)).toThrow();
  }
  expect(() => parse('# \ud800\n{ ok }')).toThrow();
});

it('preserves braced escape boundaries and error offsets', () => {
  const zeros = '0'.repeat(300);
  const overflow = 'F'.repeat(300);
  expect(parseValue('"\\u{' + zeros + '10FFFF}x"')).toMatchObject({ value: '\u{10FFFF}x' });
  for (const [escape, expected] of [
    ['}', 'a braced Unicode escape'],
    [overflow + 'x}', 'a braced Unicode escape'],
    [overflow + '}', 'a Unicode scalar value'],
  ]) {
    expect(() => parseValue('"😀\\u{' + escape + '"')).toThrow(expect.objectContaining({
      offset: 3,
      message: 'Expected ' + expected + '.',
    }));
  }
});

it('normalizes block strings through the Spec §2.10.4 algorithm', () => {
  const node = parseValue('"""\r\n\tfirst\r\n\t\tsecond\r\t\\"""\r\n\t"""');
  expect(node).toEqual({ kind: Kind.String, value: 'first\n\tsecond\n"""', block: true });
  expect(parseValue('"""first\n  second\n"""')).toMatchObject({ value: 'first\nsecond' });
  expect(parseValue('"""\t \n"""')).toMatchObject({ value: '' });
  expect(parseValue('"\u0000"')).toMatchObject({ value: '\u0000' });
});

it('preserves the contents of nonblank single-line block strings', () => {
  expect(parseValue('""" \t """')).toMatchObject({ value: '' });
  expect(parseValue('""" \tword  """')).toMatchObject({ value: ' \tword  ' });
  expect(parseValue('"""\u2028"""')).toMatchObject({ value: '\u2028' });
});

it('distinguishes adjacent escaped and closing block-string delimiters', () => {
  const unterminated = String.raw`"""a\"""\"""`;
  expect(parseValue(unterminated + '""" # trailing comment')).toEqual({
    kind: Kind.String,
    value: 'a""""""',
    block: true,
  });
  expect(() => parseValue(unterminated)).toThrow(expect.objectContaining({ offset: unterminated.length }));
});

it('formats syntax positions lazily with CRLF, CR, LF and supplementary characters', () => {
  const source = '# comment\r\n{\rfirst\nsecond(arg: "😀") ? }';
  try {
    parse(source);
    throw new Error('Expected a syntax error.');
  } catch (error) {
    expect(isSyntaxError(error)).toBe(true);
    if (!isSyntaxError(error)) throw error;
    expect(error.offset).toBe(source.indexOf('?'));
    expect(error).not.toHaveProperty('locations');
    expect(formatError(error).locations).toEqual([{ line: 4, column: 18 }]);
  }
  expect(parse('{ afterError }').definitions).toHaveLength(1);
});

it.each([' Query', 'Query.field ', 'Query.#x\nfield', 'Query .field', 'Query.field(x : )', '@test,'])(
  'does not skip ignored tokens in coordinate %j',
  source => expect(() => parseSchemaCoordinate(source)).toThrow(),
);


it('proposal grammar mode is reset after both successful and failed retries', () => {
  const source = '{ ...F(n: 1) } fragment F($n: Int) on Query { one }';
  expect(parseWithFragmentArguments(source).definitions).toHaveLength(2);
  expect(() => parse(source)).toThrow();
  expect(() => parseWithFragmentArguments('{ ...F(n: ) }')).toThrow();
  expect(() => parse(source)).toThrow();
});
