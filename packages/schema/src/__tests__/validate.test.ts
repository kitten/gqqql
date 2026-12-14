import { EMPTY, Kind, resolveFeatures, type ObjectType } from '@gqqql/ast';
import { parseType } from '@gqqql/query-parser';
import { parseSchemaExtension } from '@gqqql/schema-parser';
import { expect, test } from 'vitest';
import { extendSchema, profileSchemaFromSDL, schemaFromConfig, schemaFromSDL, validateSchema } from '../build';
import { schemaValidationRules } from '../validate';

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

test.each([7, 8, 9])('reports every repeated field in encounter order for %i fields', size => {
  const names = ['a', 'b', ...Array.from({ length: size - 5 }, (_, i) => 'f' + i), 'b', 'a', 'b'];
  const schema = schemaFromSDL(parseSchemaExtension('type Query { ' + names.map(name => name + ': Int').join(' ') + ' }'));
  const errors = validateSchema(schema, ['fieldNamesUnique']);
  expect(errors.map(error => error.coordinate)).toEqual(['Query.b', 'Query.a', 'Query.b']);
});

test('selects build and validation errors by rule name', () => {
  const schema = schemaFromConfig({ types: [query, query], roots: {} });
  expect(validateSchema(schema, [])).toEqual([]);
  expect(validateSchema(schema, ['queryRootProvided'])).toEqual([
    { code: 'queryRootProvided', message: 'The schema must provide a query root.' },
  ]);
  expect(validateSchema(schema, ['typeNamesUnique'])[0]).toBe(schema.buildErrors[0]);
  expect(validateSchema(schema, schemaValidationRules)).toEqual(validateSchema(schema));
});

test('caches readonly default results independently for each schema', () => {
  const base = schemaFromConfig({ types: [{ ...query, fields: EMPTY }] });
  const result = validateSchema(base);
  expect(result.map(error => error.code)).toEqual(['fieldsDefined']);
  expect(validateSchema(base)).toBe(result);
  expect(validateSchema(base, ['fieldsDefined'])).not.toBe(result);

  const extended = extendSchema(base, {
    kind: Kind.SchemaDocument,
    definitions: [{ ...query, extension: true }],
  });
  expect(validateSchema(extended)).toEqual([]);
  expect(validateSchema(base)).toBe(result);
});

test('returns argument, interface and directive failures in published rule order', () => {
  const schema = schemaFromSDL(parseSchemaExtension(`
    directive @marker(n: Int!) on QUERY
    interface I { value(a: Int): Int missing: Int }
    type Query implements I { value(a: String, extra: Int!): String @marker @marker }
    extend type Query { other(__arg: Missing, __arg: Missing): Int @unknown }
  `));
  const rules = ['argNameReserved', 'argNamesUnique', 'argInputType', 'implFieldProvided',
    'implArgInvariant', 'implExtraArgOptional', 'implFieldCovariant', 'directivesDefined',
    'directiveLocationsValid', 'directiveNotRepeated', 'appliedDirectiveArguments'] as const;
  const expected = rules.flatMap(rule => validateSchema(schema, [rule]));
  expect([...new Set(expected.map(issue => issue.code))]).toEqual(rules);
  expect(validateSchema(schema, [...rules].reverse().concat(rules[0]))).toEqual(expected);
  expect(validateSchema(schema)).toEqual(expected);
});

test('applies the selected OneOf field rules only to marked input objects', () => {
  const source = 'type Query { value: Int } input Ordinary { a: Int! = 1, b: Int = 2 }';
  const rules = ['oneOfFieldNullable', 'oneOfFieldNoDefault'] as const;
  const enabled = profileSchemaFromSDL(parseSchemaExtension(source + ' input Choice @oneOf { a: Int! = 1, b: Int = 2 }'),
    resolveFeatures({ oneOf: true }));
  const issues = validateSchema(enabled, rules);
  expect(issues.map(issue => [issue.code, issue.coordinate])).toEqual([
    ['oneOfFieldNullable', 'Choice.a'], ['oneOfFieldNoDefault', 'Choice.a'], ['oneOfFieldNoDefault', 'Choice.b'],
  ]);
  expect(validateSchema(enabled, [rules[1]])).toEqual(issues.slice(1));
  const disabled = profileSchemaFromSDL(parseSchemaExtension(source), resolveFeatures({ oneOf: false }));
  expect(validateSchema(disabled, rules)).toEqual([]);
});

test('runs selected input-field checks independently of the full result', () => {
  const schema = schemaFromSDL(parseSchemaExtension(`
    type Query { q: Int }
    input I @oneOf { __a: Int! @deprecated b: Query c: Int = "wrong" }
  `));
  const rules = ['inputFieldNameReserved', 'inputFieldInputType', 'requiredInputFieldNotDeprecated',
    'inputFieldDefaultCompatible', 'oneOfFieldNullable', 'oneOfFieldNoDefault'] as const;
  for (const rule of rules) expect(validateSchema(schema, [rule]).map(issue => issue.code)).toEqual([rule]);
  expect(validateSchema(schema).map(issue => issue.code)).toEqual(rules);
  expect(validateSchema(schema, [])).toEqual([]);
});

test('checks authored OneOf constraints on an unproved replacement input record', () => {
  const base = schemaFromSDL(parseSchemaExtension('input Choice @oneOf { a: Int! b: Int = 1 } type Query { q: Int }'));
  const choice = base.types.get('Choice');
  if (choice?.kind !== Kind.InputObjectType) throw new Error('Expected Choice');
  const copy = { ...base, types: new Map(base.types).set('Choice', { ...choice, isOneOf: false }) };
  expect(validateSchema(copy, ['oneOfFieldNullable']).map(error => error.code)).toEqual(['oneOfFieldNullable']);
  expect(validateSchema(copy).map(error => error.code)).toEqual(['oneOfFieldNullable', 'oneOfFieldNoDefault']);
});
