# Execution models

These bounded models cover [LLP 0009](../../../llp/0009-execution.guide.md) and
[LLP 0012](../../../llp/0012-tla-verification.guide.md) for the dispatch
logic in [src/engine.ts](../src/engine.ts) and the subscription stream in
[src/stream.ts](../src/stream.ts). Incremental delivery belongs to LLP 0010.

## Breadth scheduling and refinement

`BreadthSchedule.tla` is shared by the two breadth drivers. A dispatch
takes every ready job for its field plan at the shallowest ready depth.
Deeper work can dispatch while a shallower resolver awaits a result. The
checker interleaves dispatches and individual job settlements. The local
`Breadth.tla` driver has two parents, each with one child, and an
independent sibling to exercise both batching and depth priority.

`BreadthConformance.tla` drives the same scheduler with all 27 execution
fixtures from the installed graphql-tla 0.1.0 package, matching repository
pin `b74c41c`. The fixture bounds include list lengths from zero through each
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
runtime equivalence are outside the model.

The scheduler and both drivers are hand-written TLA+ so the bridge can use
upstream operators and the shared scheduler directly. Run both checks from
the repository root with the frozen dependencies installed:

```sh
pnpm run verify:specs
pnpm exec node packages/execution/tla/check-breadth.mjs
```

The second command stages symlinks to the installed oracle modules in a
temporary directory. Optional fixture names restrict baseline checks. The
bridge always checks the two scheduler mutants on `lists` and an omitted
response error on `leaves`. Each mutant must fail its individual property
and pass with the other properties enabled. With tla-ts 0.0.10, the 27
fixture runs visited 13,225 distinct states in total, with 3,647 for `lists`,
the largest run.

## Cancellation and iterator return

`cancel.ts` models one abandoned subtree, one live sibling and one source
iterator with at most one pull in flight. Subtree abandonment signals only
the subtree. An external abort signals both. If the iterator has not
exhausted, stopping invokes `return()` once. A pending pull can still
resolve before or after that return settles, and its value is dropped.
Pull failure, return rejection, and repeated iteration are outside the
model. The mutants test abort scope, return invocation, and late delivery
separately.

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
