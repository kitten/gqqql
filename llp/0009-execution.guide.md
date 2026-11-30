# LLP 0009: Values and execution

**Type:** Guide\
**Status:** Active\
**Systems:** Values, Execution, Response\
**Related:** LLP 0003, LLP 0004, LLP 0005, LLP 0010, LLP 0012

## Intent and status

Implemented in `@gqqql/values`, `@gqqql/execution` and `@gqqql/response`
(non-incremental part). The executor algorithm follows graphql-breadth-js
([breadth notes](../docs/support/references/graphql-breadth.md)). Other inputs: optional ideas
from graphql-jit that need no code generation
([graphql-jit notes](../docs/support/references/graphql-jit.md)).

## Scope

- Requests: operation selection, optional validation step, variable coercion
  (Spec §6.1, §6.1.1, §6.1.2).
- Query, mutation with serial root fields, subscription with source and
  response streams and unsubscribe (Spec §6.2.1–§6.2.3.3, §6.3.4).
- Field collection and collected-field execution (Spec §6.3.1–§6.3.3),
  meta-fields through the same plan path (RFC #1177 room).
- Argument coercion, value resolution, value completion, error handling
  (Spec §6.4.1–§6.4.4).
- Response format and ordered serialisation (Spec §7.1, §7.2). Errors in the
  response are plain records in the Spec §7.1.6 shape, not `GraphQLError`
  instances. They carry `path` (a MUST) and the field's schema coordinate
  (Spec §2.14), which the field plan already knows, serialised as
  `extensions.coordinate` (Q39); they carry no
  `locations` (Q38, LLP 0000). Meta-fields have no coordinate.

Response serialization uses the runtime's JSON encoder. The
[plan-ordered JSON trials](../docs/support/core-shape-trials.md#plan-ordered-json)
lost throughput on wide HTTP results.

### Lazy field-error location trial

Spec §7.1.6 recommends locations when an error can be associated with a
specific point in the document. The prototype retained source text with
one weak association per parsed document. The first error replayed the
source against the original selection tree and replaced the source entry
with a location index by node identity. Merged selections kept distinct
field starts, aliases used the alias start, and list items used the field
that produced them. Fragment argument coercion used the spread start.
Native and shim execution used the same index. The AST stayed position-free
and successful field dispatch did no location work.

The full prototype passed the pinned strict execution kit. Location shape,
presence and accuracy each passed all 28,180 applicable cases. The 6,312
fragment-argument cases also passed, with the spread's error located at
its actual origin. A focused native and shim test checked merged aliases
in a query and fragment across CRLF boundaries.

The [execution fixture driver](../bench/execution-location-workloads.mjs)
reuses the flat and deep execution workloads. Its failure cases make list
elements nullable and fail the label getter on every other row. Node
22.23.5 on Apple M3 Ultra ran the built baseline (`4370e09`) and prototype
in serial baseline/prototype/prototype/baseline order with three 240 ms
laps per process. Values are median operations per second. A fresh case
includes parsing a new document and building its execution plan. This
first run used field locations only. The second run also located spread
failures, with the same document registration and successful dispatch.

| Execution fixture | Native baseline → prototype | Shim baseline → prototype |
|---|---:|---:|
| Flat 1, warm success | 1,167,178 → 1,214,838 | 1,069,773 → 1,080,827 |
| Flat 1, fresh success | 257,848 → 273,938 | 172,913 → 172,491 |
| Flat 1,000, warm success | 8,415 → 8,872 | 8,186 → 9,027 |
| Flat 1,000, fresh success | 8,515 → 8,704 | 8,282 → 8,572 |
| Deep 18, warm success | 99,826 → 106,167 | 90,583 → 104,573 |
| Deep 18, fresh success | 37,814 → 41,439 | 31,007 → 33,314 |
| Flat 1, warm failure | 776,105 → 754,688 (−2.8%) | 133,425 → 125,222 (−6.1%) |
| Flat 1, fresh failure | 263,350 → 226,643 (−13.9%) | 82,651 → 72,593 (−12.2%) |
| Flat 1,000, warm failure | 3,470 → 3,038 (−12.4%) | 326 → 316 (−3.2%) |

The first order showed a slower opening baseline arm across several
success fixtures. A second success-only run reversed the process order,
used three 360 ms laps per arm, and included the existing parser fixtures.
Parentheses show the minimum and maximum of the six laps per revision.

| Success control | Baseline ops/s | Prototype ops/s | Median change |
|---|---:|---:|---:|
| Flat 1 warm, native | 1,234,615 (1,193,341–1,248,848) | 1,199,114 (1,100,481–1,240,497) | −2.9% |
| Flat 1 warm, shim | 1,092,269 (1,076,013–1,109,695) | 1,068,172 (952,231–1,100,117) | −2.2% |
| Flat 1 fresh, native | 269,165 (214,938–271,138) | 268,090 (207,935–273,078) | −0.4% |
| Flat 1 fresh, shim | 192,820 (187,408–196,142) | 174,656 (161,455–190,399) | −9.4% |
| Deep 18 fresh, native | 37,876 (37,400–39,378) | 38,413 (36,436–40,593) | +1.4% |
| Deep 18 fresh, shim | 33,790 (32,937–34,143) | 33,170 (30,874–33,924) | −1.8% |
| Kitchen-sink parse | 223,235 (215,457–225,911) | 213,583 (197,952–213,991) | −4.3% |
| Introspection parse | 173,744 (169,193–178,388) | 171,415 (164,741–177,703) | −1.3% |
| Order-dashboard parse | 68,746 (67,131–69,930) | 66,723 (65,079–69,732) | −2.9% |
| Many-small-operations parse | 70,987 (68,936–71,951) | 71,111 (68,558–72,328) | +0.2% |

The kitchen-sink ranges separated, and both mirrored comparisons lost
5% or more. Fresh flat 1 shim throughput fell in both mirrored comparisons
(3.9% and 14.8%), although its lap ranges overlap. The result shows a cost
on successful parsing even though location replay runs only on failure.
Reject the prototype. Performance decides this SHOULD-level trade-off.
Keep Q38 and the Q40 waiver. No gate check or capability changes.

## Field plans

Planning is cached by schema, document and operation identity. Field plans
are instantiated lazily per concrete type. They hold response keys, schema
definitions, child scopes and nullability. Request field collection evaluates
include/skip conditions and combines groups in first-seen response order.
On first ordinary breadth collection each engine chooses a collector.
The first engine for a plan uses ordinary collection. Subsequent engines
can retain ordered merged fields with the compiled concrete scope after
checking applicable selections for variable-driven inclusion or exclusion.
Dynamic scopes keep collecting per request. Argument and resolver bindings
stay request-local.

For an ordinary query, install fixed-schedule lookup on the engine when
its collector first admits reuse. Later collections on that engine read
an already admitted fixed schedule before consulting request-local
storage. Cache misses and variable-dependent scopes use the ordinary
request-local path. The first engine for a plan keeps that path for all
its scopes. Performance selects this placement.
[Paired measurements](0013-benchmark-harness.guide.md#install-fixed-lookup-at-collector-admission).

Correctness limits reuse to ordinary collection. Fragment arguments bind
variables to individual fields and child scopes. Staged collection registers
deferred work and suppresses streaming on merged fields. Subscription source
collection checks for unknown root fields, which ordinary collection skips.
Those collectors keep their existing behavior. Admission happens on breadth collection and excludes eager child planning.

For `@include(if: $show)` and `@skip(if: $show)`, Spec §3.13.1–2 define
`if: Boolean!`. Spec §5.8.5 still permits `$show: Boolean = true` at that
location, and Spec §6.1.2 retains an explicitly supplied null.

Spec §3.12 Input Coercion calls for a request error when a non-null
argument receives a null variable value. The explanatory note in Spec
§5.8.5 calls for an execution error for a non-null argument receiving null.
Spec §6.4.1 raises that error in `CoerceArgumentValues` during field
execution. For these directives, gqqql follows the specific field
collection algorithm in Spec §6.3.2. It reads the literal or already-coerced
variable directly, without calling argument coercion for these conditions.
An explicit null excludes a selection under `@include` and keeps it under
`@skip`, for fields, inline fragments and fragment spreads alike. An
omitted variable uses its default. Boolean literals take the same comparison
path as before. Tie-breaker: correctness.

The pinned graphql-tla `docs/spec-gaps.md` records the conflict as gap 30,
with no graded fixture. The local reading leaves the upstream gap open.
The [HTTP regression tests](../packages/runner/test/http.test.ts) cover the
reading.

Building skip/include predicates while collecting concrete selections
raised reused-document throughput from 18,960 to 19,450 ops/s and
reduced fresh-document throughput from 11,350 to 10,876 ops/s on the
conditional abstract fixture. Keep direct reads at collection. See the
[predicate trial](../docs/support/execution-incremental-performance.md#conditional-predicates).

A concrete field plan resolves the named return type once, including
the type at the end of any list and non-null wrappers. `FieldPlan` and
its resolver view expose the reference as `namedReturnType`. Completion
uses it for every value of that field. Tie-breaker: performance.
[Paired measurements](../docs/support/performance-continuation.md#named-return-type-on-the-field-plan)

Variable, argument and leaf coercion plans are cached per operation and scalar
registry. Argument plans prepare constants and resolve variable values at
execution. Treat scalar registries as immutable while reusing a plan.
Input object coercers keep a name index for supplied-field checks and
reuse an ordered list of compiled slots when coercing values. Singleton
list promotion allocates the frozen result list directly.
[Coercion measurements](../docs/support/performance-audit.md#dedicated-trials)

Field argument plans bind direct variable names and prepare built-in and enum
literals and leaf defaults during plan construction. Ordinary object and list
literals can reuse frozen constant subtrees even beside request-dependent slots.
Prepared failures surface in argument, field and list order during execution.
OneOf literals retain the ordinary coercer. Custom scalar literal hooks stay
lazy and receive the original literal and variables at the existing evaluation
boundary, including for constant children of mixed literals. Composite defaults
keep their existing lazy cycle detection. Correctness determines folding
eligibility and performance motivates the specialization.

A schema without a supplied scalar hook registry shares its structural
input compiler across operations. Schema-owned recursive input objects
reuse ordered field coercers, and type references key a weak cache.
Execution and the shim omit the empty registry when compiling input
types. Explicit scalar registries keep separate compilers. Each
execution still checks its raw variable objects.

In the serial screen, binding literals and references improved native
Mercurius mixed arguments from 5,647 (5,616–5,678) to 5,886
(5,805–5,968) req/s and literal arguments from 11,814
(11,716–11,911) to 12,438 (11,975–12,900). The initial
16-alias literal cold pipeline fell from 5,848 to 5,410 ops/s.
In isolation, schema-level structural sharing improved the 16-alias
literal cold pipeline from 5,950 to 7,920 ops/s, the 192-alias
literal case from 523 to 704, and the 192-alias mixed case from 649
to 884. The combined measurements are in
[LLP 0013](0013-benchmark-harness.guide.md#argument-coercion-at-scale).

A separate fast path for whole literal argument maps improved the
16-alias cold literal pipeline from 5,848 to 6,435 ops/s, while the
192-alias mixed pipeline fell from 660 to 632 ops/s in the same
screen. Keep per-slot literal folding and the shared structural
compiler.

### Warm wide argument execution

On repeated ordinary queries, a root with at least 16 direct fields
can reuse the collected field sequence when every field is known,
has no directives, and has a distinct response key. The first request
uses ordinary collection. Fragment binding, incremental delivery,
mutation sequencing, and any root that fails admission continue to
collect as before. Each root field dispatches once, so it does not
need the engine's per-field argument result cache. The interpreter
still resolves and completes every field with the current request's
coerced variables, hooks and liveness.

Argument plans key the common lookup by field syntax node and keep a
definition check. A node used under another concrete type has a
separate entry for that schema field, so defaults and custom scalar
coercion cannot cross definitions. Bound maps use indexed slots and
build fast-property records with a null prototype. Preserve declared
key order, omitted entries, frozen results and error precedence.
These choices remove warm collection and allocation work without
changing the completion schedule. Tie-breaker: performance, with
correctness governing eligibility and fallback.

[Paired warm and cold measurements](0013-benchmark-harness.guide.md#stage-0-warm-argument-results)

Coercion continues to check the supplied input-object keys. Memoizing the
last accepted key sequence in each compiled input-object coercer failed to
improve warm nested variables or the direct catalog pipeline. The key
shape never substitutes for coercing the submitted values and defaults.
[Key-shape measurements](../docs/support/direct-pipeline-performance.md#input-key-shape-trial).

Input coercion emits frozen, null-prototype maps and frozen lists. Plans
can share constants and defaults, so scalar hooks for those values return
immutable results. JavaScript `undefined` denotes an omitted value, including
when counting supplied OneOf keys. Explicit null is supplied. An ordinary
input object still rejects unknown keys, and list slots preserve position.

Native ordinary, plain, batch and abstract callbacks can declare their
argument shape. The value-map type exposes typed input records and lists
as recursively readonly. Keep opaque scalar arguments as `unknown` in
untyped maps and keep the mutable context type. Scalar literal hooks
already receive the readonly native AST and a readonly variable map.
See [shim input adaptation](0011-graphql-js-shim.guide.md#variable-and-argument-adaptation).

Share a native argument map across live parents in the same field group.
Independent fragment scopes still compose a map to preserve shadowing,
omission, and the caller's operation variables. That copy establishes
scope. Frozen native literal and default values can also be shared
across executions.

Singleton list promotion receives a present, non-null value after the outer
coercer has handled variable references. Element coercion still maps a sparse
slot or an omitted variable to null at its index. Keep raw input shape, scalar
and enum checks, own-key lookup, defaults and cycle detection, and both OneOf
checks. These preserve omission, explicit null and error precedence.

A supplied OneOf member can satisfy the raw key check and then
produce null from a custom scalar input hook. Spec §3.10.1 disallows
that coerced map. Apply the error rule of the coercion phase
(Spec §6.1.2 for variable coercion and §6.4.1 for argument coercion).
The [differential fixture](../bench/differential/input.test.ts) observes
a pathless request error for the variable and a field error for the
literal in native and shim execution. GraphQL.js 17.1 supplies a null
argument without an error in the variable case. The two outcomes are
asserted individually. Correctness preserves the OneOf post-coercion
check and the variable-before-execution boundary.

Keep the ordinary execution entry and ordered slot traversal. Binding
a prepared operation did not reliably help small requests even with
preparation free. Direct tuple indexing did not reproduce its initial
coercion gain after reversing the pair order.
[Prepared entry](../docs/support/performance-continuation.md#prepared-operation-entry-point)
· [Slot traversal](../docs/support/performance-continuation.md#indexed-coercion-slots).

Precomputed completion closures and cross-request static field groups
were evaluated after LLP 0014. The interpreter keeps its existing
completion path. Closures gained 13.1% warm on the flat 1,000 sync
per-object fixture, but charging the first type bindings cost 17.1%
on flat 1. Field-group caching also slowed the small fresh-plan cases.
[Closure measurements](../docs/support/interpreter-final-trials.md#completion-outcome)

Deferring handler construction to the second high-fanout encounter
recovered 13.9% on warm flat 1,000 async batch. The schema builder
was unchanged and the single-item first request stayed within its
timing spread. The cold tree-in-list batch workload still lost
throughput in the mixed suite. The default retains generic completion.
[Deferred-handler measurements](../docs/support/interpreter-final-trials.md#deferred-handler-construction-follow-up)

## Executor

- Breadth-first: dispatch the shallowest ready depth, grouping ready objects
  by selection and concrete type. A pending resolver can overlap with deeper
  ready work. Depth counts list indices and field keys. This retains batch
  opportunities among ready objects without waiting on an unrelated resolver.
  Tie-breaker: performance.
- Decided: native resolvers are batch resolvers per field plan,
  `(field, parents, context) => results[]`. A gqqql per-object form
  `(parent, args, context, field)` receives the field plan, not a graphql-js
  `GraphQLResolveInfo`. It is adapted with one shared settle cycle for
  promises it returns. graphql-js-style `(source, args, context, info)`
  resolvers and lazily built `info` objects exist only in the shim (LLP 0011),
  which adapts them onto the per-object form.
- Lazy queue drained synchronously for synchronous loaders; settled values
  continue without a microtask hop.
- Keep the breadth queue for singleton levels. A slot that drained at the
  existing wave boundary gained 7.1% on deep narrow 18 with split promotion.
  Flat 10,000 sync per-object stayed 3.6% slower across independent timing
  windows. Tie-breaker: performance.
  [Singleton measurements](../docs/support/interpreter-final-trials.md#singleton-outcome)
- Consecutive object completions with the same depth, selection scope
  and concrete type append to the most recently enqueued group directly.
  The breadth queue still owns group insertion and dispatch order. Detach the
  cached group before dispatching its wave so a later settlement at the same
  depth creates fresh work.
  [Breadth queue measurements](../docs/support/direct-pipeline-performance.md#breadth-queue-group-reuse).
- Paths built only when an error or a resolver asks for them.
- Native resolver field metadata is built when calling an application
  resolver or method. Plain property reads and built-in meta-fields
  complete without it, and per-position signal caches are allocated on
  first use.
- No `info` object in the native path; the field plan carries what a resolver
  needs. The shim builds `info` lazily from it.
- Mutation root fields run serially and stop as the spec allows.
- No `execute` middleware and no per-field instrumentation hook. Hosts and
  the runner wrap whole phases (LLP 0005).
- An explicitly registered resolver for a field on an introspection type
  takes precedence over that field's default introspection data resolver.
  Root meta-fields keep their built-in resolution.
- Abstract type resolution may be asynchronous.
- Error propagation is a strategy in the plan (RFC #1163 room). Decided: errors
  under an already-nulled position are always dropped (RFC #1184). There is
  no option to report them, and they are never collected. Tie-breaker:
  performance; graphql-tla accepts both behaviours.
- Abort: an `AbortSignal` per execution reaches resolvers; abandoned work under
  nulled positions is cancelled, not only discarded.
- `subscribe` opens the source and executes its events in one native entry
  point. Subscriptions pull the source serially. Concurrent consumer reads can
  overlap event execution, with responses delivered in source order.
  Unsubscribe aborts in-flight events and closes an unexhausted iterator.
  Tie-breaker for source order: correctness.
  Events on one subscription reuse collected field groups by selection
  scope and concrete type because their coerced variables stay fixed.
  Each event still owns its response positions, errors and pending work.
  [Subscription measurements](../docs/support/performance-audit.md#dedicated-trials)

A response position carries its output container and slot. The slot may
differ from the reported key, as with a streamed item. Completion and null
propagation write through the same position without installing a setter
closure. Per-object metadata retains an enumerable signal accessor. Resolver
views share the accessor function and allocate index arrays when signal
tracking needs them. Synchronous values proceed to completion without
creating promise settlement callbacks.
[Interpreted hotspot measurements](../docs/support/interpreted-hotspots.md)

Known null object-list items use the same non-null failure path as generic
completion. Resolver values still need failure and lazy tags, thenable and
iterable detection, batch and loader cardinality, and abstract type membership.
Field plans can encounter missing types or input-only types through invalid
schemas or unvalidated execution. Keep the completion errors for those cases.
Position liveness, null bubbling and mutation ordering are execution guards.
Correctness determines which checks remain.

The syntax-error predicate accepts unknown thrown values and checks the
structural record. Response formatting reuses its captured message and cause,
with syntax source and offset checked before computing a location.

### Subscription source failures

The [seeded subscription suite](../bench/differential/subscription.test.ts)
checks source setup and per-event execution separately. Under Spec
§6.2.3.1, failures while opening the source are request errors without
`data`. GraphQL.js adds the selected field's response path to resolver
setup errors. gqqql leaves the path absent because there is no field in
a response result at that phase (Spec §7.1.6). gqqql also returns a request
error if acquiring the advertised async iterator throws. GraphQL.js
rejects the `subscribe` call with that cause. Event execution paths still
match exactly. gqqql closes an unexhausted source after a rejected pull.
GraphQL.js propagates that rejection without calling `return()`.

Spec §6.2.3.2 requires the response stream to complete with the source
stream's error. Native and shim subscriptions surface that original error
even if closing the iterator fails after the pull fails. The differential
regression asserts error identity and checks that gqqql attempts cleanup
once. The same precedence applies when event execution itself rejects.
Explicit consumer cancellation retains its existing cleanup behavior.
Kitt chose the spec reading for this proof-of-concept conformance fix,
with the public behavior change recorded for Phil to check.

The paired native subscription benchmark used built packages, Node
22.23.5 on an Apple M3 Ultra, and serial baseline/fix/fix/baseline order
with three 500 ms laps per arm. Median operations per second and full
observed ranges are from six laps per revision.

| Workload | Baseline `88a9021` | Fix `8202314` |
|---|---:|---:|
| 128 events | 7,597 (7,380–7,687) | 7,650 (7,475–7,988) |
| 128 overlapping events | 4,417 (4,398–4,457) | 4,410 (4,384–4,609) |
| Cancel pending pull | 241,402 (239,141–242,833) | 244,705 (241,675–247,229) |

The ranges overlap for all three workloads.

### Result representation

Ordinary execution completes into records and arrays followed by native
JSON serialization. A separate JSON entry point that escaped leaves at
completion time lost throughput on both flat 1,000 and catalog 72×48.
The trial avoided storing raw scalar values until serialization, which
distinguishes it from the earlier plan-ordered emitters. Both designs
still needed container slots so null propagation could invalidate a
result before publication. The throughput loss settles this trial.
[Completion-fragment measurements](../docs/support/direct-pipeline-performance.md#json-fragments-at-completion).

At final drain, hand the completed data to the result and clear the
engine's internal result slot. A root position points to that slot so
propagation can null the result while work is active. After drain, an
old-generation slot still pointing at the new data makes minor GC
treat the result graph as live until major GC can reclaim the slot.

### Per-object resolver info

Each ordinary native per-object invocation receives a distinct,
position-bound view. Its field and request metadata, including
the response alias and signal, are inherited read-only accessors.
Own-key enumeration and object spread omit that metadata. Read
the accessors and call `info.path()` and `info.signalAt(index)`
with the actual view as the receiver. The view's private state
requires that receiver, including when a caller uses a wrapper
or a detached method.

Reading metadata through a retained view works across overlapping
callbacks and after execution. Paths are built on demand. Signals
are created on demand and retain their per-invocation identity and
cancellation behavior. The view retains the plan, arguments,
variables, position and signal scope without retaining the engine
or its scheduling caches. Resolver signatures, invocation counts
and the selection of errors stay the same. Batch, abstract and
subscription-source views expose the same metadata through inherited
accessors. They keep their existing indexed path and signal semantics.
[Shim differences](../packages/graphql-js/README.md#differences-from-graphqljs-171)

### Metadata-free per-object resolvers

`plainResolvers` registers `PlainFieldResolver` callbacks by schema coordinate.
The executor passes parent, coerced arguments and context. It does not build
a field view or give that invocation a per-position signal. Batch resolution
takes precedence, then `resolvers`, then `plainResolvers`, and then the
existing fallback or property resolution. Plain callbacks can return
thenables and lazy values, and failures follow the ordinary path and null
propagation rules. Source subscriptions and abstract resolvers retain their
own signatures. The native runner forwards both registries. Tie-breaker:
performance, measured on callback-heavy result trees.
[Paired measurements](../docs/support/direct-pipeline-performance.md#metadata-free-resolver-trial).

Standard callbacks construct paths and per-position signals on
demand. They receive a field view. A proxy delaying the whole
view increased the cost even for metadata-free callbacks and had much
slower path and signal reads. JavaScript callbacks may observe their
fourth argument via defaults, rest parameters or `arguments`, so
the executor does not infer metadata use from declared arity.
[Lazy proxy measurements](../docs/support/direct-pipeline-performance.md#transparent-lazy-resolver-metadata).

Graphcache updates one mutable context during its synchronous cache walk.
Server resolvers can keep their field view across a yield while sibling
callbacks run, so a view stays bound to the original response position.
Share field-plan and request data and derive paths and signals from that
binding. A cursor reused as the fourth argument would change what earlier
callbacks observe after a later callback starts. Tie-breaker: correctness.
[Graphcache reference](../docs/support/references/graphcache.md#resolver-info).

Earlier trials retained the ordinary view's own getter descriptor.
Building it with an accessor literal and applying the getter to a
placeholder slot both lost throughput on per-object calls. Forking
position-bound views from a frozen field-group prototype helped flat
lists but slowed deep execution and shim resolvers. That fork also
omitted inherited data from object spread, which the earlier
contract required. Property-only resolution skips the field view.
[View construction measurements](../docs/support/direct-pipeline-performance.md#resolver-view-construction).

Shim dispatch uses the same internal per-object view and presents
the public info shape defined in [LLP 0011](0011-graphql-js-shim.guide.md#lazy-resolver-info).

#### Resolver-view cost after the POC review

The [resolver-view benchmark](../bench/resolver-view-workloads.mjs)
warms the plan, checks authored response bytes and uses the same
callbacks for both native registries. Baseline `ed8cbf1`, Node 22.23.5,
M3 Ultra. Each arm ran three 255 ms laps in each of two processes in
baseline, comparison, comparison, baseline order. Ranges are observed
ops/s. The wide field-callback case uses the Mercurius wide document
with accessors registered as explicit per-field callbacks. The unchanged
Mercurius workload only registers a root resolver.

| Warm workload | Native with field views | Native metadata-free |
|---|---:|---:|
| Flat 50,000 | 58.3 (57.4–58.8) | 111.5 (109.0–113.4) |
| Tree in list 24×512 | 238.6 (236.9–240.0) | 504.4 (491.0–514.8) |
| Nested arrays | 3,899 (3,847–3,966) | 7,133 (6,703–7,242) |
| Wide with field callbacks | 3,625 (3,497–3,670) | 7,035 (7,007–7,300) |
| Mercurius wide | 9,080 (8,836–9,219) | 9,041 (8,995–9,182) |

The original parse, validate, execute and serialize pipeline still
shows the gap. Paired 310 ms laps measured 50.0 → 78.9 ops/s for flat
50,000, 233.4 → 483.7 for the 24×512 tree and 3,253 → 5,224 for nested
arrays. All three pairs had disjoint ranges. In the separate profiles,
field-view construction was 38–40% of sampled native CPU in the
callback-dense workloads. Flat 50,000 sampled 59.4 MB/op with views
and 24.0 MB/op with the metadata-free registry.

A shared request scope combined the view callbacks' path prefix and
cancellation configuration. It also deferred the view's signal cache
record to the first signal read. Sampled allocations on flat 50,000
fell from 59.4 to 56.5 MB/op. Warm throughput was 58.3 → 58.0 ops/s on
the list and 3,625 → 3,607 on wide with field callbacks. Nested arrays
measured 3,899 → 3,909. Path readers on the large list measured
52.0 → 51.0. All these ranges overlapped. Reject the extra state for
this throughput result.

A plain constructor with the same prototype, initial own keys and
shared signal descriptor also failed to help. In paired 280 ms laps,
flat 50,000 measured 58.2 → 57.3 ops/s, the tree 241.8 → 236.2,
nested arrays 3,827 → 3,887 and wide with field callbacks
3,657 → 3,653. All ranges overlapped. Keep one distinct view and its
position-bound readers for ordinary callbacks. Performance decides
whether to change their construction.

Keep direct installation of the shared own `signal` getter. Select
the getter-install primitive once at module initialization and use
the shared descriptor on hosts without it. The getter keeps the
same function object and delegates to the receiver's `signalAt`.
Each ordinary per-object call still gets fresh view and reader
identities. Key order, own descriptors, detached path and signal
reads, and retained response positions are preserved. This leaves
wave scheduling and the cancellation model unchanged.

The native end-to-end flat 50,000 pipeline went from 65.5 to 74.3
ops/s, up 12.8% and 12.1% in the two process orders. Sampled view
construction fell from 6.63 to 4.98 ms/op. Memoizing signals in a
position-keyed weak cache halved signal-reader throughput. Storing
the memo beside owned scopes shrank the closure context but left both
reader controls within overlapping ranges. Keep getter installation
and retain closure-local memoization. Tie-breaker: performance.
[Native paired measurements](0013-benchmark-harness.guide.md#native-resolver-view-construction).

Use the response position's existing depth to allocate the path array
when a caller reads it. Fill from the end while walking parents. The
path stays a fresh array, including when a detached reader uses it.
The independent trial measured 162.3 (153.3–164.6) → 178.0
(174.6–180.7) ops/s for path readers on the 24×512 tree, in paired
230 ms laps. Flat 50,000 path readers measured 51.1 → 53.3 and
wide path readers measured 3,109 → 3,312, with overlapping ranges.
With the [shim change](0011-graphql-js-shim.guide.md#resolver-info-cost-after-the-poc-review),
the tree repeat measured 166.2 (163.0–167.6) → 175.6 (169.5–182.3).
Keep the depth-sized array for path reads. The view-building cost
for callbacks that ignore metadata remains in the registry comparison.
In the focused nested-array repeat, ordinary views measured 4,478
(3,964–4,510) → 4,217 (3,719–4,525) ops/s while the unchanged
metadata-free control moved 9,100 (8,062–9,191) → 8,068 (7,235–9,133).
The overlapping ranges and larger movement in the control do not
isolate a regression in view construction.

## Wide response dispatch

Per-object dispatch consumes the ready records of a field group directly.
It checks liveness before argument preparation and again as it visits each
record. Only an actual batch resolver needs aligned position and parent
arrays. A per-object field view installs its path and signal methods by
direct assignment after defining its shared signal accessor. Views retain
their own keys, property order and position bindings.

Build child response records by setting the prototype of an empty object
to null. V8 keeps a fast property layout for repeated record shapes.
Keep the dictionary allocation for the engine root, including stream
item engines that store only one slot. Writes
still treat aliases such as `__proto__` as ordinary own keys, and
serialization still uses the complete response object.

List completion selects a concrete-object or primitive-leaf loop for
arrays when the immediate item type permits it. Those loops use the
array's iterator and close it on early exit. Complex values retain
thenable and lazy completion, and concrete objects still join the
breadth queue. Null propagation and error paths remain per position.
Performance decided these changes. The [paired pipeline sweep](0013-benchmark-harness.guide.md#wide-response-pipeline-sweep)
records the comparison and feature controls.

### Wide-pipeline trials

The baseline was `c518ff7`. CPU samples assigned 29.4% of flat 1,000
time and 22.1% of nested-array time to `resolverFieldAt`. Serialization
accounted for 18.2% and 14.6%. The corresponding sampled allocation
was 1,861,705 and 1,405,544 bytes per operation.

Initial screens were serial 280–340 ms windows. The unchanged GraphQL.js
control varied between sessions. Read each row as a comparison within
its session.

| Trial | Flat 1,000 gqqql / GraphQL.js ops/s | Nested arrays gqqql / GraphQL.js ops/s | Decision |
|---|---:|---:|---|
| Baseline | 1,878 / 2,368 | 2,173 / 2,657 | Target both deficits |
| Direct method assignment | 2,094 / 2,407 | 2,147 / 2,461 | Keep in combined path |
| Fast null-prototype records throughout | 2,099 / 1,983 | 2,285 / 2,192 | Retain child representation only |
| Array completion plus fast records and direct method assignment | 2,193 / 2,026 | 2,385 / 2,095 | Keep list specialization |
| Add direct per-object dispatch | 2,511 / 2,361 | 2,888 / 2,591 | Keep direct dispatch |
| Hoist leaf coercion plans into the per-object loop | 2,429 / 2,407 | 2,919 / 2,602 | Reject. The flat margin narrowed from 6.4% to 0.9% |
| Retain dictionary allocation at the root | 2,591 / 2,442 | 2,859 / 2,636 | Keep the root allocation |

Fast-property allocation at the root was rejected after wide streams
measured 6,077 → 5,843 and synchronous streams 9,705 → 9,328 ops/s.
With a dictionary root the corresponding paired medians were
6,134 → 6,153 and 9,699 → 9,752 ops/s. Keep child shapes fast and
retain the root allocation used by the single-slot stage engines.

The final Inspector sample measured 1,566,387 allocated bytes per
flat 1,000 operation and 1,168,554 per nested-array operation, down
15.9% and 16.9% from the initial sample. The flat 1,000 serialization
self-time share fell from 18.2% to 10.6%. See LLP 0013 for throughput
and same-shape GraphQL.js controls.

## Scaled response liveness

An engine with an empty error list has no dead response positions.
Failure and abort append an error before marking a position dead or
canceling work. Ordinary nullable null values leave the error list empty.
Completion and per-object dispatch use that invariant to skip ancestor
walks until the first error. After an error they check the exact ancestor
chain. Each incremental stage or subscription event has its own engine
and error list. Positions retain their parent links for paths, cancellation
and propagation.

Performance decided this change. The serial sweep improved the
216-level narrow chain from 1,359 to 1,719 ops/s and the 24×512 tree in a
list from 141 to 219 ops/s. See [LLP 0013](0013-benchmark-harness.guide.md#scaled-graphql-pipelines)
for the paired sweep, reference rates and per-stage costs.

### Scaled execution trials

The single-candidate screens used 220–240 ms laps at `4ed4fed` and the
same built pipeline fixtures. The table gives median ops/s and observed
lap ranges from the last two control processes. An initial unchanged
control ran the 50,000-row fixture at 36.9 ops/s and the 24×512 tree at
116.3 ops/s. Later controls returned to the initial profiling ranges.

| Trial | Fixture | Baseline | Trial |
|---|---|---:|---:|
| Defer position allocation for default primitive properties | flat 50,000 | 44.8 (43.2–45.3) | 40.7 (40.1–43.0) |
| Defer position allocation for default primitive properties | catalog 192×1 | 881 (856–904) | 761 (740–824) |
| Reuse the group's record array inside object-list completion | catalog 144×96 | 129.9 (127.1–131.5) | 119.1 (115.3–121.5) |
| Reuse the group's record array inside object-list completion | flat 50,000 | 44.8 (43.2–45.3) | 43.6 (42.3–43.8) |
| Allocate per-position signal tracking only when a resolver reads it | catalog 144×96 | 129.9 (127.1–131.5) | 120.9 (118.6–121.5) |
| Allocate per-position signal tracking only when a resolver reads it | tree 24×512 | 142.7 (141.7–144.7) | 141.7 (137.0–142.8) |

Reject all three on throughput. In particular, the signal trial removed
the eager ownership array from normal resolver calls and introduced a
request-local WeakMap for calls that needed signals. The large explicit
resolver workload had no clear gain. The large default-property catalog
also lost throughput in the same build.

### Resolver boundary at scale

Tie-breaker: performance. The executor creates a per-object signal ownership
list only when the resolver reads a signal. It stores the list on the
response position so synchronous completion and either settlement mode can
release the same scopes. Resolver views keep their current path and signal
contract. This retrial avoids the WeakMap lookup from the earlier signal
ownership experiment.

Measurements used Node 22.23.5 on an Apple M3 Ultra, with two built processes
per revision in mirrored order and three 400 ms laps per process. The
pipeline parses and validates a fresh document, executes and serializes
it. Values are median ops/s with observed ranges.

| Fixture | Before | Position-owned signals | GraphQL.js 17, same confirmation |
|---|---:|---:|---:|
| Flat 50,000 | 46.73 (44.21–47.42) | 48.13 (46.23–49.20) | 47.98 (45.48–48.34) |
| Tree in list 24×512 | 216.38 (201.72–225.22) | 224.93 (223.57–226.66) | 193.20 (185.31–194.49) |
| Catalog 144×96 | 139.50 (136.15–146.83) | 142.43 (135.43–145.18) | 74.32 (74.11–75.78) |

The independent first sweep improved the flat and tree medians by 3.1%
and 7.2%, respectively. All eight original pipeline controls had
overlapping ranges. Its warm property, method and signal controls ran
lower, so the confirmation repeated those cases and added incremental
and subscription controls. Warm flat 1,000 property reads ran at
6,700 → 6,637 ops/s, methods 4,278 → 4,390 and path plus signal
2,938 → 2,895. The async stream ran at 8,118 → 8,183 ops/s and
overlapping subscription at 4,006 → 3,906. The ranges of the lower
medians overlap. Sampled allocation fell from 76.3 to 64.0 MB/op on
flat 50,000 and from 16.7 to 13.6 MB/op on the tree. View construction
remains the top sampled CPU site on both shapes. The flat throughput
overlaps GraphQL.js 17. The tree median is 16.4% ahead.

A separate dispatch trial skipped the ready-column liveness scan before
the first error, hoisted output slot details and wrote primitive leaves
directly to their slots. Reject it. Flat 50,000 ran at 46.38
(46.28–46.67) → 46.48 (40.77–47.16) ops/s. Tree 24×512 ran at
209.00 (205.03–218.94) → 214.85 (207.27–221.62). Nested arrays gained
3.2% and warm flat 1,000 property reads lost 3.6%, both with overlapping
ranges. The dispatch changes did not earn a separate path.

### Primitive column position elision

The initial column variant deferred position allocation for default
properties and metadata-free resolvers in non-singleton leaf groups.
The same branch sat in the shared per-object loop. The narrow
conditions still allowed successful primitive values to write directly
while methods, thenables, errors and lazy results had normal positions.
Two processes per build in ABBA order measured these medians and
observed ranges in ops/s.

| Fixture | Control | Column variant |
|---|---:|---:|
| catalog 144×96 | 121.7 (116.8–123.2) | 133.3 (127.3–134.9) |
| flat 1 | 118,565 (114,676–121,907) | 108,873 (97,634–115,709) |
| async flat 1,000, warm per-object | 1,660 (1,599–1,691) | 1,562 (1,425–1,651) |
| flat 50,000, metadata-free diagnostic | 51.6 (50.9–52.7) | 75.4 (73.8–77.5) |
| tree 24×512, metadata-free diagnostic | 212 (210–217) | 251 (241–253) |

Reject the shared-loop variant on the small and async controls.

A follow-up routed eligible columns into their own loop and left
the ordinary resolver loop intact. Against the liveness interpreter,
catalog 144×96 changed 122.9 (113.4–132.8) → 133.8 (131.7–136.1)
ops/s. With metadata-free resolvers the 50,000-row list changed
72.7 (72.1–73.5) → 79.6 (78.6–80.4) ops/s. Cancellation during a
pending subscription pull fell from 202,482 (182,275–212,142) to
179,072 (167,242–190,523), a median loss of 11.6%. The isolation
trial preserved the ordinary single-row rate but did not clear the
cancellation control. Keep the existing position allocation.

The isolated leaf-array coercion trial resolved the active scalar
registry's coercer on the first primitive item and reused it for later
items in the same array. After removing the accompanying schema index
from the trial, the catalog 144×96 median was 104.9 → 104.1 ops/s, with
observed ranges of 103.0–106.1 and 100.4–109.0 over six 270 ms laps
per build. Catalog 72×48 changed 369.4 → 364.7 ops/s, and warm
flat 1,000 changed 5,132 → 5,152 ops/s, both within the observed
ranges. Keep the existing leaf coercer lookup.

### Cached root dispatch and primitive property completion

The Mercurius native diagnostic puts 4.0% of active sampled `hello`
CPU in field merging and 2.8% in engine construction. On the wide
query, per-object dispatch accounts for 24.5%, field-position creation
and writes account for 22.0%, and object and object-array completion
account for 11.5%. Native leaf coercer dispatch accounts for 3.0%.
The dispatch and position sites determined the order of the trials.

Cache a single known, directive-free root field per operation. Admit
ordinary root work directly, allocating the depth queue if child work
becomes ready. Retain the root loader drain before the next ready depth.
Mutation roots retain their serial entry. Bound fragment scopes and
staged execution retain their collectors. Resolver lookup stays live at
dispatch so a native resolver can update a later native callback.

For a default-property scalar or enum column, complete the initial
primitive values without a field position, including singleton groups
and short lists. Use the general leaf coercer below eight parents and
retain the canonical built-in loops for wider columns. The first
method, object, or required null enters the ordinary loop with its
already-read value. A throwing getter or coercer materializes the error
position. Nullable null is written directly. Required null and
non-primitive values use the ordinary completion and settlement rules.
The optimization preserves value validation and the order of property
reads, output keys and errors.

Performance selects the general loop for short columns. Extending
the canonical loops to short columns slowed the native deep tree.
Extending speculative projection to sibling root fields
changed the observed order of a root loader and a getter and repeated
reads on a failing list. [Paired measurements](0013-benchmark-harness.guide.md#primitive-writes-in-short-breadth-columns)
cover multi-root and the existing broad and solitary query paths.

The independent sweeps used pairs of built processes in mirrored order
on Node 22.23.5 and an Apple M3 Ultra. HTTP rows are req/s. Direct rows
are ops/s with six 320 ms laps across the pair.

| Trial and fixture | Control | Trial | Decision |
|---|---:|---:|---|
| All-scope direct schedules, packed hello | 51,324 | 53,779 | Reject on native controls |
| All-scope direct schedules, warm flat 1,000 property reads | 6,699 (6,647–6,826) | 5,613 (5,408–5,686) | 16.2% loss |
| Standalone scalar success-record removal, packed wide | 5,363 | 5,380 | Reject on throughput |
| Standalone scalar success-record removal, warm flat 1,000 property reads | 6,699 (6,647–6,826) | 6,170 (5,503–6,753) | Gain did not replicate |
| Position-free primitive prefix, packed wide | 5,363 (5,359–5,367) | 5,956 (5,941–5,972) | Keep the narrower, signal-free path |
| Position-free primitive prefix, warm flat 1,000 property reads | 6,699 (6,647–6,826) | 8,326 (8,119–8,388) | 24.3% gain |
| Position-free primitive prefix, catalog 144×96 | 146.5 (144.5–150.5) | 157.4 (151.3–159.7) | 7.4% gain |
| Root-only schedule, packed hello | 51,853 (51,629–52,077) | 53,901 (53,689–54,113) | Keep |
| Root-only schedule, native diagnostic hello | 64,455 (64,321–64,588) | 68,026 (67,791–68,262) | 5.5% gain |

The original integrated prefix excluded requests carrying an abort
signal. The [scheduling contract](#default-property-scheduling-contract)
supersedes that rationale. A field
failure can invalidate later parents in the current column, so the
loop still skips dead rows after an error. The
[signal-gate comparison](0013-benchmark-harness.guide.md#wide-http-with-a-request-abort-signal)
isolates the effect in native Fastify and in the same Mercurius host.
The narrower root variant leaves all deeper field collection unchanged.

### Concrete object and list completion trials

A paired native Mercurius worker profile assigns 14.9% of active CPU
samples to concrete object completion and 10.3% to concrete array
completion. The first trial eliminated the initial null-slot write on
synchronous object items and retained the existing iterator and breadth
queue. It reduced wide native throughput from 6,899 (6,894–6,903) to
6,384 (6,125–6,643) req/s across two serial runs per build. The warm
flat 1,000 property control measured 8,340 (8,214–8,534) and 8,258
(6,234–8,384) ops/s. Direct GraphQL.js reference rates also fell
12–15% on several controls in that screen. The wide native ranges
separate, so retain the null reservation before writing the item.

A second trial built an ordered response template for a concrete
array's single directive-free selection set. Each array item spread
the known keys into a new null-prototype response record. This moved
key order to the plan while leaving per-field writes and positions in
place. The two-process screen moved native wide from 6,941
(6,929–6,952) to 4,623 (4,600–4,647) req/s. Flat 50,000 changed from
47.73 (46.43–48.37) to 28.05 (27.73–28.34) ops/s. Preserve empty
records and add fields when their groups dispatch.

Direct dictionary allocation for child records measured 5,206
(5,188–5,224) against 6,843 (6,826–6,860) native wide req/s, and
5,199 (5,197–5,201) against 6,771 (6,763–6,780) with variables.
Retain the child record allocation with fast properties. The
dictionary result shape remains suitable for the engine root.

Two request setup trials moved less work. Sharing the output coercion
adapter per operation and scalar registry changed native wide from
6,882 to 6,953 req/s and wide with variables from 6,750 to 6,828.
Hello moved from 68,019 to 67,539 and the scaled catalog 144×96 median
from 158.1 to 154.3 ops/s. Deferring request maps until use changed
native hello from 68,301 to 67,709 and wide from 6,928 to 6,892
req/s. These trials leave the existing setup in place.

Append a synchronous concrete response record with a single array push.
Reserve a null slot for a nullable item, pending item, loader, or
failure. The specialized loop retains iterator order, each item's
position, and the usual breadth enqueue. This differs from the
indexed-write trial by keeping the append operation on successful
items. In two short serial runs per build native wide improved from
6,864 (6,860–6,868) to 6,914 (6,900–6,927) req/s and variables from
6,788 (6,779–6,798) to 6,825 (6,800–6,850). The six-lap nested-array
pipeline improved from 3,167 (3,149–3,236) to 3,271
(3,242–3,317) ops/s.

### Metadata-free singleton completion

An argumentless scalar or enum root with a selected metadata-free
resolver can complete a successful primitive without constructing an
engine. The cached root schedule identifies the field. Registries
that may dispatch a batch or metadata-bearing callback and requests
with abort signals use the ordinary engine. The callback receives the
same parent, arguments and context. Complex, lazy, null and failed
results enter ordinary completion with the original value or failure.
The callback runs only once. The two-process native hello screen
improved from 68,058 (68,013–68,102) to 69,350 (69,318–69,382) req/s.
The flat 1,000 pipeline medians were 2,817 and 2,815 ops/s.

### Concrete fragment routing

The lazy concrete selection schedule records only inline fragments and
fragment spreads applicable to its concrete type. The document and type
are fixed for that schedule. Directive conditions, first-use spread
deduplication, response order and staged delivery remain request work.
Fragment-argument scopes keep their separate collection path. The
existing plan types and compatibility boundary stay intact.

The [routing workloads](../bench/fragment-routing-workloads.mjs) use
duplicate spreads across interfaces, a union and two concrete types,
with variables that alternate response key order. They check both
authored result byte sequences before timing. The cold case parses and
executes a fresh AST identity. Neither timing path includes validation
or serialization. The observed ranges span six 310 ms laps per build.

| Fixture | Interpreter baseline ops/s | Static routing ops/s |
|---|---:|---:|
| 6 fragments, warm | 186,113 (175,573–192,099) | 216,891 (203,476–228,017) |
| 384 fragments, warm | 5,672 (5,352–5,879) | 7,071 (6,642–7,427) |
| 384 fragments, cold | 1,535 (1,433–1,653) | 1,585 (1,477–1,689) |

Performance decided on the 16.5–24.7% warm wins. The large
fixture sampled 8.1% fewer bytes per operation, warm and cold.
The cold timing ranges overlapped.

The validation merge bitmap also inspired a dense fragment visitation
trial for field collection. Warm 384-fragment execution rose from
6,254 (6,153–6,495) to 7,037 (6,538–7,249) ops/s, but the cold
128-fragment pipeline median fell from 2,126 (1,978–2,225) to
1,930 (1,805–2,210). Cold overlap medians also fell. Keep the
existing string set for per-request spread visitation.

### Completion closures and fused records at scale

Two independent retries used identical direct pipelines and
GraphQL.js 17 controls. One moved closure construction to wide
concrete-object field dispatch. The other combined a concrete
list item's response position with its queued record. Both preserved
authored bytes and the same response errors, resolver paths and input
getter and iterator order. Rates below are from six 300 ms laps.

| Fixture | Baseline ops/s | Column closure ops/s | Fused record ops/s |
|---|---:|---:|---:|
| Flat 50,000 | 38.35 (35.70–43.44) | 40.37 (39.89–44.39) | 41.38 (39.31–43.29) |
| Tree 24×512 | 129.43 (121.72–145.66) | 137.86 (131.41–138.23) | 131.67 (120.70–145.09) |
| Catalog 144×96 | 103.95 (96.93–111.08) | 115.19 (109.20–123.39) | 112.40 (106.23–117.22) |

The unchanged reference moved by up to 12.2% between sessions.
Median per-lap native/reference ratios on the tree were
0.767, 0.788 and 0.746 in the same order as the table.
The other ratios for the closure stayed near baseline. All three
ratios fell for the fused record despite a 0.4–1.3% reduction in
sampled allocation. Reject both on the measured throughput and
observed variation. Keep the ordinary completion loop and records.

### Bound operation entry at scale

An internal entry on a plan binds the existing metadata-free query
fast path to its root field, coordinate and default leaf coercer.
An eligible root is a single non-introspection scalar or enum with no
field arguments or directives. Variable-free requests with no scalar
registry use the bound coercer and shared empty variables.
Variable coercion and supplied scalar registries still go through
ordinary preparation before entering the root path. Fragment bindings,
subscriptions, competing resolver registries and abort signals retain
their ordinary routes.

Each invocation looks up the live resolver at the bound coordinate.
The cache owns neither the chosen callback nor any request context,
variables or result. If the invocation yields a non-primitive value
or fails, hand that outcome to the existing engine without calling
the resolver again. Public `execute` remains the entry. Tie-breaker:
performance. [Native entry measurements](0013-benchmark-harness.guide.md#packed-resolver-promotion-and-native-entry)

The prepared entry trial bound a validated document, schema, selected
operation and compiled plan for one scalar registry. Each invocation
still supplied its own root, variables, context, resolvers and signal.
The comparison reused the same liveness interpreter and response
serialization. Both paths paid for serialization, and parse and
validation were outside the timed region. A fresh plan used a new AST
identity on both paths. Exact response bytes held for all 74 cases.

| Fixture and preparation charge | Ordinary interpreter ops/s | Bound entry ops/s |
|---|---:|---:|
| 1,024 fragments, warm | 2,635 (2,555–2,820) | 2,674 (2,523–2,843) |
| 1,024 fragments, fresh and one execution | 1,263 (1,220–1,363) | 1,320 (1,266–1,409) |
| 1,024 fragments, fresh and 32 executions | 78.6 (75.6–84.0) | 79.8 (75.1–84.9) |
| 8,192 selections, warm | 462 (438–473) | 445 (419–486) |
| 8,192 selections, fresh and 32 executions | 14.04 (13.37–14.55) | 14.19 (13.75–14.58) |
| Flat 1, fresh and one execution | 186,463 (171,618–199,036) | 217,127 (211,114–235,221) |

The table gives six 270 ms laps per case. The units for a
32-execution case are batches per second. Keep ordinary execute
and its document caches. The small fresh-plan win is real under
these timings, but the largest cases did not separate even with
32 reuses. It does not warrant adopting a second public entry
for scaled operations. Performance decided.

### Grouped promise settlement at scale

The scaled settlement retrial keeps child dispatch ready as each
position settles. After the 64th pending result in a field column,
the trial stores unsettled positions together. A subtree failure
converts surviving grouped positions to ordinary tickets before
the engine uses its cancellation index.

The first variant kept those groups in a second engine set. The
comparison used six laps per build.

| Pipeline or control | Baseline ops/s | Separate group set ops/s | GraphQL.js 17 ops/s |
|---|---:|---:|---:|
| Async flat 10,000 | 118.7 (114.9–120.0) | 160.2 (158.1–163.4) | 61.1 (60.3–62.0) |
| Async flat 50,000 | 19.3 (18.0–19.8) | 24.9 (21.0–26.0) | 10.6 (9.7–10.8) |
| Mixed flat 10,000 | 158.2 (156.4–161.1) | 193.4 (187.7–195.9) | 61.0 (59.5–61.8) |
| Async tree 24×512 | 87.1 (82.8–89.9) | 95.6 (94.2–97.4) | 48.2 (46.9–49.5) |
| Subscription, 128 events | 6,754 (6,540–6,830) | 6,203 (5,911–6,588) | — |

Reject the separate-set layout. It slowed subscription throughput by
8.2% on single-event groups that never take the new path. The full
asynchronous bytes and scheduling tests held for the supported cases.

A follow-up put grouped and individual tickets in the same active
set. It kept the existing engine shape and wait-for-empty check.
The group converted to individual live tickets on the first subtree
failure, and late callbacks ran only for tickets still active.

| Pipeline or control | Liveness interpreter ops/s | Shared active set ops/s |
|---|---:|---:|
| Async flat 10,000 | 107.6 (103.9–108.2) | 139.9 (131.5–151.6) |
| Async flat 50,000 | 17.5 (16.1–18.5) | 22.0 (20.7–24.4) |
| Mixed flat 10,000 | 150.1 (147.3–153.4) | 170.4 (158.5–185.8) |
| Async tree 24×512 | 108.5 (103.4–116.2) | 130.9 (121.9–138.7) |
| Synchronous flat 1,000 | 1,979 (1,894–2,082) | 1,788 (1,614–2,005) |
| Subscription, 128 events | 4,896 (4,856–4,942) | 5,510 (4,729–6,403) |

These six-lap results used 330 ms per lap. The unchanged GraphQL.js
reference moved down 12.5% on async flat 50,000 and was flat on the
async tree. The subscription control improved. The synchronous
flat comparison warranted a repeat with its own reference control.

The repeat used six 480 ms laps per build. Synchronous flat 1,000
changed 2,444 (2,288–2,658) → 2,447 (2,423–2,479) ops/s. Its
GraphQL.js control changed by +1.5%. Async flat 50,000 changed
17.0 (16.5–17.9) → 25.6 (24.9–26.6) ops/s. The async tree
changed 125.2 (119.1–134.8) → 157.4 (139.3–160.0) ops/s.
Their reference controls rose by 13.1% and 12.1%, respectively,
so the larger native gains persist relative to the controls.

Keep the shared active set. A column registers as one active entry
after at least 64 thenables are encountered in that dispatch. It
continues to publish ready positions individually. A null boundary
converts live group members to ordinary tickets, which preserves the
existing position index and event order. Root cancellation clears
group slots and ordinary tickets before aborting their signals.
The bounded cancellation and breadth models observe individual
positions. Grouped indexing retains the same live positions,
ready scheduling and abort behavior.

### Cached shape serialization at scale

The stitched encoder precompiled escaped field prefixes and reused list
item encoders from the authored response. It walked the completed tree
and returned UTF-8 bytes without changing the execution engine. The
comparison used the same fresh parse, validate and execute pipeline.
Both encoders checked exact authored bytes before timing. For the
prototype, native JSON remained the path for errors, custom scalars and
incremental frames. The closed fixtures guaranteed the key set and order.

| Scaled pipeline | Native JSON ops/s | Cached shape JSON ops/s |
|---|---:|---:|
| catalog 72×48 | 467 (455–473) | 376 (368–386) |
| catalog 144×96 | 121.6 (114.0–123.3) | 87.6 (85.1–88.4) |
| flat 50,000 | 44.1 (43.4–44.3) | 37.4 (35.4–37.7) |
| tree 24×512 | 144 (141–146) | 135 (133–138) |
| wide document 8,192 | 147.2 (146.4–148.2) | 156.5 (152.4–159.0) |

These are medians and observed ranges from six 270 ms laps per variant.
The largest wide document gained 6.3% with its response shape already
compiled. The larger list-heavy results lost up to 28.0%. Keep native
JSON. The narrow wide-document win does not establish an end-to-end
benefit after paying for shape preparation and ensuring eligibility on
arbitrary responses.

## Extent of breadth in execution

### Stage 0 reading on completion order

Spec §§6.3.3–6.3.4 permit normal execution to reorder independent
field resolutions and completions, subject to parent-before-child
dependencies. Spec §6.4.3 preserves list positions and evaluates an
object's subfields normally, including under a mutation root field.
The mutation root entries themselves must still finish in collected
order. Assuming side-effect-free, idempotent resolution, visiting objects
row by row may change which cross-object property read comes first.
The selection order in the data map is independent of that schedule
(Spec §§6.3.2–6.3.3 and 7.2.2). Preserve list indices and collected
keys in the result.

Spec §§6.3.3, 6.4.4 and 7.1.1/7.1.6 require null bubbling, error
paths and reporting. They do not prescribe an order for independent
execution errors in the errors list. An earlier failure may cancel work
below its null boundary. A later failure cannot erase errors that
earlier mutation root fields already raised at live positions. For
example, given two list items with nullable fields `a` and `b`, and
failures at item 0's `b` and item 1's `a`, row-major and column-major
completion can emit the same two paths in reverse order. If both
failures instead bubble to the same list position, the chosen schedule
can determine which live failure explains that null.

The pinned oracle's `GraphQLResponse.tla` delegates to
`Reference.tla:Clauses`. It checks ordered data, unique paths that
actually raised errors, errors under null positions, a reported cause
for each error-produced null, and `SerialErrorsKept` for mutation root
fields. It does not compare error sequence indices against a reference
order or model JavaScript property reads. A separate check using the
pinned `listPartialNull` fixture accepted both permutations of two
independent error paths and rejected either path alone because that
left one null unexplained. The local
[breadth scheduler](../packages/execution/tla/BreadthSchedule.tla)
separately asserts shallowest-ready dispatch and whole batches.
A future depth-first refinement would need to account for its
admission boundary in that model. Stage 0 changes neither the
models nor the contractual breadth schedule.

Stage 0 treated default property reads as observable JavaScript effects.
The [default-property scheduling contract](#default-property-scheduling-contract)
supersedes that assumption for resolver results. Callable default fields,
iterators, loaders and coercion hooks remain real callbacks. Fallback
preserves their dispatch, cancellation and delivery semantics, including
already published data. The closure kernel comparison below records the
earlier trials.

| Stage | Current grouping | Per-position work |
|---|---|---|
| Argument preparation | The engine caches coerced arguments and errors by field plan for fields with argument definitions. Argumentless fields share the frozen empty input map directly. All live parents in a group receive the same arguments. | Stream items and deferred work can run in separate engines. Detached stream items reuse the coerced arguments captured at their field position. |
| Resolver scheduling | The queue dispatches the minimum ready depth. Within that wave it visits selection scopes and concrete types in insertion order, then resolves each field across live parents. Batch resolvers run once per field group. | Per-object thenables have individual settlement tickets. Ready callbacks request a shared drain in a microtask. A slow unrelated position need not settle first. |
| Completion | Field dispatch supplies a column of positions and parents. The per-object loop classifies non-list scalar and enum fields once per column. Resolved objects enter the breadth queue for their child fields. | Synchronous primitive leaves complete in the column loop. Other results use generic completion. Application abstract resolvers receive one stable position per call. |
| Null propagation and errors | A failure updates its nullable boundary immediately. After two scans with surviving work, the engine indexes single-position tickets by nullable ancestors. | Error order and paths follow individual failures. Stream cursor and signal cleanup remain immediate. Active multi-position tickets still check their members individually. |
| Queue grouping | Matching depth, selection scope and concrete type share one work group, including equal scope identities reached through different paths. A wave with one group stores it directly. Consecutive enqueues can reuse the last pending group. | Each target carries its own response parent and output object. Equal-looking selections with distinct scope identities and different depths use separate groups. |

Argumentless fields skip the engine and coercion-plan caches at dispatch
and streamed completion. The empty map has the same identity as before.
The paired trial improved deep narrow direct throughput by 15.0%.
Fields with argument definitions retain their evaluation boundaries.
Caching evaluated arguments across engines could suppress custom scalar
calls or share their mutable return values between streamed positions.
Tie-breakers: correctness for defined arguments and performance for
argumentless dispatch.
[Breadth measures](../docs/support/breadth-trial-measurements.md).

Column classification skips generic completion checks for non-null
synchronous primitives returned by a scalar or enum field. It still
coerces and writes each value before calling the next resolver or
property getter. The trial improved flat 10,000 synchronous execution
by 8.9% and mixed concrete results with implicit abstract resolution by
8.8%. Abstract resolvers themselves keep their per-position contracts.
They may settle independently, and a shared await would delay runnable
child work. Tie-breakers: correctness, then performance.

Grouped settlement combined individual per-object tickets into one
entry per field. It sped up asynchronous flat 10,000 by 25.9%, while
asynchronous deep narrow lost 6.4% and the catalog 72×48 pipeline lost
8.8%. That trial kept individual tickets and the shared ready-work
drain. The later large-column threshold applies only after a field
has accumulated enough pending positions. Tie-breaker: performance
across shapes.
[Dispatch and completion measures](../docs/support/breadth-trial-measurements.md#dispatch-and-completion).

The pending-ticket index accelerates repeated failures in disjoint
nullable subtrees. It leaves normal runs on the existing active set
until the second null failure with work still alive. The 128-row
signal fixture improved by 16.3%, and the 10,000-item stress fixture
improved from 1.16 to 66.05 ops/s. Null writes and signal aborts
remain observable at the original point in execution. Deferring
those effects to the end of a wave would let a later callback see
work that should already be canceled. Tie-breakers: correctness,
then performance.
[Cancellation measures](../docs/support/breadth-trial-measurements.md#pending-cancellation-index).

A depth with one group avoids a scope map and a concrete-type map.
When a second distinct group arrives, promotion preserves scope and
type insertion order. Separate scope identities or depths keep their
own dispatch order and batch boundaries. Deep narrow synchronous
execution improved 7.8%. The catalog 72×48 rerun measured 294 → 302
ops/s with overlapping ranges after a slower first screen.
Tie-breakers: correctness for grouping, performance for storage.
[Grouping measures](../docs/support/breadth-trial-measurements.md#dispatch-and-completion).

### Closure kernel comparison

A and B are separate local trial builds. Neither changes the interpreter
on main. A (`@kitten/perf/breadth-column-kernel`, `9e9c73a`) caches a
closure by field plan for scalar and enum columns of at least eight
parents. It keeps the existing breadth queue and all resolver views.
Unsupported results resume at the same row with the property or resolver
result already obtained. Incremental delivery or an abort signal uses
the existing path.

B (`@kitten/perf/depth-subtree-kernel`, `416c6f4`) binds request-local
closures for closed concrete query subtrees, then completes rows
depth-first. It assumes independent reads and stable resolver registries.
It dispatches the root and excluded requests through the interpreter:
mutations, subscriptions, batch and fallback resolver options, custom
scalars, fragment bindings, staged delivery, and external abort signals.
The shim's default-method adapter also excludes B. Bailout hands the
interpreter the values already observed, the unfinished positions, and
per-row continuation offsets. A discovered method or lazy value rejoins
the applicable breadth wave. Neither prototype generates JavaScript.

Both branches pass the ordinary tests, strict kit with Q40, published
specification examples, TLA+ gate, trusted and packed-consumer checks,
and benchmark preflights. The strict execution adapter supplies a
cancellation signal, so that run verifies fallback. Focused kernel cases
check callback and getter behavior, order, paths, null propagation,
methods, pending and lazy values, and no replay. The wide and 50,000-row
preflights exercise both native closure paths and check identical
response bytes.

A retains [BreadthSchedule](../packages/execution/tla/BreadthSchedule.tla)'s
shallowest-ready and whole-batch dispatch.
B's active trace completes a child of the first row before a still-ready
field of the second row. This is a witness against `AtFrontier` if those
callbacks are treated as ordinary dispatches. Spec §§6.3.3–6.3.4 permits
reordering independent work, as recorded in the Stage 0 reading, while
response order, paths, null propagation, and mutation sequencing remain
required. The existing breadth model does not prove independence of
JavaScript reads or refine the active B schedule. An adoption proposal
for B would need a justified admission boundary and a separate model
refinement. Neither trial changes the TLA+ model.

#### Initial three-way run

The stripped interpreter was `1cd5623`. A's base included the unrelated
WebSocket rename and used the same interpreter code and fixture sources.
The initial B run used `c0b694d` with the private switch enabled. Run on
Apple M3 Ultra with Node 22.23.5, built packages in separate processes,
in interpreter/A/B/B/A/interpreter order. In-process rows give the
median and observed range of six 400 ms laps. Wide p50 is the median
of the per-lap p50s. Parsing, validation, and JIT compilation are
outside those timed samples. A can reuse its field-plan closures across
requests. B pays closure binding per request.

| In-process workload | Interpreter | A | B with trial switch on |
|---|---:|---:|---:|
| Wide native, µs p50 | 92.98 (86.96–93.75) | 96.00 (93.83–98.08) | 115.83 (114.21–116.04) |
| Flat 50,000 native view, ops/s | 56.3 (54.2–57.3) | 55.6 (55.0–56.9) | 48.6 (47.3–49.4) |
| Flat 50,000 native plain, ops/s | 100.2 (97.4–101.8) | 104.9 (103.4–105.6) | 93.5 (88.9–96.7) |
| Flat 50,000 native path reads, ops/s | 51.8 (50.4–53.0) | 52.1 (49.9–52.6) | 44.1 (43.5–46.6) |
| Flat 50,000 shim info, ops/s | 18.0 (18.0–19.0) | 18.3 (18.2–18.4) | 17.3 (16.6–18.2) |
| Flat 50,000 shim path reads, ops/s | 18.6 (17.3–18.9) | 18.1 (17.5–18.2) | 17.6 (16.7–18.3) |

In-process reference medians across arm-specific controls were
195.85–196.71 µs for GraphQL.js 17.1.0 and 27.96–29.81 µs for graphql-jit
0.10.1. The latter reuses a compiled query.

Packed Mercurius 16.13.0 uses the same wide query, 64 connections,
five seconds of warmup and ten seconds of measurement per arm. The
stock references bookend the mirrored interpreter/A/B sequence. Each
row gives median requests per second and the range of two runs. Stock
JIT compiles one query before measurement. The native diagnostic
bypasses shim field adaptation while keeping the same HTTP stack.
All response hashes match.

| Packed Mercurius wide | Median requests/s (range) |
|---|---:|
| GraphQL.js 17.1.0, jit:0 | 3,028 (3,003–3,054) |
| graphql-jit 0.10.1, jit:1 | 9,267 (9,211–9,324) |
| Interpreter, native diagnostic | 6,847 (6,835–6,859) |
| A, native diagnostic | 6,821 (6,798–6,844) |
| B with switch on, native diagnostic | 5,973 (5,954–5,992) |
| Interpreter, shim | 6,802 (6,770–6,835) |
| A, shim | 6,738 (6,735–6,741) |
| B build with switch on, shim fallback | 6,594 (6,580–6,609) |

#### Disabled-switch control and separate B build

A introduced no runtime feature switch. The initial B patch retained a
private request-time switch and additional paths on the disabled
interpreter. In stripped/off/off/stripped order with three 600 ms laps
per arm, its wide median fell from 10,817 to 10,499 ops/s (−2.9%). The
mirrored comparisons lost 3.4% and 4.0%. The flat one-row native-view
control fell from 886,716 to 867,818 ops/s (−2.1%). The 50,000-row view
control fell from 55.4 to 54.2 ops/s (−2.2%). The switch failed to
establish negligible disabled overhead. B now selects the prototype at
build time, with no process option, leaving the stripped artifact as the
interpreter control. This removes the switch without selecting A or B.

The separate B build was then remeasured against fresh interpreter and
reference arms. The in-process ordering was interpreter/B/B/interpreter,
with the same windows and preflights. The packed stock modes again
bookended the mirrored interpreter/B arms.

| In-process repeat | Interpreter | Separate B build |
|---|---:|---:|
| Wide native, µs p50 | 88.73 (86.17–94.79) | 109.79 (107.87–114.75) |
| Flat 50,000 native view, ops/s | 57.2 (53.5–58.0) | 47.9 (46.6–49.7) |
| Flat 50,000 native plain, ops/s | 100.9 (98.4–101.8) | 94.7 (86.9–96.3) |
| Flat 50,000 native path reads, ops/s | 52.4 (51.5–53.0) | 45.5 (43.5–45.6) |
| Flat 50,000 shim info, ops/s | 18.1 (17.2–18.3) | 18.0 (16.6–18.5) |
| Flat 50,000 shim path reads, ops/s | 18.0 (17.3–18.6) | 18.1 (17.2–18.5) |

The repeated in-process reference medians were 195.23–203.60 µs for
GraphQL.js and 26.50–26.83 µs for graphql-jit.

| Packed Mercurius wide repeat | Median requests/s (range) |
|---|---:|
| GraphQL.js 17.1.0, jit:0 | 2,920 (2,794–3,047) |
| graphql-jit 0.10.1, jit:1 | 9,363 (8,939–9,788) |
| Interpreter, native diagnostic | 6,832 (6,808–6,856) |
| Separate B build, native diagnostic | 5,960 (5,944–5,976) |
| Interpreter, shim | 6,837 (6,793–6,881) |
| Separate B build, shim fallback | 6,606 (6,584–6,627) |

A improved the plain-resolver list by 4.7% in the three-way run.
Its resolver-view and native packed-wide throughput ranges overlapped
the interpreter. The separate B build took 24% longer at wide in-process
p50, served 13% fewer native-diagnostic HTTP requests per second, and
lost 16% of the native resolver-view list throughput. Preserving resolver
views and the ability to resume the interpreter limits what both
prototypes can elide. B also pays for request-local closure construction
and continuation handling. The shim row for B measures the fallback
build. The results are specific to these implementations and fixtures.
Phil parked both kernels. The interpreter stays as the execution engine.

### Remaining breadth work

Coerce arguments when a live field dispatch needs them. Preparing
the whole wave can invoke a custom scalar for a field that a previous
failure cancels. Reusing an evaluated value across stream item
engines can share an object from a custom scalar that would otherwise
be produced independently per item. The argument-cache trial changes
the storage for a dispatch result while preserving those evaluation
points and error paths.

Keep one application abstract-resolver call and independently settling
result per position. An asynchronous hook need not block another item's
ready descendants. The earlier requirement to observe a hook installed by
an implicit typename getter is historical under the
[scheduling contract](#default-property-scheduling-contract). The implicit-string trial removes
settlement bookkeeping only after reading the registry and the current
value. It still verifies that the name identifies an allowed object.

Null propagation marks and writes the nearest nullable boundary at the
failure and runs cancellation in the same order. An abort listener can
run before the next resolver, so wave-end cancellation would change
what that resolver observes. The indexed-bucket trial removes bookkeeping
for tickets already known to be under a failed boundary while retaining
immediate null writes, signal dispatch and incremental cleanup.

The serial screen used the renamed 8013f04 engine and shared
`bench:measure` fixtures. Each build ran two fresh Node 22.23.5
processes in mirrored order with three 205 ms laps per process.
Rates are median ops/s with observed ranges.

| Trial and workload | Baseline | Trial |
|---|---:|---:|
| Lazy singleton argument cache, 96 streamed items | 7,948 (7,881–8,148) | 8,022 (7,989–8,160) |
| Lazy singleton argument cache, literal 16 cold pipeline | 7,103 (6,906–7,337) | 7,324 (7,082–7,588) |
| Lazy singleton argument cache, flat 1,000 pipeline | 2,816 (2,794–2,825) | 2,654 (2,464–2,875) |
| Detached bucket, 4,096 indexed tickets in one boundary | 579.4 (549.0–589.1) | 579.4 (573.6–591.2) |
| Detached bucket, disjoint failures with signals | 1,691 (1,616–1,718) | 1,721 (1,645–1,743) |
| Detached bucket, disjoint failures without signals | 11,108 (11,050–11,243) | 11,011 (10,558–11,403) |

Reject the lazy singleton cache and detached bucket. The intended
workloads show overlapping ranges or an unchanged median. The
argument cache also has a lower flat 1,000 median. The profiles
attribute most sampled time in the observed disjoint failures to
abort reasons. Removing the watchers exposes cancellation bookkeeping
and still gives no clear bucket benefit. Keep the existing storage
and immediate propagation. Performance decides these storage trials,
and correctness preserves when coercion and cancellation occur.

The graphql-jit-style post-pass walks an error's response path to the
nearest nullable ancestor and trims the result. In gqqql, doing the
propagation at result construction would start descendants of a dead
item and delay abort until after a later resolver. The
[execution probes](../packages/execution/src/execution.test.ts) assert
that only a live sibling dispatches its next field, and that synchronous
failures and abort listeners interleave in item order while a live
shared batch remains pending. A post-pass also cannot change a
previously published value in incremental delivery. See [LLP 0010
delivery decisions](0010-incremental-delivery.guide.md#execution-and-validation-decisions).

Keep direct completion for a synchronous implicit string typename.
In an ABBA follow-up with three 320 ms laps per process, the
1,000-item implicit abstract workload moved from 5,561
(5,308–5,833) to 5,905 (5,693–6,130) ops/s. The initial screen had a
3.5% median gain and the follow-up gained 6.2%, with overlapping
ranges. The explicit resolver control moved from 1,817
(1,784–1,831) to 1,893 (1,872–1,918), and the asynchronous control
from 1,525 (1,463–1,559) to 1,614 (1,570–1,627). Flat 1,000
pipeline ranges overlap. The direct path preserves registry lookups
and `__typename` reads in list order. Property values that can settle
asynchronously retain the existing path. Tie-breakers are correctness
for the dispatch and performance for synchronous completion.

In the final single-workload serial repeat, with the validation
changes also enabled, the implicit workload rose from 5,796
(5,684–5,900) to 6,191 (5,972–6,447) ops/s. The validation-only
revision measured 5,698 (5,482–5,811), isolating the completion
change. The mixed 192-alias warm control moved from 6,262
(6,178–6,396) to 6,226 (6,139–6,386), and nested arrays moved
from 3,170 (3,103–3,198) to 3,177 (3,133–3,216). A longer
sweep showed lower medians during a period of background
CPU contention. The follow-up did not reproduce its large
flat-list or nested-array losses.

### Share admission with operation selection

The trial combined the executable-definition check and operation
selection when execution skips validation. It handed the selected
definition to the existing identity-keyed plan cache. It still read
the document on each request so replacing definitions on a warm
document stayed observable. Invalid mixed documents retained the
executable-only error before operation-name errors. Configured
validation continued to run before operation selection.

The built comparison used two fresh Node 22.23.5 processes per
revision, mirrored across six 210 ms laps. Median ops/s and ranges
were 49,505 (45,470–50,320) → 49,314 (43,461–49,865) for reused
conditional-abstract planning and 57,624 (54,969–59,001) →
57,170 (54,329–58,679) for a runner validation-cache hit. The
catalog 192×1 pipeline measured 1,148 (1,121–1,192) →
1,154 (1,106–1,202). Removing the second scan did not produce
a repeatable gain. Reject the combined admission loop. Performance
decides which implementation pays for the same guarantees.

For an unvalidated request with exactly one operation definition,
admission can pass that operation directly to the same identity-keyed
cache. Read the current definition and check the requested name each
time. Multiple definitions and explicitly validated requests retain
the ordinary checks. Bind the existing Boolean, ID, Int and String
output coercers when building the metadata-free scalar root entry.
Other scalars, enum values and provided scalar registries retain
their existing coercion path. Each response starts with its own
null-prototype data record. Performance determines this narrower
admission path and binding.
[Packed and direct measurements](0013-benchmark-harness.guide.md#packed-hello-request-breakdown).

## V8 feedback in wide execution and serialization

The [V8 probe](0013-benchmark-harness.guide.md#v8-pipeline-diagnostics)
reuses the schema and document from the exact Mercurius wide query.
On Node 22.23.5 (V8 12.4), the built [in-process workload](../bench/mercurius-execute-workloads.mjs)
measured these six-lap medians and observed ranges. It verifies exact
response bytes before timing. Compilation and serialization are outside
the timed operation.

| Engine | Ops/s | Median µs/op |
|---|---:|---:|
| gqqql | 10,989 (10,974–11,141) | 91.0 |
| GraphQL.js 17 | 4,608 (4,177–4,993) | 217.0 |
| graphql-jit | 35,935 (34,790–36,392) | 27.8 |

The 63.2 µs in-process difference from graphql-jit measures a
different boundary from the packed HTTP comparison. In the 320 ms
gqqql CPU profile, `completePropertyLeafPrefix` accounted for 41.8%,
`completeObjectArray` for 26.8%, and `resolvePerObject` for 9.2%.
The one-fixture optimization trace had one bailout in the first 425
iterations and zero in the next 425. In the mixed trace,
`readFieldProperty` and the keyed result store in
`completePropertyLeafPrefix` ended megamorphic. Their keys vary by
field. Bytecode identifies a keyed store at feedback slot 36.
A stable row map alone cannot make a dynamic-key site monomorphic.
An isolated trace observed one plain root callback and zero resolver
views. The keyed read reached megamorphic feedback on `id` and `name`
with the same receiver map. The eight corresponding named load sites
in the compiled reference stayed monomorphic. Its fixed projection
avoids dynamic property dispatch. This trial keeps the interpreter's
field and settlement schedule.

The wide result holds one dictionary-backed engine root, 600 child
records with fast properties, and 101 packed tagged arrays. The first
two users have the same map. The 100 users and 500 friends use two
maps in total. The 50,000 flat children use one map, while the 663
nested-array children use six maps corresponding to six key orders.
The 8,192-field document concentrates keys in the dictionary root.
The ordered fan-out result has 16 dictionary children with 65 keys
each and different key orders. None uses holey or dictionary elements.
Keep the current root and child representations.

In the isolated encoder probe, TurboFan inlined `serialize`, and its
`stringify` load stayed monomorphic across nine fixtures, including
partial, root and request failures. Both serialization call sites
had zero observed deoptimizations and produced the authored bytes.
Across those fixtures 14,128 arrays were packed tagged. The exact wide
native profile attributed 159 samples to `JsonStringifier` symbols.
The wrapper presents no measured overhead to remove. The earlier
cached-shape trial above covers an alternate encoder.

Move individual pending-field callbacks out of the per-object
dispatch loop. V8 emitted four context allocations in the baseline
dispatch bytecode and two with the helper. In the mixed property,
method, async and batch probe, sampled allocation attributed to
`resolvePerObject` fell from 120,852 to 97,981 bytes per operation,
down 18.9%. Total sampled allocation fell from 542,533 to 518,040.
The probe matched 319 dispatch and settlement events and exact
response bytes, including two errors. The helper leaves the pending
threshold and settlement order unchanged.

The isolated execution trial used two ABBA processes per revision
and three 200 ms laps per process. Flat 50,000 full-pipeline throughput
rose from 44.2 (41.2–46.6) to 49.3 (48.9–50.4) ops/s. The 24×512
tree moved from 210.8 (203.5–215.7) to 225.5 (214.5–226.8). In-process
wide execution moved from 10,082 to 10,589 ops/s. The GraphQL.js 17
and graphql-jit wide controls moved by 4.6% and 11.3%, respectively,
so the single wide comparison does not establish an improvement.
Keep the helper for the isolated flat-list gain and the repeated
mixed allocation reduction. In the combined ABBA sweep with three
180 ms laps per process, warm execution of 250 rows rose from
28,968 (27,698–31,551) to 32,116 (31,689–33,183) ops/s with all
features off, and from 29,222 (28,433–30,902) to 32,608
(32,023–33,110) with all on. All eight original end-to-end gqqql
pipelines stayed within the observed ranges and ahead of GraphQL.js 17.
On the combined build, the exact wide execution was 10,692 ops/s
(93.5 µs) versus 4,899 for GraphQL.js 17 and 35,866 for graphql-jit.
Performance decides.

A separate list trial appended a coerced primitive directly and reserved
a null slot only for exceptional or non-primitive completion. The probe
confirmed that 8,192-element Int and Float result lists changed from
packed tagged arrays to packed Smi and double arrays respectively.
The same data, byte preflight, and output encoder were used on both
builds. Each case had two fresh processes in ABBA order, three 250 ms
laps per process, and one end-to-end completion and serialization loop.

| List | Execute baseline → trial ops/s | Serialize baseline → trial ops/s | Execute and serialize baseline → trial ops/s |
|---|---:|---:|---:|
| Int | 11,323 → 11,004 | 11,578 → 11,447 | 5,708 (5,515–5,994) → 5,533 (5,194–5,873) |
| Float | 10,132 → 9,904 | 5,564 (5,279–6,050) → 6,381 (6,277–6,670) | 3,667 (3,535–3,943) → 3,866 (3,438–4,375) |
| String | 5,607 → 5,436 | 9,422 → 8,659 | 3,373 (3,158–3,596) → 3,537 (3,217–4,036) |

The double-array encode improved 14.7% in isolation. All three
end-to-end ranges overlap and every execute-only median fell. Keep
the existing completion loop. Performance decides.

### Buffered HTTP output

[Fastify and Mercurius transport evidence](0016-runner.guide.md#fastify-and-mercurius-transport-trials)
separates native JSON serialization from the write that frames its
UTF-8 bytes. The earlier comparison supplied for the transport round
put Fastify's schema serializer and graphql-jit's stringify path
30–42% below native JSON throughput. This round keeps the same
runtime encoder and does not retest those alternatives. In the
current Fetch CPU profiles, serialization was 4.2% of warm GET
samples and 3.3% of async POST samples, including response
consumption. HTTP framing cannot remove execution or JSON work.
Performance decides the encoder and exact response bytes decide
transport equivalence.

### Compacting a detached loader batch

A graphcache-style indexed loop compacted the live loader requests
in the array already detached from the queue. It appended the live
positions during the same pass, then read keys in a separate pass
to preserve when user-provided getters run. The cancellation, loader
settlement and result alignment paths stayed in place.
The getter-order rationale is historical under the
[scheduling contract](#default-property-scheduling-contract).

The first serial screen appeared to gain 14.6–21.7% on the four
1,000-item lazy cases. The repeat used two fresh processes per
revision in ABBA order and three 360 ms laps. It reversed the
initial directions while preserving exact result bytes.

| Lazy list 1,000 | Baseline ops/s (range) | Compaction ops/s (range) | Sampled bytes/op before → after |
|---|---:|---:|---:|
| Sync per-object | 3,650 (3,360–3,956) | 3,493 (3,029–3,986) | 1,051,042 → 1,035,773 |
| Sync batch | 4,134 (3,766–4,377) | 4,062 (3,554–4,434) | 762,480 → 753,718 |
| Async per-object | 3,709 (3,478–3,935) | 3,428 (2,976–3,961) | 1,042,861 → 1,037,336 |
| Async batch | 4,013 (3,910–4,352) | 3,998 (3,740–4,442) | 765,526 → 755,725 |

The sampled allocation reduction was 0.5–1.5%. Flat one remained
within range at 876,079 to 873,715 ops/s. Keep the existing loader
loops because the throughput improvement did not repeat.
Performance decides.

An independent compaction that retained the packed position-array
mapping ran in two ABBA processes per revision with three 340 ms
laps each. Its four lazy medians also fell, from 3,716 to 3,353
sync per-object, 4,550 to 4,364 sync batch, 3,745 to 3,323 async
per-object, and 4,670 to 4,373 async batch. Its preflight kept dead
keys unread and separate batches and response positions in order.
The flat controls had overlapping ranges. Reject both variants.

### Finalizing only the physical null write

Full post-pass propagation fails the scheduling contract described
above. The narrower trial kept the dead-position mark, error order,
source pruning and abort at the existing failure boundary. It
buffered only the plain response-record writes and applied them
before constructing an ordinary result. Staged writes kept their
original timing. The breadth benchmark verified 64 cancellations
on 128 rows, the final error/data shape and live sibling completion.

| Built workload | Immediate ops/s (range) | Buffered write ops/s (range) |
|---|---:|---:|
| Null pending siblings, with signals | 1,616 (1,395–1,728) | 1,708 (1,670–1,719) |
| Null pending siblings, without signals | 10,123 (8,829–10,989) | 10,883 (10,777–10,996) |
| Stream items with arguments | 7,436 (6,724–8,135) | 7,950 (7,821–7,971) |
| Flat 1,000, native | 8,723 (8,275–8,853) | 8,624 (8,520–8,762) |

The 330 ms ABBA runs had overlapping ranges and the unchanged
stream control moved 6.9%. Keep the immediate write. The extra
boundary array is unnecessary without a repeatable win.
Correctness decides the propagation boundary and performance
decides the physical write.

### Fragment visit membership storage

The ordinary field collector records names of the named fragments it
has included. The trial used a null-prototype record in place of the
`Set<string>`. It retained directive evaluation, defer identity, and
the first-included expansion and response order. A focused check passed
with names `__proto__` and `constructor` and an initially skipped spread.
The scoped collector remains separate. See [LLP 0005](0005-performance-and-benchmarks.explainer.md#non-kernel-transfer-follow-up)
for the host and ABBA setup.

| Workload | Set ops/s (range) | Null-prototype record ops/s (range) |
|---|---:|---:|
| Six-fragment overlap, warm | 260,446 (257,942–264,330) | 262,823 (258,758–266,947) |
| Six-fragment overlap, cold parse and execute | 68,245 (67,408–70,417) | 60,245 (53,871–63,773) |
| 384-fragment overlap, warm | 8,097 (8,006–8,238) | 7,727 (7,529–7,827) |
| 384-fragment overlap, cold parse and execute | 2,088 (2,018–2,166) | 1,864 (1,796–1,962) |
| 1,024-fragment pipeline | 278.9 (271.4–289.6) | 272.6 (267.7–278.8) |
| Single-row pipeline, all features off | 55,491 (50,326–56,008) | 54,104 (53,182–54,362) |
| 250 warm rows, all features off | 32,955 (32,362–33,104) | 33,128 (31,902–33,787) |

Keep the Set. On the 384-fragment warm case, sampled allocation rose
from 438,887 to 450,112 bytes/op. Cold p99 rose from 1.52 to 1.98 ms
over 4,014 and 3,585 samples respectively. All four feature-profile
control ranges overlap and the cold fragment losses separated in both
orders. Performance decides membership storage.

## Wide interpreter follow-up

The [matched baseline](0013-benchmark-harness.guide.md#matched-warm-wide-execution)
measured 69.98 µs native and 27.58 µs compiled for the same wide result.
The fixture resolves 600 child records, 101 lists and 1,500 scalar
positions. The inspected graphql-jit output uses fixed names for eight
below-root fields, two list mapping sites and seven non-null leaf call sites. It builds
the entire result in-process. The native baseline profile attributed
42.9% of sampled time to the primitive-property prefix, 29.9% to
concrete array completion, 9.5% to per-object dispatch and 5.0% to
leaf coercer lookup and invocation.

### Scalar instruction and list storage trials

Each trial used serial baseline/change/change/baseline processes
with three 220–250 ms laps per process on Node 22.23.5 and Apple
M3 Ultra. Values are native median ops/s. The aliased case selects
the same values with a different response-key set, and the pipeline
controls below cover other schemas and resolver arrangements.

| Trial | Wide | Variables | Aliased |
|---|---:|---:|---:|
| String and ID output intrinsic alone | 14,058 → 15,109 | 14,050 → 15,080 | 14,204 → 15,216 |
| Inline property access in one generic site | 14,189 → 13,992 | 14,114 → 13,987 | 14,289 → 14,103 |
| Four scalar loops with existing coercion | 14,241 → 14,867 | 14,046 → 15,038 | 14,036 → 15,111 |
| Four scalar loops with direct validation, UTF-16 scanner | 12,806 → 17,645 | 12,844 → 16,768 | 11,838 → 16,310 |
| Direct validation in one loop, UTF-16 scanner | 14,309 → 15,931 | 14,278 → 15,800 | 14,262 → 15,893 |
| Direct validation and intrinsic in one loop | 14,102 → 17,854 | 14,274 → 17,673 | 14,124 → 17,799 |
| Four direct loops and intrinsic, compared with one direct loop and intrinsic | 17,732 → 20,165 | 17,674 → 20,110 | 17,700 → 20,125 |
| Reuse the last group within an object list | 12,787 → 11,543 | 12,425 → 12,217 | 12,541 → 12,025 |
| Share list metadata and materialize item positions lazily | 13,230 → 13,291 | 13,870 → 12,628 | 13,416 → 13,258 |

The wide fixed-property load in the one-site baseline became
megamorphic as names changed from `id` to `name`. With scalar
splitting, the Int and Boolean loads remained monomorphic, ID saw
two source maps, and the String load still became megamorphic when
its key changed from `name` to `team`. The dynamic stores remained
megamorphic, including at sites that used one response key. The
one-site inline control shows why moving a load into the loop alone
does not buy this gain. Direct validation also removes per-row
coercer lookup and success records. The four-loop trial separates
coercer call sites as well as property access sites. A sampled wide
allocation probe moved from 225,905 to 165,562 bytes per operation
with four direct loops before the string intrinsic.

That round retained the four handwritten loops for ID, String, Int and Boolean.
The timing ranges are tighter in the final one-loop versus four-loop
comparison than in the first direct trial.
The retained loop split gains 13.7–13.8% in the same session with
the string intrinsic and identical validators on both sides.
Admission uses the existing signal-free, unstaged default-property
prefix and requires no supplied scalar registry. It chooses one
instruction per field before visiting rows. The generic loop retains
registry and enum handling. Each instruction preserves observable
property reads, error positions, immediate invalidation, and the
exact row and value at a fallback. The regression checks method
receivers, promises, invalid scalars, indexed errors and later
fields suppressed by a required failure. Correctness decides the
admission and observable order. Performance decides the separate
instruction sites.

String and ID output use the platform well-formed-string validator
captured at module initialization. The existing UTF-16 scanner
remains the fallback and serves input coercion. The test and
built-package probe covered valid pairs, isolated high and low
surrogates and integer ID conversion with the intrinsic present
and absent. The input scanner call count stayed the same. This
selection adds no runtime feature-profile switch.

Reject both object-list trials. Group reuse had no repeatable win
and the unchanged compiled wide control lost 7.5% in that pair.
The compact representation reduced sampled allocation from 225,905
to 199,851 bytes per operation. Its mirrored wide pairs moved
in different directions, variables lost 9.0%, and the flat 50,000
pipeline lost 2.6% (39.2 → 38.2 ops/s). The 24×512 pipeline gained
1.5% (196.5 → 199.4), with overlapping ranges. Sharing position
metadata behind a per-target lazy property does not justify
shipping the extra representation. Keep the existing breadth
queue and positions.

### Selected build and remaining cost

The isolated wide replay used six 320 ms laps per revision in mirrored
processes and checked authored bytes. The table reports the median of
each arm's lap p50s in µs. Native throughput rose 40.7% and shim
throughput 33.9%. The unchanged compiled control varied across arms
(27.02 → 30.00 µs). The selected native result is about 19–22 µs
behind it using the observed control medians. Charging both engines
for JSON leaves a similar gap. The wide variable case also improved
in the independent and mixed sweeps.

| Engine | Result, baseline → selected | JSON, baseline → selected |
|---|---:|---:|
| Native | 68.71 → 48.60 | 106.60 → 86.25 |
| Shim | 69.29 → 49.13 | 107.17 → 87.85 |
| GraphQL.js 17.1 | 196.12 → 195.90 | 281.77 → 282.75 |
| graphql-jit | 27.02 → 30.00 | 63.60 → 66.90 |

The broader sweep included all eight pipeline cases, 50,000 flat
rows, the 24×512 tree, ordinary execution and feature profiles,
incremental consumption and cancellation, subscriptions and the
Fetch runner. Catalog 192×1 and nested defers fell in the mixed
processes. A focused reversed-order replay with six 520 ms laps
per revision did not reproduce those losses:

| Control | Baseline ops/s | Selected ops/s |
|---|---:|---:|
| Catalog 192×1 | 1,194 (1,172–1,207) | 1,223 (1,205–1,229) |
| Deep narrow 18 | 22,595 (21,725–22,833) | 22,244 (21,915–22,651) |
| Consume nested defers | 101,958 (100,188–104,180) | 100,682 (96,803–103,325) |
| Initial nested defer and cancel | 195,458 (191,721–201,025) | 197,025 (195,043–200,176) |
| Cancel pending subscription pull | 236,106 (229,233–240,963) | 237,865 (233,204–241,739) |

In a separate 850 ms profile, the selected native build sampled
166,016 bytes per operation, compared with 225,709 at the matched
baseline. The shim sampled 167,496. The shares below are
time-weighted self samples on the selected native build.
Multiplying by the isolated 48.60 µs p50 gives approximate
budgets for the measured profile. These budgets include the work that
each engine must still perform.

| Remaining native work | Share | Approximate budget |
|---|---:|---:|
| Concrete array completion | 43.1% | 20.9 µs |
| Four scalar loops, shared prefix and string validator | 38.7% | 18.8 µs |
| Per-object dispatch, field positions, field dispatch and generic completion | 9.7% | 4.7 µs |

The concrete-array bucket represents about the same 21 µs before
and after the scalar work. Its larger share reflects a faster
request. The selected build preserves breadth scheduling and the
interpreter remains the execution path.

### Indexed runs and concrete list dispatch

The pinned graphql-jit wide query consumes each list with an iterator
and passes the item and its index to a generated writer. Its generated
code supplies static names and leaf serializers and directly writes
the current object's result. The generated ordinary property reads
need no resolver-table lookup or generic field-position setup. The
writer still checks non-null leaves and handles iteration and null
errors. It avoids allocating and queueing a breadth target and
position for each concrete item. Some of its generated list
expressions reread source properties. Gqqql
preserved property-read order in this trial. The current
[scheduling contract](#default-property-scheduling-contract) supersedes
that rationale. Iterator results, immediate null invalidation and
pending or lazy continuation still matter.
See the [matched benchmark](0013-benchmark-harness.guide.md#indexed-list-and-scalar-trials).

| Interpreter trial | Wide ops/s | Variables ops/s | Aliased ops/s | Flat 50,000 ops/s | Tree 24×512 ops/s |
|---|---:|---:|---:|---:|---:|
| Single classification for failure, lazy values and thenables | 14,698 → 15,002 | 14,525 → 14,921 | 14,806 → 14,927 | 52.8 → 52.4 | 235.3 → 239.8 |
| Fuse targets and positions, clearing source references after the wave | 14,626 → 14,927 | 14,554 → 14,744 | 14,768 → 14,637 | 52.6 → 52.7 | 238.8 → 237.6 |
| Capture source and output runs, generic leaf coercer | 14,664 → 13,267 | 14,559 → 13,030 | 14,378 → 13,262 | 51.5 → 51.3 | 227.7 → 239.4 |
| Capture runs with separate scalar instructions | 14,543 → 14,951 | 14,456 → 14,858 | 14,937 → 14,807 | 52.5 → 51.3 | 237.3 → 235.5 |
| Hoist list depth and write consecutive indexes | 14,827 → 14,832 | 14,361 → 14,883 | 14,673 → 15,002 | 51.9 → 52.7 | 234.7 → 238.6 |
| Classify the concrete child list once per property column | 14,886 → 15,213 | 14,978 → 15,033 | 14,836 → 15,110 | 51.6 → 52.4 | 237.9 → 238.1 |

The run representation keeps each row it has already consumed and
materializes ordinary positions before the first column that needs
them. This preserves breadth and avoids rereading the input on a
fallback. It adds a run header per contiguous segment. In the wide
query the outer list's object positions still materialize before
dispatching the nested lists. The generic coercer lost 9.5–10.5% on
the two wide cases. Restoring the separate scalar instructions avoids
those losses, with overlapping wide ranges (13,390–14,948 baseline
and 14,601–15,131 trial), a 2.3% flat-list loss, and no repeatable
win across the sweep. The single classifier's native wide ranges
separated by 54 ops/s, but its unchanged compiled control rose 12.6%
and the other native ranges overlapped. Fusion and hoisted indexes
left the ordinary wide and scaled results within overlapping ranges.
The direct-list dispatch's wide pairs gained 0.2% and 2.2%. It
skips temporary writes and general return-type dispatch after reading
the property. Its extra fallback state is unjustified by that spread.
Performance and measured controls decide these rejections.

### Scalar coverage beyond the wide query

The handwritten ID, String, Int, and Boolean loops require a built-in
scalar and the absence of a supplied registry. Float, enum, custom
scalar and registry-backed built-in values use compiled coercers on
the existing generic route. A registry can make lookup or the hook
observable. Primitive eligibility, aliases, nullability, errors and
method fallback apply regardless of which scalar is selected.
[Execution tests](../packages/execution/src/execution.test.ts) exercise
Float finiteness, enums and custom hooks in the same wide selection.

| Scalar trial | Wide ops/s | Float-column ops/s | All built-ins and enum ops/s | Registry workload ops/s |
|---|---:|---:|---:|---:|
| Test primitive type once in each existing loop | 14,442 → 14,554 | 21,633 → 21,477 | 10,971 → 10,932 | 6,797 → 6,828 |
| Add a direct Float instruction | 14,644 → 14,715 | 21,692 → 24,969 | 10,941 → 12,057 | 6,745 → 6,740 |
| Primitive test and Float split together | 14,680 → 14,837 | 21,439 → 26,284 | 10,798 → 12,112 | 6,827 → 6,662 |

Primitive-first branching alone gives less than 1% on wide and
does not improve Float or the mixed case. Combining it with the
Float loop gains throughput for Float but the custom-registry
control slips 2.4%. The direct Float instruction uses the existing
finite-number predicate and the same coercion error. The first
Float-only candidate sweep lost 11.0% on flat 50,000 and 11.4%
on the tree. A reversed six-lap, 490 ms replay measured
51.0 → 51.2 and 236.9 → 238.9 ops/s, with overlapping ranges.
In that replay Float gained 24.3% (16,769 → 20,844 ops/s) and the
mixed selection gained 12.0% (9,348 → 10,465 ops/s), with
separated ranges. Float uses the same admission and fallback as
the other built-in instructions.

Classification plus indexed writes ran as a separate patch before
the candidate integration. Wide rose from 14,683 to 15,262 ops/s
(+3.9%, +3.6% and +3.9% in mirrored processes), and variables from
14,626 to 15,303 (+4.6%, +3.9% and +5.2% by pair). The unchanged
wide compiled control rose 0.6%. The aliased control improved
1.2% (14,974 → 15,159), flat 50,000 moved from 52.9 to 52.7,
and the tree moved from 232.6 to 239.1. The classifier retains
the failure tag, lazy tag and then reads in that order. The
position and target still belong to each item, and successful
completion writes one dense result slot. At the matched boundary
with six 360 ms laps, the array patch alone moved native wide
from 14,716 to 15,107 ops/s (+2.7%) and shim wide from 16,060 to
16,307 (+1.5%). The timing ranges overlap. With common JSON,
the improvements were 1.2% and 0.7%, and nested defer consumption
fell 2.6%. The flat 50,000 pairs moved −6.0% and +1.2%. These
results leave the array patch below the keep threshold.

The array and Float changes together fail the broader control.
The combined comparison moved native wide from 14,258 to
14,022 ops/s and shim wide from 20,156 to 16,364 ops/s. Shim
pairs lost 20.4% and 4.1%. Its median stayed within half a
microsecond and lap p99 moved from 162 to 516 µs. Native nested
defer consumption lost 5.3% (95,131 → 90,089 ops/s) and the
24×512 pipeline lost 2.7% (225.3 → 219.1 ops/s). Wide sampled
allocation changed little (165,764 → 165,433 native and
167,782 → 168,641 shim bytes per request). That profile does
not establish a new retention source. Reject the combined
patch and retain separate measurements for the Float instruction.

Retest Float alone. The six 240 ms laps per revision in the broad
sweep confirm 22.6% on the Float column (21,942 → 26,892 ops/s,
ranges 21,895–22,119 and 26,761–26,995). The mixed scalar selection
gains 10.5% (10,786 → 11,922) and the registry control is flat
(7,027 → 7,014). The ordinary wide mixed-process ranges overlap.
In a separate exact-wide replay with six 320 ms laps, the shim
drops from 19,721 to 16,506 ops/s (−16.3%, both pairs lose at
least 16.1%). With common JSON it drops from 11,240 to 10,076
(−10.4%). The result median moves from 48.81 to 48.12 µs while
p99 rises from 118 to 797 µs. There are no Float fields in this
document. The isolated shim loss blocks the direct Float trial.
The four original scalar instructions stay in the interpreter.

### Remaining interpreter cost

The retained build's 850 ms CPU and allocation profile sampled
165,764 bytes per native request and 167,782 per shim request.
The [current wide result boundary](#current-wide-interpreter-floor)
uses the same document and output.

| Native CPU self samples | Share | Approximate native time |
|---|---:|---:|
| Concrete array completion | 42.2% | 20.4 µs |
| Built-in scalar property loops, shared leaf prefix and string validation | 40.4% | 19.5 µs |
| General completion, field positions and dispatch | 9.3% | 4.5 µs |

The times multiply self-sample shares by the isolated native lap
median to bound the possible saving at each site. The open list
cost is constructing owned positions and enqueueing breadth targets.
Another list representation would
need to avoid both without forcing recovery work onto a later
composite column. The scalar profile still has two large dynamic
ID and String load/store sites. Moving the checks or combining them
has not shown a stable gain. Any later site specialization needs
to preserve key and getter order and price its result materialization.
The smaller dispatch remainder provides less room for another leaf
admission or list-fallback check. The shim profile spends 20.2% of
samples in GC, so require both throughput and tail controls even
where the median barely changes.

### V8 site comparison against the compiled wide query

The [wide V8 probe](0013-benchmark-harness.guide.md#wide-execution-v8-replay)
uses the 100-user query with five friends per user. Node 22.23.5
and V8 12.4 were held constant. The native and compiled runs check
the same response bytes. IC states below describe logged transitions
in a fresh process. They do not count all accesses after a site
stops collecting maps.

| Native site | Observed V8 feedback | Matching compiled site |
|---|---|---|
| ID input, `completePropertyIDPrefix` | `0 → 1 → P`, key `id` on two maps: User and Friend. | Each handler loads its own fixed `id` property from one map. |
| String input, `completePropertyStringPrefix` | `0 → 1 → N`, `name` then `team` with the same User map. | User `name` and `team` and Friend `name` are separate named loads. Each stays monomorphic. |
| Int and Boolean input | Each stays monomorphic on one User map and one key, `score` or `active`. | Each matching named load stays monomorphic. |
| Four scalar output stores | `0 → 1 → N` at each site. The first two ID, Int and Boolean store events each reported the same key and pre-transition map. String can also change keys. | Literal initialization gives separate named stores. The Friend and User writers initialize the final property layout. |
| Object-array loop | Iterator acquisition, step result reads and enqueue method lookup stay monomorphic. Result `length` and `push` see two array maps as empty output gets tagged values. | Separate iterator handlers write numeric result slots. Friend's slot store saw two maps and User's store stayed monomorphic. |

The native item and scalar loops optimized with no observed bailout
in the focused run. The only executor bailout in the earlier
isolated trace was a wrong-map deopt in selection collection before
the warmup midpoint. The compiled writers also produced no
observed hot-loop bailout. TurboFan inlined `createPosition`,
`isFieldFailure`, `isLazy`, `pending`, and `enqueue` into native
array completion. The compiled Friend handler inlined
`checkNonNullLeaf`, serializer dispatch, and scalar coercion.
The native gap persists after both sets of helpers inline.

Native and compiled outputs each have two uniform fast child maps
and 101 packed tagged arrays. Only the native engine root is a
dictionary. Adding `id` then `name` from the empty null-prototype
map reaches the map shared by all 500 Friends. The 100 Users
continue with `score`, `active`, `team`, and `friends`. Native
User records have four in-object slots and use a PropertyArray for
the last two keys. A Friend has two unused in-object slots. The
compiled object literals reserve six and two in-object slots
respectively and use ordinary prototypes. That avoids filling a
chain of response maps through keyed stores. The final map counts
do not explain the different cost on their own.

The concrete-array path allocates 600 response records, 600 item
positions and 600 targets in 101 result arrays, plus array backing
storage and breadth queue storage. A position and target survive
the allocation loop so later columns can check liveness and write
to the same row. The compiled writers allocate 600 final result
records in 101 arrays. They write by index and carry that index
through a synchronous per-item callback. The generated bytecode
also contains callback closures and path and location literals for
leaf checks. Allocation sampling assigns 88% of native allocation
to concrete array completion, including inlined allocations
(about 146 kB/request or 243 bytes per returned row). The compiled
nested-list and outer-item handlers together account for about
96% of its larger sampled allocation. The fixed-work GC traces distinguish total allocation from promotion and pause time.

The generated writer can finish an item before advancing its
iterator and can reread `friends` in several guards. Gqqql reads
properties once and dispatches the breadth group in order. The
compiled loop shows how much bookkeeping can disappear when the
row is finished immediately. Removing both the queued target and
its response position would require a different execution
schedule. The evidence supports a structural array cost. The
existing interpreter and parked kernel decision stay in place.

TurboFan still has allocation nodes for the response object, item
position and target after escape analysis. It also retains the
`ObjectSetPrototypeOf` builtin at the response allocation site.
The breadth records escape through `enqueue`, so inlining the
helper does not make those objects local to the iterator.

#### Key canonicalization trial

Canonicalize a response key through an own computed property and
read it back with `Object.keys`. The key remains the same string
by JavaScript equality. In V8, the returned key is internalized.
On the exact wide trace, this changed the ID, Int and Boolean
output stores to `0 → 1` with one receiver map and one key.
The String store still went to `N` on `name` and `team`. It now
logged both actual receiver maps as the response shape advanced.

| Trial | Exact native ops/s | Exact shim ops/s | Shim lap p99 |
|---|---:|---:|---:|
| Canonicalize each field plan's response key | 19,783 → 20,183 | 16,095 → 18,088 | 792 → 462 µs |
| Cache a canonical key only in the wide scalar loops | 20,306 → 19,983 | 18,418 → 16,233 | 442 → 792 µs |

Each comparison used six 300 ms laps per revision in separate
mirrored processes. Canonicalizing at plan construction gave
native wide a 2.0% gain, while the unchanged compiled control
shifted 7.3%. The broader replay lost 17.1% on flat 1
(114,030 → 94,526 ops/s), 36.2% on the 8,192-field pipeline
(149.6 → 95.4), and 29.1% on nested defer consumption
(98,663 → 69,968). The cold pipeline now allocates a temporary
object and a key array for each planned field.

Caching only when a wide scalar column ran avoided the eager work
and reproduced the three monomorphic output sites. The separate
exact replay lost 1.6% natively and 11.9% through the shim. The
shim lost 20.4% and 1.3% in the two pairs with overlapping
ranges, and the JSON arm lost 4.8% (10,562 → 10,058 ops/s).
The shim result p50 rose from 47.90 to 49.10 µs. This buys
different IC feedback without a throughput win. Reject both trials
on performance grounds and keep the previous interpreter.

In the response-key trial's retained profile, native array
completion accounted for 41.4% of CPU samples. The two largest
scalar sites were String (15.6%) and ID (14.6%). The profile and
generated control locate the costs behind the
[current interpreter floor](#current-wide-interpreter-floor).

Concrete object-array completion keeps its empty array literal for all
callers. Removing the shim allocator removes the option lookup at this
site. The native rich-resolver replay can also trigger V8 pretenuring.
The [packed HTTP controls](0013-benchmark-harness.guide.md#allocation-site-feedback-and-native-http-controls)
sampled young arrays on native output and the
[mirrored shim retest](0013-benchmark-harness.guide.md#representative-packed-retest)
showed a consistent tail penalty for the alternate allocator.

### Compact breadth list completion trial

The trial stores a contiguous run of sources at the list's ordinary
scope and concrete-type entry in the breadth queue. Each run records
its list boundary, start index and output array. Successful fields
write into the output records through their indexes without allocating
a position or target per row. Eligible plans contain only direct,
argumentless, single-valued scalar or enum fields with distinct
response keys and no directives. The trial admits aliases. It leaves
fragment binding, staged delivery, externally signalled execution,
abstract arrays and composite sub-selections on the ordinary route.

The compact entry drains in the same wave and field order. It reads the
live resolver registry at each column and consumes the input iterator
before leaf dispatch. A custom callback or ordinary queued target
materializes the live rows. A method or object-valued property resumes
at the observed row and passes the already-read property to ordinary
completion. Asynchronous list items enter ordinary settlement. An error
creates the ordinary indexed path and immediately nulls the same
boundary, so later columns skip the same dead rows.

The retained trace is the existing breadth trace. Queue storage adds
no resolver or failure event, and its transitions keep the same ready
depth, wave ordering, paths, null propagation and mutation sequencing.
The historical trace checks included getter order and resolver
installation during a request. The current
[scheduling contract](#default-property-scheduling-contract) supersedes
those two requirements. The remaining checks cover iterator results,
published errors and settlement of the captured method result. The differential corpus, mutation replay, strict
kit and TLA+ gates exercise the same observable transitions.

Reject the trial on performance grounds. The
[mirrored measurements](0013-benchmark-harness.guide.md#compact-breadth-list-completion-trial)
show the compact entry can help some list shapes, yet the native wide
and all-off controls have repeatable losses. The shipped interpreter
keeps ordinary breadth queue entries for all rows.

#### CPU and inline-cache follow-up

Wide admitted 100 compact runs of five friends each and left its
100-user outer list on the ordinary path. The default-property flat
fixture admitted one compact run of 50,000 rows. Neither workload
materialized rows or fell back to a custom resolver or unusual value.
The flat fixture amortizes one run header and one capture array over
50,000 saved positions and targets. Wide allocates 100 headers and
capture arrays, initializes 100 queue runs and revisits them for each
leaf column, for 500 saved positions and targets. The sampled cost
of capture and dispatch erases the allocation saving on wide.

Mixed Work shapes made the queue's depth, scope and type loads
polymorphic on wide. Giving ordinary and compact Work records the
same shape restored the monomorphic depth load and left most of the
wide slowdown. The shared keyed source read became megamorphic even
in flat, where it saw two keys on one map. Neither wide trace had an
execution deoptimization after warmup. The evidence supports capture
and short-run dispatch overhead as the main wide cost. It does not
assign the full loss to cache state or fallback.

A length rule would need to use already-observed iterator progress
or another observation with the same semantics. Reading array length
at admission can add an observable read before the iterator. In the
proxy probe an independent iterator returned a row, while the extra
length read raised an error before iteration. The length screen
therefore serves as an optimistic performance control. The
[follow-up measurements](0013-benchmark-harness.guide.md#compact-breadth-list-diagnosis)
reject the cutoff on performance as well. Keep the ordinary scheduler.

## Handwritten leaf property accessors

Test the source-property loads in the existing breadth prefix
against runtime `f582daa`. The trial does not alter the four scalar
coercers, output stores, array completion, or scheduler. Both variants
resolve their readers as nested concrete field plans are compiled.
The definition-keyed weak cache leaves public plans and resolver
views intact. The ordinary root scope has one target and does not
register a reader. Indexing by the source name allows aliases to share it.

The first variant closes over each definition's name with one
function literal. Different closure instances still share an IC.
The second gives 16 handwritten functions permanent slots by
source-name spelling. It selects the reader once per column and uses
the shared bracket reader for names beyond capacity. No slot is
reassigned. The weak table holds definition bindings for the lifetime
of the schema fields, and the slot table retains at most 16 names.

Both variants retain the object/function guard and the ordinary
bracket lookup on the original receiver. The read stays inside the
same error boundary and a prefetched unusual value still reaches
fallback without a second read. The fixed-slot probe compared full
results and property observations for inherited getters, proxies,
synchronous and asynchronous methods, required null propagation and
aliased error paths.

On Node 22.23.5 and V8 12.4.254.21-node.57, replay the native
wide fixture with the same byte preflight, 3,000 warm operations
and 3,500 measured operations. Map `--log-ic` records to code
creation entries. The table covers source-property loads. Dynamic
response stores are outside the trial.

| Reader | Keys observed before the final IC state | Maps | Transition |
|---|---|---:|---|
| Baseline String prefix | `name`, `team` | 1 | `0 → 1 → N` |
| Baseline ID prefix | `id` | 2 | `0 → 1 → P` |
| Same-literal closures | `id`, `name` | 1 | `0 → 1 → N` |
| Fixed slots, two separate sites | `id` and `name`, respectively | 2 each | `0 → 1 → P` |
| Fixed slots, three separate sites | `score`, `active` and `team`, respectively | 1 each | `0 → 1` |

`N` is megamorphic and `P` is polymorphic. The fixed slots split
the property-read feedback for this fixture. They also replace the
inline source expression with a call in each row loop, and they leave
the already-stable Int and Boolean feedback with no megamorphism to
remove. TurboFan logged inlining for the ID, Int and Boolean readers
in their loops, with no observed inlining of either reader into the
two-target String loop. This is consistent with moving some work
from property feedback into call dispatch. The timing does not
isolate the cost of that call. Per-type tables backed by the same
literal would not by themselves separate the shared site's keys.

The [matched trial](0013-benchmark-harness.guide.md#handwritten-leaf-accessor-trial)
left mixed native wide and wide with variables within 1% by throughput.
The 50,000-row property-only list moved from 225 to 219 ops/s
and lost throughput in all three longer repeat pairs.
Isolated shim wide gained throughput but had higher p99 in both
pairs. Packed wide p99 moved 10 → 14 ms and 8 → 8 ms. Performance
decides the rejection. Remove the accessor bindings, table and
dispatch changes together. Keep the existing breadth property reads.

### Bind the exact property key once

The follow-up gives each permanent slot its own factory literal
and captures the admitted property name in the returned closure.
The column passes only the source. Aliases refer to the same
property name, and a name beyond slot capacity retains the
ordinary bracket read. A bounded name table supplies the reader
at column admission. The ordinary root does no registration.

The key capture produces the same source-load IC states on wide
as the fixed slots above. The five sites each read one property
name, and the two shared names still see two receiver maps.
TurboFan again logs inlining in the ID, Int and Boolean loops,
with neither bound reader inlined into the shared String loop.
The one-argument call bytecode in that loop uses feedback slot 20.
V8 prints the slot as `Call GENERIC` with its megamorphic sentinel,
while the corresponding Int call slot is monomorphic.
Capturing the name solves feedback sharing at the property load
without removing the shared caller's two targets.

The [matched repeat](0013-benchmark-harness.guide.md#captured-key-repeat)
does not establish a keep. The 50,000-row list loses throughput
in both pairs and native wide also moves down. The change
remains a proof that a bounded handwritten key capture can
split the load feedback. No accessor code or fallback hook ships.
Ordered results and proxy reads also match past capacity in
a 24-name aliased document, including a thrown getter beyond
the admitted slots.

## Per-item breadth queue storage

Compare two independent changes against runtime `4359ce4`.
The wide query returns 100 users and 500 friends across 101 arrays.
The fast concrete-array loop normally allocates a position and a
queued target for each of these 600 rows.

The queue-buffer trial stores position, source, and destination in
three adjacent cells of the existing breadth work group's array.
Every queued object and root uses that layout. It adds no buffer,
cursor, or setup for an individual input list. It keeps the original
iterator, queue group and visitation order. Batch slots and leaf
fallback use the same row ranks, and asynchronous work retains its
own position. Source and destination are captured before any
subsequent resolver can invalidate the output slot.

The smaller-position trial removes the duplicate storage key
from every position. Only a streamed-item engine uses a storage
key distinct from its logical path component. It retains its
ordinary private `item` envelope and stores the numeric index
once on the item engine. Path materialization substitutes that
index at the first relative component only when requested by an
error, delivery boundary, or resolver view. Path arrays were
already lazy. The stream publication still reads the same
envelope and the published paths and patch indexes stay numeric.
A numeric key on the private result envelope would create a
holey elements backing store for intermediate indexes. On this
V8, writing index 512 to a fresh null-prototype object allocated
a 785-slot backing store. The trial keeps the named slot.

Neither change inspects the input list's length or adds a size
cutoff. The regression uses a proxy around an array with a custom
iterator. The length trap throws, while the iterator still stops on
a required null and runs its cleanup at the same point.

In the wide V8 trace, the queue buffer removes the target
`CreateObjectLiteral` in `completeObjectArray`. The response
record and the position still escape. The target is live
after TurboFan escape analysis in the baseline and absent
from both optimized queue-buffer graphs. New cell loads are
monomorphic on wide, and both trials retain the existing
megamorphic String property read and keyed result stores.
The smaller-position map's instance size is 72 bytes instead
of 80 on the measured V8.

| Wide build | Native sampled bytes/op | Shim sampled bytes/op | Native array completion CPU |
|---|---:|---:|---:|
| Baseline | 165,914 | 168,081 | 41.9% |
| Queue buffer | 165,177 | 167,568 | 42.8% |
| Smaller position | 160,180 | 162,652 | 41.7% |

[LLP 0013](0013-benchmark-harness.guide.md#object-list-storage-trials)
records the replay and the paired controls. The queue buffer
loses on native wide and the 50,000-row list. The smaller
position improves isolated and packed shim tails, but native
wide has a lower throughput median in all four pairs. Warm
all-off execution also loses 3.9%, 4.8% and 6.0% in three of
four pairs. Performance decides both rejections. Keep the
existing queue records, position slots and staged path handling.

## Plan-bound property serializers

The retained ID, String, Int and Boolean columns already select
their scalar loop once per field dispatch. TurboFan inlines all
four validators into their respective loops on the matched native
wide query. Their per-row work includes the original property
read, validity and liveness checks, and response store. They do
not do a per-row coercion-cache lookup. The generic column does
that lookup through the request coercion helper.

The first trial binds one of the existing serializer identities
when a nested concrete scalar field is planned. A private weak
table uses its schema definition as the key, so aliases and
merged plans share the binding without changing resolver metadata.
Ordinary root plans skip registration because they cannot enter
a wide property column. Column dispatch reads the binding and
enters the existing scalar-specific loop. Scalar registry and
feature admission, the direct String and ID checks, and Float
behaviour remain as before. The trial allocates no field closures.

The second trial also takes the existing registry-specific
coercion plan out of the generic per-row cache lookup. It keeps
binding lazy until the first primitive value after the property
read and liveness check. The generic loop calls that plan and
writes the result directly. It retains the compiled plan's enum
validation, scalar hook receiver, live method read, error shape
and registry isolation. A null, failed read, or returned method
does not cause an early registry lookup.

All three wide traces inline the four canonical validators.
Their observed source and destination IC states agree, including
the baseline String loop's megamorphic name read and the existing
keyed result stores. Wide samples put baseline ID, String and
leaf-dispatch frames at 16.5%, 15.6% and 5.3% of native CPU.
The shares include inline code. The sampled allocation is
165.9, 165.2 and 165.9 kB/op on native wide for baseline, binding
and binding with generic direct coercion. Shim samples are
167.9, 168.5 and 167.9 kB/op respectively.

The generic-only repeat keeps the normal drive into the four
specialized loops. On the custom and enum mix, the generic
loop's bound one-argument serializer call has `Call GENERIC`
feedback with the megamorphic sentinel in both direct-coercion
versions. The baseline call into its coercion wrapper is
monomorphic in that loop. The specialized built-in sites still
inline their fixed validators. Registry workload allocation
is approximately 481 kB/op in all arms. Binding removes cache
work while retaining the compiled serializers' result records.

The historical getter probe matched all 24 ordered observations, including
the lazy registry lookup after a null and a later primitive,
the hook receiver and replacement method, single-read method
fallback, and aliased error paths. The
[scheduling contract](#default-property-scheduling-contract) supersedes
its exact observation-order requirement.

The [matched timings](0013-benchmark-harness.guide.md#plan-bound-scalar-completion-trials)
reject plan binding alone after overlapping wide results and
a nested-defer shim loss. Generic direct coercion wins 16.5–19.2%
on the registry fixture. The combined version fails packed wide
p99 in both pairs, and the generic-only version loses isolated
wide JSON throughput in both repeat pairs. Performance decides
all three rejections. Keep the existing column selectors,
coercion cache and generic dispatch.

## Current wide interpreter floor

At runtime revision `fdf5a20` the matched native interpreter is
about 21 µs behind graphql-jit on the warm wide result. The lap
p50 medians are 47.83 µs and 26.65 µs. With common JSON they
are 85.83 µs and 63.52 µs. These are the observed timings
for the existing breadth scheduler and this document. They exclude
compilation and HTTP.

The wide native CPU profiles attribute about 42% to concrete-array
completion and about 40% to scalar property work. The array cost
includes per-item positions and targets that survive the allocation
loop and carry ordered writes, liveness and cancellation into later
columns. The native wide shape contains 600 records and 101 lists.
The compiled reference uses static field names and completes an item
in its writer before advancing. The compact breadth trial measured
the value of eliminating row positions and targets separately. Its
one long run won, while wide paid for capture and dispatch across
100 short runs.

| Trial since the matched run 85 boundary | Result |
|---|---|
| Built-in String and ID intrinsic and the four direct scalar columns | Retained. Four loops with the same validators and intrinsic gained 13.7–13.8% over a single direct loop. The generic inline property load lost about 1%. Scanner-only and one-loop variants left speed on the table. |
| Removing feature guards in an all-off control | The wide, variables and hello throughput ranges overlapped. The shipped feature and cancellation guards stayed. |
| Last-group reuse and lazy shared list-position metadata | Reuse lost wide throughput. Lazy materialization reduced sampled allocation by 12%, but variables lost 9% and flat 50,000 lost 2.6%. |
| Single outcome classification, fused target/position, and hoisted depth and consecutive indexes | Small or overlapping gains. The isolated classifier's unchanged JIT control rose 12.6%. The dense slot-write combination gained 2.7% on native wide with overlapping ranges and had a losing flat-list pair. |
| Group source/output runs, with generic coercion or split scalar instructions | Generic loops lost 9.5–10.5% on wide and variables. Splitting the scalar instructions recovered wide into overlapping ranges and still lost 2.3% on flat 50,000. |
| Direct concrete child-list dispatch | Wide pairs gained 0.2% and 2.2%. The spread did not justify extra fallback state. |
| Primitive-first, direct Float, and combined Float/array trials | Primitive-first barely moved wide. Direct Float helped the Float fixture and lost 16.3% on isolated shim wide, with p99 118 → 797 µs. The combined array and Float patch also regressed shim wide, nested defer and the tree. |
| Canonicalized response keys at plan construction or only in wide columns | Early canonicalization added allocations to every planned field and lost 36.2% on cold wide 8,192. Late caching changed IC feedback and lost 11.9% in isolated shim wide. |
| Shim promotion changes | Removing info, signal closures, or replacing the outer result left about 52 kB/request promoted in-process. Copying list results at publication lost packed throughput and p99. Selecting the allocator in every Engine regressed staged controls. Slice allocation slowed packed throughput. The shipped constructor factory was reverted after six mirrored packed pairs raised p99 by 1–8 ms in every pair. |
| Inline breadth completion and the 32,768-row cutoff | The original gained 30–37% on the default-property flat 50,000 and lost 19–21% on native wide. Capturing 100 short runs dominated wide. Uniform Work shape recovered only 1.5%, with no fallback or post-warmup wide deoptimizations. The cutoff improved packed tail but regressed native wide with JSON and introduced an observable array-length read before iteration. |

See [the current scoreboard and measurement boundaries](0013-benchmark-harness.guide.md#current-performance-scoreboard).
The preceding sections retain each trial's detailed controls.

## Depth-first completion admission under breadth

This earlier trial predates the
[default-property scheduling contract](#default-property-scheduling-contract).

A default-resolver plan can rule out abstract types and staged
selections. It cannot identify plain JavaScript inputs or prove a
child's data stays stable before its breadth wave. ECMAScript
property-descriptor and prototype reflection can execute proxy traps.
`Array.isArray` accepts proxies around arrays. Node's
`util.types.isProxy` provides a diagnostic brand check outside the
portable executor.

The admission trial used a scratch depth-first walk with the Node
brand check followed by own data descriptors, then compared its
behavior with the built breadth executor at `dcefa21`.

| Witness | Breadth executor | Admission trial |
| --- | --- | --- |
| Proxy around an own data property | Calls the field's `get` trap | Portable probe calls `getOwnPropertyDescriptor`. Reading its returned value bypasses the field's `get` trap |
| An own child with `value: 1` and a later same-wave sibling getter that writes `value: 2` | Child completes with 2 | Early inline completion captures 1 even when every field in that child passes the privileged check |
| Two rows with plain children and invalid `Int` leaves | Error paths end in `rows/1/child/a` then `rows/0/child/b` | Row-major completion encounters `rows/0/child/b` first |

Making the leaves, child and row non-null leaves only the first
failure after the list becomes null. Sorting emitted errors would
leave the wrong surviving path. Delaying exceptions would need to
preserve original failure, suppression and publication points.
The [breadth regressions](../packages/execution/src/execution.test.ts)
retain both scalar nullability cases and the value supplied by proxy
reads. The sibling mutation witness records the earlier contract.

Under the earlier contract, correctness rejected this admission.
A successful own-descriptor test
would establish a property at the time of the check. It would supply
no guarantee against mutation by an outstanding sibling callback.
The sibling getter remains ready at a shallower depth than the
admitted child's reads, so treating that child as an invisible step
does not refine [BreadthSchedule](../packages/execution/tla/BreadthSchedule.tla)'s
`AtFrontier` on the witness. The spec's permission to reorder
independent work does not establish independence here. The error
example additionally distinguishes the existing scheduler on
plain inputs. The interpreter and model keep the breadth schedule.

The [admission timings and V8 evidence](0013-benchmark-harness.guide.md#depth-first-admission-cost)
measure the guard in isolation. No active execution variant qualifies
for a paired throughput or p99 comparison.

## Default-property scheduling contract

Execution assumes side-effect-free, stable resolver and scalar callbacks,
property inspection (including getters, proxy traps and thenable
classification), resolver registries, request options and intrinsics
for the duration of a request (Spec §§6.3.3–6.3.4). A pure inspection
may throw or supply a different value from an underlying object.
Code may omit repeated probes or move independent reads ahead of their
logical breadth wave. Synchronously aborting from an inspection or
using one to mutate a sibling or rebind a resolver is outside the
contract. Callers may change bindings and inputs between requests.

The engine checks cancellation at real dispatch and settlement
boundaries. Synchronous failures can still invalidate later rows in
the same wave. Each resolver is invoked once per dispatch, each
thenable is subscribed once, and custom iterators retain their values
and cleanup. Field failures, paths, abort signals, and mutation
sequencing retain their publication and lifetime guarantees.

Resolver callbacks, including callable defaults, use the live
breadth frontier and its batch grouping. Scalar hooks, custom
iterators, loaders and pending values use their existing
completion and settlement paths.

Field failures are applied and published in logical wave order. Errors
use the original field and list order within the wave. The first live
failure to bubble to a shared nullable boundary owns the null and its
error path. Later failures under that boundary are suppressed. Sorting
a finished error list cannot recover that choice. The prototype writes
speculative values into a private result and uses the ordinary breadth
path for the entire island if any part fails or needs a callback.
Failed speculation has no effect on the published value or boundary.

The [schedule model](../packages/execution/tla/BreadthSchedule.tla)
allows hidden preparation of an eligible default job. The bounded
[default-work driver](../packages/execution/tla/BreadthDefault.tla)
can prepare one successful leaf while a shallower resolver is ready.
Its mutants independently admit real-resolver preparation, publish
ahead of the frontier, choose a later error for a shared null, and
write after an earlier row invalidates its list. The existing
[cancellation model](../packages/execution/tla/cancel.ts) observes
resumption before or after cancellation, with a synchronous prefix
as one transition. Its mutants cover both skipping a live resumed
prefix and running one for a cancelled pull. The same models cover
the retained dispatch and publication boundaries.

### Local depth-first foundation

The prototype keeps the plan boundary in
[depth-plan.ts](../packages/execution/src/depth-plan.ts) and the private
completion walk in [depth.ts](../packages/execution/src/depth.ts). A
single root object-list query bounds the island for these trials. The
plan closes over concrete, unconditional, argumentless child fields
and their output types. It caches field coordinates independently of
runtime resolver bindings. In the original implementation a
caller-owned registry kept breadth, while the shim marked its
prepared table for coordinate checks.
Abstract types, incremental delivery, custom scalar registries and
arbitrary iterators keep the existing path.

Successful work writes a private result by field key and list order.
The subtree uses a fixed set of handwritten property-read sites and
handles eligible scalar leaves directly. It allocates no breadth
position or target per row. Unsupported values, a throwing read or
coercion, or a non-null failure discard the private result and replay
only ordinary data reads on the breadth path. Callable defaults and
custom iterators execute once, through breadth. The sibling mutation
witness now returns the earlier value on the depth-first path. The
non-null error witness still publishes `rows/1/child/a` first.

The local branch releases the root field position's write target
after a successful projection. The response owns the published
result, and the resolver view retains the position's ancestry and
signal state. This branch of completion has no queued descendants
or further writes through the position. Fallbacks and failed
projections continue to use the ordinary write target.

In the packed wide trace, V8 pretenured the root field position
while the projected lists and records were young. The position's
target dictionary kept that graph reachable during scavenges even
after the request went out of scope. A retained root resolver view
in a heap probe dominated about 59 kB. Releasing the target reduced
promotion from 54,352 to 42 B/request and pause time from 11.56 to
0.38 ms per thousand requests. The [retention and paired trials](0013-benchmark-harness.guide.md#retention-in-the-packed-wide-worker)
compare that change with separate publication and a separate root
position constructor. All three recovered packed throughput. The
local branch preserves target release because it cuts the retaining
edge at publication and leaves the breadth dispatch sites alone.
The [follow-up](0013-benchmark-harness.guide.md#breadth-fallback-staged-drain-and-packed-queueing)
isolates three integration costs. A native request with a
caller-owned registry reaches the admission guard but exits before
building the program or reading a projected property. The staged
shim control reaches only scalar-list completion. Its mixed-process
loss persists with the prepared-resolver marker confined to ordinary
execution and recovers when the engine's projection code is removed.
In packed wide traffic, the long-latency cohort waits before Fastify's
request hook. The stage timings put its median handler span at 0.114 ms.
The separate plan-selected engine and the moved admission guard fail
to establish a consistent win across these controls. The local
foundation keeps its existing runtime implementation.

### Synchronous callback and scalar projection trials

These historical trials permitted a side-effect-free synchronous
resolver body to run during hidden preparation. The
[scheduling contract](#default-property-scheduling-contract) supersedes
their concern about a registry accessor mutating a later input.
In these trials live caller-owned registry access
still belongs to the dispatch frontier. A pure callback can read a
value changed by a registry accessor, so eagerly binding that
registry can change data even when the callback itself only reads.
Native wide exposes this boundary. Its sole selected callback is
the root resolver, which already executes at the root frontier.
Projection under that root would require establishing that its
descendants have no matching callbacks without moving the lookups.

A journal keyed by response occurrence can carry a value, completed
scalar output or thrown cause back to breadth. The trials recovered
the first live error at `rows/1/a` when depth-first traversal
encountered `rows/0/b` first. They also exposed work that an outcome
journal cannot undo. An early scalar hook ran for a field later
suppressed, a rejected promise from an early call went unhandled
after its slot died, and a retained rich resolver view reported its
detached signal as live after the list was null. A complete handoff
would have to preserve live position ancestry and handle already
started work consistently with cancellation and thenable semantics.

The breadth-frontier comparator writes successful primitive
results from metadata-free callbacks directly after live dispatch
binding. It hands the first exceptional slot back to the ordinary
completion loop with the result already captured. Full-info
callbacks and nested lists remain on breadth. It is a control for
the cost of a position on each successful leaf.

Correctness rules out all three early-binding trials. The
[separate-process native measurements](0013-benchmark-harness.guide.md#synchronous-callback-and-scalar-trials)
also show losses on the full-info list and tree. The frontier
comparator improves the metadata-free list and custom scalar
control, with uneven results across the native pipeline sweep.
The retained foundation keeps its existing callback and hook
dispatch.

#### Direct completion of synchronous plain leaves

At the ordinary breadth frontier, complete the initial primitive
scalar and enum values from metadata-free callbacks directly into
the response. Use the existing output coercer, including custom
scalar hooks. Report a throw through an ordinary position at the
same row. Pass the first null, object or function to the interpreter
with the captured value, so thenable detection, settlement and
cancellation use the same path and the resolver is called once.
Full-info callbacks still receive their actual positions and views.
Keep incremental delivery and execution after suspension on the
ordinary completion path.

Live registry lookup still runs at column dispatch. Advancing
arbitrary callbacks or scalar hooks across columns can invoke work
that an earlier breadth failure suppresses. The prefix changes the
representation of successful leaf work while preserving the
actions governed by `AtFrontier` and `PreparedPurely` in the
[schedule models](../packages/execution/tla/BreadthDefault.tla).
A future island selector can use the same frontier distinction:
pure output work may be prepared internally, while observable
callback work requires the live frontier.

The metadata-free 50,000-row request went from 125.6 to 176.8 ops/s
and the custom scalar control went from 1,024 to 1,153 ops/s.
The full-info prefix increased allocations on the callback tree.
The fused and separate loops did not beat the final prefix across
the controls. Keep the smaller change and retain ordinary
settlement for mixed values. Tie-breaker: performance.
[Paired native gate](0013-benchmark-harness.guide.md#native-synchronous-leaf-completion-after-the-getter-change).

### Grouping completion by observable work

Complete a returned subtree depth-first only when its selected
descendants can use pure default completion. Dispatch observable
work at the live breadth frontier. A synchronous return supplies
the value to complete and does not establish its descendants'
purity or bindings.

The solitary query root now uses one projection entry for a
returned concrete object or an object list. The root resolver or
method runs at its ordinary dispatch point. A settled value is
eligible for the same entry. The compiled closed tree records the
selected descendant coordinates. Execution checks those coordinates
against explicit, plain and batch resolver tables. An immediate
selected binding can stop admission before the tree is compiled.
The plan owns the footprint and the request owns the binding decision.
Selected own keys and a fallback resolver retain breadth dispatch.
Abstract outputs, custom scalar registries and staged work remain
outside depth-first projection.

The [scheduling contract](#default-property-scheduling-contract)
defines the observation boundary. The
[paired probes](0013-benchmark-harness.guide.md#native-completion-grouping)
measured the original admission designs.

A successful island writes into the private execution result and
releases its position's write target. If preparation encounters a
failure, pending value or callable default, ordinary completion
resumes from the root value already obtained. It selects the first
live error and preserves response paths and cancellation. The
[schedule model](../packages/execution/tla/BreadthDefault.tla)'s
hidden preparation still applies only to successful default jobs.
The extra admitted shape changes neither the visible dispatch
transition nor failure publication.

### Cleaning up convention-only execution guards

Under the [scheduling contract](#default-property-scheduling-contract),
the primitive prefixes run in live resumed and staged waves. A
nullable null stays in the plain prefix. Hand off a required null,
method, pending value or other nonprimitive value at its existing
position, with the captured value. Keep the pre-row liveness test
after an error and settle pending work through its original stage.
The ordinary primitive path has no second liveness test between a
synchronous callback or read and leaf completion.

The native argumentless singleton shortcut uses the selected
coordinate's dispatch precedence. A live signal can use that
shortcut. A pre-aborted request follows normal validation, coercion
and abort handling. Pending and failing results enter the engine
without a second resolver invocation. Known synchronous values
skip repeat thenable classification, and known pending values use
the usual promise assimilation and ticket settlement.

The [isolated and paired results](0013-benchmark-harness.guide.md#pure-inspection-and-dispatch-cleanup)
separate convention-only guards from observable ownership and
input behaviour.

The shared entry gains 31.1–42.2% on the depth-18 sync object-method
control, while the default 50,000-row list remains within its
paired ranges. The split record walk and adaptive ready-group
queue did not qualify. Keep the existing hot projection loop,
the shared entry and the smaller one-pass compiler. Tie-breaker:
performance.

### Native gate for the retained foundation

The [native pipeline gate](0013-benchmark-harness.guide.md#native-end-to-end-gate-for-the-retained-foundation)
tested the retained default-subtree implementation independently of
the callback trials. The largest default-read list gained 68–71%
and the default-read tree in a list gained 50–53% in both orders.
Native wide kept its live resolver registry on breadth and moved
less than 1% in both orders.

Cold one-row projection can spend more building the island than it
saves completing the row. Each new document gets a new field plan.
`depthPlan` collects the selected child fields, compiles their
output instructions, and collects their coordinates. Cached
execution reuses that program. The profiler samples those
additional operations on the cold path, and the one-row cold
throughput can fall. The sustained repeat's pair medians fell 1.8%
and 3.3% with overlapping measured ranges in both orders.
Earlier equal-warmup repeats differed in sign. No fixture
reproduced a loss outside the measured ranges, so performance
admits the retained foundation under the native merge gate.

### Breadth dispatch and cold projection collection

Per-object dispatch binds the response key and required bit once
for the column. Its existing primitive-leaf success path can
write the result without first reserving a null slot. The general
completion and settlement path reserves the slot before a pending
result can yield to later fields. Failure still writes through
the nullable position, so the error and response-key order stay
at the breadth frontier.

The existing projection compiler can consume the cached
selections of a single concrete, directive-free selection set
directly. It rejects unknown fields, repeated response keys and
fragment bindings before compiling the projection. A rejected
shape still reaches general collection, including alias merging.
This avoids the general merge pass when constructing an already
eligible cold projection.

These changes retain the shapes and ancestry of positions and
targets, leave wave ordering intact, and preserve the release of
a projected root's write target. They add no queue buffers or
per-name dispatch sites. The new tests exercise aliases with
pending and failed callbacks, and repeated aliases on the
default-projection boundary.

[Native E2E measurements](0013-benchmark-harness.guide.md#native-e2e-breadth-dispatch-trials)
show that performance selects the combination. Slot reservation
alone lost a wide pair. The bundle gained 8.3–8.6% on the callback
tree and 15.4–19.6% on the cold one-row default case. The longer
repeats of the downside cases had overlapping ranges or favored
the combination.

### Primitive writes after a rich callback

At the per-object dispatch frontier, identify canonical built-in scalar
completion once for the column when a rich resolver or fallback is
available. Call the Boolean, ID, Int or String coercer directly for a
non-null primitive when the request has no scalar registry. A plain
callback that has left the synchronous prefix can also use these calls
when a fallback is present. Other scalars and enums keep the
existing coercion plan. Nulls, object values, promises and failures
keep their existing completion paths. Retain the resolver view, signal
release, write position and error handler. Scalar validation runs before
the write, so the field's failure retains its response path and wave order.

Keep separate call sites for the four serializers. The successful write
uses the coerced value directly and skips the general leaf lookup and
success record. This adds no document memoisation or field-specific
functions. [Paired measurements](0013-benchmark-harness.guide.md#static-scalar-writes-and-projected-records)
include rich callbacks, default reads and fresh documents.

[The primitive array extension](0013-benchmark-harness.guide.md#static-scalar-calls-inside-primitive-arrays)
improved the largest catalog and nested defer but lost the smaller
hot catalog and two fresh-document controls. Keep these direct calls
at the resolver column frontier.

### Projected response records

When compiling each projection instruction, read its response
name back from a temporary computed own property. On V8 this
provides an interned spelling for the same response name. Keep
the existing key slot and preserve alias spelling, including
`__proto__`. The projected stores still write in selection order.
[The paired gate](0013-benchmark-harness.guide.md#intern-response-names-in-the-existing-projection-program)
covers native hot and fresh documents, mixed aliases and field
order, shim, and packed tails.

Allocate each projected output record from one shared empty derived
constructor. Clear its prototype before writing selected response keys.
The projector still writes own enumerable keys in response order,
including aliases such as `__proto__`, and uses no layout cache or slot
initialisation. Breadth positions and output allocation stay on the
usual path. [Paired measurements](0013-benchmark-harness.guide.md#static-scalar-writes-and-projected-records)
cover hot and fresh documents, packed p99 and the cases that fall back to
breadth.

At each existing projection read position, write a primitive
string for a built-in String field through the canonical String
coercer and its own assignment site. Reuse the value already read.
Other values keep the shared scalar-kind stores. A failed check
bails to the position-based path, which chooses the error and its
nullable ancestor in wave order.
[Measure the String split](0013-benchmark-harness.guide.md#re-adjudicate-the-projected-string-split-at-360e868)
on original and mixed layouts and verify the packed callback tail.

[Splitting every store by read position](0013-benchmark-harness.guide.md#split-writes-at-existing-projection-positions)
added megamorphic sites and lost hot-wide throughput before
interning. The [breadth constructor trial](0013-benchmark-harness.guide.md#extend-the-shared-constructor-to-breadth-records)
slowed large callback fixtures. Keep that constructor confined to
projection.

## Verification and completion

Run `pnpm run verify:kit` for native coercion and strict execution. Require
zero failures after the location-presence waiver in LLP 0004. The kit's
propagation-off fixture requires an experimental capability that the
non-incremental executor leaves off. The pinned kit reports serial mutation
evidence under `calledSerially` using stamped traces (the execution
conformance model calls its temporal property `RootFieldsAreSerial`).
The gate requires a conclusive serial verdict and checks the lifecycle
scenario totals for source completion, failure and unsubscribe, including
`nothingAfterCancel`.

Run `pnpm run verify:specs` and
`pnpm run verify:specs Breadth`. The breadth
schedule refines graphql-tla's `GraphQLResponse.tla` over its fixtures.
The [execution models](../packages/execution/tla/README.md) also cover
cancellation, subscription overlap and unsubscribe.

Run the LLP 0013 execution benchmark matrix, including deep narrow trees.
See the [execution package](../packages/execution/README.md) for the native
resolver and request contracts.
