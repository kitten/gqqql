# @gqqql/execution

Execute GraphQL queries, mutations and subscriptions against a native gqqql
schema and parsed document. Use this package when your host owns transport,
validation policy and response serialization; use `@gqqql/runner` for HTTP.

## Installation and usage

```sh
pnpm add @gqqql/execution @gqqql/query-parser @gqqql/schema @gqqql/schema-parser
```

```ts
import { execute } from '@gqqql/execution';
import { parse } from '@gqqql/query-parser';
import { schemaFromSDL } from '@gqqql/schema';
import { parseSchema } from '@gqqql/schema-parser';

const schema = schemaFromSDL(parseSchema('type Query { hello: String! }'));
const result = await execute({
  schema,
  document: parse('{ hello }'),
  root: { hello: 'Hello' },
  validate: true,
});
console.log(result); // { data: { hello: 'Hello' } }
```

## Implementation

The executor schedules sibling fields breadth-first and mutation roots serially.
Plain resolvers receive parent, coerced arguments and context; rich resolvers also
receive a native field view. Response paths and rich metadata are derived lazily.
Eligible immutable documents share structural plans; request values, dynamic plans
and completion state remain request-local. Ordinary execution supports synchronous
iterable lists. Opt-in incremental execution also accepts asynchronous iterables.

`execute` validates only when `request.validate` is enabled. Incremental execution
validates by default and requires a schema with incremental delivery enabled.
`subscribe` returns a stream of ordinary execution results. Native runner security
limits and error masking belong to `@gqqql/runner`.

The contracts are recorded in [LLP 0009](../../llp/0009-execution.guide.md),
[LLP 0010](../../llp/0010-incremental-delivery.guide.md) and
[LLP 0018](../../llp/0018-runner-security.guide.md).

## API Reference

All exports below are available from `@gqqql/execution`. Signatures use native
AST, schema, value and error types from the corresponding `@gqqql/*` packages.
Private supporting types named in a declaration are defined in its linked source.

### `execute<Context>(request: ExecutionRequest<Context>) => PromiseOrValue<GraphQLResult>`

Runs the selected query or mutation. Returns a result immediately for synchronous work or a promise-like result for asynchronous work. Request failures omit `data`; field failures retain the GraphQL response path. Set `request.validate` to validate before execution.

```ts
export declare function execute<Context>(request: ExecutionRequest<Context>): PromiseOrValue<GraphQLResult>;
```

- `request`: Execution inputs; see the corresponding request interface.
- Returns: `PromiseOrValue<GraphQLResult>`.

Import from `@gqqql/execution`. [Source](src/index.ts).

### `executeIncrementally`

Runs an incrementally enabled query or mutation. The `inline: true` overload combines delivery into one ordinary result; otherwise successful staged delivery can return an async iterator of payloads. The default validation mode is enabled. Subscription operations are rejected here.

```ts
export declare function executeIncrementally<Context>(request: ExecutionRequest<Context>, options: {
    readonly inline: true;
}): PromiseOrValue<GraphQLResult>;
export declare function executeIncrementally<Context>(request: ExecutionRequest<Context>, options?: {
    readonly inline?: boolean;
}): PromiseOrValue<IncrementalExecutionResult>;
```

- `request`: Execution inputs; see the corresponding request interface.
- `options`: Optional settings shown in the declaration.
- Returns: `PromiseOrValue<GraphQLResult>`.

Import from `@gqqql/execution`. [Source](src/index.ts).

### `subscribe<Context>(request: ExecutionRequest<Context>) => PromiseOrValue<SubscriptionResult>`

Creates the subscription source and maps each source event to an execution result. Returns an async iterator on success or a request-error result when source preparation fails.

```ts
export declare function subscribe<Context>(request: ExecutionRequest<Context>): PromiseOrValue<SubscriptionResult>;
```

- `request`: Execution inputs; see the corresponding request interface.
- Returns: `PromiseOrValue<SubscriptionResult>`.

Import from `@gqqql/execution`. [Source](src/index.ts).

### `getOperation(document: ValidationDocument, operationName?: string | null) => Operation`

Selects the named operation, or the sole operation when no name is supplied. Throws a request problem for an invalid selection.

```ts
export declare function getOperation(document: ValidationDocument, operationName?: string | null): Operation;
```

- `document`: Parsed GraphQL document.
- `operationName`: Optional operation name; null/undefined selects the sole operation.
- Returns: `Operation`.

Import from `@gqqql/execution`. [Source](src/plan.ts).

### `isRequestProblem(error: unknown) => error is RequestProblem`

Checks the native request-problem marker without converting or throwing the supplied value.

```ts
export declare function isRequestProblem(error: unknown): error is RequestProblem;
```

- `error`: Error value to inspect or wrap.
- Returns: `error is RequestProblem`.

Import from `@gqqql/execution`. [Source](src/plan.ts).

### `plan(schema: Schema, document: ValidationDocument, operationName?: string | null) => OperationPlan`

Selects an operation and constructs its native field-selection plan. This does not execute resolvers.

```ts
export declare function plan(schema: Schema, document: ValidationDocument, operationName?: string | null): OperationPlan;
```

- `schema`: Schema used for type lookup, validation or execution.
- `document`: Parsed GraphQL document.
- `operationName`: Optional operation name; null/undefined selects the sole operation.
- Returns: `OperationPlan`.

Import from `@gqqql/execution`. [Source](src/plan.ts).

### `interface FieldPlan`

Metadata for one selected field: response key, schema definition and parent type, nullability, native field nodes and optional child scope.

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
    readonly streamSuppressed?: boolean;
}
```

- `name`: GraphQL name or field name.
- `responseKey`: Alias when present, otherwise the selected field name.
- `parentType`: Concrete object type containing the field.
- `definition`: Schema or AST definition associated with the value.
- `namedReturnType`: Unwrapped named return type.
- `coordinate`: Schema coordinate for the selected field when available.
- `nullable`: Whether this selected field is nullable.
- `node`: Original native field node.
- `mergedNodes`: Native field nodes merged into this response key.
- `children`: Compiled child selection scope when the field has a selection set.
- `streamSuppressed`: Whether stream delivery is suppressed for this field plan.

Import from `@gqqql/execution`. [Source](src/plan.ts).

### `interface OperationPlan`

Selected operation and its schema/document, root scope/type, named fragments and compiled scope/binding state.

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

- `schema`: Schema metadata used by this operation.
- `document`: Parsed operation document.
- `operation`: Selected query, mutation or subscription operation.
- `rootType`: Schema object type for the selected operation.
- `root`: Root parent value supplied to execution.
- `fragments`: Named fragment definitions or prepared fragment records.
- `scopes`: Compiled selection-scope index.
- `hasFragmentArguments`: Whether the operation contains fragment arguments.
- `bindings`: Fragment argument binding state.

Import from `@gqqql/execution`. [Source](src/plan.ts).

### `interface RequestProblem`

Native execution request failure marker and diagnostic message.

```ts
export interface RequestProblem {
    readonly kind: 'execution-request';
    readonly message: string;
}
```

- `kind`: Discriminant identifying the node, type or request-problem kind.
- `message`: Human-readable error message.

Import from `@gqqql/execution`. [Source](src/plan.ts).

### `class ExecutionDeadline`

Deadline scope used by the native runner/executor integration. It composes parent cancellation lazily, watches an absolute monotonic-clock deadline, and can race pending work against expiry. `stop()` clears its timer.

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
    wait<T>(work: PromiseOrValue<T>): PromiseOrValue<T>;
}
```

- Constructor `parent`: Parent cancellation signal.
- Constructor `end`: Exclusive token end offset.
- `signal`: Cancellation signal for active work.
- `activeSignal`: active signal: AbortSignal | undefined.
- `expired`: Checks elapsed monotonic time or the timeout signal reason.
- `expire`: Aborts the active deadline signal with the timeout marker.
- `watch`: Arms deadline monitoring and returns the composed abort signal.
- `stop`: Clears the armed deadline timer.
- `wait`: Returns immediate work or observes pending work with deadline/cancellation checks.

Import from `@gqqql/execution`. [Source](src/deadline.ts).

### `deadlineError`

Frozen response error template for operation timeout, with message `The GraphQL operation deadline was exceeded.` and extension code `OPERATION_TIMEOUT`.

```ts
export declare const deadlineError: ResponseError;
```

Import from `@gqqql/execution`. [Source](src/deadline.ts).

### `deadlineExceeded`

Unique cancellation reason used when an operation deadline expires.

```ts
export declare const deadlineExceeded: unique symbol;
```

Import from `@gqqql/execution`. [Source](src/deadline.ts).

### `inputDeadlineExceeded`

Unique marker for deadline expiry while preparing operation inputs.

```ts
export declare const inputDeadlineExceeded: unique symbol;
```

Import from `@gqqql/execution`. [Source](src/deadline.ts).

### `operationDeadline`

Global symbol key used by native runner/executor integration to pass an absolute deadline or deadline scope.

```ts
export declare const operationDeadline: unique symbol;
```

Import from `@gqqql/execution`. [Source](src/deadline.ts).

### `fieldFailure(cause: unknown) => FieldFailure`

Wraps a cause as a field-failure value, including failures returned in a batch result. The executor formats the cause at the affected response path.

```ts
export declare function fieldFailure(cause: unknown): FieldFailure;
```

- `cause`: Original thrown value or field failure cause.
- Returns: `FieldFailure`.

Import from `@gqqql/execution`. [Source](src/resolver-values.ts).

### `lazy<Key, Context = unknown>(loader: Loader<Key, Context>, key: Key) => LazyValue<Key, Context>`

Returns a lazy keyed value. The executor batches keys for the loader and supplies context and an abort signal when resolving that work.

```ts
export declare function lazy<Key, Context = unknown>(loader: Loader<Key, Context>, key: Key): LazyValue<Key, Context>;
```

- `loader`: Batch loader used to resolve the key.
- `key`: Key scheduled through the loader.
- Returns: `LazyValue<Key, Context>`.

Import from `@gqqql/execution`. [Source](src/resolver-values.ts).

### `type AbstractResolver`

Selects the concrete object type name for an interface or union result.

```ts
export type AbstractResolver<Context = unknown, TArgs extends object = Record<string, unknown>> = (value: unknown, context: Context, field: ResolverField<TArgs>) => PromiseOrValue<string | null | undefined>;
```

Import from `@gqqql/execution`. [Source](src/resolvers.ts).

### `type BatchResolver`

Resolver receiving one rich field view, a batch of parent values and context; returns one result per parent in the same order.

```ts
export type BatchResolver<Context = unknown, TArgs extends object = Record<string, unknown>> = (field: ResolverField<TArgs>, parents: readonly unknown[], context: Context) => PromiseOrValue<readonly unknown[]>;
```

Import from `@gqqql/execution`. [Source](src/resolvers.ts).

### `type FieldResolver`

Rich field resolver receiving parent value, coerced arguments, context and a native field view.

```ts
export type FieldResolver<Context = unknown, TArgs extends object = Record<string, unknown>> = (parent: unknown, args: Arguments<TArgs>, context: Context, field: ResolverField<TArgs>) => unknown;
```

Import from `@gqqql/execution`. [Source](src/resolvers.ts).

### `interface LazyValue`

Tagged keyed value consumed by the executor together with its loader.

```ts
export interface LazyValue<Key, Context = unknown> {
    readonly [lazyTag]: true;
    readonly loader: Loader<Key, Context>;
    readonly key: Key;
}
```

- `[lazyTag]`: Internal tag distinguishing lazy values from ordinary results.
- `loader`: Batch loader that resolves the lazy key.
- `key`: Lazy loader key or linked response-path component.

Import from `@gqqql/execution`. [Source](src/resolver-values.ts).

### `type Loader`

Batch loader for lazy keys. Receives keys, context and an abort signal and returns ordered values.

```ts
export type Loader<Key, Context = unknown> = (keys: readonly Key[], context: Context, signal: AbortSignal) => PromiseOrValue<readonly unknown[]>;
```

Import from `@gqqql/execution`. [Source](src/resolver-values.ts).

### `type PlainFieldResolver`

Field resolver receiving parent value, coerced arguments and context without allocating rich metadata.

```ts
export type PlainFieldResolver<Context = unknown, TArgs extends object = Record<string, unknown>> = (parent: unknown, args: Arguments<TArgs>, context: Context) => unknown;
```

Import from `@gqqql/execution`. [Source](src/resolvers.ts).

### `type PromiseOrValue`

A synchronous value or promise-like value of the same type.

```ts
export type PromiseOrValue<T> = T | PromiseLike<T>;
```

Import from `@gqqql/execution`. [Source](src/resolver-values.ts).

### `interface ResolverField`

Rich native field view containing argument, schema and response metadata, lazily exposed path and cancellation access.

```ts
export interface ResolverField<TArgs extends object = Record<string, unknown>> extends FieldPlan {
    readonly args: Arguments<TArgs>;
    readonly signal: AbortSignal;
    readonly variables: Arguments;
    path(index?: number): ResponsePath;
    signalAt(index: number): AbortSignal;
}
```

- `args`: Coerced argument values or argument definitions as indicated by the declared type.
- `signal`: Cancellation signal for active work.
- `variables`: Coerced native variable values.
- `path`: Materializes this field’s response path, optionally at a batch index.
- `signalAt`: Returns the cancellation signal for the requested batch position.

Import from `@gqqql/execution`. [Source](src/resolvers.ts).

### `interface ResolverOptions`

Resolver registries and fallback hooks, plus execution context and cancellation signal. Plain, rich, batched and abstract-type resolvers are separate registries.

```ts
export interface ResolverOptions<Context = unknown> {
    readonly context?: Context;
    readonly resolvers?: ResolverRegistry<FieldResolver<Context>>;
    readonly plainResolvers?: ResolverRegistry<PlainFieldResolver<Context>>;
    readonly fallbackResolver?: FieldResolver<Context>;
    readonly batchResolvers?: ResolverRegistry<BatchResolver<Context>>;
    readonly abstractResolvers?: ResolverRegistry<AbstractResolver<Context>>;
    readonly signal?: AbortSignal;
}
```

- `context`: Opaque context passed to native resolvers.
- `resolvers`: Rich field resolvers indexed by schema coordinate.
- `plainResolvers`: Plain three-argument field resolvers indexed by coordinate.
- `fallbackResolver`: Fallback rich field resolver for fields without a coordinate-specific hook.
- `batchResolvers`: Batch field resolvers indexed by coordinate.
- `abstractResolvers`: Interface/union type resolvers indexed by coordinate.
- `signal`: Cancellation signal for active work.

Import from `@gqqql/execution`. [Source](src/resolvers.ts).

### `type ResponsePath`

Response path as a readonly sequence of response names and list indices.

```ts
export type ResponsePath = readonly (string | number)[];
```

Import from `@gqqql/execution`. [Source](src/resolvers.ts).

### `type CompletedResult`

completed result shape used by native execution and response delivery. The declared fields distinguish the supported result variants.

```ts
export type CompletedResult = {
    readonly id: string;
    readonly errors?: readonly ResponseError[];
};
```

Import from `@gqqql/execution`. [Source](src/response.ts).

### `type DeferredResult`

deferred result shape used by native execution and response delivery. The declared fields distinguish the supported result variants.

```ts
export type DeferredResult = PatchFields & {
    readonly data: ResponseData;
    readonly items?: never;
};
```

Import from `@gqqql/execution`. [Source](src/response.ts).

### `type ExecutionResult`

Execution-phase result containing data and optional response errors.

```ts
export type ExecutionResult = {
    readonly data: ResponseData | null;
    readonly errors?: readonly ResponseError[];
    readonly extensions?: Readonly<Record<string, unknown>>;
};
```

Import from `@gqqql/execution`. [Source](src/response.ts).

### `type GraphQLResult`

Union of a request-error result and an execution result.

```ts
export type GraphQLResult = ExecutionResult | RequestError;
```

Import from `@gqqql/execution`. [Source](src/response.ts).

### `type IncrementalPatch`

incremental patch shape used by native execution and response delivery. The declared fields distinguish the supported result variants.

```ts
export type IncrementalPatch = DeferredResult | StreamedResult;
```

Import from `@gqqql/execution`. [Source](src/response.ts).

### `type IncrementalPath`

incremental path shape used by native execution and response delivery. The declared fields distinguish the supported result variants.

```ts
export type IncrementalPath = readonly (string | number)[];
```

Import from `@gqqql/execution`. [Source](src/response.ts).

### `type IncrementalPayload`

incremental payload shape used by native execution and response delivery. The declared fields distinguish the supported result variants.

```ts
export type IncrementalPayload = InitialIncrementalPayload | SubsequentIncrementalPayload;
```

Import from `@gqqql/execution`. [Source](src/response.ts).

### `type InitialIncrementalPayload`

initial incremental payload shape used by native execution and response delivery. The declared fields distinguish the supported result variants.

```ts
export type InitialIncrementalPayload = GraphQLResult & {
    readonly hasNext: true;
    readonly pending: readonly PendingResult[];
    readonly incremental?: never;
    readonly completed?: never;
};
```

Import from `@gqqql/execution`. [Source](src/response.ts).

### `type PendingResult`

pending result shape used by native execution and response delivery. The declared fields distinguish the supported result variants.

```ts
export type PendingResult = {
    readonly id: string;
    readonly path: IncrementalPath;
    readonly label?: string;
};
```

Import from `@gqqql/execution`. [Source](src/response.ts).

### `type RequestError`

Request-phase result: errors are present and `data` is absent.

```ts
export type RequestError = {
    readonly data?: never;
    readonly errors: readonly ResponseError[];
    readonly extensions?: Readonly<Record<string, unknown>>;
};
```

Import from `@gqqql/execution`. [Source](src/response.ts).

### `type ResponseData`

Readonly GraphQL response data record; result types separately permit null for the complete data value.

```ts
export type ResponseData = Readonly<Record<string, unknown>>;
```

Import from `@gqqql/execution`. [Source](src/response.ts).

### `type StreamedResult`

streamed result shape used by native execution and response delivery. The declared fields distinguish the supported result variants.

```ts
export type StreamedResult = PatchFields & {
    readonly items: readonly unknown[];
    readonly data?: never;
};
```

Import from `@gqqql/execution`. [Source](src/response.ts).

### `type SubsequentIncrementalPayload`

subsequent incremental payload shape used by native execution and response delivery. The declared fields distinguish the supported result variants.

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

Import from `@gqqql/execution`. [Source](src/response.ts).

### `interface ExecutionRequest`

Execution input: native schema and document, optional operation selection and variables, root value, scalar hooks, validation settings and inherited resolver configuration.

```ts
export interface ExecutionRequest<Context = unknown> extends ResolverOptions<Context> {
    readonly schema: Schema;
    readonly document: ValidationDocument;
    readonly operationName?: string | null;
    readonly variables?: ValueMap;
    readonly root?: unknown;
    readonly scalars?: ReadonlyMap<string, ScalarHooks>;
    readonly validate?: boolean | ValidationOptions;
    readonly subscribeResolvers?: ResolverRegistry<FieldResolver<Context>>;
    readonly fallbackSubscribeResolver?: FieldResolver<Context>;
}
```

- `schema`: Schema metadata used by this operation.
- `document`: Parsed operation document.
- `operationName`: Optional named-operation selector.
- `variables`: Coerced native variable values.
- `root`: Root parent value supplied to execution.
- `scalars`: Custom scalar coercion hooks indexed by scalar name.
- `validate`: Standalone execution validation mode or options.
- `subscribeResolvers`: Subscription source resolvers indexed by coordinate.
- `fallbackSubscribeResolver`: Fallback subscription source resolver.

Import from `@gqqql/execution`. [Source](src/index.ts).

### `type IncrementalExecutionResult`

An ordinary result or async iterator of incremental response payloads.

```ts
export type IncrementalExecutionResult = GraphQLResult | AsyncIterableIterator<IncrementalPayload>;
```

Import from `@gqqql/execution`. [Source](src/index.ts).

### `type SubscriptionResult`

An async iterator of execution results, or a request-error result.

```ts
export type SubscriptionResult = AsyncIterableIterator<ExecutionResult> | RequestError;
```

Import from `@gqqql/execution`. [Source](src/index.ts).
