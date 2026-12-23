// @ref LLP 0019#builder-composition-and-native-bundle
import { Kind, type ConstValue } from '@gqqql/ast';
import { execute } from '@gqqql/execution';
import { operationCost } from '@gqqql/execution/internal';
import { parse } from '@gqqql/query-parser';
import { parseSchemaExtension } from '@gqqql/schema-parser';
import {
  extendSchema,
  fieldPolicyDeclarations,
  schemaValidationRequired,
  validateSchema,
} from '@gqqql/schema/internal';
import { expect, it } from 'vitest';
import { createBuilder } from '../index';

it('rejects sparse list defaults before they can become runnable schema values', () => {
  const t = createBuilder();
  expect(() => t.arg({ type: [t.nonNull(t.int)], default: new Array<number>(1) })).toThrow(
    'List defaults cannot contain missing items',
  );
});

it('checks sparse structural list defaults at the field coordinate', () => {
  const t = createBuilder(),
    Query = t.objectRef<{}>()('Query');
  const query = t.queryType(Query, {
    fields: f => ({
      value: f.int({
        args: {
          values: t.arg({
            type: [t.int],
            defaultLiteral: { kind: Kind.List, items: new Array<ConstValue>(1) },
          }),
        },
        resolve: () => 1,
      }),
    }),
  });
  expect(() => t.schema({ query, types: [] })).toThrow(
    'Query.value(values:): incompatible defaultLiteral',
  );
});

it('checks structural defaults at their argument coordinate before marking the schema', () => {
  const t = createBuilder(),
    Query = t.objectRef<{}>()('Query');
  const query = t.queryType(Query, {
    fields: f => ({
      value: f.int({
        args: {
          count: t.arg({
            type: t.int,
            defaultLiteral: { kind: Kind.String, value: 'bad', block: false },
          }),
        },
        resolve: (_, args) => args.count,
      }),
    }),
  });
  expect(() => t.schema({ query, types: [] })).toThrow(
    'Query.value(count:): incompatible defaultLiteral',
  );
});

it('rejects recursive input graphs that admit no finite value', () => {
  type Loop = { next: Loop };
  const t = createBuilder(),
    Loop = t.inputRef<Loop>()('Loop');
  const input = t.inputType(Loop, { fields: f => ({ next: f.field({ type: t.nonNull(Loop) }) }) });
  const Query = t.objectRef<{}>()('Query');
  const query = t.queryType(Query, { fields: f => ({ value: f.int({ resolve: () => 1 }) }) });
  expect(() => t.schema({ query, types: [input] })).toThrow('Loop has no finite input value');
});

it('rejects a fractional structural Int default at its schema coordinate', () => {
  const t = createBuilder(),
    Query = t.objectRef<{}>()('Query');
  const query = t.queryType(Query, {
    fields: f => ({
      value: f.int({
        args: { count: t.arg({ type: t.int, defaultLiteral: { kind: Kind.Int, value: '1.5' } }) },
        resolve: (_, args) => args.count,
      }),
    }),
  });
  expect(() => t.schema({ query, types: [] })).toThrow(
    'Query.value(count:): incompatible defaultLiteral',
  );
});

it('keeps readonly policies by reference and applies omitted limits at execution', () => {
  const policy = { pagination: { sizeArgument: 'first' }, bulkIds: { argument: 'ids' } } as const;
  const t = createBuilder(),
    Query = t.objectRef<{}>()('Query');
  const query = t.queryType(Query, {
    fields: f => ({
      size: f.int({
        args: { first: t.arg({ type: t.int }), ids: t.arg({ type: [t.id] }) },
        fieldPolicies: policy,
        resolve: (_, args) => args.first,
      }),
    }),
  });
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
  const t = createBuilder(),
    JSONValue = t.scalarRef<typeof value>()('JSONValue');
  const scalar = t.scalarType(JSONValue, {
    coerceInput: () => value,
    coerceLiteral: () => {
      coerced++;
      return value;
    },
    coerceResult: result => result,
  });
  const Query = t.objectRef<{}>()('Query');
  const query = t.queryType(Query, {
    fields: f => ({
      value: f.field({
        type: JSONValue,
        args: {
          input: t.arg({
            type: JSONValue,
            defaultLiteral: { kind: Kind.String, value: 'opaque', block: false },
          }),
        },
        resolve: (_, args) => args.input,
      }),
    }),
  });
  const bundle = t.schema({ query, types: [scalar] });
  expect(coerced).toBe(0);
  const result = execute({ ...bundle, document: parse('{value}') });
  expect(result).toEqual({ data: { value } });
  if ('data' in result) expect(result.data?.value).toBe(value);
  expect(coerced).toBe(1);
  const supplied = execute({
    ...bundle,
    validate: true,
    document: parse('{value(input: "provided")}'),
  });
  expect(supplied).toEqual({ data: { value } });
  if ('data' in supplied) expect(supplied.data?.value).toBe(value);
  expect(coerced).toBe(2);
  expect(Object.isFrozen(value)).toBe(false);
});

it('preserves explicitly supplied error locations and paths', () => {
  const failure = Object.assign(new Error('host failure'), {
    locations: [{ line: 4, column: 2 }],
    path: ['provided'],
  });
  const t = createBuilder(),
    Query = t.objectRef<{}>()('Query');
  const fields = (): Readonly<Record<string, unknown>> => {
    throw failure;
  };
  expect(() => t.queryType(Query, { fields })).toThrow(failure);
  expect(failure.locations).toEqual([{ line: 4, column: 2 }]);
  expect(failure.path).toEqual(['provided']);
});

function inheritedPolicyBuilder(override = false, both = false) {
  type Row = { x: number };
  const t = createBuilder(),
    A = t.interfaceRef<Row>()('A'),
    B = t.interfaceRef<Row>()('B');
  const Item = t.objectRef<Row>()('Item'),
    Backup = t.objectRef<Row>()('Backup'),
    Query = t.objectRef<{}>()('Query');
  const policyA = { costWeight: 1 },
    policyB = { costWeight: 2 };
  const a = t.interface(A, {
    fields: f => ({ x: f.int({ fieldPolicies: policyA }) }),
    resolveType: () => 'Item',
  });
  const b = t.interface(B, {
    fields: f => ({ x: f.int({ fieldPolicies: policyB }) }),
    resolveType: () => 'Backup',
  });
  const backup = t.object(Backup, { interfaces: [B], fields: f => ({ x: f.int() }) });
  const interfaces = both ? ([A, B] as const) : ([A] as const);
  const item = t.object(Item, {
    interfaces,
    fields: f => ({ x: f.int({ fieldPolicies: override ? { costWeight: 3 } : undefined }) }),
  });
  const query = t.object(Query, {
    fields: f => ({ item: f.field({ type: Item, resolve: () => ({ x: 7 }) }) }),
  });
  return t.schema({ query, types: [a, b, item, backup] });
}

it('owns each extended builder policy map without changing the base or earlier extensions', () => {
  const base = inheritedPolicyBuilder().schema;
  const before = { ...base.fieldPolicies };
  const first = extendSchema(base, parseSchemaExtension('type Other implements A { x:Int }'));
  const firstBefore = { ...first.fieldPolicies };
  const sibling = extendSchema(base, parseSchemaExtension('type Sibling implements B { x:Int }'));
  expect(sibling.fieldPolicies?.['Sibling.x']).toBe(base.fieldPolicies?.['B.x']);
  expect(Object.hasOwn(sibling.fieldPolicies!, 'Other.x')).toBe(false);
  expect(Object.hasOwn(first.fieldPolicies!, 'Sibling.x')).toBe(false);
  const second = extendSchema(first, parseSchemaExtension('extend type Query { extra:Int }'));
  const third = extendSchema(second, parseSchemaExtension('type Third implements A { x:Int }'));
  expect(first.fieldPolicies?.['Other.x']).toBe(base.fieldPolicies?.['A.x']);
  expect(third.fieldPolicies?.['Third.x']).toBe(base.fieldPolicies?.['A.x']);
  expect(first.fieldPolicies).not.toBe(base.fieldPolicies);
  expect(second.fieldPolicies).not.toBe(first.fieldPolicies);
  expect(third.fieldPolicies).not.toBe(second.fieldPolicies);
  expect(base.fieldPolicies).toEqual(before);
  expect(first.fieldPolicies).toEqual(firstBefore);
  expect(Object.hasOwn(second.fieldPolicies!, 'Third.x')).toBe(false);
  expect(fieldPolicyDeclarations(third)).toBe(fieldPolicyDeclarations(base));
  expect(Object.keys(fieldPolicyDeclarations(base)!)).toEqual(['A.x', 'B.x']);
  for (const schema of [first, second, third]) expect(schemaValidationRequired(schema)).toBe(false);
});

it('checks builder policy conflicts and explicit overrides equivalently after either extension path', () => {
  expect(() => inheritedPolicyBuilder(false, true)).toThrow(
    'Multiple interface field policies apply to Item.x.',
  );
  for (const override of [false, true]) {
    const base = inheritedPolicyBuilder(override).schema;
    const before = { ...base.fieldPolicies };
    const copy = { ...base };
    expect(schemaValidationRequired(copy)).toBe(true);
    const candidates = [
      base,
      copy,
      extendSchema(base, parseSchemaExtension('extend type Query { extra:Int }')),
      extendSchema(base, parseSchemaExtension('directive @tag on OBJECT extend type Query @tag')),
    ];
    for (const candidate of candidates) {
      const extend = () =>
        extendSchema(candidate, parseSchemaExtension('extend type Item implements B'));
      if (override)
        expect(extend().fieldPolicies).toEqual(
          inheritedPolicyBuilder(true, true).schema.fieldPolicies,
        );
      else expect(extend).toThrow('Multiple interface field policies apply to Item.x.');
    }
    expect(base.fieldPolicies).toEqual(before);
  }
});
