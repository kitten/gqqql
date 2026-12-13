// @ref LLP 0019#builder-composition-and-native-bundle
import { Kind, type ConstValue } from '@gqqql/ast';
import { execute } from '@gqqql/execution';
import { operationCost } from '@gqqql/execution/internal';
import { parse } from '@gqqql/query-parser';
import { schemaValidationRequired, validateSchema } from '@gqqql/schema/internal';
import { expect, it } from 'vitest';
import { createBuilder } from '../index';

it('rejects sparse list defaults before they can become runnable schema values', () => {
  const t = createBuilder();
  expect(() => t.arg({ type: [t.nonNull(t.int)], default: new Array<number>(1) }))
    .toThrow('List defaults cannot contain missing items');
});

it('checks sparse structural list defaults at the field coordinate', () => {
  const t = createBuilder(), Query = t.objectRef<{}>()('Query');
  const query = t.queryType(Query, { fields: f => ({ value: f.int({
    args: { values: t.arg({ type: [t.int], defaultLiteral: { kind: Kind.List, items: new Array<ConstValue>(1) } }) },
    resolve: () => 1,
  }) }) });
  expect(() => t.schema({ query, types: [] })).toThrow('Query.value(values:): incompatible defaultLiteral');
});

it('checks structural defaults at their argument coordinate before marking the schema', () => {
  const t = createBuilder(), Query = t.objectRef<{}>()('Query');
  const query = t.queryType(Query, { fields: f => ({
    value: f.int({ args: { count: t.arg({ type: t.int, defaultLiteral: { kind: Kind.String, value: 'bad', block: false } }) },
      resolve: (_, args) => args.count }),
  }) });
  expect(() => t.schema({ query, types: [] })).toThrow('Query.value(count:): incompatible defaultLiteral');
});

it('rejects recursive input graphs that admit no finite value', () => {
  type Loop = { next: Loop };
  const t = createBuilder(), Loop = t.inputRef<Loop>()('Loop');
  const input = t.inputType(Loop, { fields: f => ({ next: f.field({ type: t.nonNull(Loop) }) }) });
  const Query = t.objectRef<{}>()('Query');
  const query = t.queryType(Query, { fields: f => ({ value: f.int({ resolve: () => 1 }) }) });
  expect(() => t.schema({ query, types: [input] })).toThrow('Loop has no finite input value');
});

it('rejects a fractional structural Int default at its schema coordinate', () => {
  const t = createBuilder(), Query = t.objectRef<{}>()('Query');
  const query = t.queryType(Query, { fields: f => ({
    value: f.int({ args: { count: t.arg({ type: t.int, defaultLiteral: { kind: Kind.Int, value: '1.5' } }) },
      resolve: (_, args) => args.count }),
  }) });
  expect(() => t.schema({ query, types: [] })).toThrow('Query.value(count:): incompatible defaultLiteral');
});

it('keeps readonly policies by reference and applies omitted limits at execution', () => {
  const policy = { pagination: { sizeArgument: 'first' }, bulkIds: { argument: 'ids' } } as const;
  const t = createBuilder(), Query = t.objectRef<{}>()('Query');
  const query = t.queryType(Query, { fields: f => ({
    size: f.int({ args: { first: t.arg({ type: t.int }), ids: t.arg({ type: [t.id] }) }, fieldPolicies: policy,
      resolve: (_, args) => args.first }),
  }) });
  const bundle = t.schema({ query, types: [] });
  expect(bundle.schema.fieldPolicies?.['Query.size']).toBe(policy);
  expect(Object.isFrozen(policy.pagination)).toBe(false);
  expect(schemaValidationRequired(bundle.schema)).toBe(false);
  expect(validateSchema(bundle.schema)).toEqual([]);
  const request = { ...bundle, document: parse('{size}'), [operationCost]: Infinity };
  expect(execute(request)).toEqual({ data: { size: 20 } });
});

it('does not coerce scalar defaults during construction or copy scalar results', () => {
  const value = { value: 7 };
  let coerced = 0;
  const t = createBuilder(), JSONValue = t.scalarRef<typeof value>()('JSONValue');
  const scalar = t.scalarType(JSONValue, { coerceInput: () => value,
    coerceLiteral: () => { coerced++; return value; }, coerceResult: result => result });
  const Query = t.objectRef<{}>()('Query');
  const query = t.queryType(Query, { fields: f => ({
    value: f.field({ type: JSONValue, args: { input: t.arg({ type: JSONValue, defaultLiteral: { kind: Kind.String, value: 'opaque', block: false } }) },
      resolve: (_, args) => args.input }),
  }) });
  const bundle = t.schema({ query, types: [scalar] });
  expect(coerced).toBe(0);
  const result = execute({ ...bundle, document: parse('{value}') });
  expect(result).toEqual({ data: { value } });
  if ('data' in result) expect(result.data?.value).toBe(value);
  expect(Object.isFrozen(value)).toBe(false);
});

it('preserves explicitly supplied error locations and paths', () => {
  const failure = Object.assign(new Error('host failure'), { locations: [{ line: 4, column: 2 }], path: ['provided'] });
  const t = createBuilder(), Query = t.objectRef<{}>()('Query');
  const fields = (): Readonly<Record<string, unknown>> => { throw failure; };
  expect(() => t.queryType(Query, { fields })).toThrow(failure);
  expect(failure.locations).toEqual([{ line: 4, column: 2 }]);
  expect(failure.path).toEqual(['provided']);
});
