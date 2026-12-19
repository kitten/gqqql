import { Kind } from '@gqqql/ast';
import { resolveFeatures } from '@gqqql/ast/internal';
import { parseSchemaCoordinate } from '@gqqql/query-parser';
import { parseSchema, parseSchemaExtension } from '@gqqql/schema-parser';
import { expect, it } from 'vitest';
import {
  bindSchemaProfile,
  finishBuilderSchema,
  profileSchemaFromSDL,
  schemaForUse,
  selectDirectives,
  withIncrementalDirectives,
  withoutIncrementalDirectives,
  withSchemaProfile,
} from '../build';
import { fieldPolicyDeclarations } from '../field-policies';
import {
  introspectSchema,
  introspectType,
  type IntrospectionObject,
  type IntrospectionValue,
} from '../introspection';
import { schemaValidationRequired } from '../model';
import {
  bindNativeField,
  createNativeFieldTemplate,
  createNativeType,
  createNativeTypeRef,
} from '../native';
import {
  createSchemaPointer,
  extendSchema,
  materializeIntrospection,
  printSchema,
  resolveCoordinate,
  rootType,
  schemaFromConfig,
  schemaFromIntrospection,
  schemaFromSDL,
  typesOverlap,
  typeRef,
  type IntrospectionTypeRef,
  type SchemaConfig,
  validateSchema,
} from '../index';

it('retains validation and profile variants only on owned schemas', () => {
  const foreign = { ...schemaFromSDL(parseSchema('type Query { x: Missing }')) };
  const graph = schemaForUse(foreign);
  expect(schemaForUse(foreign)).not.toBe(graph);
  expect(schemaForUse(graph)).toBe(graph);
  expect(validateSchema(graph)).toBe(validateSchema(graph));
  expect(validateSchema(graph)).toEqual(validateSchema(foreign));
  expect(validateSchema(graph).length).toBeGreaterThan(0);
  expect(withIncrementalDirectives(foreign)).not.toBe(withIncrementalDirectives(foreign));
  expect(withIncrementalDirectives(graph)).toBe(withIncrementalDirectives(graph));
});

it('validates changed directive membership and preserves only completed checks on reorder', () => {
  const schema = schemaFromSDL(
    parseSchema('directive @tag on FIELD_DEFINITION type Query { q: Int @tag }'),
  );
  expect(validateSchema(schema)).toEqual([]);
  const selected = selectDirectives(schema, []);
  expect(validateSchema(selected)).toEqual([
    { code: 'directivesDefined', message: 'Undefined directive @tag.', coordinate: 'Query.q' },
  ]);
  expect(validateSchema(schema)).toEqual([]);
});

it('rechecks earlier applications when a repeatable directive has been removed', () => {
  const schema = schemaFromSDL(
    parseSchemaExtension(`
    directive @tag repeatable on OBJECT
    type Query @tag { a: Int }
    extend type Query @tag
  `),
  );
  const selected = selectDirectives(schema, []);
  const graph = extendSchema(selected, parseSchemaExtension('extend type Query { b: Int }'));
  expect(graph.buildErrors.map(issue => issue.code)).toEqual(['extensionDirectivesNotReapplied']);
});

it('uses the current directive order until the first default validation', () => {
  const schema = schemaFromSDL(
    parseSchema(`
    type Query { q: Int }
    directive @a(x: MissingA) on FIELD
    directive @b(y: MissingB) on FIELD
  `),
  );
  const foreign = { ...schema };
  for (const graph of [
    schemaForUse(foreign),
    bindSchemaProfile(foreign, resolveFeatures()),
    extendSchema(foreign, parseSchemaExtension('extend type Query { n: Int }')),
    extendSchema(schema, parseSchemaExtension('extend type Query { n: Int }')),
    selectDirectives(schema, ['a', 'b']),
  ]) {
    const names = [...graph.directives.keys()].reverse();
    const reordered = selectDirectives(graph, names);
    const errors = validateSchema(graph);
    expect(errors.map(error => error.coordinate)).toEqual(['@a(x:)', '@b(y:)']);
    expect(validateSchema(reordered)).toEqual([...errors].reverse());
    expect(validateSchema(selectDirectives(graph, names))).toBe(errors);
  }
});

it('defers validation-only failures on malformed foreign field types', () => {
  const base = schemaFromSDL(parseSchema('type Query { q: Int }'));
  const query = rootType(base, 'query')!;
  const malformed = { ...query, fields: [{ ...query.fields[0], type: undefined! }] };
  const foreign = { ...base, types: new Map(base.types).set('Query', malformed) };
  expect(rootType(foreign, 'query')?.name).toBe('Query');
  for (const graph of [
    foreign,
    bindSchemaProfile(foreign, resolveFeatures()),
    extendSchema(foreign, parseSchemaExtension('extend type Query { n: Int }')),
  ]) {
    expect(() => validateSchema(graph)).toThrow(TypeError);
  }
});

function object(value: IntrospectionValue | undefined): IntrospectionObject {
  if (value && typeof value === 'object' && 'read' in value) return value;
  throw new TypeError('Expected an introspection object.');
}

function items(value: IntrospectionValue | undefined): readonly IntrospectionObject[] {
  if (!Array.isArray(value)) throw new TypeError('Expected an introspection list.');
  return value.map(object);
}

function names(list: IntrospectionValue | undefined): IntrospectionValue[] {
  return items(list).map(value => value.read('name') ?? null);
}

it('keeps built-ins referenced after unrelated types or only by directive arguments', () => {
  const schema = schemaFromSDL(
    parseSchema(`
    type Query { a: A b: B c: C d: D e: E next: Page }
    scalar A scalar B scalar C scalar D scalar E
    type Page { cursor: ID! }
    directive @weight(value: Float) on FIELD
  `),
  );
  const types = materializeIntrospection(schema).__schema.types.map(type => type.name);
  expect(types).toContain('ID');
  expect(types).toContain('Float');
  expect(types).not.toContain('Int');
});

it('materializes directive defaults, empty reasons and shared location lists', () => {
  const schema = schemaFromSDL(
    parseSchema(`
    directive @deprecated(reason: String = "legacy") on FIELD_DEFINITION
    type Query { a: Int @deprecated b: Int @deprecated(reason: "") c: Int }
  `),
  );
  const data = materializeIntrospection(schema).__schema;
  expect(
    data.types
      .find(type => type.name === 'Query')
      ?.fields?.map(field => [field.isDeprecated, field.deprecationReason]),
  ).toEqual([
    [true, 'legacy'],
    [true, ''],
    [false, null],
  ]);
  expect(data.types.some(type => type.name === 'Float')).toBe(false);
  const locations = data.directives.find(node => node.name === 'deprecated')!.locations;
  expect(locations).toEqual(['FIELD_DEFINITION']);
  expect(locations).toBe(schema.directives.get('deprecated')!.locations);
});

it('§3.1 resolves forward references and extends types in document order', () => {
  const source = parseSchemaExtension(
    'extend type Query { b: Other } type Query { a: Other } type Other { back: Query } extend type Query { c: Int }',
  );
  const schema = schemaFromSDL(source);
  const root = rootType(schema, 'query');
  expect(root?.fields.map(field => field.name)).toEqual(['a', 'b', 'c']);
  expect(root?.fieldMap.get('b')?.type).toEqual(typeRef('Other'));
  expect(schema.types.get('Other')?.kind).toBe(Kind.ObjectType);
  expect(root?.fieldMap).toBeInstanceOf(Map);

  const extended = extendSchema(schema, parseSchemaExtension('extend type Other { id: ID! }'));
  const other = extended.types.get('Other');
  expect(other?.kind === Kind.ObjectType && other.fields.map(field => field.name)).toEqual([
    'back',
    'id',
  ]);
  expect(printSchema(schema)).not.toContain('id: ID!');
  expect(printSchema(extended)).toContain('id: ID!');
});

it('shares directive indexes only before default SDL validation', () => {
  const schema = schemaFromSDL(parseSchema('type Query { x: Int }'));
  const extension = parseSchemaExtension('extend type Query { y: Int }');
  expect(extendSchema(schema, extension).directives).toBe(schema.directives);
  expect(validateSchema(schema)).toEqual([]);
  const child = extendSchema(schema, extension);
  expect(child.directives).not.toBe(schema.directives);
  expect(schemaValidationRequired(child)).toBe(true);
});

it('keeps unproved SDL extensions in full assembly order and checks older sites on demand', () => {
  let source = 'type Query { broken: Missing } type A { id: ID } union U = A | Unknown';
  let graph = schemaFromSDL(parseSchema(source));
  for (const batch of [
    'extend type Query { u: U } extend type A { x: Int } type B { y: Int } extend union U = B',
    'extend type A { x: Int } extend type Query { u: U }',
    'extend type B { z: Int }',
  ]) {
    graph = extendSchema(graph, parseSchemaExtension(batch));
    source += ' ' + batch;
    const rebuilt = schemaFromSDL(parseSchemaExtension(source));
    expect(schemaValidationRequired(graph)).toBe(true);
    expect([...graph.types.keys()]).toEqual([...rebuilt.types.keys()]);
    expect(graph.possibleTypes.get('U')).toEqual(rebuilt.possibleTypes.get('U'));
    expect(graph.buildErrors).toEqual(rebuilt.buildErrors);
  }
  expect(validateSchema(graph)).toEqual(
    validateSchema(schemaFromSDL(parseSchemaExtension(source))),
  );
});

it('shares owned fields on extension and rebuilds indexes for supplied fields', () => {
  const base = schemaFromSDL(
    parseSchema('type Query { first(n: Int): Int } type Other { id: ID }'),
  );
  const extension = parseSchemaExtension('extend type Query { second(n: Int): Int }');
  const node = extension.definitions[0];
  if (node.kind !== Kind.ObjectType) throw new Error('Expected Query.');
  const field = { ...node.fields[0], argumentMap: new Map() };
  const child = extendSchema(base, { ...extension, definitions: [{ ...node, fields: [field] }] });
  expect(child.types.get('Other')).toBe(base.types.get('Other'));
  expect(rootType(child, 'query')!.fields[0]).toBe(rootType(base, 'query')!.fields[0]);
  expect(rootType(child, 'query')!.fields[1].argumentMap.get('n')).toBe(field.arguments[0]);
  const sibling = extendSchema(child, parseSchemaExtension('extend type Other { extra: Int }'));
  expect(rootType(sibling, 'query')).toBe(rootType(child, 'query'));
  const next = extendSchema(sibling, parseSchemaExtension('extend type Query { third: Int }'));
  expect(rootType(next, 'query')!.fields[1]).toBe(rootType(child, 'query')!.fields[1]);
});

it('borrows children of shallow-frozen SDL definitions without freezing them', () => {
  const input = parseSchema('scalar Other type Query { scaled(n: Int = 2): Int }');
  const caller = Object.freeze(input.definitions[1]);
  if (caller.kind !== Kind.ObjectType) throw new Error('Expected Query.');
  const schema = schemaFromSDL(input);
  const field = rootType(schema, 'query')!.fields[0];
  expect(field.arguments).toBe(caller.fields[0].arguments);
  expect(field.type).toBe(caller.fields[0].type);
  expect(Object.isFrozen(field.arguments[0].defaultValue)).toBe(false);
});

function checkDependentExtension(steps: readonly string[], ...issues: [string, string][]) {
  const int = createNativeTypeRef({}, Kind.NamedType, 'Int', 'scalar');
  const field = bindNativeField('x', createNativeFieldTemplate({}, int));
  const query = createNativeType(Kind.ObjectType, 'Query', undefined, [], [field]);
  let native = finishBuilderSchema(
    new Map([['Query', query]]),
    { query: 'Query' },
    resolveFeatures(),
    null,
    undefined,
  );
  let sdl = 'schema { query: Query } type Query { x: Int }';
  expect(schemaValidationRequired(native)).toBe(false);
  for (const [index, step] of steps.entries()) {
    native = extendSchema(native, parseSchemaExtension(step));
    sdl += ' ' + step;
    const reference = schemaFromSDL(parseSchemaExtension(sdl));
    const expected = index === steps.length - 1 ? issues : [];
    expect(validateSchema(reference).map(error => [error.code, error.coordinate])).toEqual(
      expected,
    );
    expect(validateSchema(native)).toEqual(validateSchema(reference));
    expect(schemaValidationRequired(native)).toBe(expected.length !== 0);
    expect(native.source).toBeUndefined();
    expect(printSchema(native)).toBe(printSchema(reference));
  }
}

it.each([
  ['enum E { A } directive @d(a: E) on ENUM_VALUE', 'extend enum E { B @d }'],
  ['scalar S directive @d(a: S) on SCALAR', 'extend scalar S @d'],
])('§3.13 checks old directive definitions after %s and %s', (before, after) => {
  checkDependentExtension([before, after], ['directiveReferencesItselfIndirectly', '@d']);
});

it('§3.7.1 rechecks old implementers when an interface gains a field or a parent', () => {
  const before = 'interface Pet { name: String } type Dog implements Pet { name: String }';
  checkDependentExtension(
    [before, 'extend interface Pet { age: Int }'],
    ['implFieldProvided', 'Dog'],
  );
  checkDependentExtension(
    [before + ' interface Named { name: String }', 'extend interface Pet implements Named'],
    ['implTransitive', 'Dog'],
  );
});

it('§3.10.2 rechecks old directive arguments and nested defaults after adding a required input field', () => {
  checkDependentExtension(
    [
      'input I { count: Int } directive @d(i: I) on FIELD_DEFINITION type P { value: Int @d(i: {count: 1}) }',
      'extend input I { limit: Int! }',
    ],
    ['appliedDirectiveArguments', 'P.value'],
  );
  checkDependentExtension(
    [
      'input I { count: Int } input Group { items: [I] } input Filter { group: Group = {items: [{}]} }',
      'extend input I { limit: Int! }',
    ],
    ['inputFieldDefaultCompatible', 'Filter.group'],
  );
});

it('§3.10 follows omitted defaults across extensions until an explicit null or empty list', () => {
  const before = 'input Branch { leaves: [Leaf] = [{}] } input Leaf { size: Int }';
  checkDependentExtension(
    [before, 'extend input Leaf { branch: Branch = {} }'],
    ['inputObjectDefaultValueCycle', 'Branch.leaves'],
    ['inputObjectDefaultValueCycle', 'Leaf.branch'],
  );
  for (const leaves of ['null', '[]']) {
    checkDependentExtension([
      before,
      'extend input Leaf { branch: Branch = {leaves: ' + leaves + '} }',
    ]);
  }
});

it('§3.13.6 attributes a cycle closed by the last extension to the directive extensions', () => {
  checkDependentExtension(
    [
      'directive @a on DIRECTIVE_DEFINITION directive @b on DIRECTIVE_DEFINITION directive @c @a on DIRECTIVE_DEFINITION',
      'extend directive @a @b',
      'extend directive @b @c',
    ],
    ['directiveExtensionReferencesPrevious', '@a'],
    ['directiveExtensionReferencesPrevious', '@b'],
  );
});

it('§3.13 checks applications nested on a new field argument', () => {
  checkDependentExtension(
    [
      'directive @limit(max: Int!) on ARGUMENT_DEFINITION',
      'extend type Query { search(count: Int @limit): Int }',
    ],
    ['appliedDirectiveArguments', 'Query.search(count:)'],
  );
});

it('retains implicit roots and applications when merging borrowed extensions', () => {
  const schema = schemaFromSDL(
    parseSchemaExtension(
      'directive @tag on SCHEMA | SCALAR | DIRECTIVE_DEFINITION ' +
        'type Query { a: Int } interface I { a: Int } scalar S enum E { A } ' +
        'input Input { a: Int } union U = Query type Other { x: Int } ' +
        'extend schema @tag extend type Query { b: Int } extend interface I { b: Int } ' +
        'extend scalar S @tag extend enum E { B } extend input Input { b: Int } ' +
        'extend union U = Other extend scalar Int @tag extend directive @skip @tag',
    ),
  );
  expect(schema.buildErrors).toEqual([]);
  expect(schema.roots.query).toBe('Query');
  expect(schema.types.get('Int')!.directives.map(use => use.name)).toEqual(['tag']);
  expect(schema.directives.get('skip')!.directives.map(use => use.name)).toEqual(['tag']);
  expect(schema.directives.get('skip')!.argumentMap.has('if')).toBe(true);
});

it('shares finalized built-ins while keeping independent schema indexes', () => {
  const input = parseSchema('type Query { value: Int }');
  const first = schemaFromSDL(input);
  const second = schemaFromSDL(input);
  expect(first.types).not.toBe(second.types);
  expect(first.directives).not.toBe(second.directives);
  expect(first.possibleTypes).not.toBe(second.possibleTypes);
  expect(first.types.get('Query')).not.toBe(second.types.get('Query'));
  for (const name of ['Int', '__Type', '__DirectiveLocation']) {
    expect(first.types.get(name)).toBe(second.types.get(name));
  }
  expect(first.directives.get('skip')).toBe(second.directives.get('skip'));
  const introspection = first.types.get('__Type');
  if (introspection?.kind !== Kind.ObjectType) throw new Error('Expected __Type.');
  expect(introspection.fieldMap).toBeInstanceOf(Map);
  const ordinary = profileSchemaFromSDL(input, resolveFeatures({ oneOf: false }));
  const ordinaryAgain = profileSchemaFromSDL(input, resolveFeatures({ oneOf: false }));
  const ordinaryType = ordinary.types.get('__Type');
  expect(ordinaryType).toBe(ordinaryAgain.types.get('__Type'));
  expect(ordinaryType).not.toBe(introspection);
  expect(ordinaryType?.kind === Kind.ObjectType && ordinaryType.fieldMap.has('isOneOf')).toBe(
    false,
  );
  expect(introspection.fieldMap.has('isOneOf')).toBe(true);
  expect(ordinary.directives.has('oneOf')).toBe(false);
  expect(introspectType(ordinary, '__Type')?.read('isOneOf')).toBeUndefined();
  for (const graph of [ordinary, first]) {
    const fields = items(introspectType(graph, '__Schema')?.read('fields'));
    const wrapper = object(fields.find(field => field.read('name') === 'types')?.read('type'));
    expect(wrapper.read('isOneOf')).toBe(graph === ordinary ? undefined : null);
    expect(object(wrapper.read('ofType')).read('isOneOf')).toBe(
      graph === ordinary ? undefined : null,
    );
  }
  expect(introspectSchema(ordinary)).not.toHaveProperty('materialize');
  const result = materializeIntrospection(ordinary, { oneOf: true });
  expect(result.__schema.types.some(type => Object.hasOwn(type, 'isOneOf'))).toBe(false);
  expect(first.directives.has('oneOf')).toBe(true);
  expect(withIncrementalDirectives(first).directives.get('defer')).toBe(
    withIncrementalDirectives(second).directives.get('defer'),
  );

  const extended = extendSchema(
    first,
    parseSchemaExtension(
      'directive @tag on SCALAR | DIRECTIVE_DEFINITION extend scalar Int @tag extend directive @skip @tag',
    ),
  );
  expect(extended.types.get('Int')).not.toBe(first.types.get('Int'));
  expect(extended.directives.get('skip')).not.toBe(first.directives.get('skip'));
  expect(extended.types.get('Int')!.directives.map(directive => directive.name)).toEqual(['tag']);
  expect(first.types.get('Int')!.directives).toEqual([]);
  expect(first.directives.get('skip')!.directives).toEqual([]);
  expect(extended.types.get('__Type')).toBe(introspection);
});

it('shares empty argument indexes and keeps the first entry for duplicate names', () => {
  const schema = schemaFromSDL(
    parseSchema('type Query { a: Int b: Int c(x: Int y: Int x: String): Int }'),
  );
  const [a, b, c] = rootType(schema, 'query')!.fields;
  const empty = a.argumentMap;
  expect(b.argumentMap).toBe(empty);
  expect(empty.get('x')).toBeUndefined();
  expect([...empty.entries()]).toEqual([]);
  expect([...c.argumentMap.values()]).toEqual(c.arguments.slice(0, 2));
  expect(c.argumentMap.get('x')).toBe(c.arguments[0]);
});

it('§3.3.1 preserves an intentional omission when a default-named root is an ordinary object', () => {
  const schema = schemaFromSDL(
    parseSchema('schema { query: Query } type Query { old: Mutation } type Mutation { x: Int }'),
  );
  expect(rootType(schema, 'query')?.name).toBe('Query');
  expect(rootType(schema, 'mutation')).toBeUndefined();
  expect(printSchema(schema)).toContain('schema');
  expect(schemaFromSDL(parseSchema(printSchema(schema))).roots).toEqual({ query: 'Query' });
  const implicit = schemaFromSDL(parseSchema('schema { query: Query } type Query { value: Int }'));
  expect(printSchema(implicit)).not.toContain('schema');
});

it('borrows config values while indexing fields in final records', () => {
  const fields = [
    {
      kind: Kind.FieldDefinition,
      name: 'id',
      description: null,
      type: typeRef('ID!'),
      arguments: [],
      directives: [],
    },
  ] as const;
  const types = [
    {
      kind: Kind.ObjectType,
      name: 'Root',
      description: null,
      extension: false,
      interfaces: [],
      fields,
      directives: [],
    },
  ] as const;
  const schema = schemaFromConfig({ types, roots: { query: 'Root' }, description: 'Schema docs' });
  expect(schema.description).toBe('Schema docs');
  expect(rootType(schema, 'query')?.fields[0].arguments).toBe(fields[0].arguments);
  expect(rootType(schema, 'query')?.fields[0].type).toBe(fields[0].type);
  expect(rootType(schema, 'query')?.fieldMap.get('id')?.type).toEqual(typeRef('ID!'));
});

it('§3.7 indexes possible types and balances the schema pointer on an unknown field', () => {
  const schema = schemaFromSDL(
    parseSchema(
      'type Query { animal: Animal } interface Animal { name: String } ' +
        'type Dog implements Animal { name: String } type Cat implements Animal { name: String } union Pets = Dog | Cat',
    ),
  );
  const animal = schema.types.get('Animal');
  const pets = schema.types.get('Pets');
  expect(schema.possibleTypes.get('Animal')?.map(type => type.name)).toEqual(['Dog', 'Cat']);
  expect(
    animal?.kind === Kind.InterfaceType &&
      pets?.kind === Kind.UnionType &&
      typesOverlap(schema, animal, pets),
  ).toBe(true);
  const pointer = createSchemaPointer(schema, 'query');
  expect(pointer.selectField('animal')?.name).toBe('animal');
  expect(pointer.current?.name).toBe('Animal');
  expect(pointer.selectField('missing')).toBeUndefined();
  expect(pointer.current).toBeUndefined();
  expect(pointer.leave()?.name).toBe('Animal');
  expect(pointer.selectCondition('Dog')?.name).toBe('Dog');
  expect(pointer.selectField('__typename')?.name).toBe('__typename');
  expect(pointer.leave()?.name).toBe('Dog');
  expect(pointer.leave()?.name).toBe('Animal');
  expect(pointer.leave()?.name).toBe('Query');
});

it('§2.14 resolves schema elements and distinguishes missing leaves from missing containers', () => {
  const schema = schemaFromSDL(
    parseSchema(
      'directive @tag(label: String) on FIELD_DEFINITION ' +
        'type Query { find(filter: Filter): SearchResult } input Filter { text: String } enum SearchResult { MATCH }',
    ),
  );
  const resolve = (source: string) => resolveCoordinate(schema, parseSchemaCoordinate(source));
  expect(resolve('Query.find(filter:)')).toMatchObject({
    kind: 'argument',
    path: ['Query', 'find', 'filter'],
  });
  expect(resolve('@tag(label:)')).toMatchObject({
    kind: 'directiveArgument',
    path: ['tag', 'label'],
  });
  expect(resolve('SearchResult.MATCH')).toMatchObject({ kind: 'enumValue' });
  expect(resolve('Filter.text')).toMatchObject({ kind: 'inputField' });
  expect(resolve('Query.missing')).toBeNull();
  expect(resolve('Query.__typename')).toBeNull();
  expect(() => resolve('Query.missing(arg:)')).toThrow();
  expect(() => resolve('@missing(arg:)')).toThrow();
});

it('§4 keeps introspection order, filters deprecation, and distinguishes wrapped and named types', () => {
  const schema = schemaFromSDL(
    parseSchema(
      '"Schema docs" schema { query: Root } ' +
        'type Root { first: [Node!]! old: String @deprecated last: Int } ' +
        'type Node { text: String } directive @label on FIELD_DEFINITION',
    ),
  );
  const root = introspectType(schema, 'Root')!;
  expect(names(root.read('fields'))).toEqual(['first', 'last']);
  expect(names(root.read('fields', true))).toEqual(['first', 'old', 'last']);
  const [first, old] = items(root.read('fields', true));
  expect(old.read('deprecationReason')).toBe('No longer supported');
  const nonNull = object(first.read('type'));
  expect(nonNull.read('kind')).toBe('NON_NULL');
  expect(nonNull.read('name')).toBeNull();
  expect(nonNull.read('fields')).toBeNull();
  expect(object(nonNull.read('ofType')).read('kind')).toBe('LIST');
  expect(introspectType(schema, 'Float')).toBeNull();
  const meta = introspectSchema(schema);
  expect(meta.read('description')).toBe('Schema docs');
  expect(names(meta.read('types'))).toContain('__Schema');
  expect(names(meta.read('directives'))).toContain('label');
});

it('reads __typename directly on every lazy introspection view', () => {
  const meta = introspectSchema(
    schemaFromSDL(
      parseSchema(`
    directive @tag on ENUM_VALUE
    enum Status { OLD @tag @deprecated(reason: "retired") }
    type Query { search(status: Status): [Status] }
  `),
    ),
  );
  const query = object(meta.read('queryType'));
  const [field] = items(query.read('fields'));
  const [input] = items(field.read('args'));
  const list = object(field.read('type'));
  const status = object(list.read('ofType'));
  const [value] = items(status.read('enumValues', true));
  const [directive] = items(meta.read('directives'));
  expect(
    [meta, query, field, input, list, status, value, directive].map(view =>
      view.read('__typename'),
    ),
  ).toEqual([
    '__Schema',
    '__Type',
    '__Field',
    '__InputValue',
    '__Type',
    '__Type',
    '__EnumValue',
    '__Directive',
  ]);
  expect(field.read('type')).toBe(list);
  expect(input.read('type')).toBe(status);
  expect(value.read('deprecationReason')).toBe('retired');
});

it('bounds lazy introspection views by schema members across recursive paths', () => {
  const schema = schemaFromSDL(
    parseSchema(`
    type Query { left(status: Status): Query right(status: Status): Query }
    enum Status { OK OLD @deprecated }
  `),
  );
  const root = introspectType(schema, 'Query')!;
  const views = new Set<IntrospectionObject>();
  for (const field of items(root.read('fields'))) {
    const parent = object(field.read('type'));
    views.add(parent);
    for (const child of items(parent.read('fields'))) {
      const [argument] = items(child.read('args'));
      const status = object(argument.read('type'));
      for (const view of [
        child,
        argument,
        status,
        ...items(status.read('enumValues')),
        ...items(status.read('enumValues', true)),
      ]) {
        views.add(view);
      }
      expect(names(status.read('enumValues'))).toEqual(['OK']);
      expect(names(status.read('enumValues', true))).toEqual(['OK', 'OLD']);
    }
  }
  expect(views.size).toBe(8);
  expect(views.has(root)).toBe(true);
});

it('reuses lazy introspection views across wide interface possibleTypes and interfaces cycles', () => {
  const implementerCount = 16;
  const schema = schemaFromSDL(
    parseSchema(
      [
        'interface Node { id: ID! }',
        'interface Tagged { tag: String! }',
        'type Query { node: Node }',
        ...Array.from(
          { length: implementerCount },
          (_, i) => `type Item${i} implements Node & Tagged { id: ID! tag: String! }`,
        ),
      ].join('\n'),
    ),
  );
  const node = introspectType(schema, 'Node')!;
  const views = new Set<IntrospectionObject>([node]);
  const possible = items(node.read('possibleTypes'));
  expect(possible).toHaveLength(implementerCount);
  for (const impl of possible) {
    views.add(impl);
    const ifaces = items(impl.read('interfaces'));
    expect(ifaces).toHaveLength(2);
    for (const iface of ifaces) {
      views.add(iface);
      const back = items(iface.read('possibleTypes'));
      expect(back).toHaveLength(implementerCount);
      for (const roundTrip of back) views.add(roundTrip);
    }
  }
  expect(views.size).toBe(implementerCount + 2);
  expect(items(possible[0].read('interfaces'))[0]).toBe(node);
});

it('reads each introspection list once and rejects malformed lists', () => {
  let reads = 0;
  const query = {
    name: 'Query',
    kind: 'OBJECT' as const,
    get fields() {
      reads++;
      return [];
    },
  };
  const data = { queryType: query, types: [query], directives: [] };
  schemaFromIntrospection({ __schema: data });
  expect(reads).toBe(1);
  expect(() =>
    schemaFromIntrospection({ __schema: { ...data, types: [{ ...query, fields: {} as never }] } }),
  ).toThrow(TypeError);
});

it('reconstructs schema metadata from introspection results and distinguishes null defaults', () => {
  const schema = schemaFromIntrospection({
    __schema: {
      queryType: { name: 'Query' },
      types: [
        { name: 'String', kind: 'SCALAR' },
        { name: '__Schema', kind: 'OBJECT' },
        { name: 'Date', kind: 'SCALAR', specifiedByURL: 'https://example.org/date' },
        {
          name: 'Query',
          kind: 'OBJECT',
          fields: [
            {
              name: 'f',
              type: { kind: 'NON_NULL', ofType: { kind: 'SCALAR', name: 'Date' } },
              args: [
                { name: 'a', defaultValue: 'null', type: { kind: 'SCALAR', name: 'String' } },
                {
                  name: 'b',
                  type: { kind: 'SCALAR', name: 'String' },
                  isDeprecated: true,
                  deprecationReason: 'legacy',
                },
              ],
            },
          ],
        },
      ],
      directives: [{ name: 'tag', isRepeatable: true, locations: ['FIELD_DEFINITION'] }],
    },
  });
  const field = rootType(schema, 'query')?.fieldMap.get('f');
  expect(field?.type).toEqual(typeRef('Date!'));
  expect(field?.argumentMap.get('a')?.defaultValue?.kind).toBe(Kind.Null);
  expect(field?.argumentMap.get('b')?.defaultValue).toBeNull();
  expect(introspectType(schema, 'Date')?.read('specifiedByURL')).toBe('https://example.org/date');
  expect(schema.directives.get('tag')?.repeatable).toBe(true);
  for (const key of ['source', 'document'])
    expect(Object.getOwnPropertyDescriptor(schema, key)?.get).toBeDefined();
  expect(printSchema(schemaFromSDL(schema.source))).toBe(printSchema(schema));
});

it.each([
  ['costMultiplier.maxSize', { costMultiplier: { sizeArguments: ['n'], maxSize: 2 } }],
  ['costWieght', { costWeight: 1, costWieght: 2 }],
  ['pagination.maxsize', { pagination: { sizeArgument: 'n', maxsize: 2 } }],
  ['bulkIds.maxIDs', { bulkIds: { argument: 'ids', maxIDs: 2 } }],
] as const)('rejects unknown field policy option %s', (key, policy) => {
  const input = parseSchema('type Query { items(n: Int, ids: [ID]): [Int] }');
  expect(() => schemaFromSDL(input, { fieldPolicies: { 'Query.items': policy } })).toThrow(
    'Unknown field-policy option: Query.items.' + key,
  );
});

it.each([
  0,
  -1,
  0.5,
  Infinity,
  2 ** 53,
  null,
  false,
  {},
  { sizeArguments: [] },
  { sizeArguments: 'n' },
  { sizeArguments: ['unknown'] },
  { sizeArguments: ['n', 'ids'] },
  { sizeArguments: ['n'], defaultSize: 0 },
  { sizeArguments: ['n'], defaultSize: Infinity },
])('rejects invalid cost multiplier %j', costMultiplier => {
  const input = parseSchema('type Query { items(n: Int, ids: [ID]): [Int] }');
  expect(() =>
    schemaFromSDL(input, {
      fieldPolicies: { 'Query.items': { costMultiplier: costMultiplier as number } },
    }),
  ).toThrow('Query.items.costMultiplier');
});

it('rejects competing sources of page size', () => {
  const input = parseSchema('type Query { items(n: Int): [Int] }');
  expect(() =>
    schemaFromSDL(input, {
      fieldPolicies: { 'Query.items': { pagination: { sizeArgument: 'n' }, costMultiplier: 3 } },
    }),
  ).toThrow('cannot be combined');
});

const policySDL =
  'interface A { x:Int } interface B { x:Int } type Item implements A { x:Int } type Query { item:Item }';
const policyDeclarations = { 'A.x': { costWeight: 1 }, 'B.x': { costWeight: 2 } } as const;

it('distinguishes shared interface policies from equal values and explicit overrides', () => {
  const policy = policyDeclarations['A.x'];
  const extension = 'extend type Item implements B';
  const combined = parseSchemaExtension(policySDL + ' ' + extension);
  const base = parseSchema(policySDL);
  const addition = parseSchemaExtension(extension);
  for (const build of [
    (fieldPolicies: SchemaConfig['fieldPolicies']) => schemaFromSDL(combined, { fieldPolicies }),
    (fieldPolicies: SchemaConfig['fieldPolicies']) =>
      extendSchema(schemaFromSDL(base, { fieldPolicies }), addition),
  ]) {
    expect(build({ 'A.x': policy, 'B.x': policy }).fieldPolicies?.['Item.x']).toBe(policy);
    expect(() => build({ 'A.x': policy, 'B.x': { ...policy } })).toThrow(
      'Multiple interface field policies apply to Item.x.',
    );
    for (const override of [policy, { ...policy }]) {
      expect(build({ ...policyDeclarations, 'Item.x': override }).fieldPolicies?.['Item.x']).toBe(
        override,
      );
    }
  }
});

it('rejects competing inherited policies after extension exactly as in a one-pass build', () => {
  const base = schemaFromSDL(parseSchema(policySDL), { fieldPolicies: policyDeclarations });
  const before = { ...base.fieldPolicies };
  expect(() =>
    schemaFromSDL(parseSchema(policySDL.replace('implements A {', 'implements A & B {')), {
      fieldPolicies: policyDeclarations,
    }),
  ).toThrow('Multiple interface field policies apply to Item.x.');
  for (const candidate of [
    base,
    extendSchema(base, parseSchemaExtension('extend type Query { extra:Int }')),
  ]) {
    expect(() =>
      extendSchema(candidate, parseSchemaExtension('extend type Item implements B')),
    ).toThrow('Multiple interface field policies apply to Item.x.');
  }
  expect(base.fieldPolicies).toEqual(before);
  expect(fieldPolicyDeclarations(base)).toBe(policyDeclarations);
  expect(Object.hasOwn(policyDeclarations, 'Item.x')).toBe(false);
});

it('preserves explicit policy overrides and base facts through chained SDL extensions', () => {
  const declarations = { ...policyDeclarations, 'Item.x': { costWeight: 3 } } as const;
  const base = schemaFromSDL(parseSchema(policySDL), { fieldPolicies: declarations });
  const before = { ...base.fieldPolicies };
  const first = extendSchema(
    base,
    parseSchemaExtension('extend type Item implements B type Other implements A { x:Int }'),
  );
  const firstBefore = { ...first.fieldPolicies };
  const second = extendSchema(first, parseSchemaExtension('type Third implements B { x:Int }'));
  const twin = schemaFromSDL(
    parseSchema(
      policySDL.replace('implements A {', 'implements A & B {') +
        ' type Other implements A { x:Int } type Third implements B { x:Int }',
    ),
    { fieldPolicies: declarations },
  );
  expect(second.fieldPolicies).toEqual(twin.fieldPolicies);
  expect(second.fieldPolicies?.['Item.x']).toBe(declarations['Item.x']);
  expect(second.fieldPolicies?.['Other.x']).toBe(declarations['A.x']);
  expect(second.fieldPolicies?.['Third.x']).toBe(declarations['B.x']);
  expect(first.fieldPolicies).not.toBe(base.fieldPolicies);
  expect(second.fieldPolicies).not.toBe(first.fieldPolicies);
  expect(base.fieldPolicies).toEqual(before);
  expect(first.fieldPolicies).toEqual(firstBefore);
  expect(fieldPolicyDeclarations(second)).toBe(declarations);
});

it('borrows readonly policy declarations without freezing or materializing inherited entries in them', () => {
  const policy = { pagination: { sizeArgument: 'first' }, bulkIds: { argument: 'ids' } } as const;
  const declarations = Object.freeze({ 'A.x': policy });
  const base = schemaFromSDL(
    parseSchema(
      'interface A { x(first:Int ids:[ID]):Int } type Item implements A { x(first:Int ids:[ID]):Int } type Query { item:Item }',
    ),
    { fieldPolicies: declarations },
  );
  const extended = extendSchema(
    base,
    parseSchemaExtension('type Other implements A { x(first:Int ids:[ID]):Int }'),
  );
  expect(base.fieldPolicies?.['A.x']).toBe(policy);
  expect(base.fieldPolicies?.['Item.x']).toBe(policy);
  expect(extended.fieldPolicies?.['Other.x']).toBe(policy);
  expect(Object.hasOwn(base.fieldPolicies!, 'Other.x')).toBe(false);
  expect(Object.keys(declarations)).toEqual(['A.x']);
  expect(Object.isFrozen(policy)).toBe(false);
  expect(Object.isFrozen(policy.pagination)).toBe(false);
  expect(Object.isFrozen(policy.bulkIds)).toBe(false);
});

it('retains explicit policy provenance across feature variants and structural replacements', () => {
  const base = schemaFromSDL(parseSchema(policySDL), { fieldPolicies: policyDeclarations });
  for (const variant of [
    withSchemaProfile(base, resolveFeatures()),
    withIncrementalDirectives(base),
    withoutIncrementalDirectives(withIncrementalDirectives(base)),
    { ...base },
  ]) {
    expect(fieldPolicyDeclarations(variant)).toBe(policyDeclarations);
    expect(() =>
      extendSchema(variant, parseSchemaExtension('extend type Item implements B')),
    ).toThrow('Multiple interface field policies apply to Item.x.');
  }
  const replacement = { ...policyDeclarations, 'Item.x': { costWeight: 4 } };
  const replaced = { ...base, fieldPolicies: replacement };
  expect(fieldPolicyDeclarations(replaced)).toBe(replacement);
  expect(
    extendSchema(replaced, parseSchemaExtension('extend type Item implements B')).fieldPolicies?.[
      'Item.x'
    ],
  ).toBe(replacement['Item.x']);
  const spread = { ...base.fieldPolicies };
  expect(fieldPolicyDeclarations({ ...base, fieldPolicies: spread })).toBe(spread);
  const inherited = Object.assign(Object.create(base.fieldPolicies!), replacement);
  expect(fieldPolicyDeclarations({ ...base, fieldPolicies: inherited })).toBe(inherited);
  expect(
    extendSchema(
      { ...base, fieldPolicies: inherited },
      parseSchemaExtension('extend type Item implements B'),
    ).fieldPolicies?.['Item.x'],
  ).toBe(replacement['Item.x']);
});

it('keeps a borrowed implicit scalar explicit when it is redeclared through config', () => {
  const donor = schemaFromSDL(
    parseSchemaExtension('type Query { q: Int } extend scalar Int @stream'),
  );
  const input = schemaFromConfig({ types: [donor.types.get('Query')!, donor.types.get('Int')!] });
  const child = extendSchema(input, parseSchemaExtension('extend type Query { other: Int }'));
  for (const schema of [input, schemaFromSDL(input.source), child]) {
    expect(schema.buildErrors.map(issue => issue.code)).toContain('typeNameNotBuiltin');
    expect(() => profileSchemaFromSDL(schema.source, resolveFeatures())).toThrow(
      '@stream directive is disabled',
    );
  }
  expect(
    donor.source.definitions
      .filter(node => node.kind === Kind.ScalarType)
      .map(node => node.extension),
  ).toEqual([true]);
});

it.each(['defer', 'stream'])(
  'uses the same @%s declarations and extension targets for shim and runtime binding',
  name => {
    const profile = resolveFeatures({ incrementalDelivery: true });
    for (const declaration of ['', 'directive @' + name + ' @missing on FIELD']) {
      const input = parseSchemaExtension(`
      type Query { q: Int }
      directive @tag on DIRECTIVE_DEFINITION
      ${declaration}
      extend directive @${name} @tag
    `);
      const base = schemaFromSDL(input);
      const shim = withIncrementalDirectives(base);
      expect(withIncrementalDirectives(base)).toBe(shim);
      const direct = profileSchemaFromSDL(input, profile);
      expect(shim.directives.get(name)).toEqual(direct.directives.get(name));
      expect(validateSchema(shim)).toEqual(validateSchema(direct));
      expect(shim.source).toEqual(direct.source);
    }
  },
);

it('distinguishes collisions within a clause from collisions with all previous clauses', () => {
  const graph = schemaFromSDL(
    parseSchemaExtension(`
    extend type Query { b: Int b: Int }
    type Query { a: Int }
    extend type Query { c: Int }
    extend type Query { b: Int a: Int }
  `),
  );
  expect(validateSchema(graph).map(error => error.code)).toEqual([
    'extensionItemsUnique',
    'extensionItemsNew',
  ]);
  const root = graph.types.get('Query');
  expect(root?.kind === Kind.ObjectType && root.fields.map(field => field.name)).toEqual([
    'a',
    'b',
    'c',
  ]);
});

it('checks duplicate extension members even for unknown or incompatible targets', () => {
  const graph = schemaFromSDL(
    parseSchemaExtension(`
    type Query { a: Int }
    extend enum Query { A B A }
    extend type Missing { a: Int a: Int }
  `),
  );
  expect(validateSchema(graph).map(error => error.code)).toEqual([
    'extensionItemsUnique',
    'extensionTargetKind',
    'extensionItemsUnique',
    'extensionTargetDefined',
  ]);
});

it('validates long default dependencies and implicit singleton list wrappers without recursion', () => {
  const count = 7000;
  const inputs = Array.from(
    { length: count },
    (_, i) => 'input I' + i + ' { next: I' + (i + 1) + ' = {} }',
  );
  const leaf =
    'input I' + count + ' { n: ' + '['.repeat(count) + 'Int' + ']'.repeat(count) + ' = 1 }';
  const schema = schemaFromSDL(
    parseSchema('type Query { f(x: I0): Int } ' + inputs.join(' ') + leaf),
  );
  expect(validateSchema(schema)).toEqual([]);
});

it('checks names at every introspection import site before exposing schema records', () => {
  const type = { kind: 'SCALAR', name: 'Int' };
  const field = { name: '_a0', type };
  const query = { kind: 'OBJECT', name: 'Query', fields: [field] } as const;
  const data = { queryType: query, types: [query], directives: [] };
  const bad = { name: 'bad name' };
  const directive = { name: 'tag', locations: ['FIELD'] };
  expect(validateSchema(schemaFromIntrospection({ __schema: data }))).toEqual([]);
  for (const change of [
    { queryType: bad },
    { mutationType: bad },
    { subscriptionType: bad },
    { types: [{ ...query, ...bad }] },
    { types: [{ ...query, interfaces: [bad] }] },
    { types: [{ kind: 'UNION', name: 'Result', possibleTypes: [bad] }] },
    { types: [{ kind: 'ENUM', name: 'Color', enumValues: [bad] }] },
    { types: [{ kind: 'INPUT_OBJECT', name: 'Options', inputFields: [{ type, ...bad }] }] },
    { types: [{ ...query, fields: [{ ...field, args: [{ type, ...bad }] }] }] },
    { types: [{ ...query, fields: [{ ...field, type: { ...type, ...bad } }] }] },
    { directives: [{ ...directive, ...bad }] },
    { directives: [{ ...directive, args: [{ type, ...bad }] }] },
  ] as const) {
    expect(() => schemaFromIntrospection({ __schema: { ...data, ...change } })).toThrow(/name/i);
  }
  for (const name of [
    '',
    '0a',
    'x-y',
    'é',
    'a@',
    'a[',
    'a`',
    'a{',
    'a９',
    'a\n',
    'a: Int',
    1 as never,
  ]) {
    const types = [{ ...query, fields: [{ name, type }] }];
    expect(() => schemaFromIntrospection({ __schema: { ...data, types } })).toThrow(/name/i);
  }
});

it('imports finite wrapper chains and detects cycles within each reference', () => {
  function imported(type: IntrospectionTypeRef) {
    const fields = [
      { name: 'a', type },
      { name: 'b', type },
    ];
    const query = { kind: 'OBJECT', name: 'Query', fields } as const;
    return schemaFromIntrospection({
      __schema: { queryType: query, types: [query], directives: [] },
    });
  }
  const cycle: { kind: string; ofType?: IntrospectionTypeRef } = { kind: 'LIST' };
  cycle.ofType = cycle;
  expect(() => imported(cycle)).toThrow(/cyclic.*ofType/i);
  cycle.ofType = { kind: 'NON_NULL', ofType: cycle };
  expect(() => imported({ kind: 'LIST', ofType: cycle })).toThrow(/cyclic.*ofType/i);
  expect(() => imported({ kind: 'LIST' })).toThrow(/missing the wrapped type/);
  const required = { kind: 'NON_NULL', ofType: { kind: 'SCALAR', name: 'Int' } };
  expect(() => imported({ kind: 'NON_NULL', ofType: required })).toThrow(/cannot wrap non-null/);
  function lists(type: IntrospectionTypeRef, count: number) {
    for (let i = 0; i < count; i++) type = { kind: 'LIST', ofType: type };
    return type;
  }
  expect(() => imported(lists(cycle, 35))).toThrow(/cyclic.*ofType/i);
  expect(() => imported(lists({ kind: 'NON_NULL', ofType: required }, 29))).toThrow(
    /cannot wrap non-null/,
  );
  for (const depth of [29, 30]) {
    const mixed = lists({ kind: 'NON_NULL', ofType: lists(required, 1) }, depth);
    expect(printSchema(imported(mixed))).toContain(
      'a: ' + '['.repeat(depth) + '[Int!]!' + ']'.repeat(depth),
    );
  }
  const type = lists(required, 12000);
  const text = '['.repeat(12000) + 'Int!' + ']'.repeat(12000);
  const graph = imported(type);
  expect(printSchema(graph)).toBe('type Query {\n  a: ' + text + '\n  b: ' + text + '\n}');
  expect(printSchema(schemaFromIntrospection(materializeIntrospection(graph)))).toContain(
    printSchema(graph),
  );
});

it('retains the first field and interface binding on local extensions', () => {
  const schema = schemaFromSDL(
    parseSchema('interface I { a: Int } type Query implements I { a: Int }'),
  );
  const result = extendSchema(
    schema,
    parseSchemaExtension('extend type Query implements I { a: String b: Int b: String }'),
  );
  const query = rootType(result, 'query')!;
  expect(query.interfaces).toEqual(['I']);
  expect(query.fields.map(field => field.name)).toEqual(['a', 'b']);
  expect(query.fieldMap.get('a')).toBe(rootType(schema, 'query')!.fieldMap.get('a'));
  expect(query.fieldMap.get('b')).toBe(query.fields[1]);
  expect(result.buildErrors.map(error => error.code)).toEqual([
    'extensionItemsUnique',
    'extensionItemsNew',
    'extensionInterfacesNew',
  ]);
});

it('requires parsed coordinates and points string callers to the parser', () => {
  const schema = schemaFromSDL(parseSchema('type Query { x: Int }'));
  // @ts-expect-error
  expect(() => resolveCoordinate(schema, 'Query.x')).toThrow(/parseSchemaCoordinate/);
});

it.each(['', ' input Filter { n: Int } extend input Filter { m: Int }'])(
  'replaces field policies on the extended graph and retains them when omitted %s',
  extra => {
    const original = { 'Query.x': { costWeight: 2 } };
    const base = schemaFromSDL(parseSchema('type Query { x: Int }'), { fieldPolicies: original });
    const extension = parseSchemaExtension('extend type Query { y: Int }' + extra);
    const replacement = { 'Query.y': { costWeight: 3 } };
    expect(extendSchema(base, extension, replacement).fieldPolicies).toEqual(replacement);
    expect(extendSchema(base, extension).fieldPolicies).toEqual(original);
    expect(base.fieldPolicies).toEqual(original);
  },
);

it('keeps the first member when applying conflicting extensions', () => {
  const base = schemaFromSDL(
    parseSchema(`
    type Query { a: Int } type P { n: Int }
    interface I { a: Int } input F { a: Int } enum E { A } union U = Query
  `),
  );
  const result = extendSchema(
    base,
    parseSchemaExtension(`
    extend type Query { a: String b: Int b: String }
    extend interface I { a: String b: Int b: String }
    extend input F { a: String b: Int b: String }
    extend enum E { A B B } extend union U = Query | P | P
  `),
  );
  expect(result.buildErrors).toHaveLength(10);
  for (const name of ['Query', 'I', 'F']) {
    expect(result.types.get(name)).toMatchObject({
      fields: [
        { name: 'a', type: { name: 'Int' } },
        { name: 'b', type: { name: 'Int' } },
      ],
    });
  }
  expect(result.types.get('E')).toMatchObject({ values: [{ name: 'A' }, { name: 'B' }] });
  expect(result.types.get('U')).toMatchObject({ members: ['Query', 'P'] });
});
