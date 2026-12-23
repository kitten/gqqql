// @ref LLP 0007#builder-owned-configuration
import { Kind, type ConstValue, type InputValueDefinition } from '@gqqql/ast';
import { resolveFeatures } from '@gqqql/ast/internal';
import { parseSchema, parseSchemaExtension } from '@gqqql/schema-parser';
import { expect, it } from 'vitest';
import {
  extendSchema,
  finishBuilderSchema,
  profileSchemaFromSDL,
  schemaFromSDL,
  withSchemaProfile,
  withIncrementalDirectives,
  withoutIncrementalDirectives,
} from '../build';
import {
  createNativeInputTemplate,
  createNativeFieldTemplate,
  createNativeType,
  bindNativeField,
  bindNativeInput,
  createNativeTypeRef,
  profileSchemaFromNativeTypes,
  type NativeTypeRef,
  type NativeInputTemplate,
} from '../native';
import { schemaValidationRequired, markTypedSchema, type NamedType } from '../model';
import { schemaDefinition, declarationSites, schemaDocumentDefinitions } from '../definitions';

function nativeSchemaFixture(
  config: { roots: { query?: string }; description?: string },
  profile: Parameters<typeof profileSchemaFromNativeTypes>[1],
) {
  const types: NamedType[] = [];
  let current: Parameters<typeof createNativeType> | undefined;
  let fields: (ReturnType<typeof bindNativeField> | InputValueDefinition)[] = [];
  let index = new Map<string, ReturnType<typeof bindNativeField> | InputValueDefinition>();
  let args: Record<string, NativeInputTemplate> | undefined;
  const flush = () => {
    if (current) {
      types.push(
        createNativeType(current[0], current[1], current[2], current[3], fields, current[5], index),
      );
      current = undefined;
    }
  };
  return {
    beginType(
      kind: Parameters<typeof createNativeType>[0],
      name: string,
      description?: string,
      names: readonly string[] = [],
      oneOf = false,
    ) {
      flush();
      current = [kind, name, description, names, undefined, oneOf];
      fields = [];
      index = new Map();
    },
    argument(
      name: string,
      type: NativeTypeRef,
      value?: unknown,
      literal?: ConstValue,
      description?: string,
    ) {
      (args ??= {})[name] = createNativeInputTemplate({}, type, value, literal, description);
    },
    field(name: string, type: NativeTypeRef, description?: string, reason?: string) {
      if (!current) throw new TypeError('Expected object or interface');
      const nativeArguments: InputValueDefinition[] = [],
        argumentMap = new Map<string, InputValueDefinition>();
      if (args)
        for (const name of Object.keys(args)) {
          const input = bindNativeInput(name, args[name]);
          nativeArguments.push(input);
          argumentMap.set(name, input);
        }
      const field = bindNativeField(
        name,
        createNativeFieldTemplate({}, type, nativeArguments, argumentMap, description, reason),
      );
      fields.push(field);
      if (!index.has(name)) index.set(name, field);
      args = undefined;
    },
    inputField(
      name: string,
      type: NativeTypeRef,
      value?: unknown,
      literal?: ConstValue,
      description?: string,
    ) {
      const field = bindNativeInput(
        name,
        createNativeInputTemplate({}, type, value, literal, description),
      );
      if (current?.[5] && (field.type.kind === Kind.NonNullType || field.defaultValue !== null))
        throw new TypeError('OneOf fields must be nullable without defaults');
      fields.push(field);
      if (!index.has(name)) index.set(name, field);
    },
    finish() {
      flush();
      return profileSchemaFromNativeTypes({ ...config, types }, profile);
    },
  };
}

import { printSchema } from '../print';
import { validateSchema } from '../build';
import type { SchemaValidationRule } from '../validate';

const profile = resolveFeatures();
const int = createNativeTypeRef({}, Kind.NamedType, 'Int', 'scalar');
const string = createNativeTypeRef({}, Kind.NamedType, 'String', 'scalar');

it('creates readonly native type records without freezing seeds or products', () => {
  const owner = { marker: 'ref' };
  const named = createNativeTypeRef(owner, Kind.NamedType, 'Choice', 'enum');
  expect(named).toBe(owner);
  expect(named.marker).toBe(owner.marker);
  expect(Object.isFrozen(owner)).toBe(false);
  const listOwner: unknown[] = [named];
  const list = createNativeTypeRef(listOwner, Kind.ListType, named);
  expect(list).toBe(listOwner);
  const required = createNativeTypeRef({}, Kind.NonNullType, list);
  expect(required.nativeKind).toBe('enum');
  expect(required.nativeType).toEqual({
    kind: Kind.NonNullType,
    type: { kind: Kind.ListType, type: { kind: Kind.NamedType, name: 'Choice' } },
  });
  for (const value of [
    named,
    list,
    required,
    named.nativeType,
    list.nativeType,
    required.nativeType,
  ])
    expect(Object.isFrozen(value)).toBe(false);
  expect(Reflect.ownKeys(named.nativeType)).toEqual(['kind', 'name']);
  expect(() => createNativeTypeRef({}, Kind.NonNullType, required)).toThrow('already non-null');
});

it('stamps the transferred seed while leaving nested metadata and caller literals mutable', () => {
  const anchor = Symbol('builder owner'),
    metadataTag = Symbol('metadata');
  const metadata = { mutable: true };
  const seed = { marker: 'owned', [anchor]: undefined as unknown, [metadataTag]: metadata };
  const named = createNativeTypeRef(seed, Kind.NamedType, 'Safe', 'scalar', anchor);
  expect(named).toBe(seed);
  expect(named.nativeType).toEqual({ kind: Kind.NamedType, name: 'Safe' });
  expect(named[anchor]).toBe(named);
  expect(Object.isFrozen(seed)).toBe(false);
  expect(named[metadataTag]).toBe(metadata);
  expect(Object.isFrozen(metadata)).toBe(false);
  const wrapperSeed = { [anchor]: undefined as unknown };
  const wrapper = createNativeTypeRef(wrapperSeed, Kind.NonNullType, named, anchor);
  expect(wrapper).toBe(wrapperSeed);
  expect(wrapper[anchor]).toBe(wrapper);
  const inputSeed = { [metadataTag]: metadata };
  const input = createNativeInputTemplate(inputSeed, int, 1, undefined, undefined, anchor);
  expect(input).toBe(inputSeed);
  expect(Object.isFrozen(inputSeed)).toBe(false);
  const fieldSeed = { [metadataTag]: metadata };
  const n = bindNativeInput('n', input);
  const field = createNativeFieldTemplate(
    fieldSeed,
    int,
    [n],
    new Map([['n', n]]),
    undefined,
    undefined,
    anchor,
  );
  expect(field).toBe(fieldSeed);
  expect(Object.isFrozen(fieldSeed)).toBe(false);
  expect(Object.isFrozen(metadata)).toBe(false);
});

it('preserves source, printing, extensions, validation and schema-local indexes', () => {
  const sdl =
    '"schema" schema {query:Root} """root""" type Root {"""value""" value("""arg""" count:Int=2):Int @deprecated(reason:"old") node:Node} ' +
    'interface Node {id:ID!} type User implements Node {id:ID!} union Search=User enum Status {ACTIVE PAUSED} ' +
    'input Filter {status:Status=ACTIVE tags:[String!]!=["x"]} scalar JSON';
  const status = createNativeTypeRef({}, Kind.NamedType, 'Status', 'enum');
  const id = createNativeTypeRef({}, Kind.NamedType, 'ID', 'scalar');
  const requiredId = createNativeTypeRef({}, Kind.NonNullType, id);
  const node = createNativeTypeRef({}, Kind.NamedType, 'Node', 'interface');
  const names = ['Node'];
  const roots = { query: 'Root' };
  const build = () => {
    const writer = nativeSchemaFixture({ roots, description: 'schema' }, profile);
    writer.beginType(Kind.ObjectType, 'Root', 'root');
    writer.argument('count', int, 2, undefined, 'arg');
    writer.field('value', int, 'value', 'old');
    writer.field('node', node);
    writer.beginType(Kind.InterfaceType, 'Node');
    writer.field('id', requiredId);
    writer.beginType(Kind.ObjectType, 'User', undefined, names);
    writer.field('id', requiredId);
    writer.beginType(Kind.UnionType, 'Search', undefined, ['User']);
    writer.beginType(Kind.EnumType, 'Status', undefined, ['ACTIVE', 'PAUSED']);
    writer.beginType(Kind.InputObjectType, 'Filter');
    writer.inputField('status', status, 'ACTIVE');
    const tags = createNativeTypeRef(
      {},
      Kind.NonNullType,
      createNativeTypeRef({}, Kind.ListType, createNativeTypeRef({}, Kind.NonNullType, string)),
    );
    writer.inputField('tags', tags, ['x']);
    writer.beginType(Kind.ScalarType, 'JSON');
    return writer.finish();
  };
  const generated = build(),
    second = build();
  const twin = profileSchemaFromSDL(parseSchema(sdl), profile);
  expect(printSchema(generated)).toBe(printSchema(twin));
  expect(validateSchema(generated)).toEqual(validateSchema(twin));
  const root = schemaDefinition(generated)!;
  expect(root.description).toMatchObject({ block: false });
  expect(schemaDocumentDefinitions(generated)[0].description).toMatchObject({ block: true });
  expect(Object.isFrozen(roots)).toBe(false);
  expect(Object.isFrozen(names)).toBe(false);
  expect(generated.roots).toBe(roots);
  for (const key of ['types', 'directives', 'possibleTypes', 'interfaceImplementations'] as const)
    expect(generated[key]).not.toBe(second[key]);
  const extension = parseSchemaExtension('extend type User {name:String}');
  expect(printSchema(extendSchema(generated, extension))).toBe(
    printSchema(extendSchema(twin, extension)),
  );
  expect(generated).not.toHaveProperty('source');
  expect(generated).not.toHaveProperty('document');
  expect(
    schemaDocumentDefinitions(generated).find(
      node => node.kind === Kind.ObjectType && node.name === 'User',
    ),
  ).toBe(generated.types.get('User'));
});

it('borrows a readonly literal AST without walking its metadata or freezing caller records', () => {
  let reads = 0;
  const child = { mutable: true },
    fn = () => 1;
  const literal = {
    kind: Kind.String,
    get value() {
      reads++;
      return 'x';
    },
    block: false,
    metadata: { child, fn },
    ['__proto__']: { child },
  } as const;
  const writer = nativeSchemaFixture({ roots: { query: 'Query' } }, profile);
  writer.beginType(Kind.ObjectType, 'Query');
  writer.argument('value', string, undefined, literal);
  writer.field('value', int);
  const schema = writer.finish();
  expect(reads).toBe(0);
  const root = schema.types.get('Query')!;
  if (root.kind !== Kind.ObjectType) throw new Error('Expected Query.');
  expect(root.fields[0].arguments[0].defaultValue).toBe(literal);
  expect(Object.isFrozen(literal)).toBe(false);
  expect(Object.isFrozen(literal.metadata)).toBe(false);
  expect(Object.isFrozen(child)).toBe(false);
  expect(Object.isFrozen(fn)).toBe(false);
  expect(reads).toBe(0);
});

it('keeps disabled feature checks until assembly and checks duplicate owners before discarding them', () => {
  const writer = nativeSchemaFixture(
    { roots: { query: 'Query' } },
    resolveFeatures({ oneOf: false }),
  );
  writer.beginType(Kind.ObjectType, 'Query');
  writer.field('value', int);
  writer.beginType(Kind.InputObjectType, 'Choice');
  writer.inputField('n', int);
  writer.beginType(Kind.InputObjectType, 'Choice', undefined, [], true);
  writer.inputField('other', int);
  expect(() => writer.finish()).toThrow('The @oneOf directive is disabled.');
});

it('preserves duplicate/reserved/reference/root diagnostics through the shared assembly', () => {
  const writer = nativeSchemaFixture({ roots: { query: 'Missing' } }, profile);
  writer.beginType(Kind.ObjectType, 'Query');
  writer.field('value', createNativeTypeRef({}, Kind.NamedType, 'Unknown', 'scalar'));
  writer.field('value', int);
  writer.beginType(Kind.ObjectType, 'Query');
  writer.field('other', string);
  writer.beginType(Kind.ScalarType, 'String');
  const generated = writer.finish();
  const twin = schemaFromSDL(
    parseSchema(
      'schema {query:Missing} type Query {value:Unknown value:Int} type Query {other:String} scalar String',
    ),
  );
  expect(generated.buildErrors).toEqual(twin.buildErrors);
  expect(validateSchema(generated)).toEqual(validateSchema(twin));
  expect(printSchema(generated)).toBe(printSchema(twin));
  expect(schemaDocumentDefinitions(generated)).toHaveLength(2);
});

it('transfers owned argument arrays and keeps native model records plain', () => {
  const input = bindNativeInput('arg', createNativeInputTemplate({}, int, 1));
  const args = [input],
    map = new Map([['arg', input]]);
  const template = createNativeFieldTemplate({}, int, args, map);
  expect(template.nativeArguments).toBe(args);
  expect(Object.isFrozen(args)).toBe(false);
  expect(template.argumentMap.get('arg')).toBe(input);
  expect(template.argumentMap).toBe(map);
  const field = bindNativeField('value', template);
  const produced = createNativeType(Kind.ObjectType, 'Query', undefined, [], [field]);
  expect(
    produced.kind === Kind.ObjectType && produced.fields[0].argumentMap.get('arg')?.defaultValue,
  ).toEqual({ kind: Kind.Int, value: '1' });
  expect(Object.getOwnPropertySymbols(produced)).toEqual([]);
  expect(Object.getOwnPropertySymbols(field)).toEqual([]);
});

it.each([
  [1, { kind: Kind.Int, value: '1' }, 'Choose default'],
  [null, undefined, 'Non-null default cannot be null'],
])('keeps default diagnostics for %j and %j', (value, literal, error) => {
  const writer = nativeSchemaFixture({ roots: {} }, profile);
  writer.beginType(Kind.InputObjectType, 'Input');
  expect(() =>
    writer.inputField(
      'n',
      createNativeTypeRef({}, Kind.NonNullType, int),
      value,
      literal as ConstValue,
    ),
  ).toThrow(error);
});

it('rejects borrowed mutable descriptions without freezing them', () => {
  const description = { text: 'bad' };
  expect(() => createNativeType(Kind.ObjectType, 'Query', description as any)).toThrow(
    'Description must be a string',
  );
  expect(Object.isFrozen(description)).toBe(false);
});

it.each([-2_147_483_648, 2_147_483_647])(
  'accepts the GraphQL Int boundary %s without full schema validation',
  value => {
    expect(createNativeInputTemplate({}, int, value).nativeDefaultValue).toEqual({
      kind: Kind.Int,
      value: String(value),
    });
  },
);

it.each([-2_147_483_649, 2_147_483_648])(
  'rejects the out-of-range GraphQL Int default %s during construction',
  value => {
    expect(() => createNativeInputTemplate({}, int, value)).toThrow('Expected numeric constant');
  },
);

it('validates native definitions and profile variants without materializing AST source', () => {
  const native = createNativeType(
    Kind.ObjectType,
    'Query',
    undefined,
    [],
    [bindNativeField('value', createNativeFieldTemplate({}, int))],
  );
  const schema = profileSchemaFromNativeTypes(
    { roots: { query: 'Query' }, types: [native] },
    resolveFeatures({ incrementalDelivery: true }),
  );
  const twin = profileSchemaFromSDL(
    parseSchema('type Query {value:Int}'),
    resolveFeatures({ incrementalDelivery: true }),
  );
  const guarded = new Proxy(schema, {
    get(target, key, receiver) {
      if (key === 'source' || key === 'document') throw new Error('AST materialized');
      return Reflect.get(target, key, receiver);
    },
  });
  expect(validateSchema(guarded)).toEqual(validateSchema(twin));
  expect(validateSchema(guarded, ['typeNameReserved'])).toEqual(
    validateSchema(twin, ['typeNameReserved']),
  );
  expect(printSchema(guarded)).toBe(printSchema(twin));
  for (const variant of [
    withSchemaProfile(guarded, resolveFeatures({ incrementalDelivery: true })),
    withIncrementalDirectives(guarded),
    withoutIncrementalDirectives(guarded),
  ])
    expect(validateSchema(variant)).toEqual([]);
  expect(printSchema(schema)).toBe(printSchema(twin));
});

it('skips full schema rules only for explicitly type-checked native schemas', () => {
  const field = bindNativeField(
    'value',
    createNativeFieldTemplate({}, createNativeTypeRef({}, Kind.NamedType, 'Missing', 'scalar')),
  );
  const native = createNativeType(Kind.ObjectType, 'Query', undefined, [], [field]);
  const config = { roots: { query: 'Query' }, types: [native] };
  const structural = profileSchemaFromNativeTypes(config, profile);
  const typed = markTypedSchema(profileSchemaFromNativeTypes(config, profile));
  expect(schemaValidationRequired(structural)).toBe(true);
  expect(validateSchema(structural).length).toBeGreaterThan(0);
  expect(schemaValidationRequired(typed)).toBe(false);
  expect(validateSchema(typed)).toEqual([]);
  expect(validateSchema(typed, ['fieldOutputType'])).toEqual([]);
  const variant = withSchemaProfile(typed, resolveFeatures({ fragmentArguments: true }));
  expect(() => withSchemaProfile(typed, resolveFeatures({ oneOf: false }))).toThrow(
    'different feature profile',
  );
  expect(() => withSchemaProfile(typed, resolveFeatures({ incrementalDelivery: true }))).toThrow(
    'different feature profile',
  );
  expect(schemaValidationRequired(withSchemaProfile({ ...typed }, profile))).toBe(true);
  expect(schemaValidationRequired(variant)).toBe(false);
  expect(validateSchema(variant)).toEqual([]);
  const extended = extendSchema(typed, parseSchemaExtension('extend type Query {other:Missing}'));
  expect(schemaValidationRequired(extended)).toBe(true);
  expect(validateSchema(extended).length).toBeGreaterThan(0);
  const sdl = schemaFromSDL(parseSchema('type Query {value:Missing}'));
  expect(schemaValidationRequired(sdl)).toBe(true);
  expect(validateSchema(sdl)).toEqual(validateSchema(structural));
});

it('does not transfer typed provenance through an arbitrary shallow schema copy', () => {
  const native = createNativeType(
    Kind.ObjectType,
    'Query',
    undefined,
    [],
    [bindNativeField('value', createNativeFieldTemplate({}, int))],
  );
  const typed = markTypedSchema(
    profileSchemaFromNativeTypes({ types: [native], roots: { query: 'Query' } }, profile),
  );
  expect(schemaValidationRequired({ ...typed })).toBe(true);
});

it('extends a proven native object with borrowed leaf fields and checks only the affected facts', () => {
  const native = createNativeType(
    Kind.ObjectType,
    'Query',
    undefined,
    [],
    [bindNativeField('value', createNativeFieldTemplate({}, int))],
  );
  const base = markTypedSchema(
    profileSchemaFromNativeTypes({ types: [native], roots: { query: 'Query' } }, profile),
  );
  const extension = parseSchemaExtension('extend type Query {other(count:Int=2):String}');
  const result = extendSchema(base, extension);
  expect(schemaValidationRequired(result)).toBe(false);
  expect(validateSchema(result)).toEqual([]);
  expect(result).not.toHaveProperty('source');
  expect(result).not.toHaveProperty('document');
  expect([...declarationSites(result)]).toContain(extension.definitions[0]);
  expect(result.directives).toBe(base.directives);
  const original = base.types.get('Query');
  expect(original?.kind === Kind.ObjectType && original.fields).toHaveLength(1);
  const query = result.types.get('Query');
  if (query?.kind !== Kind.ObjectType || extension.definitions[0].kind !== Kind.ObjectType)
    throw new Error('Expected Query.');
  expect(query.fields[1].arguments).toBe(extension.definitions[0].fields[0].arguments);
  expect(Object.isFrozen(extension.definitions[0])).toBe(false);
  const twin = extendSchema(schemaFromSDL(parseSchema('type Query {value:Int}')), extension);
  expect(printSchema(result)).toBe(printSchema(twin));
});

it.each([
  'extend type Query {value:String}',
  'extend type Query {other:Missing}',
  'extend type Query {other(arg:Missing):Int}',
  'extend type Query {other(arg:Int="bad"):Int}',
])('leaves invalid native extensions unproven with full diagnostics: %s', sdl => {
  const native = createNativeType(
    Kind.ObjectType,
    'Query',
    undefined,
    [],
    [bindNativeField('value', createNativeFieldTemplate({}, int))],
  );
  const base = markTypedSchema(
    profileSchemaFromNativeTypes({ types: [native], roots: { query: 'Query' } }, profile),
  );
  const extension = parseSchemaExtension(sdl);
  const result = extendSchema(base, extension);
  const twin = extendSchema(schemaFromSDL(parseSchema('type Query {value:Int}')), extension);
  expect(schemaValidationRequired(result)).toBe(true);
  expect(validateSchema(result)).toEqual(validateSchema(twin));
  expect(validateSchema(result).length).toBeGreaterThan(0);
  expect([...declarationSites(result)]).toContain(extension.definitions[0]);
  expect(Object.isFrozen(extension.definitions[0])).toBe(false);
});

it('full-validates complex native extensions and preserves their borrowed extension facts', () => {
  const native = createNativeType(
    Kind.ObjectType,
    'Root',
    undefined,
    [],
    [bindNativeField('value', createNativeFieldTemplate({}, int))],
  );
  const base = markTypedSchema(
    profileSchemaFromNativeTypes({ types: [native], roots: { query: 'Root' } }, profile),
  );
  const extension = parseSchemaExtension(
    'directive @tag on OBJECT extend type Root @tag {other:Int}',
  );
  const result = extendSchema(base, extension);
  expect(schemaValidationRequired(result)).toBe(false);
  expect(validateSchema(result)).toEqual([]);
  expect(result).not.toHaveProperty('source');
  expect(result).not.toHaveProperty('document');
  const [tag] = extension.definitions;
  if (tag.kind !== Kind.DirectiveDefinition) throw new Error('Expected @tag');
  expect(result.directives.get('tag')?.arguments).toBe(tag.arguments);
  expect([...declarationSites(result)]).toContain(extension.definitions[1]);
  const next = parseSchemaExtension('extend type Root {third:String}');
  const repeated = extendSchema(result, next);
  for (const node of [extension.definitions[1], ...next.definitions])
    expect([...declarationSites(repeated)]).toContain(node);
  const twin = extendSchema(
    schemaFromSDL(parseSchema('schema {query:Root} type Root {value:Int}')),
    extension,
  );
  expect(printSchema(result)).toBe(printSchema(twin));
});

it('retains custom directive definitions and applications across simple and complex native extensions', () => {
  const native = createNativeType(
    Kind.ObjectType,
    'Query',
    undefined,
    [],
    [bindNativeField('value', createNativeFieldTemplate({}, int))],
  );
  const base = markTypedSchema(
    profileSchemaFromNativeTypes({ types: [native], roots: { query: 'Query' } }, profile),
  );
  const tagged = parseSchemaExtension(
    'directive @tag(label:String="kept") on OBJECT | FIELD_DEFINITION extend type Query @tag',
  );
  const first = extendSchema(base, tagged);
  const simple = parseSchemaExtension('extend type Query {other:Int}');
  const second = extendSchema(first, simple);
  expect(second.directives.get('tag')).toBe(first.directives.get('tag'));
  const before = first.types.get('Query'),
    after = second.types.get('Query');
  if (before?.kind !== Kind.ObjectType || after?.kind !== Kind.ObjectType)
    throw new Error('Expected Query.');
  expect(after.directives).toBe(before.directives);
  expect(after.directives[0]).toBe(tagged.definitions[1].directives[0]);
  expect(second).not.toHaveProperty('source');
  expect(second).not.toHaveProperty('document');
  expect(schemaValidationRequired(second)).toBe(false);
  expect([...declarationSites(second)]).toContain(simple.definitions[0]);
  const complex = parseSchemaExtension('extend type Query {third:Int @tag}');
  const third = extendSchema(second, complex);
  expect(schemaValidationRequired(third)).toBe(false);
  expect(validateSchema(third)).toEqual([]);
  for (const node of [tagged.definitions[1], ...simple.definitions, ...complex.definitions])
    expect([...declarationSites(third)]).toContain(node);
  expect(Object.isFrozen(tagged.definitions[0])).toBe(false);
  expect(Object.isFrozen(complex.definitions[0])).toBe(false);
  const twin = extendSchema(
    extendSchema(
      extendSchema(schemaFromSDL(parseSchema('type Query {value:Int}')), tagged),
      simple,
    ),
    complex,
  );
  expect(printSchema(third)).toBe(printSchema(twin));
});

it('rejects repeated nonrepeatable directives on an implicitly extended builtin scalar', () => {
  const native = createNativeType(
    Kind.ObjectType,
    'Query',
    undefined,
    [],
    [bindNativeField('value', createNativeFieldTemplate({}, int))],
  );
  const base = markTypedSchema(
    profileSchemaFromNativeTypes({ types: [native], roots: { query: 'Query' } }, profile),
  );
  const tagged = parseSchemaExtension('directive @tag on SCALAR extend scalar Int @tag');
  const first = extendSchema(base, tagged);
  expect(schemaValidationRequired(first)).toBe(false);
  expect(first.types.get('Int')?.directives[0]).toBe(tagged.definitions[1].directives[0]);
  const repeated = parseSchemaExtension('extend scalar Int @tag');
  const result = extendSchema(first, repeated);
  const twin = extendSchema(
    extendSchema(schemaFromSDL(parseSchema('type Query {value:Int}')), tagged),
    repeated,
  );
  expect(schemaValidationRequired(result)).toBe(true);
  expect(validateSchema(result)).toEqual(validateSchema(twin));
  expect(validateSchema(result)).toContainEqual(
    expect.objectContaining({ code: 'extensionDirectivesNotReapplied', coordinate: 'Int' }),
  );
  expect(result).not.toHaveProperty('source');
  expect(result).not.toHaveProperty('document');
  for (const node of [tagged.definitions[1], ...repeated.definitions])
    expect([...declarationSites(result)]).toContain(node);
  expect(Object.isFrozen(tagged.definitions[1])).toBe(false);
  expect(Object.isFrozen(repeated.definitions[0])).toBe(false);
  expect(first.types.get('Int')?.directives).toHaveLength(1);
});

it('retains repeatable builtin scalar applications by reference across native extensions', () => {
  const native = createNativeType(
    Kind.ObjectType,
    'Query',
    undefined,
    [],
    [bindNativeField('value', createNativeFieldTemplate({}, int))],
  );
  const base = markTypedSchema(
    profileSchemaFromNativeTypes({ types: [native], roots: { query: 'Query' } }, profile),
  );
  const tagged = parseSchemaExtension('directive @tag repeatable on SCALAR extend scalar Int @tag');
  const repeated = parseSchemaExtension('extend scalar Int @tag');
  const result = extendSchema(extendSchema(base, tagged), repeated);
  expect(schemaValidationRequired(result)).toBe(false);
  expect(result.types.get('Int')?.directives).toEqual([
    tagged.definitions[1].directives[0],
    repeated.definitions[0].directives[0],
  ]);
  expect(result.types.get('Int')?.directives[0]).toBe(tagged.definitions[1].directives[0]);
  expect(result.types.get('Int')?.directives[1]).toBe(repeated.definitions[0].directives[0]);
  expect(result).not.toHaveProperty('source');
  expect(result).not.toHaveProperty('document');
  const twin = extendSchema(
    extendSchema(schemaFromSDL(parseSchema('type Query {value:Int}')), tagged),
    repeated,
  );
  expect(printSchema(result)).toBe(printSchema(twin));
});

it('preserves previous applications when extending an implicit builtin directive again', () => {
  const native = createNativeType(
    Kind.ObjectType,
    'Query',
    undefined,
    [],
    [bindNativeField('value', createNativeFieldTemplate({}, int))],
  );
  const base = markTypedSchema(
    profileSchemaFromNativeTypes({ types: [native], roots: { query: 'Query' } }, profile),
  );
  const tagged = parseSchemaExtension(
    'directive @tag on DIRECTIVE_DEFINITION extend directive @skip @tag',
  );
  const first = extendSchema(base, tagged);
  const repeated = parseSchemaExtension('extend directive @skip @tag');
  const result = extendSchema(first, repeated);
  expect(first.directives.get('skip')?.directives[0]).toBe(tagged.definitions[1].directives[0]);
  expect(schemaValidationRequired(result)).toBe(true);
  expect(validateSchema(result)).toContainEqual(
    expect.objectContaining({ code: 'directiveExtensionNotReapplied', coordinate: '@skip' }),
  );
  const twin = extendSchema(
    extendSchema(schemaFromSDL(parseSchema('type Query {value:Int}')), tagged),
    repeated,
  );
  expect(validateSchema(result)).toEqual(validateSchema(twin));
  expect(first.directives.get('skip')?.directives).toHaveLength(1);
});

it('full-validates the current graph after a typed schema spread replaces its types', () => {
  const field = bindNativeField('value', createNativeFieldTemplate({}, int));
  const query = createNativeType(Kind.ObjectType, 'Query', undefined, [], [field]);
  const base = markTypedSchema(
    profileSchemaFromNativeTypes({ types: [query], roots: { query: 'Query' } }, profile),
  );
  if (query.kind !== Kind.ObjectType) throw new Error('Expected Query.');
  const replacement: NamedType = { ...query, fields: [field, field] };
  const types = new Map(base.types);
  types.set('Query', replacement);
  const copied = { ...base, types };
  expect(schemaValidationRequired(copied)).toBe(true);
  expect(validateSchema(copied).some(error => error.code === 'fieldNamesUnique')).toBe(true);
  expect(
    schemaDocumentDefinitions(copied).find(
      node => node.kind === Kind.ObjectType && node.name === 'Query',
    ),
  ).toBe(replacement);
  const builtin = base.types.get('__Schema');
  if (builtin?.kind !== Kind.ObjectType) throw new Error('Expected introspection type.');
  const rogue: NamedType = { ...builtin, fields: [field] };
  const overridden = new Map(base.types);
  overridden.set('__Schema', rogue);
  const reservedErrors = validateSchema({ ...base, types: overridden }).filter(
    error => error.code === 'typeNameReserved',
  );
  expect(reservedErrors.map(error => error.coordinate)).toEqual(['__Schema']);
});

it('preserves explicit caller error paths and locations during extension admission', () => {
  const query = createNativeType(
    Kind.ObjectType,
    'Query',
    undefined,
    [],
    [bindNativeField('value', createNativeFieldTemplate({}, int))],
  );
  const base = markTypedSchema(
    profileSchemaFromNativeTypes({ types: [query], roots: { query: 'Query' } }, profile),
  );
  const extension = parseSchemaExtension('extend type Query {other(arg:Int=1):Int}');
  const node = extension.definitions[0];
  if (node.kind !== Kind.ObjectType) throw new Error('Expected extension.');
  const cause = Object.assign(new Error('literal getter failed'), {
    path: ['explicit'],
    locations: [{ line: 3, column: 4 }],
  });
  Object.defineProperty(node.fields[0].arguments[0].defaultValue!, 'kind', {
    get() {
      throw cause;
    },
  });
  let thrown: unknown;
  try {
    extendSchema(base, extension);
  } catch (error) {
    thrown = error;
  }
  expect(thrown).toBe(cause);
  expect(thrown).toMatchObject({ path: ['explicit'], locations: [{ line: 3, column: 4 }] });
});

it('full-validates replaced directive facts after a shallow native schema copy', () => {
  const query = createNativeType(
    Kind.ObjectType,
    'Query',
    undefined,
    [],
    [bindNativeField('value', createNativeFieldTemplate({}, int))],
  );
  const base = markTypedSchema(
    profileSchemaFromNativeTypes({ types: [query], roots: { query: 'Query' } }, profile),
  );
  const builtin = base.directives.get('include')!;
  const argument = bindNativeInput('__bad', createNativeInputTemplate({}, int));
  const custom = {
    ...builtin,
    name: 'custom',
    builtin: false,
    arguments: [argument],
    argumentMap: new Map([['__bad', argument]]),
  };
  const directives = new Map(base.directives);
  directives.set('custom', custom);
  const copied = { ...base, directives };
  expect(schemaValidationRequired(copied)).toBe(true);
  expect([...declarationSites(copied)]).toContain(custom);
  expect(validateSchema(copied).some(error => error.coordinate?.includes('__bad'))).toBe(true);
});

it('keeps native roots explicit through fallback, schema extensions and later field additions', () => {
  const root = createNativeType(
    Kind.ObjectType,
    'Root',
    undefined,
    [],
    [bindNativeField('value', createNativeFieldTemplate({}, int))],
  );
  const base = markTypedSchema(
    profileSchemaFromNativeTypes(
      { types: [root], roots: { query: 'Root' }, description: 'Test' },
      profile,
    ),
  );
  const mutation = extendSchema(base, parseSchemaExtension('type Mutation { write: Boolean }'));
  expect(mutation.roots).toEqual({ query: 'Root' });
  expect(mutation.description).toBe('Test');
  expect([...declarationSites(mutation)].some(node => node.kind === Kind.Schema)).toBe(false);
  const child = extendSchema(
    mutation,
    parseSchemaExtension('extend schema { mutation: Mutation }'),
  );
  const next = extendSchema(child, parseSchemaExtension('extend type Root { next: String }'));
  expect(next.roots).toEqual({ query: 'Root', mutation: 'Mutation' });
  expect(next.description).toBe('Test');
  expect(next).not.toHaveProperty('source');
  expect(next).not.toHaveProperty('document');
  expect(schemaValidationRequired(next)).toBe(false);
  expect(schemaFromSDL(parseSchema(printSchema(next))).roots).toEqual(next.roots);
  expect(
    validateSchema(extendSchema(mutation, parseSchemaExtension('schema { query: Root }'))),
  ).toContainEqual(expect.objectContaining({ code: 'schemaDefinitionUnique' }));
});

it('treats built-ins supplied to structural native construction as declarations', () => {
  const donor = schemaFromSDL(parseSchema('type Query { q: Int }'));
  const schema = profileSchemaFromNativeTypes(
    {
      roots: donor.roots,
      types: [donor.types.get('Query')!, donor.types.get('Int')!, donor.types.get('__Type')!],
    },
    profile,
  );
  for (const graph of [
    schema,
    extendSchema(schema, parseSchemaExtension('extend type Query { more: Int }')),
  ]) {
    const reserved = validateSchema(graph, ['typeNameNotBuiltin']).map(issue => issue.coordinate);
    expect(reserved).toEqual(['Int', '__Type']);
  }
});

it.each(['defer', 'stream'])(
  'drops proof when removing an authored @%s used by the graph',
  name => {
    const query = createNativeType(
      Kind.ObjectType,
      'Query',
      undefined,
      [],
      [bindNativeField('x', createNativeFieldTemplate({}, int))],
    );
    const base = markTypedSchema(
      profileSchemaFromNativeTypes(
        { types: [query], roots: { query: 'Query' } },
        resolveFeatures({ incrementalDelivery: true }),
      ),
    );
    expect(schemaValidationRequired(withoutIncrementalDirectives(base))).toBe(false);
    const extended = extendSchema(
      base,
      parseSchemaExtension(
        'directive @' +
          name +
          ' on FIELD_DEFINITION extend type Query { field: Int @' +
          name +
          ' }',
      ),
    );
    expect(schemaValidationRequired(extended)).toBe(false);
    const ordinary = withoutIncrementalDirectives(extended);
    expect(schemaValidationRequired(ordinary)).toBe(true);
    expect(validateSchema(ordinary)).toContainEqual(
      expect.objectContaining({ code: 'directivesDefined', coordinate: 'Query.field' }),
    );
    expect(validateSchema(extended)).toEqual([]);
  },
);

it('validates applications carried by transplanted implicit scalars and directives', () => {
  const query = createNativeType(
    Kind.ObjectType,
    'Query',
    undefined,
    [],
    [bindNativeField('x', createNativeFieldTemplate({}, int))],
  );
  const base = markTypedSchema(
    profileSchemaFromNativeTypes({ types: [query], roots: { query: 'Query' } }, profile),
  );
  const donor = schemaFromSDL(
    parseSchemaExtension(`
    type Query { q: Int }
    extend directive @skip @missing
    extend scalar Int @absent
    extend scalar Int @another
  `),
  );
  const copy = {
    ...base,
    types: new Map(base.types).set('Int', donor.types.get('Int')!),
    directives: new Map(base.directives).set('skip', donor.directives.get('skip')!),
  };
  for (const graph of [
    copy,
    extendSchema(copy, parseSchemaExtension('extend type Query { y: Int }')),
  ]) {
    expect(schemaValidationRequired(graph)).toBe(true);
    expect(
      validateSchema(graph, ['directivesDefined'])
        .map(issue => issue.coordinate)
        .sort(),
    ).toEqual(['@skip', 'Int', 'Int']);
    expect(printSchema(graph)).toContain('extend directive @skip @missing');
    expect(printSchema(graph).match(/extend scalar Int/g)).toHaveLength(2);
  }
  expect(validateSchema(base)).toEqual([]);
});

it('derives structural native indexes from visible fields and checks nested profile constraints', () => {
  const donor = schemaFromSDL(parseSchema('type Query { a: Int b: Int @stream }'));
  const query = donor.types.get('Query');
  if (query?.kind !== Kind.ObjectType) throw new Error('Expected Query');
  const config = { roots: donor.roots, types: [query] };
  expect(() => profileSchemaFromNativeTypes(config, profile)).toThrow(/@stream.*disabled/);
  const graph = profileSchemaFromNativeTypes(
    {
      ...config,
      types: [
        {
          ...query,
          fields: [query.fields[0]],
          get extension(): never {
            throw new Error('Read extension');
          },
        },
      ],
    },
    profile,
  );
  const rebuilt = graph.types.get('Query');
  expect(rebuilt?.kind === Kind.ObjectType && [...rebuilt.fieldMap.keys()]).toEqual(['a']);
  expect(schemaValidationRequired(graph)).toBe(true);
});

function nativeQuery() {
  const query = createNativeType(
    Kind.ObjectType,
    'Query',
    undefined,
    [],
    [bindNativeField('x', createNativeFieldTemplate({}, int))],
  );
  return finishBuilderSchema(
    new Map([['Query', query]]),
    { query: 'Query' },
    profile,
    null,
    undefined,
  );
}

it('retains unresolved extension history through unrelated edits and proves a repaired native graph', () => {
  const native = nativeQuery();
  const missing = parseSchemaExtension('extend type Missing { f: Int }');
  const edit = parseSchemaExtension('extend type Query { u: Int }');
  const repair = parseSchemaExtension('type Missing { x: Int }');
  for (const base of [schemaFromSDL(parseSchema('type Query { x: Int }')), native]) {
    const invalid = extendSchema(base, missing);
    const edited = extendSchema(invalid, edit);
    for (const graph of [invalid, edited]) {
      expect(validateSchema(graph).map(error => error.code)).toEqual(['extensionTargetDefined']);
      expect(schemaValidationRequired(graph)).toBe(true);
      const result = extendSchema(graph, repair);
      const target = result.types.get('Missing');
      expect(target?.kind === Kind.ObjectType && target.fields.map(field => field.name)).toEqual([
        'x',
        'f',
      ]);
      expect(validateSchema(result)).toEqual([]);
      expect(schemaValidationRequired(result)).toBe(base !== native);
      expect(result.source === undefined).toBe(base === native);
      expect(validateSchema(graph)).toEqual(validateSchema(invalid));
    }
  }
});

it('reserves a whole batch and reuses untouched owners while replacing every membership of a changed object', () => {
  const start = nativeQuery();
  const first =
    'extend type P { next: P } interface Node { id: ID! } type P { id: ID! } ' +
    'union Search = P enum E { A } type Spare { v: Int } input Old { v: Int }';
  const second =
    'extend type P implements Node { key: E } extend enum E { B } extend union Search = Query ' +
    'extend type Query { search(filter: New = {old:{}}): Search } input New { old: Old! }';
  const base = extendSchema(start, parseSchemaExtension(first));
  const child = extendSchema(base, parseSchemaExtension(second));
  const sibling = extendSchema(base, parseSchemaExtension('extend type P { label: String }'));
  const once = extendSchema(start, parseSchemaExtension(first + ' ' + second));
  const full = schemaFromSDL(
    parseSchemaExtension('schema { query: Query } type Query { x: Int } ' + first + ' ' + second),
  );
  expect(validateSchema(full)).toEqual([]);
  for (const graph of [child, once]) {
    expect(schemaValidationRequired(graph)).toBe(false);
    expect(printSchema(graph)).toBe(printSchema(full));
    expect(graph).not.toHaveProperty('source');
    const p = graph.types.get('P');
    expect(graph.possibleTypes.get('Node')?.[0]).toBe(p);
    expect(graph.interfaceImplementations.get('Node')?.[0]).toBe(p);
    expect(graph.possibleTypes.get('Search')?.[0]).toBe(p);
    expect(graph.possibleTypes.get('Search')?.[1]).toBe(graph.types.get('Query'));
    expect(graph.possibleTypes.get('P')?.[0]).toBe(p);
    const e = graph.types.get('E');
    expect(e?.kind === Kind.EnumType && e.valueMap.get('B')).toBeTruthy();
  }
  expect(child.types.get('Spare')).toBe(base.types.get('Spare'));
  expect(child.types.get('Node')).toBe(base.types.get('Node'));
  expect(child.directives).toBe(start.directives);
  expect(base.possibleTypes.get('Search')).toEqual([base.types.get('P')]);
  expect(printSchema(sibling)).not.toContain('key: E');
  expect(printSchema(child)).not.toContain('label: String');
  expect(
    validateSchema(extendSchema(child, parseSchemaExtension('extend type P { next: P }')))[0]?.code,
  ).toBe('extensionItemsNew');
});

it.each([
  'extend type Query implements N interface N { y: Int }',
  'interface N { x: String } extend type Query implements N',
  'interface N { x: Int } extend type Query implements N extend type Query implements N',
  'extend type Query { self(k: I = {}): Query } input I { n: Int! }',
  'input Loop { next: Loop! }',
  'input Loop { next: Loop = {} }',
  'type A { y: Int y: Int }',
  'extend type Query { y(__arg: Int): Int }',
  'enum E { A } extend enum E { __B }',
  'union U = Query extend union U = Int',
  'type __System { x: Int }',
  'type Query { z: Int }',
])('checks native additions against the full reference for %s', text => {
  const result = extendSchema(nativeQuery(), parseSchemaExtension(text));
  const full = schemaFromSDL(
    parseSchemaExtension('schema { query: Query } type Query { x: Int } ' + text),
  );
  expect(validateSchema(full).length).toBeGreaterThan(0);
  expect(validateSchema(result)).toEqual(validateSchema(full));
  expect(schemaValidationRequired(result)).toBe(true);
  const rule = validateSchema(full)[0].code as SchemaValidationRule;
  expect(validateSchema(result, [rule])).toEqual(validateSchema(full, [rule]));
});

it('does not restore native proof through a structural copy of an invalid descendant', () => {
  const invalid = extendSchema(nativeQuery(), parseSchemaExtension('extend type Query { y: Y }'));
  const repair = parseSchemaExtension('type Y { x: Int }');
  const copied = extendSchema({ ...invalid }, repair);
  expect(validateSchema(copied)).toEqual([]);
  expect(schemaValidationRequired(copied)).toBe(true);
  expect(schemaValidationRequired(extendSchema(invalid, repair))).toBe(false);
});

it.each([
  ['enum E { A }', 'extend enum E { A B B }'],
  ['union U = Query', 'extend union U = Query | P | P'],
])(
  'checks members by kind even when a structural %s carries unrelated fields',
  (definition, clause) => {
    const initial = parseSchemaExtension('type P { x: Int } ' + definition);
    const document = parseSchemaExtension(clause);
    const extension = {
      ...document,
      definitions: document.definitions.map(node => ({ ...node, fields: [] })),
    };
    for (const start of [nativeQuery(), schemaFromSDL(parseSchema('type Query { x: Int }'))]) {
      const base = extendSchema(start, initial);
      const result = extendSchema(base, extension);
      expect(validateSchema(result).map(error => error.code)).toEqual([
        'extensionItemsUnique',
        'extensionItemsNew',
      ]);
      if (definition.startsWith('enum'))
        expect(result.types.get('E')).toMatchObject({ values: [{ name: 'A' }, { name: 'B' }] });
      else expect(result.types.get('U')).toMatchObject({ members: ['Query', 'P'] });
      expect(validateSchema(result)).toEqual(validateSchema(extendSchema(base, document)));
      expect(schemaValidationRequired(result)).toBe(true);
    }
  },
);

it('keeps the first field binding across an extension of a duplicate declaration', () => {
  const graph = extendSchema(
    nativeQuery(),
    parseSchemaExtension('type P { x: Int x: String } extend type P { y: Int }'),
  );
  const owner = graph.types.get('P');
  if (owner?.kind !== Kind.ObjectType) throw new Error('Expected P');
  expect(owner.fieldMap.get('x')).toBe(owner.fields[0]);
  expect(owner.fieldMap.get('y')).toBe(owner.fields[2]);
  expect(validateSchema(graph).map(error => error.code)).toEqual(['fieldNamesUnique']);
});

it('builds and validates deeply nested list constants from configuration', () => {
  let type: NativeTypeRef = int;
  let value: unknown = 1;
  const depth = 12000;
  for (let i = 0; i < depth; i++) {
    type = createNativeTypeRef({}, Kind.ListType, type);
    value = [value];
  }
  const fixture = nativeSchemaFixture({ roots: { query: 'Query' } }, profile);
  fixture.beginType(Kind.ObjectType, 'Query');
  fixture.argument('x', type, value);
  fixture.field('f', int);
  const schema = fixture.finish();
  expect(validateSchema(schema)).toEqual([]);
  expect(printSchema(schema)).toContain(' = ' + '['.repeat(depth) + '1' + ']'.repeat(depth));
});

it('follows omitted input defaults through explicit nested lists', () => {
  let type: NativeTypeRef = createNativeTypeRef({}, Kind.NamedType, 'Node', 'input');
  let literal: ConstValue = { kind: Kind.Object, fields: [] };
  for (let i = 0; i < 12000; i++) {
    type = createNativeTypeRef({}, Kind.ListType, type);
    literal = { kind: Kind.List, items: [literal] };
  }
  const fixture = nativeSchemaFixture({ roots: { query: 'Query' } }, profile);
  fixture.beginType(Kind.ObjectType, 'Query');
  fixture.field('f', int);
  fixture.beginType(Kind.InputObjectType, 'Node');
  fixture.inputField('next', type, undefined, literal);
  expect(validateSchema(fixture.finish()).map(issue => issue.code)).toEqual([
    'inputObjectDefaultValueCycle',
  ]);
});
