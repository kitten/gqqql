# @gqqql/execution

`@gqqql/execution` runs [GraphQL queries, mutations and subscriptions](https://spec.graphql.org/September2026/#sec-Execution)
against a native schema and a parsed document.

## Implementation

The executor works breadth-first, so sibling fields can contribute keys to the same batch.
Top-level mutation fields run one at a time to preserve the order of writes.

After standard validation, repeated calls with the same parsed document
can reuse an execution plan. Treat the document as read-only and parse a
new one when the query changes. Variables and resolver results stay local
to each request.

## Quick start

Fetch two users in one batch, even when the database returns the rows in
a different order.

```sh
pnpm add @gqqql/execution @gqqql/query-parser @gqqql/schema @gqqql/schema-parser
```

```ts
import { createLoader, execute, orderResults, type PlainFieldResolver } from '@gqqql/execution';
import { parse } from '@gqqql/query-parser';
import { schemaFromSDL } from '@gqqql/schema';
import { parseSchema } from '@gqqql/schema-parser';

const schema = schemaFromSDL(parseSchema(`
  type Query { user(id: ID!): User }
  type User { name: String! }
`));

const rows = [{ id: '1', name: 'Ada' }, { id: '2', name: 'Grace' }];

const users = createLoader({
  batch: (ids: readonly string[]) => orderResults(ids, rows, row => row.id),
});

const user: PlainFieldResolver<unknown, { id: string }> = (_, { id }) => users.load(id);

const result = await execute({
  schema,
  document: parse('{ first: user(id: "2") { name } second: user(id: "1") { name } }'),
  plainResolvers: { 'Query.user': user },
  validate: true,
});
console.log(JSON.stringify(result));
```

```text
{"data":{"first":{"name":"Grace"},"second":{"name":"Ada"}}}
```

The query asks for Grace first, but the rows start with Ada. `orderResults`
matches each row to the requested ID, so `first` gets Grace.

## Behavior

### Validation and request limits

`execute` and `subscribe` assume a valid document by default. Pass
`validate: true` to check it before running resolvers. `executeIncrementally`
enables validation by default.

If you serve requests over HTTP, the [native runner](https://github.com/kitten/gqqql/blob/main/packages/runtime/README.md)
also enforces pagination and bulk ID limits and masks unexpected errors.
Standalone execution leaves those tasks to you. Resolver errors can expose
private details if you pass them straight to clients.

### Loader lifetime

Calling `load` creates a lookup for the executor to batch. Return it from
the resolver. Awaiting it won’t start a fetch.

Each batch combines duplicate keys, even with `cache: false`. By default
a loader handle also reuses successful results across batches. The cache is
local to a request. Each subscription event starts fresh, as does each
top-level mutation field so it can see the previous field’s writes. A
failed key can be retried.

### Delivering lists

List fields accept synchronous iterables. Enabling incremental delivery on
the schema also allows async iterables, including in subscription events.
`execute` combines deferred fields and streamed items into one result.
Use `executeIncrementally` when you want to consume patches as they arrive.

## API Reference

### `execute<Context>(request: ExecutionRequest<Context>): PromiseOrValue<GraphQLResult>`

Runs a query or mutation. Synchronous work returns a result directly.
You can `await` either form. Request errors omit `data`, while errors during
field resolution include the affected response path.

### `executeIncrementally<Context>(request: ExecutionRequest<Context>, options?: IncrementalExecutionOptions): PromiseOrValue<IncrementalExecutionResult>`

`executeIncrementally<Context>(request: ExecutionRequest<Context>, options: IncrementalExecutionOptions & { readonly inline: true }): PromiseOrValue<GraphQLResult>`

Requires a schema built with `incrementalDelivery` enabled. By default,
an operation with pending work can return an async iterator of payloads.
Pass `{ inline: true }` for one combined result, `maxPending` to bound
concurrent pending deliveries by dynamically inlining over-budget branches
(default `Infinity`), or `flushWindowMs` (`0` for a host-turn yield or a
positive finite millisecond window) to coalesce staggered async completions.

### `subscribe<Context>(request: ExecutionRequest<Context>): PromiseOrValue<SubscriptionResult>`

Opens an async iterable source for the single subscription root field.
Setup failures produce a `RequestError`. After setup, each source event
becomes the root value for one execution.

### `ExecutionRequest<Context = unknown>`

Supply `schema` and `document`, plus `operationName` for a document with
multiple operations. `root` is the initial parent value. `variables` defaults
to an empty map. Use `scalars` for [custom scalar hooks](https://github.com/kitten/gqqql/blob/main/packages/values/README.md)
and `validate` for a boolean or [validation options](https://github.com/kitten/gqqql/blob/main/packages/validation/README.md).

Use `enumValues` for [string enum mappings](https://github.com/kitten/gqqql/blob/main/packages/values/README.md#coercionoptions).
Each execution snapshots raw maps once. For repeated calls, pass the
result of `compileEnumValues(schema, values)` from `@gqqql/values` to
reuse the checked maps. Resolvers receive internal strings
in arguments and variables and return them for enum results, including
properties read by the default resolver.

For subscriptions, `subscribeResolvers` maps field coordinates to source
resolvers. A missing entry falls back to `fallbackSubscribeResolver` or
the default property lookup. See the [request declaration](https://github.com/kitten/gqqql/blob/main/packages/execution/src/execute.ts).

### `ResolverOptions<Context = unknown>`

Pass request state in `context` and an optional `AbortSignal` in `signal`.
For each field coordinate the lookup order is `batchResolvers`, `resolvers`,
`plainResolvers`, then `fallbackResolver`. The default reads the property
named by the field. If it’s a method, the executor calls it on the parent
with the arguments, context and field metadata.

`abstractResolvers` uses interface and union names. `objectLoaders` uses
concrete object type names. See the [resolver declarations](https://github.com/kitten/gqqql/blob/main/packages/execution/src/resolvers.ts).

### `ResolverRegistry<T> = Readonly<Record<string, T | undefined>>`

Use schema coordinates such as `Query.user` for field resolvers.
Aliases affect response keys only.

### `PlainFieldResolver<Parent = unknown, TArgs extends object = Record<string, unknown>, Context = unknown, Result = unknown> = (parent: Parent, args: Arguments<TArgs>, context: Context) => Result`

Use this form when the resolver only needs its parent, coerced arguments
and request context, as in the user lookup above.

### `FieldResolver<Parent = unknown, TArgs extends object = Record<string, unknown>, Context = unknown, Result = unknown> = (parent: Parent, args: Arguments<TArgs>, context: Context, field: ResolverField<TArgs>) => Result`

The last argument gives access to the selected field and request path.
Pass `field.signal` to cancellable work.

### `BatchResolver<Context = unknown, TArgs extends object = Record<string, unknown>, Parent = unknown, Result = unknown> = (field: ResolverField<TArgs>, parents: readonly Parent[], context: Context) => PromiseOrValue<readonly (Result | FieldFailure)[]>`

Return one result per parent in the same order. A `FieldFailure` at one
index affects only that entry before GraphQL null propagation.

### `AbstractResolver<Context = unknown, TArgs extends object = Record<string, unknown>> = (value: unknown, context: Context, field: ResolverField<TArgs>) => PromiseOrValue<string | null | undefined>`

Return the concrete object type name for an interface or union value.
The object must be a possible type in the schema.

### `ResolverField<TArgs extends object = Record<string, unknown>>`

Extends `FieldPlan` with the schema, fragments, coerced arguments and
variables. `path()` builds the response path on demand. In a batch,
`path(index)` and `signalAt(index)` refer to one parent.

### `getSelection(info): ResolverSelection`

Pass the original `ResolverField` from a rich or batch resolver to
`getSelection` to decide which data to load. Paths use schema field names,
so `friend: user { display: name }` matches `selection.has('user', 'name')`.
Selections under different aliases of the same field contribute to the same view.

```ts
import { getSelection, type ResolverField } from '@gqqql/execution';

function inspectSelection(info: ResolverField) {
  const selection = getSelection(info);
  for (const [name, child] of selection) {
    console.log(name, child.names());
  }
  return {
    needsName: selection.has('user', 'name'),
    userFields: selection.at('user').names(),
  };
}
```

Iteration yields one read-only `[name, child]` pair per immediate schema
name, in the same order as `names()`. Each child is the view returned by
`at(name)`. You can stop early or iterate again. Descendant selections
are collected only when inspected. Treat the list from `names()` as read-only.

Missing paths, leaves and impossible concrete types give empty views. For
an interface or union, the default view includes every possible type.
Use `selection.forType('Book')` to narrow to a known concrete type.
The view respects inclusion directives and includes deferred selections.
It describes what was requested, even if the resolver returns null.

Lookups are lazy. If the shared inspection budget of 65,536 work units runs
out, a lookup throws `SelectionLimitError`. Catch it to fall back to a
complete projection if your data source supports one. Uncaught errors follow
the usual resolver error handling.

### `Arguments<T extends object = Record<string, unknown>> = ValueMap<T>`

Coerced arguments are read-only, including nested input objects.

### `ResponsePath = readonly (string | number)[]`

Paths use aliases where present and zero-based indices for list items.

### `PromiseOrValue<T> = T | PromiseLike<T>`

A synchronous resolver can return its result without allocating a promise.

### `createLoader<Key, Context, Result, CacheKey = Key>(options: LoaderOptions<Key, Context, Result, CacheKey>): LoaderHandle<Key, Context, Result>`

Creates a handle with its own cache settings. Two handles around the
same batch function keep their results separate.

### `LoaderOptions<Key, Context, Result, CacheKey = Key>`

Supply `batch` and, for keys such as objects, an optional `cacheKey`
function. By default the key itself is used with JavaScript `Map` equality.
`cache` defaults to `true`. Keys that map to the same value share a row,
so include every part of the lookup that can change its result.

### `Loader<Key, Context = unknown, Result = unknown> = (keys: readonly Key[], context: Context, signal: AbortSignal) => PromiseOrValue<readonly (Result | FieldFailure)[]>`

A batch receives unique keys in first-seen order. Return an array with
one entry per key. Throwing fails the whole batch.

### `LoaderHandle<Key, Context = unknown, Result = unknown>`

`load(key)` returns a lazy lookup. With `load(key, select)`, the callback
receives the resolved row and returns the part this caller needs. Other
callers can select different fields from the same cached row.

### `LoaderSource<Key, Context = unknown, Result = unknown> = Loader<Key, Context, Result> | LoaderHandle<Key, Context, Result>`

Passing a bare batch function combines duplicates within a batch without
caching across batches.

### `lazy<Key, Context = unknown, Result = unknown, Selected = unknown>(loader: LoaderSource<Key, Context, Result>, key: NoInfer<Key>, select: (value: Awaited<Result>) => Selected): LazyValue<Key, Context, Awaited<Selected>>`

`lazy<Key, Context = unknown, Result = unknown>(loader: LoaderSource<Key, Context, Result>, key: NoInfer<Key>): LazyValue<Key, Context, Awaited<Result>>`

`lazy(handle, key, select)` is equivalent to `handle.load(key, select)`.
This form also accepts a bare batch function.

### `LazyValue<Key, Context = unknown, Result = unknown>`

The executor groups lookups by loader identity. See the [loader types](https://github.com/kitten/gqqql/blob/main/packages/execution/src/resolver-values.ts).

### `ObjectLoader<Context = unknown>`

Use `isKey(value)` to distinguish a lookup key from an already loaded
object. The executor sends matching keys to `loader` before resolving
child fields.

### `orderResults<Key, Result, CacheKey = Key, Missing extends Result | FieldFailure | null = Result | FieldFailure | null>(keys: readonly Key[], values: Iterable<Result>, keyOf: (value: Result) => Key, options: { readonly cacheKey?: (key: Key) => CacheKey; readonly missing: (key: Key) => Missing; }): readonly (Result | Missing)[]`

`orderResults<Key, Result, CacheKey = Key, Missing extends Result | FieldFailure | null = Result | FieldFailure>(keys: readonly Key[], values: Iterable<Result>, keyOf: (value: Result) => Key, options?: { readonly cacheKey?: (key: Key) => CacheKey; readonly missing?: (key: Key) => Missing; }): readonly (Result | Missing | FieldFailure)[]`

Matches rows by `keyOf`, ignoring unrequested rows. Duplicate matches
throw `TypeError`. A missing row produces a `FieldFailure` unless you
supply `missing`, for example `() => null`. Set `cacheKey` to normalize
both requested keys and row keys.

### `fieldFailure(cause: unknown): FieldFailure`

Return this wrapper for a single field or batch entry. The executor
reports the cause at that response path and applies field nullability.

### `FieldFailure`

Create failures with `fieldFailure` so the executor can distinguish them
from ordinary values with a `cause` property.

### `getOperation(document: ValidationDocument, operationName?: string | null): Operation`

An omitted or `null` name requires exactly one operation. Failed
selection throws a `RequestProblem`.

### `isRequestProblem(error: unknown): error is RequestProblem`

Checks for the `kind: 'execution-request'` marker on a thrown value.

### `RequestProblem`

A selection or planning error with a `message`. The execution entry points
turn these into request errors.

### `plan(schema: Schema, document: ValidationDocument, operationName?: string | null): OperationPlan`

Selects an operation and builds a plan without invoking resolvers.
The [plan types](https://github.com/kitten/gqqql/blob/main/packages/execution/src/plan.ts) describe the
selection sets available to each field.

### `OperationPlan`

Pairs the selected operation with the schema, root type and root selection
scope. `fragments` indexes named fragments from the document.

### `FieldPlan`

For `first: user(id: "2")`, `name` is `user` and `responseKey` is `first`.
`node` is the original selection and `mergedNodes` lists selections sharing
the response key. `children` holds the nested selection scope.

### `SelectionScope`

Groups selection sets for evaluation against a concrete object type.
Merged fields can contribute several sets.

### `ScopeIndex`

Indexes an ordered sequence of selection sets. Each `rest` lookup follows
one more selection set toward its scope.

### `FragmentBindings`

Tracks variables and input plans for fragment arguments. Different spreads
of the same fragment can supply different values.

### `GraphQLResult = ExecutionResult | RequestError`

Check for the presence of `data`, since even a valid operation can
produce `data: null`. See the [response types](https://github.com/kitten/gqqql/blob/main/packages/execution/src/response.ts).

### `ExecutionResult`

`data` can be `null` when an error propagates through non-null fields to
the root. Partial results can contain both `data` and `errors`.

### `RequestError`

Contains `errors` and no `data`. A failed subscription setup also uses
this shape.

### `ResponseData = Readonly<Record<string, unknown>>`

The response keys are the aliases or field names in the selection set.

### `SubscriptionResult = AsyncIterableIterator<ExecutionResult> | RequestError`

After successful setup, iterate to receive one result per source event.
Breaking out of a `for await` loop closes the iterator.

### `IncrementalExecutionResult = GraphQLResult | AsyncIterableIterator<IncrementalPayload>`

An operation without pending work can return a single result even when
incremental delivery is enabled.

### `IncrementalPayload = InitialIncrementalPayload | SubsequentIncrementalPayload`

Read `pending` to associate each ID with its path before applying patches.

### `InitialIncrementalPayload`

Carries the first data, a list of pending IDs and `hasNext: true`.

### `SubsequentIncrementalPayload`

An update can announce new IDs, deliver patches or mark IDs complete.
The last update sets `hasNext` to `false`.

### `PendingResult`

Associates an `id` with its response `path` and optional directive `label`.

### `IncrementalPath = readonly (string | number)[]`

Append a patch’s optional `subPath` to the pending path for its ID.

### `IncrementalPatch = DeferredResult | StreamedResult`

Each patch references a pending ID. Use `data` or `items` to distinguish
the two kinds of update.

### `DeferredResult`

Merge `data` into the object at the patch location.

### `StreamedResult`

`items` contains the next list entries in order.

### `CompletedResult`

Remove this ID from the pending set. Any terminal errors appear in `errors`.
