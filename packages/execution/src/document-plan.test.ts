// @ref LLP 0009#operation-recipes
import { Kind, type Document } from '@gqqql/ast';
import { parse } from '@gqqql/query-parser';
import { schemaFromSDL } from '@gqqql/schema';
import { parseSchema } from '@gqqql/schema-parser';
import type { ValidationRule } from '@gqqql/validation';
import { expect, test, vi } from 'vitest';
import { execute } from './index';
import { findOperationRecipe } from './operation-recipe';

const schema = schemaFromSDL(parseSchema('type Query { row: Row } type Row { one: Int two: Int row: Row }'));
const query = 'query Read($show: Boolean!) { row { one ... @include(if: $show) { one two } row { one } } }';

test('admits a frozen parser-owned direct document on its second execution', async () => {
  const document = parse('{ row { one } }');
  expect(Object.getPrototypeOf(document)).toBe(Object.prototype);
  expect(Reflect.ownKeys(document)).toEqual(['kind', 'definitions']);
  Object.freeze(document);
  const request = { schema, document, root: { row: { one: 12 } } };
  const expected = { data: { row: { one: 12 } } };
  expect(await execute(request)).toEqual(expected);
  expect(await execute(request)).toEqual(expected);
  expect(findOperationRecipe(document, schema, null)).toMatchObject({ operation: document.definitions[0] });
});

test('reuses structural work while binding current resolvers and variables only for the request', async () => {
  const document = parse(query);
  const root = { row: { row: {}, two: 10 } };
  for (let i = 0; i < 7; i++) {
    const show = i % 2 === 0;
    const one = vi.fn(() => i);
    const result = await execute({
      schema, document, root, variables: { show }, plainResolvers: { 'Row.one': one },
    });
    expect(result).toEqual({ data: { row: { one: i, ...(show && { two: 10 }), row: { one: i } } } });
    expect(one).toHaveBeenCalledTimes(2);
  }
  expect(findOperationRecipe(document, schema, null)).toMatchObject({ operation: document.definitions[0] });
});

test('does not borrow another schema or selected operation’s plan', async () => {
  const document = parse('query A { row { x: one } } query B { row { x: two } }');
  const other = schemaFromSDL(parseSchema('type Query { row: Row } type Row { one: String two: String }'));
  for (const [active, operationName, row, expected] of [
    [schema, 'A', { one: 7, two: 8 }, 7],
    [schema, 'B', { one: 7, two: 8 }, 8],
    [other, 'B', { one: 'a', two: 'b' }, 'b'],
    [other, 'A', { one: 'a', two: 'b' }, 'a'],
  ] as const) {
    for (let call = 0; call < 4; call++) {
      expect(await execute({ schema: active, document, operationName, root: { row } })).toEqual({ data: { row: { x: expected } } });
    }
    expect(findOperationRecipe(document, active, operationName)).toMatchObject({
      operation: document.definitions[operationName === 'A' ? 0 : 1],
    });
  }
});

test('does not treat caller-created editable ASTs as parser-owned plans', async () => {
  const document: Document = { ...parse('{ row { one } }') };
  for (let call = 0; call < 4; call++) {
    expect(await execute({ schema, document, root: { row: { one: 1, two: 2 } } })).toEqual({ data: { row: { one: 1 } } });
  }
  const operation = document.definitions[0];
  if (operation.kind !== Kind.Operation) throw new Error('Expected an operation');
  const parent = operation.selectionSet.selections[0];
  if (parent.kind !== Kind.Field) throw new Error('Expected a field');
  const field = parent.selectionSet!.selections[0];
  (field as { name: string }).name = 'two';
  expect(await execute({ schema, document, root: { row: { one: 1, two: 2 } } })).toEqual({ data: { row: { two: 2 } } });
});

test('runs configured validation even when the same operation already has a plan', async () => {
  const document = parse('{ row { one } }');
  for (let call = 0; call < 4; call++) await execute({ schema, document });
  const rule = vi.fn<ValidationRule>(context => {
    context.report('host rule');
    return {};
  });
  expect(await execute({ schema, document, validate: { rules: [rule] } })).toMatchObject({ errors: [{ message: 'host rule' }] });
  expect(rule).toHaveBeenCalledOnce();
});

test('binds the current variables to scalar arguments without changing defaults or errors', async () => {
  const localSchema = schemaFromSDL(parseSchema('type Query { echo(n: Int! = 7, flag: Boolean, key: ID): String }'));
  const source = 'query Bind($n: Int, $flag: Boolean, $key: ID) { echo(n: $n, flag: $flag, key: $key) }';
  const document = parse(source);
  const echo = vi.fn((_parent, args) => {
    expect(Object.getPrototypeOf(args)).toBeNull();
    expect(Object.isFrozen(args)).toBe(true);
    return JSON.stringify(args);
  });
  const request = { schema: localSchema, document, plainResolvers: { 'Query.echo': echo } };
  expect(await execute(request)).toEqual({ data: { echo: '{"n":7}' } });
  expect(await execute(request)).toEqual({ data: { echo: '{"n":7}' } });
  const recipe = findOperationRecipe(document, localSchema, null);
  expect(recipe?.fieldInputs?.size).toBe(1);
  expect(await execute({ ...request, variables: { n: 9, flag: false, key: 23 } }))
    .toEqual({ data: { echo: '{"n":9,"flag":false,"key":"23"}' } });
  for (const variables of [{ n: null }, { n: 'bad' }, Object.create({ n: 99 }) as { n?: number }]) {
    expect(await execute({ ...request, variables })).toEqual(await execute({ ...request, document: parse(source), variables }));
  }
});

test('does not retain a plan that exceeds the bounded structure budget', async () => {
  const document = parse('{ row { ' + Array.from({ length: 256 }, (_, i) => 'field' + i + ': one').join(' ') + ' } }');
  for (let call = 0; call < 5; call++) expect((await execute({ schema, document })).data).toEqual({ row: null });
  expect(findOperationRecipe(document, schema, null)).toBeUndefined();
});

test('never retains previous rich, plain or batch bindings for fixed scopes', async () => {
  const document = parse('{ row { a: one row { b: one } } }');
  const root = { row: { one: 1, row: { one: 2 } } };
  for (let call = 0; call < 4; call++) await execute({ schema, document, root });
  expect(findOperationRecipe(document, schema, null)).toMatchObject({ operation: document.definitions[0] });
  const result = await execute({
    schema, document, root, context: 4,
    resolvers: { 'Row.one': (_, __, context, field) => field.path().length + context },
    plainResolvers: { 'Row.one': () => 999 },
  });
  expect(result).toEqual({ data: { row: { a: 6, row: { b: 7 } } } });
  expect(await execute({
    schema, document, root, batchResolvers: { 'Row.one': (_field, parents) => parents.map(() => 3) },
  })).toEqual({ data: { row: { a: 3, row: { b: 3 } } } });
  expect(await execute({ schema, document, root })).toEqual({ data: { row: { a: 1, row: { b: 2 } } } });
});
