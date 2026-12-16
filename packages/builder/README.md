# @gqqql/builder

`@gqqql/builder` turns TypeScript models and resolvers into a [GraphQL schema](https://spec.graphql.org/September2026/#sec-Type-System) you can pass straight to a gqqql runner.

## Implementation

A `User` has a list of friends, each of whom is also a `User`. If you try to
define the type and its fields all at once, TypeScript has to infer the type
from itself. Instead, declare a reference to `User` first. Now the `friends`
field can refer back to it, even if your database stores only IDs.

A loader connects those IDs to the model. The executor collects keys from
sibling fields at the same depth and sends them to the loader together.
The builder checks the schema when you assemble it, so the runner can skip
a second check. See [code-first schemas and loading](https://github.com/kitten/gqqql/blob/main/llp/0019-code-first-builder.guide.md).

## Quick start

```sh
pnpm add @gqqql/builder @gqqql/runtime
```

In a Node.js 24 ES module project, save this as `example.ts` and run
`pnpm exec node example.ts`. If you’re [building from source](https://github.com/kitten/gqqql/blob/main/README.md#building-from-source),
save it as `verification/example.ts` and run `pnpm exec node verification/example.ts`
from the repository root.

```ts
import { createBuilder, orderResults } from '@gqqql/builder';
import { createRunner } from '@gqqql/runtime/runner';

type UserModel = { id: string; name: string; friends: readonly string[] };
const rows: UserModel[] = [
  { id: '1', name: 'Ada', friends: ['2'] },
  { id: '2', name: 'Grace', friends: [] },
];
const t = createBuilder();
const users = t.loader({
  batch: (ids: readonly string[]) => orderResults(ids, rows, row => row.id),
});
const User = t.objectRef('User', users);
const user = t.loadableObject(User, { fields: f => ({
  id: f.id({ nonNull: true }),
  name: f.string(),
  friends: f.field({ type: [User] }),
}) });
const Query = t.objectRef<{}>()('Query');
const query = t.queryType(Query, { fields: f => ({
  user: f.field({
    type: User,
    args: { id: t.arg({ type: t.id, nonNull: true }) },
    resolve: (_, { id }) => id,
  }),
}) });
const bundle = t.schema({ query, types: [user] });
const handle = createRunner(bundle);
const { result } = await handle.runOperation({
  query: '{ user(id: "1") { name friends { name } } }',
}, {});
console.log(JSON.stringify(result));
// {"data":{"user":{"name":"Ada","friends":[{"name":"Grace"}]}}}
```

## Behavior

### Loading friends

The `user` resolver returns Ada’s ID. Once the loader returns her row, the
executor reads `friends` and loads Grace’s row. A resolver can also return a
complete object. Duplicate keys share a lookup, and successful rows stay
in the cache for that execution.

If you need only the name, return `users.load(id, user => user.name)`
from a field resolver. It reuses the batch and cache for whole users.

### Fields and resolvers

For objects without a loader, pair `t.objectRef<Model>()('Name')` with
`t.objectType(ref, ...)`. A field without a resolver reads the matching
property directly. An ID property can contain a string or number. Resolvers
receive ID arguments as strings.

By default, the builder registers resolvers with a `length` below four in
`plainResolvers`. JavaScript counts parameters up to the first default or
rest parameter. With `plainResolver: false`, the resolver receives
field metadata as its fourth argument regardless of that count.

An interface’s model is the union of its implementing models. A union can
omit `resolveType` when each model has a literal `__typename` naming a member.

### Inputs and metadata

`OneOf<{ id: string; name: string }>` accepts either an ID or a name.
Built-in scalars, enums and lists of these types take a `default` value.
Custom scalars and named input objects take a `defaultLiteral` expressed
as a constant syntax tree node with a `Kind` tag.

An enum can mix names and entries with metadata, as in
`values: ['RED', { name: 'BLUE', description: 'Cool', deprecationReason: 'Use RED' }]`.
Nullable arguments and input fields accept `deprecationReason`, as do those
with defaults. Custom scalars support `specifiedByURL` and separate input
and output hooks. A hook signals failure by returning `undefined`.

### Subscriptions and async lists

Inside `t.subscriptionType`, the first argument to
`f.subscription(subscribe, { type, args, resolve })` supplies the event
source. TypeScript infers the event type for `resolve` from that source.
`args` sets the argument types for both callbacks. An event such as
`{ changed: item }` supplies the `changed` field without a separate resolver.

`createBuilder<Context>({ features: { incrementalDelivery: true } })`
enables async iterables as list results.

### Reusing a schema

You can pass the same bundle to `createRunner(bundle)` or to
`execute({ ...bundle, document })`. The runner still validates requests
and applies its limits. A schema extension can require another check.

Custom schema directives and mapped enum values aren’t supported.

The builder retains the options and literals you supply, so changes to
them can affect subsequent uses. Keep the original references, too.
A spread copy such as `{ ...User }` fails the identity check.

## API Reference

The [builder types](https://github.com/kitten/gqqql/blob/main/packages/builder/src/types.ts)
describe the field overloads. The loading helpers come from
[`@gqqql/execution`](https://github.com/kitten/gqqql/blob/main/packages/execution/README.md).

### `createBuilder<C = unknown>(options: { readonly features: FeatureSettings & { readonly incrementalDelivery: true; }; }): Readonly<Builder<C, true>>` · `createBuilder<C = unknown>(options?: { readonly features?: FeatureSettings & { readonly incrementalDelivery?: false; }; }): Readonly<Builder<C, false>>` · `createBuilder<C = unknown>(options: BuilderOptions): Readonly<Builder<C, boolean>>`

Pass your request context as `C`. The overloads preserve the literal value of
`incrementalDelivery`. Only a literal `true` admits async list results.

### `interface BuilderOptions`

The optional `features` object enables `oneOf` by default.
`fragmentArguments` and `incrementalDelivery` default to `false`.

### `interface Builder<C, P extends boolean = false>`

Use `t.objectRef<Model>()(name)` to introduce a type before defining its
fields. A one-element tuple such as `[User]` describes a list. Fields and
list items are nullable unless you use `nonNull: true` on the field or
`t.nonNull(type)` around the type you want to require.

### `type BuilderBundle<C>`

The result of `t.schema` includes the native schema, root value and the
resolver, loader and scalar registrations used during execution.

### `printSDL(bundle: Pick<BuilderBundle<unknown>, 'schema'>): string`

Returns the schema as GraphQL schema definition language (SDL) text.
Resolvers and loaders stay in the bundle.

### `saveSDL(bundle: Pick<BuilderBundle<unknown>, 'schema'>, options: { readonly path: string; readonly write: (path: string, sdl: string) => void | PromiseLike<void>; }): void | PromiseLike<void>`

Import this helper from `@gqqql/builder/dev`. It passes the path and SDL to
your writer and returns the writer’s result. Schema construction itself
doesn’t touch the filesystem.

### `fieldFailure(cause: unknown): FieldFailure`

Return a failure in one batch position to report an error for just that
field or item. Throwing from the batch function affects the entire batch.

### `lazy<Key, Context = unknown, Result = unknown>(loader: LoaderSource<Key, Context, Result>, key: NoInfer<Key>): LazyValue<Key, Context, Awaited<Result>>` · `lazy<Key, Context = unknown, Result = unknown, Selected = unknown>(loader: LoaderSource<Key, Context, Result>, key: NoInfer<Key>, select: (value: Awaited<Result>) => Selected): LazyValue<Key, Context, Awaited<Selected>>`

Defers a lookup until the executor can batch it with other keys. A selector
projects the loaded value before field completion.

### `orderResults<Key, Result, CacheKey = Key, Missing extends Result | FieldFailure | null = Result | FieldFailure | null>(keys: readonly Key[], values: Iterable<Result>, keyOf: (value: Result) => Key, options: { readonly cacheKey?: (key: Key) => CacheKey; readonly missing: (key: Key) => Missing; }): readonly (Result | Missing)[]` · `orderResults<Key, Result, CacheKey = Key, Missing extends Result | FieldFailure | null = Result | FieldFailure>(keys: readonly Key[], values: Iterable<Result>, keyOf: (value: Result) => Key, options?: { readonly cacheKey?: (key: Key) => CacheKey; readonly missing?: (key: Key) => Missing; }): readonly (Result | Missing | FieldFailure)[]`

Aligns rows with the requested keys, including repeated keys. A missing row
produces a field failure unless you supply a `missing` callback.

### `Kind`

Numeric tags from [`@gqqql/ast`](https://github.com/kitten/gqqql/blob/main/packages/ast/README.md) identify nodes in `defaultLiteral`.

### `interface Definition<R, Uses, Signatures, Metadata = {}>`

A schema definition tied to its type reference, dependencies and field signatures.

### `interface NamedRef<K extends RefKind, N extends string, M, I, R, O>`

A named GraphQL type with its model, input, result and serialized value types.

### `type ObjectRef<N extends string, M>`

The name `N` appears in GraphQL. Resolvers for its fields receive the model `M`.

### `type LoadableObjectRef<N extends string, M extends object, K, C, V>`

An object reference that accepts either a model or a key for its loader.

### `type InterfaceRef<N extends string, M extends object>`

An interface reference whose model covers all implementing types.

### `type UnionRef<N extends string, M extends object>`

Use the union of the backing models for `M`. Each member must be an object.

### `type EnumRef<N extends string, V extends string>`

The allowed values in `V` are also the names exposed in GraphQL.

### `type InputRef<N extends string, I>`

The model `I` describes the value after coercion, including defaulted fields.

### `type ScalarRef<N extends string, I, R = I, O = R>`

The same scalar can accept an input `I`, receive a resolver value `R` and
serialize it as `O`. `R` defaults to `I`, and `O` defaults to `R`.

### `type TypeUse`

A named reference, list or non-null type in a builder declaration.

### `interface NonNullRef<T extends NullableTypeUse = NullableTypeUse>`

`[t.nonNull(User)]` requires each user. `t.nonNull([User])` requires the list.

### `type Input<T>`

The coerced value type of a builder input, including lists and nullability.

### `type Output<T, P extends boolean = false, C = unknown>`

A field's TypeScript result type, including lists and nullability.

### `type ResolveOutput<T, P extends boolean = false, C = unknown>`

The values a resolver can return, including promises, lazy lookups and field failures.

### `type OneOf<T>`

Exactly one property is present and non-null. The corresponding schema
fields are nullable and have no defaults.

### `interface FieldBuilder<M, C, P extends boolean = false>`

Use the scalar shortcuts for properties such as `name`, or `field` for a
relationship such as `friends`. A batch resolver can serve several parents.

### `interface InterfaceFieldBuilder<P extends boolean = false>`

Declares the fields and arguments that implementing objects must provide.

### `interface InputBuilder`

The `fields` callback for an input object receives this builder. Its scalar
shortcuts take the same default values as arguments.

### `interface SubscriptionFieldBuilder<M, C, P extends boolean = false>`

The event source determines the type passed to the field’s `resolve` callback.

### `type FieldPolicy<A>`

The argument map `A` restricts which argument names can serve as page sizes
or lists of IDs. A policy can also assign a cost to each field use.
