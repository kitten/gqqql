// @ref LLP 0007#schema-model
import { expect, it } from 'vitest';
import { Kind, resolveFeatures } from '@gqqql/ast';
import { parseSchema, parseSchemaExtension } from '@gqqql/schema-parser';
import { extendSchema, profileSchemaFromOwnedTypes, profileSchemaFromSDL, schemaFromSDL } from './build';
import { printSchema } from './print';
import { validateSchema } from './validate';

it('takes ownership of config AST while keeping identical native schema behavior', () => {
  const document = parseSchema('type Root { value(arg: Int = 2): Int }');
  const config = { types: document.definitions as any, roots: { query: 'Root' } };
  const schema = profileSchemaFromOwnedTypes(config, resolveFeatures());
  expect(Object.isFrozen(config.types[0])).toBe(true);
  expect(Object.isFrozen(config.types[0].fields[0].arguments[0].defaultValue)).toBe(true);
  const twin = schemaFromSDL(
    parseSchema('schema {query: Root} type Root {value(arg: Int=2): Int}'),
  );
  expect(printSchema(schema)).toBe(printSchema(twin));
  expect(validateSchema(schema)).toEqual(validateSchema(twin));
  const extension = parseSchemaExtension('extend type Root { other: String }');
  expect(printSchema(extendSchema(schema, extension))).toBe(
    printSchema(extendSchema(twin, extension)),
  );
});

it('still freezes children of a previously frozen ownership-transfer container', () => {
  const literal = { kind: Kind.Int, value: '1' } as const;
  const type = Object.freeze({
    kind: Kind.InputObjectType,
    name: 'Input',
    extension: false,
    description: null,
    directives: [],
    fields: [
      {
        kind: Kind.InputValueDefinition,
        name: 'n',
        description: null,
        type: { kind: Kind.NamedType, name: 'Int' },
        defaultValue: literal,
        directives: [],
      },
    ],
  }) as any;
  profileSchemaFromOwnedTypes({ types: [type], roots: {} }, resolveFeatures());
  expect(Object.isFrozen(type.fields)).toBe(true);
  expect(Object.isFrozen(literal)).toBe(true);
});

it.each([
  'type Query { n:Int } type Query {other:String}',
  'type Query { n:Int n:String }',
  'scalar String type Query {n:String}',
])('preserves build and validation diagnostics for %s', (sdl) => {
  const document = parseSchema(sdl);
  const owned = profileSchemaFromOwnedTypes(
    { types: document.definitions as any, roots: { query: 'Query' } },
    resolveFeatures(),
  );
  const twin = schemaFromSDL(parseSchema(sdl));
  expect(owned.buildErrors).toEqual(twin.buildErrors);
  expect(validateSchema(owned)).toEqual(validateSchema(twin));
  expect(printSchema(owned)).toEqual(printSchema(twin));
});

it.each([
  'type Query { n: Int @defer }',
  'type Query { n(arg: Int @stream): Int }',
  'input Input @oneOf {n:Int} type Query {n:Int}',
  'enum E { V @oneOf } type Query {n:Int}',
  'scalar S @oneOf type Query {n:S}',
])('enforces disabled profile directives while consuming %s', (sdl) => {
  const document = parseSchema(sdl);
  expect(() => profileSchemaFromOwnedTypes(
    { types: document.definitions as any, roots: { query: 'Query' } }, resolveFeatures({ oneOf: false }),
  )).toThrow('disabled');
});


it.each([
  ['type Query @oneOf {n(arg: Int @defer): Int @stream}', 'defer'],
  ['type Query @oneOf {n: Int @stream}', 'stream'],
  ['input I @oneOf {n: Int @defer} type Query {n:Int}', 'defer'],
  ['enum E @oneOf {V @stream} type Query {n:Int}', 'stream'],
  ['interface I @oneOf {n(a: Int @stream): Int @defer} type Query {n:Int}', 'stream'],
  ['type Query {n:Int} type Query @oneOf {n(a: Int @defer): Int @stream}', 'defer'],
])('retains children-first disabled-feature diagnostics for %s', (sdl, disabled) => {
  const profile = resolveFeatures({ oneOf: false });
  const message = 'The @' + disabled + ' directive is disabled.';
  expect(() => profileSchemaFromSDL(parseSchema(sdl), profile)).toThrow(message);
  expect(() => profileSchemaFromOwnedTypes({ types: parseSchema(sdl).definitions as any, roots: { query: 'Query' } }, profile)).toThrow(message);
});

it.each([
  'schema {query: Query} type Query {n:Int}',
  'directive @x on FIELD_DEFINITION type Query {n:Int}',
  'extend type Query {n:Int}',
])('rejects definitions outside the owned type grammar: %s', sdl => {
  expect(() => profileSchemaFromOwnedTypes({
    types: parseSchemaExtension(sdl).definitions as any, roots: { query: 'Query' },
  }, resolveFeatures())).toThrow('type definitions without extensions');
});

it('requires explicit roots and excludes directive configuration', () => {
  expect(() => profileSchemaFromOwnedTypes({ types: [] } as any, resolveFeatures()))
    .toThrow('explicit roots');
  expect(() => profileSchemaFromOwnedTypes({ types: [], roots: {}, directives: [] } as any, resolveFeatures()))
    .toThrow('no directive definitions');
});

it.each([
  ['directive @defer on FIELD type Query {n:Int}', 'defer'],
  ['directive @oneOf(a: Int @defer) on FIELD_DEFINITION type Query {n:Int}', 'oneOf'],
  ['directive @x on FIELD_DEFINITION directive @x(a: Int @stream) on FIELD_DEFINITION type Query {n:Int}', 'stream'],
  ['schema @oneOf {query:Query} type Query {n(a: Int @stream): Int}', 'oneOf'],
  ['schema @stream {query:Query} type Query {n:Int}', 'stream'],
])('keeps general SDL profile enforcement for %s', (sdl, disabled) => {
  expect(() => profileSchemaFromSDL(parseSchema(sdl), resolveFeatures({ oneOf: false })))
    .toThrow('The @' + disabled + ' directive is disabled.');
});

it('preserves explicit root omission, descriptions and fresh schema ownership', () => {
  const types = parseSchema('type Query {value: Int} type Mutation {other: Int}').definitions as any;
  const config = { types, roots: { query: 'Query' }, description: 'An owned schema' };
  const first = profileSchemaFromOwnedTypes(config, resolveFeatures());
  const second = profileSchemaFromOwnedTypes(config, resolveFeatures());
  const twin = schemaFromSDL(parseSchema('"An owned schema" schema {query:Query} type Query {value:Int} type Mutation {other:Int}'));
  expect(first.roots).toEqual({ query: 'Query' });
  expect(first.source).toEqual(twin.source);
  expect(printSchema(first)).toBe(printSchema(twin));
  expect(validateSchema(first)).toEqual(validateSchema(twin));
  expect(first).not.toBe(second);
  for (const key of ['source', 'document', 'roots', 'types', 'directives', 'possibleTypes', 'interfaceImplementations'] as const)
    expect(first[key]).not.toBe(second[key]);
  expect(first.source.definitions[1]).toBe(types[0]);
  expect(first.source.definitions[1]).not.toHaveProperty('fieldMap');
  expect(types[0].fields[0]).not.toHaveProperty('argumentMap');
  expect(Object.isFrozen(config.roots)).toBe(false);
});

it('retains schema-specific root, reference and field policy validation', () => {
  const sdl = 'type Query {items(first:Int): [Int] missing: Unknown}';
  const fieldPolicies = { 'Query.items': { pagination: { sizeArgument: 'first', defaultSize: 10 } } };
  const owned = profileSchemaFromOwnedTypes({
    types: parseSchema(sdl).definitions as any, roots: { query: 'Missing' }, fieldPolicies,
  }, resolveFeatures());
  const twin = schemaFromSDL(parseSchema('schema {query:Missing} ' + sdl), { fieldPolicies });
  expect(owned.fieldPolicies).toEqual(twin.fieldPolicies);
  expect(validateSchema(owned)).toEqual(validateSchema(twin));
  expect(validateSchema(owned).length).toBeGreaterThan(0);
  expect(printSchema(owned)).toBe(printSchema(twin));
});

it('ignores directive-like literal fields when enforcing feature profiles', () => {
  const sdl = 'scalar JSON type Query {value(arg:JSON = {directives: [{name:"stream"}]}):Int}';
  const profile = resolveFeatures({ oneOf: false });
  const owned = profileSchemaFromOwnedTypes({
    types: parseSchema(sdl).definitions as any, roots: { query: 'Query' },
  }, profile);
  const twin = profileSchemaFromSDL(parseSchema(sdl), profile);
  expect(printSchema(owned)).toBe(printSchema(twin));
  expect(validateSchema(owned)).toEqual(validateSchema(twin));
});
