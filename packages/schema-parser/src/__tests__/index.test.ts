import { expect, test, vi } from 'vitest';
import { Kind } from '@gqqql/ast';
import { parseConstValue, parseSchema, parseSchemaExtension } from '../index';

test('Spec §3 definitions retain descriptions, directives and member order', () => {
  const { kind, definitions } = parseSchema(`
    "roots" schema { query: Query mutation: Mutation }
    scalar Date @specifiedBy(url: "example")
    type Query implements & Node & Named @tag {
      "lookup" find("filter" where: [Filter!]! = [{ status: READY }] @tag): Date @tag
    }
    interface Node implements Named { name: String }
    union Search = | Query | Mutation
    enum State { "available" READY @tag }
    input Filter { status: State = null }
    directive @tag(reason: String) @meta repeatable on | FIELD_DEFINITION | DIRECTIVE_DEFINITION
  `);
  expect(kind).toBe(Kind.SchemaDocument);
  expect(definitions).toMatchObject([
    {
      kind: Kind.Schema,
      description: { value: 'roots' },
      operations: [
        { operation: 'query', type: 'Query' },
        { operation: 'mutation', type: 'Mutation' },
      ],
    },
    {
      kind: Kind.ScalarType,
      name: 'Date',
      directives: [
        {
          name: 'specifiedBy',
          arguments: [{ name: 'url', value: { kind: Kind.String, value: 'example' } }],
        },
      ],
    },
    {
      kind: Kind.ObjectType,
      interfaces: ['Node', 'Named'],
      fields: [
        {
          name: 'find',
          description: { value: 'lookup' },
          arguments: [
            {
              name: 'where',
              description: { value: 'filter' },
              type: {
                kind: Kind.NonNullType,
                type: {
                  kind: Kind.ListType,
                  type: {
                    kind: Kind.NonNullType,
                    type: { kind: Kind.NamedType, name: 'Filter' },
                  },
                },
              },
              defaultValue: {
                kind: Kind.List,
                items: [
                  {
                    kind: Kind.Object,
                    fields: [{ name: 'status', value: { kind: Kind.Enum, value: 'READY' } }],
                  },
                ],
              },
              directives: [{ name: 'tag' }],
            },
          ],
          directives: [{ name: 'tag' }],
        },
      ],
    },
    { kind: Kind.InterfaceType, interfaces: ['Named'] },
    { kind: Kind.UnionType, members: ['Query', 'Mutation'] },
    { kind: Kind.EnumType, values: [{ name: 'READY', description: { value: 'available' } }] },
    { kind: Kind.InputObjectType, fields: [{ name: 'status', defaultValue: { kind: Kind.Null } }] },
    {
      kind: Kind.DirectiveDefinition,
      repeatable: true,
      directives: [{ name: 'meta' }],
      locations: ['FIELD_DEFINITION', 'DIRECTIVE_DEFINITION'],
    },
  ]);
});

test('Spec §3.1 extension documents accept definitions and every extension kind', () => {
  const { definitions } = parseSchemaExtension(`
    extend schema @tag
    extend schema { subscription: Events }
    extend scalar Date @tag
    type Query
    extend type Query implements Named
    extend interface Named { name: String }
    extend union Search = Query
    extend enum State { READY }
    extend input Filter { status: State }
    extend directive @tag @meta
  `);
  expect(definitions.map(node => node.extension)).toEqual([
    true,
    true,
    true,
    false,
    true,
    true,
    true,
    true,
    true,
    true,
  ]);
  expect(definitions.at(-1)).toMatchObject({
    kind: Kind.DirectiveDefinition,
    arguments: [],
    repeatable: false,
    locations: [],
    directives: [{ name: 'meta' }],
  });
});

test.each([
  '',
  'schema @tag',
  'schema @tag {}',
  'schema { read: Query }',
  'type Query {}',
  'type Query { f(): Int }',
  'type Query { f: Int = 0 }',
  'type Query implements &',
  'type Query implements_Node',
  'enum State {}',
  'enum State { true }',
  'enum State { false }',
  'enum State { null }',
  'input Filter {}',
  'input Filter { a: Int = [$a] }',
  'scalar Date @tag(x: {a: $a})',
  'directive @d on UNKNOWN',
  'directive @d on FIELD |',
  'directive @d on',
  'extend type Query @tag',
  'query { x }',
])('rejects malformed §3 definitions: %j', source => {
  expect(() => parseSchema(source)).toThrow();
});

test.each([
  'extend schema',
  'extend schema @tag {}',
  'extend scalar Date',
  'extend type Query',
  'extend interface Named @tag {}',
  'extend union Search = |',
  'extend enum State',
  'extend input Filter',
  'extend directive @tag',
  'extend directive @tag(x: Int) @meta',
  'extend directive @tag @meta on FIELD',
  '"description" extend scalar Date @tag',
  '{ field }',
])('rejects malformed §3 extensions: %j', source => {
  expect(() => parseSchemaExtension(source)).toThrow();
});

test('syntax errors use offsets in the original source', () => {
  const source = '# heading\r\nenum State { null }';
  expect(() => parseSchema(source)).toThrow(
    expect.objectContaining({
      offset: source.indexOf('null'),
    }),
  );
  expect(parseSchema('type Query interface Node').definitions).toHaveLength(2);
});

test('keeps keyword boundaries, comments at EOF and mixed line endings in descriptions', () => {
  const source = '"""\n  first\r\n    \r  last\n""" type T implements\ufeffA_0 & B # tail';
  expect(parseSchema(source).definitions).toMatchObject([
    { description: { value: 'first\n  \nlast' }, interfaces: ['A_0', 'B'] },
  ]);
  expect(() => parseConstValue('"a\\t😀\\')).toThrow(expect.objectContaining({ offset: 6 }));
});

test('rejects lone surrogates at their UTF-16 offset without String.prototype.isWellFormed', async () => {
  const descriptor = Object.getOwnPropertyDescriptor(String.prototype, 'isWellFormed');
  vi.resetModules();
  Reflect.deleteProperty(String.prototype, 'isWellFormed');
  const { parseConstValue: read } = await import('../index').finally(() => {
    if (descriptor) Object.defineProperty(String.prototype, 'isWellFormed', descriptor);
    vi.resetModules();
  });
  expect(read('"😀"')).toMatchObject({ value: '😀' });
  for (const lone of ['\ud800', '\udfff']) {
    expect(() => read('"😀' + lone + '"')).toThrow(expect.objectContaining({ offset: 3 }));
  }
});

test('dedents a sole content line only after a blank first line', () => {
  expect(parseConstValue('"""  word  \r\n\t"""')).toMatchObject({ value: '  word  ' });
  expect(parseConstValue('"""\r\n  word  \r\n\t"""')).toMatchObject({ value: 'word  ' });
});

test('constant readers preserve scalar spelling, Unicode, block normalization and ordered containers', () => {
  expect(
    parseConstValue(
      '\ufeff # ignored\r\n { text: "\\u{1F600}\\uD83D\\uDE00", number: -1.20e+3, values: [true, null, READY] }',
    ),
  ).toEqual({
    kind: Kind.Object,
    fields: [
      {
        kind: Kind.ObjectField,
        name: 'text',
        value: { kind: Kind.String, value: '😀😀', block: false },
      },
      { kind: Kind.ObjectField, name: 'number', value: { kind: Kind.Float, value: '-1.20e+3' } },
      {
        kind: Kind.ObjectField,
        name: 'values',
        value: {
          kind: Kind.List,
          items: [
            { kind: Kind.Boolean, value: true },
            { kind: Kind.Null },
            { kind: Kind.Enum, value: 'READY' },
          ],
        },
      },
    ],
  });
  expect(parseConstValue('"""\r\n  first\r\n    second\r\n"""')).toEqual({
    kind: Kind.String,
    value: 'first\n  second',
    block: true,
  });
  expect(parseConstValue('"""escaped \\""" delimiter"""')).toMatchObject({
    value: 'escaped """ delimiter',
  });
});

test.each([
  '$x',
  '[$x]',
  '{x: $x}',
  '00',
  '1.',
  '1e+',
  '1name',
  '"\\uD800"',
  '"\\u{110000}"',
  '"unterminated',
  '"""unterminated',
  '\uD800',
])('rejects invalid standalone constants without executable grammar fallback: %j', source => {
  expect(() => parseConstValue(source)).toThrow();
});

test.each([
  'type Query { field(arg: Int = $value): Int }',
  'scalar Value @tag(arg: $value)',
  'input Input { value: [Int] = [$value] }',
  '"description" query Read { value }',
  'type Query { value: Int } query Read { value }',
  'fragment F($value: Int) on Query { value }',
])('SDL rejects executable syntax and variable values: %j', source => {
  expect(() => parseSchema(source)).toThrow();
  expect(() => parseSchemaExtension(source)).toThrow();
});

test('constant syntax errors keep offsets and do not poison subsequent SDL parses', () => {
  const source = '# heading\r\n{ x: [$bad] }';
  expect(() => parseConstValue(source)).toThrow(
    expect.objectContaining({ offset: source.indexOf('$') }),
  );
  expect(parseSchema('scalar Valid').definitions).toMatchObject([{ name: 'Valid' }]);
});

test('shares fixed literal records and keeps enum occurrences independent', () => {
  for (const value of ['true', 'false', 'null'])
    expect(parseConstValue(value)).toBe(parseConstValue(value));
  expect(parseConstValue('YES')).not.toBe(parseConstValue('YES'));
});

test('bounds recursive SDL constants at the first excess container', () => {
  for (const [open, close] of [
    ['[', ']'],
    ['{ x: ', '}'],
  ]) {
    const nested = (depth: number) => open.repeat(depth) + '0' + close.repeat(depth);
    expect(() => parseConstValue(nested(8192))).toThrow(
      expect.objectContaining({ offset: 256 * open.length }),
    );
    expect(() => parseSchema('input I { x: Int = ' + nested(256) + ' }')).not.toThrow();
  }
});
