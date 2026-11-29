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
