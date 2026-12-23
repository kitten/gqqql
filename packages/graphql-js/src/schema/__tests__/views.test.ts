import { expect, test, vi } from 'vitest';
import {
  buildSchema,
  isEnumType,
  isInputObjectType,
  isRequiredInputField,
  isScalarType,
  lexicographicSortSchema,
  printSchema,
} from '../index';

test('keeps projected defaults lazy and independently writable on each input site', () => {
  const schema = buildSchema(`
    scalar Token
    directive @tag(key: Token = "D") on INPUT_FIELD_DEFINITION | ENUM_VALUE
    input Filter { key: Token! = "I" @tag }
    enum Choice { A @tag }
    type Query { select(key: Token = "Q", filter: Filter): Choice }
  `);
  const token = schema.getType('Token');
  const filter = schema.getType('Filter');
  const choice = schema.getType('Choice');
  if (!isScalarType(token) || !isInputObjectType(filter) || !isEnumType(choice))
    throw new Error('Missing types');
  const coerce = (token.parseLiteral = vi.fn(() => 'coerced'));
  const input = filter.getFields().key;
  const arg = schema.getQueryType()!.getFields().select.args[0];
  const directive = schema.getDirective('tag')!.args[0];
  expect(Object.getPrototypeOf(filter.getFields())).toBeNull();
  expect(input.astNode?.directives?.[0].name.value).toBe('tag');
  expect(choice.getValue('A')).toBe(choice.getValues()[0]);
  expect(choice.getValue('A')?.astNode?.directives?.[0].name.value).toBe('tag');
  expect(isRequiredInputField(input)).toBe(false);
  expect(input.default?.literal).toMatchObject({ value: 'I' });
  input.defaultValue = 0;
  arg.default = undefined;
  expect(arg.default).toBeUndefined();
  expect(filter.toConfig().fields.key.defaultValue).toBe(0);
  expect(coerce).not.toHaveBeenCalled();
  expect(arg.defaultValue).toBe('coerced');
  expect(directive.defaultValue).toBe('coerced');
  expect(schema.getDirective('tag')!.toConfig().args.key.defaultValue).toBe('coerced');
  expect(coerce).toHaveBeenCalledTimes(2);
});

test('sorts nested arguments even under ordered fields and leaves the original schema intact', () => {
  const schema = buildSchema(`
    directive @tag(z: Int, a: Int) on FIELD | QUERY
    enum State { Z A }
    input Filter { z: Int a: Int }
    type Query { a(z: Int, a: Int): State z(filter: Filter): State }
  `);
  const original = printSchema(schema);
  const fields = schema.getQueryType()!.getFields();
  fields.a.resolve = () => 'A';
  const sorted = lexicographicSortSchema(schema);
  const next = sorted.getQueryType()!.getFields();
  expect(next.a.args.map(arg => arg.name)).toEqual(['a', 'z']);
  expect(next.a.resolve).toBe(fields.a.resolve);
  expect(sorted.getDirective('tag')!.args.map(arg => arg.name)).toEqual(['a', 'z']);
  const state = sorted.getType('State');
  const filter = sorted.getType('Filter');
  if (!isEnumType(state) || !isInputObjectType(filter)) throw new Error('Missing types');
  expect(state.getValues().map(value => value.name)).toEqual(['A', 'Z']);
  expect(Object.keys(filter.getFields())).toEqual(['a', 'z']);
  expect(printSchema(lexicographicSortSchema(sorted))).toBe(printSchema(sorted));
  expect(printSchema(schema)).toBe(original);
});
