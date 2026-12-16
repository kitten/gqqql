// @ref LLP 0019#builder-composition-and-native-bundle
import { expect, it } from 'vitest';
import { Kind } from '@gqqql/ast';
import { execute } from '@gqqql/execution';
import { parse } from '@gqqql/query-parser';
import { createBuilder, type FieldBuilder } from '../index';

it('borrows readonly literal ASTs without copying or freezing caller data', () => {
  const t = createBuilder();
  const literal = { kind: Kind.List, items: [{ kind: Kind.Int, value: '2' }] } as const;
  const query = t.object(t.objectRef<{}>()('Query'), {
    fields: f => ({
      value: f.int({
        args: { values: t.arg({ type: [t.int], defaultLiteral: literal }) },
        resolve: (_, args) => args.values?.[0],
      }),
    }),
  });
  const bundle = t.schema({ query, types: [] });
  const nativeQuery = bundle.schema.types.get('Query');
  if (nativeQuery?.kind !== Kind.ObjectType) throw new Error('Expected Query object');
  expect(nativeQuery.fields[0].arguments[0].defaultValue).toBe(literal);
  expect(Object.isFrozen(literal)).toBe(false);
  expect(Object.isFrozen(literal.items)).toBe(false);
  expect(execute({ ...bundle, document: parse('{value}') })).toEqual({ data: { value: 2 } });
});

it('leaves readonly declaration options and builder products unfrozen', () => {
  const t = createBuilder();
  const Ref = t.objectRef<{}>()('Query');
  const options = {
    description: 'Root',
    fields: (f: FieldBuilder<{}, unknown>) => ({ value: f.int({ resolve: () => 1 }) }),
  };
  const query = t.object(Ref, options);
  const bundle = t.schema({ query, types: [] });
  for (const value of [t, Ref, options, query, bundle]) expect(Object.isFrozen(value)).toBe(false);
  expect(execute({ ...bundle, document: parse('{value}') })).toEqual({ data: { value: 1 } });
});

it('retains readonly literal metadata by identity', () => {
  const t = createBuilder() as any;
  const extra = { nested: { value: 1 } };
  const literal = { kind: Kind.Int, value: '2', extra };
  const query = t.object(t.objectRef()('Query'), {
    fields: (f: any) => ({
      value: f.int({
        args: { n: t.arg({ type: t.int, defaultLiteral: literal }) },
        resolve: (_: unknown, args: any) => args.n,
      }),
    }),
  });
  const bundle = t.schema({ query, types: [] });
  const node = bundle.schema.types.get('Query').fields[0].arguments[0].defaultValue;
  expect(node).toBe(literal);
  expect(node.extra).toBe(extra);
  expect(Object.isFrozen(extra.nested)).toBe(false);
});

it('does not interpret arbitrary literal metadata as applied schema directives', () => {
  const t = createBuilder({ features: { oneOf: false } }) as any;
  const literal = {
    kind: Kind.Int,
    value: '2',
    extra: { kind: Kind.Directive, name: 'oneOf', arguments: [] },
  };
  const query = t.object(t.objectRef()('Query'), {
    fields: (f: any) => ({
      n: f.int({
        args: { n: t.arg({ type: t.int, defaultLiteral: literal }) },
        resolve: (_: unknown, a: any) => a.n,
      }),
    }),
  });
  expect(execute({ ...t.schema({ query, types: [] }), document: parse('{n}') })).toEqual({
    data: { n: 2 },
  });
});

it('retains caller tuple expressions while constructing separate native TypeRef nodes', () => {
  const t = createBuilder() as any;
  const User = t.objectRef()('TupleUser');
  const inner = [User],
    outer = [inner];
  const expression = t.nonNull(outer);
  expect(expression.type).toBe(outer);
  expect(expression.type[0]).toBe(inner);
  expect(Object.isFrozen(outer)).toBe(false);
  expect(Object.isFrozen(inner)).toBe(false);
  const user = t.object(User, { fields: (f: any) => ({ id: f.id() }) });
  const query = t.object(t.objectRef()('Query'), {
    fields: (f: any) => ({ users: f.field({ type: expression, resolve: () => [[{ id: 'u' }]] }) }),
  });
  const bundle = t.schema({ query, types: [user] });
  expect(execute({ ...bundle, document: parse('{users{id}}') })).toEqual({
    data: { users: [[{ id: 'u' }]] },
  });
  let node = bundle.schema.types.get('Query').fields[0].type;
  while (node.kind !== Kind.NamedType) {
    expect(Object.getOwnPropertySymbols(node)).toEqual([]);
    node = node.type;
  }
  expect(node.name).toBe('TupleUser');
});

it('does not freeze children of readonly caller tuple containers', () => {
  const t = createBuilder() as any;
  const inner = [t.int],
    outer = Object.freeze([inner]);
  const expression = t.nonNull(outer);
  expect(expression.type).toBe(outer);
  expect(expression.type[0]).toBe(inner);
  expect(Object.isFrozen(inner)).toBe(false);
});

it('retains readonly tuple notation on field and argument products', () => {
  const t = createBuilder() as any;
  const output = [t.int],
    input = [t.int];
  const argument = t.arg({ type: input, default: [3] });
  let field: any;
  const query = t.object(t.objectRef()('Query'), {
    fields: (f: any) => ({
      values: (field = f.field({
        type: output,
        args: { values: argument },
        resolve: (_: unknown, args: any) => args.values,
      })),
    }),
  });
  expect(field.type).toBe(output);
  expect(argument.type).toBe(input);
  expect(Object.isFrozen(field)).toBe(false);
  expect(Object.isFrozen(argument)).toBe(false);
  expect(execute({ ...t.schema({ query, types: [] }), document: parse('{values}') })).toEqual({
    data: { values: [3] },
  });
});

it('shares immutable expressions across schemas without sharing scalar default coercion', () => {
  const t = createBuilder() as any;
  const Scoped = t.scalarRef()('ScopedExpression');
  const required = t.nonNull(Scoped);
  const expression = t.nonNull([Scoped]);
  const query = t.object(t.objectRef()('Query'), {
    fields: (f: any) => ({
      value: f.field({
        type: required,
        args: {
          values: t.arg({
            type: expression,
            defaultLiteral: { kind: Kind.List, items: [{ kind: Kind.Int, value: '7' }] },
          }),
        },
        resolve: (_: unknown, args: any) => args.values[0],
      }),
    }),
  });
  const scalar = (value: number) =>
    t.scalar(Scoped, { coerceInput: Number, coerceLiteral: () => value, coerceResult: Number });
  const first = t.schema({ query, types: [scalar(11)] });
  const second = t.schema({ query, types: [scalar(22)] });
  const firstType = first.schema.types.get('Query').fields[0].arguments[0].type;
  const secondType = second.schema.types.get('Query').fields[0].arguments[0].type;
  expect(firstType).toBe(secondType);
  expect(first.schema.types.get('Query').fields[0].type).toBe(
    second.schema.types.get('Query').fields[0].type,
  );
  const document = parse('{value}');
  expect(execute({ ...first, document })).toEqual({ data: { value: 11 } });
  expect(execute({ ...second, document })).toEqual({ data: { value: 22 } });
  expect(execute({ ...first, document })).toEqual({ data: { value: 11 } });
});

const copies = [
  ['spread', (value: object) => ({ ...value })],
  ['inherited', (value: object) => Object.create(value)],
  [
    'descriptors',
    (value: object) =>
      Object.create(Object.getPrototypeOf(value), Object.getOwnPropertyDescriptors(value)),
  ],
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

it.each(copies)(
  'rejects %s copies of finished fields, arguments and definitions',
  (_name, copy) => {
    const t = createBuilder();
    const unsafe = t as any;
    const Query = t.objectRef<{}>()('Query');
    let field: any;
    const query = t.object(Query, {
      fields: f => ({ value: (field = f.int({ resolve: () => 1 })) }),
    });
    const changedField = { ...copy(field), type: t.string };
    expect(() => unsafe.object(Query, { fields: () => ({ value: changedField }) })).toThrow(
      'original output field',
    );
    const arg = t.arg({ type: t.int });
    expect(() =>
      t.object(Query, {
        fields: f => ({
          value: f.int({
            args: { n: copy(arg) as typeof arg },
            resolve: () => 1,
          }),
        }),
      }),
    ).toThrow('original');
    expect(() => unsafe.schema({ query: copy(query), types: [] })).toThrow(
      'original builder definition',
    );
    expect(() => unsafe.object(copy(query), { fields: () => ({}) })).toThrow(
      'original builder definition',
    );
  },
);

it('accepts configuration spreads, fresh tuple copies and definition recall', () => {
  const t = createBuilder();
  const Query = t.objectRef<{}>()('Query');
  const options = { type: t.int, nonNull: true as const, resolve: () => 1 };
  const query = t.object(Query, { fields: f => ({ value: f.field({ ...options }) }) });
  const extended = t.object(query, {
    fields: f => ({ values: f.field({ type: [...([t.int] as const)], resolve: () => [2] }) }),
  });
  expect(
    execute({ ...t.schema({ query: extended, types: [] }), document: parse('{ value values }') }),
  ).toEqual({ data: { value: 1, values: [2] } });
});

it('rejects subscription definitions as ordinary output and union providers', () => {
  const t = createBuilder();
  const unsafe = t as any;
  const Query = t.objectRef<{}>()('Query');
  const Subscription = t.objectRef<{}>()('Subscription');
  const subscription = t.subscription(Subscription, {
    fields: f => ({
      value: f.subscription(
        async function* () {
          yield 'event';
        },
        {
          type: t.string,
          resolve: event => event.toUpperCase(),
        },
      ),
    }),
  });
  const query = t.object(Query, {
    fields: f => ({ nested: f.field({ type: Subscription, resolve: () => ({}) }) }),
  });
  expect(() => unsafe.schema({ query, subscription, types: [] })).toThrow(
    'missing from schema({ types }): Subscription',
  );
  const Union = t.unionRef<{}>()('Events');
  const union = t.union(Union, { types: [Subscription], resolveType: () => 'Subscription' });
  const unionQuery = t.object(Query, {
    fields: f => ({ nested: f.field({ type: Union, resolve: () => ({}) }) }),
  });
  expect(() => unsafe.schema({ query: unionQuery, types: [union, subscription] })).toThrow(
    'missing from schema({ types }): Subscription',
  );
  const implementsSubscription = unsafe.object(Query, {
    interfaces: [Subscription],
    fields: () => ({}),
  });
  expect(() => unsafe.schema({ query: implementsSubscription, types: [subscription] })).toThrow(
    'missing from schema({ types }): Subscription',
  );
});

it('authenticates non-null expressions without interning caller refs', () => {
  const t = createBuilder();
  const Ref = t.objectRef<{ id: string }>()('InternedUser');
  const first = t.nonNull(Ref);
  expect(t.nonNull(Ref)).not.toBe(first);
  expect(t.nonNull(t.objectRef<{ id: string }>()('InternedUser'))).not.toBe(first);
  const list = t.nonNull([t.nonNull(Ref)]);
  expect(t.nonNull(list.type)).not.toBe(list);
  expect(() => (t as any).nonNull(first)).toThrow('already non-null');
  expect(() => (t as any).nonNull(list)).toThrow('already non-null');
  expect(() => (t as any).nonNull({ ...Ref })).toThrow('original builder type expression');
  expect(() => (t as any).nonNull({ ...first, type: t.string })).toThrow(
    'original builder type expression',
  );
});

it('borrows readonly caller tuples without interning wrappers', () => {
  const t = createBuilder() as any;
  const raw = [t.int];
  const first = t.nonNull(raw);
  expect(t.nonNull(raw)).not.toBe(first);
  expect(first.type).toBe(raw);
  expect(Object.isFrozen(raw)).toBe(false);
  const child = [t.int],
    frozen = Object.freeze([child]);
  const required = t.nonNull(frozen);
  expect(t.nonNull(frozen)).not.toBe(required);
  expect(required.type).toBe(frozen);
  expect(Object.isFrozen(child)).toBe(false);
});

it.each(copies)(
  'rejects %s finished builder values reused as constructor options',
  (_name, copy) => {
    const t = createBuilder();
    const unsafe = t as any;
    const Old = t.objectRef<{ hidden: number }>()('Old');
    let oldField: any;
    const old = t.object(Old, {
      fields: f => ({ value: (oldField = f.int({ resolve: parent => parent.hidden })) }),
    });
    const input = t.arg({ type: t.int, default: 1 });
    const products = [oldField, input, old, t.int, t.nonNull(t.int)];
    for (const product of products) {
      const options = copy(product);
      expect(() => unsafe.arg(options)).toThrow('not a finished builder value');
      expect(() =>
        unsafe.object(t.objectRef<{}>()('Other'), {
          fields: (f: any) => ({ value: f.field(options) }),
        }),
      ).toThrow('not a finished builder value');
      const inherited = Object.create(copy(product));
      expect(() => unsafe.arg(inherited)).toThrow('not a finished builder value');
      expect(() =>
        unsafe.object(t.objectRef<{}>()('Other'), {
          fields: (f: any) => ({ value: f.string(inherited) }),
        }),
      ).toThrow('not a finished builder value');
      let calls = 0;
      const config = Object.create(options);
      Object.defineProperty(config, 'fields', {
        value: (f: any) => {
          calls++;
          return { value: f.int() };
        },
      });
      expect(() => unsafe.object(t.objectRef<{}>()('Other'), config)).toThrow(
        'not a finished builder value',
      );
      expect(() => unsafe.input(unsafe.inputRef()('OtherInput'), config)).toThrow(
        'not a finished builder value',
      );
      expect(calls).toBe(0);
      Object.defineProperties(config, {
        query: { value: old },
        types: { value: [] },
        root: { value: { hidden: 1 } },
      });
      expect(() => unsafe.schema(config)).toThrow('not a finished builder value');
    }
    expect(() =>
      unsafe.object(t.objectRef<{}>()('ChangedParent'), {
        fields: (f: any) => ({ value: f.field({ ...oldField, type: t.string }) }),
      }),
    ).toThrow('not a finished builder value');
  },
);

it('reads known inherited configuration getters once without copying unrelated properties', () => {
  const t = createBuilder() as any;
  const reads: Record<string, number> = {};
  const read = <T>(name: string, value: T): T => {
    reads[name] = (reads[name] ?? 0) + 1;
    return value;
  };
  class InputOptions {
    get type() {
      return read('input.type', t.int);
    }
    get nonNull() {
      return read('input.nonNull', true);
    }
    get description() {
      return read('input.description', 'Argument');
    }
    get default() {
      return read('input.default', 3);
    }
    get defaultLiteral() {
      return read('input.defaultLiteral', undefined);
    }
  }
  const inputOptions = new InputOptions();
  const args = { n: t.arg(inputOptions) };
  const resolve = (_: unknown, a: { n: number }) => a.n;
  class FieldOptions {
    get type() {
      return read('field.type', t.int);
    }
    get nonNull() {
      return read('field.nonNull', true);
    }
    get description() {
      return read('field.description', 'Value');
    }
    get deprecationReason() {
      return read('field.deprecationReason', 'Legacy');
    }
    get resolve() {
      return read('field.resolve', resolve);
    }
    get subscribe() {
      throw new Error('Subscription sources are positional');
    }
    get plainResolver() {
      return read('field.plainResolver', true);
    }
    get fieldPolicies() {
      return read('field.fieldPolicies', { costWeight: 2 });
    }
    get args() {
      return read('field.args', args);
    }
  }
  const fieldOptions = new FieldOptions();
  Object.defineProperty(fieldOptions, 'unrelated', {
    enumerable: true,
    get() {
      throw new Error('Unrelated option');
    },
  });
  let field: any;
  const query = t.object(t.objectRef()('Query'), {
    fields: (f: any) => ({ value: (field = f.field(fieldOptions)) }),
  });
  const bundle = t.schema({ query, types: [] });
  expect(execute({ ...bundle, document: parse('{value}') })).toEqual({ data: { value: 3 } });
  expect(bundle.plainResolvers['Query.value']).toBe(resolve);
  expect(bundle.schema.types.get('Query').fields[0].description.value).toBe('Value');
  expect(Object.values(reads)).toEqual(Array(13).fill(1));
  expect(Object.hasOwn(field, 'nonNull')).toBe(false);
  expect(Object.hasOwn(field, 'unrelated')).toBe(false);
  expect(Object.isFrozen(fieldOptions)).toBe(false);
  expect(Object.isFrozen(inputOptions)).toBe(false);
  expect(Object.isFrozen(args)).toBe(false);
});

it('shares readonly literals across source-free native schemas and keeps TypeRef nodes plain', () => {
  const t = createBuilder();
  const literal = { kind: Kind.String, value: 'stable', block: false } as const;
  const query = t.object(t.objectRef<{}>()('Query'), {
    fields: f => ({
      value: f.string({
        args: { value: t.arg({ type: t.string, defaultLiteral: literal }) },
        resolve: (_, args) => args.value,
      }),
    }),
  });
  const first = t.schema({ query, types: [] }),
    second = t.schema({ query, types: [] });
  const firstQuery = first.schema.types.get('Query'),
    secondQuery = second.schema.types.get('Query');
  if (firstQuery?.kind !== Kind.ObjectType || secondQuery?.kind !== Kind.ObjectType)
    throw new Error('Expected Query objects');
  expect(firstQuery.fields[0].arguments[0].defaultValue).toBe(literal);
  expect(secondQuery.fields[0].arguments[0].defaultValue).toBe(literal);
  expect(Object.isFrozen(literal)).toBe(false);
  const check = (value: unknown): void => {
    if (value === null || typeof value !== 'object') return;
    expect(Object.getOwnPropertySymbols(value)).toEqual([]);
    for (const child of Object.values(value)) check(child);
  };
  check(firstQuery.fields[0].type);
  check(firstQuery.fields[0].arguments);
  check(secondQuery.fields[0].type);
  check(secondQuery.fields[0].arguments);
  for (const schema of [first.schema, second.schema]) {
    expect('source' in schema).toBe(false);
    expect('document' in schema).toBe(false);
  }
});

it('retains caller readonly policy records without a defensive snapshot', () => {
  const t = createBuilder();
  const pagination = { sizeArgument: 'first' as const, defaultSize: 4, maxSize: 9 };
  const bulkIds = { argument: 'ids' as const, maxIds: 8 };
  const policy = { pagination, bulkIds, costWeight: 3 };
  let field: unknown;
  const query = t.object(t.objectRef<{}>()('Query'), {
    fields: f => ({
      value: (field = f.int({
        args: { first: t.arg({ type: t.int }), ids: t.arg({ type: [t.id] }) },
        fieldPolicies: policy,
        resolve: () => 1,
      })),
    }),
  });
  expect((field as { fieldPolicies: unknown }).fieldPolicies).toBe(policy);
  const bundle = t.schema({ query, types: [] });
  expect(bundle.schema.fieldPolicies?.['Query.value']).toEqual(policy);
  for (const value of [policy, pagination, bulkIds]) expect(Object.isFrozen(value)).toBe(false);
});

it('consumes own readonly field map getters once without freezing caller maps', () => {
  const t = createBuilder() as any;
  let fields: any,
    reads = 0;
  const query = t.object(t.objectRef()('Query'), {
    fields: (f: any) => {
      fields = Object.create({ inherited: f.string({ resolve: () => 'ignored' }) });
      Object.defineProperty(fields, 'constructor', {
        enumerable: true,
        get() {
          reads++;
          return f.string({ resolve: () => 'first' });
        },
      });
      fields.toString = f.string({ resolve: () => 'second' });
      Object.defineProperty(fields, 'hidden', { enumerable: false, value: f.string() });
      Object.defineProperty(fields, Symbol('unused'), {
        enumerable: true,
        get() {
          throw new Error('Unrelated symbol');
        },
      });
      return fields;
    },
  });
  expect(reads).toBe(1);
  expect(Object.isFrozen(fields)).toBe(false);
  const bundle = t.schema({ query, types: [] });
  expect(
    bundle.schema.types.get('Query').fields.map((field: { name: string }) => field.name),
  ).toEqual(['constructor', 'toString']);
  expect(execute({ ...bundle, document: parse('{constructor toString}') })).toEqual({
    data: { constructor: 'first', toString: 'second' },
  });
  expect(reads).toBe(1);
});

it('admits own readonly argument getters once without freezing caller maps', () => {
  const t = createBuilder() as any;
  let reads = 0;
  const args = Object.create({ inherited: t.arg({ type: t.int }) });
  Object.defineProperty(args, 'first', {
    enumerable: true,
    get() {
      reads++;
      return t.arg({ type: t.int, default: 4 });
    },
  });
  args.second = t.arg({ type: t.int, default: 5 });
  Object.defineProperty(args, 'hidden', { value: t.arg({ type: t.int }), enumerable: false });
  Object.defineProperty(args, Symbol('unused'), {
    enumerable: true,
    get() {
      throw new Error('Unrelated symbol');
    },
  });
  const query = t.object(t.objectRef()('Query'), {
    fields: (f: any) => ({
      value: f.int({
        args,
        resolve: (_: unknown, values: { first: number; second: number }) =>
          values.first + values.second,
      }),
    }),
  });
  expect(reads).toBe(1);
  expect(Object.isFrozen(args)).toBe(false);
  const bundle = t.schema({ query, types: [] });
  expect(
    bundle.schema.types.get('Query').fields[0].arguments.map((arg: { name: string }) => arg.name),
  ).toEqual(['first', 'second']);
  expect(execute({ ...bundle, document: parse('{value}') })).toEqual({ data: { value: 9 } });
  expect(reads).toBe(1);
});

it('distinguishes original type expressions from other original builder products', () => {
  const t = createBuilder() as any;
  let field: unknown;
  const definition = t.object(t.objectRef()('Source'), {
    fields: (f: any) => ({ value: (field = f.int()) }),
  });
  const input = t.arg({ type: t.int });
  for (const product of [field, input, definition]) {
    expect(() => t.arg({ type: product })).toThrow();
    expect(() => t.nonNull(product)).toThrow();
    expect(() =>
      t.object(t.objectRef()('Target'), {
        fields: (f: any) => ({ value: f.field({ type: product }) }),
      }),
    ).toThrow();
  }
});
