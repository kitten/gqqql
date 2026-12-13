// @ref LLP 0007#schema-model
import { expect, it } from 'vitest';
import { Kind, resolveFeatures } from '@gqqql/ast';
import { parseSchema, parseSchemaExtension } from '@gqqql/schema-parser';
import { extendSchema, profileSchemaFromOwnedConfig, profileSchemaFromSDL, schemaFromSDL } from './build';
import { printSchema } from './print';
import { validateSchema } from './validate';

it('takes ownership of config AST while keeping identical native schema behavior', () => {
  const document = parseSchema('type Root { value(arg: Int = 2): Int }');
  const config = { types: document.definitions as any, roots: { query: 'Root' } };
  const schema = profileSchemaFromOwnedConfig(config, resolveFeatures());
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
  profileSchemaFromOwnedConfig({ types: [type] }, resolveFeatures());
  expect(Object.isFrozen(type.fields)).toBe(true);
  expect(Object.isFrozen(literal)).toBe(true);
});

it.each([
  'type Query { n:Int } type Query {other:String}',
  'type Query { n:Int n:String }',
  'scalar String type Query {n:String}',
  'directive @x on FIELD_DEFINITION directive @x on FIELD_DEFINITION type Query {n:Int}',
])('preserves build and validation diagnostics for %s', (sdl) => {
  const document = parseSchema(sdl);
  const owned = profileSchemaFromOwnedConfig(
    { types: document.definitions as any },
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
  'directive @defer on FIELD type Query {n:Int}',
  'input Input @oneOf {n:Int} type Query {n:Int}',
  'enum E { V @oneOf } type Query {n:Int}',
  'scalar S @oneOf type Query {n:S}',
  'schema @stream {query:Query} type Query {n:Int}',
])('enforces disabled profile directives while consuming %s', (sdl) => {
  const document = parseSchema(sdl);
  expect(() => profileSchemaFromOwnedConfig(
    { types: document.definitions as any }, resolveFeatures({ oneOf: false }),
  )).toThrow('disabled');
});


it.each([
  ['type Query @oneOf {n(arg: Int @defer): Int @stream}', 'defer'],
  ['type Query @oneOf {n: Int @stream}', 'stream'],
  ['input I @oneOf {n: Int @defer} type Query {n:Int}', 'defer'],
  ['enum E @oneOf {V @stream} type Query {n:Int}', 'stream'],
  ['interface I @oneOf {n(a: Int @stream): Int @defer} type Query {n:Int}', 'stream'],
  ['directive @oneOf(a: Int @defer) on FIELD_DEFINITION type Query {n:Int}', 'oneOf'],
  ['type Query {n:Int} type Query @oneOf {n(a: Int @defer): Int @stream}', 'defer'],
  ['directive @x on FIELD_DEFINITION directive @x(a: Int @stream) on FIELD_DEFINITION type Query {n:Int}', 'stream'],
  ['schema @oneOf {query:Query} type Query {n(a: Int @stream): Int}', 'oneOf'],
])('retains children-first disabled-feature diagnostics for %s', (sdl, disabled) => {
  const profile = resolveFeatures({ oneOf: false });
  const message = 'The @' + disabled + ' directive is disabled.';
  expect(() => profileSchemaFromSDL(parseSchema(sdl), profile)).toThrow(message);
  expect(() => profileSchemaFromOwnedConfig({ types: parseSchema(sdl).definitions as any }, profile)).toThrow(message);
});
