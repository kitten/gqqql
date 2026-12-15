# @gqqql/execution

Execute GraphQL queries, mutations and subscriptions against a native gqqql
schema and parsed document. Use this package when your host owns transport,
validation policy and response serialization; use `@gqqql/runtime/runner` for HTTP.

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
Treat parsed and caller-supplied documents as readonly. Supply a new document
when definitions change. Eligible parser-owned documents share structural plans by identity.
Keep structural copies request-local.
Request values, dynamic plans and completion state remain request-local.
The default profile accepts synchronous list iterables. An incremental
profile also accepts async lists, including in subscription events.
`execute` completes these inline even when the operation has no delivery directives.

Set `request.validate` to validate before `execute`. The executor also checks
standard validation before sharing a structural plan. `executeIncrementally`
requires the incremental profile and validates by default.
`subscribe` streams ordinary results. Native runner security
limits and error masking belong to `@gqqql/runtime/runner`. Use the runner
to enforce pagination and bulk-ID policies. Standalone `execute` does
not apply schema field policies.

The contracts are recorded in [LLP 0009](https://github.com/kitten/gqqql/blob/main/llp/0009-execution.guide.md),
[LLP 0010](https://github.com/kitten/gqqql/blob/main/llp/0010-incremental-delivery.guide.md) and
[LLP 0018](https://github.com/kitten/gqqql/blob/main/llp/0018-runner-security.guide.md).

## API Reference

Phase functions and request/result types come from `@gqqql/execution`.
Deadline helpers below, `executeValidated`, and `ExecutionIntegrationOptions`
come from `@gqqql/execution/internal`; integration symbol keys and option types
have one owner there.

Declarations and supporting aliases are available through the
[source entrypoint](https://github.com/kitten/gqqql/blob/main/packages/execution/src/index.ts).

### `execute<Context>(request: ExecutionRequest<Context>): PromiseOrValue<GraphQLResult>`

Runs the selected query or mutation. Returns a result immediately for synchronous work or a promise-like result for asynchronous work. Request failures omit `data`; field failures retain the GraphQL response path. Set `request.validate` to validate before execution.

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

### `subscribe<Context>(request: ExecutionRequest<Context>): PromiseOrValue<SubscriptionResult>`

Creates the subscription source and maps each source event to an execution result. Returns an async iterator on success or a request-error result when source preparation fails.

### `getOperation(document: ValidationDocument, operationName?: string | null): Operation`

Selects the named operation, or the sole operation when no name is supplied. Throws a request problem for an invalid selection.

- `operationName`: Optional operation name; null/undefined selects the sole operation.

### `isRequestProblem(error: unknown): error is RequestProblem`

Checks the native request-problem marker without converting or throwing the supplied value.

### `plan(schema: Schema, document: ValidationDocument, operationName?: string | null): OperationPlan`

Selects an operation and constructs its native field-selection plan. This does not execute resolvers.

- `operationName`: Optional operation name; null/undefined selects the sole operation.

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

- `operation`: Selected query, mutation or subscription operation.
- `rootType`: Schema object type for the selected operation.
- `fragments`: Named fragment definitions or prepared fragment records.
- `scopes`: Compiled selection-scope index.
- `hasFragmentArguments`: Whether the operation contains fragment arguments.
- `bindings`: Fragment argument binding state.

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
    wait<T>(work: PromiseOrValue<T>, discard?: (value: T) => void): PromiseOrValue<T>;
}
```

- Constructor `parent`: Parent cancellation signal.
- Constructor `end`: Absolute deadline on the `performance.now()` clock.
- `signal`: Cancellation signal for active work.
- `activeSignal`: Returns the composed signal if already created.
- `expired`: Checks elapsed monotonic time or the timeout signal reason.
- `expire`: Aborts the active deadline signal with the timeout marker.
- `watch`: Arms deadline monitoring and returns the composed abort signal.
- `stop`: Clears the armed deadline timer.
- `wait`: Returns immediate work or observes pending work with deadline/cancellation checks. Supply `discard` to release a value that arrives too late.

### `deadlineError`

Readonly response error template for operation timeout, with message `The GraphQL operation deadline was exceeded.` and extension code `OPERATION_TIMEOUT`.

```ts
export declare const deadlineError: ResponseError;
```

### `deadlineExceeded`

Unique cancellation reason used when an operation deadline expires.

```ts
export declare const deadlineExceeded: unique symbol;
```

### `inputDeadlineExceeded`

Unique marker for deadline expiry while preparing operation inputs.

```ts
export declare const inputDeadlineExceeded: unique symbol;
```

### `operationDeadline`

Global symbol key used by native runner/executor integration to pass an absolute deadline or deadline scope.

```ts
export declare const operationDeadline: unique symbol;
```

### `fieldFailure(cause: unknown): FieldFailure`

Wraps a cause as a field-failure value, including failures returned in a batch result. The executor formats the cause at the affected response path.

- `cause`: Original thrown value or field failure cause.

### `lazy(loader, key, select?)`

Return a lazy value from a resolver. Pass a batch function or a handle from
`createLoader({ batch, cacheKey?, cache? })`. A handle also exposes
`load(key, select?)`. The optional selector receives the resolved value.

### Resolver types

Use the [resolver declarations](https://github.com/kitten/gqqql/blob/main/packages/execution/src/resolvers.ts) for the generic signatures.
`FieldResolver` and `PlainFieldResolver` take type parameters in the order
`Parent, TArgs, Context, Result`. The order for `BatchResolver` is
`Context, TArgs, Parent, Result`. A `ResolverRegistry<T>` maps coordinates to callbacks.
A `PlainFieldResolver` receives the parent, coerced arguments and context.
A `FieldResolver` also receives the field view. A `BatchResolver` receives the
field view, ordered parents and context. Return one result or `FieldFailure`
per parent. An `AbstractResolver` selects the concrete object type name.

### Loader types

A `Loader` receives ordered keys, context and an abort signal. Return one value
or `FieldFailure` per key. Use `orderResults` to align unordered results.
Pass `LoaderOptions` to `createLoader` to obtain a `LoaderHandle`. A
`LoaderSource` accepts either a batch function or a handle. Create `LazyValue`
records through `lazy` or the handle's `load` method.
See the [loader declarations](https://github.com/kitten/gqqql/blob/main/packages/execution/src/resolver-values.ts) for signatures.

### `type PromiseOrValue`

A synchronous value or promise-like value of the same type.

```ts
export type PromiseOrValue<T> = T | PromiseLike<T>;
```

### `interface ResolverField`

Rich native field view containing argument, schema and response metadata, lazily exposed path and cancellation access.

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

- `args`: Coerced argument values or argument definitions as indicated by the declared type.
- `signal`: Cancellation signal for active work.
- `path`: Materializes this field’s response path, optionally at a batch index.
- `signalAt`: Returns the cancellation signal for the requested batch position.

### `interface ResolverOptions`

Resolver registries and fallback hooks, plus execution context and cancellation signal. Plain, rich, batched and abstract-type resolvers are separate registries.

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

- `context`: Opaque context passed to native resolvers.
- `resolvers`: Rich field resolvers indexed by schema coordinate.
- `plainResolvers`: Plain three-argument field resolvers indexed by coordinate.
- `fallbackResolver`: Fallback rich field resolver for fields without a coordinate-specific hook.
- `batchResolvers`: Batch field resolvers indexed by coordinate.
- `objectLoaders`: Loaders and key predicates indexed by object type name.
- `abstractResolvers`: Resolvers indexed by interface or union type name.
- `signal`: Cancellation signal for active work.

### `type ResponsePath`

Response path as a readonly sequence of response names and list indices.

```ts
export type ResponsePath = readonly (string | number)[];
```

### `type CompletedResult`

completed result shape used by native execution and response delivery. The declared fields distinguish the supported result variants.

```ts
export type CompletedResult = {
    readonly id: string;
    readonly errors?: readonly ResponseError[];
};
```

### `type DeferredResult`

deferred result shape used by native execution and response delivery. The declared fields distinguish the supported result variants.

```ts
export type DeferredResult = PatchFields & {
    readonly data: ResponseData;
    readonly items?: never;
};
```

### `type ExecutionResult`

Execution-phase result containing data and optional response errors.

```ts
export type ExecutionResult = {
    readonly data: ResponseData | null;
    readonly errors?: readonly ResponseError[];
    readonly extensions?: Readonly<Record<string, unknown>>;
};
```

### `type GraphQLResult`

Union of a request-error result and an execution result.

```ts
export type GraphQLResult = ExecutionResult | RequestError;
```

### `type IncrementalPatch`

incremental patch shape used by native execution and response delivery. The declared fields distinguish the supported result variants.

```ts
export type IncrementalPatch = DeferredResult | StreamedResult;
```

### `type IncrementalPath`

incremental path shape used by native execution and response delivery. The declared fields distinguish the supported result variants.

```ts
export type IncrementalPath = readonly (string | number)[];
```

### `type IncrementalPayload`

incremental payload shape used by native execution and response delivery. The declared fields distinguish the supported result variants.

```ts
export type IncrementalPayload = InitialIncrementalPayload | SubsequentIncrementalPayload;
```

### `type InitialIncrementalPayload`

initial incremental payload shape used by native execution and response delivery. The declared fields distinguish the supported result variants.

```ts
export type InitialIncrementalPayload = ExecutionResult & {
    readonly hasNext: true;
    readonly pending: readonly PendingResult[];
    readonly incremental?: never;
    readonly completed?: never;
};
```

### `type PendingResult`

pending result shape used by native execution and response delivery. The declared fields distinguish the supported result variants.

```ts
export type PendingResult = {
    readonly id: string;
    readonly path: IncrementalPath;
    readonly label?: string;
};
```

### `type RequestError`

Request-phase result: errors are present and `data` is absent.

```ts
export type RequestError = {
    readonly data?: never;
    readonly errors: readonly ResponseError[];
    readonly extensions?: Readonly<Record<string, unknown>>;
};
```

### `type ResponseData`

Readonly GraphQL response data record; result types separately permit null for the complete data value.

```ts
export type ResponseData = Readonly<Record<string, unknown>>;
```

### `type StreamedResult`

streamed result shape used by native execution and response delivery. The declared fields distinguish the supported result variants.

```ts
export type StreamedResult = PatchFields & {
    readonly items: readonly unknown[];
    readonly data?: never;
};
```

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
    readonly subscribeResolvers?: ResolverRegistry<FieldResolver<any, any, Context>>;
    readonly fallbackSubscribeResolver?: FieldResolver<any, any, Context>;
}
```

- `operationName`: Optional named-operation selector.
- `scalars`: Custom scalar coercion hooks indexed by scalar name.
- `validate`: Standalone execution validation mode or options.
- `subscribeResolvers`: Subscription source resolvers indexed by coordinate.
- `fallbackSubscribeResolver`: Fallback subscription source resolver.

### `type IncrementalExecutionResult`

An ordinary result or async iterator of incremental response payloads.

```ts
export type IncrementalExecutionResult = GraphQLResult | AsyncIterableIterator<IncrementalPayload>;
```

### `type SubscriptionResult`

An async iterator of execution results, or a request-error result.

```ts
export type SubscriptionResult = AsyncIterableIterator<ExecutionResult> | RequestError;
```
