# LLP 0016: gqqql runner

**Type:** Guide\
**Status:** Active\
**Systems:** Runner, HTTP, Subscriptions, Caching\
**Related:** LLP 0003, LLP 0005, LLP 0009, LLP 0010, LLP 0011, LLP 0015, LLP 0018


## Shape

- The runner lives at `@gqqql/runtime/runner`; the primary package root
  supplies the feature-bound `createGraphQL` facade. The runner entry imports
  its implementation directly, without loading the SDL parser.
- `createRunner` prepares operation state once. Bind independent Fetch and
  Node handlers to the same state through a private, versioned symbol.
  Check runner identity at binding, including across ESM and CommonJS.
  Keep response construction in each adapter and wire policy in the shared
  HTTP processor. Keep Node-only APIs in the Node adapter.
- No plugin system and no hook orchestration. Configuration is plain options:
  schema, `createContext` factory, `batching`, `parseCache`, `onPhase`, `onOperation`,
  `trustedDocuments`, `additionalRules`, `validateSchema`, `formatError`, `formatResult`, `security` and
  execution options, including native objectLoaders. Forward the same loader
  sources/classifiers through Fetch, decoded execution and WebSocket requests;
  introduce no field wrappers or runner-owned loader caches (LLP 0019).
  Set the immutable admission and output policy at
  construction (LLP 0018). Bind features on the schema through LLP 0017.

## Startup schema validation

`RunnerOptions` and `WebSocketOptions` accept `validateSchema?: boolean`, default
`true`. Set it to `false` for production/serverless deployment only when CI
validates the deployed schema and feature profile. Skip only the full startup
schema-validation call. Rebuild foreign indexes and field policies even
when skipping this check. Validate the active schema on both HTTP and WebSocket
before deriving the subscription view. Removing incremental directives before
validation can hide invalid definitions or extension applications.
Typed builder schemas carry explicit construction provenance and skip this full
pass regardless of the option. Structural native origin alone never supplies that
proof. Source availability conveys no validation status. Preserve proof
only on supported variants of the proven owner. Extensions of proven schemas recheck affected
facts or fall back to full validation before preserving proof. Keep
request-document validation, policy resolution and trusted-document
registration unchanged. Invalid trusted sources still fail construction.

Untyped schema builders normally collect `buildErrors` for schema validation; do not
add a separate build-error check when the pass is skipped. Parser, builder,
feature-profile and policy failures can still throw. Invalid schemas can fail
later admission or execution; their runtime behavior is not guaranteed.
Skipping leaves schema validation's identity-keyed weak cache untouched and
never marks a schema valid. A subsequent default or `true` call still validates.

The feature-bound `createGraphQL()` runner factories forward both option types.
Subscription admission uses the standard schema view, while the internal
subscribeWithEventSchema boundary retains the active profile for event list
completion (LLP 0017). This does not enable subscription delivery directives.
Bind `createFetchHandler(runner, options?)` from `@gqqql/runtime/fetch`
or `createNodeHandler(runner, options?)` from `@gqqql/runtime/node` after
construction. Handlers take `http` and `batching` options. Standalone phases and response
helpers do not construct runners.

## Scope

- GraphQL over HTTP: GET and POST (HTTP §4.3, §4.4), media types and `Accept`
  negotiation (HTTP §3.1, §4.2, §5.1), and status codes (HTTP §5.4) through
  the runner’s response helpers. Mutations over GET get 405. Require the
  configured preflight header on GET and HEAD, including trusted IDs.
  Count the encoded target and every exposed upload against byte ceilings.
  The direct Node handler counts bodies for every method. Fetch hosts
  enforce limits on any raw GET or HEAD body they discard before
  constructing the Request (LLP 0018).
- For custom transports, import `serialize`, `httpStatus`, `mediaType`,
  `negotiateMediaType`, `encodeMultipart`, `encodeIncrementalEventStream` and
  `encodeSubscriptionEventStream` from
  `@gqqql/runtime/response`. `httpStatus` returns 422 for a request error
  by default (or 400 if selected), 294 when data and errors are present,
  and 200 otherwise.
- Decoded, Fetch and Node calls share the runner’s bounded parse cache.
  A matching parse proof and successful static validation can travel with
  an immutable parsed document (LLP 0018). Trusted-document admission uses
  a fixed source registry (LLP 0015).
- Incremental delivery under the runtime profile (LLP 0017, LLP 0010), using the response
  encoders. The status code comes from the initial result.
- Time five phases with `onPhase` — parse, validate, plan, execute and
  serialize. Time operation selection for `plan`. Report it after admission
  and deadline setup, before context creation. Include actual schedule
  construction or recipe binding in `execute`. Never build an extra plan
  for observation (LLP 0005).
- Report the selected operation separately with [`onOperation`](#operation-observation).
- Subscriptions use graphql-sse's distinct connections mode, one SSE response
  per operation with `next` and `complete` events. Expose the same framing
  for async iterables of GraphQL results through `encodeSubscriptionEventStream`.
  Serialize concurrent pulls, mask unexpected failures and close the source
  on cancellation. Watch the request through a private dependent signal while
  opening a subscription and reading its events. An earlier request listener
  can stop event propagation without preventing the request signal from
  aborting. Preserve the original signal for formatting callbacks.
  Keep `subscriptionEvents` internal. Evidence:
  [transport references](references.md#graphql-over-http-and-related).
- WebSocket with the `graphql-transport-ws` sub-protocol is implemented in
  an isolated adapter. See the WebSocket adapter below.

## Operation observation

On decoded, Fetch, Node and WebSocket requests, call the optional synchronous
`onOperation({ name, kind, metadata, documentId, batchIndex, operationId })` once after selection, transport and document
checks and deadline setup. Call it immediately after the optional `plan`
notification, before context creation, variable coercion and resolver
work. Rejected selections and documents produce no notification. Invalid
variable values can still fail after notification. Report cache hits and
trusted requests on each use. Skip registration, subscription events and
incremental patches.

Pass the definition's name (a string or `null` for anonymous operations)
and operation kind (`query`, `mutation` or `subscription`). Use the selected
definition even when the request omits `operationName`. Hosts choose anonymous
labels, correlate requests and track completion. Ignore the return value.
Treat a throw as a host failure before execution. Reject decoded calls with
the cause, return a generic HTTP 500 or send a generic terminal WebSocket
operation error. Keep the cause private on the wire (LLP 0018).

Pass the caller's metadata by identity to observers, context creation and
formatters, including on early failures where eligible. Keep it out of
caches, responses and implicit resolver context. Supply
`onPhase(phase, durationMs, metadata, batchIndex, operationId)`. The original
zero-based index is undefined for single objects and whole-batch timings.
A singleton array uses zero. WebSocket observers use the protocol operation
ID and metadata from `attach(socket, context, metadata)` for that connection.
Report the case-sensitive `documentId` after successful lookup, including on
later selection or context errors. Open queries and unknown IDs have no key.
Several keys can refer to a single cached document.

## HTTP batching

Set `batching` on the runner to enable decoded arrays and snapshot a required
positive safe integer `maxOperations` and optional positive safe integer
`maxConcurrency` (default 1). Reject unknown keys. Enable JSON POST arrays
per endpoint with `batching: true`. Reject this flag without runner bounds.
Omission leaves the single-object contract (422 for an array with JSON
negotiation). Keep GET, HEAD and WebSockets single-operation.

Apply normal body framing, byte, UTF-8 and media checks once, including
413 and 415. Require an acceptable `application/json` response for an
array, including absent Accept or a matching wildcard. Return 406 when
excluded, even when modern GraphQL JSON or streaming is acceptable.
Before any GraphQL work, require one through `maxOperations` members
and check every envelope with the runner's ordinary parameter rules.
Return 400 for a bad size, nested array or malformed member. This prevents
a later envelope error from following a mutation write. Tie-breaker: correctness.

Await registry readiness before dispatch. An unknown, well-formed ID is
a member request error. Share the decoded inline path for selection,
validation and execution. Reject subscriptions at selection and complete
enabled incremental queries inline. Return HTTP 200 and a JSON array of
GraphQL results in input order, including errors at any GraphQL phase.
Apply formatting and masking per member, preserving its own causes. Time
serialization of the array once. Registry, formatter and other unexpected
host failures retain the generic HTTP 500 contract.

Share admission and the bounded worker loop between HTTP and decoded
batches. Start members in index order with at most `maxConcurrency` active
per request. Start one worker immediately. When another worker could run,
yield once to the host before adding workers so other requests have a chance
to start. The first worker keeps taking available members. If it finishes
the batch or fails before that turn, settle without waiting for the turn.
Recheck cancellation and remaining work before each start. Keep capacity
limits per batch. Hosts own admission across requests (LLP 0018).

Invoke `createContext` separately with the same metadata
and original member index after validation. Each member owns
its execution, host-visible signals, loader state, budgets and deadline (LLP 0018).
One worker can reuse its private combination of disconnect and batch
failure across successive members when no whole-result formatter is
configured and context creation is absent or always timed. Timed contexts
receive their own composed deadline signal. Give an error formatter a
distinct member signal when an error reaches it. Keep separate member
signals when an untimed context or whole-result formatter can observe them.
On disconnect stop dispatch and propagate cancellation to active work.
Mutation root fields remain serial within their operation. Separate members
can overlap and finish in any order. There is no transaction or rollback.

## Decoded operations

Return a plain `Runner<Metadata>` with `run` and the digest readiness promise
`ready` defined in LLP 0015. Require `createContext` when the resolver context
type excludes undefined. WebSocket attachment retains its own context requirement.
A supplied scalar registry must be a Map. Treat it as readonly.
Both runner factories validate and snapshot [string enum mappings](0009-execution.guide.md#string-enum-mappings)
at construction, including when schema validation is disabled. Use that
snapshot for decoded, Fetch, Node and WebSocket operations, including
trusted documents and all subsequent deliveries.

Call `runner.run(body, { metadata, signal })` with an `OperationBody` or
readonly array. The signal is optional. Allow omission of the host or
metadata exactly when the metadata type includes undefined. Declare the
overloads on a readonly function property so widening the metadata type
cannot bypass the required argument. HTTP handlers
take metadata directly after the native arguments. Hosts own the original
envelopes, negotiation, status and encoding for decoded calls. Discard
optional object extensions after checking their shape. Allow null optional
parameters. Return one outcome for a single body, including a request
outcome for invalid parameters. Preserve array shape and input order.

Check size and normalize all slots before awaiting registry readiness.
Reject disabled, empty, oversized, sparse, nested or malformed arrays before
dispatch with `BatchRequestError` (`disabled`, `size` or `member` and the
offending index when known). Unknown IDs, document errors, context failures
and execution errors stay in their slots. An unexpected host failure stops
queued operations, cancels active siblings and rejects with the cause.
Caller cancellation rejects with its reason even during registration. Detach
the cancelled single operation or batch without interrupting shared registry
verification (LLP 0015).
Never retry writes.

After validation and operation observation, invoke
`createContext({ metadata, operation, signal, documentId, batchIndex })`
once if configured. When a decoded single has neither a caller signal nor
a deadline, create a private signal on first access. Repeated reads return
the same signal. Never share event listeners across operations.
Await promises within the operation deadline. Input
coercion and cost checks follow, so a factory failure takes precedence.
This preserves the executor's plain-root shortcut and avoids suspending
prepared inputs across asynchronous host work. Exclude factory work from
execution timing. Perform authentication needed before parsing at the host.
An enabled
incremental operation completes inline. A subscription returns an
operation-phase error. A trusted runner requires `documentId` in both
the decoded and HTTP entries (LLP 0015). Type the decoded envelope with
a query or document ID and keep the runtime checks. Name the invalid
parameter without echoing client input.

Supply a readonly `additionalRules` list at construction. Rules share the
standard walk and may see invalid documents or unresolved fields. Treat
each rule as a static document check. A successful pass is permanent for
that admitted input, even if the function carries state. Put authorization
and other request-specific checks in request handling. Decoded, Fetch and
Node calls share this policy. Trusted registration runs checks before serving.

Read `OperationResult.phase` as `request`, `parse`, `operation`,
`validation`, `input`, or `execution`. An execute result without data is
classified as `input`. For whole-result policies such as reporting only the
first error, supply synchronous `formatResult(outcome, host)`
at construction to replace the result. It receives the phase, selected
operation when known, original result, metadata, batch index, document ID, context and signal. Read original
causes with `responseErrorCause` before replacing an error object
(LLP 0003). The decoded call rejects if execution or formatting throws
unexpectedly.

For individual errors, supply synchronous `formatError(error, info)`.
Reject configuration of both callbacks at construction. Adapt the per-error
callback once at startup, leaving the unconfigured request path unchanged.
Call it once per readonly response error in order, including in each batch
member and delivery below. For decoded successes with only per-error
formatting configured, return the original outcome directly. Whole-result
formatters still receive successes. Skip per-error formatting on transport rejections,
including invalid body encoding or JSON, unsupported media types and
mutations over GET or HEAD. Preserve existing whole-result handling. Pass
the private `cause`, `phase`, selected `operation`, `context` and `signal`
when available. Include the same metadata, batch index and registered key
as whole-result formatting. Supply the unmodified readonly `errors` array
and zero-based `errorIndex` for each list independently. Reset indices per
member, event, initial result, patch and completion list. Logging and status policy belong to the host.

Returning the same error preserves normal masking. For a replacement,
copy only response fields, supplying the original path and locations when
omitted. Keep result data, extensions and delivery placement. Retain the
original private cause, even when the replacement has its own. Never modify
a shared replacement or use a cause's marker to authorize a new error.
Carry only the replacement's own disclosure decision through the copy.
Keep an abort reason private even if returned by identity. Correctness
decides this boundary. See the [formatter tests](../packages/runtime/src/__tests__/runner.format-error.test.ts).

Fetch and Node use the same formatter before default masking and serialization.
Decoded results apply the same mask (LLP 0018). Early failures skip context creation. Before formatting a context failure, rethrow internal host callback
failures, the operation deadline signal and the aborted request's own reason.
Never disclose the abort reason through a safe marker (LLP 0018).
Treat other context throws and rejections as GraphQL request errors.
Pass the cause to the formatter through `responseErrorCause`, with no context.
Apply normal masking
after formatting. An error clone needs its own `markSafeError` marker (LLP 0018).
Formatting starts once the runner has a GraphQL result. Method
and negotiation rejections use transport handling. HTTP returns a plain
500 if formatting fails before a response starts.

Format each subscription result and the initial incremental result.
Deferred patches with data expose their data and errors to the formatter.
Errors on streamed items and completed work pass as error-only results.
Incremental placement, item arrays, and completion metadata stay with the
transport. If formatting replaces the initial result with a request error,
close pending work and send that error as a single result. A deferred data
patch with no formatted data sends an empty object. A formatter failure
during delivery closes the stream.
Decoded, HTTP and WebSocket runners share synchronous document selection, validation,
scalar preparation and query dispatch. Select inline or streaming execution at runner
construction. The transport selects its accepted operation kinds and acquires resolver
context after validation. Result adaptation runs only when a formatter is configured.
Keep added options on `createRunner` and share their semantics across
decoded, Fetch and Node calls. Measure the default path with options
omitted, for both fresh and repeated query text, before accepting a new
option. Preserve default-path throughput. Tie-breaker: performance.

## Decisions

- The Fetch handler defaults to `application/graphql-response+json` when
  `Accept` is absent and returns 406 when negotiation fails. HEAD runs the
  request and discards the body. Subscriptions reject HEAD with 406.
  Mutation requests via GET or HEAD stop before execution.
- Parse Accept once per request. Apply the same negotiation rules to
  single and combined media ranges, including transport and error fallbacks.
  For a 4xx response selected as legacy JSON, use modern JSON when
  the client did not accept modern JSON, including a legacy-only request.
  Response headers are supplied to the Fetch
  constructor once. Default JSON successes reuse their response initializer,
  with separate headers owned by each response. Tie-breaker: performance.
- SSE subscriptions and incremental transports require an explicit positive
  media range. For a query with no pending work the handler uses an accepted
  JSON representation when available. A JSON-only request to an
  incremental-enabled runner executes inline, including async lists.
  Subscription request errors on an accepted SSE connection travel as
  `next` followed by `complete`. These choices preserve client and HTTP
  semantics. Tie-breaker: correctness.
- Each default HTTP or WebSocket parse FIFO belongs to one runner with a
  fixed feature profile. Key by exact source. Retain at most 256 entries
  and 8 MiB (8,388,608 bytes) of UTF-8 source in total. Both caps are fixed.
  On a miss, parse before eviction. Syntax and parser-limit failures leave
  the FIFO untouched. Serve a source larger than the byte cap uncached,
  preserving resident entries. Otherwise retain the first parser tree in
  place. Treat the document as readonly. Only in development, freeze it
  iteratively to catch accidental writes without another recursive descent.
  On an open request that reuses a complete validation pass, give the
  document three chances to survive eviction. Reset the count on reuse.
  A parse hit alone earns none. On a miss that needs space, move the
  oldest entry to the back and spend one chance if available. Evict it
  instead if it cannot fit beside the new source or has no chances left.
  Limit rotations to one pass over the original residents per insertion,
  then evict in FIFO order. Subtract charges only on eviction. This keeps
  recurring queries through short scans of one-off traffic while ensuring
  stale documents eventually yield their slots. Trusted requests keep
  plain FIFO order. Keep registration independent of FIFO
  residency (LLP 0015). Disable retention with `parseCache: false` on either transport.
  For trusted documents, ignore a supplied host cache and keep the runner FIFO.
  For open requests, accept a synchronous `get` and `set` cache dedicated to
  one runner. Cached documents carry that runner’s security identity.
  Store the readonly AST after the first successful parse and leave cache
  bounds and eviction to the host. Prefix the exact
  source with the effective profile bit mask and `:`. Assign bits 1, 2 and 4
  to fragment arguments, OneOf and incremental delivery respectively.
  Require an exact source and runner-policy parser proof before
  accepting a result from the host cache. Reparse when the proof is absent
  or mismatched (LLP 0018).
- Check the private parser proof and policy identity before reusing validation.
  Retain only a unique policy token on the document so host caches do not keep
  the runner’s compiled field tables alive.
  On the retained root, track standard admission per exact schema and completed
  additional rules by function identity. Hold both kinds of keys weakly.
  Run only missing checks. Preserve independent successes across failures,
  subsets and alternating schema profiles. Never publish incomplete work on
  error cutoff, budget rejection or exception.
  Reuse structural plans for queries and mutations only when the HTTP or
  WebSocket runner verifies the document in its FIFO or host cache. Use a
  runner-local weak document map for host recipes. Limit it to 256 documents
  with attempts, independently of the host's parse cache. Evicting recipes
  leaves parsing and validation proofs intact (LLP 0009). Host eviction releases
  the entry once the document is unreachable, and releasing the runner
  drops the map even when the host keeps the document. For open requests,
  require a validation cache hit covering standard admission and every
  configured additional rule. Use ordinary planning on the request that
  completes missing checks. For trusted requests, match the parser proof to the
  registered source and runner policy. Registration checks `additionalRules`
  before startup preparation and recipe reuse.
  Apply the same recipe admission rules to incremental
  documents (LLP 0009, LLP 0015). An enabled
  profile alone permits reuse. Bind each operation to its own inputs,
  cancellation signal and absolute deadline (LLP 0009). Preserve that
  deadline across context preparation, execution and streamed results.

  Treat native scalar registries as readonly and hooks as pure. Keep at
  most one input plan with the cached document's schema proof. Save
  successful scalar literal preparation during validation. With only enum
  mappings, validate public names as usual and keep the first execution's
  plan request-local. Retain a plan on the first validation hit to avoid
  keeping programs for one-use documents. Require the same scalar
  registry and enum snapshot for input plan reuse. Report
  rejected literals by input coordinate.
  Without a retained document, limit reuse to the current request on either
  transport. Discard trusted registration values
  after admission. See LLP 0008 and the retention boundary in LLP 0005.
- The Node adapter accepts native HTTP/1.1 and HTTP/2 pairs. Use a
  wrapper to supply required metadata per request. Without socket metadata
  in a mock, count incoming bytes directly. Trim only the edges of native
  header values in linear time using HTTP whitespace rules.
- Write directly with Node backpressure and cancel on disconnect, including
  an HTTP/2 stream reset while the session stays open. Hosts own endpoint
  routing, CORS, authorization and quotas outside the endpoint's HTTP
  ceilings. Keep response data local to each request.

Direct Node handling discards unread uploads without destroying the socket
carrying the reply. Wait for write completion before pulling another frame
or ending the response. For a backpressured owned frame, either completion
or `drain` permits the next pull. A corked write can flush without `drain`.
Always wait for completion before reusing a borrowed response buffer.
Cancel the producer on write failure or disconnect.

Yield to the event loop between bounded batches of frames per HTTP response
or WebSocket operation so timers and other connections can run even when
every read and write completes immediately.

In SSE framing, the terminal EventSource event includes an empty data line.
This dispatches the named event without adding another JSON payload to
urql's Fetch stream.

## WebSocket adapter

`createWebSocketRunner(options)` takes its own options and returns a socket attach function. The
`@gqqql/runtime/websocket` subpath keeps WebSocket code outside the Fetch,
Node HTTP and SSE paths. The feature-profile runtime exposes the same
factory name.

The attach function takes the selected protocol and socket send and
close functions. The host forwards decoded text to `receive` and calls
`closed` on disconnect. The host can supply connection context at attach
time and owns access control, origin checks, and frame and connection quotas.
The optional `onConnectionInit(payload)` receives the decoded object, null or
an absent payload. Await its result before acknowledging. Use the returned
connection context for subsequent operations in place of the attach value.
On throw or rejection close as Forbidden without sending the cause. Keep
the attach signature and its context requirement independent of the hook.
Share `parseCache`, `additionalRules`, `onPhase` and `onOperation` with the HTTP options.
Measure serialization of outgoing result frames. Keep both formatters off
the WebSocket options.
The adapter owns connection initialisation, ping/pong, operation IDs,
result framing and cancellation. It supports query, mutation, subscription
and flagged incremental delivery with the native executor. Give the WS
runner the same construction-time security policy, trusted manifest and
configured validation rules as the HTTP runner where the endpoint shares
an admission boundary. Apply masking before framing. HTTP-specific byte
and header checks run only in HTTP adapters (LLP 0018).

When the host returns a promise from `send`, the adapter waits for it
before pulling another result or completing the operation. A host whose
write finishes synchronously can return `void` and continue without a
microtask hop. A client can receive the acknowledgement before the host’s promise settles.
The protocol's Subscribe rule closes with 4401 until the acknowledgement
has been handed to the host's `send`. In particular, receiving
`connection_init` alone does not authorize a same-turn `subscribe`.
Once the write starts, queued operations wait for its settlement and
can be cancelled in the meantime. Keep the operation ID
reserved until terminal delivery or client cancellation. Allow cancellation
before publishing even a synchronous result. Suppress further frames for a
cancelled operation even if the client reuses its ID. Send a terminal `error`
for request failures and `complete` after the last execution result.
If an error returned in a result cannot be encoded as a terminal `error`
frame, release the ID without sending a frame and keep the socket open.
Close the socket with the WebSocket internal error code if a thrown failure
cannot be encoded as a terminal `error` frame or if any host send fails.


## Runtime checks at transport boundaries

Decode a single Fetch body chunk through its byte view, preserving its offset and
length without copying the backing buffer. Join multiple chunks before decoding.

Decode POST JSON into an unknown value and narrow the document key,
operation name, variables and extensions before forming request parameters.
On GET and HEAD, the URL search API supplies string or null values and
the JSON decoder already checks the object parameters. Construct the same
internal request parameters directly from those results.

Reject an absent query key. An empty ordinary query reaches the parser.
An empty trusted ID or a request with both an ID and query is rejected at
parameter decoding. Parse Fetch and Node URL and body variants the same way. Body consumption, iterator completion, cancellation and network
errors are runtime states. The HTTP and WebSocket adapters also distinguish
execution results, streams and missing initial payloads when selecting
status, framing and cleanup. Correctness decides those guards.

## Verification and completion

- Exercise [both FIFO limits](../packages/runtime/src/__tests__/document.test.ts)
  exactly at capacity and one byte over. Include multibyte sources, failed
  parses, oversized bypass, multiple evictions and host-controlled eviction.
  Check that a cache hit avoids parsing and a completed pass avoids replay.
- The [decoded suite](../packages/runtime/src/__tests__/runner.decoded.test.ts) covers invocation isolation, trusted keys, context order and cancellation.
- The [batch suite](../packages/runtime/src/__tests__/runner.batching.test.ts)
  and Node tests exercise envelope admission, ordered output, member isolation
  and disconnects. Run the [HttpBatch model](../packages/runtime/tla/HttpBatch.tla)
  for changes to batch scheduling.
- The [HTTP checklist](references.md#endpoint-conformance-checklist)
  routes the ordinary HTTP contract to end-to-end tests.
- [WebSocket contract tests](../packages/runtime/src/__tests__/websocket.test.ts)
  cover handshake, operations, streaming, close codes and cancellation over
  loopback.
- Test `packages/runtime/src/__tests__/response.urql-fetch-source.test.ts` (vitest) sends
  operations through urql's `makeFetchSource` (exported from
  `@urql/core/internal`) against the runner's Fetch API handler. It checks
  that urql reads every `multipart/mixed` incremental payload and every
  `text/event-stream` subscription event (distinct connections mode) the
  runner sends, and that the results urql assembles equal the runner's
  results.
- [Node contract tests](../packages/runtime/src/__tests__/node.test.ts) check
  Fetch interoperability, exact response bytes, backpressure and disconnect
  cleanup for custom and native handlers. Check that the event loop advances
  before a long streamed list finishes and that all items arrive in order.
- Use [LLP 0013](0013-benchmark-harness.guide.md#workloads) for native
  Fetch and workspace-built server benchmark commands.
