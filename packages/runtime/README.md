# @gqqql/runtime

With `createGraphQL()`, you can parse a query, build a schema and run the
query with the same feature settings. The [runner APIs](#runner-and-transport-apis)
serve that schema over Fetch, Node HTTP or WebSockets.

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

## Feature settings

OneOf input objects are on by default. Fragment arguments and incremental
delivery are off. For example, `createGraphQL({ features: { incrementalDelivery: true } })`
enables async lists and the `@defer` and `@stream` directives. With this
setting, `execute` combines the results into one response and
`executeIncrementally` can return a stream of updates. Subscription events
can contain async lists, but subscription documents can't use either directive.

Schemas built with this runtime retain its settings. If you pass a schema
with different settings, the runtime throws a `TypeError`. Matching settings
work across ESM and CommonJS. For a native schema without a profile, each
runtime binds the schema once using its type graph. The runtime rebuilds a
structural copy on each import.

[Feature profiles](https://github.com/kitten/gqqql/blob/main/llp/0017-feature-profiles.guide.md)
describe how these settings apply across packages. Standalone calls such as
`graphql.execute(request)` run without the runner's request limits and error masking.

## Runtime API

The [package root](https://github.com/kitten/gqqql/blob/main/packages/runtime/src/index.ts)
exports `createGraphQL`, `markSafeError`, `responseErrorCause` and
`graphqlTransportWs`. `GraphQLRuntime` is the return type of `createGraphQL`.
`FieldPolicy` describes the limits and cost of a field. You can also import
the runner, operation, WebSocket and security types from the root.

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

The methods below belong to the object returned by `createGraphQL()`.
For example, enabling fragment arguments makes `graphql.parse` use the
`parseWithFragmentArguments` parser named in the declaration.

#### `features`

The resolved boolean settings for `fragmentArguments`, `oneOf` and
`incrementalDelivery`, including defaults for omitted options.

#### `parse(source)`

[Parses a query, mutation or subscription](https://github.com/kitten/gqqql/blob/main/packages/query-parser/README.md)
into a native `Document`. Invalid syntax throws a syntax error record.

#### `parseSchema(source)`

[Parses SDL](https://github.com/kitten/gqqql/blob/main/packages/schema-parser/README.md)
into a `SchemaDocument`. This checks syntax. The schema builder checks
feature settings.

#### `schemaFromSDL(input, options?)`

Builds a schema from SDL text or a parsed `SchemaDocument`. The lower-level
`@gqqql/schema` function accepts only a parsed document. Both accept
`options.fieldPolicies` for field limits and costs.

#### `schemaFromConfig(config)`

Builds a schema from the type definitions, operation roots and optional
field policies in a `SchemaConfig`.

#### `schemaFromIntrospection(input)`

Reconstructs a schema from an `IntrospectionResult`, including the
`__schema` wrapper.

#### `extendSchema(schema, input)`

Applies extensions from SDL text or a `SchemaDocument` to a new schema.
The original schema stays unchanged.

#### `validateSchema(schema)`

Returns the [schema validation errors](https://github.com/kitten/gqqql/blob/main/packages/schema/README.md),
or an empty array for a valid schema.

#### `validate(schema, document, options?)`

Checks a document against the schema and returns an array of errors.
[Validation options](https://github.com/kitten/gqqql/blob/main/packages/validation/README.md)
cover additional or replacement rules, error limits and scalar hooks.

#### `plan(schema, document, operationName?)`

Returns an [execution plan](https://github.com/kitten/gqqql/blob/main/packages/execution/README.md)
for the named operation. With a single operation you can omit the name or
pass `null`. The call throws a `RequestProblem` if the operation is missing
or ambiguous, the schema lacks its root type, or the document uses disabled
fragment arguments.

#### `execute(request)`

Runs the operation and returns one `GraphQLResult`, directly or as a promise.
With incremental delivery enabled, the result includes all deferred and
streamed data. Async lists work even without `@defer` or `@stream`.

#### `executeIncrementally(request)`

Returns an `IncrementalExecutionResult`, directly or as a promise. The result
is either a single `GraphQLResult` or an async iterator that yields the
initial payload followed by updates.

#### `subscribe(request)`

Opens a subscription and returns a `SubscriptionResult`, directly or as a
promise. Setup errors appear in a single result. A successful subscription
yields a GraphQL result for each event.

#### `createRunner(options)`

Returns a Fetch handler with a `runOperation` method for decoded requests.
See [runner options and transports](#runner-and-transport-apis).

#### `createWebSocketRunner(options)`

Returns a function that attaches a GraphQL session to a socket. The resulting
`WebSocketConnection` exposes `receive` and `closed` methods.

### `FeatureSettings`

```ts
export type { FeatureSettings } from '@gqqql/ast';
```

These [settings](https://github.com/kitten/gqqql/blob/main/packages/ast/README.md)
are the optional flags in `createGraphQL({ features })`.

### `markSafeError`

```ts
export { markSafeError } from '@gqqql/errors';
```

Marks an error whose message and selected extensions can reach the client.
[Error masking](#marksafeerrorerror-extensions) also applies to replacement errors.

### `RunnerSecurityPolicy`

```ts
export type { RunnerSecurityPolicy } from '@gqqql/runtime/runner';
```

Configures [request limits, deadlines and masking](#interface-runnersecuritypolicy).

## Runner and transport APIs

This handler uses the same query in two ways. For a Fetch request it reads
the language from a header. For a decoded operation the host supplies the
language directly.

```sh
pnpm add @gqqql/runtime @gqqql/schema @gqqql/schema-parser
```

```ts
import { createRunner } from '@gqqql/runtime/runner';
import { schemaFromSDL } from '@gqqql/schema';
import { parseSchema } from '@gqqql/schema-parser';

const schema = schemaFromSDL(parseSchema('type Query { greeting: String! }'));
const handle = createRunner<{ language: string }>({
  schema,
  context: request => ({ language: request.headers.get('Accept-Language') ?? 'en' }),
  plainResolvers: {
    'Query.greeting': (_, args, { language }) => language === 'fr' ? 'Bonjour !' : 'Hello!',
  },
});
const operation = { query: '{ greeting }' };
const response = await handle(new Request('https://example.test/graphql', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'Accept-Language': 'fr' },
  body: JSON.stringify(operation),
}));
console.log(await response.json()); // { data: { greeting: 'Bonjour !' } }

const { phase, result } = await handle.runOperation(operation, { context: { language: 'en' } });
console.log(phase, result); // execution { data: { greeting: 'Hello!' } }
```

### HTTP requests and caching

Fetch and Node handlers accept UTF-8 JSON over POST. GET and HEAD requests
need a nonempty `GraphQL-Require-Preflight` header by default. A mutation
over either method returns 405. The host handles routing, CORS,
authentication and WebSocket upgrade and origin checks.

For subscriptions, the client requests `text/event-stream` explicitly.
Incremental queries can use multipart responses, server-sent events (SSE)
or a single JSON response. Both adapters handle backpressure and cancellation.

The default cache holds up to 256 parsed documents and 8 MiB of UTF-8
source. It matches the exact query text and evicts the oldest entry first.
A hit leaves the eviction order unchanged. The runner can reuse validation
results and execution plans for cached documents. Cached nodes are readonly
and frozen in development.

See [HTTP and WebSocket runners](https://github.com/kitten/gqqql/blob/main/llp/0016-runner.guide.md),
[security defaults](https://github.com/kitten/gqqql/blob/main/llp/0018-runner-security.guide.md)
and [trusted documents](https://github.com/kitten/gqqql/blob/main/llp/0015-trusted-documents.guide.md).

### Transport imports

| Import | Exports |
|---|---|
| `@gqqql/runtime/runner` | `createRunner`, `RunnerOptions`, `Runner`, `OperationResult`, `OperationContext`, `OperationPhase`, `RunnerPhase`, `FetchHandler`, `RunnerSecurityPolicy`, `CoordinateOverrides`, `Deadlines`, `DepthLimits`, `DepthPolicy`, `HTTPPolicy`, `IntrospectionMode`, `IntrospectionPolicy`, `Limits`, `markSafeError` |
| `@gqqql/runtime/node` | `createNodeHandler` |
| `@gqqql/runtime/response` | `serialize`, `httpStatus`, `mediaType`, `negotiateMediaType`, `MediaOffer`, `GraphQLMediaType`, `encodeMultipart`, `encodeIncrementalEventStream`, `encodeSubscriptionEventStream` |
| `@gqqql/runtime/websocket` | `createWebSocketRunner`, `graphqlTransportWs`, `GraphQLWebSocket`, `WebSocketOptions`, `WebSocketConnection`, `RunnerSecurityPolicy`, `markSafeError` |

[`@gqqql/execution`](https://github.com/kitten/gqqql/blob/main/packages/execution/README.md)
exports `ExecutionRequest`, `GraphQLResult`, `IncrementalPayload` and `PromiseOrValue`.
[`@gqqql/ast`](https://github.com/kitten/gqqql/blob/main/packages/ast/README.md)
exports `Document` and `Operation`. `ValidationRule` comes from
[`@gqqql/validation`](https://github.com/kitten/gqqql/blob/main/packages/validation/README.md).

### `createRunner<Context = unknown>(options: RunnerOptions<Context>): Runner<Context>`

The returned handler accepts a Fetch `Request` and resolves to a `Response`.
Without an `Accept` header, the response uses `application/graphql-response+json`.
If no response format matches, the handler returns 406. HEAD processes the
query and omits the body.

For a decoded request, call `handle.runOperation(parsedBody, host)`.
`parsedBody` contains `query` and optional `operationName`, `variables` and
`extensions`. With a trusted registry, `documentId` replaces `query`.
The host can pass a cancellation signal as `host.signal`. If `Context`
excludes `undefined`, the call also takes `host.context`.

The promise resolves to an `OperationResult` with the GraphQL result,
the selected operation when available and the phase that produced the result
(`request`, `parse`, `operation`, `validation`, `input` or `execution`).
Decoded calls combine incremental results into a single response and return
an operation error for subscriptions. Unexpected execution or formatter
failures reject the promise. The Fetch handler reports transport failures
as HTTP responses.

At startup, `await handle.ready` waits for the runner to verify trusted
document digests. A failed check blocks the entire registry. HTTP requests
then return a generic 500 and decoded calls reject.

HTTP and WebSocket runners validate the schema at startup, including
incremental directives and extensions. A schema from the code-first builder
has already passed this check. A structural copy loses that status.

`validateSchema: false` skips only the startup check. Collected schema errors
go unreported. Parsing, schema construction, feature binding, configuration
checks and trusted document registration can still throw. Both runner
factories on `createGraphQL()` accept this option.

### `type RunnerPhase`

```ts
export type RunnerPhase = 'parse' | 'validate' | 'plan' | 'execute' | 'serialize';
```

`onPhase` reports the elapsed time in milliseconds. The `plan` phase selects
the operation. The `execute` phase includes preparing the execution schedule
or reusing a cached plan. Stream timings cover setup and initial delivery.

### `type FetchHandler`

```ts
export type FetchHandler = (request: Request) => Promise<Response>;
```

`FetchHandler` describes the callable part of a runner. `Runner` also
exposes `ready` and `runOperation`.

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

Omitted settings keep their defaults. Numeric limits accept positive safe
integers or `Infinity`. A deadline of `0` disables its timer. Zero also
works for alias, directive and coordinate re-entry limits, where it forbids
that use. Unknown settings and invalid numbers cause construction to fail.

- `limits` bounds parsing and execution. The table below lists the defaults.
- `introspection` defaults to `'bounded'` for query text and `'manifest'` for
  trusted IDs. Mode `'deny'` still allows `__typename`.
- `deadlines` sets timeouts in milliseconds. The defaults are 15,000 for
  `queryMs`, 60,000 for `mutationMs` and 15,000 for `subscriptionEventMs`.
  The subscription timeout applies separately to input checks and each event.
- `http` limits request bodies (`maxBodyBytes`) to 1,048,576 bytes and encoded
  request targets (`maxRequestTargetBytes`) to 8,192 bytes. `preflightHeader`
  defaults to `GraphQL-Require-Preflight`.
- `maskErrors` defaults to `true`. Unexpected resolver failures get the code
  `INTERNAL_SERVER_ERROR`. Request checks preserve their own error codes.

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
| `coordinateOverrides` | Depth, list nesting and repetition limits by field coordinate |
| `maxAliasesPerOperation` | 30 expanded aliases |
| `maxDirectivesPerDocument` | 50 AST directive occurrences |
| `maxDirectivesPerLocation` | 8 at one attachment site |
| `maxIncrementalLabelCodeUnits` | 256 UTF-16 code units per `@defer` or `@stream` label with incremental delivery enabled |
| `maxQueryRootKeys` | 50 distinct response keys |
| `maxMutationRootKeys` | 10 distinct response keys |
| `maxExpandedSelections` | 100,000 per operation |
| `maxFieldMergeComparisons` | 100,000 per document |
| `maxVariableListDepth` | Maximum list depth across schema inputs, with a minimum of 1 |
| `maxValidationErrors` | 20 returned errors |
| `maxOperationCost` | `Infinity` for the combined cost of fields and lists |

The runner derives `maxVariableListDepth` from field arguments, input object
fields and directive arguments. Variables inside custom scalar literals may
need a higher limit, including those passed through fragment arguments.

Bounded introspection defaults to a depth of 15, a list depth of 3 and
two re-entries per field, or nine for `__Type.ofType`. Trusted registries
bypass the limits on arbitrary query text. Transport limits, deadlines,
error masking and field input checks still apply.
[`@gqqql/schema`](https://github.com/kitten/gqqql/blob/main/packages/schema/README.md)
describes pagination, bulk ID and cost settings.

### `markSafeError(error, extensions?)`

```ts
export { markSafeError } from '@gqqql/errors';
```

For example, `throw markSafeError(new Error('Sign in.'), { code: 'SIGN_IN' })`
exposes the message and code to the client. Masking runs after `formatResult`.
Copying an error with `{ ...error }` loses its safe marker. You can return
the original error or mark a replacement with `markSafeError`.

If `context(request)` fails, the formatter receives `phase: 'request'` and
an undefined `host.context`. `responseErrorCause(result.errors[0])` returns
the original error. Cancellation and deadlines take precedence. If the
factory throws the request's abort reason, the runner skips formatting even
when that reason is marked safe.

### `RunnerOptions<Context>`

The runner accepts the schema and resolver settings from `ExecutionRequest`.
It reads custom scalars from a `Map` that stays fixed for the runner's lifetime.

- `validateSchema` controls the startup check and defaults to `true`.
- `context(request)` supplies the Fetch context directly or by promise.
  It's required when `Context` excludes `undefined`. It may also run to
  supply context for formatting an early GraphQL error.
- `trustedDocuments` maps IDs to query text. The runner checks the documents
  at startup. For `sha256:` IDs it verifies the digest of the exact UTF-8 source.
- `onPhase` receives the phase name and elapsed milliseconds.
- `additionalRules` adds static checks to the standard validation walk.
  These checks can encounter invalid fields. The runner can reuse successful
  checks for the same document and rule functions across requests.
- `formatResult` can replace a result synchronously. It receives the operation
  phase and result along with the host context and signal. It runs before
  masking for decoded, Fetch and Node results, including streamed results.
- `security` configures [limits and masking](#interface-runnersecuritypolicy).

#### Parse cache

`parseCache: false` disables caching. The default cache skips individual
sources over 8 MiB without evicting other entries. Parser limits still apply.

A custom `parseCache` provides synchronous `get(key)` and `set(key, document)`
methods. A miss returns `undefined`. The cache controls its size and eviction.
Keys include the feature settings and exact source. Each cached document
belongs to one runner. A mismatch in source or runner identity triggers a
fresh parse. Trusted registries ignore custom caches.

### `createNodeHandler(handle)`

Pass the returned listener to `http.createServer` or `http2.createServer`.
The Node adapter accepts a Fetch handler that returns a `Response` directly
or by promise. Passing the original runner uses the native Node path.
A wrapper receives Fetch objects.

The host handles OPTIONS and CORS. The runner reads the POST body before
calling `context(request)`. In Express, mount it before `express.json()`
or other middleware that reads the body. While streaming, the adapter waits
for writes to drain and cancels work on disconnect.

### `serialize(result: GraphQLResult): string`

Returns `JSON.stringify(result)` without masking errors. Serialization
errors propagate to the caller.

### `httpStatus(result: GraphQLResult, requestErrorStatus?: 400 | 422): number`

A result with its own `data` property maps to 200, or 294 when it also has
errors. A result without `data` maps to `requestErrorStatus` (422 by default).
The adapters handle method, negotiation and transport failures separately.

### `mediaType(accept?: string): GraphQLMediaType | null`

With no `Accept` header, the default is `application/graphql-response+json`.
An explicit header can also select `application/json`. Matching includes
UTF-8 charset parameters. If neither type matches, the result is `null`.

### `negotiateMediaType<T extends string>(accept: string | undefined, offers: readonly MediaOffer<T>[]): T | null`

Matches the `Accept` header against the server's offers using quality,
specificity, parameters and server order. Returns the selected media type
as a string literal of type `T`, or `null` if no offer matches. An explicit
offer needs an exact type and subtype with positive quality.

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

Yields UTF-8 server-sent events named `next` and `complete`. The encoder
masks unexpected errors in results and failures from the source. Calling
`return()` on the iterator cancels the source, including a pending read.

### `encodeIncrementalEventStream(payloads: AsyncIterable<IncrementalPayload>)`

Yields one UTF-8 SSE chunk per payload (`data: <JSON>\n\n`), without event
names. The stream ends with its source. Calling `return()` cancels pending
reads. The standalone encoder preserves error messages.

### `encodeMultipart(payloads: AsyncIterable<GraphQLResult | IncrementalPayload>, boundary?: string): AsyncIterableIterator<Uint8Array<ArrayBuffer>>`

Yields UTF-8 multipart chunks with one JSON part per payload. The final
payload closes the response. The boundary defaults to `'-'`. An invalid
boundary throws on the first read. Calling `return()` cancels the source.
As with incremental SSE, the encoder leaves error messages intact.

### `type GraphQLMediaType`

```ts
export type GraphQLMediaType = 'application/graphql-response+json' | 'application/json';
```

### `createWebSocketRunner<Context = unknown>(options: WebSocketOptions<Context>)`

Returns `attach(socket, context)`. If `Context` excludes `undefined`, the
call takes a context even when you supply an initialization hook.

The host negotiates the protocol, checks access and origin, and forwards
text frames to `connection.receive(message)`. The adapter handles
initialization, ping and pong, operation IDs, results and cancellation.
If `send` returns a promise, the adapter waits for it before reading the
next result. Protocol or send failures close the socket. A disconnect
cancels active operations.

### `graphqlTransportWs`

The WebSocket subprotocol string `'graphql-transport-ws'` for host negotiation.

### `interface GraphQLWebSocket`

```ts
export interface GraphQLWebSocket {
    readonly protocol: string;
    send(text: string): void | Promise<void>;
    close(code: number, reason: string): void;
}
```

The adapter compares `protocol` with `graphqlTransportWs`, writes JSON
text through `send` and passes a code and short reason to `close`.

### `WebSocketOptions<Context>`

WebSockets share the HTTP runner's execution settings, schema validation,
parse cache, trusted documents, additional rules and timing callback.
Timings include serialization of outgoing result frames. The HTTP context
factory, result formatter, body limits and header checks don't apply here.

- `onConnectionInit(payload)` receives an object, `null` or `undefined`.
  The returned context replaces the initial one before acknowledgement.
  A thrown error or rejected promise closes the socket with 4403 Forbidden.
- `connectionInitWaitTimeout` sets the wait for `connection_init` in
  milliseconds. It defaults to 3,000 and accepts values from 0 to
  2,147,483,647. Zero disables the timer.

The host sets limits on frame size and connection count.

### `interface WebSocketConnection`

```ts
export interface WebSocketConnection {
    receive(message: string): Promise<void>;
    closed(): void;
}
```

`receive(message)` resolves when the adapter has handled a text frame.
An operation can keep delivering results afterward. Calling `closed()`
on disconnect cancels active operations and initialization timers.
Repeated calls have no effect.
