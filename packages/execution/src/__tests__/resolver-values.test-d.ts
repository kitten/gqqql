import { expectTypeOf, test } from 'vitest';
import {
  createLoader,
  execute,
  fieldFailure,
  lazy,
  orderResults,
  type ExecutionRequest,
  type InitialIncrementalPayload,
  type FieldPlan,
  type ResolverField,
  type ResolverRegistry,
  type SelectionScope,
  type Arguments,
  type BatchResolver,
  type FieldFailure,
  type FieldResolver,
  type LazyValue,
  type Loader,
  type LoaderHandle,
  type ObjectLoader,
  type PlainFieldResolver,
  type PromiseOrValue,
} from '../index';

type Context = { prefix: string };
type Row = { id: string; name: string };
type Args = { filter: { ids: string[] } };

test('retains key, context, row and awaited projection domains', () => {
  const loader = createLoader({
    batch: (keys: readonly string[], context: Context, signal) => {
      expectTypeOf(signal).toEqualTypeOf<AbortSignal>();
      return keys.map(id => ({ id, name: context.prefix + id }));
    },
  });
  expectTypeOf(loader).toEqualTypeOf<LoaderHandle<string, Context, Row>>();
  expectTypeOf(loader.load('one')).toEqualTypeOf<LazyValue<string, Context, Row>>();
  expectTypeOf(loader.load('one', row => row.name)).toEqualTypeOf<
    LazyValue<string, Context, string>
  >();
  expectTypeOf(loader.load('one', row => Promise.resolve(row.name))).toEqualTypeOf<
    LazyValue<string, Context, string>
  >();
  expectTypeOf(lazy(loader, 'one', row => row.id)).toEqualTypeOf<
    LazyValue<string, Context, string>
  >();
  // @ts-expect-error
  loader.load(1);
  // @ts-expect-error
  loader.load('one', row => row.missing);
  // @ts-expect-error
  loader.then;
  // @ts-expect-error
  const promise: PromiseLike<Row> = loader.load('one');
  void promise;
  const pending = createLoader({
    batch: (keys: readonly number[]) => keys.map(id => Promise.resolve({ id })),
  });
  expectTypeOf(pending.load(1, row => row.id)).toEqualTypeOf<LazyValue<number, unknown, number>>();
});

test('keeps legacy function loaders, canonical keys and ordering types', () => {
  const legacy: Loader<string, Context, Row> = (keys, context) =>
    keys.map(id => ({ id, name: context.prefix }));
  expectTypeOf(lazy(legacy, 'one')).toEqualTypeOf<LazyValue<string, Context, Row>>();
  const compound = createLoader({
    batch: (keys: readonly { id: string }[]) => keys.map(key => ({ id: key.id, name: key.id })),
    cacheKey: key => key.id,
    cache: false,
  });
  expectTypeOf(compound.load({ id: 'one' })).toEqualTypeOf<
    LazyValue<{ id: string }, unknown, Row>
  >();
  const ordered = orderResults(['one'], [{ id: 'one', name: 'One' }], row => row.id, {
    cacheKey: id => id.toUpperCase(),
    missing: id => fieldFailure(id),
  });
  expectTypeOf(ordered).toEqualTypeOf<readonly (Row | FieldFailure)[]>();
  const nullable = orderResults(['one'], [{ id: 'one', name: 'One' }], row => row.id, {
    cacheKey: id => id.toUpperCase(),
    missing: () => null,
  });
  expectTypeOf(nullable).toEqualTypeOf<readonly (Row | null)[]>();
  const defaults = orderResults(['one'], [{ id: 'one', name: 'One' }], row => row.id);
  expectTypeOf(defaults).toEqualTypeOf<readonly (Row | FieldFailure)[]>();
  // @ts-expect-error
  orderResults([1], [{ id: 'one' }], row => row.id);
  expectTypeOf(fieldFailure('failure')).toEqualTypeOf<FieldFailure>();
  const objectLoader: ObjectLoader<Context> = {
    loader: createLoader<unknown, Context, unknown>({ batch: keys => keys }),
    isKey: value => typeof value === 'string',
  };
  expectTypeOf(objectLoader.isKey).returns.toEqualTypeOf<boolean>();
});

test('preserves explicit one- and two-generic legacy lazy calls', () => {
  const untyped: Loader<string> = keys => keys;
  const contextual: Loader<string, Context> = (keys, context) =>
    keys.map(key => context.prefix + key);
  expectTypeOf(lazy<string>(untyped, 'one')).toEqualTypeOf<LazyValue<string>>();
  expectTypeOf(lazy<string, Context>(contextual, 'one')).toEqualTypeOf<
    LazyValue<string, Context>
  >();
  expectTypeOf(lazy<string>(untyped, 'one', value => value)).toEqualTypeOf<LazyValue<string>>();
  expectTypeOf(lazy<string, Context>(contextual, 'one', value => value)).toEqualTypeOf<
    LazyValue<string, Context>
  >();
  // @ts-expect-error
  lazy<string>(untyped, 1);
  // @ts-expect-error
  lazy<string, Context>(contextual, 1);
});

test('types field resolvers in argument order and batch resolvers with context first', () => {
  const plain: PlainFieldResolver<Row, Args, Context, string> = (parent, args, context) => {
    expectTypeOf(args).toEqualTypeOf<Arguments<Args>>();
    // @ts-expect-error
    args.filter.ids.push('mutation');
    return context.prefix + parent.name;
  };
  const rich: FieldResolver<Row, Args, Context, string> = (parent, args, context, field) => {
    expectTypeOf(field.args).toEqualTypeOf<typeof args>();
    return plain(parent, args, context);
  };
  const batch: BatchResolver<Context, Args, Row, string> = (field, parents, context) =>
    parents.map(parent => rich(parent, field.args, context, field));
  expectTypeOf(batch).returns.toMatchTypeOf<PromiseOrValue<readonly (string | FieldFailure)[]>>();
  // @ts-expect-error
  const wrong: PlainFieldResolver<Row, Args, Context, number> = () => 'wrong';
  void wrong;
  const loader = createLoader({
    batch: (keys: readonly string[], ctx: Context) => keys.map(id => ({ id, name: ctx.prefix })),
  });
  const plainResolvers: ResolverRegistry<typeof plain> = { 'Row.a': plain };
  const request = {} as ExecutionRequest<Context>;
  execute({
    ...request,
    plainResolvers,
    resolvers: { 'Row.b': rich },
    batchResolvers: { 'Row.c': batch },
    objectLoaders: { Row: { loader, isKey: value => typeof value === 'string' } },
  });
  expectTypeOf<FieldPlan['children']>().toEqualTypeOf<SelectionScope | undefined>();
  expectTypeOf<FieldPlan>().not.toHaveProperty('streamSuppressed');
  expectTypeOf<ResolverField>().not.toHaveProperty('streamSuppressed');
  // @ts-expect-error
  const initial: InitialIncrementalPayload = { errors: [], pending: [], hasNext: true };
  void initial;
});
