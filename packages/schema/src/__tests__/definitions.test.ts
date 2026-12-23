import { Kind } from '@gqqql/ast';
import { parseSchemaExtension } from '@gqqql/schema-parser';
import { expect, it } from 'vitest';
import {
  extendSchema,
  materializeIntrospection,
  printSchema,
  schemaFromSDL,
  validateSchema,
} from '../index';

it('projects source and merged documents independently, grouping forward extensions by owner', () => {
  const input = parseSchemaExtension(`
    extend type Query { second: Int }
    directive @flag on OBJECT
    type Query @flag { first(arg: [Int!] = [1]): Int }
    extend type Other { b: Int }
    type Other { a: Int }
    extend type Query { third: Int }
  `);
  const schema = schemaFromSDL(input);
  expect(Object.getOwnPropertyDescriptor(schema, 'source')?.get).toBeDefined();
  const source = schema.source;
  expect(source).toBe(schema.source);
  expect(source.definitions).not.toEqual(input.definitions);
  const querySites = source.definitions.filter(
    node => node.kind === Kind.ObjectType && node.name === 'Query',
  );
  expect(querySites.map(node => node.extension)).toEqual([false, true, true]);
  expect(schemaFromSDL(input).source).toEqual(source);
  expect({ ...schema }).not.toHaveProperty('source');
  expect(Object.getOwnPropertyDescriptor(schema, 'document')?.get).toBeDefined();
  expect(printSchema(schemaFromSDL(source))).toBe(printSchema(schema));
  expect(schema.document).toBe(schema.document);
  expect(schema.document.definitions).toHaveLength(3);
  const [query] = schema.document.definitions;
  if (query.kind !== Kind.ObjectType) throw new Error('Expected Query');
  expect(query.fields.map(field => field.name)).toEqual(['first', 'second', 'third']);
  expect(query).not.toHaveProperty('fieldMap');
  expect(query.fields[0]).not.toHaveProperty('argumentMap');
  expect(query.fields[0].arguments[0].defaultValue).toMatchObject({ kind: Kind.List });
});

it('validates, inspects and extends without reading either view or inferring omitted roots', () => {
  const base = schemaFromSDL(
    parseSchemaExtension(`
    schema { query: Query }
    type Query { m: Mutation }
    type Mutation { run: Boolean }
    directive @tag on SCALAR | DIRECTIVE_DEFINITION
    extend scalar Int @tag
    extend directive @skip @tag
  `),
  );
  const schema = new Proxy(base, {
    get(target, key, receiver) {
      if (key === 'source' || key === 'document') throw new Error('Unexpected projection');
      return Reflect.get(target, key, receiver);
    },
  });
  expect(validateSchema(schema)).toEqual([]);
  expect(materializeIntrospection(schema).__schema.mutationType).toBeNull();
  expect(printSchema(schema)).toContain('extend scalar Int @tag');
  const child = extendSchema(schema, parseSchemaExtension('extend type Query { count: Int }'));
  expect(child.roots).toEqual({ query: 'Query' });
  expect(printSchema(child)).toContain('extend directive @skip @tag');
  expect(validateSchema(schemaFromSDL(child.source))).toEqual([]);
  expect(Object.getOwnPropertyDescriptor(base, 'document')?.get).toBeDefined();
});

it('retains duplicate and missing owner facts across extensions and repairs only resolved targets', () => {
  const base = schemaFromSDL(
    parseSchemaExtension('type Query { x: Int } type Query { y: Int } extend type T { a: Int }'),
  );
  const child = extendSchema(base, parseSchemaExtension('extend type Query { z: Int }'));
  expect(validateSchema(child).map(error => error.code)).toEqual([
    'typeNamesUnique',
    'extensionTargetDefined',
  ]);
  const fixed = extendSchema(child, parseSchemaExtension('type T { b: Int }'));
  expect(validateSchema(fixed).map(error => error.code)).toEqual(['typeNamesUnique']);
  expect(printSchema(fixed)).toContain('a: Int');
});

it.each(['enum E { A } extend enum E { B @d }', 'scalar E extend scalar E @d'])(
  'checks directive cycles through extended input types in %s',
  types => {
    const schema = schemaFromSDL(
      parseSchemaExtension(`
    directive @d(a: E) on ENUM_VALUE | SCALAR
    type Query { q: Int }
    ${types}
  `),
    );
    expect(validateSchema(schema).map(error => error.code)).toEqual([
      'directiveReferencesItselfIndirectly',
    ]);
  },
);

it('distinguishes original directive definitions from their extension graph', () => {
  const schema = schemaFromSDL(
    parseSchemaExtension(`
    directive @a on DIRECTIVE_DEFINITION
    directive @b on DIRECTIVE_DEFINITION
    type Query { q: Int }
    extend directive @a @b
    extend directive @b @a
  `),
  );
  expect(validateSchema(schema, ['directiveReferencesItselfIndirectly'])).toEqual([]);
  expect(validateSchema(schema).map(error => error.code)).toEqual([
    'directiveExtensionReferencesPrevious',
    'directiveExtensionReferencesPrevious',
  ]);
});

it('uses replacement records instead of the old owner history after a structural copy', () => {
  const base = schemaFromSDL(
    parseSchemaExtension('type Query { a: Int } extend type Query { b: Int }'),
  );
  const replacement = schemaFromSDL(parseSchemaExtension('type Query { c: Missing }')).types.get(
    'Query',
  )!;
  const copy = { ...base, types: new Map(base.types).set('Query', replacement) };
  expect(validateSchema(copy)).toContainEqual(
    expect.objectContaining({ code: 'fieldOutputType', coordinate: 'Query.c' }),
  );
  const child = extendSchema(copy, parseSchemaExtension('extend type Query { d: Int }'));
  expect(printSchema(child)).toContain('c: Missing');
  expect(printSchema(child)).not.toContain('b: Int');
  expect(child.source.definitions).toHaveLength(2);
  expect(printSchema(base)).toContain('b: Int');
});

it.each([
  'type Query { x: Int } type Other { y: Int }',
  'schema { query: Query } type Query { x: Int } type Other { y: Int }',
  'directive @tag on SCHEMA type Query { x: Int } type Other { y: Int } extend schema @tag { mutation: Other }',
])('uses structural replacement roots consistently for %s', source => {
  const base = schemaFromSDL(parseSchemaExtension(source));
  const copy = { ...base, roots: { query: 'Other' }, description: 'Replacement' };
  const child = extendSchema(copy, parseSchemaExtension('extend type Other { z: Int }'));
  for (const graph of [copy, child, schemaFromSDL(child.source)]) {
    expect(validateSchema(graph)).toEqual([]);
    const printed = printSchema(graph);
    expect(schemaFromSDL(parseSchemaExtension(printed))).toMatchObject({
      roots: copy.roots,
      description: copy.description,
    });
    if (source.includes('@tag')) expect(printed).toContain('schema @tag');
  }
  expect(base.roots.query).toBe('Query');
});

it('rejects a structural replacement using a reserved scalar name without duplicating build errors', () => {
  const base = schemaFromSDL(parseSchemaExtension('type Query { q: Int }'));
  const donor = schemaFromSDL(parseSchemaExtension('type Query { q: Int } type Int { x: String }'));
  const copy = { ...base, types: new Map(base.types).set('Int', donor.types.get('Int')!) };
  for (const graph of [
    copy,
    donor,
    extendSchema(copy, parseSchemaExtension('extend type Query { x: Int }')),
  ]) {
    expect(validateSchema(graph, ['typeNameNotBuiltin']).map(issue => issue.coordinate)).toEqual([
      'Int',
    ]);
  }
});

it.each([
  ['extend scalar Int @tag extend scalar Int @tag', 'extensionDirectivesNotReapplied'],
  ['extend directive @skip @tag extend directive @skip @tag', 'directiveExtensionNotReapplied'],
  ['extend scalar Int @specifiedBy(url: "x")', 'specifiedByNotBuiltin'],
])('rechecks foreign built-in applications against the recipient for %s', (extension, code) => {
  const source = 'type Query { x: Int } directive @tag on SCALAR | DIRECTIVE_DEFINITION';
  const base = schemaFromSDL(parseSchemaExtension(source));
  const donor = schemaFromSDL(
    parseSchemaExtension(source.replace('@tag on', '@tag repeatable on') + ' ' + extension),
  );
  for (const spread of [false, true]) {
    const type = donor.types.get('Int')!;
    const directive = donor.directives.get('skip')!;
    const copy = {
      ...base,
      types: new Map(base.types).set('Int', spread ? { ...type } : type),
      directives: new Map(base.directives).set('skip', spread ? { ...directive } : directive),
    };
    for (const graph of [
      copy,
      extendSchema(copy, parseSchemaExtension('extend type Query { y: Int }')),
    ]) {
      expect(validateSchema(graph).map(issue => issue.code)).toEqual([code]);
      if (graph === copy) expect(validateSchema(graph)).not.toBe(validateSchema(graph));
      else expect(validateSchema(graph)).toBe(validateSchema(graph));
    }
  }
  expect(validateSchema(base)).toEqual([]);
});

it('uses the visible root set of a structural copy across later conventional root additions', () => {
  const base = schemaFromSDL(parseSchemaExtension('schema { query: Query } type Query { a: Int }'));
  const copy = { ...base };
  const first = extendSchema(copy, parseSchemaExtension('extend type Query { b: Int }'));
  const child = extendSchema(first, parseSchemaExtension('type Mutation { set: Int }'));
  expect(child.roots).toEqual(base.roots);
  expect(schemaFromSDL(child.source).roots).toEqual(base.roots);
});

it('does not transfer construction facts through copied descriptors or a proxy', () => {
  const base = schemaFromSDL(
    parseSchemaExtension(
      'type Query { x: Int } type Query { y: Int } extend type Query { z: Int }',
    ),
  );
  const clone = Object.create(Object.getPrototypeOf(base), Object.getOwnPropertyDescriptors(base));
  for (const copy of [clone, new Proxy(base, {}), { ...base }]) {
    expect(validateSchema(copy)).toEqual([]);
    const child = extendSchema(copy, parseSchemaExtension('extend type Query { other: Int }'));
    expect(validateSchema(child)).toEqual([]);
    expect(child.source.definitions.map(node => node.extension)).toEqual([false, true]);
  }
  expect(validateSchema(base).map(issue => issue.code)).toEqual(['typeNamesUnique']);
});

it.each(['Query', 'Int', '__Type', '__Schema'])(
  'reserves a supplied %s before recognising standard types',
  name => {
    const base = schemaFromSDL(parseSchemaExtension('type Query { x: Int }'));
    const copy = { ...base, types: new Map(base.types).set('extra', { ...base.types.get(name)! }) };
    const child = extendSchema(copy, parseSchemaExtension('extend type Query { y: Int }'));
    for (const graph of [
      copy,
      child,
      extendSchema(child, parseSchemaExtension('extend type Query { z: Int }')),
    ]) {
      expect(validateSchema(graph).map(issue => [issue.code, issue.coordinate])).toEqual([
        ['typeNamesUnique', name],
      ]);
      expect(validateSchema(graph, ['typeNamesUnique'])).toEqual(validateSchema(graph));
    }
    expect(validateSchema(base)).toEqual([]);
  },
);

it('keeps the first Int and ignores applications and conflicting kinds on later records', () => {
  const base = schemaFromSDL(
    parseSchemaExtension('directive @tag on SCALAR type Query { x: Int }'),
  );
  const tagged = extendSchema(base, parseSchemaExtension('extend scalar Int @tag'));
  const conflict = schemaFromSDL(parseSchemaExtension('type Int { y: String }'));
  for (const [first, second] of [
    [base, tagged],
    [tagged, base],
    [base, conflict],
  ]) {
    const copy = { ...first, types: new Map(first.types).set('extra', second.types.get('Int')!) };
    const child = extendSchema(copy, parseSchemaExtension('extend type Query { z: Int }'));
    for (const graph of [copy, child]) {
      expect(validateSchema(graph, ['typeNamesUnique']).map(issue => issue.coordinate)).toEqual([
        'Int',
      ]);
      expect(printSchema(graph).includes('extend scalar Int @tag')).toBe(first === tagged);
    }
    expect(child.types.get('Int')?.kind).toBe(Kind.ScalarType);
  }
  expect(printSchema(base)).not.toContain('extend scalar Int');
});

it('imports a foreign Query as a definition even when the record says extension', () => {
  const base = schemaFromSDL(parseSchemaExtension('type Query { x: Int }'));
  const query = { ...base.types.get('Query')!, extension: true };
  const copy = { ...base, types: new Map(base.types).set('Query', query) };
  const child = extendSchema(copy, parseSchemaExtension('extend type Query { y: Int }'));
  expect(validateSchema(copy)).toEqual([]);
  expect(validateSchema(child)).toEqual([]);
  expect(child.roots.query).toBe('Query');
  const root = child.types.get('Query');
  expect(root?.kind === Kind.ObjectType && root.fields.map(field => field.name)).toEqual([
    'x',
    'y',
  ]);
  expect(query.extension).toBe(true);
});

it('imports a foreign custom directive as a definition through later extensions', () => {
  const base = schemaFromSDL(
    parseSchemaExtension('directive @tag on FIELD_DEFINITION type Query { x: Int @tag }'),
  );
  const tag = { ...base.directives.get('tag')!, extension: true };
  const copy = { ...base, directives: new Map(base.directives).set('tag', tag) };
  const child = extendSchema(copy, parseSchemaExtension('extend type Query { y: Int @tag }'));
  expect(validateSchema(copy)).toEqual([]);
  expect(validateSchema(child)).toEqual([]);
  expect(child.directives.get('tag')?.extension).toBe(false);
  expect(tag.extension).toBe(true);
});

it('reads only config fields when importing foreign type, field and directive records', () => {
  const base = schemaFromSDL(
    parseSchemaExtension(`
    directive @tag on FIELD_DEFINITION
    type Query { test(x: In): Result @tag }
    input In @oneOf { n: Int }
    enum Result { A B }
    scalar Extra
    union Choice = Query
  `),
  );
  function guarded<T extends object>(record: T): T {
    const result = { ...record };
    for (const key of [
      'extension',
      'isOneOf',
      'fieldMap',
      'valueMap',
      'argumentMap',
      'builtin',
      'owner',
      'profile',
    ]) {
      Object.defineProperty(result, key, {
        enumerable: true,
        get() {
          throw new Error('Read ' + key);
        },
      });
    }
    return result;
  }
  const types = new Map(base.types);
  for (const [name, type] of types) {
    types.set(
      name,
      guarded(type.kind === Kind.ObjectType ? { ...type, fields: type.fields.map(guarded) } : type),
    );
  }
  const directives = new Map(base.directives);
  for (const [name, directive] of directives) directives.set(name, guarded(directive));
  const copy = {
    ...base,
    types,
    directives,
    roots: guarded(base.roots),
    get buildErrors(): never {
      throw new Error('Read build errors');
    },
    get possibleTypes(): never {
      throw new Error('Read possible types');
    },
    get interfaceImplementations(): never {
      throw new Error('Read implementers');
    },
  };
  expect(validateSchema(copy)).toEqual([]);
  const child = extendSchema(copy, parseSchemaExtension('extend type Query { more: Result @tag }'));
  expect(validateSchema(child)).toEqual([]);
  expect(child.types.get('In')).toMatchObject({ isOneOf: true });
  expect(child.types.get('Extra')).not.toHaveProperty('owner');
  expect(child.types.get('Choice')).not.toHaveProperty('profile');
});
