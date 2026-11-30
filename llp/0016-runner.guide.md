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
  an isolated adapter (Q36). See the proposed API below.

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

Compare all six ESM and CommonJS JavaScript outputs for those transports
against `74f0804`. The outputs match byte for byte. On Node 22.23.5 and
Apple M3 Ultra, run fresh processes in baseline, updated, updated,
baseline order with one second warmup and four 420 ms laps. Check the
complete response and status on each Fetch workload. Hot Hello pooled
medians are 112,929 and 112,364 ops/s. Fresh Hello measures 64,072 and
63,209 ops/s. Fresh multi-root measures 35,937 and 36,356 ops/s. Hot
multi-root is noisy and initially measures 84,016 and 82,338 ops/s.
The two longer repeated pairs pool to 83,908 and 79,056, then 85,116
and 84,822 ops/s. When both labels load the same installed artifact
directly, paired hot multi-root changes range from -3.5% to +2.3%.
The decoded options add no work to the default bundles.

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
  [Paired HTTP measurements](0013-benchmark-harness.guide.md#reuse-exact-json-selection-on-request-errors)
  cover bare Node and Fastify. Response headers are supplied to the Fetch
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

Keep request-origin parsing uncached. The one-entry Host and scheme
memo showed overlapping loopback results even with a stable Host.
[Measurements](../docs/support/performance-continuation.md#node-request-origin-memo).

## Fastify and Mercurius transport trials

The [reference sources](../docs/support/references/fastify-mercurius.md)
cover Fastify 5.12.8 and Mercurius 16.13.0. Their route dispatch selects
a method, parser and schema before the GraphQL handler runs. In gqqql
the host already routes to a handler whose schema is fixed at
construction. Adding host routing here would duplicate that work.

The Fastify body path accumulates raw bytes and decodes after reading
the upload. The direct Node path already keeps the first buffer and
concatenates only when multiple buffers arrive. Body consumption and
validation still precede resolver execution. The response path uses
one terminal write for a buffered string and a separate backpressured
path for a stream. The trials below distinguish framing from response
serialization.

The existing caches already give repeated source strings the same
parsed document, validation result and execution plan. Mercurius's
threshold and adaptive JIT reuse a compiled operation after cache
hits. The runner uses the interpreter's existing operation cache.
The [execution and serializer evidence](0009-execution.guide.md#v8-feedback-in-wide-execution-and-serialization)
and [JIT trials](0014-optional-jit.guide.md) cover those costs independently.

### Node POST URL and upload

The direct-path trial used an ASCII host and port check to skip
constructing a URL for an origin-form POST. Other targets used the
original URL checks, and the Fetch context still received a real,
normalized Request. The upload trial used a readable-event collector
for fresh incoming streams. Like the existing iterator path, it
kept one buffer as-is and aggregated only when more arrived. It
waited for completion and retained the iterator for streams already
in use by middleware.

The combined screen changed Node POST from 16,794 to 16,391 req/s
and sampled allocation from 39,821 to 36,160 bytes per request.
Unchanged custom Fetch and streaming controls varied by more than
23%, so the screen did not establish a throughput effect. The
split repeat used two fresh processes per revision in mirrored
order, with four 360 ms laps each and exact response preflights.

| Node case | Baseline req/s (range) | URL-only req/s (range) | Upload-only req/s (range) |
|---|---:|---:|---:|
| GET | 27,066 (26,160–27,685) | 27,174 (26,739–27,553) | 26,478 (24,649–27,762) |
| POST | 23,778 (23,484–24,190) | 23,942 (23,384–24,452) | 24,229 (22,561–24,801) |
| POST with Fetch context | 20,137 (19,751–20,254) | 19,433 (18,387–20,398) | 20,595 (20,335–20,888) |

The URL-only POST median rose 0.7%, while the context median fell
3.5%. Keep the existing URL parser. The upload candidate cut
sampled POST allocation from 40,051 to 37,000 bytes per request.
A 32-connection repeat confirmed the allocation reduction
(39,113 to 36,220 bytes) but did not establish a throughput gain.
POST went from 26,609 (22,447–29,456) to 23,766 (17,382–26,486)
req/s and the unchanged GET path fell 14.9%. That trial retained
the iterator until the later load and loopback comparisons below.
Performance decides both trials.

### Fresh Node uploads and exact JSON negotiation

The direct Node handler collects a fresh incoming POST with readable
events. It keeps the first chunk, concatenates only when more arrive,
and removes its listeners on end, error or premature close. Streams
already in use retain iterator consumption. Both paths use the same
UTF-8 decoding and JSON validation, and a prematurely closed upload
does not reach execution.

An exact `application/json` Accept value already identifies the legacy
JSON representation. It takes the direct response path. Other spellings,
weighted or combined ranges, and streaming media still use general
negotiation. Status, headers and body remain those of the chosen
representation. The [recheck](0013-benchmark-harness.guide.md#direct-node-runner-candidate-recheck)
covers both GET and POST. Performance decides.

### Content-Type dispatch

Fastify caches normalization and parser selection for configurable
media types. This runner selects one JSON parser, so the trial used
exact comparisons for the bare JSON type and its UTF-8 form. The
existing parser handled other spellings, parameters and errors.
All 15,600 differential header cases matched.

The built transports ran four 430 ms laps per process in two ABBA
processes per revision. The mixed fixture rotated bare JSON, exact
UTF-8 JSON, mixed-case quoted UTF-8, and a parameterized type.
Each form checked exact authored bytes before timing.

| POST case | Baseline ops/s (range) | Exact-dispatch ops/s (range) |
|---|---:|---:|
| Fetch, exact | 90,610 (89,486–91,362) | 90,620 (86,932–91,633) |
| Fetch, mixed | 88,156 (84,556–89,827) | 88,132 (83,825–89,067) |
| Node, exact | 17,290 (17,068–17,622) | 17,339 (16,786–17,380) |
| Node, mixed | 17,308 (17,098–17,407) | 17,311 (16,827–17,491) |

The largest median gain was 0.28%, within the observed ranges.
Keep one parser without a header cache or exact-dispatch branch.
Performance decides.

### Immediate execution result and Fetch initializer

The shared runner trial skipped an await when execution returned a
completed value. With 280 ms laps in serial ABBA order, Fetch GET
went from 145,683 to 147,043 ops/s and async POST from 75,038 to
77,253. The 1,024-row Fetch JSON case went from 2,066 to 2,238
ops/s with overlapping ranges. On repeat it went from 1,997 to
1,969. Fetch GET moved from 135,468 to 124,558 while the unchanged
Yoga control fell 6.3%. Node GET's baseline spread in the repeat
was 1,467–19,372 ops/s, and Node POST fell from 17,140 to 16,329.
Keep the shared await because the first gains did not repeat
against controls. Performance decides.

A cached `Headers` instance in the Fetch success initializer
raised the GET median from 139,792 (131,580–149,567) to 150,593
(149,007–152,843) ops/s. The unchanged Yoga control moved from
58,094 to 63,226, a larger relative change. POST rose 1.8% with
overlapping ranges, while the POST control rose 10.3%. Keep the
existing reusable record initializer. Performance decides.

### Cancellation and buffered Node replies

Fastify creates its request signal on first access. The direct
runner needs the signal during request processing, including before
execution if the request fails or a context is installed. A lazy
controller and listener still produced 100 controllers and 100
`close` listeners for 100 normal GETs, and the same counts for an
independent 100 syntax failures. Controller and signal constructors
were 0.15% of self samples in the mixed loopback profile. Keep the
existing disconnect handling because the trial saved no allocations
in either observed class. Correctness decides when the signal
becomes available.

The buffered response trial supplied UTF-8 Content-Length before
the existing `end(body)` call. At fixed counts, both revisions
performed one socket write batch per buffered reply. Content-Length
reduced the batch from five entries to two. The trial respected
host-supplied framing and left HEAD, SSE, multipart and custom Fetch
body streams on their current paths.

The first loopback comparison moved GET from 19,959 to 20,819
req/s and POST from 17,181 to 18,803, with overlapping ranges.
The 425 ms repeat moved GET from 21,004 to 21,210 and POST from
15,407 to 18,783. The unaffected SSE control rose from 12,437
to 14,565 in that repeat. A 36 KiB UTF-8 GET moved from
5,723 (5,503–5,790) to 5,707 (5,424–5,786), while sampled
allocation rose from 80,806 to 130,359 bytes per reply. Keep
the current buffered writer and its generated framing. The
small-request gains did not separate from the controls, and the
large-body allocation increased. Performance decides.

## Document cache comparison

The [deterministic cache fixture](../bench/runner-cache-mix.mjs) uses
named client documents with scalar, variable-driven and fragment-based
projections. The stable mix revisits 96 documents. The rollout mix
retains a common catalog across four release windows and changes each
window's secondary catalog. The long tail combines 64 popular documents
with a wider recurring catalog. The latter two mixes introduce new
one-off documents on every pass. These are synthetic traffic models.

The Fastify 5.12.8 Content-Type and content-type parser caches each use
FIFO/100. They cache parsed header values and parser dispatch respectively.
Mercurius 16.13.0 uses a Map-based LRU for successfully validated query
documents and a separate cache for validation failures. Each defaults to
1,024 entries and a total key budget of 1,048,576 UTF-16 code units.
The budget counts source text and does not measure heap retention. A hit
deletes and reinserts the Map entry. Insertion computes the key weight,
stores a wrapper and evicts until both limits hold. The valid-document
fixture stays within the text budget, so the upstream cache reproduces
the count-only LRU hit counts.

| Mix | FIFO/256 | LRU/256 | FIFO/1024 | LRU/1024 |
|---|---:|---:|---:|---:|
| Stable | 4000 / 4096 | 4000 / 4096 | 4000 / 4096 | 4000 / 4096 |
| Rollout | 2615 / 2632 | 2888 / 2962 | 3072 / 3717 | 3072 / 3849 |
| Long tail | 1948 / 1984 | 2304 / 2372 | 2607 / 2716 | 2676 / 2933 |

Each cell gives hits from an empty cache, then hits after one full pass.
Each pass has 4,096 requests. A larger cache and recency both reduce
misses in these traces. At 256 entries, recency eliminates 330 rollout
misses and 388 long-tail misses on the second pass. The stable mix
isolates the cost of refreshing entries when every measured lookup hits.
Use the full runner's default mode across builds for the native
comparison. The injected policies let one build screen the full
policy and capacity matrix. The Mercurius HTTP cases also include
framework, GraphQL engine and response costs.

[The driver](../bench/runner-cache.mjs) checks authored response bytes
on both HTTP stacks and replays the exact operation order over one
keep-alive connection. The cache-only cases use a shared sentinel
payload to isolate lookup, refresh, insertion and eviction. The
retained mode reports post-GC heap growth with the server alive after
two verified passes. Compare with each stack's own cache-off control
in fresh processes to account for heap growth outside the cache.

```sh
pnpm run build
pnpm --filter ./bench run compat baseline --prepare-mercurius
# Set fixture to the printed compatibility fixture path.
pnpm exec node bench/runner-cache.mjs simulate "$fixture"
pnpm exec node bench/runner-cache.mjs preflight "$fixture"
pnpm exec node --expose-gc bench/runner-cache.mjs retained "$fixture" long-tail runner-default
pnpm exec node bench/runner-cache.mjs measure "$fixture" stable cache-fifo-256
pnpm exec node bench/runner-cache.mjs measure "$fixture" rollout runner-default
pnpm exec node bench/runner-cache.mjs measure "$fixture" rollout mercurius-default
```

Native baseline and candidate replayed five measured passes per
process in ABBA order on Node 22.23.5, with the same trace hashes.
The other HTTP policies ran five passes each as capacity controls.
All figures are serial loopback requests per second.

| Mix | Native FIFO/256 (range) | Native LRU/256 (range) | Runner FIFO/1024 | Runner LRU/1024 | Stock Mercurius LRU/1024 |
|---|---:|---:|---:|---:|---:|
| Stable | 17,526 (15,918–17,753) | 17,527 (16,341–17,671) | — | — | — |
| Rollout | 15,188 (13,649–15,820) | 15,512 (13,960–16,185) | 15,927 | 16,588 | 14,768 |
| Long tail | 14,879 (13,287–15,198) | 15,363 (12,738–15,756) | 15,400 | 15,255 | 11,633 |

The cache-only rollout rate fell from 18.47 to 15.04 million
lookups per second when refreshing hits. The long-tail rate fell
from 13.97 to 12.74 million. In the full runner, the extra hits
offset those costs, but the 2.1% rollout and 3.3% long-tail gains
overlapped the baseline ranges. Stable was flat.

On the long-tail trace, median post-GC heap growth above each
stack's cache-off control was 1.58 MB for native FIFO/256,
7.14 MB for runner FIFO/1024, 7.15 MB for runner LRU/1024,
and 7.86 MB for stock Mercurius LRU/1024. The independent
256-entry replay measured 1.51 MB for FIFO and 1.22 MB for
LRU with overlapping ranges. These deltas include retained
documents, validation and execution plans and other effects of
cache hits. The Mercurius throughput comparison also includes
its framework and engine.

Keep FIFO/256 as the runner default. Recency saved misses in the
synthetic traces but did not establish a repeatable full-request
win. Quadrupling capacity gained more on rollout at the expense
of substantially more retained heap. Hosts already supply a
custom cache when their document mix warrants it. Performance
decides.

### Profile-scoped parse-cache measurements

The [Fetch benchmark](../bench/runner-profile-cache.mjs) reuses the
`hello`, `wide`, and `mixed-192` queries and compares response bytes
before timing. It sends fresh POST requests against warm runner-owned
and caller-owned maps. The final build keeps parsing and eviction out
of the hit path and binds optional parse timing once when the runner
is created. It retains no auxiliary key cache.

Compare `4337ba3` with this change in serial baseline/change/change/
baseline order on Apple M3 Ultra, Node 22.23.5. Each revision has six
720 ms laps. Results are median requests per second with observed ranges.

| Workload | Cache | Previous main | Profile-scoped keys | Change |
|---|---|---:|---:|---:|
| hello | runner | 102,113 (100,873–103,719) | 101,413 (89,278–102,893) | −0.7% |
| hello | caller | 101,784 (100,110–103,203) | 101,320 (99,077–102,680) | −0.5% |
| wide | runner | 7,021 (6,946–7,117) | 7,010 (6,933–7,047) | −0.2% |
| wide | caller | 7,051 (6,863–7,114) | 7,007 (6,781–7,045) | −0.6% |
| mixed-192 | runner | 5,658 (5,574–5,691) | 5,636 (5,535–5,696) | −0.4% |
| mixed-192 | caller | 5,663 (5,463–5,705) | 5,631 (5,475–5,648) | −0.6% |

All six ranges overlap. The first version, which put miss handling in
the lookup function, lost about 2.9% on mixed-192. Reusing the last
compound key still lost 2.8–3.1% on the same workload. Keeping miss
handling separate reduced that loss to 1.2–1.3%. Binding the optional
timing wrapper at construction reduced the observed difference to
within the run's noise. Performance decided the hit-path structure.

## WebSocket adapter

Phil chose `createWebSocketRunner(options)` for Q41 on 2026-11-29. The
factory takes its own options and returns a socket attach function. The
`@gqqql/runner/websocket` subpath keeps WebSocket code outside the Fetch,
Node HTTP and SSE paths. The feature-profile runtime exposes the same
factory name. The rename replaces the provisional `createWebSocketHandler`
export and leaves the existing options and socket protocol intact.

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
The protocol's Subscribe rule closes with 4401 until the acknowledgement
has been handed to the host's `send`. In particular, receiving
`connection_init` alone does not authorize a same-turn `subscribe`.
Once the write starts, queued operations wait for its settlement and
can be cancelled in the meantime. Correctness decides the handshake
boundary. See
[the paired measurements](../docs/support/performance-continuation.md#websocket-result-writes).

### Protocol differential readings

The [seeded HTTP comparison](../bench/differential/http.test.ts) drives
the Fetch runner, the native Node adapter and graphql-http 1.23.1 with
GraphQL.js 17.1. It checks Fetch and Node for identical status,
Content-Type, Allow and body, then checks each observed reference
difference independently.

| Boundary | gqqql reading | graphql-http 1.23.1 observations |
|---|---|---|
| Accept negotiation | HTTP §4.2 permits a server default for a missing header. The runner defaults to modern JSON, respects quality values and explicit exclusions, and resolves wildcard ties in server preference order under HTTP §5.1. | Defaults to legacy JSON for absent and wildcard ranges, and selects the first supported listed type in the tested weighted and zero-quality cases. |
| GET optional parameters | HTTP §4.3 treats an empty option as omitted and preserves the literal operation name `null`. | Rejects a request with empty variables, extensions and operation name in the fixture. |
| Request body encoding | HTTP §3.1 and §4.4 require the UTF-8 JSON encoding. The runner accepts a quoted UTF-8 charset and ignores an unrecognized media parameter. Ill-formed UTF-8 fails before execution. | Rejects the quoted and unrecognized parameters and replaces the fixture's malformed byte with U+FFFD before decoding JSON. |
| Status and response media | HTTP §5.4 supplies 294 for execution with errors and the runner uses 400 for syntax failures and 422 for other malformed GraphQL parameters or request errors. HTTP §5.1's legacy fallback uses legacy JSON for 2xx and modern JSON for GraphQL error responses with 4xx. | Returns 200 for field errors, root-null execution and variable coercion errors, 400 for several modern request errors, and 200 for legacy document syntax, validation and operation selection errors. |
| Method handling and transport failures | The runner provides a bodyless HEAD response. HTTP §5.1 requires a Content-Type for a GraphQL body, including on a rejected GET mutation. The runner declares its plain transport failures and GraphQL errors separately. | Rejects HEAD and omits Content-Type on the tested GET mutation with a GraphQL error body. It emits empty bodies for several transport failures. |

These comparisons leave the runner's existing HTTP choices in place.
Correctness decides prioritization, decoding and response shape. HTTP
§1 leaves SSE and multipart to the separate transport gates here.

The [seeded WebSocket comparison](../bench/differential/websocket.test.ts)
drives both adapters with JSON protocol messages. It asserts close codes,
frame order for each operation, request versus execution errors,
cancellation and source cleanup. Both adapters can receive a request
after delivering an acknowledgement while the host write is still
pending. gqqql delays execution until that write settles.

For failed variable coercion, gqqql sends a terminal `error` with no
data. graphql-ws 6.4.3 with GraphQL.js 17.1 sends a request-error result
in `next` followed by `complete`. The protocol permits an `error` before
execution. A rejected subscription pull also terminates both operations
after the events already delivered. gqqql masks the thrown message and
closes the source once, while the reference exposes the message and
does not call `return` on that failed source. On cancellation the reference
can call `return` more than once. gqqql keeps its single-cleanup policy in
[LLP 0009](0009-execution.guide.md#subscription-source-failures).
The socket stays open after these operation-level errors.

### Acknowledgement dispatch measurements

[The loopback WebSocket harness](../bench/websocket.mjs) checks exact
acknowledgement, result and completion bytes. Compare `01a8a8b` and the
dispatch fix on Apple M3 Ultra, Node 22.23.5, in serial
baseline/change/change/baseline order with six 600 ms laps per revision.
Repeat in reverse order with six 900 ms laps. Values are median
operations per second with observed ranges.

| Host write and workload | Baseline, first pass | Dispatch check, first pass | Baseline, retest | Dispatch check, retest |
|---|---:|---:|---:|---:|
| Synchronous, query | 33,793 (33,695–34,219) | 33,364 (32,924–33,507) | 33,495 (33,057–33,762) | 33,593 (32,491–34,402) |
| Synchronous, 16-event subscription | 9,450 (9,325–9,496) | 9,448 (9,216–9,547) | 9,545 (9,466–9,593) | 9,437 (9,363–9,547) |
| Promise, query | 32,617 (32,062–32,790) | 32,123 (31,879–32,203) | 32,149 (31,851–32,381) | 32,140 (31,772–32,571) |
| Promise, 16-event subscription | 8,763 (8,599–8,914) | 8,679 (8,441–8,796) | 8,615 (8,499–8,689) | 8,710 (8,557–8,839) |

The synchronous query's first ranges separated at −1.3%. The longer
retest reversed the median change to +0.3%, and every retest range
overlapped. Fetch controls for `hello`, `wide`, and `mixed-192`
with both caches had overlapping ranges and medians from −1.2% to
+1.9%. Nested defer and wide-stream controls for consumption and early
return also overlapped, with medians from −0.6% to +3.2%.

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
