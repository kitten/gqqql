# LLP 0016: gqqql runner

**Type:** Guide\
**Status:** Active\
**Systems:** Runner, HTTP, Subscriptions, Caching\
**Related:** LLP 0003, LLP 0005, LLP 0009, LLP 0010, LLP 0011, LLP 0015


## Shape

- The runner shares request processing and response encoding across
  transports. `createRunner` returns a Fetch handler, and the Node adapter
  can invoke its shared processing directly. Node-only APIs stay in the
  Node adapter.
- No plugin system and no hook orchestration. Configuration is plain options:
  schema, `context` factory, `parseCache`, `validationCache`, `onPhase`,
  `trustedDocuments` and execution options. Bind features on the schema
  through LLP 0017.

## Scope

- GraphQL over HTTP: GET and POST (HTTP §4.3, §4.4), media types and `Accept`
  negotiation (HTTP §3.1, §4.2, §5.1), and status codes (HTTP §5.4) through
  the runner’s response helpers. Mutations over GET get 405.
- For custom transports, import `serialize`, `httpStatus`, `mediaType`,
  `negotiateMediaType`, `encodeMultipart` and `encodeEventStream` from
  `@gqqql/runner/response`. `httpStatus` returns 422 for a request error
  by default (or 400 if selected), 294 when data and errors are present,
  and 200 otherwise.
- A parse cache keyed by the effective feature profile and exact source
  text. Validation and plan caches are keyed on the parsed
  `Document` object (`WeakMap`) and the schema (LLP 0005, LLP 0009,
  LLP 0015). Document identity for trusted
  documents stays with LLP 0015.
- Incremental delivery under the runtime profile (LLP 0017, LLP 0010), using the response
  encoders. The status code comes from the initial result.
- Instrumentation at phase level only: parse, validate, plan, execute and
  serialise. There is no per-field hook (LLP 0005).
- Subscriptions over SSE first: graphql-sse's distinct connections mode, one
  SSE response per operation with `next` and `complete` events (decided
  2026-11-27, formerly Q36). The core yields event streams. Evidence:
  [transport notes](../docs/support/references/subscription-transports.md).
- WebSocket with the `graphql-transport-ws` sub-protocol is implemented in
  an isolated adapter (Q36). See the WebSocket adapter below.

## Decoded operations

Import `createOperationRunner` from `@gqqql/runner/operation` to run
already decoded queries and mutations. Pass `{ query, operationName?,
variables?, extensions? }` and a host argument `{ context, signal? }`.
The entry accepts null for optional parameters. A non-null `extensions`
value must be an object and is discarded after decoding. The host owns batching, media negotiation, status and encoding. Enabled
incremental operations complete inline. Subscription selection returns
an operation-phase error. Trusted-document admission uses the Fetch entry.

Run native validation first, then the optional `validationRules` on an
otherwise valid document. Snapshot the rule list and keep successful and
failed validation outcomes local to the configured runner, keyed by
parsed document. Use the same 256-entry FIFO parse retention as the HTTP
runner. None of the cached entries depend on context or variables.

Read `OperationResult.phase` as `request`, `parse`, `operation`,
`validation`, `input` or `execution`. A result without data after native
execution is classified as `input`. Supply `formatResult(outcome, host)`
to replace its `GraphQLResult`. The synchronous formatter sees the phase,
selected operation when known, and original result once per returned
outcome. An exception in the formatter or an unexpected execution
exception rejects to the host. Read original causes with
`responseErrorCause` before replacing an error object (LLP 0003).

Keep this entry out of the default Fetch, Node and WebSocket bundles.
The default transports do not import this entry or read its options.
Tie-breaker: performance.

## Decisions

- The Fetch handler defaults to `application/graphql-response+json` when
  `Accept` is absent and returns 406 when negotiation fails. HEAD runs the
  request and discards the body. Subscriptions reject HEAD with 406.
  Mutation requests via GET or HEAD stop before execution.
- Exact modern and legacy JSON media types select their representations directly.
  An exact legacy JSON header also selects the modern JSON fallback
  directly when an error uses a 4xx status. Parameterized, weighted and
  combined ranges use the common negotiation rules.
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
- The default parse cache keeps the most recent 256 insertions. Parse keys
  combine the effective feature profile with the exact query text. The
  runner computes the profile prefix once at construction. The prefix is
  a decimal bit mask followed by `:`, with bits 1, 2 and 4 representing
  fragment arguments, OneOf and incremental delivery. The runner caches
  validation by immutable schema and document,
  and uses the executor's plan cache. Hosts can replace or disable the parse
  and validation caches independently. Tie-breaker: performance.
  A supplied parse cache receives the same profile-scoped keys and
  immutable parsed documents. Its owner controls retention and eviction.
  Runners with the same profile can share a document for the same text.
  Distinct profiles have distinct keys, including when they both accept
  the query. Correctness decides the isolation boundary.
- `createNodeHandler(handle)` in `@gqqql/runner/node` takes the same Fetch
  handler signature for a runner or custom code. The exact handler returned
  by `createRunner` uses native headers, uploads and replies. When its
  context factory runs, it receives a real Fetch Request with the URL,
  headers, disconnect signal and POST body state it would receive through
  Fetch. Custom handlers and wrappers receive real Fetch objects.
- Both kinds of handler use the same Node response writer. It streams encoded
  frames with Node write backpressure, preserves separate cookies and
  custom status text, and cancels the producer on a disconnect. Hosts own
  endpoint routing, transport limits and request-level authorization. The
  runner never stores response data across requests.

Direct Node handling discards unread uploads without destroying the socket
carrying the reply. A corked write can flush without emitting `drain`.
The write callback also marks when borrowed response buffers are reusable.
An optional Fetch context sees an already-consumed body for parsed POST
parameters. The shared transport symbol recognizes the exact runner
handler across ESM and CommonJS. Callable wrappers, including proxies,
use the Fetch entry. That path also accepts callables that block reflection.

In SSE framing, the terminal EventSource event includes an empty data line.
This dispatches the named event without adding another JSON payload to
urql's Fetch stream.

## WebSocket adapter

`createWebSocketRunner(options)` takes its own options and returns a socket attach function. The
`@gqqql/runner/websocket` subpath keeps WebSocket code outside the Fetch,
Node HTTP and SSE paths. The feature-profile runtime exposes the same
factory name.

The attach function takes the selected protocol and socket send and
close functions. The host forwards decoded text to `receive` and calls
`closed` on disconnect. The host can supply connection context at attach
time and owns access control, origin checks and transport limits.
The adapter owns connection initialisation, ping/pong, operation IDs,
result framing and cancellation. It supports query, mutation, subscription
and flagged incremental delivery with the native executor. WebSocket
configuration is independent of HTTP configuration. In particular, a host
that requires HTTP trusted-document admission controls whether to expose
the separate WebSocket endpoint.

When the host returns a promise from `send`, the adapter waits for it
before pulling another result or completing the operation. A host whose
write finishes synchronously can return `void` and continue without a
microtask hop. A client can receive the acknowledgement before the host’s promise settles.
The protocol's Subscribe rule closes with 4401 until the acknowledgement
has been handed to the host's `send`. In particular, receiving
`connection_init` alone does not authorize a same-turn `subscribe`.
Once the write starts, queued operations wait for its settlement and
can be cancelled in the meantime. Correctness decides the handshake boundary.


## Runtime checks at transport boundaries

Decode POST JSON into an unknown value and narrow the document key,
operation name, variables and extensions before forming request parameters.
On GET and HEAD, the URL search API supplies string or null values and
the JSON decoder already checks the object parameters. Construct the same
internal request parameters directly from those results.

Reject an absent query key. An empty ordinary query reaches the parser.
An empty trusted ID or a request with both an ID and query is rejected at
parameter decoding. Parse Fetch and Node URL and body variants the same way. The Node adapter selects the transport protocol from
a public handler and a Fetch response can supply a reader instead of a native
iterator. Body consumption, iterator completion, cancellation and network
errors are runtime states. The HTTP and WebSocket adapters also distinguish
execution results, streams and missing initial payloads when selecting
status, framing and cleanup. Correctness decides those guards.

## Verification and completion

- The [HTTP checklist](../docs/support/http-spec-sections.md#endpoint-conformance-checklist)
  maps the draft's MUST and SHOULD requirements to end-to-end tests or
  records the applicable boundary or gap.
- [WebSocket contract tests](../packages/runner/test/websocket.test.ts)
  cover handshake, operations, streaming, close codes and cancellation over
  loopback.
- Test `packages/runner/test/urql-fetch-source.test.ts` (vitest) sends
  operations through urql's `makeFetchSource` (exported from
  `@urql/core/internal`) against the runner's Fetch API handler. It checks
  that urql reads every `multipart/mixed` incremental payload and every
  `text/event-stream` subscription event (distinct connections mode) the
  runner sends, and that the results urql assembles equal the runner's
  results.
- [Node contract tests](../packages/runner/test/node.test.ts) check
  Fetch interoperability, exact response bytes, backpressure and disconnect
  cleanup for custom and native handlers.
- Use [LLP 0013](0013-benchmark-harness.guide.md#workloads) for native
  Fetch and packed server benchmark commands.
