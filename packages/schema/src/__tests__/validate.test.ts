import { EMPTY, Kind, type ObjectType } from '@gqqql/ast';
import { resolveFeatures } from '@gqqql/ast/internal';
import { parseType } from '@gqqql/query-parser';
import { parseSchemaExtension } from '@gqqql/schema-parser';
import { expect, test } from 'vitest';
import {
  extendSchema,
  profileSchemaFromSDL,
  schemaFromConfig,
  schemaFromSDL,
  validateSchema,
} from '../build';
import { schemaValidationRules } from '../validate';

const query: ObjectType = {
  kind: Kind.ObjectType,
  name: 'Query',
  description: null,
  extension: false,
  interfaces: EMPTY,
  directives: EMPTY,
  fields: [
    {
      kind: Kind.FieldDefinition,
      name: 'value',
      description: null,
      type: parseType('Int'),
      arguments: EMPTY,
      directives: EMPTY,
    },
  ],
};

test.each([7, 8, 9])('reports every repeated field in encounter order for %i fields', size => {
  const names = ['a', 'b', ...Array.from({ length: size - 5 }, (_, i) => 'f' + i), 'b', 'a', 'b'];
  const schema = schemaFromSDL(
    parseSchemaExtension('type Query { ' + names.map(name => name + ': Int').join(' ') + ' }'),
  );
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
  const schema = schemaFromSDL(
    parseSchemaExtension(`
    directive @marker(n: Int!) on QUERY
    interface I { value(a: Int): Int missing: Int }
    type Query implements I { value(a: String, extra: Int!): String @marker @marker }
    extend type Query { other(__arg: Missing, __arg: Missing): Int @unknown }
  `),
  );
  const rules = [
    'argNameReserved',
    'argNamesUnique',
    'argInputType',
    'implFieldProvided',
    'implArgInvariant',
    'implExtraArgOptional',
    'implFieldCovariant',
    'directivesDefined',
    'directiveLocationsValid',
    'directiveNotRepeated',
    'appliedDirectiveArguments',
  ] as const;
  const expected = rules.flatMap(rule => validateSchema(schema, [rule]));
  expect(expected.find(issue => issue.code === 'argInputType')?.message).toContain('Missing');
  expect(expected.find(issue => issue.code === 'implFieldProvided')?.message).toContain(
    '"missing"',
  );
  expect([...new Set(expected.map(issue => issue.code))]).toEqual(rules);
  expect(validateSchema(schema, [...rules].reverse().concat(rules[0]))).toEqual(expected);
  expect(validateSchema(schema)).toEqual(expected);
});

test('applies the selected OneOf field rules only to marked input objects', () => {
  const source = 'type Query { value: Int } input Ordinary { a: Int! = 1, b: Int = 2 }';
  const rules = ['oneOfFieldNullable', 'oneOfFieldNoDefault'] as const;
  const enabled = profileSchemaFromSDL(
    parseSchemaExtension(source + ' input Choice @oneOf { a: Int! = 1, b: Int = 2 }'),
    resolveFeatures({ oneOf: true }),
  );
  const issues = validateSchema(enabled, rules);
  expect(issues.map(issue => [issue.code, issue.coordinate])).toEqual([
    ['oneOfFieldNullable', 'Choice.a'],
    ['oneOfFieldNoDefault', 'Choice.a'],
    ['oneOfFieldNoDefault', 'Choice.b'],
  ]);
  expect(validateSchema(enabled, [rules[1]])).toEqual(issues.slice(1));
  const disabled = profileSchemaFromSDL(
    parseSchemaExtension(source),
    resolveFeatures({ oneOf: false }),
  );
  expect(validateSchema(disabled, rules)).toEqual([]);
});

test('runs selected input-field checks independently of the full result', () => {
  const schema = schemaFromSDL(
    parseSchemaExtension(`
    type Query { q: Int }
    input I @oneOf { __a: Int! @deprecated b: Query c: Int = "wrong" }
  `),
  );
  const rules = [
    'inputFieldNameReserved',
    'inputFieldInputType',
    'requiredInputFieldNotDeprecated',
    'inputFieldDefaultCompatible',
    'oneOfFieldNullable',
    'oneOfFieldNoDefault',
  ] as const;
  for (const rule of rules)
    expect(validateSchema(schema, [rule]).map(issue => issue.code)).toEqual([rule]);
  expect(validateSchema(schema).map(issue => issue.code)).toEqual(rules);
  expect(validateSchema(schema, [])).toEqual([]);
});

test('checks authored OneOf constraints on an unproved replacement input record', () => {
  const base = schemaFromSDL(
    parseSchemaExtension('input Choice @oneOf { a: Int! b: Int = 1 } type Query { q: Int }'),
  );
  const choice = base.types.get('Choice');
  if (choice?.kind !== Kind.InputObjectType) throw new Error('Expected Choice');
  const copy = { ...base, types: new Map(base.types).set('Choice', { ...choice, isOneOf: false }) };
  expect(validateSchema(copy, ['oneOfFieldNullable']).map(error => error.code)).toEqual([
    'oneOfFieldNullable',
  ]);
  expect(validateSchema(copy).map(error => error.code)).toEqual([
    'oneOfFieldNullable',
    'oneOfFieldNoDefault',
  ]);
});

test('checks dense interface inheritance without rescanning ancestor lists', () => {
  const names = Array.from({ length: 64 }, (_, i) => 'I' + i);
  const interfaces = names.map(
    (name, i) =>
      'interface ' + name + (i ? ' implements ' + names.slice(0, i).join('&') : '') + ' { a: Int }',
  );
  const document = parseSchemaExtension(
    'type Query implements ' + names.join('&') + ' { a: Int } ' + interfaces.join(' '),
  );
  let reads = 0;
  const definitions = document.definitions.map(node => {
    if (node.kind !== Kind.InterfaceType && node.kind !== Kind.ObjectType) return node;
    const interfaces = new Proxy(node.interfaces, {
      get(target, key) {
        if (typeof key === 'string' && key !== 'length') reads++;
        return Reflect.get(target, key);
      },
    });
    return { ...node, interfaces };
  });
  const schema = schemaFromSDL({ ...document, definitions });
  reads = 0;
  expect(validateSchema(schema, ['implTransitive'])).toEqual([]);
  expect(reads).toBeLessThan(names.length ** 2 * 6);
});

test.each(['directiveReferencesItselfIndirectly', 'directiveExtensionReferencesPrevious'] as const)(
  'bounds graph visits for %s on shared directive chains',
  rule => {
    const size = 128;
    const definitions = Array.from(
      { length: size },
      (_, i) =>
        'directive @D' +
        i +
        (i ? ' @D' + (i - 1) : '') +
        ' on DIRECTIVE_DEFINITION ' +
        'directive @E' +
        i +
        ' on DIRECTIVE_DEFINITION extend directive @E' +
        i +
        ' @D' +
        (size - 1),
    );
    const schema = schemaFromSDL(
      parseSchemaExtension('type Query { a: Int } ' + definitions.join(' ')),
    );
    // NOTE(@kitten): Proxies on directives miss repeated walks over cached edges.
    const get = Map.prototype.get;
    let visits = 0;
    Map.prototype.get = function (value) {
      if (value?.kind === Kind.DirectiveDefinition) visits++;
      return get.call(this, value);
    };
    let errors;
    try {
      errors = validateSchema(schema, [rule]);
    } finally {
      Map.prototype.get = get;
    }
    expect(errors).toEqual([]);
    expect(visits).toBeGreaterThan(0);
    expect(visits).toBeLessThan(size * 10);
  },
);

test('reports all missing ancestors in owner and implements order', () => {
  const schema = schemaFromSDL(
    parseSchemaExtension(`
    type Query implements B & C { a: Int }
    interface C implements A & B { a: Int }
    interface B implements A { a: Int }
    interface A { a: Int }
    type Other implements B { a: Int }
  `),
  );
  expect(
    validateSchema(schema, ['implTransitive']).map(issue => [issue.coordinate, issue.message]),
  ).toEqual([
    ['Query', 'Implementing B also requires implementing A.'],
    ['Query', 'Implementing C also requires implementing A.'],
    ['Other', 'Implementing B also requires implementing A.'],
  ]);
});

test('keeps direct self-use separate from indirect definition and extension cycles', () => {
  const schema = schemaFromSDL(
    parseSchemaExtension(`
    type Query { a: Int }
    directive @a @a on DIRECTIVE_DEFINITION
    directive @b @b @c on DIRECTIVE_DEFINITION
    directive @c @b on DIRECTIVE_DEFINITION
    directive @d on DIRECTIVE_DEFINITION
    extend directive @a @a
    extend directive @d @d @a
    extend directive @a @d
  `),
  );
  expect(validateSchema(schema).map(error => [error.code, error.coordinate])).toEqual([
    ['directiveExtensionNotReapplied', '@a'],
    ['directiveExtensionUsesPrevious', '@a'],
    ['directiveExtensionUsesPrevious', '@d'],
    ['directiveUsesItself', '@a'],
    ['directiveUsesItself', '@b'],
    ['directiveReferencesItselfIndirectly', '@b'],
    ['directiveReferencesItselfIndirectly', '@c'],
    ['directiveExtensionReferencesPrevious', '@a'],
    ['directiveExtensionReferencesPrevious', '@d'],
  ]);
});
