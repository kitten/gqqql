# @gqqql/builder

Typed code-first GraphQL schema and resolver bundles for native gqqql execution.
Refs keep recursive models independent of field inference. Fields are nullable by
default; singleton tuples describe lists and `t.nonNull(type)` adds a wrapper.

```sh
pnpm add @gqqql/builder @gqqql/runtime
```

```ts
import { createBuilder } from '@gqqql/builder';
import { createRunner } from '@gqqql/runtime/runner';

type UserModel = { id: string; name: string; friends: readonly string[] };
type Context = {
  users(ids: readonly string[], signal: AbortSignal): readonly UserModel[];
};
const t = createBuilder<Context>();
const users = t.loader({
  batch: (ids: readonly string[], ctx, signal) => ctx.users(ids, signal),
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
export function app(context: Context) {
  return createRunner({ ...bundle, context: () => context, validateSchema: true });
}
```

A loadable field accepts a key or a full object. Key misses batch at the executor's
breadth frontier, duplicate keys share a fetch, and successful raw rows cache for
the current Engine scope. `users.load(id, user => user.name)` projects the same
row into a scalar field without splitting batching identity. These calls return
lazy tokens; return them directly from resolvers. They do not return promises.

Ordinary object refs use `t.objectRef<Model>()('Name')` and `t.objectType(ref, ...)`.
Explicit callbacks retain their identity: three-argument callbacks enter
`plainResolvers`, four-argument callbacks enter `resolvers`. Use `plainResolver`
to override function arity, including rest/default parameters. Property fields
emit no resolver wrapper. Interfaces declare fields without callbacks.

Subscriptions use `t.subscriptionType` and
`f.subscription({ type, args, subscribe, resolve })`. Put inline `subscribe`
before `resolve` so TypeScript infers its event payload. Enable asynchronous list
results with `createBuilder<Context>({ features: { incrementalDelivery: true } })`.

For development, import `saveSDL` from `@gqqql/builder/dev` and supply
`{ path, write }`; the writer receives canonical SDL. Construction performs no
filesystem writes and loads no SDL parser. The bundle also spreads directly into
native `execute` options. Builder types and construction establish schema validity;
runners bypass the full schema validator for these bundles, even with
`validateSchema: true`. Request-document validation and security still run.

Declarations construct runnable native records directly. Literals, options and
config are readonly caller contracts: the builder borrows them without copying or
freezing, and callers must not mutate them. Authentication rejects copied opaque
products. Printing reads native declarations; native schemas expose no source/document
references. Extensions recheck affected facts or fall back to full validation.
Shim directive metadata views are lazy; structural AST rewriting is unsupported.

## Public types

- `Builder` is the API returned by `createBuilder`. Assemble `Definition` values
  into a `BuilderBundle` to pass to a runner.
- `NamedRef` describes a named type. Use `ObjectRef`, `LoadableObjectRef`,
  `InterfaceRef`, `UnionRef`, `EnumRef`, `InputRef` and `ScalarRef` for specific
  kinds. `TypeUse` includes list tuples and `NonNullRef` wrappers.
- `Input`, `Output` and `ResolveOutput` derive TypeScript value types for
  inputs, outputs and resolver returns.
- `FieldBuilder`, `InterfaceFieldBuilder`, `InputBuilder` and
  `SubscriptionFieldBuilder` describe field callbacks. `FieldPolicy` types
  field limits against the field's arguments.

The governing API and guarantees are in [LLP 0019](https://github.com/kitten/gqqql/blob/main/llp/0019-code-first-builder.guide.md);
package boundaries follow [LLP 0003](https://github.com/kitten/gqqql/blob/main/llp/0003-package-architecture.explainer.md).
