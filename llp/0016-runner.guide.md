# LLP 0016: gqqql runner

**Type:** Guide\
**Status:** Active\
**Systems:** Runner, HTTP, Subscriptions, Caching\
**Related:** LLP 0003, LLP 0005, LLP 0009, LLP 0010, LLP 0011, LLP 0015

## Intent and status

`@gqqql/runner` (placeholder name) is gqqql's own counterpart to
graphql-yoga: a GraphQL runner and middleware that uses gqqql's packages
directly, without the shim or graphql-js shapes, for the highest
performance. It is prioritised over the shim. When both are pending, the
runner comes first; the shim is a compatibility layer for existing
libraries (LLP 0011).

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
  the `@gqqql/response` helpers. Mutations over GET get 405.
- A parse cache that uses the source string itself as the `Map` key, so no
  identity is computed. Validation and plan caches are keyed on the parsed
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
  an isolated adapter (Q36). See the proposed API below.

## Decisions

- The Fetch handler defaults to `application/graphql-response+json` when
  `Accept` is absent. It returns 406 when no offered representation is
  acceptable, uses the legacy JSON fallback in HTTP §5.1, and sends a
  bodyless HEAD response with the corresponding GET status and headers.
  Mutation requests via GET or HEAD stop before execution.
- An absent Accept header or exact modern JSON media type takes the default
  representation directly. Parameterized, weighted and combined ranges use
  the common negotiation rules. Response headers are supplied to the Fetch
  constructor once. Default JSON successes reuse their response initializer,
  with separate headers owned by each response. Tie-breaker: performance.
  [Measured Fetch comparisons](../docs/support/core-performance-second-pass.md#fetch-runner)
- SSE subscriptions and incremental transports require an explicit positive
  media range. For a query with no pending work the handler uses an accepted
  JSON representation when available. A JSON-only request to an
  incremental-enabled runner executes inline, including async lists.
  Subscription request errors on an accepted SSE connection travel as
  `next` followed by `complete`. These choices preserve client and HTTP
  semantics. Tie-breaker: correctness.
- The default parse cache keeps the most recent 256 insertions and indexes by
  source text. The runner caches validation by immutable schema and document,
  and uses the executor's plan cache. Hosts can replace or disable the parse
  and validation caches independently. Tie-breaker: performance.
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

Keep request-origin parsing uncached. The one-entry Host and scheme
memo showed overlapping loopback results even with a stable Host.
[Measurements](../docs/support/performance-continuation.md#node-request-origin-memo).

## WebSocket adapter

Open question Q41 asks Phil to confirm the proposed `@gqqql/runner/websocket` subpath and
`createWebSocketHandler(options)` name and shape. The implementation uses
those names provisionally. A separate entry is recommended because the
Fetch handler, Node HTTP adapter and SSE path can load and run without any
WebSocket code. The adapter accepts sockets after the host handles the
upgrade and negotiates `graphql-transport-ws`. The review alternative is
`createWebSocketRunner`, since this factory takes its own options and
returns a socket attach function. By comparison, `createNodeHandler` takes
an existing Fetch handler. Q41 remains open for Phil.

The handler attaches to a socket with its selected protocol and send and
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
Queued operations start after settlement and can be cancelled in the meantime. See
[the paired measurements](../docs/support/performance-continuation.md#websocket-result-writes).

## Not in scope

A plugin system, routing beyond the GraphQL endpoint, federation, and
graphql-js compatibility. Hosts that need graphql-js plugins use yoga with
the shim.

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
  loopback. [Built runner measurements](../docs/support/node-direct.md#websocket-isolation)
  check that the Fetch, Node HTTP and SSE paths incur no WebSocket cost.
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
  GET and POST workloads. See [built entry point measurements](../docs/support/llp-0011-benchmarks.md).
