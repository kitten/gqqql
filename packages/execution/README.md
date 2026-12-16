# @gqqql/execution

Run queries, mutations and subscriptions against a native gqqql schema and a
parsed document. For an HTTP handler that also validates requests and encodes
responses, see [`@gqqql/runtime/runner`](https://github.com/kitten/gqqql/blob/main/packages/runtime/README.md#runner-and-transport-apis).

## Installation and usage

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
console.log(result);
// { data: { first: { name: 'Grace' }, second: { name: 'Ada' } } }
```

The query asks for Grace first, but the rows start with Ada. The executor
batches both IDs in one call. `orderResults` puts the rows in the order the
loader requested, so `first` gets Grace and `second` gets Ada.

## Implementation

The executor works breadth-first and runs top-level mutation fields one at a
time. Two calls with the same parsed document can share a plan after standard
validation. Reuse depends on the document's identity, so a changed query needs
a new document. Copies supplied by the caller, variable values and results
stay local to each request.

By default, list fields accept synchronous iterables. With incremental delivery
enabled, they also accept async iterables, including in subscription events.
`execute` returns one result even for queries with `@defer` or `@stream`.

The HTTP runner enforces configured pagination and bulk-ID limits and masks errors.
Standalone execution leaves those tasks to the caller.

See [execution and coercion (LLP 0009)](https://github.com/kitten/gqqql/blob/main/llp/0009-execution.guide.md),
[incremental delivery (LLP 0010)](https://github.com/kitten/gqqql/blob/main/llp/0010-incremental-delivery.guide.md) and
[runner security (LLP 0018)](https://github.com/kitten/gqqql/blob/main/llp/0018-runner-security.guide.md).

## API Reference

The [public exports](https://github.com/kitten/gqqql/blob/main/packages/execution/src/index.ts)
include the execution functions and their request and result types. The
deadline helpers below come from `@gqqql/execution/internal`.

### `execute<Context>(request: ExecutionRequest<Context>): PromiseOrValue<GraphQLResult>`

Runs a query or mutation and returns the result directly for synchronous work
or a promise-like object for asynchronous work. Set `validate: true` to
check the document before execution. Request errors omit `data`. Field errors
include the path to the affected field.

### `executeIncrementally`

Runs a query or mutation on a schema with incremental delivery enabled.
Validation runs by default. The result can be an async iterator of payloads.
Pass `{ inline: true }` to receive all the data in one result.

```ts
export declare function executeIncrementally<Context>(request: ExecutionRequest<Context>, options: {
    readonly inline: true;
}): PromiseOrValue<GraphQLResult>;
export declare function executeIncrementally<Context>(request: ExecutionRequest<Context>, options?: {
    readonly inline?: boolean;
}): PromiseOrValue<IncrementalExecutionResult>;
```

### `subscribe<Context>(request: ExecutionRequest<Context>): PromiseOrValue<SubscriptionResult>`

Opens the subscription source and returns an async iterator with one result
per event. If setup fails, the caller gets a `RequestError`.

### `getOperation(document: ValidationDocument, operationName?: string | null): Operation`

Selects an operation by name. If `operationName` is absent or `null`, the
document needs exactly one operation. A failed selection throws a
`RequestProblem`.

### `isRequestProblem(error: unknown): error is RequestProblem`

Checks for the `kind: 'execution-request'` marker on a thrown value.

### `plan(schema: Schema, document: ValidationDocument, operationName?: string | null): OperationPlan`

Uses `getOperation` to select the operation and builds a plan without calling resolvers.

### `interface FieldPlan`

Describes one selected field on a concrete object type.

```ts
export interface FieldPlan {
    readonly name: string;
    readonly responseKey: string;
    readonly parentType: ObjectType;
    readonly definition: SchemaField;
    readonly namedReturnType: NamedType | undefined;
    readonly coordinate: string | undefined;
    readonly nullable: boolean;
    readonly node: Field;
    readonly mergedNodes?: readonly Field[];
    readonly children: SelectionScope | undefined;
}
```

For `first: user(id: "2")`, `name` is `user` and `responseKey` is `first`.
Without an alias the two match. `node` is the original field selection and
`mergedNodes` lists selections that share the response key. `children` holds
the selection scope for nested fields.

### `interface OperationPlan`

Pairs the operation with its schema, root selection and named fragments.

```ts
export interface OperationPlan {
    readonly schema: Schema;
    readonly document: ValidationDocument;
    readonly operation: Operation;
    readonly rootType: ObjectType;
    readonly root: SelectionScope;
    readonly fragments: ReadonlyMap<string, Fragment>;
    readonly scopes: ScopeIndex;
    readonly hasFragmentArguments?: boolean;
    readonly bindings?: FragmentBindings;
}
```

`scopes` indexes groups of selection sets. For operations with fragment
arguments, `bindings` records the inputs visible in each fragment scope.

### `interface RequestProblem`

Describes a failure to select or prepare an operation.

```ts
export interface RequestProblem {
    readonly kind: 'execution-request';
    readonly message: string;
}
```

### `class ExecutionDeadline`

The runner uses this deadline to cancel work when the parent signal aborts
or the operation runs out of time.

```ts
export declare class ExecutionDeadline {
    private readonly parent;
    private readonly end;
    private controller;
    private composed;
    private timer;
    constructor(parent: AbortSignal | undefined, end: number);
    get signal(): AbortSignal;
    get activeSignal(): AbortSignal | undefined;
    expired(): boolean;
    expire(): void;
    watch(): AbortSignal;
    private arm;
    stop(): void;
    wait<T>(work: PromiseOrValue<T>, discard?: (value: T) => void): PromiseOrValue<T>;
}
```

`end` is an absolute time on the `performance.now()` clock. Reading
`signal` creates the combined cancellation signal on demand. `activeSignal`
returns it only if it already exists.

`watch()` starts the timer and `stop()` clears it. `expired()` checks the
deadline, and `expire()` signals a timeout. `wait()` returns immediate
values directly and watches pending work for cancellation or expiry.
Its optional `discard` callback receives values that arrive too late.

### `deadlineError`

The timeout error has code `OPERATION_TIMEOUT` and message
`The GraphQL operation deadline was exceeded.`

```ts
export declare const deadlineError: ResponseError;
```

### `deadlineExceeded`

The cancellation reason for an expired operation.

```ts
export declare const deadlineExceeded: unique symbol;
```

### `inputDeadlineExceeded`

Marks a timeout during input preparation.

```ts
export declare const inputDeadlineExceeded: unique symbol;
```

### `operationDeadline`

The runner passes an absolute deadline or an `ExecutionDeadline` under this key.

```ts
export declare const operationDeadline: unique symbol;
```

### `fieldFailure(cause: unknown): FieldFailure`

Wraps an error for one field or one entry in a batch. The executor reports it
at the corresponding response path and applies the field’s nullability.

### `lazy(loader, key, select?)`

Creates a lazy value. When a resolver returns it, the executor queues the
lookup. The loader can be a batch function or a handle from `createLoader`. Calling
`handle.load(key, select)` is equivalent to `lazy(handle, key, select)`.
The optional `select` callback receives the loaded row.

### Resolver types

`PlainFieldResolver` receives the parent, coerced arguments and context.
`FieldResolver` also receives a `ResolverField`. Both take type parameters in
the order `Parent, TArgs, Context, Result`.

`BatchResolver` receives the field, an ordered list of parents and context.
It returns one value or `FieldFailure` per parent. Its type parameters are
`Context, TArgs, Parent, Result`.

A `ResolverRegistry<T>` maps field coordinates or type names to callbacks.
For interfaces and unions, an `AbstractResolver` returns the concrete object
type name. See the [resolver signatures](https://github.com/kitten/gqqql/blob/main/packages/execution/src/resolvers.ts).

### Loader types

A `Loader` receives keys in request order, the context and an abort signal.
It returns one value or `FieldFailure` per key. If the rows arrive out of
order, `orderResults` matches them by key as in the example above.

`createLoader({ batch, cacheKey?, cache? })` returns a `LoaderHandle`.
A `LoaderSource` can be the handle or a batch function. See the
[loader signatures](https://github.com/kitten/gqqql/blob/main/packages/execution/src/resolver-values.ts).

### `type PromiseOrValue`

A value of type `T` or a promise-like object that resolves to `T`.

```ts
export type PromiseOrValue<T> = T | PromiseLike<T>;
```

### `interface ResolverField`

Extends `FieldPlan` with the active schema, fragments, coerced arguments and
request variables.

```ts
export interface ResolverField<TArgs extends object = Record<string, unknown>> extends FieldPlan {
    readonly schema: Schema;
    readonly fragments: ReadonlyMap<string, Fragment>;
    readonly args: Arguments<TArgs>;
    readonly signal: AbortSignal;
    readonly variables: Arguments;
    path(index?: number): ResponsePath;
    signalAt(index: number): AbortSignal;
}
```

`path()` builds the response path on demand. In a batch, `path(index)` and
`signalAt(index)` give the path and cancellation signal for one parent.

### `interface ResolverOptions`

Configures the request context, cancellation signal, resolvers and object loaders.

```ts
export interface ResolverOptions<Context = unknown> {
    readonly context?: Context;
    readonly resolvers?: ResolverRegistry<FieldResolver<any, any, Context>>;
    readonly plainResolvers?: ResolverRegistry<PlainFieldResolver<any, any, Context>>;
    readonly fallbackResolver?: FieldResolver<any, any, Context>;
    readonly batchResolvers?: ResolverRegistry<BatchResolver<Context, any, any>>;
    readonly objectLoaders?: Readonly<Record<string, ObjectLoader<Context>>>;
    readonly abstractResolvers?: ResolverRegistry<AbstractResolver<Context, any>>;
    readonly signal?: AbortSignal;
}
```

Field resolvers use schema coordinates such as `Query.user`. The executor
checks `batchResolvers` first, then `resolvers`, then `plainResolvers`.
If none matches, it uses `fallbackResolver` or the default property lookup.

`objectLoaders` maps concrete object type names to loaders and key predicates.
`abstractResolvers` uses interface or union names.

### `type ResponsePath`

A path through the response, with field names or aliases and zero-based list indices.

```ts
export type ResponsePath = readonly (string | number)[];
```

### `type CompletedResult`

Identifies a deferred selection or stream that has finished and reports any
errors that ended it.

```ts
export type CompletedResult = {
    readonly id: string;
    readonly errors?: readonly ResponseError[];
};
```

### `type DeferredResult`

A patch containing the fields of a deferred selection. Its `id` matches a
previously announced `PendingResult`.

```ts
export type DeferredResult = PatchFields & {
    readonly data: ResponseData;
    readonly items?: never;
};
```

### `type ExecutionResult`

The data returned by an operation and any field errors. A field error can make the entire `data` value `null`.

```ts
export type ExecutionResult = {
    readonly data: ResponseData | null;
    readonly errors?: readonly ResponseError[];
    readonly extensions?: Readonly<Record<string, unknown>>;
};
```

### `type GraphQLResult`

An execution result includes `data`, even when its value is `null`. A request error omits it.

```ts
export type GraphQLResult = ExecutionResult | RequestError;
```

### `type IncrementalPatch`

A patch adds `data` for a deferred selection or `items` for a streamed list.

```ts
export type IncrementalPatch = DeferredResult | StreamedResult;
```

### `type IncrementalPath`

Field names, aliases and list indices that locate a pending result or a patch.

```ts
export type IncrementalPath = readonly (string | number)[];
```

### `type IncrementalPayload`

An incremental response starts with one initial payload, followed by updates.

```ts
export type IncrementalPayload = InitialIncrementalPayload | SubsequentIncrementalPayload;
```

### `type InitialIncrementalPayload`

The first payload contains the initial data and announces pending work.
`hasNext` is `true`.

```ts
export type InitialIncrementalPayload = ExecutionResult & {
    readonly hasNext: true;
    readonly pending: readonly PendingResult[];
    readonly incremental?: never;
    readonly completed?: never;
};
```

### `type PendingResult`

Announces the ID and path of a deferred selection or streamed list, along
with its optional directive label.

```ts
export type PendingResult = {
    readonly id: string;
    readonly path: IncrementalPath;
    readonly label?: string;
};
```

### `type RequestError`

Errors that prevented execution. The response has no `data` field.

```ts
export type RequestError = {
    readonly data?: never;
    readonly errors: readonly ResponseError[];
    readonly extensions?: Readonly<Record<string, unknown>>;
};
```

### `type ResponseData`

A read-only record keyed by field name or alias.

```ts
export type ResponseData = Readonly<Record<string, unknown>>;
```

### `type StreamedResult`

A patch containing more items for a streamed list. The index in `subPath`
locates the items in the list.

```ts
export type StreamedResult = PatchFields & {
    readonly items: readonly unknown[];
    readonly data?: never;
};
```

### `type SubsequentIncrementalPayload`

An update can announce new IDs, deliver patches or mark IDs complete.
The last update sets `hasNext` to `false`.

```ts
export type SubsequentIncrementalPayload = {
    readonly hasNext: boolean;
    readonly pending?: readonly PendingResult[];
    readonly incremental?: readonly IncrementalPatch[];
    readonly completed?: readonly CompletedResult[];
    readonly extensions?: Readonly<Record<string, unknown>>;
    readonly data?: never;
    readonly errors?: never;
};
```

### `interface ExecutionRequest`

The schema and parsed document for a request, with optional variables,
validation settings and resolver configuration.

```ts
export interface ExecutionRequest<Context = unknown> extends ResolverOptions<Context> {
    readonly schema: Schema;
    readonly document: ValidationDocument;
    readonly operationName?: string | null;
    readonly variables?: ValueMap;
    readonly root?: unknown;
    readonly scalars?: ReadonlyMap<string, ScalarHooks>;
    readonly validate?: boolean | ValidationOptions;
    readonly subscribeResolvers?: ResolverRegistry<FieldResolver<any, any, Context>>;
    readonly fallbackSubscribeResolver?: FieldResolver<any, any, Context>;
}
```

`operationName` selects an operation in a document with several operations.
`validate` accepts a boolean or validation options, and `scalars` maps scalar
names to coercion hooks.

For subscriptions, `subscribeResolvers` maps field coordinates to source
resolvers. `fallbackSubscribeResolver` handles fields without a matching entry.

### `type IncrementalExecutionResult`

An ordinary result or async iterator of incremental response payloads.

```ts
export type IncrementalExecutionResult = GraphQLResult | AsyncIterableIterator<IncrementalPayload>;
```

### `type SubscriptionResult`

An async iterator of event results or a `RequestError` if setup fails.

```ts
export type SubscriptionResult = AsyncIterableIterator<ExecutionResult> | RequestError;
```
