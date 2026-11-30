# LLP 0008: Validation

**Type:** Guide\
**Status:** Active\
**Systems:** Validation\
**Related:** LLP 0003, LLP 0004, LLP 0007, LLP 0012

## Intent and status

This plan governs `@gqqql/validation` and the rules of Spec §5 in one
traversal. Inputs: graphql-query-rs's rule structure (independent rule state,
`ComposedVisitor`, `ValidationContext`) and its schema pointer
([graphql-query notes](../docs/support/references/graphql-query.md)).

## Scope

Spec §5.1 executable definitions; §5.2 operations (type existence, name
uniqueness, lone anonymous, subscription single root field without
`@skip`/`@include`); §5.3 fields (selections, field selection merging, leaf
selections); §5.4 arguments; §5.5 fragments (declarations, spreads, cycles,
spread is possible); §5.6 values; §5.7 directives; §5.8 variables.
Rule variants for proposals (RFC #1059, #509) are separate rule
implementations, off by default.

## Design notes

- One rule per spec subsection, each owning its state, created fresh per
  validation.
- Rules compose into one document traversal with per-rule skip and break.
- The traversal maintains one schema pointer; rules read it.
- Errors accumulate in a context with `maxErrors`. Message details render
  when an error is reported.
- Errors carry no `locations` (the AST has no positions). An error names the
  schema element involved by its schema coordinate (Spec §2.14), read from
  the schema pointer, for example `Query.search(term:)`, serialised as
  `extensions.coordinate` (Q39). Document-only
  errors (fragments, variables, operation names) carry only the message.
  This is the SHOULD-level departure from Spec §7.1.6 decided as Q38
  (LLP 0000). There are no "did you mean" suggestions
  (dropped as redundant, LLP 0000).
- Field selection merging (§5.3.2) is the known cost centre: memoise pair
  comparisons per document; benchmark separately.
- Results cached per (schema, document) by callers, not inside `validate`.
- Performance decided to skip duplicate detection for name lists with
  fewer than two entries. Definition, placement, and value checks stay
  independent. The tested general visitor stack and flattened variable
  cache showed insufficient gains on the
  [validation workloads](../docs/support/parser-validation-performance.md#validation).

A response key stores a single occurrence until there is a collision.
Within one validation pass, scopes containing only the same ordered named
spreads share their collected groups. Pair memoization still distinguishes
full and shape-only checks, including conflicts across child scopes.
The [field merging measurements](../docs/support/interpreted-hotspots.md#validation-field-merging)
record the allocation and throughput gains.

## Validation API

`validate(schema, document, { rules, maxErrors })` accepts a parsed document.
The named factories in `specifiedRules` are the default. Callers may select
factories individually or supply their own visitors. Each factory receives a
fresh pass context with the schema pointer's field information and the
expected input type. The shared walk records spreads and variable use for
rules that need operation-wide checks. Input positions and fragment reachability
are reused across those rules. Correctness determined the isolation contract.

`strictVariableUsages` and `singletonListVariableUsages` can replace the
default variable usage rule. Both are experimental and opt-in. SDL-only
custom scalars accept literal shapes during validation because scalar
coercion is supplied at execution time.

The differential custom scalar fixture supplies the same rejecting hook
to all executors. GraphQL.js 17.1 also calls that hook during validation.
The native validator and shim use the schema-only rules above and retain
the field error when argument coercion invokes the hook. The fixture
checks both validation verdicts and compares execution separately.
[Differential input cases](../bench/differential/input.test.ts).

The field-merge benchmark measures the rule in isolation and the full rule
set on a document with reused fragments (LLP 0013).

## Unspecified readings

The pinned kit submits 13 unspecified vectors and records the validator's
readings separately from its graded verdicts.

| Vectors | Reading |
|---|---|
| `FieldSelectionMerging-valid-11` | Compare the string literal values, so quoted and block strings with identical values merge. |
| `FieldSelectionMerging-107` through `-110` | Compare literal kinds and values before coercion. An omitted argument differs from an explicit value. List structure and numeric kind are significant. |
| `FragmentSpreadIsPossible-19` through `-23`, and `-36` | Apply the formal possible-object intersection. An interface with no concrete implementations cannot overlap another condition or its own scope. |
| `AllVariableUsagesAreAllowed-valid-30` and `-64` | Apply the formal non-null position algorithm. A nullable variable with a non-null default may appear in the OneOf field position. |

## Published example readings

Spec §5.5.2.3.4 Example 169 describes an interface spread and omits
concrete implementations. The formal rule requires at least one common
possible object. The section test checks rejection without that object and
acceptance after adding an object that implements both interfaces. This is
the same reading applied to the unspecified intersection vectors.

Spec §5.8.5 Counter Example 198 uses a field omitted from the chapter's
schema examples. The section test supplies its non-null list argument so the
variable-usage rule can reject the nullable variable at that position.

Field merging marks comparison pairs before following child scopes.
An already-checked strict pair also subsumes an exclusive check. Each
individual scope checks its own pairs, so merged child scopes compare
the cross-scope pairs under the inherited exclusivity. Ordered spread-only
scopes can reuse the same occurrences. Fragment-name uniqueness is a
separate validation rule.

Literal checks account for singleton coercion through nested list types.
Unknown types are handled by the rules for the enclosing position.
SDL-only custom scalar values have no known coercion implementation.

The composed walk keeps consistent path semantics for built-in and
configured rules. The pathless built-in variant showed no mixed-sweep
gain. [Measurements](../docs/support/performance-continuation.md#pathless-default-validation-walk).

### Dispatch for default rules

Compose the default rule schedule once by AST kind, keeping the registration
order on both entry and exit. Default rule hooks return `Next`; the schema
context still wraps the entire traversal and reference collection runs before
rules at variable uses and fragment spreads. Caller-supplied visitors retain
the general `compose` traversal and its independent control flow.
The registration table also builds `specifiedRules`, preserving factory
identity and diagnostic order. The paired results favor scheduled dispatch
for performance. [Pipeline measurements](../docs/support/direct-pipeline-performance.md).

In the default walk, check field existence and selection shape while
the schema cursor holds the selected output type. Keep both checks
before the remaining field hooks and before entering children. If
the cursor has no output type for a known field, use the original
named-type lookup. Keep separately selectable configured rules and
their existing order. [Per-rule measurements](#per-rule-cost-on-fresh-documents).

### Field merging eligibility in the default walk

Spec §5.3.2 compares fields grouped by response key, including those
introduced by spreads and by merging child selections. If every selection
set contains only fields with distinct response keys, there is no pair
to compare anywhere in the document. The default walk checks this at
selection-set entry in documents without named fragments. An inline
fragment, a spread or a repeated response key stops the scan and enables
the full merger at its usual document-exit position. Documents with
named fragments use the original schedule because the additional gate
repeatedly lowered median throughput on overlapping fragments.
Standalone and configured rules check merge eligibility at document exit,
after preceding custom hooks have run. With no named fragments, apply
the same response-key test across the current selection tree. Skip the
merger only when no selection set can contain a competing pair.
Keep the existing merge algorithm and report order for all other cases.
[Configured-path measurements](0011-graphql-js-shim.guide.md#uniqueness-check-at-configured-merge-exit).

The pinned Rust visitor collects fragment-cycle data during entry and
uses it at document exit. The default merge gate uses the same separation
of collection and reporting, while schema lookups for merge pairs stay
in the existing merger. Correctness determines the conservative gate
and unchanged reporting order. The gate avoids scope and occurrence
allocations and repeated schema lookups when no pair can exist.
[Field merging measurements](../docs/support/direct-pipeline-performance.md#default-field-merging-eligibility).

#### Fragment argument scopes

The fragment-aware check indexes the authored selection sets once. It
validates each independently and follows actual lexical bindings only
in one response scope or across fields with matching response keys.
Intern a fragment invocation by its name and canonical argument syntax
with local variable identities. Finish checking an authored response set
at its first decisive merge conflict, including incompatible invocations
of the same spread in merged child sets. Check other authored sets
independently. Use site identity for shape-only comparisons. For acyclic
fragment homes, reuse full comparisons when the two incoming bindings
have the same equality relationship and neither side can reconstruct
the other's incoming binding from below. A reachable lexical caller
chain retains its incoming identity. When whole-fragment reachability
finds such a chain, check whether the pair can reach it through matched
response keys and argument-bearing comparisons. A call under an
unrelated child cannot make the parent pair depend on its bindings.
Propagate that dependency from observed argument comparisons back
through matched keys, since a shape-only chain can share keys without
ever comparing a binding.

This avoids recursively copying fragment invocations under unrelated
child keys. In seven built Node 22.23.5 runs on an M3 Ultra, validating
an eight-level document with two differently bound children per level
went from 7.23 ms (6.87–7.37) to 0.18 ms (0.14–0.45). A paired graph
with merged child keys and a cross-fragment edge under an unshared key
went from 134.0 ms (128.8–137.0) to 0.42 ms (0.39–0.64). At 32 levels
the new check took 0.39 ms (0.37–0.90) and 1.28 ms (0.98–1.96),
respectively. All generated documents validated without errors. A
differential check also matched the previous merge verdict on 2,400
small generated documents. The scope test counts reads in the authored
graph to catch reintroduced expansion. Correctness decides the binding
comparisons and performance determines when to reuse their results.
In a focused follow-up, a constant call under an unshared child made
whole-fragment reachability retain unrelated bindings. At depth 14 the
matched-response-key refinement reduced that case from 131.6 ms to
2.4 ms in single runs. The 32-level case took 5.6 ms.
Adding a matching but argument-free chain reproduced the growth until
the backward dependency check. The 14-level probe went from 131.0 ms
to 3.5 ms, and the 32-level probe took 5.7 ms in single runs.

The second review reproduced 264,361 diagnostics at depth 12 on an
invalid document with swapped spread bindings under repeated child
keys. After stopping already-rejected sets, the same shape reported
32 diagnostics in 3.5 ms, and 32 levels reported 92 in 14.9 ms in
single built runs. Both default validation and `maxErrors: 1` reject
the fixture with the same first diagnostic.

#### Exact bindings across fragment homes

Two operations can reuse the same authored field pair under `Home` and
`Target` with different incoming bindings. One side reaches `Target`
again through the matched response path. The first operation reconstructs
the same binding and merges. The second reconstructs a different binding
and reports the field argument conflict, even after the first operation
has visited the pair. The lexical caller chain matters when relay fragments
forward arguments to `Target`.

The [deterministic cases and generator](../packages/validation/src/fragment-binding-identity.test.ts)
check 360 generated documents, 144 valid and 216 conflicting. They vary
response depth, relay count, selection order and operation order. Inputs
cover literal values, operation variables, ordered lists inside unordered
objects, and omitted versus explicit defaults. Current and pre-refinement
validation at `b1d8e9b` agreed on every verdict. Replacing the final
matched-path decision in `relativeMode` with unconditional relative reuse
failed both deterministic cases and the generator. This change only
adds coverage.

The timing controls used the same built fixtures and the original depth
order. In three fresh Node 22.23.5 processes on an M3 Ultra, the medians
for the depth-eight paired graph were 0.413–0.420 ms against the earlier
0.42 ms. The depth-twelve invalid probe took 3.19–3.26 ms against
3.5 ms and returned 32 diagnostics in each process.

### Traversal and scheduling inventory

- [Dispatch](../packages/validation/src/index.ts) uses one AST walk for
  default rules. Precomputed enter and leave routes restrict each node
  to applicable rules and preserve diagnostic order. Built-in hooks
  use an ordered walk without path or visitor-control bookkeeping.
  Configured rules compose per-rule traversal control. `maxErrors`
  stops either walk at the reported error limit.
- [Context](../packages/validation/src/context.ts) indexes named
  fragments first and advances one schema cursor per executable
  definition. Rules read the current context frame, so they share the
  field or argument lookup.
- [References](../packages/validation/src/references.ts) collect spread
  edges and variable uses during entry. At document exit the rules share
  reachable fragment sets per operation, while cycle detection keeps its
  own visited and active sets. The three variable checks examine usages
  separately in rule order.
- [Field merging](../packages/validation/src/merge.ts) computes and
  compares response-key groups outside the main walk. The default
  eligibility check can avoid that work on simple documents.

#### Empty reference inputs at document exit

Empty fragment indexes skip fragment-only document-exit checks.
The recorder tracks whether it saw any variable usages, so empty
inputs avoid reachability and allocation work. The same guard still
reports declared variables as unused and validates reachable uses
even when their operation declares none. Grouping checks by operation
would change the diagnostic prefix at `maxErrors`. A single global
fragment visit can serve the unused-fragment check, but variable rules
still need per-operation reachability. The optimized guard keeps rule
order and frame lifetimes. It improved wide validation by 4.6% and
invalid selections by 6.8%. Tie-breakers: correctness, then performance.
[Scheduling measures](../docs/support/breadth-trial-measurements.md#validation-reference-scheduling).

The ordered walk shares the generic visitor's AST child-key table
and executes the same enter and leave sequence. The specialized trial
improved deep validation by 10.4% and overlapping fragments by
10.7%. Configured rules still receive paths and implement independent
`Skip` and `Break`. Tie-breakers: correctness, then performance.
[Walk measures](../docs/support/breadth-trial-measurements.md#specialized-visitor-calls).

### Traversal state inventory

| State | Current representation | Domain |
|---|---|---|
| [Parser cursor and options](../packages/query-parser/src/lexer.ts) | Integer offset and token probes. Fragment-argument mode is a boolean in the [parser](../packages/query-parser/src/index.ts). | Source length and a fixed set of parser options. |
| [Validation schema context](../packages/validation/src/context.ts) | Frames and one schema cursor, with a map from names to fragment definitions. | AST depth and document-defined names. |
| [Fragment and variable analysis](../packages/validation/src/references.ts) | Reachability sets, cycle active and visited sets, and variable name sets or maps for each operation. | Graph-local fragment or variable counts. Both can exceed 32. Names need lookup before an ordinal can index a mask. |
| [Field-merge comparisons](../packages/validation/src/merge.ts) | Maps preserve response-key groups and compared pairs. A visited set tracks expanded scopes. | Arbitrary aliases and scope identities. |
| [Directive inclusion](../packages/execution/src/plan.ts) | Predicates read literals or the request variables. Selection collection keeps visited fragment and deferred directive sets. | Directive predicates are flags. Visited identities grow with the document. |
| [Execution nullability and completion](../packages/execution/src/engine.ts) | Positions keep required and dead booleans. Pending tickets and signal scopes are sets holding their associated positions. | Position flags are fixed. Active work, paths and signal scopes grow with execution. |

### Field merge scope visitation

Each scope has a dense ordinal within a merge pass. A single
`Uint32Array` tracks the current collection, using the ordered
pending list to reset visited words afterward. At 69 scopes the
isolated merge rule improved 23.6%, and default validation improved
19.0% with 9.3% fewer sampled heap bytes. The existing response-key
and comparison maps preserve ordered semantic data.

A single number handles the 9-scope fixture, but would need a fallback
above 32 scopes and delivered no clear additional gain there.
`bigint` handled both widths but improved the wide merge only 0.6%
while allocating 10.0% more sampled heap bytes. Its shift and update
operations create values as the mask grows. Keep the typed bitmap.
Tie-breaker: performance across domain sizes.
[Bitmap measures](../docs/support/breadth-trial-measurements.md#field-merge-visitation).

### Schema frame reuse at scale

The frame reuse trial retained one frame per active AST depth for default
rules. Configured visitors kept distinct frames because caller code can
hold them beyond the callback. The initial 768×1 catalog screen gained
7.5%. In a follow-up with two processes per build in ABBA order and
three 380 ms laps per process, that workload returned to noise.

| Scaled pipeline | Control ops/s | Reused frames ops/s |
|---|---:|---:|
| catalog 768×1 | 209.6 (186.7–226.1) | 210.6 (198.2–213.5) |
| fragment fan-out 1,024 | 254.5 (252.5–261.5) | 239.4 (194.2–243.6) |
| wide document 8,192 | 146.7 (143.7–150.0) | 135.3 (133.0–145.5) |

Keep the existing context frames. The allocation reduction requires
resetting every reused slot, and the largest validation-heavy pipelines
lost 5.9–7.7% by median. Performance decided.

### Internal checks

The field merger classifies a spread edge once when collecting fragment
calls and tests a field's optional selection once before resolving its
child scope. Unresolved spread targets and invalid or missing schema
positions still matter because validation visits documents with errors.
Single occurrences and lists, scope visitation, pair memoization and
exclusivity represent distinct merge states. Keep the checks for those
states and for literal, variable, directive and placement semantics.

Context entry and exit hooks and an installed reference recorder have
required hook types. Public rule factories still filter node kinds on
generic walks. Default routes preserve reporting order, and custom hooks,
feature gates, optional lookups and error limits retain their independent
behavior. Correctness determines these boundaries.

The per-edge typed cardinality trial lowered the wide median from
48,090 to 43,710 ops/s and deep validation from 38,971 to 35,709 in
the mixed benchmark sweep. A packed two-bit cardinality table largely
recovered the validation medians in a dedicated sweep. Invalid
selections still moved from 44,797 to 43,557, and overlapping fragments
from 13,618 to 13,489. These ranges overlap. Keep the existing
`Array.isArray` and null checks at the generic child selection
boundary. The compact trial had no clear win and would duplicate
the generic walk's dispatch metadata.

### Further default scheduling trials

The default walk already visits the executable AST once. The fusion
trial combines two field-entry hooks whose diagnostics are mutually
exclusive. A missing field reports existence, while a known field can
report selection shape. Configured visitors keep the independently
selectable rules. The cursor trial reads the already resolved argument
input position on the default path. Fragment arguments still require a
name check if a declared variable has an invalid type.

The fragment-closure trial shares an ordered closure when operations
enter the same fragment through a single spread. Every operation still
checks its own variables and their usages, and cycles retain their
diagnostic order. The 64-operation shared graph spent 29.2% of sampled
CPU in usage iteration and 13.9% computing reachability on the
baseline.

Cheaper rules may avoid work at their original schedule position.
Moving a rule's diagnostics earlier can change the bounded error
prefix. With both a response-key conflict and an unused fragment,
moving the unused-fragment check before field merging changes the
only error at `maxErrors: 1` and reverses both errors at cap 2 or
without a cap. Correctness rules out that ordering.

The serial 205 ms screen ran three laps in each of two fresh processes
per build. Closure sharing alone reduced the shared-fragment median
from 757.7 (748.2–772.9) to 729.7 (715.2–737.1) ops/s. It avoided
rebuilding the closure but still iterated each fragment's usage
list separately on each rule pass. Reject that version. Moving the
unused-fragment rule earlier changed the overlapping-fragment rate
from 13,095 (12,823–13,281) to 13,834 (13,405–13,909) ops/s,
but it failed the diagnostic-prefix comparison. Reject that order.

The 320 ms follow-up used the same Node version and two fresh processes
per build. Each process ran three laps. Rates are median ops/s and
observed ranges.

| Trial and workload | Baseline | Trial |
|---|---:|---:|
| Fused field hooks, wide validation | 48,714 (47,966–49,969) | 54,010 (52,809–55,862) |
| Fused field hooks, deep validation | 38,894 (35,585–39,471) | 43,654 (42,919–44,006) |
| Fused field hooks, catalog 12×24 pipeline | 5,800 (5,698–5,838) | 5,515 (5,229–5,881) |
| Fused field hooks, catalog 72×48 pipeline | 636.9 (630.1–648.5) | 603.8 (552.8–646.8) |
| Shared cursor, directives and input objects | 9,350 (9,222–9,445) | 9,619 (9,480–9,683) |
| Shared cursor, variables across fragments | 12,013 (11,837–12,095) | 12,324 (11,945–12,615) |
| Shared flattened usages, 64 operations and fragments | 767.9 (758.1–780.7) | 1,320.9 (1,188.2–1,338.4) |

Reject that separate-hook fusion. Its isolated gains reproduced but the catalog pipeline
medians fell on both the screen and the follow-up. Their follow-up
ranges overlap, so the result does not establish a net pipeline gain.
Keep the cursor reuse. The argument-heavy validation gain reproduced,
and the pipeline control ranges overlap.

Keep the flattened usage lists for ordinary documents with multiple
operations. Build the ordered list once per entry fragment when an
operation has exactly one resolved spread and no variable uses in
its own selection or directives. An operation that has its own usages keeps them
ahead of the fragment closure. Each operation still checks usage
positions against its own variable definitions. Configured rules
and documents using fragment arguments keep the existing scope
handling. The same diagnostic prefix holds at every error limit on
the cyclic regression. Correctness determines these boundaries and
performance determines when to share.

The unused-fragment rule iterates the existing closure directly. Its
membership checks only concern fragments, so it does not need the
generator that prepends the operation to a shared closure. Variable
usage checks still visit the operation's uses before the shared
fragment uses. Correctness decides usage order. Performance decides
to avoid the generator and its megamorphic iterator loads.

The V8 trace across the scaled documents still shows polymorphic schema
frame loads and megamorphic AST kind loads in the generic walk. There
were five package bailouts during the first 425 warmed iterations and
none in the second 425. The 320 ms profiles put `visitAll` at 19.6%
of wide validation, 29.6% of depth-heavy validation, and 20.5% of
overlapping-fragment validation. The shared-closure change removes an
iterator shape at document exit without changing walk state. On the
64-operation shared-fragment fixture, each affected iterator load
logged 2,470 receiver maps before and one after. Validation frames
used two to four fast maps, with a monomorphic cursor load and packed
traversal arrays. The configured visitor trace and diagnostic prefixes
matched all 384 differential comparisons.

The built validation repeat used two fresh ABBA processes per revision
and three 240 ms laps per process. The shared-fragment fixture improved
from 1,272 (1,150–1,331) to 1,461 (1,394–1,484) ops/s, up 14.8%.
Variables across fragments went from 11,399 to 12,046, wide from
43,862 to 45,891, and deep from 35,237 to 37,823, with overlapping
ranges on all three. The scaled fan-out pipeline moved from 244.1 to
244.5 and catalog 768×1 from 266.7 to 251.4, also within the observed
ranges. The corresponding GraphQL.js control fell 3.6% on catalog.
Keep direct iteration for the repeated shared-fragment gain.

The final repeat alternated three built revisions per workload in
fresh processes, using three 205 ms laps per process and reversing the
revision order. A prior long sweep had background CPU contention,
and the same-process comparison was sensitive to which build ran first.

| Workload | Renamed baseline ops/s | Final ops/s |
|---|---:|---:|
| Operations sharing fragments | 770.2 (757.0–783.2) | 1,388.6 (1,317.9–1,426.0) |
| Directives and input objects | 9,364 (8,985–9,859) | 9,959 (9,700–10,138) |
| Wide validation | 49,302 (45,397–50,383) | 48,225 (47,118–49,135) |
| Catalog validation, all flags off | 109,038 (106,970–111,667) | 107,672 (106,635–109,047) |
| Catalog validation, all flags on | 108,830 (102,763–110,153) | 108,548 (107,540–108,945) |

The validation-only revision measured 1,386.3 ops/s on the shared
graph and 9,789.6 on directives and input objects. The wide and
profile-control ranges overlap. All three builds passed the exact
validation diagnostic preflight across default and configured rules.

### Active links for configured composition

Public visitation and configured rules use a per-walk chain of
active callbacks. The walker detaches an entry that breaks and
temporarily holds an entry that skips. At the end of a skipped
subtree, restore its suspended entries in registration order.
Each call still borrows the path for the duration of the hook.
Default validation retains its kind-indexed schedule.

React's linked hook state suggests following active state directly
rather than checking every slot at every node. The state stays
with each walk because visitor callbacks can call `visit` or
`validate` themselves and can throw. The Graphcache-style module
current pointer is safe only for a synchronous section without
callback re-entry. Public composition has no such boundary.

Compare built entry points after checking the same callbacks and
paths as independent walks. In mirrored runs with three 200 ms
configured-rule laps and three 230 ms visitor laps per process,
the configured deep case measured 10,154 (10,052–10,232) →
10,660 (10,338–10,745) ops/s and overlapping fragments measured
4,765 (4,656–4,793) → 4,978 (4,863–5,023). In the 32-rule
walk that gradually breaks callbacks, throughput rose from 4,668
(4,608–4,748) to 9,224 (9,073–9,387). With no breaks it rose
from 2,424 (2,382–2,468) to 2,812 (2,702–2,840).
The single-visitor ranges overlap at 790,549 → 779,785 ops/s.
Keep the links. Correctness decides state ownership and callback
order. Performance decides to avoid walking absent entries.

The combined repeat showed a single-rule cost when it still
allocated a link, at 808,703 → 773,639 ops/s with separated
ranges. Keep a direct walker for one visitor, including a
one-rule composition. It needs no suspension or active list.
The focused repeat measured 802,954 (776,131–819,352) for the
baseline, 766,589 (745,813–775,325) when it allocated a link,
and 913,536 (833,951–932,673) for direct visitation. The
32-rule shrinking traversal measured 4,744 → 9,589 with
both paths present. The direct path preserves borrowed paths
and the same early subtree and traversal exits.

The literal validator also reads the finalized schema's OneOf
marker instead of scanning directives. See
[the stripped-profile comparison](0017-feature-profiles.guide.md#oneof-and-incremental-delivery-stripped-controls).

## Verification and completion

Kit `validate` with zero failures outside `unspecified` vectors, each
`unspecified` reading recorded here; a gqqql spec showing composed results
equal independent per-rule results (LLP 0012); spec examples and
counter-examples of §5 pass.

The pinned kit passes all 3,357 graded validation vectors. The composition
model covers independent Skip and Break behavior in a bounded shared walk.
Repository tests check both chapter examples and isolated verdicts for
examples the kit omits because they also break a second rule.

### Per-rule cost on fresh documents

Profile the existing 8,192-field, 1,024-fragment fan-out, mixed-192 and
10-row tree fixtures with the [validation probe](../bench/validation-rules.mjs).
Parse a distinct operation name before each sample on a warm schema.
Time validation alone using the engine's default rules. Use Node
22.23.5 on the Apple M3 Ultra, the `ce3e0e7` built artifacts and GraphQL.js
17.1.0. Run native, shim and GraphQL.js in fresh processes, then reverse
the order. Use three 280 ms laps and two lap durations of warmup per
process. Keep the uninstrumented aggregate results as the latency
comparison.

Time each rule factory, enter and leave hook separately in the probe.
Charge nested hooked work to its innermost hook. A stock rule also pays
for its unwrapped helper walks. Probe timings include callback
observation cost, especially the shim's broad visitor dispatch.
Use the counts to distinguish a hot callback from one invoked frequently.
The times in the rule tables are the median of the two per-process
means. Use raw latency for judging changes.

Count traversal and hooks in a separate pass. A main visit counts one
entry per AST node. Per-rule calls count entry plus exit hooks, excluding
factory work, which the timings and allocation include. Native names
and type references are represented differently from stock AST nodes,
so compare supplementary work within each engine as well as the totals.
The uniqueness gate column gives the number of selections presented to
the gate, including the first two slots it can handle without a set.

Sample allocation separately with V8 HeapProfiler at a 4 KiB interval,
including collected objects, with Maglev and TurboFan inlining disabled.
Attribute sampled allocation under validation to the closest rule source
frame. Validation infrastructure includes stacks without a recognized
rule frame, such as traversal machinery and rule orchestration. Stock
TypeInfo outside a rule is in that infrastructure bucket. Exclude parsing
from the budget. Sampled estimates include the iterator costs under
these V8 settings. In particular, a zero rounded cell can mean no sample.
In the per-rule tables, each cell gives **µs / KiB / calls** per validation.
The four valid documents produce empty diagnostics on every arm.

```sh
pnpm run build
pnpm --filter ./bench exec node validation-rules.mjs native fanout1024 count
pnpm --filter ./bench exec node validation-rules.mjs stock fanout1024 time
pnpm --filter ./bench exec node --no-turbo-inlining --no-maglev-inlining validation-rules.mjs shim wide8192 alloc
```

#### Measurements

| Fixture | Build | Raw µs (range) | Probe µs (range) | KiB | Main visits | Supplemental AST work |
| --- | --- | ---: | ---: | ---: | ---: | --- |
| 8,192 fields | Native | 2,382.61 (2,330.66–2,544.24) | 5,872.05 (5,784.76–5,967.94) | 2,131.5 | 8,195 | 1 gate set (8,192 selections), 0 merge selections |
| 8,192 fields | Shim | 4,129.16 (4,010.62–4,223.10) | 20,892.97 (20,755.57–21,299.35) | 5,092.4 | 8,195 | 0 gate sets (0 selections), 8,192 merge selections |
| 8,192 fields | GraphQL.js | 14,499.22 (14,034.80–15,581.28) | 21,070.31 (20,984.69–21,345.73) | 13,897.7 | 24,580 | 1 variable walk / 24,579 nodes, 1 spread walk / 8,192 selections, 8,192 merge selections |
| Fan-out 1,024 | Native | 2,442.98 (2,398.17–2,488.41) | 4,420.65 (4,395.82–4,509.66) | 6,775.9 | 5,158 | 0 gate sets (0 selections), 3,089 merge selections |
| Fan-out 1,024 | Shim | 3,662.02 (3,627.34–3,688.88) | 14,355.72 (14,230.61–14,455.65) | 7,186.4 | 5,158 | 0 gate sets (0 selections), 3,089 merge selections |
| Fan-out 1,024 | GraphQL.js | 20,715.84 (20,567.08–20,918.53) | 25,048.21 (24,917.32–25,547.34) | 26,819.3 | 12,363 | 1,026 variable walks / 12,362 nodes, 1,026 spread walks / 3,089 selections, 3,089 merge selections |
| Mixed 192 | Native | 485.24 (480.43–489.67) | 966.91 (954.27–982.78) | 770.8 | 2,502 | 1 gate set (192 selections), 0 merge selections |
| Mixed 192 | Shim | 1,182.08 (1,174.32–1,188.15) | 6,295.67 (6,229.99–6,518.04) | 978.6 | 2,502 | 0 gate sets (0 selections), 192 merge selections |
| Mixed 192 | GraphQL.js | 2,293.21 (2,277.83–2,318.66) | 3,401.79 (3,379.70–3,656.48) | 2,105.1 | 4,522 | 1 variable walk / 3,556 nodes, 1 spread walk / 192 selections, 192 merge selections |
| Fresh 10-row tree | Native | 3.20 (3.16–3.37) | 9.97 (9.89–10.23) | 11.9 | 6 | 2 gate sets (2 selections), 0 merge selections |
| Fresh 10-row tree | Shim | 6.26 (6.15–6.73) | 25.26 (25.02–25.40) | 16.8 | 6 | 0 gate sets (0 selections), 2 merge selections |
| Fresh 10-row tree | GraphQL.js | 47.07 (46.62–50.55) | 55.47 (55.15–55.92) | 149.6 | 10 | 1 variable walk / 9 nodes, 1 spread walk / 2 selections, 0 merge selections |

##### Native rule breakdown

| Rule | 8,192 fields | Fan-out 1,024 | Mixed 192 | Fresh 10-row tree |
| --- | ---: | ---: | ---: | ---: |
| `@type context` | 1,040.82 / 1,091.8 / 16,390 | 694.48 / 1,515.7 / 10,316 | 251.79 / 311.5 / 5,004 | 0.89 / 3.5 / 12 |
| `executableDefinitions` | 0.19 / 0.3 / 1 | 10.03 / 0.2 / 1 | 0.17 / 0.2 / 1 | 0.17 / 0.2 / 1 |
| `operationTypeExistence` | 0.18 / 0.1 / 1 | 0.23 / 0.1 / 1 | 0.16 / 0.1 / 1 | 0.18 / 0.1 / 1 |
| `operationNameUniqueness` | 0.26 / 0.3 / 1 | 0.34 / 0.3 / 1 | 0.22 / 0.2 / 1 | 0.12 / 0.3 / 1 |
| `loneAnonymousOperation` | 0.26 / 0.4 / 1 | 7.03 / 0.4 / 1 | 0.19 / 0.4 / 1 | 0.10 / 0.4 / 1 |
| `singleRootField` | 0.15 / 0.1 / 1 | 0.19 / 0.2 / 1 | 0.13 / 0.1 / 1 | 0.07 / 0.1 / 1 |
| `fieldSelections` | 317.48 / 0.1 / 8,192 | 41.42 / 0.0 / 1,041 | 7.68 / 0.1 / 192 | 0.15 / 0.1 / 2 |
| `fieldSelectionMerging` | 450.01 / 317.3 / 2 | 535.51 / 3,323.9 / 1 | 8.86 / 8.9 / 2 | 0.19 / 0.3 / 3 |
| `leafFieldSelections` | 588.63 / 0.1 / 8,192 | 78.10 / 0.1 / 1,041 | 15.00 / 0.2 / 192 | 0.23 / 0.1 / 2 |
| `argumentNames` | 0.05 / 0.1 / 0 | 0.06 / 0.1 / 0 | 18.78 / 0.1 / 672 | 0.03 / 0.1 / 0 |
| `argumentUniqueness` | 261.93 / 0.3 / 8,192 | 100.76 / 0.2 / 3,089 | 26.66 / 28.4 / 192 | 0.11 / 0.1 / 2 |
| `requiredArguments` | 345.67 / 714.5 / 8,192 | 200.36 / 265.1 / 3,089 | 22.81 / 109.7 / 192 | 0.24 / 0.3 / 2 |
| `fragmentNameUniqueness` | 0.07 / 0.3 / 0 | 69.53 / 77.8 / 1,025 | 0.05 / 0.2 / 0 | 0.04 / 0.3 / 0 |
| `fragmentSpreadTypeExistence` | 0.05 / 0.2 / 0 | 122.26 / 721.0 / 1,025 | 0.04 / 0.1 / 0 | 0.03 / 0.1 / 0 |
| `fragmentsOnCompositeTypes` | 0.05 / 0.1 / 0 | 52.30 / 0.2 / 1,025 | 0.04 / 0.1 / 0 | 0.03 / 0.1 / 0 |
| `fragmentsMustBeUsed` | 1.40 / 1.0 / 1 | 174.06 / 203.1 / 1 | 0.68 / 1.2 / 1 | 0.32 / 1.1 / 1 |
| `fragmentSpreadTargetDefined` | 0.05 / 0.1 / 0 | 84.74 / 0.2 / 2,048 | 0.05 / 0.1 / 0 | 0.02 / 0.1 / 0 |
| `fragmentSpreadsMustNotFormCycles` | 0.23 / 0.0 / 1 | 131.11 / 249.0 / 1 | 0.19 / 0.3 / 1 | 0.09 / 0.2 / 1 |
| `fragmentSpreadIsPossible` | 0.05 / 0.2 / 0 | 178.70 / 0.4 / 2,048 | 0.04 / 0.1 / 0 | 0.11 / 0.1 / 0 |
| `valuesOfCorrectType` | 0.04 / 0.1 / 0 | 0.07 / 0.1 / 0 | 55.41 / 26.6 / 672 | 0.03 / 0.1 / 0 |
| `inputObjectFieldNames` | 0.05 / 0.0 / 0 | 0.06 / 0.1 / 0 | 0.04 / 0.1 / 0 | 0.03 / 0.1 / 0 |
| `inputObjectFieldUniqueness` | 0.05 / 0.2 / 0 | 0.06 / 0.2 / 0 | 0.04 / 0.1 / 0 | 0.03 / 0.1 / 0 |
| `inputObjectRequiredFields` | 0.05 / 0.1 / 0 | 0.06 / 0.1 / 0 | 0.52 / 0.2 / 0 | 0.03 / 0.1 / 0 |
| `directivesAreDefined` | 0.05 / 0.1 / 0 | 0.05 / 0.2 / 0 | 0.05 / 0.2 / 0 | 0.05 / 0.1 / 0 |
| `directivesAreInValidLocations` | 0.05 / 0.1 / 0 | 0.06 / 0.1 / 0 | 0.04 / 0.1 / 0 | 0.03 / 0.1 / 0 |
| `directivesAreUniquePerLocation` | 232.85 / 0.1 / 8,193 | 141.04 / 0.2 / 4,115 | 12.14 / 0.2 / 386 | 0.16 / 0.1 / 3 |
| `variableUniqueness` | 0.16 / 0.2 / 1 | 30.85 / 0.1 / 1,026 | 8.11 / 9.0 / 1 | 0.08 / 0.1 / 1 |
| `variablesAreInputTypes` | 0.05 / 0.1 / 0 | 0.04 / 0.2 / 0 | 30.73 / 137.2 / 193 | 0.03 / 0.1 / 0 |
| `allVariableUsesDefined` | 0.40 / 0.4 / 1 | 5.61 / 0.4 / 1 | 26.12 / 26.9 / 1 | 0.11 / 0.2 / 1 |
| `allVariablesUsed` | 0.30 / 0.2 / 1 | 4.35 / 0.3 / 1 | 20.01 / 34.0 / 1 | 0.10 / 0.2 / 1 |
| `allVariableUsagesAreAllowed` | 0.22 / 0.2 / 1 | 4.38 / 0.3 / 1 | 37.32 / 43.4 / 1 | 0.10 / 0.2 / 1 |
| `@usage recorder` | 0.00 / 0.2 / 0 | 179.50 / 391.7 / 2,048 | 24.69 / 28.0 / 384 | 0.00 / 0.1 / 0 |
| `@validation infrastructure` | 0.00 / 2.4 / 0 | 0.00 / 23.4 / 0 | 0.00 / 2.3 / 0 | 0.00 / 2.2 / 0 |

##### Shim rule breakdown

| Rule | 8,192 fields | Fan-out 1,024 | Mixed 192 | Fresh 10-row tree |
| --- | ---: | ---: | ---: | ---: |
| `@type context` | 1,051.37 / 1,095.5 / 16,390 | 725.72 / 1,524.8 / 10,316 | 245.15 / 311.8 / 5,004 | 1.06 / 3.5 / 12 |
| `executableDefinitions` | 211.10 / 0.3 / 8,195 | 142.17 / 0.2 / 5,158 | 65.95 / 0.2 / 2,502 | 0.22 / 0.2 / 6 |
| `operationTypeExistence` | 261.14 / 0.1 / 8,195 | 173.99 / 0.1 / 5,158 | 85.95 / 0.2 / 2,502 | 0.30 / 0.1 / 6 |
| `operationNameUniqueness` | 263.80 / 0.3 / 8,195 | 170.48 / 0.1 / 5,158 | 85.39 / 0.2 / 2,502 | 0.33 / 0.3 / 6 |
| `loneAnonymousOperation` | 265.43 / 0.6 / 8,195 | 174.54 / 0.4 / 5,158 | 88.57 / 0.4 / 2,502 | 0.26 / 0.4 / 6 |
| `singleRootField` | 256.48 / 0.2 / 8,195 | 169.20 / 0.1 / 5,158 | 83.44 / 0.1 / 2,502 | 0.28 / 0.1 / 6 |
| `fieldSelections` | 392.14 / 0.1 / 8,195 | 188.76 / 0.2 / 5,158 | 90.47 / 0.1 / 2,502 | 0.34 / 0.1 / 6 |
| `fieldSelectionMerging` | 944.38 / 2,822.0 / 8,195 | 595.02 / 3,143.8 / 5,158 | 84.97 / 70.9 / 2,502 | 0.74 / 2.6 / 6 |
| `leafFieldSelections` | 619.76 / 0.0 / 8,195 | 233.05 / 0.1 / 5,158 | 99.41 / 0.2 / 2,502 | 0.41 / 0.1 / 6 |
| `argumentNames` | 249.22 / 0.1 / 8,195 | 150.80 / 0.2 / 5,158 | 106.17 / 0.2 / 2,502 | 0.26 / 0.1 / 6 |
| `argumentUniqueness` | 324.01 / 0.1 / 8,195 | 236.80 / 0.2 / 5,158 | 120.81 / 28.5 / 2,502 | 0.30 / 0.1 / 6 |
| `requiredArguments` | 395.99 / 707.7 / 8,195 | 335.33 / 258.8 / 5,158 | 110.49 / 111.9 / 2,502 | 0.31 / 0.3 / 6 |
| `fragmentNameUniqueness` | 259.75 / 0.3 / 8,195 | 234.87 / 78.2 / 5,158 | 83.25 / 0.2 / 2,502 | 0.27 / 0.3 / 6 |
| `fragmentSpreadTypeExistence` | 257.91 / 0.1 / 8,195 | 261.20 / 717.1 / 5,158 | 88.08 / 0.1 / 2,502 | 0.32 / 0.1 / 6 |
| `fragmentsOnCompositeTypes` | 257.23 / 0.1 / 8,195 | 205.65 / 0.2 / 5,158 | 89.77 / 0.2 / 2,502 | 0.27 / 0.1 / 6 |
| `fragmentsMustBeUsed` | 263.38 / 0.9 / 8,195 | 323.17 / 183.3 / 5,158 | 83.09 / 1.1 / 2,502 | 0.56 / 1.1 / 6 |
| `fragmentSpreadTargetDefined` | 260.76 / 0.2 / 8,195 | 210.14 / 0.2 / 5,158 | 82.67 / 0.2 / 2,502 | 0.28 / 0.1 / 6 |
| `fragmentSpreadsMustNotFormCycles` | 265.59 / 455.3 / 8,195 | 326.23 / 856.2 / 5,158 | 90.35 / 139.1 / 2,502 | 0.28 / 0.4 / 6 |
| `fragmentSpreadIsPossible` | 260.35 / 0.1 / 8,195 | 311.65 / 0.1 / 5,158 | 93.05 / 0.1 / 2,502 | 0.27 / 0.1 / 6 |
| `valuesOfCorrectType` | 260.48 / 0.1 / 8,195 | 171.21 / 0.2 / 5,158 | 129.75 / 26.9 / 2,502 | 0.29 / 0.1 / 6 |
| `inputObjectFieldUniqueness` | 259.63 / 0.2 / 8,195 | 171.93 / 0.1 / 5,158 | 84.07 / 0.1 / 2,502 | 0.28 / 0.1 / 6 |
| `directivesAreDefined` | 259.12 / 0.0 / 8,195 | 164.81 / 0.2 / 5,158 | 81.92 / 0.2 / 2,502 | 0.28 / 0.1 / 6 |
| `directivesAreUniquePerLocation` | 271.40 / 0.3 / 8,195 | 208.44 / 0.1 / 5,158 | 89.65 / 0.2 / 2,502 | 0.33 / 0.2 / 6 |
| `variableUniqueness` | 259.81 / 0.2 / 8,195 | 191.72 / 0.1 / 5,158 | 95.29 / 9.1 / 2,502 | 0.27 / 0.1 / 6 |
| `variablesAreInputTypes` | 263.72 / 0.2 / 8,195 | 169.50 / 0.1 / 5,158 | 111.01 / 136.0 / 2,502 | 0.26 / 0.1 / 6 |
| `allVariableUsesDefined` | 263.21 / 0.4 / 8,195 | 176.06 / 0.2 / 5,158 | 113.04 / 27.6 / 2,502 | 0.36 / 0.2 / 6 |
| `allVariablesUsed` | 211.05 / 0.2 / 8,195 | 140.33 / 0.3 / 5,158 | 86.41 / 33.8 / 2,502 | 0.31 / 0.2 / 6 |
| `allVariableUsagesAreAllowed` | 209.13 / 0.2 / 8,195 | 137.94 / 0.4 / 5,158 | 99.56 / 43.2 / 2,502 | 0.25 / 0.2 / 6 |
| `directivesAreInValidLocations` | 264.03 / 0.1 / 8,195 | 160.25 / 0.1 / 5,158 | 83.16 / 0.2 / 2,502 | 0.27 / 0.1 / 6 |
| `inputObjectFieldNames` | 259.26 / 0.2 / 8,195 | 167.72 / 0.1 / 5,158 | 81.82 / 0.1 / 2,502 | 0.27 / 0.1 / 6 |
| `inputObjectRequiredFields` | 284.15 / 0.3 / 8,195 | 164.52 / 0.2 / 5,158 | 80.35 / 0.2 / 2,502 | 0.35 / 0.1 / 6 |
| `@usage recorder` | 226.84 / 0.1 / 8,195 | 291.97 / 386.8 / 5,158 | 96.07 / 28.2 / 2,502 | 0.23 / 0.1 / 6 |
| `visitSpecifiedRules` | 0.00 / 0.0 / 0 | 0.00 / 0.0 / 0 | 0.00 / 0.0 / 0 | 0.00 / 0.0 / 0 |
| `@validation infrastructure` | 0.00 / 5.7 / 0 | 0.00 / 33.1 / 0 | 0.00 / 7.3 / 0 | 0.00 / 4.5 / 0 |

##### GraphQL.js rule breakdown

| Rule | 8,192 fields | Fan-out 1,024 | Mixed 192 | Fresh 10-row tree |
| --- | ---: | ---: | ---: | ---: |
| `@type context` | 1,781.42 / 0.0 / 49,160 | 1,015.17 / 0.0 / 24,726 | 337.75 / 0.0 / 9,044 | 0.78 / 0.0 / 20 |
| `ExecutableDefinitionsRule` | 0.51 / 0.3 / 1 | 5.29 / 0.0 / 1 | 0.23 / 0.2 / 1 | 0.10 / 0.1 / 1 |
| `KnownOperationTypesRule` | 0.37 / 0.4 / 1 | 0.47 / 0.2 / 1 | 0.17 / 0.2 / 1 | 0.09 / 0.1 / 1 |
| `UniqueOperationNamesRule` | 0.43 / 0.7 / 1 | 30.47 / 0.4 / 1,026 | 0.21 / 0.5 / 1 | 0.15 / 0.4 / 1 |
| `LoneAnonymousOperationRule` | 0.42 / 0.3 / 2 | 9.76 / 0.4 / 2 | 0.26 / 0.5 / 2 | 0.16 / 0.4 / 2 |
| `SingleFieldSubscriptionsRule` | 0.22 / 0.4 / 1 | 0.22 / 0.4 / 1 | 0.12 / 0.3 / 1 | 0.09 / 0.2 / 1 |
| `KnownTypeNamesRule` | 0.27 / 0.4 / 0 | 48.25 / 0.2 / 1,025 | 7.44 / 0.2 / 193 | 0.04 / 0.1 / 0 |
| `FragmentsOnCompositeTypesRule` | 0.09 / 0.4 / 0 | 47.43 / 0.4 / 1,025 | 0.04 / 0.2 / 0 | 0.03 / 0.2 / 0 |
| `VariablesAreInputTypesRule` | 0.11 / 0.3 / 0 | 0.18 / 0.0 / 0 | 11.44 / 7.5 / 193 | 0.03 / 0.1 / 0 |
| `ScalarLeafsRule` | 391.29 / 0.1 / 8,192 | 59.35 / 0.0 / 1,041 | 9.66 / 0.1 / 192 | 0.18 / 0.1 / 2 |
| `FieldsOnCorrectTypeRule` | 202.35 / 0.1 / 8,192 | 32.55 / 0.0 / 1,041 | 4.93 / 0.1 / 192 | 0.12 / 0.1 / 2 |
| `UniqueFragmentNamesRule` | 0.29 / 1.2 / 1 | 103.85 / 110.0 / 1,026 | 0.13 / 0.3 / 1 | 0.09 / 0.4 / 1 |
| `KnownFragmentNamesRule` | 0.07 / 0.1 / 0 | 88.02 / 0.2 / 2,048 | 0.04 / 0.1 / 0 | 0.03 / 0.1 / 0 |
| `NoUnusedFragmentsRule` | 2.48 / 1.2 / 2 | 224.08 / 270.8 / 1,027 | 0.88 / 1.4 / 2 | 0.26 / 1.4 / 2 |
| `PossibleFragmentSpreadsRule` | 0.11 / 0.1 / 0 | 127.09 / 0.4 / 2,048 | 0.05 / 0.2 / 0 | 0.03 / 0.2 / 0 |
| `NoFragmentCyclesRule` | 0.40 / 0.5 / 1 | 294.98 / 185.6 / 1,026 | 0.20 / 0.7 / 1 | 0.11 / 0.6 / 1 |
| `UniqueVariableNamesRule` | 0.59 / 0.5 / 1 | 0.71 / 0.4 / 1 | 11.19 / 36.1 / 1 | 0.11 / 0.4 / 1 |
| `NoUndefinedVariablesRule` | 4,049.54 / 5,198.4 / 1 | 4,247.47 / 11,030.3 / 1 | 604.77 / 858.3 / 1 | 3.57 / 10.8 / 1 |
| `NoUnusedVariablesRule` | 0.59 / 0.7 / 1 | 92.53 / 342.0 / 1,026 | 12.48 / 9.0 / 1 | 0.11 / 0.4 / 1 |
| `KnownDirectivesRule` | 1.66 / 1.9 / 0 | 6.15 / 2.0 / 0 | 0.80 / 2.2 / 0 | 0.35 / 1.7 / 0 |
| `UniqueDirectivesPerLocationRule` | 766.55 / 2.0 / 24,580 | 438.08 / 0.6 / 12,363 | 143.79 / 1.9 / 4,522 | 0.46 / 1.1 / 10 |
| `DeferStreamDirectiveOnRootFieldRule` | 0.61 / 0.3 / 1 | 0.96 / 0.2 / 1 | 0.22 / 0.3 / 1 | 0.12 / 0.3 / 1 |
| `DeferStreamDirectiveOnValidOperationsRule` | 0.32 / 0.1 / 1 | 0.45 / 0.2 / 1 | 0.18 / 0.3 / 1 | 0.11 / 0.3 / 1 |
| `DeferStreamDirectiveLabelRule` | 0.11 / 0.9 / 0 | 0.15 / 0.6 / 0 | 0.06 / 0.2 / 0 | 0.04 / 0.3 / 0 |
| `StreamDirectiveOnListFieldRule` | 0.07 / 0.1 / 0 | 0.20 / 0.0 / 0 | 0.05 / 0.1 / 0 | 0.03 / 0.1 / 0 |
| `KnownArgumentNamesRule` | 1.58 / 2.4 / 0 | 3.65 / 2.0 / 0 | 19.71 / 2.8 / 672 | 0.29 / 2.4 / 0 |
| `UniqueArgumentNamesRule` | 406.32 / 2,177.7 / 8,192 | 59.36 / 265.3 / 1,041 | 34.67 / 123.6 / 192 | 0.14 / 0.7 / 2 |
| `ValuesOfCorrectTypeRule` | 0.19 / 0.7 / 0 | 0.40 / 0.2 / 0 | 50.75 / 91.8 / 480 | 0.05 / 0.6 / 0 |
| `ProvidedRequiredArgumentsRule` | 205.26 / 4.5 / 8,192 | 265.00 / 626.9 / 3,089 | 25.36 / 74.0 / 192 | 0.44 / 3.3 / 2 |
| `VariablesInAllowedPositionRule` | 1.16 / 0.1 / 2 | 1.45 / 0.2 / 2 | 33.80 / 28.9 / 2 | 0.16 / 0.4 / 2 |
| `OverlappingFieldsCanBeMergedRule` | 779.33 / 3,088.0 / 1 | 11,163.42 / 11,805.6 / 3,092 | 24.69 / 74.5 / 1 | 0.19 / 1.4 / 2 |
| `UniqueInputFieldNamesRule` | 0.19 / 0.4 / 0 | 6.97 / 0.4 / 0 | 0.11 / 0.7 / 0 | 0.05 / 0.5 / 0 |
| `MaxIntrospectionDepthRule` | 238.04 / 0.4 / 8,192 | 32.59 / 0.6 / 1,041 | 5.70 / 0.6 / 192 | 0.13 / 0.6 / 2 |
| `@validation infrastructure` | 0.00 / 3,412.0 / 0 | 0.00 / 2,172.6 / 0 | 0.00 / 787.1 / 0 | 0.00 / 119.6 / 0 |

#### Passes, overlap and shared facts

- Keep the single main traversal. The native default and the shim each
  walk authored nodes once for the main rules. The native schedule calls
  only kind-matched hooks. The shim groups its configured rules in their
  authored order, but each hook tests its node kind. On 8,192 fields,
  the native field-merging rule takes the response-key uniqueness gate.
  The shim runs full merge collection and repeats all 8,192 field
  lookups. Sampled merge allocation is about 317 KiB native and 2,822
  KiB shim. Replacing the configured merge path with the default gate
  would also require preserving configured rule ordering and diagnostics.
- Account for supplemental walks when comparing against GraphQL.js.
  Stock rules share one main visitor. On fan-out the variable rules
  share cached usage lists, but the first rule that requests them
  walks 1,026 definitions again, totaling 12,362 node visits. The
  separate spread index scans those selections before following the
  graph. Native records 2,048 spreads in its existing walk and reuses
  the resulting graph at document exit. Variables on mixed-192 are
  recorded during that same walk and the three checks consume the
  recorded positions in their existing reporting order.
- Keep fragment-pair and occurrence-pair counts distinct. The stock
  overlap approach enumerates pairs of spreads under the same selection
  set and records the applicable fragment/scope comparisons. The
  fan-out workload makes 97,792 requests for fragment-pair checks and
  records 33,280 new checks. The rest can exit on identity or memo
  checks. It also makes 1,024 fields-versus-fragment requests. Native
  groups fields by response key after expanding reachable scopes.
  It indexes 1,042 scopes and visits 3,089 authored selections, then
  expands 3,104 scopes and examines 3,072 spread edges. There are no
  colliding field pairs on this fixture. Keep the existing occurrence
  memo for workloads that do contain collisions. A large single
  colliding group can still require pairwise work.
- Remove duplicated schema work only where the same facts are already
  present. On 8,192 fields the native cursor looks up 8,192 definitions
  and the leaf rule unwraps and looks up their return types independently.
  Fan-out adds 1,041 more field lookups in merge indexing beyond the
  same 1,041 lookups in the cursor. The parser has no schema input.
  The executor's later plan resolves concrete type and field identities
  under execution-specific selection and variable semantics. Validation
  has to report on invalid documents and preserve authored order.
  Avoid using execution to supply those facts. Keep any trial's storage
  inside the validation call.

#### Call-local validation trials

The serial screens use fresh processes in ABBA order. Isolated
validation uses three 420 ms laps and an 840 ms warmup per process.
Native fresh pipelines use four 430 ms laps and an 860 ms warmup.
All pipeline pairs match the authored result hash.

Compare complete diagnostics before timing. Across the kit's 3,370
validation vectors, each trial matches the base byte for byte on native
default and standalone merge validation, native limits of one and two,
and shim default, one- and two-error validation including locations
and positions. The 405 focused validation, shim and differential
tests pass on each build. Validation uses the spec and the pinned kit
to define correctness. The stock rules serve as a performance comparison.

##### Linked spread scopes

Resolve named edges while indexing the merge graph and keep unresolved
names as distinct keys. Use the resolved scope identity on the existing
collection and memo paths. Keep order, duplicate-name handling and the
cycle bitmap. This saves repeated name lookups during expansion, but
still needs to visit the scopes and group their fields. The target
native fan-out validator moves from 2,404.47 to 2,437.15 µs per request
and its pipeline holds across the two orders. Retain the existing
string edges and expansion.

| Validation fixture | Base µs (range) | Linked scope µs (range) | Paired latency |
| --- | ---: | ---: | ---: |
| 8,192 fields · native | 2,427.23 (2,379.16–2,454.78) | 2,392.87 (2,351.03–2,445.83) | -3.4%, +0.9% |
| 8,192 fields · shim | 4,179.64 (4,168.58–4,240.99) | 4,219.48 (4,202.00–4,584.03) | +0.9%, +0.9% |
| Fan-out 1,024 · native | 2,404.47 (2,392.32–2,453.84) | 2,437.15 (2,411.25–2,468.31) | +0.3%, +1.5% |
| Fan-out 1,024 · shim | 3,619.21 (3,557.04–3,753.52) | 3,562.62 (3,557.34–3,644.87) | +0.1%, -1.3% |
| Mixed 192 · native | 491.73 (488.77–503.42) | 492.65 (483.99–501.71) | -1.0%, +0.9% |
| Mixed 192 · shim | 1,186.43 (1,169.55–1,231.02) | 1,180.45 (1,165.80–1,195.58) | -1.3%, +0.8% |
| 10-row tree · native | 3.29 (3.17–3.41) | 3.26 (3.19–3.30) | +2.1%, -3.1% |
| 10-row tree · shim | 6.28 (6.13–6.56) | 6.25 (6.19–6.33) | +1.8%, -2.4% |

| Fresh pipeline | Base ops/s (range) | Linked scope ops/s (range) | Paired throughput |
| --- | ---: | ---: | ---: |
| 8,192 fields · native pipeline | 189.65 (185.06–194.76) | 191.86 (188.36–193.52) | -0.3%, +2.1% |
| Fan-out 1,024 · native pipeline | 293.46 (284.67–300.73) | 293.27 (287.27–296.88) | -1.7%, +1.3% |
| Mixed 192 · native pipeline | 1,050.93 (1,027.83–1,068.93) | 1,045.74 (1,020.85–1,057.35) | -0.1%, -2.0% |
| 10-row tree · native pipeline | 144,336.34 (135,408.96–150,173.58) | 147,014.39 (136,408.99–149,743.41) | +2.3%, -0.8% |

##### Read the resolved cursor type in a scheduled rule

A separate default leaf hook can read the cursor output via a getter
and use the original named-type lookup when the cursor has no valid
output. This avoids a lookup per field on the 8,192-field document.
Reject the extra getter and factory dispatch. The isolated 10-row
validator slowed in both orders on native and shim. Reuse the cursor
output where the cursor selects the field.

| Validation fixture | Base µs (range) | Cursor reader µs (range) | Paired latency |
| --- | ---: | ---: | ---: |
| 8,192 fields · native | 2,379.57 (2,350.70–2,410.79) | 2,236.53 (2,157.83–2,361.81) | -4.6%, -8.2% |
| 8,192 fields · shim | 4,174.48 (4,104.77–4,207.82) | 4,110.23 (4,060.98–4,233.34) | -2.6%, -0.7% |
| Fan-out 1,024 · native | 2,453.60 (2,373.35–2,488.77) | 2,420.30 (2,369.84–2,452.16) | -1.9%, +0.3% |
| Fan-out 1,024 · shim | 3,598.68 (3,571.43–3,640.60) | 3,614.77 (3,584.78–3,649.88) | -0.3%, +1.1% |
| Mixed 192 · native | 494.64 (487.01–512.97) | 487.31 (480.74–496.00) | -2.7%, -0.9% |
| Mixed 192 · shim | 1,190.20 (1,166.04–1,215.23) | 1,181.91 (1,170.34–1,200.73) | +1.4%, -0.9% |
| 10-row tree · native | 3.47 (3.20–3.73) | 4.01 (3.61–4.32) | +20.0%, +11.6% |
| 10-row tree · shim | 6.35 (6.22–6.40) | 6.60 (6.56–6.69) | +4.2%, +3.6% |

| Fresh pipeline | Base ops/s (range) | Cursor reader ops/s (range) | Paired throughput |
| --- | ---: | ---: | ---: |
| 8,192 fields · native pipeline | 192.81 (187.46–193.36) | 196.59 (191.49–199.35) | +3.5%, +1.8% |
| Fan-out 1,024 · native pipeline | 293.36 (288.27–298.67) | 295.58 (292.26–302.17) | +2.1%, +0.1% |
| Mixed 192 · native pipeline | 1,044.59 (997.04–1,061.33) | 1,055.95 (1,030.02–1,068.93) | +2.4%, -0.2% |
| 10-row tree · native pipeline | 138,145.40 (111,115.83–151,851.80) | 136,999.46 (108,710.30–143,159.61) | -6.5%, +7.6% |

##### Field checks inside cursor entry

Run the two initial field checks in the default schema walk when it
resolves the field. This removes the two default factory entries and
the duplicate named-type lookup. A field still reports existence or
selection shape before argument and directive checks. Use the original
schema lookup when the cursor has no output type. Configured rules keep
their separate entry points and diagnostics. The first version shared
the whole leaf predicate with configured validation. It sped up native
8,192-field validation by 21.8% and 20.4%, with a 10-row validation gain
of 11.8% and 10.3%. It slowed isolated shim 8,192-field validation by
3.6% and 2.6%. Share error formatting and keep the configured leaf test
inline.

| Validation fixture | Base µs (range) | Cursor entry µs (range) | Paired latency |
| --- | ---: | ---: | ---: |
| 8,192 fields · native | 2,324.88 (2,286.30–2,371.90) | 1,859.92 (1,813.37–1,900.76) | -18.8%, -21.2% |
| 8,192 fields · shim | 4,183.87 (4,151.25–4,346.19) | 4,196.45 (4,154.09–4,420.43) | -1.9%, +3.0% |
| Fan-out 1,024 · native | 2,424.83 (2,396.49–2,438.50) | 2,410.29 (2,329.48–2,428.88) | -0.4%, -2.9% |
| Fan-out 1,024 · shim | 3,605.50 (3,564.31–3,666.04) | 3,555.54 (3,524.07–3,683.01) | -1.5%, -1.7% |
| Mixed 192 · native | 488.01 (480.88–514.01) | 476.37 (472.19–492.40) | -0.9%, -5.3% |
| Mixed 192 · shim | 1,179.97 (1,172.07–1,213.26) | 1,183.57 (1,169.00–1,194.57) | +0.2%, +0.6% |
| 10-row tree · native | 3.20 (3.17–3.26) | 3.01 (2.93–3.23) | -8.0%, -5.1% |
| 10-row tree · shim | 6.28 (6.25–6.52) | 6.22 (6.12–6.37) | -0.7%, -2.1% |

| Fresh pipeline | Base ops/s (range) | Cursor entry ops/s (range) | Paired throughput |
| --- | ---: | ---: | ---: |
| 8,192 fields · native pipeline | 189.75 (185.38–193.83) | 214.52 (206.65–216.16) | +12.5%, +13.4% |
| Fan-out 1,024 · native pipeline | 279.71 (247.99–299.10) | 264.52 (237.74–295.85) | -10.7%, -1.2% |
| Mixed 192 · native pipeline | 1,049.43 (1,021.66–1,069.08) | 1,064.29 (1,054.49–1,077.15) | +1.2%, +2.2% |
| 10-row tree · native pipeline | 145,677.71 (141,624.50–152,704.58) | 142,193.21 (114,024.84–154,150.85) | -4.7%, +1.6% |

The 8,192-field probe still records 8,195 main visits and 8,192
field definition lookups on the cursor-entry variant. The 8,192
leaf-rule unwraps disappear. Validation allocation samples are nearly
flat at 2,125.2 to 2,119.6 KiB per request under the no-inlining
profile. The time gain comes from sharing the resolved type and
removing separate rule dispatch.

##### Native performance gate

Run the 78 native pipeline fixtures hot and fresh in separate ABBA
processes with a 360 ms warmup and three 180 ms laps. All 624 workers
match the response hash of their counterpart. The wide and fan-out
fresh pipeline gains reproduce in both orders.

| Fresh pipeline | Base ops/s (range) | Cursor entry ops/s (range) | Paired throughput |
| --- | ---: | ---: | ---: |
| 10-row tree | 126,848.3 (93,848.6–137,746.3) | 149,993.3 (136,252.4–153,724.7) | +21.3%, +15.4% |
| Fan-out 1,024 | 291.9 (287.1–296.6) | 301.6 (296.9–305.5) | +3.2%, +2.6% |
| 8,192 fields | 188.7 (183.0–195.8) | 209.5 (206.9–214.6) | +9.3%, +14.0% |
| Mixed 192 | 969.7 (858.7–1,033.2) | 1,042.3 (984.7–1,064.1) | +13.3%, +0.7% |

Repeat the five flagged controls with a 750 ms warmup and five 375 ms
laps per process. All repeats have overlapping ranges. None reproduces
a loss beyond 2% in both orders.

| Document | Fixture | Base ops/s (range) | Cursor entry ops/s (range) | Paired throughput |
| --- | --- | ---: | ---: | ---: |
| hot | async tree 24×512 | 400.5 (383.1–407.1) | 393.3 (368.6–398.1) | -0.8%, -2.7% |
| hot | staged wide streams | 11,166.7 (10,798.4–11,221.7) | 11,097.0 (10,743.1–11,308.8) | -0.5%, +0.4% |
| fresh | catalog 768×1 | 318.5 (314.6–334.5) | 315.9 (301.6–318.1) | +0.2%, -4.1% |
| fresh | async flat 50000 | 51.6 (50.5–52.8) | 50.7 (47.0–52.0) | -2.9%, -0.6% |
| fresh | mixed flat 10000 | 520.9 (511.5–531.4) | 516.9 (486.1–526.8) | +0.4%, -4.3% |

##### Packed performance gate

Run the 30-row shim scoreboard and compare the measured build against
the base on all 22 packed controls. The shim passes every GraphQL.js
row, with a 1.32× pooled floor and a 1.27× floor by pair. The packed
comparison uses serial ABBA with two seconds of warmup and two measured
seconds per process. Repeat the five flagged rows with three seconds
of warmup and nine measured seconds per process. Report p99 in µs.

| Engine | Fixture | Request | Req/s base → cursor entry (ranges) | p99 base → cursor entry (ranges) | Paired throughput | Paired p99 |
| --- | --- | --- | ---: | ---: | ---: | ---: |
| shim | 50,000 defaults | hot | 180.7 (177.2–184.1) → 184.7 (183.8–185.7) | 45,263.0 (44,927.0–45,599.0) → 44,975.0 (44,639.0–45,311.0) | -0.2%, +4.8% | +0.9%, -2.1% |
| native | 50,000 callbacks | hot | 111.0 (110.8–111.1) → 111.0 (109.7–112.2) | 74,559.0 (74,111.0–75,007.0) → 74,815.0 (73,471.0–76,159.0) | +1.3%, -1.3% | -0.9%, +1.5% |
| shim | hello | cold | 26,708.4 (26,658.7–26,758.2) → 26,836.4 (26,774.2–26,898.7) | 5,183.0 (5,163.0–5,203.0) → 5,119.0 (5,107.0–5,131.0) | +0.1%, +0.9% | -0.6%, -1.8% |
| shim | 50,000 defaults | cold | 181.2 (181.0–181.4) → 181.1 (181.0–181.2) | 46,559.0 (46,463.0–46,655.0) → 46,223.0 (45,919.0–46,527.0) | -0.1%, +0.0% | -1.2%, -0.3% |
| shim | 50,000 callbacks | cold | 70.9 (69.0–72.8) → 73.8 (73.5–74.1) | 112,479.0 (104,895.0–120,063.0) → 103,775.0 (103,615.0–103,935.0) | +7.4%, +0.9% | -13.4%, -1.2% |

Keep the cursor-entry checks. The repeated packed controls hold
throughput and p99, the native gain reproduces, and the diagnostic
prefixes match. Reuse the schema cursor's existing output resolution
and retain the original validation pass and reference graph.
