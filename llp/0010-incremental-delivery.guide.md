# LLP 0010: Incremental delivery

**Type:** Guide\
**Status:** Active\
**Systems:** Execution, Response, Transport\
**Related:** LLP 0004, LLP 0009, LLP 0012

## Intent and status

Enable `incrementalDelivery` when constructing the runtime (LLP 0017).
Keep pending work and source tracking within the active delivery.
Runner-started incremental work shares the originating deadline. Preserve
completed fields and finish expired work with path-bearing errors in the
executor. Encode results and apply masking at the runner boundary
(LLP 0018).
The `executeIncrementally` entry point runs against the resulting schema.
The runner encodes the wire formats clients consume. Incremental delivery stays opt-in under LLP 0000.
The ordinary schema omits the built-in incremental directives. Use the
contract below for the enabled profile. Supporting checks:
[incremental delivery notes](references.md#incremental-delivery),
[proposal index](references.md#implemented-proposals),
[GraphQL over HTTP index](references.md#http-section-index). LLPs cite that
draft as `HTTP §N.N`.

## Scope

- Enable the native directive definitions and incremental validation rules
  with the feature. Apply the shim's own `@defer` and `@stream` checks on
  every schema without enabling delivery or adding directive definitions.
- Execution: deferred fragments and streamed lists as plan units; early or
  late execution; inlining allowed.
- Payloads: decided, the current draft format only (no older `path` +
  `data`/`items` format), behind the flag: initial result, then payloads with `pending`, `incremental`
  (`id`, `subPath`, `data` or `items`, `errors`), `completed` (`id`,
  `errors`), `hasNext`, `extensions`.
- Import single-result serialization and the `multipart/mixed` and
  `text/event-stream` encoders from `@gqqql/runtime/response`. The stream
  encoders emit boundary framing and SSE `data:` events matching what
  urql's `fetchSource.ts` parses. The GraphQL over HTTP draft does not define
  either streaming format and warns that undescribed formats may conflict with
  future versions (HTTP §6.3); their implemented contracts are indexed in
  [the transport notes](references.md#graphql-over-http-and-related).
- Pass the initial execution result to `httpStatus` for the stream's HTTP
  status. The runner passes it after confirming the initial payload has
  data (LLP 0016).
- Cancellation: stopping the stream calls `return()` on source iterators and
  aborts pending work. For subscription sources, follow LLP 0018.

Import `IncrementalPayload`, `InitialIncrementalPayload` and
`SubsequentIncrementalPayload` from `@gqqql/execution`. Its initial
payload combines a `GraphQLResult` with `pending` and `hasNext: true`.
Subsequent payloads carry `hasNext` and optional `pending`, `incremental`,
`completed`, and `extensions` fields. `encodeMultipart` includes the next
boundary delimiter in each emitted part so clients can decode it immediately,
even while the next payload is pending. `encodeEventStream` emits UTF-8
`data:` events and also accepts streams of ordinary GraphQL results.
Hosts set the content type and use the same boundary as the multipart
encoder (default `-`).

## Execution and validation decisions

The enabled schema exposes the incremental directive definitions.
The ordinary transport schema view omits them. The incremental entry
point validates by default and accepts explicit `validate: false` for a
prevalidated request. Hosts pass `{ inline: true }` as the second argument
when serving clients that accept a single JSON result. Inline execution
retains async list support. Ordinary execute against an incremental-profile
schema also selects inline completion, including documents with no incremental
directives, while preserving ordinary execute's validation default. An explicit
executeIncrementally call still validates by default.

Each subscription event under the enabled profile owns an inline delivery
controller and fresh Engine, completing asynchronous lists into its one
ExecutionResult. It publishes no staged subscription payloads. Finishing,
failure, deadline or unsubscribe closes that event's list cursors without
replacing its originating error. Event source order and per-event deadlines
remain those of LLP 0009 and LLP 0018. Loader scopes stay within the event
Engine and are not retained on the controller or context (LLP 0019).

A label is a string literal and unique within its document. Validation
rejects a variable label. Each `pending` entry repeats the label of its
directive, so the runner bounds label length for client-authored source
(LLP 0018). Standalone validation and execution leave it unbounded.

Root mutation and subscription selections disallow both directives. Nested subscription
directives must be disableable, including via `if: false` or a variable. See the
[delivery checks](references.md#incremental-delivery).

Run each deferred group or stream item through the ordinary breadth
scheduler in a separate stage. Serialize consumer reads and admit one
stage per read. Settle synchronous stages without waiting for a later
event-loop task.
Cancellation must release blocked reads and queued demand. Preserve the
delivery lifetime and abort reason of resolver signals, including signals
first accessed after stage detachment.
Detached items receive the coerced arguments captured at the original field.
Rotate a stream to the back of the pending queue after each item. Inline
overlapping groups at that position to preserve merged field semantics.
Inline nested mutation work to preserve serial root completion.

Later stages reuse selection partitions by scope and resolved concrete type
within the same delivery. The initial stage collects directly. Request
variables stay with the delivery, and each stage still creates its own
positions, schedules its own work, and announces its own IDs. Reuse is limited to the selection plan.

A partition with no deferred groups returns the immediate result. Otherwise,
collect the response keys of the immediate fields in a set. Check each deferred
group against the accumulated keys in selection order and skip empty groups.
On the first overlap, collect the full selection inline at that position.
Later stages reuse that partition within the delivery.

An error contained within a patch travels with that patch. A failure that
crosses a published boundary travels on `completed`, closes abandoned
iterators, and prunes pending work below the failed position. Previously
emitted data stays intact. Stream patches include the item index in
`subPath` so clients can place each patch in the announced list.

Finish each response path before announcing its ID. Share the readonly
path with the pending notice and construct descendant paths separately.
Keep the scheduler's IDs private. Preserve published paths when an
ancestor failure prunes sibling work and closes its iterators.
Each stage owns its projected data and error containers. Resolver-owned
opaque scalar values and original causes retain their existing identity.

Each stage drains and detaches its engine before publication. Keep the
stage’s new work in registration order and check only those entries for
ordinary announcements. A failure crossing a published path can invalidate
older work. In that case scan the full ledger once to prune and announce in
order. Clear the new entries after publication or cancellation. This preserves the publication and cancel
transitions of [the incremental schedule model](../packages/execution/tla/IncrementalSchedule.tla).

The [differential profile fixtures](../bench/differential/__tests__/profiles.test.ts)
observe that GraphQL.js 17.1 uses implicit append for the contiguous
stream items in those fixtures. Its patches omit `subPath`. The native
and shim cases assert an explicit index for each patch. The comparison
checks placement before joining adjacent items and accepts distinct
payload batching. The indexed delivery contract stays as described
above.

The [seeded delivery comparison](../bench/differential/__tests__/incremental.test.ts)
also verifies pending-ID lifetimes, nested groups, terminal errors and
pruning, source rejection, and return before or during a blocked pull.
It checks native and shim frame sequences against each other and applies
the same authored data, error path and completion expectations to the
GraphQL.js 17.1 comparison where the delivery contracts agree. The comparison engine can batch
adjacent items and begin one pull ahead. Native and shim require a
consumer read for each stage and report explicit item indices. If a
deferred non-null failure crosses a shared published parent, gqqql
completes an already announced sibling stream without pulling from it
again. Use the mixed-delivery model and its defer and stream checks to
verify pruning and preservation of published data.

Serialize concurrent pulls in both response encoders. Emit one frame per
payload and include the next multipart boundary with the current part.
Return must wake a blocked read and close its input.

Cleanup failures cannot replace the originating field error. The framing
iterator keeps one active input read.

List completion passes the delivery and the already non-null value to the
cursor setup. Item nullability comes from the list type once per cursor.
Iterator callability is still checked on resolver data. Directive activation,
non-negative initial count, stage eligibility, iterator exhaustion and
position liveness govern which items can be published. Cancellation and
boundary invalidation also apply after an asynchronous read.

Index each live cursor by its nullable ancestors within its delivery.
Release removes every registration before closing the source. A field
failure can close cursors by boundary identity within a stage. Retain
path-based pruning between stages and close all remaining sources on
delivery cancellation.

Keep the known length of an ordinary array through lazy item adaptation.
A stream reads array entries on demand, so an entry can reject before
its read or after the cursor closes. Creating a cursor over an array
with any iterator attaches a no-op rejection handler to the
same-realm native promises stored in own indexed data properties.
Read accessors only on demand. The read still subscribes through
ordinary completion and reports the rejection as a field error on its
patch. Other thenables are subscribed only when read. An item that
arrives after its list position died, its deadline won or the delivery
closed is a
discarded value under
[LLP 0009](0009-execution.guide.md#discarded-resolver-values).

Close the response encoders’ own iterators with `return()`. Caller-supplied
async iterables may omit that method. Stream completion and cancellation
remain separate states even when the wrapper always has a close method.

## Verification and completion

- `pnpm --filter ./verification run models` checks the mixed-delivery model and isolated
  mutants for nested and multiple deferred fragments and streams under
  nulled parents. See the [model bounds](../packages/execution/tla/README.md).
- `pnpm --filter ./verification run models Incremental` checks the
  pinned graphql-tla defer and stream properties directly. The pinned kit
  has no incremental operation protocol.
- `pnpm run test` checks runtime demand, payloads, errors and cancellation,
  and that [urql parses both encoders](../packages/runtime/src/__tests__/response.test.ts).
