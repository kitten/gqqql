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
Standalone and configured rules continue to read the executable document
at exit, when preceding custom hooks have run.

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

Reject fusion. Its isolated gains reproduced but the catalog pipeline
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
