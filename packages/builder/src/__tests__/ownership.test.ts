// @ref LLP 0019#builder-composition-and-native-bundle
import { expect, it } from 'vitest';
import { Kind } from '@gqqql/ast';
import { execute } from '@gqqql/execution';
import { parse } from '@gqqql/query-parser';
import { createBuilder } from '../index';

it('copies caller literal ASTs before transferring generated schema ownership', () => {
  const t = createBuilder(),
    Q = t.objectRef<{}>()('Query');
  const literal = { kind: Kind.List, items: [{ kind: Kind.Int, value: '2' }] } as const;
  const query = t.object(Q, {
    fields: (f) => ({
      value: f.int({
        args: { values: t.arg({ type: [t.int], defaultLiteral: literal }) },
        resolve: (_, a) => a.values?.[0],
      }),
    }),
  });
  const bundle = t.schema({ query, types: [] });
  expect(Object.isFrozen(literal)).toBe(false);
  expect(Object.isFrozen(literal.items)).toBe(false);
  (literal.items[0] as { value: string }).value = '9';
  expect(execute({ ...bundle, document: parse('{value}') })).toEqual({ data: { value: 2 } });
});

it('rejects borrowed object descriptions and deprecations without freezing them', () => {
  const t = createBuilder() as any;
  const external = { nested: { value: 'untouched' } };
  const query = t.object(t.objectRef()('Query'), {
    fields: (f: any) => ({ n: f.int() }),
    description: external,
  });
  expect(() => t.schema({ query, types: [] })).toThrow('Description must be a string');
  expect(Object.isFrozen(external)).toBe(false);
  expect(Object.isFrozen(external.nested)).toBe(false);
  expect(() =>
    t.object(t.objectRef()('Other'), {
      fields: (f: any) => ({ n: f.int({ deprecationReason: external }) }),
    }),
  ).toThrow('Deprecation reason must be a string');
  expect(Object.isFrozen(external)).toBe(false);
});

it('snapshots arbitrary caller constant metadata before freezing generated AST', () => {
  const t = createBuilder() as any;
  const extra = { nested: { value: 1 } };
  const literal = { kind: Kind.Int, value: '2', extra };
  const query = t.object(t.objectRef()('Query'), {
    fields: (f: any) => ({
      n: f.int({
        args: { value: t.arg({ type: t.int, defaultLiteral: literal }) },
        resolve: (_: unknown, args: any) => args.value,
      }),
    }),
  });
  const bundle = t.schema({ query, types: [] });
  expect(Object.isFrozen(extra)).toBe(false);
  extra.nested.value = 9;
  const node = bundle.schema.source.definitions.find((d: any) => d.name === 'Query').fields[0]
    .arguments[0].defaultValue;
  expect(node.extra.nested.value).toBe(1);
  expect(Object.isFrozen(node.extra.nested)).toBe(true);
  expect(() => t.schema({ query, types: [], description: extra })).toThrow(
    'Description must be a string',
  );
  expect(Object.isFrozen(extra)).toBe(false);
});

it('does not interpret arbitrary literal metadata as applied schema directives', () => {
  const t = createBuilder({ features: { oneOf: false } }) as any;
  const literal = {
    kind: Kind.Int, value: '2',
    extra: { kind: Kind.Directive, name: 'oneOf', arguments: [] },
  };
  const query = t.object(t.objectRef()('Query'), {
    fields: (f: any) => ({ n: f.int({
      args: { n: t.arg({ type: t.int, defaultLiteral: literal }) },
      resolve: (_: unknown, a: any) => a.n,
    }) }),
  });
  expect(execute({ ...t.schema({ query, types: [] }), document: parse('{n}') }))
    .toEqual({ data: { n: 2 } });
});


it('snapshots nested tuple expressions without freezing caller arrays', () => {
  const t = createBuilder() as any;
  const User = t.objectRef()('TupleUser');
  const Other = t.objectRef()('TupleOther');
  const inner = [User], outer = [inner];
  const expression = t.nonNull(outer);
  expect(expression.type).not.toBe(outer);
  expect(expression.type[0]).not.toBe(inner);
  expect(expression.type[0][0]).toBe(User);
  expect(Object.isFrozen(expression.type)).toBe(true);
  expect(Object.isFrozen(expression.type[0])).toBe(true);
  expect(Object.isFrozen(outer)).toBe(false);
  expect(Object.isFrozen(inner)).toBe(false);
  inner[0] = Other;
  outer.push([Other]);
  const user = t.object(User, { fields: (f: any) => ({ id: f.id() }) });
  const query = t.object(t.objectRef()('Query'), {
    fields: (f: any) => ({ users: f.field({ type: expression, resolve: () => [[{ id: 'u' }]] }) }),
  });
  const bundle = t.schema({ query, types: [user] });
  expect(execute({ ...bundle, document: parse('{users{id}}') })).toEqual({ data: { users: [[{ id: 'u' }]] } });
  let node = bundle.schema.types.get('Query').fields[0].type;
  while (node.kind !== Kind.NamedType) {
    expect(Object.getOwnPropertySymbols(node)).toEqual([]);
    expect(Object.isFrozen(node)).toBe(true);
    node = node.type;
  }
  expect(Object.getOwnPropertySymbols(node)).toEqual([]);
  expect(node.name).toBe('TupleUser');
});

it('copies tuple children even when the caller tuple is already frozen', () => {
  const t = createBuilder() as any;
  const inner = [t.int], outer = Object.freeze([inner]);
  const expression = t.nonNull(outer);
  expect(Object.isFrozen(inner)).toBe(false);
  inner[0] = t.string;
  expect(expression.type[0][0]).toBe(t.int);
  const query = t.object(t.objectRef()('Query'), {
    fields: (f: any) => ({ values: f.field({ type: expression, resolve: () => [[2]] }) }),
  });
  expect(execute({ ...t.schema({ query, types: [] }), document: parse('{values}') })).toEqual({ data: { values: [[2]] } });
});

it('snapshots raw tuple uses at field and argument registration', () => {
  const t = createBuilder() as any;
  const output = [t.int], input = [t.int];
  const query = t.object(t.objectRef()('Query'), {
    fields: (f: any) => ({
      values: f.field({ type: output, args: { values: t.arg({ type: input, default: [3] }) }, resolve: (_: unknown, args: any) => args.values }),
    }),
  });
  output[0] = t.string;
  input[0] = t.string;
  const bundle = t.schema({ query, types: [] });
  expect(execute({ ...bundle, document: parse('{values}') })).toEqual({ data: { values: [3] } });
});

it('shares immutable expressions across schemas without sharing scalar default coercion', () => {
  const t = createBuilder() as any;
  const Scoped = t.scalarRef()('ScopedExpression');
  const expression = t.nonNull([Scoped]);
  const query = t.object(t.objectRef()('Query'), {
    fields: (f: any) => ({
      value: f.field({ type: Scoped, args: { values: t.arg({ type: expression, defaultLiteral: { kind: Kind.List, items: [{ kind: Kind.Int, value: '7' }] } }) }, resolve: (_: unknown, args: any) => args.values[0] }),
    }),
  });
  const scalar = (value: number) => t.scalar(Scoped, { coerceInput: Number, coerceLiteral: () => value, coerceResult: Number });
  const first = t.schema({ query, types: [scalar(11)] });
  const second = t.schema({ query, types: [scalar(22)] });
  const firstType = first.schema.types.get('Query').fields[0].arguments[0].type;
  const secondType = second.schema.types.get('Query').fields[0].arguments[0].type;
  expect(firstType).toBe(secondType);
  const document = parse('{value}');
  expect(execute({ ...first, document })).toEqual({ data: { value: 11 } });
  expect(execute({ ...second, document })).toEqual({ data: { value: 22 } });
  expect(execute({ ...first, document })).toEqual({ data: { value: 11 } });
});
