import { expect, test } from 'vitest';
import { Kind } from '@gqqql/ast';
import { resolveFeatures } from '@gqqql/ast/internal';
import { validateSchema } from '@gqqql/schema';
import {
  bindNativeField,
  createNativeFieldTemplate,
  createNativeType,
  createNativeTypeRef,
  finishBuilderSchema,
  ownerExtensions,
  schemaValidationRequired,
  selectDirectives,
} from '@gqqql/schema/internal';
import { parse, type ConstDirectiveNode } from '../../language';
import {
  buildSchema,
  extendSchema,
  GraphQLDirective,
  GraphQLEnumType,
  GraphQLFloat,
  GraphQLInputObjectType,
  GraphQLInterfaceType,
  GraphQLList,
  GraphQLObjectType,
  type GraphQLArgument,
  type GraphQLOutputType,
  GraphQLScalarType,
  GraphQLSchema,
  GraphQLUnionType,
  toNativeSchema,
  wrapSchema,
} from '../index';

type Site = { readonly directives?: readonly ConstDirectiveNode[] };
function groups(owner: { astNode?: Site | null; extensionASTNodes: readonly Site[] }) {
  return [owner.astNode, ...owner.extensionASTNodes].map(node =>
    node?.directives?.map(use => {
      const arg = use.arguments?.[0].value;
      return arg && 'value' in arg ? arg.value : use.name.value;
    }),
  );
}

test('preserves definition and extension applications when rebuilding and extending a schema twice', () => {
  const config = buildSchema(`
    directive @tag(n: Int) repeatable on SCHEMA | OBJECT | DIRECTIVE_DEFINITION | SCALAR
    schema @tag(n: 1) { query: Query }
    type Query @tag(n: 1) { field: String }
    directive @other @tag(n: 1) on FIELD
    extend schema @tag(n: 2) @tag(n: 3)
    extend type Query @tag(n: 2) @tag(n: 3) { more: Int }
    extend directive @other @tag(n: 2) @tag(n: 3)
    extend directive @skip @tag(n: 2) @tag(n: 3)
    extend scalar Float @tag(n: 2) @tag(n: 3)
  `).toConfig();
  let schema = new GraphQLSchema({
    ...config,
    directives: config.directives.filter(node => node.name !== 'include'),
  });
  for (const n of [4, 5]) {
    schema = extendSchema(
      schema,
      parse(`
      extend schema @tag(n: ${n})
      extend type Query @tag(n: ${n})
      extend directive @other @tag(n: ${n})
      extend directive @skip @tag(n: ${n})
      extend scalar Float @tag(n: ${n})
    `),
    );
  }
  expect(validateSchema(toNativeSchema(schema))).toEqual([]);
  expect(schema.getDirective('include')).toBeUndefined();
  expect(Object.keys(schema.getQueryType()!.getFields())).toEqual(['field', 'more']);
  for (const owner of [schema, schema.getQueryType()!, schema.getDirective('other')!]) {
    expect(groups(owner)).toEqual([['1'], ['2', '3'], ['4'], ['5']]);
  }
  for (const owner of [schema.getDirective('skip')!, schema.getType('Float')!]) {
    expect(groups(owner)).toEqual([undefined, ['2', '3'], ['4'], ['5']]);
  }
});

test('leaves runtime metadata in its original extension and discards applications on duplicate records', () => {
  const config = buildSchema(`
    type Query { value: Link }
    scalar Link
    extend scalar Link @specifiedBy(url: "link")
    directive @d on FIELD
    extend directive @d @deprecated
  `).toConfig();
  const duplicate = new GraphQLDirective(
    config.directives.find(node => node.name === 'd')!.toConfig(),
  );
  const schema = new GraphQLSchema({ ...config, directives: [...config.directives, duplicate] });
  const graph = toNativeSchema(schema);
  expect(validateSchema(graph).map(error => error.code)).toEqual(['directiveNamesUnique']);
  expect(ownerExtensions(graph, '@d')).toHaveLength(1);
  expect(ownerExtensions(graph, 'Link')).toHaveLength(1);
});

test('retains the same graph for unchanged selection and checks changed directive membership', () => {
  const graph = toNativeSchema(
    buildSchema(`
    directive @tag repeatable on OBJECT
    extend directive @tag @deprecated
    type Query @tag { x: Int }
    extend type Query @tag
  `),
  );
  const names = [...graph.directives.keys()];
  expect(selectDirectives(graph, names)).toBe(graph);
  const sorted = selectDirectives(graph, [...names].reverse());
  expect([...sorted.directives.keys()]).toEqual([...names].reverse());
  expect(schemaValidationRequired(sorted)).toBe(true);
  expect(ownerExtensions(sorted, 'Query')).toBe(ownerExtensions(graph, 'Query'));
  const missing = selectDirectives(
    sorted,
    names.filter(name => name !== 'tag'),
  );
  expect(schemaValidationRequired(missing)).toBe(true);
  expect(ownerExtensions(missing, '@tag')).toEqual([]);
  expect(ownerExtensions(graph, '@tag')).toHaveLength(1);
  expect(validateSchema(missing).map(error => error.code)).toEqual([
    'directivesDefined',
    'directivesDefined',
  ]);
  expect(validateSchema(graph)).toEqual([]);
});

test('keeps the proof when the shim restores directive order after native extension', () => {
  const int = createNativeTypeRef({}, Kind.NamedType, 'Int', 'scalar');
  const query = createNativeType(
    Kind.ObjectType,
    'Query',
    undefined,
    [],
    [bindNativeField('x', createNativeFieldTemplate({}, int))],
  );
  const base = finishBuilderSchema(
    new Map([['Query', query]]),
    { query: 'Query' },
    resolveFeatures(),
    null,
    undefined,
  );
  const tagged = extendSchema(wrapSchema(base), parse('directive @tag on OBJECT'));
  expect(tagged.getDirectives().map(d => d.name)).toEqual([...base.directives.keys(), 'tag']);
  expect(schemaValidationRequired(toNativeSchema(tagged))).toBe(false);
  const child = extendSchema(tagged, parse('extend type Query { y: Int }'));
  expect(schemaValidationRequired(toNativeSchema(child))).toBe(false);
  const reduced = selectDirectives(toNativeSchema(child), [...base.directives.keys()]);
  expect(schemaValidationRequired(reduced)).toBe(true);
  expect(validateSchema(reduced)).toEqual([]);
});

test('keeps an explicit standard directive annotation on its definition through repeated config imports', () => {
  let schema = buildSchema(`
    directive @tag(n: Int) repeatable on DIRECTIVE_DEFINITION
    directive @skip(if: Boolean!) @tag(n: 1) on FIELD | FRAGMENT_SPREAD | INLINE_FRAGMENT
    extend directive @skip @tag(n: 2)
    type Query { x: Int }
  `);
  const expected = [['1'], ['2']];
  for (const n of [3, 4]) {
    schema = extendSchema(
      new GraphQLSchema(schema.toConfig()),
      parse('extend directive @skip @tag(n: ' + n + ')'),
    );
    expected.push([String(n)]);
    expect(validateSchema(toNativeSchema(schema))).toEqual([]);
    expect(groups(schema.getDirective('skip')!)).toEqual(expected);
    expect(ownerExtensions(toNativeSchema(schema), '@skip')).toHaveLength(n - 1);
  }
});

test('keeps extension validation sites when importing application headers', () => {
  const schema = buildSchema(
    'input Choice { a: Int } type Query { x: Int } extend input Choice @oneOf',
    { assumeValidSDL: true },
  );
  const rebuilt = toNativeSchema(new GraphQLSchema(schema.toConfig()));
  expect(validateSchema(rebuilt).map(issue => issue.code)).toContain('extensionOneOf');
});

test('applies annotations on specified scalars in caller order across imports and extensions', () => {
  const config = buildSchema(
    'directive @tag(n: Int) repeatable on SCALAR type Query { x: Int }',
  ).toConfig();
  const [astNode, extension] = parse(
    'scalar Float @tag(n: 1) extend scalar Float @tag(n: 2)',
  ).definitions;
  if (astNode.kind !== 'ScalarTypeDefinition' || extension.kind !== 'ScalarTypeExtension')
    throw new Error('Expected Float');
  const scalar = new GraphQLScalarType({
    ...GraphQLFloat.toConfig(),
    astNode,
    extensionASTNodes: [extension],
  });
  let schema = new GraphQLSchema({
    ...config,
    types: [...config.types.filter(type => type.name !== 'Float'), scalar],
  });
  for (const n of [3, 4]) {
    const native = toNativeSchema(schema);
    expect(validateSchema(native)).toEqual([]);
    expect(native.types.get('Float')!.directives.map(use => use.arguments[0].value)).toMatchObject(
      Array.from({ length: n - 1 }, (_, i) => ({ value: String(i + 1) })),
    );
    const next = extendSchema(schema, parse('extend scalar Float @tag(n: ' + n + ')'));
    expect(groups(next.getType('Float')!)).toEqual(
      Array.from({ length: n }, (_, i) => [String(i + 1)]),
    );
    schema = new GraphQLSchema(next.toConfig());
  }
});

test('collects deeply linked programmatic types and wrapper references in declaration order', () => {
  let child: GraphQLOutputType = GraphQLFloat;
  for (let i = 0; i < 7000; i++) child = new GraphQLList(child);
  for (let i = 0; i < 7000; i++)
    child = new GraphQLObjectType({ name: 'T' + i, fields: { child: { type: child } } });
  const schema = new GraphQLSchema({ query: child as GraphQLObjectType });
  expect(Object.keys(schema.getTypeMap()).slice(0, 3)).toEqual(['T6999', 'T6998', 'T6997']);
  expect(toNativeSchema(schema).types.has('T0')).toBe(true);
});

test('visits interfaces before evaluating object fields and reports the first duplicate', () => {
  const face = new GraphQLInterfaceType({ name: 'Node', fields: {} });
  const query = new GraphQLObjectType({
    name: 'Query',
    interfaces: [face],
    fields: () => {
      throw new Error('fields evaluated too soon');
    },
  });
  const duplicate = new GraphQLScalarType({ name: 'Node' });
  expect(() => new GraphQLSchema({ query, types: [duplicate] }).getTypeMap()).toThrow(
    'Schema contains multiple types named "Node".',
  );
});

test('serializes the first matching live enum member', () => {
  const type = new GraphQLEnumType({
    name: 'E',
    values: { A: { value: NaN }, B: { value: -0 }, C: { value: 0 } },
  });
  expect(type.serialize(NaN)).toBe('A');
  expect(type.serialize(0)).toBe('B');
  type.getValue('A')!.value = 0;
  expect(type.serialize(-0)).toBe('A');
  expect(() => type.serialize(NaN)).toThrow('Invalid output value for enum E.');
});

test.each(['interface', 'union'])(
  'collects the first %s branch before reading later members',
  kind => {
    const duplicate = new GraphQLObjectType({ name: 'Duplicate', fields: {} });
    const first = new GraphQLObjectType({ name: 'Duplicate', fields: {} });
    const face = new GraphQLInterfaceType({ name: 'Face', fields: { child: { type: first } } });
    const owner =
      kind === 'interface'
        ? new GraphQLObjectType({ name: 'Query', fields: {}, interfaces: [face, face] })
        : new GraphQLUnionType({ name: 'Union', types: [first, first] });
    const members = owner instanceof GraphQLUnionType ? owner.getTypes() : owner.getInterfaces();
    Object.defineProperty(members, 1, {
      get() {
        throw new Error('later member');
      },
    });
    expect(() => new GraphQLSchema({ types: [duplicate, owner] }).getTypeMap()).toThrow(
      'Schema contains multiple types named "Duplicate".',
    );
  },
);

test.each(['output', 'input', 'argument'])(
  'collects a child before reading the next %s type',
  kind => {
    function fail(): never {
      throw new Error('first thunk');
    }
    const first = new GraphQLInputObjectType({ name: 'First', fields: fail });
    const inputs = { first: { type: first }, later: { type: GraphQLFloat } };
    const owner =
      kind === 'input'
        ? new GraphQLInputObjectType({ name: 'Input', fields: inputs })
        : new GraphQLObjectType({
            name: 'Query',
            fields:
              kind === 'argument'
                ? { field: { type: GraphQLFloat, args: inputs } }
                : {
                    first: { type: new GraphQLObjectType({ name: 'First', fields: fail }) },
                    later: { type: GraphQLFloat },
                  },
          });
    const later =
      owner instanceof GraphQLObjectType && kind === 'argument'
        ? owner.getFields().field.args[1]
        : owner.getFields().later;
    Object.defineProperty(later, 'type', {
      get() {
        throw new Error('later field');
      },
    });
    expect(() => new GraphQLSchema({ types: [owner] }).getTypeMap()).toThrow('first thunk');
  },
);

test('collects a child before reading its field arguments', () => {
  const first = new GraphQLObjectType({
    name: 'First',
    fields() {
      throw new Error('first thunk');
    },
  });
  const query = new GraphQLObjectType({ name: 'Query', fields: { child: { type: first } } });
  Object.defineProperty(query.getFields().child, 'args', {
    get() {
      throw new Error('later arguments');
    },
  });
  expect(() => new GraphQLSchema({ query }).getTypeMap()).toThrow('first thunk');
});

test('selects the first indexed enum value even when iteration is reversed', () => {
  class Reverse<T> extends Array<T> {
    override [Symbol.iterator]() {
      return this.slice().reverse().values();
    }
  }
  const type = new GraphQLEnumType({ name: 'E', values: { A: { value: 1 }, B: { value: 1 } } });
  const values = new Reverse(...type.getValues());
  type.getValues = () => values;
  expect(type.serialize(1)).toBe('A');
});

test('reads a matching NaN enum value once', () => {
  const type = new GraphQLEnumType({ name: 'E', values: { A: {} } });
  let reads = 0;
  Object.defineProperty(type.getValue('A')!, 'value', {
    get() {
      reads++;
      return NaN;
    },
  });
  expect(type.serialize(NaN)).toBe('A');
  expect(reads).toBe(1);
});

test('collects argument types from zero-length arrays with custom iterators', () => {
  const hidden = new GraphQLScalarType({ name: 'Hidden' });
  const query = new GraphQLObjectType({ name: 'Query', fields: { field: { type: GraphQLFloat } } });
  const args: GraphQLArgument[] = [];
  args[Symbol.iterator] = () =>
    [
      {
        name: 'arg',
        type: hidden,
        extensions: Object.create(null),
        defaultValue: undefined,
      },
    ].values();
  query.getFields().field.args = args;
  expect(new GraphQLSchema({ query }).getType('Hidden')).toBe(hidden);
});
