import { expect, test } from 'vitest';
import { parse } from '../language';
import { buildClientSchema, buildSchema, extendSchema, introspectionFromSchema } from './index';

test('schema views retain source metadata and directive defaults after extension', () => {
  const base = buildSchema(`
    schema { query: Query }
    directive @tag(level: Int = 42) on FIELD_DEFINITION
    type Query { value: String }
  `);
  const schema = extendSchema(base, parse(`
    extend schema { mutation: Mutation }
    extend type Query { next: String }
    type Mutation { set: String }
  `));
  const query = schema.getQueryType();
  const directive = schema.getDirective('tag');
  const extensions = query?.extensionASTNodes;
  expect(schema.astNode?.kind).toBe('SchemaDefinition');
  expect(schema.extensionASTNodes.map(node => node.kind)).toEqual(['SchemaExtension']);
  expect(query?.astNode?.kind).toBe('ObjectTypeDefinition');
  expect(extensions?.map(node => node.kind)).toEqual(['ObjectTypeExtension']);
  expect(query?.extensionASTNodes).toBe(extensions);
  expect(directive?.astNode?.kind).toBe('DirectiveDefinition');
  expect(directive?.args[0]?.defaultValue).toBe(42);
});

test('introspection round-trips a recursive object through finite type references', () => {
  const schema = buildSchema('type Query { children: [Query!]! }');
  const result = introspectionFromSchema(schema);
  const query = result.__schema.types.find(type => type.name === 'Query');
  expect(query?.fields?.[0]?.type).toEqual({
    kind: 'NON_NULL',
    name: null,
    ofType: {
      kind: 'LIST',
      name: null,
      ofType: {
        kind: 'NON_NULL',
        name: null,
        ofType: { kind: 'OBJECT', name: 'Query', ofType: null },
      },
    },
  });
  const rebuilt = buildClientSchema(result);
  expect(String(rebuilt.getQueryType()?.getFields().children.type)).toBe('[Query!]!');
});

test('introspection options preserve selected properties and deprecated input visibility', () => {
  const schema = buildSchema(`
    "catalogue" schema { query: Query }
    directive @tag repeatable on FIELD_DEFINITION
    scalar Link @specifiedBy(url: "https://example.test/link")
    input Filter { current: Link, legacy: Link @deprecated }
    "root" type Query { links(filter: Filter, legacy: Link @deprecated): [Link!]! @tag }
  `);
  for (const enabled of [false, true]) {
    const { __schema: result } = introspectionFromSchema(schema, {
      descriptions: enabled, schemaDescription: !enabled, inputValueDeprecation: enabled,
      directiveDeprecation: !enabled, directiveIsRepeatable: enabled, oneOf: !enabled, specifiedByUrl: enabled,
    });
    expect(Object.getPrototypeOf(result)).toBe(Object.prototype);
    expect(Object.keys(result)).toEqual([
      ...(enabled ? [] : ['description']), 'queryType', 'mutationType', 'subscriptionType', 'types', 'directives',
    ]);
    if (!enabled) expect(result.description).toBe('catalogue');
    expect(result.queryType).toEqual({ name: 'Query' });
    expect(result.mutationType).toBeNull();
    const query = result.types.find(type => type.name === 'Query')!;
    const field = query.fields![0];
    expect(Object.keys(field)).toEqual([
      'name', ...(enabled ? ['description'] : []), 'args', 'type', 'isDeprecated', 'deprecationReason',
    ]);
    expect(Object.keys(field.type)).toEqual(['kind', 'name', 'ofType']);
    expect(field.type.name).toBeNull();
    const filter = result.types.find(type => type.name === 'Filter')!;
    expect(Object.hasOwn(filter, 'isOneOf')).toBe(!enabled);
    expect(filter.inputFields?.map(input => input.name)).toEqual(enabled ? ['current', 'legacy'] : ['current']);
    expect(field.args?.map(arg => arg.name)).toEqual(enabled ? ['filter', 'legacy'] : ['filter']);
    expect(Object.hasOwn(field.args![0], 'isDeprecated')).toBe(enabled);
    const scalar = result.types.find(type => type.name === 'Link')!;
    expect(Object.hasOwn(scalar, 'specifiedByURL')).toBe(enabled);
    const directive = result.directives.find(directive => directive.name === 'tag')!;
    expect(Object.hasOwn(directive, 'isRepeatable')).toBe(enabled);
    expect(Object.hasOwn(directive, 'deprecationReason')).toBe(!enabled);
    expect(String(buildClientSchema({ __schema: result }).getQueryType()?.getFields().links.type)).toBe('[Link!]!');
  }
});
