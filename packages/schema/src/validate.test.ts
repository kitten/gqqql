import { EMPTY, Kind, type ObjectType } from '@gqqql/ast';
import { parseType } from '@gqqql/query-parser';
import { expect, test } from 'vitest';
import { extendSchema, schemaFromConfig } from './build';
import { schemaValidationRules, validateSchema } from './validate';

const query: ObjectType = {
  kind: Kind.ObjectType,
  name: 'Query',
  description: null,
  extension: false,
  interfaces: EMPTY,
  directives: EMPTY,
  fields: [{
    kind: Kind.FieldDefinition,
    name: 'value',
    description: null,
    type: parseType('Int'),
    arguments: EMPTY,
    directives: EMPTY,
  }],
};

test('selects build and validation errors by rule name', () => {
  const schema = schemaFromConfig({ types: [query, query], roots: {} });
  expect(validateSchema(schema, [])).toEqual([]);
  expect(validateSchema(schema, ['queryRootProvided'])).toEqual([
    { code: 'queryRootProvided', message: 'The schema must provide a query root.' },
  ]);
  expect(validateSchema(schema, ['typeNamesUnique'])[0]).toBe(schema.buildErrors[0]);
  expect(validateSchema(schema, schemaValidationRules)).toEqual(validateSchema(schema));
});

test('caches immutable default results independently for each schema', () => {
  const base = schemaFromConfig({ types: [{ ...query, fields: EMPTY }] });
  const result = validateSchema(base);
  expect(result.map(error => error.code)).toEqual(['fieldsDefined']);
  expect(Object.isFrozen(result)).toBe(true);
  expect(Object.isFrozen(result[0])).toBe(true);
  expect(validateSchema(base, ['fieldsDefined'])).not.toBe(result);

  const extended = extendSchema(base, {
    kind: Kind.SchemaDocument,
    definitions: [{ ...query, extension: true }],
  });
  expect(validateSchema(extended)).toEqual([]);
  expect(validateSchema(base)).toBe(result);
});
