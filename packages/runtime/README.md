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

Each facade binds one readonly feature profile. Schemas built through the
facade retain it. Bind an owned unbound schema once per facade using its
graph, without reading the optional source. Rebuild structural inputs on
each import. An already-bound schema with different feature values causes
a `TypeError`. Equivalent profiles are accepted across module formats.

Fragment arguments and incremental delivery are disabled by default; OneOf
is enabled. With incremental delivery enabled, `execute` completes results inline
and `executeIncrementally` exposes staged results. Subscription admission
excludes incremental directives. Events still use the active delivery profile.
Native runners add the security defaults described in
[LLP 0018](https://github.com/kitten/gqqql/blob/main/llp/0018-runner-security.guide.md); standalone phases do not
inherit runner admission limits or masking.

See [LLP 0017](https://github.com/kitten/gqqql/blob/main/llp/0017-feature-profiles.guide.md) for profile semantics
and [LLP 0016](https://github.com/kitten/gqqql/blob/main/llp/0016-runner.guide.md) for transports.

## API Reference

Declarations and supporting aliases are available through the
[source entrypoint](https://github.com/kitten/gqqql/blob/main/packages/runtime/src/index.ts).

The root exports `createGraphQL`, `markSafeError`, `responseErrorCause`, and
`graphqlTransportWs`. Import `GraphQLRuntime` for the facade type and `FieldPolicy`
for a field’s admission metadata. The root also exports the runner, operation,
WebSocket and security types listed below. The facade signatures use
AST types from [`@gqqql/ast`](https://github.com/kitten/gqqql/blob/main/packages/ast/README.md), schema types from
[`@gqqql/schema`](https://github.com/kitten/gqqql/blob/main/packages/schema/README.md), validation types from
[`@gqqql/validation`](https://github.com/kitten/gqqql/blob/main/packages/validation/README.md), execution types from
[`@gqqql/execution`](https://github.com/kitten/gqqql/blob/main/packages/execution/README.md), and runner options from
[`@gqqql/runtime/runner`](#runner-and-transport-apis). `parseWithFragmentArguments`,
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
    }): SourceSchema;
    schemaFromConfig(config: SchemaConfig): SourceSchema;
    schemaFromIntrospection(input: IntrospectionResult): SourceSchema;
    extendSchema(schema: Schema, input: string | SchemaDocument): Schema;
    validateSchema(schema: Schema): readonly import("@gqqql/schema").SchemaError[];
    validate(schema: Schema, document: ValidationDocument, options?: ValidationOptions): readonly import("@gqqql/errors").ErrorRecord[];
    plan(schema: Schema, document: ValidationDocument, operationName?: string | null): import("@gqqql/execution").OperationPlan;
    execute: <Context>(request: ExecutionRequest<Context>) => import("@gqqql/execution").PromiseOrValue<import("@gqqql/execution").GraphQLResult>;
    executeIncrementally<Context>(request: ExecutionRequest<Context>): import("@gqqql/execution").PromiseOrValue<import("@gqqql/execution").IncrementalExecutionResult>;
    subscribe<Context>(request: ExecutionRequest<Context>): import("@gqqql/execution").PromiseOrValue<import("@gqqql/execution").SubscriptionResult>;
    createRunner<Context>(options: RunnerOptions<Context>): Runner<Context>;
    createWebSocketRunner<Context>(options: WebSocketOptions<Context>): ReturnType<typeof createWebSocketRunner<Context>>;
}>;
```

- `options.features`: optional fixed feature settings; omitted properties use
  the defaults listed under `FeatureSettings`.
- Returns a readonly facade. Its returned members are described below; their
  names are properties of this result, not separate package exports.

#### `features`

A readonly object containing resolved booleans for `fragmentArguments`, `oneOf`
and `incrementalDelivery`.

#### `parse(source)`

Accepts executable GraphQL source and returns a native `Document`. It selects
standard parsing or fragment-argument parsing when the facade is created.
Malformed input throws a native syntax record. See
[query parsing](https://github.com/kitten/gqqql/blob/main/packages/query-parser/README.md).

#### `parseSchema(source)`

Accepts nonempty SDL source and returns a native `SchemaDocument`. Parsing is
syntactic; feature-policy checks happen when building the schema. See
[SDL parsing](https://github.com/kitten/gqqql/blob/main/packages/schema-parser/README.md).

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
See [schema validation](https://github.com/kitten/gqqql/blob/main/packages/schema/README.md).

#### `validate(schema, document, options?)`

Accepts a compatible schema, native validation document and optional
`ValidationOptions`; returns native document-validation errors. See
[validation](https://github.com/kitten/gqqql/blob/main/packages/validation/README.md) for replacement rule lists, error caps
and scalar hooks.

#### `plan(schema, document, operationName?)`

Accepts a compatible schema and document, plus an optional operation name or
null. Returns an `OperationPlan` with the selected operation and execution
metadata. Missing/ambiguous operations, unavailable roots and disabled fragment
arguments throw native request-problem records.
See [execution planning](https://github.com/kitten/gqqql/blob/main/packages/execution/README.md).

#### `execute(request)`

Accepts an `ExecutionRequest<Context>` and returns a `GraphQLResult`
synchronously or by promise. The facade checks or binds the schema before
execution. With incremental delivery enabled, every request uses inline
completion and accepts async lists, even without `@defer` or `@stream`.

#### `executeIncrementally(request)`

Accepts an `ExecutionRequest<Context>` and returns an
`IncrementalExecutionResult` synchronously or by promise: either a normal
`GraphQLResult` or an async iterator yielding the initial payload followed by
subsequent payloads. See [execution](https://github.com/kitten/gqqql/blob/main/packages/execution/README.md) for the union. An incompatible schema/profile cannot
be used to enable disabled delivery features.

#### `subscribe(request)`

Accepts an `ExecutionRequest<Context>` and returns a `SubscriptionResult`
synchronously or by promise. Subscription documents cannot use
incremental directives. The enabled profile accepts async lists in events. Source and event errors retain the native
execution result shapes.

#### `createRunner(options)`

Accepts `RunnerOptions<Context>` with a compatible schema; returns the Fetch
handler and its decoded `runOperation` entry. All runner options, security
settings and context behavior are described in
[the runner API](#runner-and-transport-apis).

#### `createWebSocketRunner(options)`

Accepts `WebSocketOptions<Context>` with a compatible schema; returns the
socket attach function. It takes a `GraphQLWebSocket` and connection context,
then returns a `WebSocketConnection` with `receive` and `closed` methods.
See [the WebSocket entry](#runner-and-transport-apis).

### `FeatureSettings`

```ts
export type { FeatureSettings } from '@gqqql/ast';
```

Re-exported from [`@gqqql/ast`](https://github.com/kitten/gqqql/blob/main/packages/ast/README.md).

### `markSafeError`

```ts
export { markSafeError } from '@gqqql/errors';
```

Re-exported from [`@gqqql/errors`](https://github.com/kitten/gqqql/blob/main/packages/errors/README.md).

### `RunnerSecurityPolicy`

```ts
export type { RunnerSecurityPolicy } from '@gqqql/runtime/runner';
```

Re-exported from [`@gqqql/runtime/runner`](#runner-and-transport-apis).

## Runner and transport APIs

Serve a native GraphQL schema through Fetch, Node HTTP or WebSockets. The runner
combines parsing, validation, execution, response encoding and request policy;
use the individual phase packages for a custom host pipeline.

```sh
pnpm add @gqqql/runtime @gqqql/schema @gqqql/schema-parser
```

```ts
import { createRunner } from '@gqqql/runtime/runner';
import { schemaFromSDL } from '@gqqql/schema';
import { parseSchema } from '@gqqql/schema-parser';

const schema = schemaFromSDL(parseSchema('type Query { hello: String! }'));
const handle = createRunner({ schema, root: { hello: 'Hello!' } });
const response = await handle(new Request('https://example.test/graphql', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ query: '{ hello }' }),
}));
console.log(await response.json()); // { data: { hello: 'Hello!' } }
console.log(await handle.runOperation({ query: '{ hello }' }, { context: undefined }));
```

## Implementation

Fetch and Node adapters share admission and encoding. The default runner owns
an exact-source FIFO of up to 256 documents and 8 MiB of UTF-8 source.
Treat all returned nodes as readonly. The runner freezes the first admitted
parse only in development. Hits preserve insertion order.
Eligible documents can reuse validation and structural plans. Transport streams honor cancellation and backpressure.
Native security defaults bound input and document work, introspection and
execution time, and mask errors. The standalone subscription encoder also masks unexpected failures. Feature selection belongs to a profile-bound schema created
through [`@gqqql/runtime`](https://github.com/kitten/gqqql/blob/main/packages/runtime/README.md).

The governing contracts are [LLP 0016](https://github.com/kitten/gqqql/blob/main/llp/0016-runner.guide.md),
[LLP 0018](https://github.com/kitten/gqqql/blob/main/llp/0018-runner-security.guide.md) and
[trusted documents](https://github.com/kitten/gqqql/blob/main/llp/0015-trusted-documents.guide.md).
GET and HEAD require a nonempty `GraphQL-Require-Preflight` header by default;
POST accepts UTF-8 JSON. Mutations over GET/HEAD return 405. Subscriptions
negotiate explicit `text/event-stream`; enabled incremental queries also
support explicit multipart/SSE or inline JSON delivery. The host supplies
routing, CORS, authentication and WebSocket upgrade/origin checks.

## API Reference

The table below identifies public import paths. Supporting aliases are defined
in the [source entrypoint](https://github.com/kitten/gqqql/blob/main/packages/runtime/src/index.ts) and its re-exported modules.

| Import | Exports |
|---|---|
| `@gqqql/runtime/runner` | `createRunner`, `RunnerOptions`, `Runner`, `OperationResult`, `OperationContext`, `OperationPhase`, `RunnerPhase`, `FetchHandler`, `RunnerSecurityPolicy`, `markSafeError` |
| `@gqqql/runtime/node` | `createNodeHandler` |
| `@gqqql/runtime/response` | `serialize`, `httpStatus`, `mediaType`, `negotiateMediaType`, `MediaOffer`, `GraphQLMediaType`, `encodeMultipart`, `encodeIncrementalEventStream`, `encodeSubscriptionEventStream` |
| `@gqqql/runtime/websocket` | `createWebSocketRunner`, `graphqlTransportWs`, `GraphQLWebSocket`, `WebSocketOptions`, `WebSocketConnection`, `RunnerSecurityPolicy`, `markSafeError` |

`ExecutionRequest`, `GraphQLResult`, `IncrementalPayload` and `PromiseOrValue`
come from [`@gqqql/execution`](https://github.com/kitten/gqqql/blob/main/packages/execution/README.md); `Document` and `Operation`
from [`@gqqql/ast`](https://github.com/kitten/gqqql/blob/main/packages/ast/README.md), and `ValidationRule` from
[`@gqqql/validation`](https://github.com/kitten/gqqql/blob/main/packages/validation/README.md).

### `createRunner<Context = unknown>(options: RunnerOptions<Context>): Runner<Context>`

- `options`: schema, execution bindings and runner configuration described by `RunnerOptions`.
- Returns an async Fetch handler with `runOperation(parsedBody, host)` for already-decoded envelopes.
- `parsedBody`: ordinary `{ query, operationName?, variables?, extensions? }` input, or `{ documentId, ... }` for a trusted registry.
- `ready`: await this promise at startup to catch trusted-document digest failures. A failed check blocks the whole registry. HTTP returns a generic 500 and decoded calls reject.
- `host.context`: required when the context type excludes `undefined`; `host.signal`: optional cancellation signal.
- `runOperation` takes an `OperationContext<Context>` host and returns a promise of `OperationResult` with the selected operation when known, the GraphQL result and an `OperationPhase` of `request`, `parse`, `operation`, `validation`, `input` or `execution`. Incremental results are inlined; decoded subscriptions return an operation error.
- Runner construction checks the schema as described below. Invalid policies and registries still throw. Unexpected decoded execution or formatter failures reject the promise. Fetch transport failures are encoded as HTTP responses.

HTTP JSON defaults to `application/graphql-response+json`. Absent `Accept`
selects modern JSON; unsupported negotiation returns 406. HEAD suppresses the
body after processing a query. The formatter runs before masking and serialization.

HTTP and WebSocket runners check the active schema by default, including
incremental directive definitions and extensions. A schema proven by the
code-first builder already satisfies this check, even with `validateSchema: true`.
A structural copy loses that proof.

Set `validateSchema: false` only when CI validates the deployed schema and
profile. Skipping startup validation leaves any collected schema errors
unreported. It grants no proof for later use. Parsing, construction, feature
binding, policy checks and trusted registration can still throw.

The `createGraphQL()` facade forwards this option through both runner factories.
`createRunner` itself returns the Fetch handler; there is no separate
`createFetchHandler` export. `createNodeHandler(handle)` and `runOperation`
use the constructed runner and take no schema-validation option. Standalone
phase and response helpers do not construct runners.

### `type RunnerPhase`

```ts
export type RunnerPhase = 'parse' | 'validate' | 'plan' | 'execute' | 'serialize';
```

The `onPhase` callback labels parse, validate, plan, execute and serialize durations. Plan measures operation selection. Execute includes schedule construction or recipe binding. Streaming timings cover setup/initial delivery, not the full consumer-driven stream.

### `type FetchHandler`

```ts
export type FetchHandler = (request: Request) => Promise<Response>;
```

- `request`: a Fetch `Request` with URL, headers, body and disconnect signal.
- Returns a promise for a Fetch `Response`. This type describes the callable Fetch entry; `createRunner` additionally exposes `runOperation`.

### `interface RunnerSecurityPolicy`

```ts
export interface RunnerSecurityPolicy {
    readonly limits?: Partial<Limits>;
    readonly introspection?: Partial<IntrospectionPolicy>;
    readonly deadlines?: Partial<Deadlines>;
    readonly http?: Partial<HTTPPolicy>;
    readonly maskErrors?: boolean;
}
```

All groups are optional and omitted fields retain defaults. Numeric settings accept positive safe integers or `Infinity`. Set a deadline to
`0` to disable it. In `limits`, zero forbids aliases, directives or coordinate
re-entry for the corresponding setting. Other zero values, invalid numbers and
unknown settings fail construction.

- `limits`: parser and operation work limits listed below.
- `introspection`: `mode` (`'bounded'` for open text, `'manifest'` for trusted IDs, or explicit `'deny'`) and depth/list/recurrence overrides. Denial still allows `__typename`.
- `deadlines`: `queryMs` (15,000), `mutationMs` (60,000), `subscriptionEventMs` (15,000 separately for input policy preparation and each event).
- `http`: `maxBodyBytes` (1,048,576), `maxRequestTargetBytes` (8,192 encoded bytes), `preflightHeader` (`'GraphQL-Require-Preflight'`). The header name is checked at construction.
- `maskErrors`: defaults to `true`; unexpected resolver failures become `INTERNAL_SERVER_ERROR`. Safe-error markers preserve application messages. Admission errors retain their structured codes.

The exported supporting policy types have these fields:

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
  readonly maxIncrementalLabelCodeUnits: number;
  readonly maxQueryRootKeys: number;
  readonly maxMutationRootKeys: number;
  readonly maxExpandedSelections: number;
  readonly maxFieldMergeComparisons: number;
  readonly maxVariableListDepth: number;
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
```

`ParserLimits` comes from [`@gqqql/query-parser`](https://github.com/kitten/gqqql/blob/main/packages/query-parser/README.md).

| `limits` field | Default / measure |
|---|---|
| `maxSourceCodeUnits` | 262,144 UTF-16 code units |
| `maxTokens` | 5,000 significant tokens |
| `maxNameCodeUnits` | 256 UTF-16 code units in one name, including an alias |
| `maxSyntaxNesting` | 128 active grammar constructs. The bounded parser caps this at 256 even for trusted documents and `Infinity`. |
| `maxDepth` | 12 fields |
| `maxListDepth` | 4 list wrappers |
| `maxSelfReferences` | 1 coordinate re-entry, rejecting the third occurrence of the same field coordinate along a path |
| `coordinateOverrides` | Field-coordinate keys overriding depth/list/recurrence limits |
| `maxAliasesPerOperation` | 30 expanded aliases |
| `maxDirectivesPerDocument` | 50 AST directive occurrences |
| `maxDirectivesPerLocation` | 8 at one attachment site |
| `maxIncrementalLabelCodeUnits` | 256 UTF-16 code units in one `@defer`/`@stream` label; incremental profile only |
| `maxQueryRootKeys` | 50 distinct response keys |
| `maxMutationRootKeys` | 10 distinct response keys |
| `maxExpandedSelections` | 100,000 per operation |
| `maxFieldMergeComparisons` | 100,000 per document |
| `maxVariableListDepth` | Deepest list nesting of any schema input position, at least 1; list wrappers per variable definition |
| `maxValidationErrors` | 20 returned errors |
| `maxOperationCost` | `Infinity`; weighted field/list work |

`maxVariableListDepth` is derived from the schema's field arguments, input
object fields and directive arguments. Variables used directly at schema-defined
positions fit this default. Set a higher value for deeper lists inside custom
scalar literals, including values forwarded through fragment arguments.

Bounded introspection defaults to depth 15, list depth 3, recurrence 2 and
`__Type.ofType` recurrence 9. Trusted registries skip open-text demand ceilings
but retain transport limits, deadlines, masking and field-input policies.
Schema pagination, bulk-ID and cost metadata is documented by
[`@gqqql/schema`](https://github.com/kitten/gqqql/blob/main/packages/schema/README.md).

### `markSafeError(error, extensions?)`

```ts
export { markSafeError } from '@gqqql/errors';
```

Re-exported from [`@gqqql/errors`](https://github.com/kitten/gqqql/blob/main/packages/errors/README.md).

Request cancellation and deadlines take precedence over context errors.
If `context(request)` throws the request's abort reason, the runner skips
formatting even when the reason is marked safe. For ordinary context failures,
the formatter sees `phase: 'request'`, an undefined `host.context`, and
the original exception through `responseErrorCause(result.errors[0])`.
For example, throw `markSafeError(new Error('Sign in.'), { code: 'SIGN_IN' })`
to share a message and selected extensions with the client.

Masking runs after `formatResult`. A clone such as `{ ...error }` loses the
original error's identity. Wrap each replacement in `markSafeError` to expose
its message and safe extensions. Keep the original error when no change is needed.

### `RunnerOptions<Context>`

Supply the schema and execution bindings from `ExecutionRequest`. A scalar
registry must be a `Map`, treated as readonly for the runner’s lifetime.

- `validateSchema`: defaults to `true`. Builder proofs skip the startup pass. Set `false` only for schemas and profiles validated in CI. Request validation, security and trusted-document registration remain enabled.
- `context`: sync or async Fetch context factory, required when `Context` excludes `undefined`. Decoded callers provide context directly. It can also run for GraphQL errors that need formatting.
- `trustedDocuments`: construction-time ID-to-source registry. Registered documents are admitted before serving; requests use `documentId` instead of query text. `sha256:` IDs verify exact UTF-8 source digests.
- `parseCache`: use the default FIFO, supply synchronous `get(key)` and `set(key, document)` methods, or set `false` to disable. Return `undefined` on a miss. Dedicate a supplied cache to one runner because each document carries its runner’s security identity. You own its size bound and eviction. Trusted registries ignore supplied caches. The default FIFO bypasses individual sources larger than 8 MiB without evicting other entries. Parser limits still apply. Cache keys include the effective feature profile and exact source. The runner checks source and policy proof before reuse.
- `onPhase`: phase name and elapsed milliseconds.
- `additionalRules`: readonly static checks that share the standard walk and may see invalid fields.
  Successful checks are reused by function identity on admitted documents.
  Keep request-dependent authorization outside these rules.
- `formatResult`: synchronous result replacement using operation phase/result and host context/signal. Formatting applies to decoded, Fetch and Node results, including applicable stream results, before default masking.
- `security`: optional construction-time policy.

### `createNodeHandler(handle)`

- `handle`: a Fetch-style handler returning a `Response` synchronously or asynchronously.
- Pass the returned listener to either `http.createServer` or `http2.createServer`.
- Handle OPTIONS and CORS in the host. Mount the handler before `express.json()` or any middleware that consumes the request body. The runner reads POST parameters before calling `context(request)`, so the context factory sees a consumed body.
- Wrapping the Fetch handler in middleware loses the Node fast path.
- An exact `createRunner` handler uses the shared native transport path; custom wrappers receive real Fetch objects. Response streaming observes write backpressure and disconnect cancellation. Node-specific imports stay in this subpath.

### `serialize(result: GraphQLResult): string`

- `result`: a native GraphQL result.
- Returns `JSON.stringify(result)`. Serialization errors, including unsupported output values, propagate. This helper does not mask or otherwise alter the result.

### `httpStatus(result: GraphQLResult, requestErrorStatus?: 400 | 422): number`

- `result`: a GraphQL result.
- `requestErrorStatus`: optional 400 or 422, default 422, used when the result has no own `data` property.
- Returns 294 for data with nonempty errors, or 200 for data without errors. Negotiation/method/transport failures are handled separately by the adapters.

### `mediaType(accept?: string): GraphQLMediaType | null`

- `accept`: optional HTTP `Accept` value.
- Returns the negotiated modern or legacy GraphQL JSON media type, or `null` when neither is acceptable. Absent input defaults to modern JSON. UTF-8 charset parameters participate in matching.

### `negotiateMediaType<T extends string>(accept: string | undefined, offers: readonly MediaOffer<T>[]): T | null`

- `accept`: header value or `undefined`.
- `offers`: server-ordered candidate media types with optional parameters and explicit-selection flags.
- Returns the selected offered media-type value, preserving its literal type, or `null`. Selection accounts for quality, specificity, parameters and server order. Explicit offers need a positive exact type/subtype range.

### `interface MediaOffer`

```ts
export interface MediaOffer<T extends string> {
    readonly mediaType: T;
    readonly parameters?: Readonly<Record<string, string>>;
    readonly explicit?: boolean;
}
```

- `mediaType`: offered type/subtype string.
- `parameters`: offered media parameters such as `charset` or multipart `boundary`.
- `explicit`: when true, wildcard ranges alone do not select this offer.

### `encodeSubscriptionEventStream(results: AsyncIterable<GraphQLResult>)`

Returns an async iterator of UTF-8 SSE chunks with named `next` and `complete`
events. Unexpected native errors and source exceptions are masked. Returning
the iterator cancels the source, including a pending read.

### `encodeIncrementalEventStream(payloads: AsyncIterable<IncrementalPayload>)`

- Returns UTF-8 data-only SSE chunks (`data: <JSON>\n\n`) as an async iterator. It ends when the source ends; the subscription transport adds named `next`/`complete` events separately. Returning the iterator cancels the source, including a pending read.
- The standalone helper preserves error messages; runner masking happens at its own boundary.

### `encodeMultipart(payloads: AsyncIterable<GraphQLResult | IncrementalPayload>, boundary?: string): AsyncIterableIterator<Uint8Array<ArrayBuffer>>`

- `boundary`: MIME boundary, default `'-'`; invalid values throw when iterating.
- Returns UTF-8 multipart chunks with JSON parts and closing framing. Terminal payloads end delivery; returning the iterator cancels its source. The helper does not apply runner masking.

### `type GraphQLMediaType`

```ts
export type GraphQLMediaType = 'application/graphql-response+json' | 'application/json';
```

The union of `'application/graphql-response+json'` and `'application/json'`.

### `createWebSocketRunner<Context = unknown>(options: WebSocketOptions<Context>)`

- `options`: schema, execution bindings and connection/admission configuration.
- Returns `attach(socket, context)`. The context argument is required when `Context` excludes `undefined`, even with an initialization hook.
- The attach function returns `receive`/`closed` methods. The host negotiates the protocol, performs access/origin checks and forwards decoded text frames. The adapter handles initialization, ping/pong, operation IDs, results and cancellation.
- Promise-returning `send` delays further result pulling until settlement; the adapter closes on protocol/send failures and cancels live operations on disconnect.

### `graphqlTransportWs`

```ts
export declare const graphqlTransportWs = "graphql-transport-ws";
```

The exact subprotocol identifier for host WebSocket negotiation: `'graphql-transport-ws'`.

### `interface GraphQLWebSocket`

```ts
export interface GraphQLWebSocket {
    readonly protocol: string;
    send(text: string): void | Promise<void>;
    close(code: number, reason: string): void;
}
```

- `protocol`: negotiated subprotocol string, compared with `graphqlTransportWs`.
- `send(text)`: write encoded JSON text; a returned promise represents transport backpressure.
- `close(code, reason)`: host socket close operation. The adapter supplies protocol/error codes and short reasons.

### `WebSocketOptions<Context>`

Inherits the execution bindings, `parseCache` and `onPhase` from `RunnerOptions`.
WebSocket timing includes serialization of outgoing result frames.

- `onConnectionInit(payload)`: returns the connection context synchronously or asynchronously. The payload can be an object, `null` or `undefined`. The returned context replaces the attach value before acknowledgement. Throwing or rejecting closes the socket with 4403 Forbidden.
- `validateSchema`: defaults to `true`, with the same startup-only scope as `RunnerOptions.validateSchema`.
- `connectionInitWaitTimeout`: milliseconds to wait for `connection_init`, default 3,000. Zero disables the timer; finite values from 0 to 2,147,483,647 are accepted.
- `security`: shared operation policy; HTTP-only body/header checks do not apply to WebSocket frames.
- `trustedDocuments`: optional construction-time ID registry, used by subscribe envelopes instead of query text.
- `additionalRules`: readonly static checks with the same completion rules as the HTTP runner.

The host owns
WebSocket frame/connection quotas; this options type has no HTTP context factory
or result formatter.

### `interface WebSocketConnection`

```ts
export interface WebSocketConnection {
    receive(message: string): Promise<void>;
    closed(): void;
}
```

- `receive(message)`: consume a decoded text frame; returns a promise for message handling. Operation delivery can continue after it resolves.
- `closed()`: notify disconnect; cancels live operations and initialization timers. Repeated calls are harmless.
