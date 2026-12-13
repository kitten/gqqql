import { buildClientSchema, buildSchema, getVariableValues, introspectionFromSchema, Kind, parse } from '@gqqql/graphql-js';
import { extendSchema, possibleTypes, rootType, schemaFromSDL, schemaValidationRules, validateSchema } from '@gqqql/schema';
import { parseSchema, parseSchemaExtension } from '@gqqql/schema-parser';
import { bench, describe, expect } from 'vitest';
import { matrixOptions } from './execution-preflight.js';
import { catalogSchema } from './validation-fixture.js';

function typeGraph(count: number): string {
  const definitions = ['"Root" type Query { start: T0 }'];
  for (let i = 0; i < count - 1; i++) {
    const next = 'T' + ((i + 1) % (count - 1));
    definitions.push('type T' + i + ' { next: [' + next + '!]!, name: String, id: ID!, ' +
      'rank: Int, active: Boolean!, score: Float, labels: [String!], value(scale: Int = 1): Int }');
  }
  return definitions.join('\n');
}

describe('schema construction from prepared SDL', () => {
  function measure(label: string, sdl: string, typeCount: number, rootFields: number): void {
    const document = parseSchema(sdl);
    const schema = schemaFromSDL(document);
    expect(schema.buildErrors).toEqual([]);
    expect(schema.document.definitions).toHaveLength(typeCount);
    expect(rootType(schema, 'query')?.fieldMap.size).toBe(rootFields);
    bench(label, () => { schemaFromSDL(document); }, matrixOptions);
  }

  for (const percentage of [0, 20, 100]) {
    const fields = Array.from({ length: 500 }, (_, i) => {
      const argumentsText = percentage === 100 || (percentage === 20 && i % 5 === 0) ? '(a: Int)' : '';
      return 'f' + i + argumentsText + ': Int';
    });
    measure('500 fields, ' + percentage + '% with arguments', 'type Query { ' + fields.join(' ') + ' }', 1, 500);
  }
  measure('135 linked types', typeGraph(135), 135, 1);
});

describe('schema extension from prepared SDL', () => {
  const fields = Array.from({ length: 500 }, (_, i) => 'f' + i + '(n: Int): Int');
  const schema = schemaFromSDL(parseSchema('type Query { ' + fields.join(' ') + ' }'));
  const extension = parseSchemaExtension('extend type Query { added: Int }');
  const result = extendSchema(schema, extension);
  expect(validateSchema(result)).toEqual([]);
  expect(rootType(result, 'query')?.fieldMap.size).toBe(501);
  expect(rootType(schema, 'query')?.fieldMap.has('added')).toBe(false);
  bench('add one field to 500 fields', () => { extendSchema(schema, extension); }, matrixOptions);
});

describe('shim introspection from a prepared schema', () => {
  for (const count of [18, 180]) {
    const schema = buildSchema(typeGraph(count));
    for (const descriptions of [true, false]) {
      const options = descriptions ? undefined : { descriptions: false, inputValueDeprecation: false };
      const result = introspectionFromSchema(schema, options);
      const types = result.__schema.types;
      expect(types.filter(type => /^T\d+$/.test(type.name!))).toHaveLength(count - 1);
      const query = types.find(type => type.name === 'Query')!;
      expect(Object.hasOwn(query, 'description')).toBe(descriptions);
      if (descriptions) expect(query.description).toBe('Root');
      expect(String(buildClientSchema(result).getQueryType()?.getFields().start.type)).toBe('T0');
      const label = count + ' linked types, ' + (descriptions ? 'default options' : 'omit descriptions and input deprecation');
      bench(label, () => { introspectionFromSchema(schema, options); }, matrixOptions);
    }
  }
});


describe('validate argument and directive sites on 24 interface implementers', () => {
  const schema = catalogSchema();
  expect(schema.buildErrors).toEqual([]);
  expect(possibleTypes(schema, 'Catalog')).toHaveLength(24);
  const filtered = ['argInputType', 'argNamesUnique', 'implArgInvariant', 'appliedDirectiveArguments'] as const;
  for (const rules of [schemaValidationRules, ...filtered.map(rule => [rule])]) {
    expect(validateSchema(schema, rules)).toEqual([]);
    bench(rules.length === 1 ? rules[0] : 'full rule list', () => { validateSchema(schema, rules); }, matrixOptions);
  }
});

describe('schema input checks and shim variable metadata', () => {
  const fields = Array.from({ length: 1000 }, (_, i) => 'f' + i + ': Int').join(' ');
  const schema = schemaFromSDL(parseSchema('type Query { value: Int } input Filter { ' + fields + ' }'));
  const rules = ['inputFieldNameReserved', 'inputFieldInputType', 'requiredInputFieldNotDeprecated',
    'inputFieldDefaultCompatible', 'oneOfFieldNullable', 'oneOfFieldNoDefault'] as const;
  expect(validateSchema(schema, rules)).toEqual([]);
  bench('six checks over 1000 input fields', () => { validateSchema(schema, rules); }, matrixOptions);

  const shim = buildSchema('type Query { value: Int }');
  const inputs = Object.fromEntries(Array.from({ length: 32 }, (_, i) => ['v' + i, i]));
  const declarations = Object.keys(inputs).map(name => '$' + name + ': Int!').join(', ');
  const operation = parse('query Read(' + declarations + ') { value }').definitions[0];
  if (operation.kind !== Kind.OPERATION_DEFINITION) throw new Error('Expected operation');
  const definitions = operation.variableDefinitions!;
  expect(getVariableValues(shim, definitions, inputs).variableValues?.coerced).toEqual(inputs);
  bench('metadata for 32 scalar variables', () => { getVariableValues(shim, definitions, inputs); }, matrixOptions);
});
