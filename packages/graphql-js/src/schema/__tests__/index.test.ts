import { expect, test } from 'vitest';
import {
  typeFromAST, visit, buildClientSchema, buildSchema, fromNativeNode, introspectionFromSchema, Kind, print, printSchema, toNativeNode, validateSchema, type TypeNode,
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

test('prints a caller-built list type without recursive conversion', () => {
  let type: TypeNode = { kind: Kind.NAMED_TYPE, name: { kind: Kind.NAME, value: 'Int' } };
  for (let i = 0; i < depth; i++) type = { kind: Kind.LIST_TYPE, type };
  const text = '['.repeat(depth) + 'Int' + ']'.repeat(depth);
  expect(print(type)).toBe(text);
  expect(print(fromNativeNode(toNativeNode(type)))).toBe(text);
});

test('resolves and visits type ASTs from callers', () => {
  const schema = buildSchema(source);
  let root: TypeNode = { kind: Kind.NAMED_TYPE, name: { kind: Kind.NAME, value: 'Int' } };
  for (let i = 0; i < depth; i++) root = { kind: Kind.LIST_TYPE, type: root };
  expect(String(typeFromAST(schema, root))).toBe(print(root));
  const edited = visit(root, { Name(node) { return { ...node, value: 'Missing' }; } });
  expect(typeFromAST(schema, edited)).toBeUndefined();
});
