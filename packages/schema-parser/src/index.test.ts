import { expect, test } from 'vitest';
import { Kind } from '@gqqql/ast';
import { parse, parseWithFragmentArguments } from '@gqqql/query-parser';
import { parseDocument, parseSchema, parseSchemaExtension } from './index';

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
    { kind: Kind.Schema, description: { value: 'roots' }, operations: [
      { operation: 'query', type: 'Query' }, { operation: 'mutation', type: 'Mutation' },
    ] },
    { kind: Kind.ScalarType, name: 'Date', directives: [
      { name: 'specifiedBy', arguments: [{ name: 'url', value: { kind: Kind.String, value: 'example' } }] },
    ] },
    { kind: Kind.ObjectType, interfaces: ['Node', 'Named'], fields: [
      { name: 'find', description: { value: 'lookup' }, arguments: [
        {
          name: 'where', description: { value: 'filter' },
          type: { kind: Kind.NonNullType, type: { kind: Kind.ListType, type: {
            kind: Kind.NonNullType, type: { kind: Kind.NamedType, name: 'Filter' },
          } } },
          defaultValue: { kind: Kind.List, items: [
            { kind: Kind.Object, fields: [{ name: 'status', value: { kind: Kind.Enum, value: 'READY' } }] },
          ] },
          directives: [{ name: 'tag' }],
        },
      ], directives: [{ name: 'tag' }] },
    ] },
    { kind: Kind.InterfaceType, interfaces: ['Named'] },
    { kind: Kind.UnionType, members: ['Query', 'Mutation'] },
    { kind: Kind.EnumType, values: [{ name: 'READY', description: { value: 'available' } }] },
    { kind: Kind.InputObjectType, fields: [{ name: 'status', defaultValue: { kind: Kind.Null } }] },
    { kind: Kind.DirectiveDefinition, repeatable: true, directives: [{ name: 'meta' }],
      locations: ['FIELD_DEFINITION', 'DIRECTIVE_DEFINITION'] },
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
    true, true, true, false, true, true, true, true, true, true,
  ]);
  expect(definitions.at(-1)).toMatchObject({
    kind: Kind.DirectiveDefinition, arguments: [], repeatable: false,
    locations: [], directives: [{ name: 'meta' }],
  });
});

test.each([
  '', 'schema @tag', 'schema @tag {}', 'schema { read: Query }', 'type Query {}',
  'type Query { f(): Int }', 'type Query { f: Int = 0 }', 'type Query implements &',
  'enum State {}', 'enum State { true }', 'enum State { false }', 'enum State { null }',
  'input Filter {}', 'input Filter { a: Int = [$a] }', 'scalar Date @tag(x: {a: $a})',
  'directive @d on UNKNOWN', 'directive @d on FIELD |', 'directive @d on',
  'extend type Query @tag', 'query { x }',
])('rejects malformed §3 definitions: %j', source => {
  expect(() => parseSchema(source)).toThrow();
});

test.each([
  'extend schema', 'extend schema @tag {}', 'extend scalar Date', 'extend type Query',
  'extend interface Named @tag {}', 'extend union Search = |', 'extend enum State',
  'extend input Filter', 'extend directive @tag', 'extend directive @tag(x: Int) @meta',
  'extend directive @tag @meta on FIELD', '"description" extend scalar Date @tag', '{ field }',
])('rejects malformed §3 extensions: %j', source => {
  expect(() => parseSchemaExtension(source)).toThrow();
});

test('combined documents preserve source order and brace lookahead', () => {
  const document = parseDocument('type Query "query" query { field } scalar Date { shorthand } extend scalar Date @tag');
  expect(document.kind).toBe(Kind.Document);
  expect(document.definitions.map(node => node.kind)).toEqual([
    Kind.ObjectType, Kind.Operation, Kind.ScalarType, Kind.Operation, Kind.ScalarType,
  ]);
  expect(() => parseDocument('type Query @tag { shorthand }')).toThrow();
  expect(() => parseDocument('extend schema @tag { shorthand }')).toThrow();
  expect(() => parseDocument('"description" { field }')).toThrow();
});

test('the mixed grammar uses default executable options after an experimental parse', () => {
  const source = 'fragment F($x: Int) on Query { field }';
  expect(() => parseWithFragmentArguments(source)).not.toThrow();
  expect(() => parseDocument(source)).toThrow();
});

test('syntax errors use offsets in the original source', () => {
  const source = '# heading\r\nenum State { null }';
  expect(() => parseSchema(source)).toThrow(expect.objectContaining({
    offset: source.indexOf('null'),
  }));
  expect(parseSchema('type Query interface Node').definitions).toHaveLength(2);
});
