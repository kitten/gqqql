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
  const required = t.nonNull(Scoped);
  expect(t.nonNull(Scoped)).toBe(required);
  const expression = t.nonNull([Scoped]);
  expect(t.nonNull(expression.type)).toBe(expression);
  const query = t.object(t.objectRef()('Query'), {
    fields: (f: any) => ({
      value: f.field({ type: required, args: { values: t.arg({ type: expression, defaultLiteral: { kind: Kind.List, items: [{ kind: Kind.Int, value: '7' }] } }) }, resolve: (_: unknown, args: any) => args.values[0] }),
    }),
  });
  const scalar = (value: number) => t.scalar(Scoped, { coerceInput: Number, coerceLiteral: () => value, coerceResult: Number });
  const first = t.schema({ query, types: [scalar(11)] });
  const second = t.schema({ query, types: [scalar(22)] });
  const firstType = first.schema.types.get('Query').fields[0].arguments[0].type;
  const secondType = second.schema.types.get('Query').fields[0].arguments[0].type;
  expect(firstType).toBe(secondType);
  expect(first.schema.types.get('Query').fields[0].type).toBe(second.schema.types.get('Query').fields[0].type);
  const document = parse('{value}');
  expect(execute({ ...first, document })).toEqual({ data: { value: 11 } });
  expect(execute({ ...second, document })).toEqual({ data: { value: 22 } });
  expect(execute({ ...first, document })).toEqual({ data: { value: 11 } });
});

const copies = [
  ['spread', (value: object) => ({ ...value })],
  ['inherited', (value: object) => Object.create(value)],
  ['descriptors', (value: object) => Object.create(Object.getPrototypeOf(value), Object.getOwnPropertyDescriptors(value))],
] as const;

it.each(copies)('rejects %s copies of opaque type expressions and renamed refs', (_name, copy) => {
  const t = createBuilder();
  const unsafe = t as any;
  const required = t.nonNull(t.int);
  expect(() => unsafe.arg({ type: copy(required) })).toThrow('original builder type expression');
  const changed = { ...copy(required), type: t.string };
  expect(() => unsafe.arg({ type: changed })).toThrow();
  expect(() => unsafe.nonNull(changed)).toThrow();
  const Ref = t.objectRef<{ value: number }>()('Original');
  const renamed = { ...copy(Ref), name: 'Renamed' };
  expect(() => unsafe.object(renamed, { fields: () => ({}) })).toThrow('builder ref');
  expect(() => unsafe.arg({ type: copy(t.int) })).toThrow('original builder type expression');
  expect(() => unsafe.nonNull(copy([required]))).toThrow();
});

it.each(copies)('rejects %s copies of finished fields, arguments and definitions', (_name, copy) => {
  const t = createBuilder();
  const unsafe = t as any;
  const Query = t.objectRef<{}>()('Query');
  let field: any;
  const query = t.object(Query, { fields: f => ({ value: field = f.int({ resolve: () => 1 }) }) });
  const changedField = { ...copy(field), type: t.string };
  const invalidQuery = unsafe.object(Query, { fields: () => ({ value: changedField }) });
  expect(() => unsafe.schema({ query: invalidQuery, types: [] })).toThrow('original output field');
  const arg = t.arg({ type: t.int });
  const invalidArgQuery = t.object(Query, { fields: f => ({ value: f.int({
    args: { n: copy(arg) as typeof arg }, resolve: () => 1,
  }) }) });
  expect(() => unsafe.schema({ query: invalidArgQuery, types: [] })).toThrow('original input field');
  expect(() => unsafe.schema({ query: copy(query), types: [] })).toThrow('original builder definition');
  expect(() => unsafe.object(copy(query), { fields: () => ({}) })).toThrow('original builder definition');
});

it('accepts configuration spreads, fresh tuple copies and definition recall', () => {
  const t = createBuilder();
  const Query = t.objectRef<{}>()('Query');
  const options = { type: t.int, nonNull: true as const, resolve: () => 1 };
  const query = t.object(Query, { fields: f => ({ value: f.field({ ...options }) }) });
  const extended = t.object(query, { fields: f => ({ values: f.field({ type: [...[t.int] as const], resolve: () => [2] }) }) });
  expect(execute({ ...t.schema({ query: extended, types: [] }), document: parse('{ value values }') }))
    .toEqual({ data: { value: 1, values: [2] } });
});

it('rejects loader-backed subscription roots before calling their field factory', () => {
  const t = createBuilder();
  const loader = t.loader({ batch: (keys: readonly string[]) => keys.map(() => ({ value: 1 })) });
  const Subscription = t.objectRef('Subscription', loader);
  let called = false;
  expect(() => (t as any).subscription(Subscription, { fields: () => { called = true; return {}; } }))
    .toThrow('loader-backed refs');
  expect(called).toBe(false);
});

it('rejects subscription definitions as ordinary output and union providers', () => {
  const t = createBuilder();
  const unsafe = t as any;
  const Query = t.objectRef<{}>()('Query');
  const Subscription = t.objectRef<{}>()('Subscription');
  const subscription = t.subscription(Subscription, { fields: f => ({ value: f.subscription({
    type: t.string, subscribe: async function* () { yield 'event'; }, resolve: event => event.toUpperCase(),
  }) }) });
  const query = t.object(Query, { fields: f => ({ nested: f.field({ type: Subscription, resolve: () => ({}) }) }) });
  expect(() => unsafe.schema({ query, subscription, types: [] })).toThrow('missing from schema({ types }): Subscription');
  const Union = t.unionRef<{}>()('Events');
  const union = t.union(Union, { types: [Subscription], resolveType: () => 'Subscription' });
  const unionQuery = t.object(Query, { fields: f => ({ nested: f.field({ type: Union, resolve: () => ({}) }) }) });
  expect(() => unsafe.schema({ query: unionQuery, types: [union, subscription] }))
    .toThrow('missing from schema({ types }): Subscription');
  const implementsSubscription = unsafe.object(Query, { interfaces: [Subscription], fields: () => ({}) });
  expect(() => unsafe.schema({ query: implementsSubscription, types: [subscription] }))
    .toThrow('missing from schema({ types }): Subscription');
});


it('interns non-null wrappers only by validated immutable type-use identity', () => {
  const t = createBuilder();
  const Ref = t.objectRef<{ id: string }>()('InternedUser');
  const first = t.nonNull(Ref);
  expect(t.nonNull(Ref)).toBe(first);
  expect(t.nonNull(t.objectRef<{ id: string }>()('InternedUser'))).not.toBe(first);
  const list = t.nonNull([t.nonNull(Ref)]);
  expect(t.nonNull(list.type)).toBe(list);
  expect(() => (t as any).nonNull(first)).toThrow('already non-null');
  expect(() => (t as any).nonNull(list)).toThrow('already non-null');
  expect(() => (t as any).nonNull({ ...Ref })).toThrow('original builder type expression');
  expect(() => (t as any).nonNull({ ...first, type: t.string })).toThrow('original builder type expression');
});

it('does not intern caller tuple identities even when their outer container is frozen', () => {
  const t = createBuilder() as any;
  const raw = [t.int];
  const first = t.nonNull(raw), repeated = t.nonNull(raw);
  expect(repeated).not.toBe(first);
  expect(repeated.type).not.toBe(first.type);
  raw[0] = t.string;
  const changed = t.nonNull(raw);
  expect(changed.type[0]).toBe(t.string);
  expect(first.type[0]).toBe(t.int);
  expect(Object.isFrozen(raw)).toBe(false);
  const child = [t.int], frozen = Object.freeze([child]);
  const frozenFirst = t.nonNull(frozen), frozenAgain = t.nonNull(frozen);
  expect(frozenAgain).not.toBe(frozenFirst);
  child[0] = t.string;
  expect(t.nonNull(frozen).type[0][0]).toBe(t.string);
  expect(frozenFirst.type[0][0]).toBe(t.int);
  expect(Object.isFrozen(child)).toBe(false);
});

it.each(copies)('rejects %s finished builder values reused as constructor options', (_name, copy) => {
  const t = createBuilder();
  const unsafe = t as any;
  const Old = t.objectRef<{ hidden: number }>()('Old');
  let oldField: any;
  const old = t.object(Old, {
    fields: f => ({ value: oldField = f.int({ resolve: parent => parent.hidden }) }),
  });
  const input = t.arg({ type: t.int, default: 1 });
  const products = [oldField, input, old, t.int, t.nonNull(t.int)];
  for (const product of products) {
    const options = copy(product);
    expect(() => unsafe.arg(options)).toThrow('not a finished builder value');
    expect(() => unsafe.object(t.objectRef<{}>()('Other'), {
      fields: (f: any) => ({ value: f.field(options) }),
    })).toThrow('not a finished builder value');
    const inherited = Object.create(copy(product));
    expect(() => unsafe.arg(inherited)).toThrow('not a finished builder value');
    expect(() => unsafe.object(t.objectRef<{}>()('Other'), {
      fields: (f: any) => ({ value: f.string(inherited) }),
    })).toThrow('not a finished builder value');
    let calls = 0;
    const config = Object.create(options);
    Object.defineProperty(config, 'fields', { value: (f: any) => { calls++; return { value: f.int() }; } });
    expect(() => unsafe.object(t.objectRef<{}>()('Other'), config)).toThrow('not a finished builder value');
    expect(() => unsafe.input(unsafe.inputRef()('OtherInput'), config)).toThrow('not a finished builder value');
    expect(calls).toBe(0);
    Object.defineProperties(config, { query: { value: old }, types: { value: [] }, root: { value: { hidden: 1 } } });
    expect(() => unsafe.schema(config)).toThrow('not a finished builder value');
  }
  expect(() => unsafe.object(t.objectRef<{}>()('ChangedParent'), {
    fields: (f: any) => ({ value: f.field({ ...oldField, type: t.string }) }),
  })).toThrow('not a finished builder value');
});

it('snapshots known inherited configuration getters once without copying unrelated properties', () => {
  const t = createBuilder() as any;
  const reads: Record<string, number> = {};
  const read = <T>(name: string, value: T): T => {
    reads[name] = (reads[name] ?? 0) + 1;
    return value;
  };
  class InputOptions {
    get type() { return read('input.type', t.int); }
    get nonNull() { return read('input.nonNull', true); }
    get description() { return read('input.description', 'Argument'); }
    get default() { return read('input.default', 3); }
    get defaultLiteral() { return read('input.defaultLiteral', undefined); }
  }
  const inputOptions = new InputOptions();
  const args = { n: t.arg(inputOptions) };
  const resolve = (_: unknown, a: { n: number }) => a.n;
  class FieldOptions {
    get type() { return read('field.type', t.int); }
    get nonNull() { return read('field.nonNull', true); }
    get description() { return read('field.description', 'Value'); }
    get deprecationReason() { return read('field.deprecationReason', 'Legacy'); }
    get resolve() { return read('field.resolve', resolve); }
    get subscribe() { return read('field.subscribe', undefined); }
    get plainResolver() { return read('field.plainResolver', true); }
    get fieldPolicies() { return read('field.fieldPolicies', { costWeight: 2 }); }
    get args() { return read('field.args', args); }
  }
  const fieldOptions = new FieldOptions();
  Object.defineProperty(fieldOptions, 'unrelated', { enumerable: true, get() { throw new Error('Unrelated option'); } });
  let field: any;
  const query = t.object(t.objectRef()('Query'), {
    fields: (f: any) => ({ value: field = f.field(fieldOptions) }),
  });
  args.n = t.arg({ type: t.int, default: 9 });
  const bundle = t.schema({ query, types: [] });
  expect(execute({ ...bundle, document: parse('{value}') })).toEqual({ data: { value: 3 } });
  expect(bundle.plainResolvers['Query.value']).toBe(resolve);
  expect(bundle.schema.types.get('Query').fields[0].description.value).toBe('Value');
  expect(Object.values(reads)).toEqual(Array(14).fill(1));
  expect(Object.hasOwn(field, 'nonNull')).toBe(false);
  expect(Object.hasOwn(field, 'unrelated')).toBe(false);
  expect(Object.isFrozen(fieldOptions)).toBe(false);
  expect(Object.isFrozen(inputOptions)).toBe(false);
  expect(Object.isFrozen(args)).toBe(false);
});
