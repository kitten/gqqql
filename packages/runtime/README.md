# @gqqql/runtime

A feature-bound facade over gqqql's native parser, schema builders, validator,
executor and transports. Use it when an application needs one consistent
feature profile across every phase, including opt-in fragment arguments or
incremental delivery.

```sh
pnpm add @gqqql/runtime
```

```ts
import { createGraphQL } from '@gqqql/runtime';

const graphql = createGraphQL();
const schema = graphql.schemaFromSDL('type Query { hello: String! }');
const document = graphql.parse('{ hello }');
const result = await graphql.execute({
  schema,
  document,
  root: { hello: 'world' },
});
console.log(JSON.stringify(result)); // {"data":{"hello":"world"}}
```

## Implementation

Each facade binds one frozen feature profile. Schemas built through the
facade retain it; an unbound native schema is imported once per facade from
its source. An already-bound schema with different feature values causes a
`TypeError`. Equivalent profiles are accepted across module formats.

Fragment arguments and incremental delivery are disabled by default; OneOf
is enabled. The facade's ordinary `execute` inlines incremental directives
when that feature is enabled, while `executeIncrementally` exposes staged
results. Subscription execution uses a schema without incremental directives.
Native runners add the security defaults described in
[LLP 0018](../../llp/0018-runner-security.guide.md); standalone phases do not
inherit runner admission limits or masking.

See [LLP 0017](../../llp/0017-feature-profiles.guide.md) for profile semantics
and [LLP 0016](../../llp/0016-runner.guide.md) for transports.

## API Reference

All four exports below come from `@gqqql/runtime`. The facade signatures use
AST types from [`@gqqql/ast`](../ast/README.md), schema types from
[`@gqqql/schema`](../schema/README.md), validation types from
[`@gqqql/validation`](../validation/README.md), execution types from
[`@gqqql/execution`](../execution/README.md), and runner options from
[`@gqqql/runner`](../runner/README.md). `parseWithFragmentArguments`,
`parseSchema`, `createRunner` and `createWebSocketRunner` in the declaration
refer to the corresponding lower-level functions, not additional runtime
exports.

### `createGraphQL`

```ts
export declare function createGraphQL(options?: {
    readonly features?: FeatureSettings;
}): Readonly<{
    features: Readonly<{
        fragmentArguments: boolean;
        oneOf: boolean;
        incrementalDelivery: boolean;
    }>;
    parse: typeof parseWithFragmentArguments;
    parseSchema: typeof parseSchema;
    schemaFromSDL(input: string | SchemaDocument, options?: {
        readonly fieldPolicies?: Schema["fieldPolicies"];
    }): Schema;
    schemaFromConfig(config: SchemaConfig): Schema;
    schemaFromIntrospection(input: IntrospectionResult): Schema;
    extendSchema(schema: Schema, input: string | SchemaDocument): Schema;
    validateSchema(schema: Schema): readonly import("@gqqql/schema").SchemaError[];
    validate(schema: Schema, document: ValidationDocument, options?: ValidationOptions): readonly import("@gqqql/errors").ErrorRecord[];
    plan(schema: Schema, document: ValidationDocument, operationName?: string | null): import("@gqqql/execution").OperationPlan;
    execute: <Context>(request: ExecutionRequest<Context>) => import("@gqqql/execution").PromiseOrValue<import("@gqqql/execution").GraphQLResult>;
    executeIncrementally<Context>(request: ExecutionRequest<Context>): import("@gqqql/execution").PromiseOrValue<import("@gqqql/execution").IncrementalExecutionResult>;
    subscribe<Context>(request: ExecutionRequest<Context>): import("@gqqql/execution").PromiseOrValue<import("@gqqql/execution").SubscriptionResult>;
    createRunner<Context>(options: RunnerOptions<Context>): ReturnType<typeof createRunner<Context>>;
    createWebSocketRunner<Context>(options: WebSocketOptions<Context>): (socket: import("@gqqql/runner/websocket").GraphQLWebSocket, context?: Context | undefined) => import("@gqqql/runner/websocket").WebSocketConnection;
}>;
```

- `options.features`: optional fixed feature settings; omitted properties use
  the defaults listed under `FeatureSettings`.
- Returns a frozen facade. Its returned members are described below; their
  names are properties of this result, not separate package exports.

#### `features`

A frozen object containing resolved booleans for `fragmentArguments`, `oneOf`
and `incrementalDelivery`.

#### `parse(source)`

Accepts executable GraphQL source and returns a native `Document`. It selects
standard parsing or fragment-argument parsing when the facade is created.
Malformed input throws a native syntax record. See
[query parsing](../query-parser/README.md).

#### `parseSchema(source)`

Accepts nonempty SDL source and returns a native `SchemaDocument`. Parsing is
syntactic; feature-policy checks happen when building the schema. See
[SDL parsing](../schema-parser/README.md).

#### `schemaFromSDL(input, options?)`

- `input`: SDL source text or an existing `SchemaDocument`.
- `options.fieldPolicies`: optional native field policy declarations.
- Returns a schema bound to this facade's profile. Unlike the lower-level
  `schemaFromSDL`, this member also accepts source text.

#### `schemaFromConfig(config)`

- `config`: native `SchemaConfig` definitions, roots and optional policies.
- Returns an immutable profile-bound schema.

#### `schemaFromIntrospection(input)`

- `input`: `IntrospectionResult`, including its `__schema` wrapper.
- Returns an immutable profile-bound schema reconstructed from the payload.

#### `extendSchema(schema, input)`

- `schema`: existing schema compatible with this profile.
- `input`: extension source text or a `SchemaDocument`.
- Returns a new schema; the input schema remains unchanged.

#### `validateSchema(schema)`

Accepts a compatible schema and returns its schema-validation error records.
See [schema validation](../schema/README.md).

#### `validate(schema, document, options?)`

Accepts a compatible schema, native validation document and optional
`ValidationOptions`; returns native document-validation errors. See
[validation](../validation/README.md) for replacement rule lists, error caps
and scalar hooks.

#### `plan(schema, document, operationName?)`

Accepts a compatible schema and document, plus an optional operation name or
null. Returns an `OperationPlan` with the selected operation and execution
metadata. Missing/ambiguous operations, unavailable roots and disabled fragment
arguments throw native request-problem records.
See [execution planning](../execution/README.md).

#### `execute(request)`

Accepts an `ExecutionRequest<Context>` and returns a `GraphQLResult`
synchronously or by promise. With incremental delivery enabled, documents
using `@defer`/`@stream` are completed inline; documents without incremental
directives use ordinary execution. The request schema is bound or checked
before execution.

#### `executeIncrementally(request)`

Accepts an `ExecutionRequest<Context>` and returns an
`IncrementalExecutionResult` synchronously or by promise: either a normal
`GraphQLResult` or an async iterator yielding the initial payload followed by
subsequent payloads. See [execution](../execution/README.md) for the union. An incompatible schema/profile cannot
be used to enable disabled delivery features.

#### `subscribe(request)`

Accepts an `ExecutionRequest<Context>` and returns a `SubscriptionResult`
synchronously or by promise. The bound schema's incremental directives are
removed for subscription execution. Source and event errors retain the native
execution result shapes.

#### `createRunner(options)`

Accepts `RunnerOptions<Context>` with a compatible schema; returns the Fetch
handler and its decoded `runOperation` entry. All runner options, security
settings and context behavior are described in
[the runner API](../runner/README.md).

#### `createWebSocketRunner(options)`

Accepts `WebSocketOptions<Context>` with a compatible schema; returns the
socket attach function. It takes a `GraphQLWebSocket` and optional context,
then returns a `WebSocketConnection` with `receive` and `closed` methods.
See [the WebSocket entry](../runner/README.md).

[Source](src/index.ts)

### `FeatureSettings`

```ts
export interface FeatureSettings {
    readonly [fragmentArgumentsOption]?: boolean;
    readonly oneOf?: boolean;
    readonly incrementalDelivery?: boolean;
}
```

Re-exported from `@gqqql/ast`. `fragmentArgumentsOption` in this declaration
is the string constant `'fragmentArguments'` from that package.

- `fragmentArguments`: enables proposed fragment parameters/spread arguments;
  default `false`.
- `oneOf`: enables OneOf input-object semantics; default `true`. Disabling it
  selects a restricted schema profile and rejects reserved `@oneOf` use.
- `incrementalDelivery`: enables proposed `@defer`/`@stream` delivery; default
  `false`. Transport negotiation cannot enable a disabled feature.

[Source](../ast/src/features.ts)

### `markSafeError`

```ts
export declare function markSafeError<ErrorValue extends {
    readonly message: string;
}>(error: ErrorValue): ErrorValue;
```

- `error`: an application error object with a string `message`.
- Returns the same object, marked so native runner error masking can expose
  its message. A null/non-object input or non-string message throws
  `TypeError`.

Re-exported from `@gqqql/runner`; the implementation belongs to
[`@gqqql/errors`](../errors/README.md). This marks a particular error object,
not a constructor or every error with the same message.

[Source](../errors/src/index.ts)

### `RunnerSecurityPolicy`

```ts
interface DepthLimits {
  readonly maxDepth: number;
  readonly maxListDepth: number;
  readonly maxSelfReferences: number;
}

type CoordinateOverrides = Readonly<Record<string, Partial<DepthLimits>>>;
type DepthPolicy = DepthLimits & { readonly coordinateOverrides: CoordinateOverrides };

interface Limits extends ParserLimits, DepthPolicy {
  readonly maxAliasesPerOperation: number;
  readonly maxDirectivesPerDocument: number;
  readonly maxDirectivesPerLocation: number;
  readonly maxQueryRootKeys: number;
  readonly maxMutationRootKeys: number;
  readonly maxExpandedSelections: number;
  readonly maxFieldMergeComparisons: number;
  readonly maxValidationErrors: number;
  readonly maxOperationCost: number;
}

interface Deadlines {
  readonly queryMs: number;
  readonly mutationMs: number;
  readonly subscriptionEventMs: number;
}

interface HTTPPolicy {
  readonly maxBodyBytes: number;
  readonly maxRequestTargetBytes: number;
  readonly preflightHeader: string;
}

type IntrospectionMode = 'bounded' | 'manifest' | 'deny';
type IntrospectionPolicy = DepthPolicy & { readonly mode: IntrospectionMode };

export interface RunnerSecurityPolicy {
    readonly limits?: Partial<Limits>;
    readonly introspection?: Partial<IntrospectionPolicy>;
    readonly deadlines?: Partial<Deadlines>;
    readonly http?: Partial<HTTPPolicy>;
    readonly maskErrors?: boolean;
}
```

Re-exported from `@gqqql/runner`. `ParserLimits` in the supporting declaration
comes from [`@gqqql/query-parser`](../query-parser/README.md).

- `limits`: optional source/token/nesting, selection-depth, list-depth,
  self-reference, aliases/directives/root-key, expansion, comparison,
  validation-error and operation-cost ceilings, with coordinate overrides.
- `introspection`: optional `bounded`, `manifest` or `deny` mode and separate
  depth/list/self-reference budgets with coordinate overrides.
- `deadlines`: optional query, mutation and subscription-event durations in
  milliseconds.
- `http`: optional request body/target byte ceilings and preflight header name.
- `maskErrors`: whether runner errors are masked; default `true`.

Omitted properties receive runner defaults individually. Numeric settings
accept positive safe integers or `Infinity`; invalid configuration throws at
runner construction. Full defaults and trusted-document interactions are in
[the runner README](../runner/README.md) and
[LLP 0018](../../llp/0018-runner-security.guide.md).

[Source](../runner/src/security.ts)
