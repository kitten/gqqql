// @ref LLP 0019#typescript-inference-evidence-and-acceptance
import { expectTypeOf, test } from 'vitest';
import { Kind, type ConstValue, type FeatureSettings, type Value } from '@gqqql/ast';
import { fieldFailure } from '@gqqql/execution';
import type { LazyValue, LoaderHandle, ResolverField } from '@gqqql/execution';
import type { ValueMap } from '@gqqql/values';
import { createBuilder as publicBuilder, type BuilderOptions, type OneOf } from '@gqqql/builder';
import {
  createBuilder,
  type Builder,
  type BuilderBundle,
  type FieldBuilder,
  type Input,
  type Output,
  type ResolveOutput,
  type ObjectRef,
  type ScalarRef,
} from '../index';

type Context = { prefix: string; rows(ids: readonly string[]): readonly User[] };
type User = { id: string; name: string | null; friend: string | null };
const t = createBuilder<Context>();
const Query = t.objectRef<{}>()('Query');
const User = t.objectRef<User>()('User');

test('raw configurations cannot borrow opaque finished-product witnesses or hidden callbacks', () => {
  const make = (f: FieldBuilder<{ hidden: string }, Context>) =>
    f.string({ resolve: parent => parent.hidden });
  let finished!: ReturnType<typeof make>;
  const source = t.object(t.objectRef<{ hidden: string }>()('OptionsSource'), {
    fields: f => ({ value: (finished = make(f)) }),
  });
  const Target = t.objectRef<{ value: number }>()('OptionsTarget');
  t.object(Target, {
    fields: f => ({
      // @ts-expect-error
      value: f.field({ ...finished, type: t.int }),
    }),
  });
  t.object(Target, {
    fields: f => ({
      // @ts-expect-error
      value: f.int({ ...finished }),
    }),
  });
  const argument = t.arg({ type: t.int, default: 1 });
  // @ts-expect-error
  t.arg({ ...argument, type: t.string });
  // @ts-expect-error
  t.arg({ ...t.nonNull(t.int) });
  // @ts-expect-error
  t.object(Target, { ...source, fields: f => ({ value: f.int() }) });
  // @ts-expect-error
  t.schema({ ...source, query: source, types: [], root: { hidden: 'value' } });
  const raw = { type: t.int, resolve: () => 1 };
  const rawArgument = { type: t.int, default: 1 };
  t.object(Target, { fields: f => ({ value: f.field({ ...raw }) }) });
  t.arg({ ...rawArgument });
});

test('single-call factory overloads retain feature literals after explicit context selection', () => {
  expectTypeOf(t).toEqualTypeOf<Readonly<Builder<Context, false>>>();
  expectTypeOf(createBuilder<Context>({ features: { incrementalDelivery: true } })).toEqualTypeOf<
    Readonly<Builder<Context, true>>
  >();
  expectTypeOf(createBuilder<Context>({ features: { incrementalDelivery: false } })).toEqualTypeOf<
    Readonly<Builder<Context, false>>
  >();
  const features: FeatureSettings = { incrementalDelivery: Math.random() > 0.5 };
  expectTypeOf(createBuilder<Context>({ features })).toEqualTypeOf<
    Readonly<Builder<Context, boolean>>
  >();
  expectTypeOf(createBuilder()).toEqualTypeOf<Readonly<Builder<unknown, false>>>();
  // @ts-expect-error
  createBuilder<Context>({ features: { incremental: true } });
  // @ts-expect-error
  createBuilder<Context>()();
  // @ts-expect-error
  t.object = t.object;
  // @ts-expect-error
  t.arg = t.arg;
  t.object(Query, {
    fields: f => {
      // @ts-expect-error
      f.field = f.field;
      // @ts-expect-error
      f.string = f.string;
      return { value: f.int({ resolve: () => 1 }) };
    },
  });
});

test('literal refs retain backing domains and use unchained wrappers and singleton lists', () => {
  expectTypeOf(User).toEqualTypeOf<ObjectRef<'User', User>>();
  expectTypeOf(User.name).toEqualTypeOf<'User'>();
  expectTypeOf(t.string).toEqualTypeOf<ScalarRef<'String', string>>();
  expectTypeOf<Output<typeof t.string>>().toEqualTypeOf<string | null | undefined>();
  const required = t.nonNull(t.string);
  expectTypeOf<Output<typeof required>>().toEqualTypeOf<string>();
  expectTypeOf<Input<typeof required>>().toEqualTypeOf<string>();
  const list = [required] as const;
  expectTypeOf<Input<typeof list>>().toEqualTypeOf<readonly string[] | null | undefined>();
  const nested = t.nonNull([t.nonNull([required])]);
  const nestedInput: Input<typeof nested> = [['a'], ['b']];
  void nestedInput;
  // @ts-expect-error
  t.nonNull(required);
  // @ts-expect-error
  User.nonNull();
  // @ts-expect-error
  t.list(User);
  const widened: string = 'Dynamic';
  // @ts-expect-error
  t.objectRef<User>()(widened);
  // @ts-expect-error
  t.objectRef<User>('User');
});

test('resolvers infer source, args, context and rich field metadata from the field contract', () => {
  const query = t.objectType(Query, {
    fields: f => ({
      user: f.field({
        type: User,
        args: {
          id: t.arg({ type: t.id, nonNull: true }),
          count: t.arg({ type: t.int, default: 2 }),
          optional: t.arg({ type: t.string }),
        },
        resolve: (parent, args, ctx, field) => {
          expectTypeOf(parent).toEqualTypeOf<{}>();
          expectTypeOf(args.id).toEqualTypeOf<string>();
          expectTypeOf(args.count).toEqualTypeOf<number | null>();
          expectTypeOf(args.optional).toEqualTypeOf<string | null | undefined>();
          expectTypeOf(ctx).toEqualTypeOf<Context>();
          expectTypeOf(field.args.id).toEqualTypeOf<string>();
          expectTypeOf(field.path()).toEqualTypeOf<readonly (string | number)[]>();
          expectTypeOf(field.signal).toEqualTypeOf<AbortSignal>();
          return { id: args.id, name: ctx.prefix, friend: null };
        },
      }),
      name: f.string({ nonNull: true, resolve: () => 'Ada' }),
      id: f.id({ resolve: () => '1' }),
      int: f.int({ resolve: () => 1 }),
      float: f.float({ resolve: () => 1.5 }),
      boolean: f.boolean({ resolve: () => true }),
    }),
  });
  const user = t.object(User, {
    fields: f => ({ id: f.id({ nonNull: true }), name: f.string(), friend: f.string() }),
  });
  expectTypeOf(t.schema({ query, types: [user] })).toEqualTypeOf<BuilderBundle<Context>>();
  // @ts-expect-error
  t.object(Query, { fields: f => ({ wrong: f.string({ resolve: () => 1 }) }) });
  // @ts-expect-error
  t.object(Query, { fields: f => ({ wrong: f.int({ nonNull: true, resolve: () => null }) }) });
  // @ts-expect-error
  t.object(Query, {
    fields: f => ({
      // @ts-expect-error
      wrong: f.string({ resolve: (_: {}, _a: {}, ctx: { missing: string }) => ctx.missing }),
    }),
  });
  // @ts-expect-error
  t.object(Query, { fields: f => ({ wrong: f.string({ resolve: (_, args) => args.missing }) }) });
});

test('plain overrides and batch callbacks preserve safe callback signatures', () => {
  t.object(Query, {
    fields: f => ({
      plain: f.string({
        plainResolver: true,
        resolve: (root, _args, ctx) => {
          expectTypeOf(root).toEqualTypeOf<{}>();
          expectTypeOf(ctx).toEqualTypeOf<Context>();
          return ctx.prefix;
        },
      }),
      rich: f.string({ plainResolver: false, resolve: (_, __, ___, field) => field.name }),
      rest: f.string({ resolve: (..._args: unknown[]) => 'rest' }),
      dynamic: f.string({ plainResolver: Math.random() > 0.5, resolve: () => 'same signature' }),
      batch: f.batch({
        type: t.int,
        args: { n: t.arg({ type: t.int, nonNull: true }) },
        resolve: (field, parents, ctx) => {
          expectTypeOf(parents).toEqualTypeOf<readonly {}[]>();
          expectTypeOf(field.args.n).toEqualTypeOf<number>();
          expectTypeOf(ctx).toEqualTypeOf<Context>();
          return parents.map(() => Promise.resolve(field.args.n));
        },
      }),
    }),
  });
  // @ts-expect-error
  t.object(Query, {
    fields: f => ({
      x: f.string({
        plainResolver: true,
        // @ts-expect-error
        resolve: (_: {}, _a: {}, _c: Context, field: ResolverField) => field.name,
      }),
    }),
  });
  // @ts-expect-error
  t.object(Query, {
    fields: f => ({
      x: f.string({
        plainResolver: Math.random() > 0.5,
        // @ts-expect-error
        resolve: (_: {}, _a: {}, _c: Context, field: ResolverField) => field.name,
      }),
    }),
  });
  // @ts-expect-error
  t.object(Query, { fields: f => ({ x: f.batch({ type: t.int, resolve: () => ['wrong'] }) }) });
  t.object(User, {
    fields: f => ({
      // @ts-expect-error
      x: f.batch({ type: t.int, resolve: (_, parents) => parents.map(p => p.absent) }),
    }),
  });
});

test('default property checking distinguishes explicit callbacks from resolverless fields', () => {
  t.object(User, { fields: f => ({ id: f.id({ nonNull: true }), name: f.string() }) });
  t.object(User, { fields: f => ({ computed: f.int({ resolve: () => 3 }) }) });
  // @ts-expect-error
  t.object(User, { fields: f => ({ absent: f.string() }) });
  // @ts-expect-error
  t.object(User, { fields: f => ({ id: f.int() }) });
  // @ts-expect-error
  t.object(User, { fields: f => ({ name: f.string({ nonNull: true }) }) });
  type MethodModel = {
    value(args: { readonly n: number }, ctx: Context, field: ResolverField): string;
  };
  const method = t.objectRef<MethodModel>()('Method');
  t.object(method, {
    fields: f => ({ value: f.string({ args: { n: t.arg({ type: t.int, nonNull: true }) } }) }),
  });
  // @ts-expect-error
  t.object(method, {
    fields: f => ({ value: f.string({ args: { n: t.arg({ type: t.string, nonNull: true }) } }) }),
  });
  const first = t.object(User, { fields: f => ({ id: f.id() }) });
  t.object(first, { fields: f => ({ name: f.string() }) });
  // @ts-expect-error
  t.object(first, { fields: f => ({ id: f.id() }) });
});

test('input objects, default presence and nested readonly argument domains agree', () => {
  const Filter = t.inputRef<{ ids: readonly string[]; term?: string | null }>()('Filter');
  const filter = t.inputType(Filter, {
    fields: a => ({ ids: a.field({ type: t.nonNull([t.nonNull(t.id)]) }), term: a.string() }),
  });
  const query = t.object(Query, {
    fields: f => ({
      search: f.string({
        args: {
          filter: t.arg({ type: Filter, nonNull: true }),
          required: t.arg({ type: t.int, nonNull: true }),
          defaulted: t.arg({ type: t.string, default: 'text' }),
          nullableDefault: t.arg({ type: t.string, default: null }),
          omitted: t.arg({ type: t.int, default: undefined }),
        },
        resolve: (_, args) => {
          expectTypeOf(args.filter.ids).toEqualTypeOf<readonly string[]>();
          expectTypeOf(args.filter.term).toEqualTypeOf<string | null | undefined>();
          expectTypeOf(args.required).toEqualTypeOf<number>();
          expectTypeOf(args.defaulted).toEqualTypeOf<string | null>();
          expectTypeOf(args.nullableDefault).toEqualTypeOf<string | null>();
          expectTypeOf(args.omitted).toEqualTypeOf<number | null | undefined>();
          // @ts-expect-error
          args.filter.ids.push('x');
          // @ts-expect-error
          args.required = 2;
          return args.filter.ids.join(',');
        },
      }),
    }),
  });
  t.schema({ query, types: [filter] });
  const badShape = t.inputRef<{ count: number }>()('BadShape');
  // @ts-expect-error
  t.input(badShape, { fields: a => ({ count: a.string({ nonNull: true }) }) });
  // @ts-expect-error
  t.input(badShape, { fields: a => ({ count: a.int() }) });
  // @ts-expect-error
  t.input(badShape, { fields: a => ({ count: a.int({ nonNull: true }), extra: a.string() }) });
  // @ts-expect-error
  t.arg({ type: Filter, default: { ids: [] } });
  // @ts-expect-error
  t.arg({ type: User });
  // @ts-expect-error
  t.object(Query, {
    // @ts-expect-error
    fields: f => ({ x: f.field({ type: Filter, resolve: () => ({ ids: [] }) }) }),
  });
});

test('constant defaults reject undefined contents, non-null nulls and variable AST nodes', () => {
  t.arg({ type: t.nonNull([t.nonNull(t.int)]), default: [1, 2] });
  t.arg({ type: [t.string], default: ['a', null] });
  t.arg({ type: t.int, default: undefined });
  t.arg({ type: t.int, defaultLiteral: undefined });
  const literal: ConstValue = { kind: Kind.Int, value: '1' };
  t.arg({ type: t.int, defaultLiteral: literal });
  // @ts-expect-error
  t.arg({ type: t.int, nonNull: true, default: null });
  // @ts-expect-error
  t.arg({ type: [t.string], default: [undefined] });
  // @ts-expect-error
  t.arg({ type: t.int, default: '1' });
  // @ts-expect-error
  t.arg({ type: t.int, default: 1, defaultLiteral: literal });
  // @ts-expect-error
  t.arg({ type: t.int, defaultLiteral: { kind: Kind.Variable, name: 'n' } });
  const flag: boolean = Math.random() > 0.5;
  // @ts-expect-error
  t.arg({ type: t.int, nonNull: flag });
  // @ts-expect-error
  t.arg({ type: t.nonNull(t.int), nonNull: true });
  const conditionalType = Math.random() > 0.5 ? t.nonNull(t.int) : t.int;
  // @ts-expect-error
  t.arg({ type: conditionalType, nonNull: true });
  // @ts-expect-error
  t.object(Query, { fields: f => ({ x: f.int({ nonNull: flag, resolve: () => 1 }) }) });
  // @ts-expect-error
  t.object(Query, {
    // @ts-expect-error
    fields: f => ({ x: f.field({ type: t.nonNull(t.int), nonNull: true, resolve: () => 1 }) }),
  });
});

test('OneOf inputs require an exclusive union and nullable defaultless members', () => {
  type Choice = { id: string; name?: never } | { id?: never; name: string };
  const Choice = t.inputRef<Choice>()('Choice');
  t.input(Choice, { oneOf: true, fields: a => ({ id: a.id(), name: a.string() }) });
  // @ts-expect-error
  t.input(t.inputRef<{ id?: string | null; name?: string | null }>()('Loose'), {
    oneOf: true,
    fields: a => ({ id: a.id(), name: a.string() }),
  });
  // @ts-expect-error
  t.input(Choice, {
    oneOf: true,
    fields: a => ({ id: a.id({ nonNull: true }), name: a.string() }),
  });
  // @ts-expect-error
  t.input(Choice, { oneOf: true, fields: a => ({ id: a.id({ default: '1' }), name: a.string() }) });
  type Invalid = Input<typeof Choice>;
  const valid: Invalid = { id: '1' };
  void valid;
  // @ts-expect-error
  const two: Invalid = { id: '1', name: 'Ada' };
  void two;
  // @ts-expect-error
  const zero: Invalid = {};
  void zero;
});

test('enum tuples must name every enum member exactly once and never map values', () => {
  const Color = t.enumRef<'RED' | 'BLUE'>()('Color');
  t.enumType(Color, { values: ['RED', 'BLUE'] });
  // @ts-expect-error
  t.enumType(Color, { values: ['RED'] });
  // @ts-expect-error
  t.enumType(Color, { values: ['RED', 'BLUE', 'RED'] });
  // @ts-expect-error
  t.enumType(Color, { values: ['RED', 'BLUE', 'GREEN'] });
  // @ts-expect-error
  t.enumType(Color, { values: { RED: 1, BLUE: 2 } });
  const widened: ('RED' | 'BLUE')[] = ['RED', 'BLUE'];
  // @ts-expect-error
  t.enumType(Color, { values: widened });
  expectTypeOf<Input<typeof Color>>().toEqualTypeOf<'RED' | 'BLUE' | null | undefined>();
  expectTypeOf<Output<typeof Color>>().toEqualTypeOf<'RED' | 'BLUE' | null | undefined>();
});

test('typed field policies select Int and one-level ID-list argument names', () => {
  t.object(Query, {
    fields: f => ({
      count: f.int({
        args: { first: t.arg({ type: t.int }), last: t.arg({ type: t.int, nonNull: true }) },
        fieldPolicies: { costMultiplier: { sizeArguments: ['first', 'last'], defaultSize: 5 } },
        resolve: () => 1,
      }),
      users: f.string({
        args: {
          first: t.arg({ type: t.int }),
          required: t.arg({ type: t.int, nonNull: true }),
          ids: t.arg({ type: t.nonNull([t.nonNull(t.id)]) }),
          name: t.arg({ type: t.string }),
        },
        fieldPolicies: {
          pagination: { sizeArgument: 'first', defaultSize: 2, maxSize: 100 },
          bulkIds: { argument: 'ids', maxIds: 10 },
          costWeight: 2,
        },
        resolve: () => '',
      }),
    }),
  });
  // @ts-expect-error
  t.object(Query, {
    fields: f => ({
      x: f.int({
        args: { first: t.arg({ type: t.int }) },
        // @ts-expect-error
        fieldPolicies: { costMultiplier: { sizeArguments: ['missing'] } },
        resolve: () => 1,
      }),
    }),
  });
  // @ts-expect-error
  t.object(Query, {
    fields: f => ({
      x: f.int({
        args: { first: t.arg({ type: t.string }) },
        // @ts-expect-error
        fieldPolicies: { costMultiplier: { sizeArguments: ['first'] } },
        resolve: () => 1,
      }),
    }),
  });
  // @ts-expect-error
  t.object(Query, {
    fields: f => ({
      x: f.int({
        args: { first: t.arg({ type: t.int }) },
        // @ts-expect-error
        fieldPolicies: { pagination: { sizeArgument: 'frist' } },
        resolve: () => 1,
      }),
    }),
  });
  // @ts-expect-error
  t.object(Query, {
    fields: f => ({
      x: f.int({
        args: { first: t.arg({ type: t.string }) },
        // @ts-expect-error
        fieldPolicies: { pagination: { sizeArgument: 'first' } },
        resolve: () => 1,
      }),
    }),
  });
  // @ts-expect-error
  t.object(Query, {
    fields: f => ({
      x: f.int({
        args: { ids: t.arg({ type: [t.string] }) },
        // @ts-expect-error
        fieldPolicies: { bulkIds: { argument: 'ids' } },
        resolve: () => 1,
      }),
    }),
  });
  // @ts-expect-error
  t.object(Query, {
    fields: f => ({
      x: f.int({
        args: { ids: t.arg({ type: [[t.id]] }) },
        // @ts-expect-error
        fieldPolicies: { bulkIds: { argument: 'ids' } },
        resolve: () => 1,
      }),
    }),
  });
});

test('interfaces are declaration-only and unions retain exact member domains', () => {
  // @ts-expect-error
  t.interfaceRef<string>();
  // @ts-expect-error
  t.unionRef<number>();
  // @ts-expect-error
  t.interfaceRef<null>();
  // @ts-expect-error
  t.unionRef<{ id: string } | string>();
  // @ts-expect-error
  type PrimitiveInterface = import('../index').InterfaceRef<'PrimitiveInterface', string>;
  // @ts-expect-error
  type PrimitiveUnion = import('../index').UnionRef<'PrimitiveUnion', number>;
  type Callable = (() => string) & { readonly __typename: 'CallableUser' };
  const CallableUser = t.objectRef<Callable>()('CallableUser');
  const CallableNode = t.interfaceRef<Callable>()('CallableNode');
  const callableNode = t.interface(CallableNode, { fields: f => ({ value: f.string() }) });
  const callableUser = t.object(CallableUser, {
    interfaces: [CallableNode],
    fields: f => ({ value: f.string({ resolve: parent => parent() }) }),
  });
  const CallableChoice = t.unionRef<Callable>()('CallableChoice');
  const callableChoice = t.union(CallableChoice, {
    types: [CallableUser],
    resolveType: value => value.__typename,
  });
  const callable: Callable = Object.assign(() => 'value', { __typename: 'CallableUser' as const });
  const callableQuery = t.object(Query, {
    fields: f => ({
      node: f.field({ type: CallableNode, resolve: () => callable }),
      choice: f.field({ type: CallableChoice, resolve: () => callable }),
      nullableNode: f.field({ type: CallableNode, resolve: () => null }),
      omittedChoice: f.field({ type: CallableChoice, resolve: () => undefined }),
    }),
  });
  t.schema({ query: callableQuery, types: [callableNode, callableUser, callableChoice] });
  // @ts-expect-error
  t.object(Query, {
    // @ts-expect-error
    fields: f => ({ node: f.field({ type: t.nonNull(CallableNode), resolve: () => null }) }),
  });
  const EmptyNode = t.interfaceRef<{}>()('EmptyNode');
  const EmptyChoice = t.unionRef<{}>()('EmptyChoice');
  // @ts-expect-error
  t.object(Query, {
    // @ts-expect-error
    fields: f => ({ node: f.field({ type: EmptyNode, resolve: () => 'primitive' }) }),
  });
  // @ts-expect-error
  t.object(Query, { fields: f => ({ choice: f.field({ type: EmptyChoice, resolve: () => 1 }) }) });
  t.object(Query, {
    fields: f => ({
      node: f.field({ type: EmptyNode, resolve: () => ({}) }),
      choice: f.field({ type: EmptyChoice, resolve: () => null }),
    }),
  });
  type A = { __typename: 'A'; id: string };
  type B = { __typename: 'B'; id: string; count: number };
  const Node = t.interfaceRef<A | B>()('Node');
  const A = t.objectRef<A>()('A');
  const B = t.objectRef<B>()('B');
  const node = t.interfaceType(Node, {
    fields: f => ({ id: f.id({ nonNull: true }) }),
    resolveType: value => value.__typename,
  });
  const a = t.object(A, { interfaces: [Node], fields: f => ({ id: f.id({ nonNull: true }) }) });
  const b = t.object(B, {
    interfaces: [Node],
    fields: f => ({ id: f.id({ nonNull: true }), count: f.int() }),
  });
  const Result = t.unionRef<A | B>()('Result');
  const result = t.unionType(Result, { types: [A, B], resolveType: value => value.__typename });
  const query = t.object(Query, {
    fields: f => ({
      node: f.field({ type: Node, resolve: () => ({ __typename: 'A' as const, id: 'a' }) }),
      result: f.field({
        type: Result,
        resolve: () => ({ __typename: 'B' as const, id: 'b', count: 1 }),
      }),
    }),
  });
  t.schema({ query, types: [node, a, b, result] });
  // @ts-expect-error
  t.interface(Node, { fields: f => ({ id: f.id({ resolve: () => 'id' }) }) });
  // @ts-expect-error
  t.interface(Node, { fields: f => ({ id: f.batch({ type: t.id, resolve: () => [] }) }) });
  // @ts-expect-error
  t.union(Result, { types: [A, B], resolveType: () => 'Unknown' });
  // @ts-expect-error
  t.union(Result, { types: [A], resolveType: () => 'A' });
  const impossible = t.interface(Node, {
    fields: f => ({ id: f.id() }),
    resolveType: () => 'Unknown',
  });
  // @ts-expect-error
  t.schema({ query, types: [impossible, a, b, result] });
});

test('schema completeness retains backing kind, model, loader and root-role witnesses', () => {
  const query = t.object(Query, {
    fields: f => ({
      user: f.field({ type: User, resolve: () => ({ id: '1', name: null, friend: null }) }),
    }),
  });
  const user = t.object(User, { fields: f => ({ id: f.id() }) });
  t.schema({ query, types: [user] });
  // @ts-expect-error
  t.schema({ query, types: [] });
  const Wrong = t.objectRef<{ id: string }>()('User');
  const wrong = t.object(Wrong, { fields: f => ({ id: f.id() }) });
  // @ts-expect-error
  t.schema({ query, types: [wrong] });
  const InputUser = t.inputRef<{ id?: string | null }>()('User');
  const inputUser = t.input(InputUser, { fields: a => ({ id: a.id() }) });
  // @ts-expect-error
  t.schema({ query, types: [inputUser] });
  const rootQuery = t.object(t.objectRef<{ service: string }>()('Root'), {
    fields: f => ({ service: f.string() }),
  });
  // @ts-expect-error
  t.schema({ query: rootQuery, types: [] });
  t.schema({ query: rootQuery, types: [], root: { service: 'safe' } });
  // @ts-expect-error
  t.schema({ query: rootQuery, types: [], root: { service: 1 } });
  // @ts-expect-error
  t.schema({ query: t.object(Query, { fields: f => ({ x: f.int({ resolve: () => 1 }) }) }) });
});

test('subscriptions infer producer event payloads into the resolve parent without chaining', () => {
  const Subscription = t.objectRef<{}>()('Subscription');
  const subscription = t.subscriptionType(Subscription, {
    fields: f => ({
      event: f.subscription(
        async function* (root, args, ctx, field) {
          expectTypeOf(root).toEqualTypeOf<{}>();
          expectTypeOf(args.id).toEqualTypeOf<string>();
          expectTypeOf(ctx).toEqualTypeOf<Context>();
          expectTypeOf(field.args.id).toEqualTypeOf<string>();
          yield { message: ctx.prefix + args.id };
        },
        {
          type: t.string,
          args: { id: t.arg({ type: t.id, nonNull: true }) },
          resolve: (event, args, ctx, field) => {
            expectTypeOf(event).toEqualTypeOf<{ message: string }>();
            expectTypeOf(args.id).toEqualTypeOf<string>();
            expectTypeOf(ctx).toEqualTypeOf<Context>();
            expectTypeOf(field.args.id).toEqualTypeOf<string>();
            return event.message;
          },
        },
      ),
      plain: f.subscription(
        async function* () {
          yield { n: 1 };
        },
        { type: t.int, plainResolver: true, resolve: event => event.n },
      ),
    }),
  });
  const query = t.queryType(Query, { fields: f => ({ ok: f.boolean({ resolve: () => true }) }) });
  t.schema({ query, subscription, types: [] });
  // @ts-expect-error
  t.schema({ query: subscription, types: [] });
  // @ts-expect-error
  t.schema({ query, subscription: query, types: [] });
  // @ts-expect-error
  t.subscription(Subscription, {
    fields: f => ({
      x: f.subscription(
        async function* () {
          yield 1;
        },
        { type: t.int },
      ),
    }),
  });
  t.subscription(Subscription, {
    // @ts-expect-error
    fields: f => ({ x: f.field({ type: t.int, resolve: () => 1 }) }),
  });
  t.subscription(Subscription, {
    fields: f => ({
      x: f.subscription(
        async function* () {
          yield { n: 1 };
        },
        // @ts-expect-error
        { type: t.int, resolve: event => event.missing },
      ),
    }),
  });
});

test('scalar hooks retain independent input, accepted result, serialized output and AST domains', () => {
  const DateRef = t.scalarRef<Date, Date, string>()('Date');
  const date = t.scalarType(DateRef, {
    coerceInput: raw => {
      expectTypeOf(raw).toEqualTypeOf<unknown>();
      return new Date(String(raw));
    },
    coerceLiteral: (literal, variables) => {
      expectTypeOf(literal).toEqualTypeOf<Value>();
      expectTypeOf(variables).toEqualTypeOf<ValueMap>();
      return new Date(0);
    },
    coerceResult: value => {
      expectTypeOf(value).toEqualTypeOf<Date>();
      return value.toISOString();
    },
  });
  const query = t.object(Query, {
    fields: f => ({
      date: f.field({
        type: DateRef,
        args: {
          date: t.arg({
            type: DateRef,
            defaultLiteral: { kind: Kind.String, value: '2020', block: false },
          }),
        },
        resolve: (_, args) => args.date,
      }),
    }),
  });
  t.schema({ query, types: [date] });
  // @ts-expect-error
  t.arg({ type: DateRef, default: new Date() });
  // @ts-expect-error
  t.object(Query, {
    // @ts-expect-error
    fields: f => ({ date: f.field({ type: DateRef, resolve: () => '2020-01-01' }) }),
  });
  t.scalarType(DateRef, {
    coerceInput: () => new Date(),
    coerceLiteral: () => new Date(),
    // @ts-expect-error
    coerceResult: () => 1,
  });
});

test('list output accepts real iterable containers, pending/lazy entries and only enabled async sources', () => {
  const enabled = createBuilder<Context>({ features: { incrementalDelivery: true } });
  const widened = createBuilder<Context>({
    features: { incrementalDelivery: Math.random() > 0.5 },
  });
  async function* numbers() {
    yield 1;
  }
  t.object(Query, {
    fields: f => ({ values: f.field({ type: [t.int], resolve: () => new Set([1, 2]) }) }),
  });
  t.object(Query, {
    fields: f => ({
      values: f.field({ type: [t.int], resolve: () => [Promise.resolve(1), null] }),
    }),
  });
  enabled.object(Query, {
    fields: f => ({ values: f.field({ type: [enabled.int], resolve: numbers }) }),
  });
  // @ts-expect-error
  t.object(Query, { fields: f => ({ values: f.field({ type: [t.int], resolve: numbers }) }) });
  // @ts-expect-error
  widened.object(Query, {
    // @ts-expect-error
    fields: f => ({ values: f.field({ type: [widened.int], resolve: numbers }) }),
  });
  // @ts-expect-error
  t.object(Query, {
    // @ts-expect-error
    fields: f => ({ values: f.field({ type: [t.string], resolve: () => 'abc' }) }),
  });
  // @ts-expect-error
  t.object(Query, { fields: f => ({ values: f.field({ type: [], resolve: () => [] }) }) });
  // @ts-expect-error
  t.object(Query, {
    // @ts-expect-error
    fields: f => ({ values: f.field({ type: [t.int, t.string], resolve: () => [] }) }),
  });
  const array = [t.int];
  // @ts-expect-error
  t.object(Query, { fields: f => ({ values: f.field({ type: array, resolve: () => [] }) }) });
});

test('bound loader handles infer context, rows and projections without explicit generic triples', () => {
  const users = t.loader({
    batch: (ids: readonly string[], ctx, signal) => {
      expectTypeOf(ctx).toEqualTypeOf<Context>();
      expectTypeOf(signal).toEqualTypeOf<AbortSignal>();
      return ctx.rows(ids);
    },
  });
  expectTypeOf(users).toEqualTypeOf<LoaderHandle<string, Context, User>>();
  expectTypeOf(users.load('1')).toEqualTypeOf<LazyValue<string, Context, User>>();
  expectTypeOf(users.load('1', row => row.name)).toEqualTypeOf<
    LazyValue<string, Context, string | null>
  >();
  expectTypeOf(users.load('1', row => Promise.resolve(row.id))).toEqualTypeOf<
    LazyValue<string, Context, string>
  >();
  // @ts-expect-error
  users.load(1);
  // @ts-expect-error
  users.load('1', row => row.absent);
  // @ts-expect-error
  users.load('1').then;
  // @ts-expect-error
  const promise: PromiseLike<User> = users.load('1');
  void promise;
  const asyncRows = t.loader({
    batch: (ids: readonly number[]) => ids.map(id => Promise.resolve({ id })),
  });
  expectTypeOf(asyncRows.load(1, row => row.id)).toEqualTypeOf<
    LazyValue<number, Context, number>
  >();
  const loadable = t.objectRef('LoadedUser', users);
  expectTypeOf(loadable.name).toEqualTypeOf<'LoadedUser'>();
  t.loadableObject(loadable, { fields: f => ({ id: f.id(), name: f.string() }) });
  t.object(Query, {
    fields: f => ({
      user: f.field({ type: loadable, resolve: () => '1' }),
      full: f.field({ type: loadable, resolve: () => ({ id: '1', name: null, friend: null }) }),
      lazy: f.field({ type: loadable, resolve: () => users.load('1') }),
    }),
  });
  // @ts-expect-error
  t.object(loadable, { fields: f => ({ id: f.id() }) });
  // @ts-expect-error
  t.objectRef('Invalid', t.loader({ batch: (keys: readonly string[]) => keys }));
});

test('loadable composite domains require explicit discriminants and guards', () => {
  type Key = { kind: 'key'; id: string };
  type Model = { kind: 'model'; id: string; name: string };
  const rows = t.loader({
    batch: (keys: readonly Key[]) =>
      keys.map(k => ({ kind: 'model' as const, id: k.id, name: 'Name' })),
  });
  const Ref = t.objectRef('Composite', rows);
  t.loadableObject(Ref, {
    isKey: (value): value is Key => value.kind === 'key',
    fields: f => ({ id: f.id(), name: f.string() }),
  });
  // @ts-expect-error
  t.loadableObject(Ref, { fields: f => ({ id: f.id() }) });
  const overlapRows = t.loader({
    batch: (keys: readonly { id: string }[]) => keys.map(() => ({ name: 'Name' })),
  });
  const Overlap = t.objectRef('Overlap', overlapRows);
  // @ts-expect-error
  t.loadableObject(Overlap, {
    isKey: (value): value is { id: string } => 'id' in value,
    fields: f => ({ name: f.string() }),
  });
  const Ordinary = t.objectRef<Model>()('Ordinary');
  // @ts-expect-error
  t.loadableObject(Ordinary, {
    isKey: (_value: unknown): _value is Key => false,
    fields: f => ({ id: f.id() }),
  });
});

test('recursive refs keep fields outside the model witness and nested uses require supplied definitions', () => {
  type Tree = { label: string; children: readonly Tree[] };
  const Tree = t.objectRef<Tree>()('Tree');
  const tree = t.object(Tree, {
    fields: f => ({ label: f.string(), children: f.field({ type: [Tree] }) }),
  });
  const query = t.object(Query, {
    fields: f => ({
      tree: f.field({ type: Tree, resolve: () => ({ label: 'root', children: [] }) }),
    }),
  });
  t.schema({ query, types: [tree] });
  // @ts-expect-error
  t.schema({ query, types: [] });
  const Search = t.inputRef<{ child?: { child?: unknown } | null }>()('Search');
  void Search;
  const Filter = t.inputRef<{ term?: string | null }>()('DependencyFilter');
  const filter = t.input(Filter, { fields: a => ({ term: a.string() }) });
  const q = t.object(Query, {
    fields: f => ({
      find: f.string({ args: { filter: t.arg({ type: Filter }) }, resolve: () => 'result' }),
    }),
  });
  t.schema({ query: q, types: [filter] });
  // @ts-expect-error
  t.schema({ query: q, types: [] });
});

test('loadable schema dependencies retain capability and key domains beyond matching names', () => {
  const users = t.loader({ batch: (keys: readonly string[]) => keys.map(id => ({ id })) });
  const Loaded = t.objectRef('Capability', users);
  const loaded = t.loadableObject(Loaded, { fields: f => ({ id: f.id() }) });
  const query = t.object(Query, {
    fields: f => ({ user: f.field({ type: Loaded, resolve: () => '1' }) }),
  });
  t.schema({ query, types: [loaded] });
  const ordinary = t.object(t.objectRef<{ id: string }>()('Capability'), {
    fields: f => ({ id: f.id() }),
  });
  // @ts-expect-error
  t.schema({ query, types: [ordinary] });
  const numeric = t.objectRef(
    'Capability',
    t.loader({ batch: (keys: readonly number[]) => keys.map(id => ({ id: String(id) })) }),
  );
  const numericDefinition = t.loadableObject(numeric, { fields: f => ({ id: f.id() }) });
  // @ts-expect-error
  t.schema({ query, types: [numericDefinition] });
  // @ts-expect-error
  t.objectType(Loaded, { fields: f => ({ id: f.id() }) });
});

test('callback values never widen scalar nullability or permit incompatible lazy projections', () => {
  const names = t.loader({
    batch: (keys: readonly string[]) => keys.map(id => ({ id, name: id })),
  });
  t.object(Query, {
    fields: f => ({
      names: f.field({
        type: [t.nonNull(t.string)],
        resolve: () => [names.load('1', row => row.name)],
      }),
    }),
  });
  // @ts-expect-error
  t.object(Query, {
    // @ts-expect-error
    fields: f => ({ wrong: f.int({ resolve: () => names.load('1', row => row.name) }) }),
  });
  // @ts-expect-error
  t.object(Query, {
    // @ts-expect-error
    fields: f => ({ wrong: f.field({ type: [t.nonNull(t.int)], resolve: () => [null] }) }),
  });
  // @ts-expect-error
  t.object(Query, {
    fields: f => ({
      // @ts-expect-error
      wrong: f.field({ type: [t.nonNull(t.int)], resolve: () => [Promise.resolve(null)] }),
    }),
  });
  const nullable = names.load('1', () => null);
  // @ts-expect-error
  const nonNull: ResolveOutput<
    ReturnType<typeof t.nonNull<typeof t.int>>,
    false,
    Context
  > = nullable;
  void nonNull;
  const required = t.nonNull(t.int);
  const value: ResolveOutput<typeof required, false, Context> = Promise.resolve(2);
  void value;
});

test('closed field and argument builders reject raw configuration records', () => {
  // @ts-expect-error
  t.object(Query, {
    // @ts-expect-error
    fields: f => ({ x: f.string({ args: { n: { type: t.int } }, resolve: () => '' }) }),
  });
  // @ts-expect-error
  t.input(t.inputRef<{ n?: number | null }>()('RawInput'), {
    fields: () => ({ n: { type: t.int } }),
  });
  // @ts-expect-error
  t.object(Query, { fields: () => ({ x: { type: t.string, resolve: () => 'raw' } }) });
  // @ts-expect-error
  t.object(Query, { fields: f => ({ x: f.string({ resolve: () => '', wrapResolve: true }) }) });
});

test('interface omission requires a literal typename and concrete backing models satisfy interface domains', () => {
  const Named = t.interfaceRef<{ id: string }>()('Named');
  // @ts-expect-error
  t.interface(Named, { fields: f => ({ id: f.id() }) });
  const named = t.interface(Named, { fields: f => ({ id: f.id() }), resolveType: () => 'Wrong' });
  void named;
  const Wrong = t.objectRef<{ id: number }>()('Wrong');
  // @ts-expect-error
  t.object(Wrong, { interfaces: [Named], fields: f => ({ id: f.int() }) });
  type Tagged = { __typename: 'Tagged'; id: string };
  const Tagged = t.interfaceRef<Tagged>()('TaggedNode');
  t.interface(Tagged, { fields: f => ({ id: f.id() }) });
});

test('schema arrays retain a finite definition set rather than widened mutable inventory', () => {
  const query = t.object(Query, {
    fields: f => ({
      user: f.field({ type: User, resolve: () => ({ id: '1', name: null, friend: null }) }),
    }),
  });
  const user = t.object(User, { fields: f => ({ id: f.id() }) });
  const definitions: (typeof user)[] = [user];
  // @ts-expect-error
  t.schema({ query, types: definitions });
});

test('loader-backed refs preserve nullable, asynchronous and per-key failure rows', () => {
  const nullable = t.loader({
    batch: (keys: readonly string[]) => keys.map(id => (id === 'missing' ? null : { id })),
  });
  const Nullable = t.objectRef('NullableRow', nullable);
  t.loadableObject(Nullable, { fields: f => ({ id: f.id() }) });
  const failed = t.loader({
    batch: (keys: readonly string[]) =>
      keys.map(id => (id === 'missing' ? fieldFailure('not found') : { id })),
  });
  const Failed = t.objectRef('FallibleRow', failed);
  t.loadableObject(Failed, { fields: f => ({ id: f.id() }) });
});

test('definitions preserve the context required by their original callbacks', () => {
  type A = { token: string };
  type B = { other: number };
  const a = createBuilder<A>();
  const b = createBuilder<B>();
  const richer = createBuilder<A & B>();
  const Ref = a.objectRef<{}>()('ContextQuery');
  const query = a.object(Ref, {
    fields: f => ({ token: f.string({ resolve: (_, __, ctx) => ctx.token }) }),
  });
  a.schema({ query, types: [] });
  richer.schema({ query, types: [] });
  // @ts-expect-error
  b.schema({ query, types: [] });
  // @ts-expect-error
  b.object(query, { fields: f => ({ other: f.int({ resolve: (_, __, ctx) => ctx.other }) }) });
});

test('hoisted finished fields retain both source-model and context requirements', () => {
  type A = { token: string };
  type B = { other: number };
  const a = createBuilder<A>();
  const b = createBuilder<B>();
  const richer = createBuilder<A & B>();
  const Ref = a.objectRef<{ id: string }>()('FieldSource');
  const make = (f: FieldBuilder<{ id: string }, A>) =>
    f.string({ resolve: (parent, _, ctx) => parent.id + ctx.token });
  let saved!: ReturnType<typeof make>;
  a.object(Ref, { fields: f => ({ value: (saved = make(f)) }) });
  richer.object(Ref, { fields: () => ({ value: saved }) });
  // @ts-expect-error
  b.object(Ref, { fields: () => ({ value: saved }) });
  const Wrong = a.objectRef<{ count: number }>()('WrongFieldSource');
  // @ts-expect-error
  a.object(Wrong, { fields: () => ({ value: saved }) });
});

test('hoisted incremental fields retain their enabled or widened feature-profile witness', () => {
  const enabled = createBuilder({ features: { incrementalDelivery: true } });
  const ordinary = createBuilder();
  const widened = createBuilder({ features: { incrementalDelivery: Math.random() > 0.5 } });
  const Ref = ordinary.objectRef<{}>()('ProfileQuery');
  const makeAsync = (f: FieldBuilder<{}, unknown, true>) =>
    f.field({
      type: [enabled.int],
      resolve: async function* () {
        yield 1;
      },
    });
  let asyncField!: ReturnType<typeof makeAsync>;
  enabled.object(Ref, { fields: f => ({ values: (asyncField = makeAsync(f)) }) });
  // @ts-expect-error
  ordinary.object(Ref, { fields: () => ({ values: asyncField }) });
  const makeWide = (f: FieldBuilder<{}, unknown, boolean>) => f.string({ resolve: () => 'value' });
  let wideField!: ReturnType<typeof makeWide>;
  widened.object(Ref, { fields: f => ({ value: (wideField = makeWide(f)) }) });
  // @ts-expect-error
  ordinary.object(Ref, { fields: () => ({ value: wideField }) });
});

test('primitive root parents require explicit callbacks rather than structural property reads', () => {
  const Primitive = t.objectRef<string>()('PrimitiveRoot');
  // @ts-expect-error
  t.object(Primitive, { fields: f => ({ length: f.int({ nonNull: true }) }) });
  const query = t.object(Primitive, {
    fields: f => ({ length: f.int({ nonNull: true, resolve: parent => parent.length }) }),
  });
  t.schema({ query, types: [], root: 'abc' });
});

test('default validation checks whole unions and preserves definite undefined omission', () => {
  function invalid(raw: unknown, mixed: string | number, optional: number | undefined) {
    // @ts-expect-error
    t.arg({ type: t.int, default: raw });
    // @ts-expect-error
    t.arg({ type: t.int, default: mixed });
    // @ts-expect-error
    t.arg({ type: t.int, default: optional });
  }
  void invalid;
  // @ts-expect-error
  t.arg({ type: t.int, nonNull: true, defaultLiteral: { kind: Kind.Null } });
  // @ts-expect-error
  t.arg({ type: t.nonNull(t.int), defaultLiteral: { kind: Kind.Null } });
  t.input(t.inputRef<{ value: number }>()('NonNullDefault'), {
    // @ts-expect-error
    fields: a => ({ value: a.int({ nonNull: true, defaultLiteral: { kind: Kind.Null } }) }),
  });
  t.arg({ type: t.int, defaultLiteral: { kind: Kind.Null } });
  const absent: undefined = undefined;
  t.object(Query, {
    fields: f => ({
      value: f.int({
        args: { n: t.arg({ type: t.int, default: absent }) },
        resolve: (_, args) => {
          expectTypeOf(args.n).toEqualTypeOf<number | null | undefined>();
          return args.n;
        },
      }),
    }),
  });
});

test('every implemented interface must agree with the concrete backing model', () => {
  const First = t.interfaceRef<{ id: string }>()('FirstInterface');
  const Second = t.interfaceRef<{ name: string }>()('SecondInterface');
  const Missing = t.objectRef<{ id: string }>()('MissingSecond');
  // @ts-expect-error
  t.object(Missing, { interfaces: [First, Second], fields: f => ({ id: f.id() }) });
  const Complete = t.objectRef<{ id: string; name: string }>()('BothInterfaces');
  t.object(Complete, {
    interfaces: [First, Second],
    fields: f => ({ id: f.id(), name: f.string() }),
  });
});

test('recall preserves interface edges and abstract resolver name witnesses', () => {
  type Model = { __typename: 'RecalledUser'; id: string; name: string };
  const Node = t.interfaceRef<Model>()('RecalledNode');
  const User = t.objectRef<Model>()('RecalledUser');
  const node = t.interface(Node, {
    fields: f => ({ id: f.id() }),
    resolveType: () => 'RecalledUser',
  });
  const first = t.object(User, { interfaces: [Node], fields: f => ({ id: f.id() }) });
  const extended = t.object(first, { fields: f => ({ name: f.string() }) });
  const query = t.object(Query, {
    fields: f => ({
      node: f.field({
        type: Node,
        resolve: () => ({ __typename: 'RecalledUser' as const, id: '1', name: 'Ada' }),
      }),
    }),
  });
  t.schema({ query, types: [node, extended] });
  const badNode = t.interface(Node, {
    fields: f => ({ id: f.id() }),
    resolveType: () => 'ImpossibleUser',
  });
  const recalledNode = t.interface(badNode, { fields: f => ({ name: f.string() }) });
  // @ts-expect-error
  t.schema({ query, types: [recalledNode, extended] });
});

test('an interface implementing another interface never becomes a concrete resolver target', () => {
  type Model = { __typename: 'Concrete'; id: string };
  const Node = t.interfaceRef<Model>()('AbstractNode');
  const Other = t.interfaceRef<Model>()('OtherAbstractNode');
  const Concrete = t.objectRef<Model>()('Concrete');
  const node = t.interface(Node, {
    fields: f => ({ id: f.id() }),
    resolveType: () => 'OtherAbstractNode',
  });
  const other = t.interface(Other, { interfaces: [Node], fields: f => ({ id: f.id() }) });
  const concrete = t.object(Concrete, { interfaces: [Node, Other], fields: f => ({ id: f.id() }) });
  const query = t.object(Query, {
    fields: f => ({
      node: f.field({ type: Node, resolve: () => ({ __typename: 'Concrete' as const, id: '1' }) }),
    }),
  });
  // @ts-expect-error
  t.schema({ query, types: [node, other, concrete] });
});

test('explicit guards support bigint loader keys without primitive default-classifier assumptions', () => {
  const rows = t.loader({
    batch: (keys: readonly bigint[]) => keys.map(id => ({ id: String(id) })),
  });
  const Ref = t.objectRef('BigintRow', rows);
  const row = t.loadableObject(Ref, {
    isKey: (value): value is bigint => typeof value === 'bigint',
    fields: f => ({ id: f.id() }),
  });
  const query = t.object(Query, {
    fields: f => ({ row: f.field({ type: Ref, resolve: () => 1n }) }),
  });
  t.schema({ query, types: [row] });
  // @ts-expect-error
  t.loadableObject(Ref, { fields: f => ({ id: f.id() }) });
});

test('conditional field dispatch still validates every resolverless branch against its backing model', () => {
  const flag = Math.random() > 0.5;
  const Primitive = t.objectRef<string>()('ConditionalPrimitive');
  // @ts-expect-error
  t.object(Primitive, {
    fields: f => ({
      length: flag
        ? f.int({ nonNull: true, resolve: parent => parent.length })
        : f.int({ nonNull: true }),
    }),
  });
  // @ts-expect-error
  t.object(Query, {
    fields: f => ({ missing: flag ? f.string({ resolve: () => 'value' }) : f.string() }),
  });
  t.object(Query, {
    fields: f => ({
      value: flag ? f.string({ resolve: () => 'first' }) : f.string({ resolve: () => 'second' }),
    }),
  });
});

test('conditional hoisted field unions preserve requirements from every source branch', () => {
  type A = { token: string };
  type B = { other: number };
  const a = createBuilder<A>();
  const b = createBuilder<B>();
  const richer = createBuilder<A & B>();
  const Ref = a.objectRef<{}>()('ConditionalContext');
  const makeA = (f: FieldBuilder<{}, A>) => f.string({ resolve: (_, __, ctx) => ctx.token });
  const makeB = (f: FieldBuilder<{}, B>) =>
    f.string({ resolve: (_, __, ctx) => String(ctx.other) });
  let fieldA!: ReturnType<typeof makeA>;
  let fieldB!: ReturnType<typeof makeB>;
  a.object(Ref, { fields: f => ({ value: (fieldA = makeA(f)) }) });
  b.object(Ref, { fields: f => ({ value: (fieldB = makeB(f)) }) });
  const flag = Math.random() > 0.5;
  // @ts-expect-error
  a.object(Ref, { fields: () => ({ value: flag ? fieldA : fieldB }) });
  richer.object(Ref, { fields: () => ({ value: flag ? fieldA : fieldB }) });

  const local = createBuilder();
  const Id = local.objectRef<{ id: string }>()('ConditionalId');
  const Count = local.objectRef<{ count: number }>()('ConditionalCount');
  const Both = local.objectRef<{ id: string; count: number }>()('ConditionalBoth');
  const fromId = (f: FieldBuilder<{ id: string }, unknown>) =>
    f.string({ resolve: parent => parent.id });
  const fromCount = (f: FieldBuilder<{ count: number }, unknown>) =>
    f.string({ resolve: parent => String(parent.count) });
  let id!: ReturnType<typeof fromId>;
  let count!: ReturnType<typeof fromCount>;
  local.object(Id, { fields: f => ({ value: (id = fromId(f)) }) });
  local.object(Count, { fields: f => ({ value: (count = fromCount(f)) }) });
  // @ts-expect-error
  local.object(Id, { fields: () => ({ value: flag ? id : count }) });
  local.object(Both, { fields: () => ({ value: flag ? id : count }) });

  const enabled = createBuilder({ features: { incrementalDelivery: true } });
  const Plain = local.objectRef<{}>()('ConditionalProfile');
  const fromEnabled = (f: FieldBuilder<{}, unknown, true>) =>
    f.field({
      type: [enabled.int],
      resolve: async function* () {
        yield 1;
      },
    });
  const fromOrdinary = (f: FieldBuilder<{}, unknown, false>) =>
    f.field({ type: [local.int], resolve: () => [1] });
  let asyncField!: ReturnType<typeof fromEnabled>;
  let ordinaryField!: ReturnType<typeof fromOrdinary>;
  enabled.object(Plain, { fields: f => ({ values: (asyncField = fromEnabled(f)) }) });
  local.object(Plain, { fields: f => ({ values: (ordinaryField = fromOrdinary(f)) }) });
  // @ts-expect-error
  local.object(Plain, { fields: () => ({ values: flag ? ordinaryField : asyncField }) });
});

test('conditional field argument branches retain their named input dependencies', () => {
  const Filter = t.inputRef<{ term?: string | null }>()('ConditionalFilter');
  const filter = t.input(Filter, { fields: a => ({ term: a.string() }) });
  const flag = Math.random() > 0.5;
  const query = t.object(Query, {
    fields: f => ({
      value: flag
        ? f.int({ args: { filter: t.arg({ type: Filter }) }, resolve: () => 1 })
        : f.int({ resolve: () => 2 }),
    }),
  });
  t.schema({ query, types: [filter] });
  // @ts-expect-error
  t.schema({ query, types: [] });
});

test('public factory defaults cannot widen the declared type or outer nullability', () => {
  const publicT = publicBuilder<Context>();
  const declared: Builder<Context> = publicT;
  const arg = declared.arg;
  publicT.arg({ type: publicT.int, default: null });
  arg({ type: publicT.int, default: null });
  // @ts-expect-error
  publicT.arg({ type: publicT.int, nonNull: true, default: null });
  // @ts-expect-error
  declared.arg({ type: publicT.int, nonNull: true, default: null });
  // @ts-expect-error
  arg({ type: publicT.int, nonNull: true, default: null });
  // @ts-expect-error
  publicBuilder<Context>().arg({ type: publicT.int, nonNull: true, default: null });
  // @ts-expect-error
  arg({ type: publicT.nonNull(publicT.int), default: null });
  // @ts-expect-error
  arg({ type: publicT.nonNull([publicT.nonNull(publicT.int)]), default: [1, null] });
  // @ts-expect-error
  arg({ type: publicT.int, default: '1' });
  const required = arg({ type: publicT.int, nonNull: true, default: 2 });
  const query = publicT.object(Query, {
    fields: f => ({
      value: f.int({
        args: { required },
        resolve: (_parent, args) => {
          expectTypeOf(args.required).toEqualTypeOf<number>();
          return args.required;
        },
      }),
    }),
  });
  publicT.schema({ query, types: [] });
});

test('builtin completeness requires exact scalar domains', () => {
  const NarrowString = t.scalarRef<'only'>()('String');
  const stringQuery = t.object(Query, {
    fields: f => ({
      echo: f.string({
        args: { value: t.arg({ type: NarrowString, nonNull: true }) },
        resolve: (_, args) => {
          expectTypeOf(args.value).toEqualTypeOf<'only'>();
          return args.value;
        },
      }),
    }),
  });
  // @ts-expect-error
  t.schema({ query: stringQuery, types: [] });
  const NarrowInt = t.scalarRef<1>()('Int');
  const intQuery = t.object(Query, {
    fields: f => ({
      echo: f.int({
        args: { value: t.arg({ type: NarrowInt, nonNull: true }) },
        resolve: (_, args) => {
          expectTypeOf(args.value).toEqualTypeOf<1>();
          return args.value;
        },
      }),
    }),
  });
  // @ts-expect-error
  t.schema({ query: intQuery, types: [] });
  const ExactString = t.scalarRef<string>()('String');
  const exactQuery = t.object(Query, {
    fields: f => ({
      echo: f.field({
        type: ExactString,
        resolve: () => 'valid',
      }),
    }),
  });
  t.schema({ query: exactQuery, types: [] });
});

test('non-null expressions expose readonly views of tuple inputs', () => {
  const inner: [typeof User] = [User];
  const outer: [typeof inner] = [inner];
  const expression = t.nonNull(outer);
  expectTypeOf(expression.type).toEqualTypeOf<readonly [readonly [typeof User]]>();
  // @ts-expect-error
  expression.type[0] = inner;
  // @ts-expect-error
  expression.type[0][0] = User;
  inner[0] = User;
  outer[0] = inner;
  const query = t.object(Query, {
    fields: f => ({
      users: f.field({
        type: expression,
        resolve: () => [[{ id: '1', name: null, friend: null }]],
      }),
    }),
  });
  const user = t.object(User, { fields: f => ({ id: f.id() }) });
  t.schema({ query, types: [user] });
});

test('default callable properties are checked as methods before structural object outputs', () => {
  const Child = t.objectRef<{ length: number }>()('CallableChild');
  const WrongMethod = t.objectRef<{ child: () => number }>()('WrongMethod');
  // @ts-expect-error
  t.object(WrongMethod, { fields: f => ({ child: f.field({ type: Child }) }) });
  const Method = t.objectRef<{ child: () => { length: number } }>()('CorrectMethod');
  t.object(Method, { fields: f => ({ child: f.field({ type: Child }) }) });
  const Mixed = t.objectRef<{ child: { length: number } | (() => number) }>()('MixedMethod');
  // @ts-expect-error
  t.object(Mixed, { fields: f => ({ child: f.field({ type: Child }) }) });
  const SafeMixed = t.objectRef<{
    child: { length: number } | (() => { length: number }) | null;
  }>()('SafeMixedMethod');
  t.object(SafeMixed, { fields: f => ({ child: f.field({ type: Child }) }) });
  const UnknownCallable = t.objectRef<{ child: Function }>()('UnknownCallable');
  // @ts-expect-error
  t.object(UnknownCallable, { fields: f => ({ child: f.field({ type: Child }) }) });
  type WrongThis = { child(this: { unavailable: string }): { length: number } };
  const Bound = t.objectRef<WrongThis>()('WrongThis');
  // @ts-expect-error
  t.object(Bound, { fields: f => ({ child: f.field({ type: Child }) }) });
});

test('OneOf models must explicitly exclude the unselected members in every union variant', () => {
  type Loose = { id: string } | { name: string };
  // @ts-expect-error
  t.input(t.inputRef<Loose>()('LooseChoice'), {
    oneOf: true,
    fields: a => ({ id: a.id(), name: a.string() }),
  });
  type PartialExclusion = { id: string; name?: never } | { name: string };
  // @ts-expect-error
  t.input(t.inputRef<PartialExclusion>()('PartialChoice'), {
    oneOf: true,
    fields: a => ({ id: a.id(), name: a.string() }),
  });
  type Extra =
    | { id: string; name?: never; extra?: never }
    | { name: string; id?: never; extra?: never };
  // @ts-expect-error
  t.input(t.inputRef<Extra>()('ExtraChoice'), {
    oneOf: true,
    fields: a => ({ id: a.id(), name: a.string() }),
  });
  type Nullable = { id: string | null; name?: never } | { name: string; id?: never };
  // @ts-expect-error
  t.input(t.inputRef<Nullable>()('NullableChoice'), {
    oneOf: true,
    fields: a => ({ id: a.id(), name: a.string() }),
  });
  type EmptyVariant =
    | { id: string; name?: never }
    | { name: string; id?: never }
    | { name?: never; id?: never };
  // @ts-expect-error
  t.input(t.inputRef<EmptyVariant>()('EmptyChoice'), {
    oneOf: true,
    fields: a => ({ id: a.id(), name: a.string() }),
  });
  type Choice =
    | { id: string; name?: never; index?: never }
    | { name: string; id?: never; index?: never }
    | { index: number; id?: never; name?: never };
  t.input(t.inputRef<Choice>()('ThreeWayChoice'), {
    oneOf: true,
    fields: a => ({ id: a.id(), name: a.string(), index: a.int() }),
  });
  type Single = { id: string };
  t.input(t.inputRef<Single>()('SingleChoice'), { oneOf: true, fields: a => ({ id: a.id() }) });
});

test('enum coverage requires individual literal witnesses rather than unions', () => {
  const Color = t.enumRef<'RED' | 'BLUE'>()('LiteralColor');
  const value = Math.random() > 0.5 ? 'RED' : 'BLUE';
  // @ts-expect-error
  t.enum(Color, { values: [value] });
  // @ts-expect-error
  t.enum(Color, { values: [value, 'RED', 'BLUE'] });
  const tupleUnion = Math.random() > 0.5 ? (['RED'] as const) : (['BLUE'] as const);
  // @ts-expect-error
  t.enum(Color, { values: tupleUnion });
  const completeTupleUnion =
    Math.random() > 0.5 ? (['RED', 'BLUE'] as const) : (['BLUE', 'RED'] as const);
  t.enum(Color, { values: completeTupleUnion });
  const completeOrPartial = Math.random() > 0.5 ? (['RED', 'BLUE'] as const) : (['RED'] as const);
  // @ts-expect-error
  t.enum(Color, { values: completeOrPartial });
  t.enum(Color, { values: ['RED', 'BLUE'] });
  function patternValues(
    numeric: `RED_${number}`,
    big: `RED_${bigint}`,
    arbitrary: `RED_${string}`,
    upper: Uppercase<string>,
  ) {
    // @ts-expect-error
    t.enum(t.enumRef<typeof numeric>()('NumericPattern'), { values: [numeric] });
    // @ts-expect-error
    t.enum(t.enumRef<typeof big>()('BigPattern'), { values: [big] });
    // @ts-expect-error
    t.enum(t.enumRef<typeof arbitrary>()('ArbitraryPattern'), { values: [arbitrary] });
    // @ts-expect-error
    t.enum(t.enumRef<typeof upper>()('UppercasePattern'), { values: [upper] });
  }
  void patternValues;
  t.enum(t.enumRef<`RED_${1 | 2}`>()('FiniteNumeric'), { values: ['RED_1', 'RED_2'] });
  t.enum(t.enumRef<`RED_${1}`>()('SingleNumeric'), { values: ['RED_1'] });
  t.enum(t.enumRef<Uppercase<'red' | 'blue'>>()('FiniteUppercase'), { values: ['RED', 'BLUE'] });
});

test('subscription definitions are root-only providers and cannot be loader-backed', () => {
  const Subscription = t.objectRef<{}>()('RootOnlySubscription');
  const subscription = t.subscription(Subscription, {
    fields: f => ({
      event: f.subscription(
        async function* () {
          yield 'payload';
        },
        {
          type: t.string,
          resolve: event => {
            expectTypeOf(event).toEqualTypeOf<string>();
            return event.toUpperCase();
          },
        },
      ),
    }),
  });
  const query = t.object(Query, {
    fields: f => ({ eventSource: f.field({ type: Subscription, resolve: () => ({}) }) }),
  });
  // @ts-expect-error
  t.schema({ query, subscription, types: [] });
  // @ts-expect-error
  t.schema({ query, types: [subscription] });
  const RootUnion = t.unionRef<{}>()('RootUnion');
  // @ts-expect-error
  t.union(RootUnion, { types: [subscription], resolveType: () => 'RootOnlySubscription' });
  const union = t.union(RootUnion, {
    types: [Subscription],
    resolveType: () => 'RootOnlySubscription',
  });
  const unionQuery = t.object(Query, {
    fields: f => ({ eventSource: f.field({ type: RootUnion, resolve: () => ({}) }) }),
  });
  // @ts-expect-error
  t.schema({ query: unionQuery, subscription, types: [union] });
  const safeQuery = t.object(Query, { fields: f => ({ ok: f.boolean({ resolve: () => true }) }) });
  t.schema({ query: safeQuery, subscription, types: [] });
  const rows = t.loader({ batch: (keys: readonly string[]) => keys.map(id => ({ id })) });
  const LoadableRoot = t.objectRef('LoadableSubscription', rows);
  // @ts-expect-error
  t.subscription(LoadableRoot, {
    fields: f => ({
      event: f.subscription(
        async function* () {
          yield 'payload';
        },
        { type: t.string, resolve: event => event },
      ),
    }),
  });
  const recalled = t.subscriptionType(subscription, {
    fields: f => ({
      count: f.subscription(
        async function* () {
          yield { count: 2 };
        },
        {
          type: t.int,
          resolve: event => {
            expectTypeOf(event).toEqualTypeOf<{ count: number }>();
            return event.count;
          },
        },
      ),
    }),
  });
  t.schema({ query: safeQuery, subscription: recalled, types: [] });
  // @ts-expect-error
  t.subscription(recalled, {
    fields: f => ({
      event: f.subscription(
        async function* () {
          yield 'duplicate';
        },
        { type: t.string, resolve: event => event },
      ),
    }),
  });
  const ordinary = t.object(Subscription, {
    fields: f => ({ value: f.int({ resolve: () => 1 }) }),
  });
  // @ts-expect-error
  t.subscription(ordinary, {
    fields: f => ({
      event: f.subscription(
        async function* () {
          yield 'payload';
        },
        { type: t.string, resolve: event => event },
      ),
    }),
  });
  const ServiceSubscription = t.objectRef<{ service: string }>()('ServiceSubscription');
  const serviceSubscription = t.subscription(ServiceSubscription, {
    fields: f => ({
      first: f.subscription(
        async function* (root) {
          yield root.service;
        },
        {
          type: t.string,
          resolve: event => event,
        },
      ),
    }),
  });
  const serviceRecall = t.subscription(serviceSubscription, {
    fields: f => ({
      second: f.subscription(
        async function* (root, _args, ctx) {
          expectTypeOf(root).toEqualTypeOf<{ service: string }>();
          expectTypeOf(ctx).toEqualTypeOf<Context>();
          yield { value: root.service };
        },
        {
          type: t.string,
          resolve: event => {
            expectTypeOf(event).toEqualTypeOf<{ value: string }>();
            return event.value;
          },
        },
      ),
    }),
  });
  t.schema({
    query: safeQuery,
    subscription: serviceRecall,
    types: [],
    root: { service: 'prefix' },
  });
  // @ts-expect-error
  t.schema({ query: safeQuery, subscription: serviceRecall, types: [] });
});

test('schema assembly proves GraphQL interface fields independently of backing model agreement', () => {
  type Row = { id: string; name: string };
  const Node = t.interfaceRef<{ id: string }>()('ContractNode');
  const User = t.objectRef<Row>()('ContractUser');
  const node = t.interface(Node, {
    fields: f => ({ id: f.id({ nonNull: true }) }),
    resolveType: () => 'ContractUser',
  });
  const query = t.object(Query, {
    fields: f => ({ user: f.field({ type: User, resolve: () => ({ id: '1', name: 'Ada' }) }) }),
  });
  const missing = t.object(User, { interfaces: [Node], fields: f => ({ name: f.string() }) });
  // @ts-expect-error
  t.schema({ query, types: [node, missing] });
  const nullable = t.object(User, { interfaces: [Node], fields: f => ({ id: f.id() }) });
  // @ts-expect-error
  t.schema({ query, types: [node, nullable] });
  const wrongName = t.object(User, {
    interfaces: [Node],
    fields: f => ({ id: f.string({ nonNull: true }) }),
  });
  // @ts-expect-error
  t.schema({ query, types: [node, wrongName] });
  const conditional = t.object(User, {
    interfaces: [Node],
    fields: f => ({ id: Math.random() > 0.5 ? f.id({ nonNull: true }) : f.id() }),
  });
  // @ts-expect-error
  t.schema({ query, types: [node, conditional] });
  const conditionalMap = t.object(User, {
    interfaces: [Node],
    fields: f => {
      const first = { id: f.id({ nonNull: true }) },
        second = { name: f.string() };
      return Math.random() > 0.5 ? first : second;
    },
  });
  // @ts-expect-error
  t.schema({ query, types: [node, conditionalMap] });
  const good = t.object(User, {
    interfaces: [Node],
    fields: f => ({ id: f.id({ nonNull: true }) }),
  });
  t.schema({ query, types: [node, good] });
  const conditionalExpected = t.interface(Node, {
    fields: f => ({
      id: Math.random() > 0.5 ? f.id({ nonNull: true }) : f.string({ nonNull: true }),
    }),
    resolveType: () => 'ContractUser',
  });
  // @ts-expect-error
  t.schema({ query, types: [conditionalExpected, good] });
  const widened = t.object(User, {
    interfaces: [Node],
    fields: f =>
      Object.fromEntries(new Map([['id', f.id({ nonNull: true, resolve: parent => parent.id })]])),
  });
  t.schema({ query, types: [node, widened] });
  const splitNode = t.interface(node, { fields: f => ({ name: f.string() }) });
  const independent = t.object(User, { fields: f => ({ name: f.string() }) });
  t.schema({ query, types: [splitNode, good, independent] });
  const recall = t.object(good, { fields: f => ({ name: f.string() }) });
  t.schema({ query, types: [splitNode, recall] });
});

test('interface arguments are invariant and new required arguments need defaults', () => {
  const Node = t.interfaceRef<{}>()('ArgumentNode');
  const User = t.objectRef<{}>()('ArgumentUser');
  const node = t.interface(Node, {
    fields: f => ({ lookup: f.string({ args: { id: t.arg({ type: t.id }) } }) }),
    resolveType: () => 'ArgumentUser',
  });
  const query = t.object(Query, {
    fields: f => ({ user: f.field({ type: User, resolve: () => ({}) }) }),
  });
  const missing = t.object(User, {
    interfaces: [Node],
    fields: f => ({ lookup: f.string({ resolve: () => 'value' }) }),
  });
  // @ts-expect-error
  t.schema({ query, types: [node, missing] });
  const wrongType = t.object(User, {
    interfaces: [Node],
    fields: f => ({
      lookup: f.string({ args: { id: t.arg({ type: t.string }) }, resolve: () => 'value' }),
    }),
  });
  // @ts-expect-error
  t.schema({ query, types: [node, wrongType] });
  const wrongNullability = t.object(User, {
    interfaces: [Node],
    fields: f => ({
      lookup: f.string({
        args: { id: t.arg({ type: t.id, nonNull: true }) },
        resolve: () => 'value',
      }),
    }),
  });
  // @ts-expect-error
  t.schema({ query, types: [node, wrongNullability] });
  const requiredExtra = t.object(User, {
    interfaces: [Node],
    fields: f => ({
      lookup: f.string({
        args: { id: t.arg({ type: t.id }), extra: t.arg({ type: t.int, nonNull: true }) },
        resolve: () => 'value',
      }),
    }),
  });
  // @ts-expect-error
  t.schema({ query, types: [node, requiredExtra] });
  const conditionalArgs = t.object(User, {
    interfaces: [Node],
    fields: f => ({
      lookup: f.string({
        args:
          Math.random() > 0.5 ? { id: t.arg({ type: t.id }) } : { id: t.arg({ type: t.string }) },
        resolve: () => 'value',
      }),
    }),
  });
  // @ts-expect-error
  t.schema({ query, types: [node, conditionalArgs] });
  const defaultedExtra = t.object(User, {
    interfaces: [Node],
    fields: f => ({
      lookup: f.string({
        args: {
          id: t.arg({ type: t.id }),
          extra: t.arg({ type: t.int, nonNull: true, default: 2 }),
        },
        resolve: () => 'value',
      }),
    }),
  });
  t.schema({ query, types: [node, defaultedExtra] });
  const optionalExtra = t.object(User, {
    interfaces: [Node],
    fields: f => ({
      lookup: f.string({
        args: { id: t.arg({ type: t.id }), extra: t.arg({ type: t.int }) },
        resolve: () => 'value',
      }),
    }),
  });
  t.schema({ query, types: [node, optionalExtra] });
});

test('GraphQL output covariance follows nested nullability and named interface or union memberships', () => {
  type Row = { id: string };
  const Node = t.interfaceRef<Row>()('CovariantNode');
  const Member = t.objectRef<Row>()('CovariantMember');
  const node = t.interface(Node, {
    fields: f => ({ id: f.id() }),
    resolveType: () => 'CovariantMember',
  });
  const member = t.object(Member, {
    interfaces: [Node],
    fields: f => ({ id: f.id({ nonNull: true }) }),
  });
  const Choice = t.unionRef<Row>()('CovariantChoice');
  const choice = t.union(Choice, { types: [Member], resolveType: () => 'CovariantMember' });
  t.union<typeof Choice, readonly [typeof Member]>(Choice, {
    types: [Member],
    resolveType: () => 'CovariantMember',
  });
  const asyncMember = async (): Promise<'CovariantMember'> => 'CovariantMember';
  t.union(Choice, { types: [Member], resolveType: asyncMember });
  const widenedName = (): string => 'CovariantMember';
  // @ts-expect-error
  t.union(Choice, { types: [Member], resolveType: widenedName });
  // @ts-expect-error
  t.union(Choice, { types: [Member, Member], resolveType: () => 'CovariantMember' });
  const Factory = t.interfaceRef<{}>()('CovariantFactory');
  const Provider = t.objectRef<{}>()('CovariantProvider');
  const factory = t.interface(Factory, {
    fields: f => ({
      node: f.field({ type: Node }),
      choice: f.field({ type: Choice }),
      nodes: f.field({ type: [Node] }),
    }),
    resolveType: () => 'CovariantProvider',
  });
  const provider = t.object(Provider, {
    interfaces: [Factory],
    fields: f => ({
      node: f.field({ type: t.nonNull(Member), resolve: () => ({ id: '1' }) }),
      choice: f.field({ type: Member, resolve: () => ({ id: '1' }) }),
      nodes: f.field({ type: t.nonNull([t.nonNull(Member)]), resolve: () => [{ id: '1' }] }),
    }),
  });
  const query = t.object(Query, {
    fields: f => ({ factory: f.field({ type: Provider, resolve: () => ({}) }) }),
  });
  t.schema({ query, types: [node, member, choice, factory, provider] });
  const ChildNode = t.interfaceRef<Row>()('CovariantChildNode');
  const childNode = t.interface(ChildNode, {
    interfaces: [Node],
    fields: f => ({ id: f.id({ nonNull: true }) }),
    resolveType: () => 'CovariantMember',
  });
  const childMember = t.object(Member, {
    interfaces: [Node, ChildNode],
    fields: f => ({ id: f.id({ nonNull: true }) }),
  });
  const nodeFactory = t.interface(Factory, {
    fields: f => ({ node: f.field({ type: Node }) }),
    resolveType: () => 'CovariantProvider',
  });
  const childProvider = t.object(Provider, {
    interfaces: [Factory],
    fields: f => ({ node: f.field({ type: ChildNode, resolve: () => ({ id: '1' }) }) }),
  });
  t.schema({ query, types: [node, childNode, childMember, nodeFactory, childProvider] });
  const Unrelated = t.interfaceRef<Row>()('UnrelatedNode');
  const unrelated = t.interface(Unrelated, {
    fields: f => ({ id: f.id() }),
    resolveType: () => 'CovariantMember',
  });
  const unrelatedMember = t.object(Member, {
    interfaces: [Node, Unrelated],
    fields: f => ({ id: f.id() }),
  });
  const unrelatedProvider = t.object(Provider, {
    interfaces: [Factory],
    fields: f => ({ node: f.field({ type: Unrelated, resolve: () => ({ id: '1' }) }) }),
  });
  // @ts-expect-error
  t.schema({ query, types: [node, unrelated, unrelatedMember, nodeFactory, unrelatedProvider] });
  const requiredItems = t.interface(Factory, {
    fields: f => ({ nodes: f.field({ type: [t.nonNull(Node)] }) }),
    resolveType: () => 'CovariantProvider',
  });
  const nullableItems = t.object(Provider, {
    interfaces: [Factory],
    fields: f => ({ nodes: f.field({ type: [Member], resolve: () => [{ id: '1' }] }) }),
  });
  // @ts-expect-error
  t.schema({ query, types: [node, member, requiredItems, nullableItems] });
  const listMismatch = t.object(Provider, {
    interfaces: [Factory],
    fields: f => ({ nodes: f.field({ type: Member, resolve: () => ({ id: '1' }) }) }),
  });
  // @ts-expect-error
  t.schema({ query, types: [node, member, requiredItems, listMismatch] });
});

test('known empty finished types and duplicate root names are statically rejected', () => {
  const Empty = t.objectRef<{}>()('KnownEmpty');
  const empty = t.object(Empty, { fields: () => ({}) });
  // @ts-expect-error
  t.schema({ query: empty, types: [] });
  const nonempty = t.object(empty, { fields: f => ({ value: f.int({ resolve: () => 1 }) }) });
  t.schema({ query: nonempty, types: [] });
  const input = t.input(t.inputRef<{}>()('EmptyInput'), { fields: () => ({}) });
  // @ts-expect-error
  t.schema({ query: nonempty, types: [input] });
  const EmptyInterface = t.interfaceRef<{}>()('EmptyInterface');
  const emptyInterface = t.interface(EmptyInterface, {
    fields: () => ({}),
    resolveType: () => 'EmptyInterfaceMember',
  });
  const emptyInterfaceMember = t.object(t.objectRef<{}>()('EmptyInterfaceMember'), {
    interfaces: [EmptyInterface],
    fields: f => ({ value: f.int({ resolve: () => 1 }) }),
  });
  // @ts-expect-error
  t.schema({ query: nonempty, types: [emptyInterface, emptyInterfaceMember] });
  // @ts-expect-error
  t.enum(t.enumRef<never>()('EmptyEnum'), { values: [] });
  // @ts-expect-error
  t.union(t.unionRef<never>()('EmptyUnion'), { types: [], resolveType: () => null });
  // @ts-expect-error
  t.schema({ query: nonempty, mutation: nonempty, types: [] });
  const SameName = t.objectRef<{}>()('KnownEmpty');
  const sameName = t.object(SameName, { fields: f => ({ mutation: f.int({ resolve: () => 1 }) }) });
  // @ts-expect-error
  t.schema({ query: nonempty, mutation: sameName, types: [] });
  const mutation = t.object(t.objectRef<{}>()('DistinctMutation'), {
    fields: f => ({ value: f.int({ resolve: () => 2 }) }),
  });
  t.schema({ query: nonempty, mutation, types: [] });
  const conditional = t.object(Empty, {
    fields: f => {
      const first = { a: f.int({ resolve: () => 1 }) },
        second = { b: f.int({ resolve: () => 2 }) };
      return Math.random() > 0.5 ? first : second;
    },
  });
  t.schema({ query: conditional, types: [] });
});

test('definition proofs cannot be erased by ordinary generic annotations', () => {
  type Parts<D> = D extends import('../index').Definition<infer R, infer U, infer F, infer M>
    ? readonly [R, U, F, M]
    : never;
  const Root = t.objectRef<{ service: string }>()('InvariantQuery');
  const Node = t.interfaceRef<{ service: string }>()('InvariantNode');
  const node = t.interface(Node, {
    fields: f => ({ service: f.string() }),
    resolveType: () => 'InvariantQuery',
  });
  const original = t.object(Root, {
    interfaces: [Node],
    fields: f => ({
      service: f.string({ resolve: parent => parent.service }),
      user: f.field({ type: User, resolve: () => ({ id: '1', name: null, friend: null }) }),
    }),
  });
  type State = Parts<typeof original>;
  expectTypeOf<State[0]>().toEqualTypeOf<typeof Root>();
  const exact: import('../index').Definition<State[0], State[1], State[2], State[3]> = original;
  const user = t.object(User, { fields: f => ({ id: f.id() }) });
  t.schema({ query: exact, types: [node, user], root: { service: 'ok' } });
  // @ts-expect-error
  t.schema({ query: exact, types: [node], root: { service: 'ok' } });
  // @ts-expect-error
  t.schema({ query: exact, types: [node, user] });
  // @ts-expect-error
  const erasedUses: import('../index').Definition<State[0], unknown, State[2], State[3]> = original;
  // @ts-expect-error
  const erasedFields: import('../index').Definition<
    State[0],
    State[1],
    Readonly<Record<string, unknown>>,
    State[3]
  > = original;
  // @ts-expect-error
  const erasedAll: import('../index').Definition<
    State[0],
    unknown,
    Readonly<Record<string, unknown>>,
    { readonly role: 'object'; readonly interfaces: readonly unknown[] }
  > = original;
  // @ts-expect-error
  const erasedRoot: import('../index').Definition<
    ObjectRef<'InvariantQuery', {}>,
    State[1],
    State[2],
    State[3]
  > = original;
  // @ts-expect-error
  const erasedContext: import('../index').Definition<
    State[0],
    State[1],
    State[2],
    Omit<State[3], 'context'>
  > = original;
  // @ts-expect-error
  const erasedInterfaces: import('../index').Definition<
    State[0],
    State[1],
    State[2],
    Omit<State[3], 'interfaces'> & { readonly interfaces: readonly unknown[] }
  > = original;
  // @ts-expect-error
  const erasedRole: import('../index').Definition<
    State[0],
    State[1],
    State[2],
    Omit<State[3], 'role'> & { readonly role: string }
  > = original;
  void [
    erasedUses,
    erasedFields,
    erasedAll,
    erasedRoot,
    erasedContext,
    erasedInterfaces,
    erasedRole,
  ];
  const broadRef: ObjectRef<'InvariantQuery', {}> = Root;
  const broadenedPublicRef = { ...original, ref: broadRef };
  // @ts-expect-error
  t.schema({ query: broadenedPublicRef, types: [node, user] });
  const input = t.input(t.inputRef<{ value?: number | null }>()('InvariantInput'), {
    fields: f => ({ value: f.int() }),
  });
  type InputState = Parts<typeof input>;
  // @ts-expect-error
  const erasedOneOf: import('../index').Definition<
    InputState[0],
    InputState[1],
    InputState[2],
    { readonly oneOf: boolean }
  > = input;
  void erasedOneOf;
  // @ts-expect-error
  exact.ref = Root;
  // @ts-expect-error
  Root.name = 'Other';
  const bundle = t.schema({ query: exact, types: [node, user], root: { service: 'ok' } });
  // @ts-expect-error
  bundle.root = { service: 'changed' };
});

test('loadable refs cannot be erased into ordinary object refs', () => {
  const rows = t.loader({ batch: (keys: readonly string[]) => keys.map(id => ({ id })) });
  const Loaded = t.objectRef('DistinctLoaded', rows);
  // @ts-expect-error
  const changedKey: import('../index').LoadableObjectRef<
    'DistinctLoaded',
    { id: string },
    string | number,
    Context,
    { id: string }
  > = Loaded;
  void changedKey;
  // @ts-expect-error
  const erased: ObjectRef<'DistinctLoaded', {}> = Loaded;
  void erased;
  // @ts-expect-error
  t.object(Loaded, { fields: f => ({ id: f.id() }) });
  const loaded = t.loadableObject(Loaded, { fields: f => ({ id: f.id() }) });
  const query = t.object(Query, {
    fields: f => ({ user: f.field({ type: Loaded, resolve: () => '1' }) }),
  });
  t.schema({ query, types: [loaded] });
  const broad: import('../index').NamedRef<'object', 'DistinctLoaded', {}, never, {}, never> =
    Loaded;
  // @ts-expect-error
  t.object(broad, { fields: f => ({ id: f.id({ resolve: () => '1' }) }) });
});

test('conditional roots require the model of every selected definition', () => {
  const service = t.object(t.objectRef<{ service: string }>()('ConditionalServiceQuery'), {
    fields: f => ({ value: f.string({ resolve: parent => parent.service }) }),
  });
  const empty = t.object(t.objectRef<{}>()('ConditionalEmptyQuery'), {
    fields: f => ({ value: f.string({ resolve: () => 'ok' }) }),
  });
  const query = Math.random() > 0.5 ? service : empty;
  // @ts-expect-error
  t.schema({ query, types: [] });
  // @ts-expect-error
  t.schema({ query, types: [], root: {} });
  t.schema({ query, types: [], root: { service: 'ok' } });
  // @ts-expect-error
  t.schema({ query: empty, mutation: query, types: [] });
  const mutation = t.object(t.objectRef<{ service: string }>()('ConditionalMutation'), {
    fields: f => ({ value: f.string({ resolve: parent => parent.service }) }),
  });
  const emptyMutation = t.object(t.objectRef<{}>()('ConditionalEmptyMutation'), {
    fields: f => ({ value: f.string({ resolve: () => 'ok' }) }),
  });
  // @ts-expect-error
  t.schema({ query: empty, mutation: Math.random() > 0.5 ? mutation : emptyMutation, types: [] });
  t.schema({
    query: empty,
    mutation: Math.random() > 0.5 ? mutation : emptyMutation,
    types: [],
    root: { service: 'ok' },
  });
  const sub = t.subscription(t.objectRef<{ service: string }>()('ConditionalSubscription'), {
    fields: f => ({
      event: f.subscription(
        async function* (parent) {
          yield parent.service;
        },
        { type: t.string, resolve: event => event },
      ),
    }),
  });
  const emptySub = t.subscription(t.objectRef<{}>()('ConditionalEmptySubscription'), {
    fields: f => ({
      event: f.subscription(
        async function* () {
          yield 'ok';
        },
        { type: t.string, resolve: event => event },
      ),
    }),
  });
  const subscription = Math.random() > 0.5 ? sub : emptySub;
  // @ts-expect-error
  t.schema({ query: empty, subscription, types: [] });
  t.schema({ query: empty, subscription, types: [], root: { service: 'ok' } });
});

test('input field declarations require finite proven keys', () => {
  const Filter = t.inputRef<{ id?: string | null }>()('FiniteFilter');
  t.input(Filter, { fields: f => ({ id: f.id() }) });
  const key: string = 'count';
  // @ts-expect-error
  t.input(Filter, { fields: f => ({ [key]: f.int() }) });
  // @ts-expect-error
  t.input(Filter, { fields: f => (Math.random() > 0.5 ? { id: f.id() } : { [key]: f.int() }) });
  // @ts-expect-error
  t.input(t.inputRef<{ value?: never }>()('FakeFields'), { fields: () => ({ value: 1 }) });
  // @ts-expect-error
  t.input(Filter, { fields: () => 1 });
  type Choice = { id: string; name?: never } | { id?: never; name: string };
  const Choice = t.inputRef<Choice>()('FiniteChoice');
  t.input(Choice, { oneOf: true, fields: f => ({ id: f.id(), name: f.string() }) });
  // @ts-expect-error
  t.input(Choice, { oneOf: true, fields: f => ({ [key]: f.string() }) });
  // @ts-expect-error
  t.input(Choice, {
    oneOf: true,
    fields: () => ({ id: 'not a declaration', name: 'not a declaration' }),
  });
});

test('interface edges must be guaranteed by finite tuple declarations', () => {
  const Node = t.interfaceRef<{ id: string }>()('GuaranteedNode');
  const User = t.objectRef<{ id: string }>()('GuaranteedUser');
  const open: (typeof Node)[] = [];
  // @ts-expect-error
  t.object(User, { interfaces: open, fields: f => ({ id: f.id() }) });
  // @ts-expect-error
  t.interface(Node, {
    interfaces: open,
    fields: f => ({ id: f.id() }),
    resolveType: () => 'GuaranteedUser',
  });
  const rows = t.loader({ batch: (keys: readonly string[]) => keys.map(id => ({ id })) });
  const Loaded = t.objectRef('GuaranteedLoaded', rows);
  // @ts-expect-error
  t.loadableObject(Loaded, { interfaces: open, fields: f => ({ id: f.id() }) });
  const present: readonly [typeof Node] = [Node];
  const absent: readonly [] = [];
  const node = t.interface(Node, {
    fields: f => ({ id: f.id() }),
    resolveType: () => 'GuaranteedUser',
  });
  const conditional = t.object(User, {
    interfaces: Math.random() > 0.5 ? present : absent,
    fields: f => ({ id: f.id() }),
  });
  const query = t.object(Query, {
    fields: f => ({ user: f.field({ type: User, resolve: () => ({ id: '1' }) }) }),
  });
  // @ts-expect-error
  t.schema({ query, types: [node, conditional] });
  const guaranteed = t.object(User, {
    interfaces: Math.random() > 0.5 ? present : present,
    fields: f => ({ id: f.id() }),
  });
  t.schema({ query, types: [node, guaranteed] });
});

test('defaults satisfy every alternative rather than one compatible branch', () => {
  const Color = t.enumRef<'RED' | 'COMMON'>()('DefaultColor');
  const Size = t.enumRef<'SMALL' | 'COMMON'>()('DefaultSize');
  const alternative = Math.random() > 0.5 ? Color : Size;
  t.arg({ type: Color, default: 'RED' });
  t.arg({ type: alternative, default: 'COMMON' });
  t.arg({ type: alternative, default: null });
  // @ts-expect-error
  t.arg({ type: alternative, default: 'RED' });
  // @ts-expect-error
  t.arg({ type: [alternative], default: ['SMALL'] });
  t.arg({ type: [alternative], default: ['COMMON', null] });
  const item = Math.random() > 0.5 ? t.nonNull(t.int) : t.int;
  // @ts-expect-error
  t.arg({ type: [item], default: [null] });
  t.arg({ type: [item], default: [1, 2] });
  t.arg({ type: [item], default: null });
  // @ts-expect-error
  t.arg({ type: item, default: null });
  // @ts-expect-error
  t.arg({ type: item, defaultLiteral: { kind: Kind.Null } });
});

test('independent fragments cannot assign one ref conflicting execution roles', () => {
  const Shared = t.objectRef<{}>()('ConflictingRole');
  const query = t.object(Shared, { fields: f => ({ value: f.string({ resolve: () => 'ok' }) }) });
  const subscription = t.subscription(Shared, {
    fields: f => ({
      event: f.subscription(
        async function* () {
          yield 'event';
        },
        { type: t.string, resolve: event => event },
      ),
    }),
  });
  // @ts-expect-error
  t.schema({ query, types: [subscription] });
  const objectAlias: ObjectRef<'ConflictingRole' | 'OtherObject', {}> = Shared;
  const subAlias: ObjectRef<'ConflictingRole' | 'OtherSubscription', {}> = Shared;
  const aliasedQuery = t.object(objectAlias, {
    fields: f => ({ value: f.string({ resolve: () => 'ok' }) }),
  });
  const aliasedSubscription = t.subscription(subAlias, {
    fields: f => ({
      event: f.subscription(
        async function* () {
          yield 'event';
        },
        { type: t.string, resolve: event => event },
      ),
    }),
  });
  // @ts-expect-error
  t.schema({ query: aliasedQuery, types: [aliasedSubscription] });
});

test('builder options, one-way hooks, literal defaults and exclusive input models', () => {
  const options: BuilderOptions = { features: { oneOf: true } };
  const builder = createBuilder(options);
  type Choice = OneOf<{ id: string; count?: number | null }>;
  const Choice = builder.inputRef<Choice>()('Choice');
  builder.input(Choice, { oneOf: true, fields: f => ({ id: f.id(), count: f.int() }) });
  const valid: Choice = { count: 1 };
  // @ts-expect-error
  const both: Choice = { id: 'a', count: 1 };
  // @ts-expect-error
  const nullable: Choice = { count: null };
  void [valid, both, nullable];
  const Token = t.scalarRef<string, never>()('Token');
  t.scalar(Token, {
    coerceInput: raw => (typeof raw === 'string' ? raw : undefined),
    coerceLiteral: literal => (literal.kind === Kind.String ? literal.value : undefined),
  });
  t.scalar(t.scalarRef<never, Date, string>()('DateOnly'), {
    coerceResult: value => value?.toISOString() || undefined,
  });
  t.arg({ type: Token, defaultLiteral: { kind: Kind.String, value: 'a', block: false } });
  // @ts-expect-error
  t.arg({ type: Token, default: 'a' });
  // @ts-expect-error
  t.arg({ type: Choice, default: valid });
  // @ts-expect-error
  t.arg({ type: [Token], default: [] });
  // @ts-expect-error
  t.arg({ type: [Choice], default: null });
  expectTypeOf<Input<typeof t.id>>().toEqualTypeOf<string | null | undefined>();
  // @ts-expect-error
  t.arg({ type: t.id, default: 1 });
  t.object(t.objectRef<{ ids: readonly (string | number)[] }>()('IDs'), {
    fields: f => ({ ids: f.field({ type: t.nonNull([t.nonNull(t.id)]) }) }),
  });
});

test('complete definitions require refs and preserve exact enum names and union discriminants', () => {
  const Color = t.enumRef<'RED' | 'BLUE'>()('Color');
  const color = t.enum(Color, { values: [{ name: 'RED', description: 'Red' }, 'BLUE'] });
  t.enum(Color, { values: [{ name: 'RED', value: undefined }, 'BLUE'] });
  // @ts-expect-error
  t.enum(Color, { values: ['RED', { name: 'RED' }, 'BLUE'] });
  // @ts-expect-error
  t.enum(Color, { values: ['RED', { name: 'BLUE', value: 1 }] });
  // @ts-expect-error
  t.enum(color, { values: ['RED', 'BLUE'] });
  const scalar = t.scalar(t.scalarRef<string>()('Slug'), { coerceResult: value => value });
  // @ts-expect-error
  t.scalar(scalar, {});
  const filter = t.input(t.inputRef<{ name?: string | null }>()('Filter'), {
    fields: f => ({ name: f.string() }),
  });
  // @ts-expect-error
  t.input(filter, { fields: f => ({ name: f.string() }) });
  const Search = t.unionRef<User>()('Search');
  // @ts-expect-error
  t.union(Search, { types: [User] });
  const search = t.union(Search, { types: [User], resolveType: () => 'User' });
  // @ts-expect-error
  t.union(search, { types: [User], resolveType: () => 'User' });
  const Wide = t.objectRef<{ __typename: string }>()('Wide');
  // @ts-expect-error
  t.union(t.unionRef<{ __typename: string }>()('WideResult'), { types: [Wide] });
  const widened: ObjectRef<string, { __typename: string }> = Wide;
  // @ts-expect-error
  t.union(t.unionRef<{ __typename: string }>()('WideName'), { types: [widened] });
  type Tagged = { __typename: 'User' } | { __typename: 'Page' };
  const Result = t.unionRef<Tagged>()('Result');
  const TaggedUser = t.objectRef<{ __typename: 'User' }>()('User');
  const TaggedPage = t.objectRef<{ __typename: 'Page' }>()('Page');
  t.union(Result, { types: [TaggedUser, TaggedPage] });
  const Wrong = t.objectRef<{ __typename: 'Other' }>()('Wrong');
  // @ts-expect-error
  t.union(t.unionRef<{ __typename: 'Other' }>()('WrongResult'), { types: [Wrong] });
});

test('positional subscription producers infer the exact event before checking resolve', () => {
  const Subscription = t.objectRef<{}>()('Subscription');
  const events = async function* () {
    yield { message: 'ok' };
  };
  t.subscription(Subscription, {
    fields: f => ({
      message: f.subscription(events, { type: t.string }),
      projected: f.subscription(events, { type: t.string, resolve: event => event.message }),
      direct: f.subscription(
        async function* () {
          yield { message: 'ok' };
        },
        {
          type: t.string,
          resolve: event => {
            expectTypeOf(event).toEqualTypeOf<{ message: string }>();
            return event.message;
          },
        },
      ),
      contextual: f.subscription(
        async function* (_, __, ctx) {
          yield { message: ctx.prefix };
        },
        {
          resolve: event => {
            expectTypeOf(event).toEqualTypeOf<{ message: string }>();
            // @ts-expect-error
            event.missing;
            return event.message;
          },
          type: t.string,
        },
      ),
    }),
  });
  // @ts-expect-error
  t.subscription(Subscription, {
    fields: f => ({ missing: f.subscription(events, { type: t.string }) }),
  });
  // @ts-expect-error
  t.subscription(Subscription, {
    fields: f => ({ message: f.subscription(events, { type: t.int }) }),
  });
  // @ts-expect-error
  t.subscription(Subscription, {
    fields: f => ({
      bad: f.subscription(events, {
        type: t.string,
        // @ts-expect-error
        resolve: (event: { text: string }) => event.text,
      }),
    }),
  });
  // @ts-expect-error
  t.subscription(Subscription, {
    fields: f => ({
      bad: f.subscription(
        async function* () {
          yield { message: 1 };
        },
        // @ts-expect-error
        { type: t.string, resolve: event => event.message },
      ),
    }),
  });
  // @ts-expect-error
  t.subscription(Subscription, {
    // @ts-expect-error
    fields: f => ({ bad: f.subscription({ type: t.string, subscribe: events }) }),
  });
});

test('only nullable or defaulted inputs can be deprecated', () => {
  const deprecationReason = 'Use the replacement';
  const required = t.nonNull(t.int);
  const literal = { kind: Kind.Int, value: '1' } as const;
  // @ts-expect-error
  t.arg({ type: t.int, nonNull: true, deprecationReason });
  // @ts-expect-error
  t.arg({ type: required, deprecationReason });
  // @ts-expect-error
  t.arg({ type: required, default: undefined, deprecationReason });
  // @ts-expect-error
  t.arg({ type: Math.random() > 0.5 ? required : t.int, deprecationReason });
  t.arg({ type: [required], deprecationReason });
  t.arg({ type: required, default: 1, deprecationReason });
  t.arg({ type: t.int, nonNull: true, defaultLiteral: literal, deprecationReason });

  const Filter = t.inputRef<{ limit: number; offset: number; count?: number | null }>()('Filter');
  t.input(Filter, {
    fields: f => {
      // @ts-expect-error
      f.int({ nonNull: true, deprecationReason });
      // @ts-expect-error
      f.field({ type: required, deprecationReason });
      // @ts-expect-error
      f.field({ type: t.int, nonNull: true, defaultLiteral: undefined, deprecationReason });
      return {
        limit: f.int({ nonNull: true, default: 1, deprecationReason }),
        offset: f.field({ type: required, defaultLiteral: literal, deprecationReason }),
        count: f.int({ deprecationReason }),
      };
    },
  });
});
