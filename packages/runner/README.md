# @gqqql/runner

Serve a native GraphQL schema through Fetch, Node HTTP or WebSockets. The runner
combines parsing, validation, execution, response encoding and request policy;
use the individual phase packages for a custom host pipeline.

```sh
pnpm add @gqqql/runner @gqqql/schema @gqqql/schema-parser
```

```ts
import { createRunner } from '@gqqql/runner';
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
a bounded exact-source parse FIFO; eligible documents can reuse validation
and structural plans. Transport streams honor cancellation and backpressure.
Native security defaults bound input and document work, introspection and
execution time, and mask errors. Standalone response encoders do not apply
runner masking. Feature selection belongs to a profile-bound schema created
through [`@gqqql/runtime`](../runtime/README.md).

The governing contracts are [LLP 0016](../../llp/0016-runner.guide.md),
[LLP 0018](../../llp/0018-runner-security.guide.md) and
[trusted documents](../../llp/0015-trusted-documents.guide.md).
GET and HEAD require a nonempty `GraphQL-Require-Preflight` header by default;
POST accepts UTF-8 JSON. Mutations over GET/HEAD return 405. Subscriptions
negotiate explicit `text/event-stream`; enabled incremental queries also
support explicit multipart/SSE or inline JSON delivery. The host supplies
routing, CORS, authentication and WebSocket upgrade/origin checks.

## API Reference

| Import | Exports |
|---|---|
| `@gqqql/runner` | `createRunner`, `RunnerOptions`, `RunnerPhase`, `FetchHandler`, `RunnerSecurityPolicy`, `markSafeError` |
| `@gqqql/runner/node` | `createNodeHandler` |
| `@gqqql/runner/response` | `serialize`, `httpStatus`, `mediaType`, `negotiateMediaType`, `MediaOffer`, `GraphQLMediaType`, `encodeMultipart`, `encodeEventStream` |
| `@gqqql/runner/websocket` | `createWebSocketRunner`, `graphqlTransportWs`, `GraphQLWebSocket`, `WebSocketOptions`, `WebSocketConnection`, `RunnerSecurityPolicy`, `markSafeError` |

`ExecutionRequest`, `GraphQLResult`, `IncrementalPayload` and `PromiseOrValue`
come from [`@gqqql/execution`](../execution/README.md); `Document` and `Operation`
from [`@gqqql/ast`](../ast/README.md), and `ValidationRule` from
[`@gqqql/validation`](../validation/README.md). `RequestListener` is Node's
`node:http` type. The following signature-supporting types are not separately
exported:

```ts
type OperationPhase = 'request' | 'parse' | 'operation' | 'validation' | 'input' | 'execution';
interface OperationContext<Context> {
  readonly context: Context;
  readonly signal?: AbortSignal;
}
interface OperationResult {
  readonly phase: OperationPhase;
  readonly operation?: Operation;
  readonly result: GraphQLResult;
}
type Chunk = Uint8Array<ArrayBuffer>;
const graphqlJSON = 'application/graphql-response+json';
const legacyJSON = 'application/json';
```

### `createRunner<Context = unknown>(options: RunnerOptions<Context>): FetchHandler & { readonly runOperation: (parsedBody: unknown, host: OperationContext<Context>) => Promise<OperationResult>; }`

Import: `@gqqql/runner`.

```ts
export declare function createRunner<Context = unknown>(options: RunnerOptions<Context>): FetchHandler & {
    readonly runOperation: (parsedBody: unknown, host: OperationContext<Context>) => Promise<OperationResult>;
};
```

- `options`: schema, execution bindings and runner configuration described by `RunnerOptions`.
- Returns an async Fetch handler with `runOperation(parsedBody, host)` for already-decoded envelopes.
- `parsedBody`: ordinary `{ query, operationName?, variables?, extensions? }` input, or `{ documentId, ... }` for a trusted registry.
- `host.context`: decoded-call context; `host.signal`: optional cancellation signal.
- `runOperation` returns the classified phase, selected operation when known and GraphQL result. Incremental results are inlined; decoded subscriptions return an operation error.
- Invalid schemas/policy/registries throw during construction. Unexpected decoded execution or formatter failures reject the promise. Fetch transport failures are encoded as HTTP responses.

HTTP JSON defaults to `application/graphql-response+json`. Absent `Accept`
selects modern JSON; unsupported negotiation returns 406. HEAD suppresses the
body after processing a query. The formatter runs before masking and serialization.

[Source](src/index.ts)

### `type RunnerPhase`

Import: `@gqqql/runner`.

```ts
export type RunnerPhase = 'parse' | 'validate' | 'plan' | 'execute' | 'serialise';
```

The `onPhase` callback labels parse, validate, plan, execute and serialise durations. Streaming timings cover setup/initial delivery, not the full consumer-driven stream.

[Source](src/index.ts)

### `type FetchHandler`

Import: `@gqqql/runner`.

```ts
export type FetchHandler = (request: Request) => Promise<Response>;
```

- `request`: a Fetch `Request` with URL, headers, body and disconnect signal.
- Returns a promise for a Fetch `Response`. This type describes the callable Fetch entry; `createRunner` additionally exposes `runOperation`.

[Source](src/index.ts)

### `interface RunnerSecurityPolicy`

Import: `@gqqql/runner`, `@gqqql/runner/websocket`.

```ts
export interface RunnerSecurityPolicy {
    readonly limits?: Partial<Limits>;
    readonly introspection?: Partial<IntrospectionPolicy>;
    readonly deadlines?: Partial<Deadlines>;
    readonly http?: Partial<HTTPPolicy>;
    readonly maskErrors?: boolean;
}
```

All groups are optional and omitted fields retain defaults. Numeric ceilings/deadlines accept positive safe integers or `Infinity`; unknown settings and invalid numbers fail construction.

- `limits`: parser and operation work limits listed below.
- `introspection`: `mode` (`'bounded'` for open text, `'manifest'` for trusted IDs, or explicit `'deny'`) and depth/list/recurrence overrides. Denial still allows `__typename`.
- `deadlines`: `queryMs` (15,000), `mutationMs` (60,000), `subscriptionEventMs` (15,000 per event).
- `http`: `maxBodyBytes` (1,048,576), `maxRequestTargetBytes` (8,192 encoded bytes), `preflightHeader` (`'GraphQL-Require-Preflight'`). The header name is checked at construction.
- `maskErrors`: defaults to `true`; unexpected resolver failures become `INTERNAL_SERVER_ERROR`. Safe-error markers preserve application messages. Admission errors retain their structured codes.

The non-exported supporting policy types have these fields:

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
```

`ParserLimits` comes from [`@gqqql/query-parser`](../query-parser/README.md).

| `limits` field | Default / measure |
|---|---|
| `maxSourceCodeUnits` | 262,144 UTF-16 code units |
| `maxTokens` | 5,000 significant tokens |
| `maxSyntaxNesting` | 128 active grammar constructs |
| `maxDepth` | 12 fields |
| `maxListDepth` | 4 list wrappers |
| `maxSelfReferences` | 1 coordinate re-entry |
| `coordinateOverrides` | Field-coordinate keys overriding depth/list/recurrence limits |
| `maxAliasesPerOperation` | 30 expanded aliases |
| `maxDirectivesPerDocument` | 50 AST directive occurrences |
| `maxDirectivesPerLocation` | 8 at one attachment site |
| `maxQueryRootKeys` | 50 distinct response keys |
| `maxMutationRootKeys` | 10 distinct response keys |
| `maxExpandedSelections` | 100,000 per operation |
| `maxFieldMergeComparisons` | 100,000 per document |
| `maxValidationErrors` | 20 returned errors |
| `maxOperationCost` | `Infinity`; weighted field/list work |

Bounded introspection defaults to depth 15, list depth 3, recurrence 2 and
`__Type.ofType` recurrence 9. Trusted registries skip open-text demand ceilings
but retain transport limits, deadlines, masking and field-input policies.
Schema pagination, bulk-ID and cost metadata is documented by
[`@gqqql/schema`](../schema/README.md).

[Source](src/security.ts)

### `markSafeError<ErrorValue extends { readonly message: string; }>(error: ErrorValue): ErrorValue`

Import: `@gqqql/runner`, `@gqqql/runner/websocket`.

```ts
export declare function markSafeError<ErrorValue extends {
    readonly message: string;
}>(error: ErrorValue): ErrorValue;
```

- `error`: an object with a string `message`; invalid input throws `TypeError`.
- Returns the same object, marked exposable to the runner's error masker. Throw that object from a resolver to expose an intentional application error.
- Available from the root and `/websocket`; it is the same marker exported by `@gqqql/errors`.

[Source](../errors/src/index.ts)

### `interface RunnerOptions`

Import: `@gqqql/runner`.

```ts
export interface RunnerOptions<Context = unknown> extends Omit<ExecutionRequest<Context>, 'document' | 'operationName' | 'variables' | 'validate' | 'signal' | 'context'> {
    readonly context?: (request: Request) => PromiseOrValue<Context>;
    readonly trustedDocuments?: ReadonlyMap<string, string>;
    readonly parseCache?: Map<string, Document> | false;
    readonly onPhase?: (phase: RunnerPhase, durationMs: number) => void;
    readonly validationRules?: readonly ValidationRule[];
    readonly formatResult?: (outcome: OperationResult, host: OperationContext<Context>) => GraphQLResult;
    readonly security?: RunnerSecurityPolicy;
}
```

Inherits `ExecutionRequest` schema, roots, resolver maps, scalar hooks and other execution bindings, excluding the request-specific fields shown in the declaration.

- `context`: optional async/sync Fetch context factory. Decoded callers provide context directly. It can also run for GraphQL errors that need formatting.
- `trustedDocuments`: construction-time ID-to-source registry. Registered documents are admitted before serving; requests use `documentId` instead of query text. `sha256:` IDs verify exact UTF-8 source digests.
- `parseCache`: default bounded FIFO, supplied map, or `false` to disable. Supplied-map keys include the effective feature profile and exact source; the runner checks its source/policy proof before reuse.
- `onPhase`: phase name and elapsed milliseconds.
- `validationRules`: additional rules after standard validation; the configured list is snapshotted.
- `formatResult`: synchronous result replacement using operation phase/result and host context/signal. Formatting applies to decoded, Fetch and Node results, including applicable stream results, before default masking.
- `security`: optional construction-time policy.

[Source](src/index.ts)

### `createNodeHandler(handle: (request: Request) => Response | Promise<Response>): RequestListener`

Import: `@gqqql/runner/node`.

```ts
export declare function createNodeHandler(handle: (request: Request) => Response | Promise<Response>): RequestListener;
```

- `handle`: a Fetch-style handler returning a `Response` synchronously or asynchronously.
- Returns a Node HTTP `RequestListener`, suitable for `createServer(createNodeHandler(handle))`.
- An exact `createRunner` handler uses the shared native transport path; custom wrappers receive real Fetch objects. Response streaming observes write backpressure and disconnect cancellation. Node-specific imports stay in this subpath.

[Source](src/node.ts)

### `serialize(result: GraphQLResult): string`

Import: `@gqqql/runner/response`.

```ts
export declare function serialize(result: GraphQLResult): string;
```

- `result`: a native GraphQL result.
- Returns `JSON.stringify(result)`. Serialization errors, including unsupported output values, propagate. This helper does not mask or otherwise alter the result.

[Source](src/response.ts)

### `httpStatus(result: GraphQLResult, requestErrorStatus?: 400 | 422): number`

Import: `@gqqql/runner/response`.

```ts
export declare function httpStatus(result: GraphQLResult, requestErrorStatus?: 400 | 422): number;
```

- `result`: a GraphQL result.
- `requestErrorStatus`: optional 400 or 422, default 422, used when the result has no own `data` property.
- Returns 294 for data with nonempty errors, or 200 for data without errors. Negotiation/method/transport failures are handled separately by the adapters.

[Source](src/response.ts)

### `mediaType(accept?: string): GraphQLMediaType | null`

Import: `@gqqql/runner/response`.

```ts
export declare function mediaType(accept?: string): GraphQLMediaType | null;
```

- `accept`: optional HTTP `Accept` value.
- Returns the negotiated modern or legacy GraphQL JSON media type, or `null` when neither is acceptable. Absent input defaults to modern JSON. UTF-8 charset parameters participate in matching.

[Source](src/response.ts)

### `negotiateMediaType<T extends string>(accept: string | undefined, offers: readonly MediaOffer<T>[]): T | null`

Import: `@gqqql/runner/response`.

```ts
export declare function negotiateMediaType<T extends string>(accept: string | undefined, offers: readonly MediaOffer<T>[]): T | null;
```

- `accept`: header value or `undefined`.
- `offers`: server-ordered candidate media types with optional parameters and explicit-selection flags.
- Returns the selected offered media-type value, preserving its literal type, or `null`. Selection accounts for quality, specificity, parameters and server order. Explicit offers need a positive exact type/subtype range.

[Source](src/accept.ts)

### `interface MediaOffer`

Import: `@gqqql/runner/response`.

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

[Source](src/accept.ts)

### `encodeEventStream(payloads: AsyncIterable<GraphQLResult | IncrementalPayload>): AsyncIterableIterator<Chunk>`

Import: `@gqqql/runner/response`.

```ts
export declare function encodeEventStream(payloads: AsyncIterable<GraphQLResult | IncrementalPayload>): AsyncIterableIterator<Chunk>;
```

- `payloads`: asynchronous native results or incremental payloads.
- Returns UTF-8 data-only SSE chunks (`data: <JSON>\n\n`) as an async iterator. It ends when the source ends; the subscription transport adds named `next`/`complete` events separately. Returning the iterator cancels the source, including a pending read.
- The standalone helper preserves error messages; runner masking happens at its own boundary.

[Source](src/encode-incremental.ts)

### `encodeMultipart(payloads: AsyncIterable<GraphQLResult | IncrementalPayload>, boundary?: string): AsyncIterableIterator<Chunk>`

Import: `@gqqql/runner/response`.

```ts
export declare function encodeMultipart(payloads: AsyncIterable<GraphQLResult | IncrementalPayload>, boundary?: string): AsyncIterableIterator<Chunk>;
```

- `payloads`: asynchronous native results or incremental payloads.
- `boundary`: MIME boundary, default `'-'`; invalid values throw when iterating.
- Returns UTF-8 multipart chunks with JSON parts and closing framing. Terminal payloads end delivery; returning the iterator cancels its source. The helper does not apply runner masking.

[Source](src/encode-incremental.ts)

### `type GraphQLMediaType`

Import: `@gqqql/runner/response`.

```ts
export type GraphQLMediaType = typeof graphqlJSON | typeof legacyJSON;
```

The union of `'application/graphql-response+json'` and `'application/json'`. These are the literal values of the signature-supporting constants above.

[Source](src/response.ts)

### `createWebSocketRunner<Context = unknown>(options: WebSocketOptions<Context>): (socket: GraphQLWebSocket, context?: Context) => WebSocketConnection`

Import: `@gqqql/runner/websocket`.

```ts
export declare function createWebSocketRunner<Context = unknown>(options: WebSocketOptions<Context>): (socket: GraphQLWebSocket, context?: Context) => WebSocketConnection;
```

- `options`: schema, execution bindings and connection/admission configuration.
- Returns an attach function taking the host socket and optional connection context.
- The attach function returns `receive`/`closed` methods. The host negotiates the protocol, performs access/origin checks and forwards decoded text frames. The adapter handles initialization, ping/pong, operation IDs, results and cancellation.
- Promise-returning `send` delays further result pulling until settlement; the adapter closes on protocol/send failures and cancels live operations on disconnect.

[Source](src/websocket.ts)

### `graphqlTransportWs`

Import: `@gqqql/runner/websocket`.

```ts
export declare const graphqlTransportWs = "graphql-transport-ws";
```

The exact subprotocol identifier for host WebSocket negotiation: `'graphql-transport-ws'`.

[Source](src/websocket.ts)

### `interface GraphQLWebSocket`

Import: `@gqqql/runner/websocket`.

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

[Source](src/websocket.ts)

### `interface WebSocketOptions`

Import: `@gqqql/runner/websocket`.

```ts
export interface WebSocketOptions<Context = unknown> extends Omit<ExecutionRequest<Context>, 'document' | 'operationName' | 'variables' | 'validate' | 'signal' | 'context'> {
    readonly connectionInitWaitTimeout?: number;
    readonly security?: RunnerSecurityPolicy;
    readonly trustedDocuments?: ReadonlyMap<string, string>;
    readonly validationRules?: readonly ValidationRule[];
}
```

Inherits the same non-request-specific execution bindings as `RunnerOptions`.

- `connectionInitWaitTimeout`: milliseconds to wait for `connection_init`, default 3,000. Zero disables the timer; finite values from 0 to 2,147,483,647 are accepted.
- `security`: shared operation policy; HTTP-only body/header checks do not apply to WebSocket frames.
- `trustedDocuments`: optional construction-time ID registry, used by subscribe envelopes instead of query text.
- `validationRules`: additional configured rules, copied at construction.

Connection context is supplied to the returned attach function. The host owns
WebSocket frame/connection quotas; this options type has no HTTP context factory
or result formatter.

[Source](src/websocket.ts)

### `interface WebSocketConnection`

Import: `@gqqql/runner/websocket`.

```ts
export interface WebSocketConnection {
    receive(message: string): Promise<void>;
    closed(): void;
}
```

- `receive(message)`: consume a decoded text frame; returns a promise for message handling. Operation delivery can continue after it resolves.
- `closed()`: notify disconnect; cancels live operations and initialization timers. Repeated calls are harmless.

[Source](src/websocket.ts)
