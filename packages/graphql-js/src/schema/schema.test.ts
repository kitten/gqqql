import { expect, test } from 'vitest';
import { buildClientSchema, buildSchema, introspectionFromSchema } from './index';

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
