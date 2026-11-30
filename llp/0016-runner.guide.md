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
  schema, context factory, caches, instrumentation callbacks, flags.

## Scope

- GraphQL over HTTP: GET and POST (HTTP §4.3, §4.4), media types and `Accept`
  negotiation (HTTP §3.1, §4.2, §5.1), and status codes (HTTP §5.4) through
  the runner’s response helpers. Mutations over GET get 405.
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

The separate `@gqqql/runner/operation` entry serves an already decoded
query or mutation and returns one structured result. The host supplies
context and cancel signal and owns batch policy, media negotiation,
HTTP status and serialization. With the incremental profile, complete the
operation inline. Subscription sources remain on the streaming transports.
The decoded entry accepts query text. Trusted-document endpoints keep the
existing registration and dispatch entry.

Run native validation first, then the configured validation rules on an
otherwise valid document. Snapshot the rule list and keep successful and
failed validation outcomes local to the configured runner, keyed by
parsed document. Use the same 256-entry FIFO parse retention as the HTTP
runner. None of the cached entries depend on context or variables.

Report request, parse, operation selection, validation, input preparation,
and execution phases independently of changes to the result. Input
preparation failures have no data after successful operation selection and
validation. An optional synchronous result formatter receives the result,
selected operation when known, and host context before serialization.
Invoke it once per returned outcome, outside the execution error handler.
Unexpected exceptions reject to the host. LLP 0003's response error causes
remain available on the original errors.

Keep this entry out of the default Fetch, Node and WebSocket bundles.
Default requests take the existing paths and perform no checks for decoded
operation options. Tie-breaker: performance.

## Decisions

- The Fetch handler defaults to `application/graphql-response+json` when
  `Accept` is absent. It returns 406 when no offered representation is
  acceptable, uses the legacy JSON fallback in HTTP §5.1, and sends a
  bodyless HEAD response with the corresponding GET status and headers.
  Mutation requests via GET or HEAD stop before execution.
- An absent Accept header takes the default representation. Exact modern
  and legacy JSON media types select their representations directly.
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

Keep the distinction between absent and empty search values, the trusted
identifier registry and query-text prohibition, and the Fetch and Node URL
and body variants. The Node adapter selects the transport protocol from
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
- LLP 0013 compares the runner, Yoga + graphql-js, and Yoga + shim on the same
  GET and POST workloads.
