# @gqqql/builder

Define a GraphQL schema and its resolvers in TypeScript. Each user record
stores friends as IDs. When a query asks for friends' names, a loader
fetches the corresponding user records.

```sh
pnpm add @gqqql/builder @gqqql/runtime
```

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
console.log(result);
// { data: { user: { name: 'Ada', friends: [{ name: 'Grace' }] } } }
```

The `User` reference exists before its fields do, so `friends` can refer back
to `User`. The tuple `[User]` describes a list. Fields are nullable by default,
and `t.nonNull(type)` makes a type non-null.

## Loading users

The `user` resolver returns Ada's ID. The executor loads her row, then reads
`friends` and loads Grace's row. A resolver can also return a complete object.
At each depth, the executor batches missing keys, fetches duplicate keys once
and caches successful rows for that execution.

For a field that returns only the name, a resolver can return
`users.load(id, user => user.name)` directly. This lookup shares the batch
and cached row with other lookups for the same ID. The builder re-exports
`orderResults`, `fieldFailure` and `lazy` from `@gqqql/execution`.

## Fields and resolvers

For objects without a loader, pair `t.objectRef<Model>()('Name')` with
`t.objectType(ref, ...)`. A field without a resolver reads the matching
property directly. An ID property can contain a string or number. Resolvers
receive ID arguments as strings.

By default, the builder registers resolvers with a `length` below four in
`plainResolvers`. JavaScript counts parameters up to the first default or
rest parameter. With `plainResolver: false`, the resolver receives
field metadata as its fourth argument regardless of that count.

An interface's model is the union of its implementing models. A union can
omit `resolveType` when each model has a literal `__typename` naming a member.

## Inputs and metadata

`OneOf<{ id: string; name: string }>` accepts either an ID or a name.
Built-in scalars, enums and lists of these types take a `default` value.
Custom scalars and named input objects take a `defaultLiteral` expressed
as a constant AST node with a `Kind` tag.

An enum can mix names and entries with metadata, as in
`values: ['RED', { name: 'BLUE', description: 'Cool', deprecationReason: 'Use RED' }]`.
Nullable arguments and input fields accept `deprecationReason`, as do those
with defaults. Custom scalars support `specifiedByURL` and separate input
and output hooks. A hook signals failure by returning `undefined`.

## Subscriptions and async lists

Inside `t.subscriptionType`, the first argument to
`f.subscription(subscribe, { type, args, resolve })` supplies the event
source. TypeScript infers the event type for `resolve` from that source.
`args` sets the argument types for both callbacks. An event such as
`{ changed: item }` supplies the `changed` field without a separate resolver.

`createBuilder<Context>({ features: { incrementalDelivery: true } })`
enables async iterables as list results.

## Using the bundle

The same bundle works with `createRunner(bundle)` and
`execute({ ...bundle, document })`. The builder checks the schema during
construction. Runners skip a second schema check for that bundle, even with
`validateSchema: true`. They still validate requests and apply security limits.
Schema extensions trigger checks on the affected definitions or a full
validation pass.

The builder uses readonly options and literals without copying or freezing
them. It checks the identity of type references, so a spread copy of a
reference such as `{ ...User }` fails that check.

`printSDL(bundle)` returns the schema as a string. To save it during
development, import `saveSDL` from `@gqqql/builder/dev` and call
`saveSDL(bundle, { path, write })`. The supplied writer receives the path
and SDL. Building the schema itself uses no SDL parser or filesystem access.

## Public types

- `Builder` is the API returned by `createBuilder`, which accepts `BuilderOptions`.
  Assemble `Definition` values into a `BuilderBundle` to pass to a runner.
- `NamedRef` describes a named type. Use `ObjectRef`, `LoadableObjectRef`,
  `InterfaceRef`, `UnionRef`, `EnumRef`, `InputRef` and `ScalarRef` for specific
  kinds. `TypeUse` includes list tuples and `NonNullRef` wrappers.
- `Input`, `Output` and `ResolveOutput` derive TypeScript value types for
  inputs, outputs and resolver returns.
- `FieldBuilder`, `InterfaceFieldBuilder`, `InputBuilder` and
  `SubscriptionFieldBuilder` describe field callbacks. `FieldPolicy` ties
  field limits to the names and types of the arguments.

See [code-first schemas and loading](https://github.com/kitten/gqqql/blob/main/llp/0019-code-first-builder.guide.md)
and the [package architecture](https://github.com/kitten/gqqql/blob/main/llp/0003-package-architecture.explainer.md).
