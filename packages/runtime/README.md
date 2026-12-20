# @gqqql/runtime

`@gqqql/runtime` runs [GraphQL](https://spec.graphql.org/September2026/) operations in your application and serves them over Fetch, Node HTTP or WebSockets.

## Implementation

Fragment arguments affect both the syntax you can write and the values
the executor passes to a fragment. Enable them once in `createGraphQL`
and all its methods use the same settings.

For an HTTP endpoint, create one runner per schema and reuse it across
requests. A runner can reuse the parse tree, validation and execution plan
for a repeated query. Variables and context belong to the individual request.

See [feature profiles](https://github.com/kitten/gqqql/blob/main/llp/0017-feature-profiles.guide.md)
and the [runner design](https://github.com/kitten/gqqql/blob/main/llp/0016-runner.guide.md).

## Quick start

```sh
pnpm add @gqqql/runtime
```

The same resolver serves a French greeting over HTTP and an English one
in a direct call. Both hosts pass a language as metadata.

```ts
import { createGraphQL } from '@gqqql/runtime';
import { createFetchHandler } from '@gqqql/runtime/fetch';

const graphql = createGraphQL();
const schema = graphql.schemaFromSDL('type Query { greeting: String! }');

const runner = graphql.createRunner<{ language: string }, string>({
  schema,
  createContext: ({ metadata }) => ({ language: metadata }),
  plainResolvers: {
    'Query.greeting': (_, args, { language }) => language === 'fr' ? 'Bonjour !' : 'Hello!',
  },
});

const operation = { query: '{ greeting }' };

const handle = createFetchHandler(runner);
const request = new Request('https://example.test/graphql', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'Accept-Language': 'fr' },
  body: JSON.stringify(operation),
});
const response = await handle(request, request.headers.get('Accept-Language') ?? 'en');
console.log(JSON.stringify(await response.json())); // {"data":{"greeting":"Bonjour !"}}

const { phase, result } = await runner.run(operation, { metadata: 'en' });
console.log(phase, JSON.stringify(result)); // execution {"data":{"greeting":"Hello!"}}
```

## Behavior

### Feature settings

OneOf input objects are on by default. Fragment arguments and incremental
delivery are off. For example, `createGraphQL({ features: { incrementalDelivery: true } })`
enables async lists and the `@defer` and `@stream` directives. With this
setting, `execute` combines the results into one response and
`executeIncrementally` can return a stream of updates. Subscription events
can contain async lists, but subscription documents can't use either directive.

Schemas built with this runtime retain its settings. If you pass a schema
with different settings, the runtime throws a `TypeError`. Matching settings
work across ESM and CommonJS. For a native schema without a profile, each
runtime binds the schema once using its type graph. If you pass a structural
copy instead, the runtime rebuilds it on each import.

### HTTP requests

Fetch and Node handlers accept UTF-8 JSON over POST. GET and HEAD requests
need a nonempty `GraphQL-Require-Preflight` header by default. A mutation
over either method returns 405. The host handles routing, CORS,
authentication and WebSocket upgrade and origin checks.

For subscriptions, the client requests `text/event-stream` explicitly.
Incremental queries can use multipart responses, server-sent events (SSE)
or a single JSON response. Both adapters handle backpressure and cancellation.

### Caching queries

The default cache holds up to 256 parsed documents and 8 MiB of UTF-8
source. It matches the exact query text. For open requests, reusing
successful validation gives a document up to three extra turns in the
queue before eviction. A miss scans the queue at most once for unused
entries before falling back to first-in, first-out eviction. Trusted
documents keep first-in, first-out eviction. Cached nodes are read-only
and frozen in development.

`parseCache: false` disables caching. The default cache skips individual
sources over 8 MiB without evicting other entries. Parser limits still apply.

A custom `parseCache` provides synchronous `get(key)` and `set(key, document)`
methods. A miss returns `undefined`. The cache controls its size and eviction.
Keys include the feature settings and exact source. Each cached document
belongs to one runner. A mismatch in source or runner identity triggers a
fresh parse. Trusted registries ignore custom caches.

With `trustedDocuments`, the runner seeds the default cache in registration
order while entries fit and prepares single queries and mutations (including
`@defer` and `@stream`) at startup. Put your busiest operations first when a
manifest exceeds the cache limits. Other documents plan on demand, requests
evict startup entries normally, and `parseCache: false` disables seeding.

### Request limits and trust

Standalone calls such as `graphql.execute(request)` bypass the runner’s
request limits and error masking. The HTTP and WebSocket runners apply
[security defaults](https://github.com/kitten/gqqql/blob/main/llp/0018-runner-security.guide.md)
to client queries. Execution deadlines (`queryMs`, `mutationMs` and
`subscriptionEventMs`) default to `Infinity` (disabled) across `createRunner`,
HTTP, `run` and `createWebSocketRunner`; set positive safe integers
under `security.deadlines` to enable them. With a
[trusted registry](https://github.com/kitten/gqqql/blob/main/llp/0015-trusted-documents.guide.md),
clients can only select operations from documents you registered. Check
those documents before registering them because they bypass the limits
on arbitrary query text. Transport limits, configured deadlines, error masking
and field input checks still apply.

## API Reference

Import `createGraphQL`, `graphqlTransportWs`, `markSafeError` and
`responseErrorCause` from `@gqqql/runtime`. The root also exports the
runtime, runner and WebSocket types. For the
standalone functions, use these paths.

| Import | Exports |
|---|---|
| `@gqqql/runtime/runner` | `createRunner`, `RunnerOptions`, `Runner`, `OperationResult`, `OperationContext`, `OperationPhase`, `RunnerPhase`, `OperationBody`, `BatchRequestError`, `RunHost`, `ContextFactory`, `HTTPOptions`, `RunnerSecurityPolicy`, `CoordinateOverrides`, `Deadlines`, `DepthLimits`, `DepthPolicy`, `HTTPPolicy`, `IntrospectionMode`, `IntrospectionPolicy`, `Limits`, `markSafeError` |
| `@gqqql/runtime/fetch` | `createFetchHandler`, `FetchHandler`, `HTTPOptions` |
| `@gqqql/runtime/node` | `createNodeHandler`, `NodeHandler` |
| `@gqqql/runtime/response` | `serialize`, `httpStatus`, `mediaType`, `negotiateMediaType`, `MediaOffer`, `GraphQLMediaType`, `encodeMultipart`, `encodeIncrementalEventStream`, `encodeSubscriptionEventStream` |
| `@gqqql/runtime/websocket` | `createWebSocketRunner`, `graphqlTransportWs`, `GraphQLWebSocket`, `WebSocketOptions`, `WebSocketConnection`, `RunnerSecurityPolicy`, `markSafeError` |

### `createGraphQL(options?: { readonly features?: FeatureSettings }): GraphQLRuntime`

The methods on this object share one feature profile. Use its runner
factories when you need request limits and error masking.

#### `parse(source: string): Document`

[Parses a query, mutation or subscription](https://github.com/kitten/gqqql/blob/main/packages/query-parser/README.md)
into a native `Document`. Invalid syntax throws a syntax error record.

#### `parseSchema(source: string): SchemaDocument`

[Parses schema definition language (SDL) text](https://github.com/kitten/gqqql/blob/main/packages/schema-parser/README.md)
into a `SchemaDocument`. This checks syntax. The schema builder checks
feature settings.

#### `schemaFromSDL(input: string | SchemaDocument, options?: { readonly fieldPolicies?: Schema["fieldPolicies"] }): SourceSchema`

Builds a schema from SDL text or a parsed `SchemaDocument`. The lower-level
`@gqqql/schema` function accepts only a parsed document. Both accept
`options.fieldPolicies` for field limits and costs.

#### `schemaFromConfig(config: SchemaConfig): SourceSchema`

Builds a schema from the type definitions, operation roots and optional
field policies in a `SchemaConfig`.

#### `schemaFromIntrospection(input: IntrospectionResult): SourceSchema`

Reconstructs a schema from an `IntrospectionResult`, including the
`__schema` wrapper.

#### `extendSchema(schema: Schema, input: string | SchemaDocument): Schema`

Applies extensions from SDL text or a `SchemaDocument` to a new schema.
The original schema stays unchanged.

#### `validateSchema(schema: Schema): readonly SchemaError[]`

Returns the [schema validation errors](https://github.com/kitten/gqqql/blob/main/packages/schema/README.md),
or an empty array for a valid schema.

#### `validate(schema: Schema, document: ValidationDocument, options?: ValidationOptions): readonly ErrorRecord[]`

Checks a document against the schema and returns an array of errors.
[Validation options](https://github.com/kitten/gqqql/blob/main/packages/validation/README.md)
cover additional or replacement rules, error limits and scalar hooks.

#### `plan(schema: Schema, document: ValidationDocument, operationName?: string | null): OperationPlan`

Returns an [execution plan](https://github.com/kitten/gqqql/blob/main/packages/execution/README.md)
for the named operation. With a single operation you can omit the name or
pass `null`. The call throws a `RequestProblem` if the operation is missing
or ambiguous, the schema lacks its root type, or the document uses disabled
fragment arguments.

#### `execute<Context>(request: ExecutionRequest<Context>): PromiseOrValue<GraphQLResult>`

Runs the operation and returns one `GraphQLResult`, directly or as a promise.
Enabling incremental delivery includes all deferred and streamed data in
that result and allows async lists even without `@defer` or `@stream`.

#### `executeIncrementally<Context>(request: ExecutionRequest<Context>, options?: IncrementalExecutionOptions): PromiseOrValue<IncrementalExecutionResult>`

Returns an `IncrementalExecutionResult`, directly or as a promise. The result
is either a single `GraphQLResult` or an async iterator that yields the
initial payload followed by updates. Pass `{ inline: true }` for one combined
`GraphQLResult`, `maxPending` to cap pending deliveries, or `flushWindowMs` to
coalesce staggered async completions.

#### `subscribe<Context>(request: ExecutionRequest<Context>): PromiseOrValue<SubscriptionResult>`

Opens a subscription and returns a `SubscriptionResult`, directly or as a
promise. Setup errors appear in a single result. A successful subscription
yields a GraphQL result for each event.

#### `createRunner<Context, Metadata = undefined>(options: RunnerOptions<Context, Metadata>): Runner<Metadata>`

Prepares decoded execution and shared state for HTTP handlers.

#### `createWebSocketRunner<Context>(options: WebSocketOptions<Context>): ReturnType<typeof createWebSocketRunner<Context>>`

Returns a function that attaches a GraphQL session to a socket. The resulting
`WebSocketConnection` exposes `receive` and `closed` methods.

### `type GraphQLRuntime = ReturnType<typeof createGraphQL>`

The `features` property includes a boolean for every setting, including
any you left out.

### `interface FeatureSettings`

Under `features`, set `oneOf`, `fragmentArguments` or `incrementalDelivery`
to override the [defaults](#feature-settings).

### `type FieldPolicy = NonNullable<Schema['fieldPolicies']>[string]`

Attach policies by field coordinate in `schemaFromSDL` or `schemaFromConfig`.
See [pagination, bulk IDs and cost](https://github.com/kitten/gqqql/blob/main/packages/schema/README.md).

### `createRunner<Context = unknown, Metadata = undefined>(options: RunnerOptions<Context, Metadata>): Runner<Metadata>`

Call `runner.run({ query })` for one decoded operation or `runner.run(bodies)`
for a bounded array. Each body accepts optional `operationName`, `variables`
and `extensions`. A registered `documentId` replaces `query` in trusted mode.
The second argument is `{ metadata, signal }`. The signal is optional.
Omit the entire argument when metadata can be undefined.

A single call resolves to an `OperationResult`, including for malformed
parameters. Arrays resolve to ordered outcomes, even for one member.
A `BatchRequestError` rejects the entire array before dispatch when batching
is disabled, the size is invalid or a member is malformed. Inspect `reason`
(`disabled`, `size` or `member`) and the optional `batchIndex`.
Cancellation rejects the batch with the abort reason. Serialize only each
outcome's `result` when you own the transport.

Decoded calls combine incremental results into a single response and return
an operation error for subscriptions. Unexpected execution or formatter
failures reject the promise. The Fetch handler reports transport failures
as HTTP responses.

At startup, `await runner.ready` waits for the runner to verify trusted
document digests. A failed check blocks the entire registry. HTTP requests
then return a generic 500 and decoded calls reject.

HTTP and WebSocket runners validate the schema at startup, including
incremental directives and extensions. A schema from the code-first builder
has already passed this check. A structural copy loses that status.

`validateSchema: false` skips only the startup check. Collected schema errors
go unreported. Parsing, schema construction, feature binding, configuration
checks and trusted document registration can still throw. Both runner
factories on `createGraphQL()` accept this option.

### `type RunnerOptions<Context = unknown>`

The runner accepts the schema and resolver settings from `ExecutionRequest`.
It reads custom scalars from a `Map` that stays fixed for the runner's lifetime.
Both runners also accept [string enum mappings](https://github.com/kitten/gqqql/blob/main/packages/values/README.md#coercionoptions).
They snapshot the maps at construction. Here the client sends and receives
`IN_QUEUE`, and the resolver and stored job use `in-queue`. The omitted
member `DONE` keeps its name.

```ts
import { createGraphQL } from '@gqqql/runtime';

const api = createGraphQL();
const schema = api.schemaFromSDL(`
  enum State { IN_QUEUE DONE }
  input Filter { state: State! }
  type Query { jobs(filter: Filter!): [Job!]! }
  type Job { state: State! }
`);
const jobs = [{ state: 'in-queue' }];
const runner = api.createRunner({
  schema,
  enumValues: new Map([['State', new Map([['IN_QUEUE', 'in-queue']])]]),
  resolvers: {
    'Query.jobs': (_, { filter }: { filter: { state: string } }) =>
      jobs.filter(job => job.state === filter.state),
  },
});
await runner.run({ query: '{ jobs(filter: { state: IN_QUEUE }) { state } }' });
```

For repeated standalone calls to `api.execute`, use
`const enumValues = api.compileEnumValues(schema, values)` once and pass
`enumValues` on each request with that schema. Passing raw maps to standalone
calls checks and copies them on every call. Runners already do this once.

Other runner options include the following.

- `validateSchema` controls the startup check and defaults to `true`.
- `batching` enables decoded arrays and sets [batch limits](#http-batching).
- `createContext({ metadata, operation, documentId, batchIndex, signal })`
  supplies resolver context directly or by promise. Supply it when `Context`
  excludes `undefined`. It runs once after validation and observation, before
  variable coercion and cost checks. Early failures skip it. A factory failure
  produces a request error for that operation. For an existing context use
  `createContext: ({ metadata }) => metadata`. Read `signal` directly or
  destructure it by name. Without a caller signal or deadline, a decoded
  single creates its own signal on first access.

- `trustedDocuments` maps IDs to query text. The runner checks the documents
  at startup and [seeds the default cache](#caching-queries). For `sha256:`
  IDs it verifies the digest of the exact UTF-8 source. Cancelling a request
  while it waits for verification leaves the shared registry running.
- `onPhase(phase, durationMs, metadata, batchIndex, operationId)` reports elapsed milliseconds.
- `onOperation({ name, kind, metadata, documentId, batchIndex, operationId })` runs synchronously once after selection and
  document checks, before context creation, variable coercion and
  resolvers. It runs even when variables later fail coercion. The definition
  supplies `name` even if the request omits `operationName`. Anonymous
  operations have a `null` name, so you can choose a label with
  `name ?? 'anonymous'`. The `kind` is `query`, `mutation` or `subscription`.
  Cache hits and trusted requests each trigger a call. A subscription
  triggers one call before opening its source. Keep request correlation and
  completion in the host. A throw rejects decoded calls and produces a
  generic HTTP 500 or WebSocket operation error.
- `additionalRules` adds static checks to the standard validation walk.
  These checks can encounter invalid fields. The runner can reuse successful
  checks for the same document and rule functions across requests.
- `formatError(error, info)` maps each error synchronously in response order.
  Choose it or `formatResult`. Configuring both throws at startup.
- `formatResult` can replace a result synchronously. It receives the operation
  phase and result along with the host context and signal. It runs before
  masking for decoded, Fetch and Node results, including streamed results.
- `parseCache` controls [document reuse](#caching-queries).
- `incremental` configures incremental flush batching (`flushWindowMs`).
- `security` configures [limits and masking](#interface-runnersecuritypolicy).

### Formatting individual errors

The formatter receives a readonly response error and its phase.
`info.errors` is the original collection before replacement and masking.
`info.errorIndex` starts at zero for each result, event or patch. Both
formatters receive the invocation's metadata, member index and registered
key after a successful lookup. To correlate original inputs, retain them in
metadata and look up `inputs[batchIndex ?? 0]`. It also
receives the private cause, selected operation, context and signal when
available. Return the original error for ordinary handling or return a
replacement. With default masking, mark a replacement explicitly to expose
its message and selected extensions.

```ts
import { createGraphQL, markSafeError } from '@gqqql/runtime';

class SignInRequired extends Error {}
const graphql = createGraphQL();
const schema = graphql.schemaFromSDL('type Query { account: String }');
const runner = graphql.createRunner({
  schema,
  resolvers: { 'Query.account': () => { throw new SignInRequired(); } },
  formatError(error, { cause }) {
    if (cause instanceof SignInRequired) {
      return markSafeError({ message: 'Sign in to continue.' }, { code: 'SIGN_IN' });
    }
    return error;
  },
});

const { result } = await runner.run({ query: '{ me: account }' });
console.log(result.errors?.[0].path); // ['me']
```

Omitted paths and locations carry over. The original cause stays available
through `responseErrorCause` on the decoded error. Data, result extensions
and delivery metadata stay in place. The hook runs before masking on
decoded, Fetch and Node errors, including batch members, subscription events
and incremental patches. Successes and transport rejections skip it.
A throw rejects a decoded call, produces a generic HTTP 500 before output
starts or ends an open stream. Use `formatResult` when you need the entire
error list. Keep logging and status decisions in the host.

### HTTP batching

Set `batching: { maxOperations: 20, maxConcurrency: 4 }` on `createRunner`
and pass `{ batching: true }` to each HTTP handler that accepts arrays.
This allows up to 20 operations per JSON POST with at most four running at
once. Both values must be positive safe integers. Only `maxOperations` is
required. Concurrency defaults to one. Omit `batching` to disable arrays.
For both decoded and HTTP batches, one worker starts immediately. The runner
yields once to the host before adding workers, giving other requests a
chance to run. The concurrency limit applies to each batch independently.

Send an array of ordinary request objects with `Content-Type: application/json`.
Allow `application/json` in `Accept` or omit the header. An incompatible
`Accept` returns 406. Empty, oversized or malformed arrays return 400
before any operation runs. The upload byte ceiling applies to the whole
array. With trusted documents, use `documentId` in each object.

An accepted batch returns HTTP 200 with one result per member in input
order. Inspect each result for errors. Subscriptions produce an error in
their own slot. Enabled incremental queries complete inline. The context
factory receives the shared metadata and a zero-based index for each member
that needs context. Single requests omit the index.

Mutation fields run serially within one operation. Concurrent members may
overlap and writes cannot be rolled back. GraphQL limits and deadlines
apply per operation. Budget total cost and buffered output across members,
enforce host quotas and set a deadline on the whole request including queue
time. Aborting the request cancels active work and stops queued operations.

### `createFetchHandler(runner, options?)`

Use `handle(request, metadata)` to return a promise of a Fetch response.
Metadata is optional when its type includes `undefined`. Single operations
default to `application/graphql-response+json`. An unacceptable response
format returns 406. HEAD omits the response body. Each handler has its own
`http` settings and `batching` flag and shares the runner's cache and registry.

### `interface OperationContext<Context, Metadata>`

Formatters receive the resolved context when available, signal, metadata,
registered document ID and optional batch index. The metadata stays with
the host hooks unless the factory explicitly passes it to resolvers.

### `interface OperationResult`

Inspect `phase` to distinguish a rejected request from a field error during
execution. The selected `operation` is absent if selection failed.

### `type OperationPhase = 'request' | 'parse' | 'operation' | 'validation' | 'input' | 'execution'`

This identifies the stage that produced a result. Use `RunnerPhase` for timings.

### `type RunnerPhase = 'parse' | 'validate' | 'plan' | 'execute' | 'serialize'`

`onPhase` reports the elapsed time in milliseconds. The `plan` phase selects
the operation. The `execute` phase includes preparing the execution schedule
or reusing a cached plan. Stream timings cover setup and initial delivery.

### `interface RunnerSecurityPolicy`

Set `limits`, `introspection`, `deadlines` and `maskErrors` under
`security`. You can override individual settings within each group.
Numeric limits accept positive safe integers or `Infinity`. Under `deadlines`,
all timeouts default to `Infinity` (disabled); `0` or `Infinity` disables a
deadline and a positive safe integer enables it (see `Deadlines`). Under
`limits`, setting an alias, directive or coordinate re-entry limit to zero
forbids that use. Unknown settings and invalid numbers cause construction to
fail.

`maskErrors` defaults to `true`. Unexpected resolver failures get the code
`INTERNAL_SERVER_ERROR`. Turning off masking can expose private error messages.

### `type Limits`

| `limits` field | Default / measure |
|---|---|
| `maxSourceCodeUnits` | 262,144 UTF-16 code units |
| `maxTokens` | 5,000 significant tokens |
| `maxNameCodeUnits` | 256 UTF-16 code units in one name, including an alias |
| `maxSyntaxNesting` | 128 active grammar constructs. The bounded parser caps this at 256 even for trusted documents and `Infinity`. |
| `maxDepth` | 12 fields |
| `maxListDepth` | 4 list wrappers |
| `maxSelfReferences` | 1 coordinate re-entry, rejecting the third occurrence of the same field coordinate along a path |
| `coordinateOverrides` | No field-specific overrides |
| `maxAliasesPerOperation` | 30 expanded aliases |
| `maxDirectivesPerDocument` | 50 AST directive occurrences |
| `maxDirectivesPerLocation` | 8 at one attachment site |
| `maxIncrementalDirectives` | 16 expanded `@defer` or `@stream` directives per operation with incremental delivery enabled (`0` forbids) |
| `maxIncrementalLabelCodeUnits` | 256 UTF-16 code units per `@defer` or `@stream` label with incremental delivery enabled |
| `maxPendingIncremental` | 256 active pending incremental deliveries before dynamic inlining (`0` inlines all) |
| `maxQueryRootKeys` | 50 distinct response keys |
| `maxMutationRootKeys` | 10 distinct response keys |
| `maxExpandedSelections` | 100,000 per operation |
| `maxFieldMergeComparisons` | 100,000 per document |
| `maxVariableListDepth` | Maximum list depth across schema inputs, with a minimum of 1 |
| `maxValidationErrors` | 20 returned errors |
| `maxResponseNodes` | `Infinity` for the combined number of fields and list items |
| `maxNestedListExpansion` | 50,000 response positions across nested lists |
| `maxOperationCost` | `Infinity` for estimated weighted field work before execution |

Set `security.limits.maxResponseNodes` to a positive safe integer to
limit the whole operation, including flat lists and introspection. Each
executed field and each list item count as one node, even when null. For example,
`{ users { id name } }` with ten users counts as 31 nodes (one root field, ten
items and twenty fields). Merged selections count once per parent. Aliases
with different response keys count separately. The runner checks this limit
alongside the nested list limits. It does not measure serialized bytes.

`maxNestedListExpansion` starts counting at the second list along each
response path. In `{ users { name friends { id } } }`, the runner counts
one `friends` field per user, even when empty or null, plus one list item
and one `id` per friend. Ten users with five friends each use 110 positions.
The first list, its items and `name` are free. For `[[Int]]`, each inner
list and each integer position counts.

All branches, including deferred and streamed results, share these budgets.
Each subscription event starts fresh. Both limits apply to trusted documents
too. Exceeding either stops execution with `OPERATION_LIMIT_EXCEEDED`. Set
a limit to `Infinity` to disable it. Keep pagination in resolvers to bound individual
lists and work done before the runner receives them.

The runner derives `maxVariableListDepth` from field arguments, input object
fields and directive arguments. Variables inside custom scalar literals may
need a higher limit, including those passed through fragment arguments.

#### Operation cost

Set `security.limits.maxOperationCost` to a positive safe integer to
reject estimates above that value before any resolver runs, including the
first mutation write. The runner returns an `input` error with code
`OPERATION_LIMIT_EXCEEDED` and no data. Context creation and input coercion
can run first. The default `Infinity` disables cost checks.

The runner estimates the selected operation on every request, including
cached queries and trusted IDs. It evaluates `@skip` and `@include`, merges
matching response keys, charges aliases separately, sums possible concrete
types and includes all deferred and streamed selections. Each batch member
has its own budget. Subscriptions pay for one event selection before opening
the source. Limit event rates and aggregate traffic separately.

**No field configuration is required.** The runner charges one unit per field plus
one per unsized list layer. A `String` costs 1, a `[String!]` costs 2
and a `[[String]]` costs 3. Children count once. The same rule
applies to introspection. Argument and field names have no special meaning.
Use `maxNestedListExpansion` and `maxResponseNodes` to limit actual results.

Set `costWeight` on expensive fields to replace the field's unit weight.
For sizes that should affect admission, use the following field policies.

- `pagination` uses the effective page size after defaults and clamping.
  At unit weights, `rows(first: 3) { id }` with pagination on `first` costs 6.
- `costMultiplier` estimates size without altering arguments. Give a
  fixed size across all list layers or name the `Int` arguments that
  control the page. The largest non-null value after GraphQL defaults
  wins. Keep any exclusivity check in your service.

A page size replaces the outer list charge and multiplies the field
weight, inner list charges and child costs. An empty list still pays its
field weight. A connection pays for its whole selection at least once.
This example charges `{ feed(last: 2) { edges { id } } }` 10 units.
Each of the two page entries costs 2 for `feed`, 2 for the unsized
`edges` list and 1 for `id`.

```ts
import { createGraphQL } from '@gqqql/runtime';

const api = createGraphQL();
const schema = api.schemaFromSDL(`
  type Query { feed(first: Int, last: Int): Feed tags: [String] }
  type Feed { edges: [Row] }
  type Row { id: ID }
`, {
  fieldPolicies: {
    'Query.feed': { costWeight: 2, costMultiplier: ['first', 'last'] },
    'Query.tags': { costMultiplier: 4 },
  },
});
const runner = api.createRunner({
  schema,
  security: { limits: { maxOperationCost: 100 } },
});
```

**Migration for finite ceilings.** Earlier versions rejected every unsized
list. The runner now adds one unit per unsized list layer. A missing or
null size leaves the list unsized when no alternative supplies a value. If a
resolver applies its own larger default, declare the default in the schema
when appropriate or price the field with a conservative fixed multiplier.
Pagination on a non-list field now multiplies the entire selection,
including metadata, by at least one. Recheck ceilings against your workload.

If you relied on rejection for missing sizes, audit list fields and their
concrete implementations before upgrading. Enforce coverage in your schema
build or reject unapproved fields with `additionalRules`. Static rules
cannot check request variables. Require a non-null size or enforce a finite
page default wherever the backend depends on one. Keep resolver-side bounds
and independent response and nested list limits. Cost estimates cannot
guarantee actual list lengths or backend work.

### `interface DepthLimits`

`maxDepth` counts fields, `maxListDepth` counts list wrappers and
`maxSelfReferences` counts returns to the same field along one path.

### `type DepthPolicy = DepthLimits & { readonly coordinateOverrides: CoordinateOverrides; }`

A coordinate override affects paths through that field. Other fields
keep the group’s limits.

### `type CoordinateOverrides = Readonly<Record<string, Partial<DepthLimits>>>`

Use schema field names such as `User.friends`. Aliasing a selection in a
query doesn’t change its coordinate.

### `type IntrospectionMode = 'bounded' | 'manifest' | 'deny'`

Open endpoints default to `'bounded'`. Trusted registries default to
`'manifest'`. Both accept `'deny'`, which still allows `__typename`.

### `type IntrospectionPolicy = DepthPolicy & { readonly mode: IntrospectionMode; readonly maxNestedListExpansion: number; }`

`security.introspection.maxNestedListExpansion` gives introspection its own
budget of 300,000 positions, independent of the application limit.

Bounded introspection defaults to a depth of 15 fields, a list depth of 3
and two re-entries per field, or nine for `__Type.ofType`.

### `interface Deadlines`

For public endpoints, set finite deadlines based on the latency of legitimate
queries, mutations and subscription events in your application. Pass the
resolver's `field.signal` to downstream calls that support cancellation.
Deadlines cannot interrupt synchronous JavaScript or undo completed writes.

`queryMs`, `mutationMs` and `subscriptionEventMs` all default to `Infinity`
(disabled across `createRunner`, HTTP, `run` and
`createWebSocketRunner`, including subscription events). Passing `0` or
`Infinity` disables a deadline, arming no timer and performing no deadline
`performance.now()` sampling.

Passing a positive safe integer enables a cooperative monotonic deadline with
the per-depth model: a timeout signal is armed lazily only when asynchronous
work suspends or requests a watched signal; synchronous checks run at
depth-wave boundaries, before loader flush and batch dispatch, before each
serial mutation root field, after field argument coercion, on each opened
concrete policy-walk scope, every 1,024 items in synchronous iterables and
before publication; and synchronous overrun is bounded by the widest active
level. When finite, `subscriptionEventMs` applies separately to input policy
checks and each subscription event.

### `interface HTTPPolicy`

Set `http` on each Fetch or Node handler.

`maxBodyBytes` defaults to 1,048,576 bytes and `maxRequestTargetBytes` to
8,192 bytes. The default `preflightHeader` is `GraphQL-Require-Preflight`.

### `markSafeError<ErrorValue extends { readonly message: string; }>(error: ErrorValue, extensions?: ResponseError['extensions']): ErrorValue`

For example, `throw markSafeError(new Error('Sign in.'), { code: 'SIGN_IN' })`
exposes the message and code to the client. Masking runs after either formatter.
Copying an error with `{ ...error }` loses its safe marker. You can return
the original error or mark a replacement with `markSafeError`.

### `responseErrorCause(error: ResponseError): unknown`

If `createContext` fails, the formatter receives `phase: 'request'` and
an undefined context. `responseErrorCause(result.errors[0])` returns
the original error. Cancellation and deadlines take precedence. If the
factory throws the request's abort reason, the runner skips formatting even
when that reason is marked safe.

### `createNodeHandler(runner, options?)`

Pass the returned listener to `http.createServer` or `http2.createServer`.
For required metadata, use a wrapper such as
`(req, res) => handle(req, res, metadataFor(req))`. Node reads native
requests and writes responses directly. The host handles OPTIONS and CORS.
In Express, mount it before `express.json()`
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

### `type GraphQLMediaType = 'application/graphql-response+json' | 'application/json'`

For streaming responses, negotiate a multipart or event stream offer separately.

### `interface MediaOffer<T extends string>`

`mediaType` names the type and subtype. Optional `parameters` can specify a
charset or multipart boundary. Set `explicit` to require an exact match.

### `encodeSubscriptionEventStream(results: AsyncIterable<GraphQLResult>): AsyncIterableIterator<Uint8Array<ArrayBuffer>>`

Yields UTF-8 server-sent events named `next` and `complete`. The encoder
masks unexpected errors in results and failures from the source. Calling
`return()` on the iterator cancels the source, including a pending read.

### `encodeIncrementalEventStream(payloads: AsyncIterable<IncrementalPayload>): AsyncIterableIterator<Uint8Array<ArrayBuffer>>`

Yields one UTF-8 SSE chunk per payload (`data: <JSON>\n\n`), without event
names. The stream ends with its source. Calling `return()` cancels pending
reads. The standalone encoder preserves error messages.

### `encodeMultipart(payloads: AsyncIterable<GraphQLResult | IncrementalPayload>, boundary?: string): AsyncIterableIterator<Uint8Array<ArrayBuffer>>`

Yields UTF-8 multipart chunks with one JSON part per payload. The final
payload closes the response. The boundary defaults to `'-'`. An invalid
boundary throws on the first read. Calling `return()` cancels the source.
As with incremental SSE, the encoder leaves error messages intact.

### `createWebSocketRunner<Context = unknown, Metadata = undefined>(options: WebSocketOptions<Context, Metadata>)`

Returns `attach(socket, context, metadata)`. Metadata belongs to the attachment.
The observers also receive the protocol operation ID. When `Context` excludes `undefined`,
pass the initial context even if you supply an initialization hook.

The host negotiates the protocol, checks access and origin, and forwards
text frames to `connection.receive(message)`. If `send` returns a promise,
the adapter waits for it before reading the next result. Protocol or
send failures close the socket. A disconnect cancels active operations.

### `graphqlTransportWs = "graphql-transport-ws"`

Compare the protocol negotiated by your host with this value before
attaching the socket.

### `interface GraphQLWebSocket`

The adapter compares `protocol` with `graphqlTransportWs`, writes JSON
text through `send` and passes a code and short reason to `close`.

### `type WebSocketOptions<Context = unknown>`

WebSockets share the HTTP runner's execution settings, schema validation,
parse cache, trusted documents, additional rules, `onOperation` and `onPhase`.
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

`receive(message)` resolves when the adapter has handled a text frame.
An operation can keep delivering results afterward. Calling `closed()`
on disconnect cancels active operations and initialization timers.
Repeated calls have no effect.
