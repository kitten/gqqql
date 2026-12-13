# Execution models

These bounded models cover [LLP 0009](../../../llp/0009-execution.guide.md) and
[LLP 0012](../../../llp/0012-tla-verification.guide.md) for the dispatch
logic in [src/engine.ts](../src/engine.ts) and the subscription stream in
[src/stream.ts](../src/stream.ts). Incremental delivery follows
[LLP 0010](../../../llp/0010-incremental-delivery.guide.md).

## Breadth scheduling and refinement

`BreadthSchedule.tla` is shared by the two breadth drivers. A dispatch
takes every ready job for its field plan at the shallowest ready depth.
Deeper work can dispatch while a shallower resolver awaits a result. The
checker interleaves dispatches and individual job settlements. The local
`Breadth.tla` driver has two parents, each with one child, and an
independent sibling to exercise both batching and depth priority.

`BreadthConformance.tla` drives the same scheduler with all execution
fixtures from the installed graphql-tla pin in
[LLP 0012](../../../llp/0012-tla-verification.guide.md#steps).
The fixture bounds include list lengths from zero through each
fixture's maximum (at most two), its possible concrete types, null and error
outcomes, and malformed outcomes where the fixture enables them. Scalars
use the reference's symbolic leaf. Paths count list items as a completion
level. A batch plan includes the response key and concrete type at each
field step, and shares a plan across list indices. Mutation roots become
eligible only after earlier roots complete. Nulled subtrees lose their
queued work and any abandoned running jobs can be pruned.

The bridge uses `Reference.tla` for field collection, completion, and
response data, so the refinement checks scheduling, error accumulation,
and publication over the shared completion semantics. It projects the
fixture, settled outcomes, sent flag, and response snapshot into an
instance of `GraphQLResponse` and checks its full `Spec`. This includes an
eventual response under weak fairness of the scheduler, alongside the
contract's response safety and serial mutation settlement. Concrete resolver
values, microtask timing, loader internals, a single-parent fast path, and
runtime equivalence are outside the breadth refinement. Loader scope safety is
covered separately below.

The scheduler and both drivers are hand-written TLA+ so the bridge can use
upstream operators and the shared scheduler directly. Run
`pnpm --filter ./verification run models Breadth` with the frozen dependencies installed.
The runner stages the installed oracle modules in a temporary directory.
It checks both scheduler mutants on `lists`, premature mutation dispatch
on `mutationRoot`, and omitted response errors on `leaves`. [LLP 0012](../../../llp/0012-tla-verification.guide.md) defines mutant isolation.

## Loader scope, key fan-out and cache epochs

`LoaderScope.tla` models one stable loader's two canonical keys, three response
positions and two breadth flushes in each of two epochs. Position two uses an
alias of position one's key and a distinct projection. It can join before the
flush or subscribe to an already pending key, including after the other key
settles. The next modeled flush waits for the current pending keys; arbitrary
overlapping-depth flushes remain breadth-model and runtime-test obligations.
The same symbolic context belongs
to both epochs; the scope boundary, not context identity, determines freshness.

The eight scenarios separate successful cache-enabled/disabled runs, per-key or
whole-batch failures, one cancelled destination, deadline expiry, serial mutation
roots, deferred deliveries, stream deliveries and subscription events. Each fresh
Engine scenario and serial-root transition starts an empty cache. The mutation
boundary waits for descendants; the other boundary scenarios check sequential
Engine isolation, while overlapping events remain covered by SubscriptionOverlap.

The fifteen properties check unique canonical backend keys, result-to-position
ordering, raw-cache and per-position projection isolation, loadable materialization
before object expansion, exactly-once per-key and whole-batch failure delivery
to every live subscriber, success-only caching, no writes to cancelled or expired positions, shared-batch signal liveness
and abortion when the last live row settles leaving abandoned rows pending,
cross-wave hits and success retention, epoch freshness, settled serial roots and
flushes at a ready breadth frontier. Successful completion is one transition;
there is no invented promise hop. Missing backend rows, scalar coercion,
projection exceptions, module-format tags, multi-loader separation and real
scheduler timing remain runtime/type-test obligations under LLP 0019.

The twenty mutation needles independently remove dedupe, mismatch result indexes,
store a projected value, expand a raw loadable key, cache a failure or expired
result, drop a failed-key/batch subscriber, write a dead/expired position, abort a live duplicate, refetch or fail to retain a successful key,
leak cache entries into a mutation/defer/stream/event epoch, advance a serial root
early, flush before its wave is ready and retain a dead row's signal after its
last live sibling settles. Each needle fails only its named property.
`oracle.checks.mjs` supplies the eight local scenarios to the existing automatic
model discovery in `verification/specs.mjs`; no model-name list is duplicated there.

Run `pnpm --filter ./verification run models LoaderScope` after a frozen install.
The module is hand-written TLA+ and has no generated source artifact.

## Cancellation and iterator return

`cancel.ts` models one abandoned subtree, one live sibling and one source
iterator with at most one pull in flight. Subtree abandonment signals only
the subtree. An external abort signals both. If the iterator has not
exhausted, stopping invokes `return()` once. A pending pull can still
resolve before or after that return settles, and its value is dropped.
Pull failure, return rejection, and repeated iteration are outside the
model. The mutants test abort scope, return invocation, and late delivery
separately.

## Delivery deadlines and list admission

`delivery-deadline.ts` covers one incremental delivery or subscription event,
including expiry before execution, after a completed field and before publication.
Its two-entry list bound selects list and item nullability independently,
and covers both ordinary and loadable completion. A generic-path boolean
abstracts interface/union arrays and object iterables that share the generic
admission loop; it does not multiply those equivalent source shapes into
separate scenarios. Retrieving the second entry can advance the clock to the
deadline before child admission; an ordinary clock tick can also win between
retrieval and admission. The second read can succeed, throw or reject. A failing read before expiry
remains an ordinary iterator error; after expiry it uses the same list cutoff
before global pending-ticket deadline capture.
An admitted first object can leave a descendant queued
and a lazy or promise-valued child pending. A child timeout can already have
been recorded before list admission notices expiry. An independent pending
sibling remains outside the list even when its required boundary bubbles to
the root. The clock remains bounded to three ticks.

`listAdmissionOwnsExpiry` requires exactly one timeout at the list position,
no admitted expired child, a null list and bubbling determined solely by list
nullability. `listExpiryCutsOffQueuedDescendants` requires immediate list
invalidation before collecting pending timeouts: neither queued descendants nor
admitted lazy/promise children acquire new timeout errors below that list.
`listExpiryKeepsRecordedChildTimeout` preserves a child timeout recorded before
the cutoff, and `listExpiryKeepsCapturedPending` retains unrelated pending errors
across list invalidation and required-root bubbling. The ten admission needles
skip the list guard on loadable arrays, attribute the timeout to an item, let
item nullability control bubbling, leave queued descendants live, erase an
already captured sibling timeout, capture admitted lazy/promise children before
the cutoff, skip invalidation only on the generic path, drop a previously
recorded child timeout and discard unrelated pending work on required-root
bubbling. Two further needles capture a pending descendant before invalidation
only on a synchronous read throw or asynchronous pull rejection.
Existing delivery, cancellation, completed-field and source/event deadline
properties and their isolated needles remain enabled. Runtime tests own actual
array getters, iterator methods, abstract resolution, error paths and the full
nullability matrix; this model checks symbolic admission and capture ordering
across those same nullable choices.

Run `pnpm --filter ./verification run models DeliveryDeadline` for the thirteen
properties and twenty-one isolated needles, or use the full model gate.

## Subscription overlap and unsubscribe

`subscription-overlap.ts` admits at most two source events through one
pending pull at a time. Both events can execute concurrently and complete
in either order. The model chooses source order for publication and assigns
each event a distinct symbolic result. Unsubscribe signals all in-flight
executions and prevents late pulls from starting more work or late and
buffered completions from producing responses. The source return protocol
is checked in `cancel.ts`. Source errors, backpressure beyond the two-event
bound, and natural stream termination are outside the overlap model.

The five mutants cover out-of-order publication, cross-event result mixing,
missing event cancellation, buffered delivery after close, and an event
admitted from a pending pull after close.

## Incremental delivery

`IncrementalSchedule.tla` models the lazy execution policy for RFC #1110.
Each request for another payload admits one stage. An initial or deferred
stage resolves a group, and a stream stage resolves at most one item or
finishes the source. A stream can publish a null item with an incremental
error when items are nullable. A boundary failure sends the error on the
unit's `completed` notice, discards its unpublished patch, and leaves
previously published data intact. Child work enters the queue in the same
payload that announces it, after testing that its parent was published live.
Independent pending units can execute in either order.

The mixed fixture has two sibling deferred fragments, a fragment nested
inside one of them, a stream under the initial result and a second stream
under the deferred result. A root or object failure can suppress the
initial stream and deferred work. A boundary failure in the enclosing
fragment suppresses both children, and a nullable child-list failure
suppresses just its stream. The mixed fixture bounds each stream to one
incremental item and uses non-null items. Its properties check demand,
live parents, item count per stage, terminal failure payloads, pending and
completion accounting, preservation of published data, and eventual
completion including releasing abandoned iterators. Each local property
has a mutant that fails with that property alone and passes with all
the others.

`IncrementalDefer.tla` and `IncrementalStream.tla` project execution
outcomes and observations from that same scheduler into the pinned upstream
`Defer` and `Stream` modules. The projections check all of the published
invariant and temporal property operators directly with `INSTANCE`.
The defer projection uses the oracle's operation shape with all directives
honored. The stream projection uses one initial item and at most two
incremental items, checks both item nullabilities, and includes consumer
cancellation and cleanup of a source acquired during an initial stage.
Initial list exhaustion, initial null propagation and later source errors
are separate outcomes.

Run `pnpm --filter ./verification run models Incremental` with the frozen dependencies
installed. This checks the mixed model and all three oracle configurations.
The bridge asserts each upstream operator through the `Safety` and
`Observations` properties. Its local mutants isolate those two configured
properties. The pinned kit has no incremental area.

The models verify symbolic stage outcomes and payload observations. They
assume fair progress by a consuming client and settling stages for
termination. Resolver calls within a stage, early execution, inlining,
hung sources, cancellation of mixed workloads, and transport encoding are
outside the bound. The stream projection checks properties rather than
refining the upstream transition relation, which permits speculative pulls
and batched deliveries. Runtime conformance requires separate execution
tests that observe demand, iterator calls, and payloads.
