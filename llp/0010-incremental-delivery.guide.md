# LLP 0010: Incremental delivery

**Type:** Guide\
**Status:** Active\
**Systems:** Execution, Response, Transport\
**Related:** LLP 0004, LLP 0009, LLP 0012

## Intent and status

Enable `incrementalDelivery` when constructing the runtime (LLP 0017).
The `executeIncrementally` entry point runs against the resulting schema. The response package encodes the wire formats
clients consume. Incremental delivery stays opt-in under LLP 0000.
Neither the draft nor the September 2026 edition defines these directives
(Spec §3.13), so with the flag off gqqql behaves exactly per the draft. Evidence:
[incremental delivery notes](../docs/support/references/incremental-delivery.md),
[RFC snapshot](../docs/support/rfcs.md),
[GraphQL over HTTP index](../docs/support/http-spec-sections.md). LLPs cite that
draft as `HTTP §N.N`.

The planned migration of the incremental switch is governed by LLP 0017.

## Scope

- Directive definitions and validation rules for `@defer`/`@stream` labels and
  operation types, added only when the option is on.
- Execution: deferred fragments and streamed lists as plan units; early or
  late execution; inlining allowed.
- Payloads: decided, the current draft format only (no older `path` +
  `data`/`items` format), behind the flag: initial result, then payloads with `pending`, `incremental`
  (`id`, `subPath`, `data` or `items`, `errors`), `completed` (`id`,
  `errors`), `hasNext`, `extensions`.
- Encoders in `@gqqql/runner/response`: `application/graphql-response+json` for
  single results (HTTP §3.1, §5.1), and, experimental, `multipart/mixed` with
  boundary framing and `text/event-stream` with `data:` events, matching what
  urql's `fetchSource.ts` parses. The GraphQL over HTTP draft does not define
  either streaming format and warns that undescribed formats may conflict with
  future versions (HTTP §6.3); they follow the separate RFC documents listed in
  the [RFC snapshot](../docs/support/rfcs.md#graphql-over-http-and-related).
- Decided: `httpStatus` computes a streamed response's status code from the
  initial result under HTTP §5.4. What else to send is the host's decision,
  or the runner's (LLP 0016).
- Cancellation: stopping the stream calls `return()` on source iterators and
  aborts pending work.

The response API exports a flat `IncrementalPayload` union. Its initial
payload combines a `GraphQLResult` with `pending` and `hasNext: true`.
Subsequent payloads carry `hasNext` and optional `pending`, `incremental`,
`completed`, and `extensions` fields. `encodeMultipart` includes the next
boundary delimiter in each emitted part so clients can decode it immediately,
even while the next payload is pending. `encodeEventStream` emits UTF-8
`data:` events and also accepts streams of ordinary GraphQL results.
Hosts set the content type and use the same boundary as the multipart
encoder (default `-`).

## Execution and validation decisions

The immutable incremental schema view contains the canonical definitions.
The ordinary schema and introspection are unchanged. The incremental entry
point validates by default and accepts explicit `validate: false` for a
prevalidated request. Hosts pass `{ inline: true }` as the second argument
when serving clients that accept a single JSON result. Inline execution
retains async list support.

Operation validation follows the RFC at its July 2026 head. Root mutation
and subscription selections disallow both directives. Nested subscription
directives must be disableable, including via `if: false` or a variable. The
validation draft's explanatory text and formal condition disagree on the
`false` case. gqqql follows the explanatory text. See the
[draft reading](../docs/support/references/incremental-delivery.md#july-2026-draft-reading).

The executor runs each deferred group or stream item through the ordinary
breadth scheduler in a separate stage. Each consumer read admits one stage.
Detached items receive the coerced arguments captured at the original field.
It rotates a stream to the back of the pending queue after each item. Group
overlaps inline at that response position to preserve merged field semantics.
Nested mutation work inlines to preserve serial root completion. Tie-breaker
for these choices is correctness.

Later stages reuse selection partitions by scope and resolved concrete type
within the same delivery. The initial stage collects directly. Request
variables stay with the delivery, and each stage still creates its own
positions, schedules its own work, and announces its own IDs. Reuse is
limited to the selection plan. The
[paired benchmark](../docs/support/execution-incremental-performance.md#incremental-stage-setup)
records the benefit on streams of objects with deferred fields.

A partition with no deferred groups returns the immediate result. With one
deferred group, its keys can be compared against the immediate groups
directly. Allocate a combined key set when there are multiple deferred
groups. For overlaps in operations with zero variable definitions and
without fragment bindings, reuse the inlined selection by scope and
concrete type. Keep variables, data, paths and positions on the individual
request. Variable-dependent selections keep the per-delivery cache and
collection boundary. Tie-breaker: performance. See the [wide-pipeline
feature controls](0013-benchmark-harness.guide.md#wide-pipeline-feature-controls).

The first combined execution trial regressed overlapping defer from
150,428 to 141,716 ops/s. The final paired runtime sweep measured
147,801 → 161,876 ops/s after the partition changes. Nested defers
measured 71,930 → 96,414 ops/s. Each stream control kept throughput
within its baseline range or improved its median.

An error contained within a patch travels with that patch. A failure that
crosses a published boundary travels on `completed`, closes abandoned
iterators, and prunes pending work below the failed position. Previously
emitted data stays intact. Stream patches include the item index in
`subPath` so clients can place each patch in the announced list.

The scheduler keeps its own pending IDs and response paths. Each notice
copies the path when it is published. Mutating a notice or its path
cannot redirect completion or keep a sibling stream alive after
invalidation. Each stage owns its projected data and error containers.
Resolver-owned opaque scalar values and original causes retain their
existing identity. The [shim regression](../packages/graphql-js/src/shim.test.ts)
changes an announced ID and path before observing an ancestor failure.
Correctness determines the publication boundary.

The scheduler scans announcements when a stage registers new work or a
failure invalidates a published path. Each stage drains and detaches its
engine before publishing, so another stage invalidates existing work by
path. An ordinary patch for an announced stream needs neither a ledger
scan nor a pending array. When a scan is needed it still prunes and
announces in ledger order. This preserves the publication and cancel
transitions of [the incremental schedule model](../packages/execution/tla/IncrementalSchedule.tla).
[LLP 0013](0013-benchmark-harness.guide.md#modern-incremental-payload-costs)
records per-payload costs and the comparison.
[Skipping empty work at initial publication](0013-benchmark-harness.guide.md#skip-empty-initial-delivery-work)
had no repeatable gain. The initial source pass and change entry stay
as they are.

Measure the publication fix alone against `164924e` in two mirrored
pairs, with three 400 ms laps per worker on Node 22.23.5. Both
consumers drain their iterators directly. The shim uses parser-owned
documents. Nested defer keeps three payloads and wide streams keep
121 payloads in both versions.

| Consumer | Ops/s before → after (range) | p99 µs before → after (range) |
| --- | ---: | ---: |
| Nested defer, native | 102,313 (92,607–111,656) → 110,469 (102,817–113,800) | 13.08 (12.00–15.08) → 12.02 (11.63–12.29) |
| Nested defer, shim | 97,682 (89,271–107,627) → 107,773 (92,833–109,561) | 13.19 (12.29–16.42) → 12.46 (12.04–13.33) |
| Wide streams, native | 6,461 (5,779–7,648) → 6,841 (6,082–7,181) | 244.63 (209.96–271.92) → 236.02 (231.50–288.00) |
| Wide streams, shim | 6,310 (5,550–7,316) → 6,563 (5,607–7,177) | 259.21 (212.42–283.75) → 244.10 (207.58–312.83) |

Throughput ranges overlap in all four controls. The shim's
wide-stream tail improved in one pair and worsened in the other.

The [differential profile fixtures](../bench/differential/profiles.test.ts)
observe that GraphQL.js 17.1 uses implicit append for the contiguous
stream items in those fixtures. Its patches omit `subPath`. The native
and shim cases assert an explicit index for each patch. The comparison
checks placement before joining adjacent items and accepts distinct
payload batching. The indexed delivery contract stays as described
above.

The [seeded delivery comparison](../bench/differential/incremental.test.ts)
also verifies pending-ID lifetimes, nested groups, terminal errors and
pruning, source rejection, and return before or during a blocked pull.
It checks native and shim frame sequences against each other and applies
the same authored data, error path and completion expectations to the
GraphQL.js 17.1 oracle where the algorithms agree. The oracle can batch
adjacent items and begin one pull ahead. Native and shim require a
consumer read for each stage and report explicit item indices. If a
deferred non-null failure crosses a shared published parent, gqqql
completes an already announced sibling stream without pulling from it
again. The oracle still delivers sibling items in that fixture. The
mixed-delivery model and its defer and stream checks govern pruning and
preserve published data here. Correctness decides which work remains
eligible after the failure.

The SSE encoder queues pulls and encodes the next interruptible payload
directly into one frame. Return wakes a blocked read and closes its input.
Multipart retains its boundary generator. The [performance comparison](../docs/support/core-performance-second-pass.md#isolated-sse-encoder)
records why the change is isolated to response framing.

Cleanup failures cannot replace the originating field error. The framing
iterator keeps one active input read.

The cursor retains the shared settlement code. A synchronous-step
specialization did not show a stream-consumption improvement beyond the
observed noise. [Measurements](../docs/support/performance-continuation.md#cursor-settlement-on-incremental-lists).

List completion passes the delivery and the already non-null value to the
cursor setup. Item nullability comes from the list type once per cursor.
Iterator callability is still checked on resolver data. Directive activation,
non-negative initial count, stage eligibility, iterator exhaustion and
position liveness govern which items can be published. Cancellation and
boundary invalidation also apply after an asynchronous read.

The response encoders hold their own closeable iterator and multipart
generator, so their close paths call `return()` directly. Caller-supplied
async iterables may omit that method. Stream completion and cancellation
remain separate states even when the wrapper always has a close method.

### Mutable stage continuation records

The trial stored defer and stream continuations directly on typed
pending work records. Shared dispatch methods read those records
and advanced an individual stream's index. This removes one queued
closure per stage. Each record still owns its response position
and state, so overlapping consumer reads cannot change another
stream's index. Cancellation still closes a blocked pull and
discards late work before publication.

Two fresh built Node processes per revision supplied three 210 ms
laps each in mirrored order. Wide stream consumption measured
6,219 (5,825–6,310) → 6,208 (5,644–6,257) ops/s.
Initial delivery and cancel measured 58,117 (56,013–58,346) →
58,248 (56,936–58,582). Nested defers moved from 103,282
(99,999–106,774) to 105,876 (104,661–107,536).
Sampled allocation on full wide consumption was 1,212,029 →
1,216,050 B/op, and on initial and cancel 64,719 → 62,139.
The larger record shifts where the continuation is retained.
It yields no repeatable throughput gain or clear full-stage
allocation reduction. Keep the existing closures. Performance
decides the representation, while correctness decides the
ownership and cancellation boundaries.

## Verification and completion

- `pnpm run verify:specs` checks the mixed-delivery model and isolated
  mutants for nested and multiple deferred fragments and streams under
  nulled parents. See the [model bounds](../packages/execution/tla/README.md).
- `pnpm run verify:specs Incremental` checks the
  pinned graphql-tla defer and stream properties directly. The pinned kit
  has no incremental operation protocol.
- `pnpm run test` checks runtime demand, payloads, errors and cancellation,
  and that [urql parses both encoders](../packages/runner/test/response-encoding.test.ts).
