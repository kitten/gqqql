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
  In both validators, retain fragment violations with their selection
  summaries (LLP 0008). Share walks only when root restrictions and
  guarded descent agree. Skip guarded subtrees below the root for this
  check. Report each offending directive once per operation in traversal
  order, including after an earlier operation fails.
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
payload combines an `ExecutionResult` with `pending` and `hasNext: true`.
Request errors return before the stream opens.
Subsequent payloads carry `hasNext` and optional `pending`, `incremental`,
`completed`, and `extensions` fields. `encodeMultipart` includes the next
boundary delimiter in each emitted part so clients can decode it immediately,
even while the next payload is pending. `encodeIncrementalEventStream` emits UTF-8
`data:` events for an `AsyncIterable<IncrementalPayload>`. For a subscription's
`AsyncIterable<GraphQLResult>`, use `encodeSubscriptionEventStream` for the named
`next` and `complete` events (LLP 0016).
Hosts set the content type and use the same boundary as the multipart
encoder (default `-`).

## Execution and validation decisions

Expose the incremental directives on the enabled schema and omit them
from the ordinary transport view. Use incremental delivery for selected operations
with reachable `@defer` or `@stream` selections, including conditional directives and
fragment selections. Complete them inline for ordinary execution and for
hosts requesting `{ inline: true }`. Accept optional `maxPending` (non-negative safe integer or `Infinity`,
defaulting to `Infinity` for standalone execution) on `executeIncrementally`
and optional `flushWindowMs` (non-negative finite number, defaulting to
`undefined`) on both `executeIncrementally` and runner `incremental` settings.
Runners configure the pending-delivery ceiling through
`security.limits.maxPendingIncremental` (LLP 0018). Preserve ordinary
execution's validation default. Validate explicit `executeIncrementally`
requests by default and accept `validate: false` for prevalidated requests.

On enabled schemas accept asynchronous lists even without delivery
directives. Prefer the asynchronous iterator when a list offers both,
including nested arrays in projected output. Keep synchronous list
completion synchronous when its items complete synchronously.

Complete each subscription event in one result. Close its list cursors
on completion, failure, deadline or unsubscribe without replacing the
originating error. Preserve source order and per-event deadlines (LLP 0009
and LLP 0018). Keep loader scopes local to the event (LLP 0019).

A label is a string literal and unique within its document. Validation
rejects a variable label. Each `pending` entry repeats the label of its
directive, so the runner bounds label length for client-authored source
(LLP 0018). Standalone validation and execution leave it unbounded.

Root mutation and subscription selections disallow both directives. Nested subscription
directives must be disableable, including via `if: false` or a variable. See the
[delivery checks](references.md#incremental-delivery).

Isolate each deferred group or streamed batch in its own stage `Engine` so
configured loader caches remain scoped to each stage without leaking across
initial, deferred, or subsequent streamed payloads (LLP 0019). Apply ordinary
leaf coercion, null propagation and deadline checks, including the distinction
between item completion and publication. Schedule descendants in breadth
order. Serialize consumer reads. Do not start subsequent stages before the
consumer requests the first subsequent payload. Once subsequent delivery starts,
allow sibling deferred stages and independent streams to make progress
concurrently up to a bounded concurrency cap while holding back any stream
that sits beneath an unsettled earlier deferred boundary so a deferred parent
failure still prunes the sibling stream without pulling from it again.

Drain contiguous synchronous stream items (such as arrays and synchronous
iterators) into multi-item `items` patches up to a bounded batch size (64 items
per patch) instead of emitting one item per payload. Attach `completed` to the
same payload when exhaustion, a non-null item failure, or a source failure is
already known, preserving any valid completed prefix items. Coalesce ready
`incremental` patches, newly discovered `pending` notices, and `completed`
entries that settle together into one `SubsequentIncrementalPayload`. Keep
newly discovered child work staged inside its owning stage until that stage
publishes, so child IDs are never announced before their parent data or when
their stage fails or is pruned. Settle synchronous stages without waiting for
a later event-loop task.

While the consumer is busy between pulls (such as writing an earlier chunk to
an HTTP socket), schedule a cancellable host-turn lookahead via the shared
turn-scheduling primitive (`setImmediate`/`clearImmediate` with
`setTimeout`/`clearTimeout` fallback) so concurrent `@defer` branches and
bounded async `@stream` lookahead (up to the 64-item stream batch cap)
accumulate across event-loop ticks and flush together on the next pull with no
artificial delay. When `flushWindowMs` is configured (`0` for a host-turn yield
or a positive finite millisecond window), coalesce staggered async `@defer` and
`@stream` completions before flushing to the wire. Always flush immediately —
cancelling any open yield or flush timer — when no other pending work remains
unsettled, when a batch reaches its size bound, or on abort or deadline expiry.
Observe the caller's abort through a private dependent signal even when
another listener stops propagation. Cancellation must release blocked reads, cancel open flush and lookahead
timers without dangling handles, and release queued demand. Preserve the
delivery lifetime and abort reason of resolver signals, including signals
first accessed after stage detachment.

Dynamically inline over-budget `@defer` branches (and bounded-array `@stream`
fields) into the enclosing stage when active pending deliveries reach
`maxPending` (defaulting to `Infinity` in standalone execution and
`maxPendingIncremental` on open runners under LLP 0018), preserving non-null
error propagation and valid GraphQL responses. Do not blindly drain unbounded
non-array iterables inline when `maxPending` is exhausted; report an
engine-controlled `OPERATION_LIMIT_EXCEEDED` field error (kept unmasked on
default runners under LLP 0018) and close the cursor. Keep `@stream` directive
coercion and negative `initialCount` failures as engine-controlled input errors
so default masking preserves them alongside their field coordinate and path.
Coerce `@defer` arguments only when incremental delivery is enabled on the plan,
using the active schema's `@defer` definition (including `eventSchema` for
subscriptions, live request scalar/enum coercion inputs, and authored directive defaults
even when no arguments are supplied). Leave authored `@defer` partitions with non-builtin
argument definitions out of static operation recipes so request hooks always run live.
Validate explicit subscription execution requests (such as `createGraphQL().subscribe`
with `validate: true`) against the active `eventSchema` while keeping the stripped schema
for ordinary event execution; HTTP/SSE and WebSocket runners continue to validate
subscriptions against the stripped schema before invoking execution with `validate: false`
per LLP 0016.
Evaluate `@defer` on every applicable spread, including spreads targeting an already
visited fragment, and surface coercion failures at the enclosing execution boundary
rather than converting root `@defer` failures into pre-execution cost-admission errors.
Observe own `value` data-property native promises on parked stream reads as soon as
they settle without invoking accessors or consuming the read needed for the next pull,
while keeping deadline-abandoned late reads observed once when discarded.

Detached items receive the coerced arguments captured at the original field.
Rotate an active stream to the back of the pending queue after publishing a
non-terminal batch. Merge repeated response keys before dispatch and preserve
independent deferred groups. Inline nested mutation work to preserve serial
root completion.

Fixed selection partitions may be reused across requests through
bounded operation recipes (LLP 0009). Within one delivery, cache later-stage
partitions by scope and resolved concrete type. The initial stage checks
that cache before collecting directly. Resolver inspection can supply a
partition when no applicable defer is active at that level. Preserve stream
suppression on merged response keys. Keep inspection's directive-only
fragment bindings and its combined view of active defers out of this cache.
Request variables and arguments belong to that delivery. Reuse coerced arguments
only for the same field plan and binding. Keep positions, scheduled work
and ID announcements local to each stage.

At a zero pending cap, an untimed query with built-in defer arguments and
no fragment bindings can collect the merged selection directly. Preserve
directive coercion and merged stream suppression. On a built-in argument
failure, return to staged collection to locate the error at its owning
boundary. Stream admission stays active so an overflowing unbounded cursor
is still closed. Custom hooks, fragment arguments and deadlines keep their
normal staging and stop checks.

A partition with no deferred groups returns the immediate result. Otherwise,
index the immediate fields by response key. Probe each deferred
group for response keys in selection order using operation bindings on unparameterized
named spreads, resolving built-in fragment and `@defer` guards (using lexical variable
lookup and preserving defaults on known variable omission) without throwing errors or
invoking custom-scalar coercion hooks before a stage starts. Skip a group only when
it has neither response keys nor nested `@defer` or parameterized fragment work whose
arguments fail, depend on custom hooks, or remain unresolved for live coercion inside
its owning stage.

Record the spread position during initial collection even for disjoint
groups. Inline overflow at that position. Recompute the positions when
recollecting overlapping groups. A named fragment may contribute the
same child selection set through an immediate spread and an inherited
defer. When omitting inherited selections from recollection, keep any
set that is also immediate so its local defers remain visible. A probe
that only revisits an already staged directive still participates in
recollection. Preserve the first spread position for inline overflow
without creating a second job for the same directive. Admission order can
differ from recollected order for both local and inherited groups. Apply
the recollected insertion order to all overflowing groups after admission.

For unbound selections with built-in coercion, probe repeated spreads of
the same scope once per collection, even if it only revisits staged
directives. Index one representative per scope
and keep all active owners together. Share the same owner array across
immediate children at the same path distance. For M labelled spreads of
one K-field fragment at a single depth, this takes O(M + K) planning
entries. Distinct scopes, owner combinations and depths can require
separate indexes and owner arrays. The pending limit bounds retained
delivery work independently of operation planning.

During the same probe, check each key against the immediate fields.
An immediate leaf already has a destination. Keep its key for detecting
overlap and propagating dependencies, but omit its nodes from the list
of fields to split. Keep shared objects in that list so their unique
descendants can be deferred. Recollect overlapping groups with the
immediate fields in document order. The first occurrence determines
resolver and response order, including when it is deferred.

Only build a cross-group key index when there are multiple deferred
groups. Record each key once per group and store its first owner directly.
Allocate a list on the second distinct owner. The ordinary field collector
merges duplicate keys within a group. If a group needs
custom coercion, fragment arguments or a nested defer at this level that
cannot be separated safely, keep its connected component inline. Follow
collisions transitively, including late bridges. Leave unrelated groups
eligible. Reuse coerced outcomes for the same directive and lexical scope.
If a hook expires the deadline during recollection, collect the full scope
again with the timeout latched. Restore earlier omitted fields and report
each timeout once without calling hooks again. Resolver inspection treats
non-builtin defer directives as potentially active without calling hooks.

Resolve each immediate key once. Pass the sets of immediate child selections
and each fragment's child selections through shared objects and lists to
the concrete child type. Preserve all merged nodes for resolver inspection.
Count an already staged directive reached again through an unbound named
fragment once. A null or redundant target needs no job. Group the remaining
keys at a position by their exact set of owners. A field needed by two
fragments runs once in a shared job. Fields exclusive to each fragment
can run and publish independently.

Admit exclusive jobs in fragment order, then shared jobs. Within a shared
job, preserve the original order of owners even when repeated spreads
straddle another fragment. Inherited owners precede local defers.
Reserve one slot
per owner of each retained job before retaining the row. This conservative
charge bounds both job and ID counts even if every job has several owners.
For example, groups selecting `a b` and `b c` use one slot each for `a` and
`c`, then two together for `b`. With three slots, execute `b` inline.
Apply the same rule separately at each list item. No earlier reservation
is displaced and no waiting parent occupies a running slot. Keep the
positions of split fields and skipped spreads, including inherited sets,
so overflow executes in merged order for each affected row. Within a batch,
selections that overflow on every live row reuse the same row array to
avoid copying the entire list for each selection.

One directive at one announcement path in a publishing stage owns one
public ID. Several jobs can contribute patches to that ID. Allocate the
ID at announcement after filtering dead positions. Keep the scheduler's
work keys private. Use the actual execution path for errors, pruning and
timeouts. Include the suffix from the announcement path as `subPath`,
including list indices. Omit an empty suffix. Publish shared data once
under the first owner. A contained error travels with that patch.
Report a failure crossing a published boundary to every affected owner.
Hold completion until the last linked job publishes or is pruned. If an
exclusive branch fails, keep siblings outside the invalidated path alive.
Announce children on publication of their own parent data, even when
other jobs for the same fragment remain pending.

Keep a column batch intact when it has one deferred group with a fixed
overflow selection at one insertion position. Admit live rows in order
and materialize positions only as needed. Resolve the overflow suffix
at the original spread. Preserve its source indices, share positions with
the original batch and skip rows invalidated on either side. Retain the
general path for split positions, dynamic selections and deadline checks.

Within one announcing stage, reuse a single owner's links only when the
directive and full announcement path match. Keep the general path index for
interleaved owners. Write the public ID on each patch when creating it.
Use private work IDs to account for completions, including on pruning and
expiry.

When `maxPending` overflows a subset of rows in a batch, isolate inline collection
errors to the overflowing rows without nulling rows that already own pending stages.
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

Each stage drains and detaches its engine before publication. Keep each
stage’s newly discovered work staged locally in registration order until that
stage publishes, checking live entries and filtering against any invalidations
produced in the same coalesced payload before announcing `pending` IDs. Failures
crossing published paths within a coalesced payload accumulate their invalidated
boundaries across the batch, skip later invalidated entries in the same batch,
and scan the remaining active ledger once after the batch loop to prune
invalidated work, close abandoned iterators, discard any buffered stage work,
and emit `completed` entries without announcing pruned children.

Keep a lone announced defer in a single slot. Its completion releases its
reservation before child announcements, so a chain of synchronous defers
can reuse the slot. When a second item, a stream or the general scheduler
needs the ordered index, transfer the first defer into it before later work.
Keep the index for the rest of the delivery. Track unsettled
deferred stages separately from streamed work in queue order so stream-blocking
checks never scan active streams. This preserves the publication, batching,
coalescing, inlining and cancel transitions of
[the incremental schedule model](../packages/execution/tla/IncrementalSchedule.tla).

When a deadline ends staged delivery, complete announced IDs in ledger order.
A timed-out non-null field invalidates its nullable boundary. Skip later work
at or below that path and complete its IDs without another error. Preserve
the earlier completions, patches and error paths. Index invalidated prefixes
only during that drain, with separate string and numeric segments and an empty
path covering the root. Process each path in work proportional to its depth.

Share `maxFieldErrors` across all stages of an incremental delivery, including
initial, deferred, streamed-item and stream-source field errors (LLP 0018).
Share the total field and item count and both nested list counters across these stages.
Restore list ancestry from numeric path segments for detached work. Charge
stream items once, including leaf items completed without an engine.
When any limit trips during the initial stage, abort the
delivery and return `{ data: null, errors: [OPERATION_LIMIT_EXCEEDED] }`
without opening a stream. When any limit trips after the initial
payload has been emitted, abort in-flight stage work, discard unpublished child
work and buffered stream items, close open cursors and complete all remaining
announced pending IDs with the safe `OPERATION_LIMIT_EXCEEDED` error and
`hasNext: false`.

The [differential profile fixtures](../bench/differential/__tests__/profiles.test.ts)
observe that GraphQL.js 17.1 uses implicit append for the contiguous
stream items in those fixtures. Its patches omit `subPath`. The native
and shim cases assert an explicit starting index `subPath: [startIndex]` for
each single- or multi-item stream patch, which urql's `makeFetchSource`
requires to place streamed items into the target list. The comparison
checks placement before joining adjacent items and accepts distinct
payload batching. The indexed delivery contract stays as described
above.

The [seeded delivery comparison](../bench/differential/__tests__/incremental.test.ts)
also verifies pending-ID lifetimes, nested groups, coalesced sibling patches,
multi-item stream patches, terminal errors and pruning, source rejection, and
return before or during a blocked pull. It checks native and shim frame
sequences against each other and applies the same authored data, error path
and completion expectations to the GraphQL.js 17.1 comparison where the
delivery contracts agree. Native and shim wait for consumer demand before
starting subsequent work, coalesce ready synchronous and settled concurrent
work, batch contiguous stream items with explicit starting `subPath` indices,
and combine final items with `completed`. If a deferred non-null failure
crosses a shared published parent, gqqql completes an already announced
sibling stream without pulling from it again. Use the mixed-delivery model
and its defer and stream checks to verify pruning, batching, coalescing,
inlining and preservation of published data.

Serialize concurrent pulls in both response encoders. Emit one frame per
payload and include the next multipart boundary with the current part.
Return must wake a blocked read and close its input.

Cleanup failures cannot replace the originating field error. The framing
iterator keeps one active input read.

Check list nullability before opening a cursor.
Iterator callability is still checked on resolver data. Directive activation,
non-negative initial count, stage eligibility, iterator exhaustion and
position liveness govern which items can be published. Cancellation and
boundary invalidation also apply after an asynchronous read.

Tie pending list reads to their response positions. Close the cursor
when a nullable ancestor fails, the operation expires or execution is
cancelled. Transfer ownership to the delivery only when a stream detaches.
Index detached cursors by nullable ancestor within a stage and prune by
path between stages. Remove registrations before closing a source.

Keep the known length of an ordinary array through lazy item adaptation.
A stream reads array entries on demand, so an entry can reject before
its read or after the cursor closes. Creating a cursor over an array
with any iterator attaches a no-op rejection handler to the
same-realm native promises stored in own indexed data properties.
Read accessors only on demand. The read still subscribes through
ordinary completion and reports the rejection as a field error on its
patch. Other thenables are subscribed only when read. An item that
arrives after its list position died, its deadline won or the delivery
closed is a discarded value under
[LLP 0009](0009-execution.guide.md#discarded-resolver-values).
An abandoned pull can supply an open inner list cursor. Carry the item
type and cursor ownership through detachment so cleanup can close that
inner cursor. A parked read still belongs to live delivery. Observe its
rejections without closing its value. On early closure, scan stored nested
array entries from the start for unread cursors. Share cursor ownership
across stages so the scan skips cursors already admitted or exhausted.
If stream options fail before acquisition, discard the supplied list
under the same ownership rules without pulling it.

Close the response encoders’ own iterators with `return()`. Caller-supplied
async iterables may omit that method. Stream completion and cancellation
remain separate states even when the wrapper always has a close method.

## Verification and completion

- `pnpm --filter ./verification run models` checks the mixed-delivery model and isolated
  mutants for nested and multiple deferred fragments and streams under
  nulled parents. See the [model bounds](../packages/execution/tla/README.md).
- [IncrementalFanout](../packages/execution/tla/IncrementalFanout.tla)
  checks shared jobs, multi-position ownership, reservation release,
  failure propagation and progress through partial publication.
- [IncrementalOverlap](../packages/execution/tla/IncrementalOverlap.tla)
  checks partitioning, timeout paths, split overflow order, relative placement
  and retained work across independent settlement, publication and discard.
- `pnpm --filter ./verification run models Incremental` checks the
  pinned graphql-tla defer and stream properties directly, plus the
  [incremental lifecycle model](../packages/execution/tla/IncrementalLifecycle.tla)
  for concurrent invalidation, pruned in-flight stream reads, lookahead fatal
  propagation, deadline folding, flush-window release and pre-/post-initial
  execution limit termination. The pinned kit has no
  incremental operation protocol.
- `pnpm --filter ./verification run models StreamBatch` checks
  [bounded stream batch boundaries](../packages/execution/tla/StreamBatch.tla)
  for `objectLoaders` non-null enforcement, prefix isolation and immediate
  suffix cancellation.
- `pnpm run test` checks runtime demand, payloads, errors and cancellation,
  and that [urql parses both encoders](../packages/runtime/src/__tests__/response.test.ts).
