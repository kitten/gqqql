# POC milestone review triage

The first independent review used the clean baseline `f3f4d2c`.

## Local reproductions

| Finding | Disposition | Evidence |
|---|---|---|
| A WebSocket operation could execute before an asynchronous `connection_ack` send completed. | Fix. Track initialization and acknowledgement separately. Keep the provisional names. | On the baseline, a held acknowledgement send allowed one resolver call and emitted `next` then `complete` before the acknowledgement. The fixed runner rejects an early operation with 4401 and a repeated initialization with 4429. All 12 WebSocket tests pass. [Protocol](https://github.com/enisdenjo/graphql-ws/blob/98b3e23fc7e1734787bf0faf9e5c2557beb941b4/PROTOCOL.md#subscribe) · [Contract tests](../../packages/runner/test/websocket.test.ts) |

The WebSocket benchmark exercised built ESM entries on Node 22.23.5 over an
in-process asynchronous mock transport. Each lap includes opening a
connection, one acknowledgement, all responses and disposal. The sequence
was baseline/fix/fix/baseline, with four counted 300 ms laps and one warm-up
per process. Throughput is operations per second. The runtime bundles for
Fetch and Node HTTP matched byte for byte across both ESM and CommonJS.

| Operations per connection | Baseline median (range) | Fixed median (range) |
|---|---:|---:|
| 1 | 71,681 (69,960–74,033) | 72,822 (70,061–73,284) |
| 16 | 75,488 (72,195–78,309) | 76,714 (74,432–77,108) |

## Round 1

Claude Opus 5.5 reviewed the clean `f3f4d2c` checkout. Its probes covered
parser edge cases, schema rules absent from the pinned kit, coercion,
execution, the HTTP runner, and the shim. The reviewer used existing build
artifacts and left the checkout unchanged.

| Finding | Disposition | Evidence or reason |
|---|---|---|
| HTTP runner accepted both fallback resolver options without forwarding them. | Fix. Forward both to native execution and subscriptions. | Fetch and loopback Node tests compare query and SSE outputs with fallback and explicitly configured resolvers. [Runner tests](../../packages/runner/test/node.test.ts) |
| Default tests do not run the published specification examples. | Fix. Require the separate spec-example gate for conformance-sensitive changes and milestone verification. | The hash-checked fixture remains locally generated to preserve the MIT-only repository. [Contributor rules](../../AGENTS.md) · [Fixture instructions](../../verification/spec-examples/README.md) |
| Each WebSocket operation reparsed and revalidated its document, preventing plan reuse. | Fix. Bound caches to 256 sources per WebSocket handler and reuse validation results separately for standard and incremental documents. | The same source can select a subscription or an incremental query, with different validation results. [WebSocket tests](../../packages/runner/test/websocket.test.ts) |
| Requirements said there were no open questions. | Fix. Point to the current question list. | Q41 remains open. [Open questions](open-questions.md) |
| The RFC snapshot described suppression of errors below a nulled position as switchable. | Fix. Record the actual LLP 0009 decision in the snapshot. | [RFC snapshot](rfcs.md) · [Execution LLP](../../llp/0009-execution.guide.md) |
| The rejected JIT still shipped an empty workspace package, and a preliminary experiment distracted from the decision. | Fix. Remove the stub and archive the earlier measurement with the experiment evidence. | [JIT decision](../../llp/0014-optional-jit.guide.md) · [Experiment report](llp-0014-projection-completion.md) |
| Error formatting retains a cause in a WeakMap for shim consumers. | Reject removal. The association preserves original errors for shim masking and diagnostics. | Writes occur on the error path. Normal execution adds no cause tracking or source positions, and Q37–Q39 stay intact. [Errors](../../packages/errors/src/index.ts) · [Shim LLP](../../llp/0011-graphql-js-shim.guide.md) |

### Q41

The reviewer endorsed the separate `@gqqql/runner/websocket` entry, following
`@gqqql/runner/node`. It noted that `createNodeHandler` adapts an existing Fetch
handler, while `createWebSocketHandler` creates its own runner and returns a
socket attach function. The reviewer suggested either adapting an existing
runner or calling the dedicated factory `createWebSocketRunner`. Sharing
HTTP runner options or changing either public name is out of scope for these
fixes. The WebSocket implementation retains the provisional API pending Phil's
decision. [Q41](open-questions.md)

### Runner benchmark rerun

Built ESM entries at `f3f4d2c` and `4cc57ea` ran on the same Apple M3 Ultra
with Node 22.23.5 in baseline/fixed/fixed/baseline order.
The HTTP workloads use the existing measure and Node loopback commands
with 380 ms windows. The WebSocket workloads reuse the same source with
the asynchronous mock transport described above. Values are ops/s.
The Node response hashes matched all corresponding baseline cases.

| Workload | Baseline median (range) | Fixed median (range) | Change |
|---|---:|---:|---:|
| GET simple query | 131,473 (126,716–133,477) | 131,039 (126,856–133,958) | -0.3% |
| POST variables and async list | 69,643 (69,168–70,072) | 71,633 (71,308–72,100) | +2.9% |
| validation cache hit | 39,875 (37,431–40,456) | 40,048 (39,014–40,519) | +0.4% |
| ordinary warm caches | 76,957 (74,195–77,283) | 77,492 (71,488–78,333) | +0.7% |
| ordinary uncached | 24,558 (23,841–24,873) | 24,580 (23,523–24,886) | +0.1% |
| registered identifier | 79,920 (79,048–80,343) | 80,195 (79,175–80,964) | +0.3% |
| register one document | 40,440 (36,781–42,134) | 41,087 (38,029–42,272) | +1.6% |
| register SHA-256 and consume first response | 17,374 (16,789–17,754) | 17,637 (16,511–17,873) | +1.5% |
| GET | 20,129 (19,730–20,460) | 20,073 (19,371–20,340) | -0.3% |
| POST | 17,884 (17,451–18,882) | 17,875 (17,437–18,203) | -0.0% |
| POST with Fetch context | 15,246 (15,142–15,419) | 15,390 (15,192–15,586) | +0.9% |
| Custom Fetch | 17,101 (16,706–17,282) | 17,016 (16,731–17,292) | -0.5% |
| SSE subscription | 13,963 (13,765–14,414) | 14,086 (13,569–14,308) | +0.9% |
| Multipart stream | 11,295 (11,212–11,574) | 11,389 (11,111–11,479) | +0.8% |
| WebSocket, 1 ops per connection | 73,202 (68,397–73,782) | 312,901 (305,472–318,070) | +327.4% |
| WebSocket, 16 ops per connection | 77,434 (72,303–78,598) | 397,082 (392,418–400,467) | +412.8% |

The repeated-source WebSocket workload isolates document and plan reuse.
The measured HTTP paths show no material slowdown.

The same WebSocket benchmark with a unique query string on every operation
exercised cache misses and eviction. Its measured ranges overlap.

| Operations per connection | Baseline median (range) | Fixed median (range) |
|---|---:|---:|
| 1 | 70,371 (65,921–71,579) | 69,340 (68,369–70,089) |
| 16 | 75,638 (73,140–76,526) | 73,923 (71,088–75,130) |

### Clean verification

At `00a9f62`, the frozen install, build, static checks, 1,898 tests, and
222 published spec cases passed. The strict graphql-tla and trusted
execution reports matched the committed reports, including the Q40 waiver.
All TLA+ model checks, benchmark smoke tests, packed baseline and shim
consumer probes, and built Fetch, Node and WebSocket entry-point checks
passed. The detached checkout stayed clean.

## Round 2

Claude Opus 5.5 reviewed `00a9f62`, confirmed the first-round fixes and
found no erosion of Q37–Q39. The deeper Node transport review found no
defects in request normalization, response headers, backpressure or abort
cleanup.

| Finding | Disposition | Evidence or reason |
|---|---|---|
| A null variable at `@include(if:)` kept the selection. | Fix. Apply the field-collection algorithm to the already-coerced variable. | The HTTP tests cover fields, inline fragments, fragment spreads, `@skip`, literal booleans and defaulted variables. The spec reading addresses graphql-tla gap 30 locally and records the difference from GraphQL.js 17.1. [LLP 0009](../../llp/0009-execution.guide.md#field-plans) |
| A client could receive a WebSocket acknowledgement before the host's send promise settled, then get closed with 4401. | Fix. Hold pending operations until the send settles and let cancellation remove them meanwhile. | Tests cover a host delivering the acknowledgement before settlement, operation cancellation, pre-init 4401 and duplicate init 4429. [WebSocket contract tests](../../packages/runner/test/websocket.test.ts) |
| Streamed async iterable items bypassed enum serialization and object output adaptation in the shim. | Fix at the shim boundary. Keep item adaptation lazy and preserve per-item errors and cancellation. | The test streams internal enum values, checks the indexed error for an invalid value and cancels before reading the remaining item. [Shim tests](../../packages/graphql-js/src/shim.test.ts) |
| A programmatic OneOf input with an undefined-valued second key was rejected. | Fix. Treat undefined as omitted when counting OneOf entries. | Tests distinguish omitted entries from explicit null and extra supplied fields. [Values tests](../../packages/values/src/values.test.ts) |
| Ordinary shim execution does not consume async iterables as list values. | Out of scope for these fixes. Record it as a compatibility difference. | The standard spec does not require that JavaScript input representation. Incremental execution accepts async iterable lists. [Differences table](../../packages/graphql-js/README.md#differences-from-graphqljs-171) |
| The GC harness does not perform functional preflight, and the execution measure harness does not check sync settlement. | Out of scope. | The normal benchmark gate checks output and settlement. The GC harness samples timing and allocation as a separate diagnostic. [Benchmark preflight](../../bench/execution-preflight.ts) |
| Trusted requests await a settled registration promise. The shim makes one closure per abstract type on each request. | Out of scope. | These are possible performance follow-ups without a correctness failure. Shaped timing changes require measurements before being adopted. |
| LLP 0014 still mentioned a local branch and used Active for a rejected experiment. | Fix the local branch reference. Reject changing the status. | The LLP still governs future experiments, and LLP 0002 has no Rejected status. The operative JIT decision is explicit. [LLP 0014](../../llp/0014-optional-jit.guide.md) |

The second reviewer also noted the different context lifetimes of the HTTP
and WebSocket APIs. The `createWebSocketRunner` alternative is now recorded
for Phil in [Q41](open-questions.md). The provisional names remain in use.

## Focused follow-up

Claude Opus 5.5 reviewed `9ed02ff` alone and found no milestone-blocking
code defects in the round-2 fixes. The reviewer checked the directive
reading, OneOf coercion, pending WebSocket operations, shim streaming and
the recorded dispositions. Round 2 had invoked a sub-review despite the
one-reviewer rule. This focused review used a single reviewer with no
delegation.

| Finding | Disposition | Evidence or reason |
|---|---|---|
| The LLP omitted two relevant non-null argument passages, and the review record overstated the effect on the upstream gap. | Fix the documentation. | LLP 0009 now addresses Spec §3.12 and the §5.8.5 note. The gap stays open upstream. [LLP 0009](../../llp/0009-execution.guide.md#field-plans) |
| Ordinary input objects still reject unknown undefined-valued keys. | Out of scope for the OneOf fix. | OneOf counts supplied values before coercion. Ordinary objects continue to reject unknown field names. Changing that rule would expand the programmatic-input behavior beyond the requested fix. |
| Streamed object `isTypeOf` checks lacked a persisted regression test. | Fix the test coverage. | The focused test checks lazy pulls, indexed error placement, and a later valid object. [Shim tests](../../packages/graphql-js/src/shim.test.ts) |

### Round-2 benchmark reruns

Built entries ran on the same Apple M3 Ultra with Node 22.23.5, in
baseline/fixed/fixed/baseline order. The core and packed workspaces compare
`b8c1ace` with `9ed02ff`. The isolated shim-boundary and WebSocket
measurements use the acknowledgement and stream changes before the core
fixes. Each experiment uses the existing measurement preflight or the
WebSocket output checks described above. Values are median operations per
second.

| Workload | Baseline | Fixed | Change |
|---|---:|---:|---:|
| Conditional selection, reused document (650 ms rerun) | 37,229 | 36,997 | −0.6% |
| Conditional selection, fresh document (650 ms rerun) | 17,022 | 16,937 | −0.5% |
| Coercion with nested OneOf values, compiled plan | 25,800 | 25,725 | −0.3% |
| Coercion with nested OneOf values, compile and run | 23,304 | 23,965 | +2.8% |
| Native async stream, consume stages | 7,846 | 7,784 | −0.8% |
| Native subscription, 128 events | 5,693 | 5,602 | −1.6% |
| Fetch POST, variables and async list (650 ms rerun) | 70,268 | 70,577 | +0.4% |
| Fetch registered ID (650 ms rerun) | 80,424 | 80,952 | +0.7% |
| Node GET | 20,105 | 20,029 | −0.4% |
| Node POST | 17,948 | 17,887 | −0.3% |
| Node SSE subscription | 14,103 | 13,721 | −2.7% |
| Node multipart stream | 12,199 | 12,462 | +2.2% |
| WebSocket, 1 operation per connection | 314,487 | 299,436 | −4.8% |
| WebSocket, 16 operations per connection | 394,160 | 387,670 | −1.6% |
| Packed shim engine GET | 537,279 | 507,200 | −5.6% |
| Packed shim engine POST | 212,866 | 213,106 | +0.1% |
| Yoga with packed shim GET | 48,556 | 50,238 | +3.5% |
| Yoga with packed shim POST | 25,270 | 25,074 | −0.8% |

All rows shown had overlapping sample ranges. The 650 ms runs repeated the
cases that had larger or more consistent negative shifts in the 250 ms
core run. The nine shim-boundary medians changed between −3.3% and +1.0%,
with overlapping ranges. The single-operation WebSocket measurement
includes the full acknowledgement lifecycle once per operation. The larger
shift in the packed engine GET is limited to the isolated engine benchmark.
Node response hashes matched throughout. The streamed-enum regression
fixture serves as a correctness check because the baseline returns errors
instead of the expected items.
