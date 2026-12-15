import { expect, test } from 'vitest';
import {
  astFromValue, GraphQLInt, GraphQLList, GraphQLObjectType, GraphQLSchema, type GraphQLInputType,
  buildClientSchema, buildSchema, fromNativeNode, introspectionFromSchema, Kind, print, printSchema,
  toNativeNode, typeFromAST, validateSchema, valueFromAST, valueFromASTUntyped, visit, type TypeNode,
} from '../../index';

const depth = 12000;
const wrapped = '['.repeat(depth) + 'Int!' + ']!'.repeat(depth);
const source = 'type Query { a: ' + wrapped + ' }';

test('prints deeply wrapped schema fields', () => {
  const schema = buildSchema(source);
  const field = schema.getQueryType()!.getFields().a;
  expect(printSchema(schema)).toContain(wrapped);
  expect(String(field.type)).toBe(wrapped);
});

test('materializes every wrapper in introspection order', () => {
  const result = introspectionFromSchema(buildSchema(source));
  let type = result.__schema.types.find(item => item.name === 'Query')!.fields![0].type;
  let count = 0;
  while (type.kind === 'NON_NULL' && type.ofType?.kind === 'LIST') {
    count++;
    type = type.ofType.ofType!;
  }
  expect(count).toBe(depth);
  expect(type.ofType?.name).toBe('Int');
  expect(printSchema(buildClientSchema(result))).toContain(wrapped);
});

test('compares deep interface argument and return types', () => {
  const field = ' { a(arg: ' + wrapped + '): ' + wrapped + ' }';
  expect(validateSchema(buildSchema('interface A' + field + ' type Query implements A' + field))).toEqual([]);
});

test('prints, resolves and visits a caller-built list type iteratively', () => {
  let type: TypeNode = { kind: Kind.NAMED_TYPE, name: { kind: Kind.NAME, value: 'Int' } };
  for (let i = 0; i < depth; i++) type = { kind: Kind.LIST_TYPE, type };
  const text = '['.repeat(depth) + 'Int' + ']'.repeat(depth);
  expect(print(type)).toBe(text);
  expect(print(fromNativeNode(toNativeNode(type)))).toBe(text);
  const schema = buildSchema(source);
  expect(String(typeFromAST(schema, type))).toBe(text);
  const edited = visit(type, { Name(node) { return { ...node, value: 'Missing' }; } });
  expect(typeFromAST(schema, edited)).toBeUndefined();
});

test('coerces singleton defaults through deeply wrapped lists', () => {
  const schema = buildSchema('type Query { a(x: ' + wrapped + ' = 1): Int }');
  const argument = schema.getQueryType()!.getFields().a.args[0];
  const literal = { kind: Kind.INT, value: '1' } as const;
  expect(astFromValue(1, argument.type)).toEqual(literal);
  for (let value of [valueFromAST(literal, argument.type), argument.defaultValue]) {
    for (let i = 0; i < depth; i++) value = (value as unknown[])[0];
    expect(value).toBe(1);
  }
});

test('converts explicit nested list defaults in both directions', () => {
  let type: GraphQLInputType = GraphQLInt;
  let input: unknown = 1;
  for (let i = 0; i < depth; i++) {
    type = new GraphQLList(type);
    input = [input];
  }
  const text = '['.repeat(depth) + '1' + ']'.repeat(depth);
  const literal = astFromValue(input, type)!;
  expect(print(fromNativeNode(toNativeNode(literal)))).toBe(text);
  for (let value of [valueFromAST(literal, type), valueFromASTUntyped(literal)]) {
    for (let i = 0; i < depth; i++) value = (value as unknown[])[0];
    expect(value).toBe(1);
  }
  const query = new GraphQLObjectType({ name: 'Query', fields: {
    a: { type: GraphQLInt, args: { x: { type, defaultValue: input } } },
  } });
  const schema = new GraphQLSchema({ query });
  expect(validateSchema(schema)).toEqual([]);
  expect(printSchema(schema)).toContain(' = ' + text);
});
