# LLP 0005: Performance and benchmarks

**Type:** Explainer\
**Status:** Active\
**Systems:** Performance, Bench\
**Related:** LLP 0000, LLP 0001, LLP 0009, LLP 0011, LLP 0013, LLP 0015, LLP 0016


## Position

High performance is one of the two top goals and the second tie-breaker after
correctness (LLP 0000). Performance comes from data structures and
algorithms first: request-local precomputation, the schema pointer,
single-pass validation, breadth-first execution and allocation discipline.
The executor is an interpreter. Runtime code generation is outside the current
design. Use the direct scoreboard's `graphql-jit` arm and study its output to identify
interpreter costs that can be removed. Investigate interpreter costs with
measurements before proposing a change to that boundary.

Prioritise parsing, validation and execution. Measure in-process end-to-end
execution to decide whether a change improves the core. Passing applicable
correctness gates and every shim parity row remains required to ship
(LLP 0013). HTTP measurements help locate transport costs. The choice of
server framework is a benchmark boundary.

During the proof of concept, a measured performance gain can justify a public
API change. Agree the change with the maintainer and verify the affected
consumer boundary (LLP 0003, LLP 0011).

## Reviewing fast-path eligibility

For each condition that rules out reuse or specialisation, identify what
would go wrong without it. Check whether validation, operation selection
or recipe compilation already established the fact the fast path needs.
Prefer that evidence over a global setting or the presence of syntax
elsewhere in the document. Preserve document-wide checks, ownership
boundaries and retention limits.

Test both sides of the decision. For example, a configured validation
rule can have a cached pass or still need to run (LLP 0016). Verify which
work runs in each case and measure the cost of deciding on fresh and
repeated requests.

## Reuse and retention

Name the existing parent and the event that ends retention before adding
a lookup. Never introduce a cache keyed by arbitrary caller values, even
with weak keys. A readonly native document with an explicit standard pass
is an eligible structural plan owner for the duration of its identity
(LLP 0009). Bind scalar constants to an existing plan under its hook
environment. Only true, false and null have shared literal records (LLP 0003).

Review module maps, weak collections, captured literal tables and closure-captured
collections allocated in functions that return a function/object or assign a
closure in the [lint configuration](../.oxlintrc.json). Extract returned wrappers
to top-level helpers when walk-only collections should stay uncaptured, or list
exact sites for fixed tables, private identity metadata or reuse on a permitted
owner. Check the writes too. A listed map cannot accept foreign keys just because
its type permits them. Leave temporary lookup tables local to the operation.

Keep request values, executable state and dynamic schedules local to one
request or delivery. During registry startup, the pending verification owns
one callback per active cancellable wait (LLP 0015). Remove it on cancellation
and release the set when verification settles. Retained state is limited to schema-owned facts, the
runner's bounded parse FIFO or host cache (LLP 0016), successful checks on
admitted documents, the bounded document-keyed structural plan (LLP 0009)
and the shim’s schema/document-owned operation routing (LLP 0011).
Keep rule completion on the existing parser root or parser-owned shim view. Hold
schemas and rule functions weakly. Never retain a rule array, input values
or validation context as proof.
Schema ownership is weak where the plan requires it; document-keyed plans
expire with their keys. Shared bindings/defaults remain within that budget.

Charge retained source once in UTF-8 bytes. Keep the charge on the admitted
document and a running total on its FIFO. Do not retain a second encoding
or maintain a separate source index. The byte budget bounds retained source
text alone. Hosts own document eviction. Runners separately bound host recipe retention (LLP 0009).

Exact-source, profile and policy proof governs reuse from HTTP and host
caches ([LLP 0018](0018-runner-security.guide.md#reuse-proof)). Shim identity
and trusted source admission have separate owners (LLP 0011, LLP 0015).
Private projector and recipe chunk boundaries protect hot module contexts
and are specified in LLP 0009.

## Native shapes

Use LLP 0000's native shapes: monomorphic records, plain names,
always-present lists, no AST positions, a schema pointer, composed validation
and errors as data. Only the shim constructs graphql-js shapes. Measure each
conversion as its own workload (LLP 0013), never hidden in another benchmark.

## Unnecessary work

Check repeated linear searches on a stable collection when the lookup
depends on a loop or immediate array callback. Review growing accumulators
at both the search and append. Preserve first-match semantics and order.
A new index belongs to the operation or existing owner of the collection.
Use native schema membership helpers for possible types. Audit nested
`Map`/`Set` iterator loops, front-of-array queue mutations (`.shift()`,
`.unshift()`, `.splice(0, ...)`), `Object.keys`/`Object.values` and iterator
`.next()` lookups inside loops with `gqqql/no-collection-scan-in-loop`, and
audit every `O(implementers)` loop over `possibleTypes.get(...)`,
`getPossibleTypes(...)` or `possibleTypes(...)` in execution, shim and
validation sources with `gqqql/no-unlisted-possible-types-loop`. Keep
indeterminate receivers, indirect calls and pairwise algorithms under review
with work counters. Avoid imposing a complexity score or extracting hot loops
for lint.

Retain these bounded searches under exact audited keys. Schema discovery
and extension consider only query, mutation and subscription. Programmatic
conversion checks the five specified directives by identity. Both validation
completion paths consult the fixed snapshot of specified factories. Field
policy checks take at most three literal keys and security groups at most
five extra keys. [Bound fixtures](../verification/__tests__/scan-bounds.test.mjs)
verify those inventories and their caller contracts.

Apply LLP 0000's lazy-work principle and the governing package contracts:

- Compute syntax locations, response paths and resolver metadata on demand.
  Paths also identify staged announcements/invalidation. Native plain
  resolvers take three arguments; rich resolvers use field views; shim metadata
  uses lazy accessors (LLP 0003, LLP 0006, LLP 0009, LLP 0011).
- Use coordinates for validation diagnostics. Skip printing rejected
  literals when masking discards the diagnostic. Keep causes on native
  records and omit stacks.
  Omit suggestions, lexer/location/name wrappers and AST positions
  (LLP 0003, LLP 0008).
- Do not collect errors under already-null positions. Resolve abstract groups
  for the concrete type, constructing them on first use unless a recipe
  supplies them (LLP 0009).
- Cache default schema validation by owned graph identity (LLP 0007). Owned ASTs may retain
  completed static checks; eligible repeated documents share fixed
  plans/bindings. Request values and dynamic planning remain local
  (LLP 0008, LLP 0009, LLP 0016).
- Shim views are lazy; full conversion is opt-in. Omit deprecated positional
  APIs and per-field instrumentation (LLP 0011, LLP 0016).

Repeatedly spreading a growing accumulator copies prior entries on every
iteration. Build the result in a locally owned accumulator. Enforce this
with `oxc/no-accumulating-spread` across library source.

## Coding style for hot paths

- indexed `for` loops and early returns; no intermediate arrays or closures
  per item;
- monomorphic object shapes, created once with all fields;
- bound call-stack use independently of input-controlled depth;
- module-level cursor state only in synchronous, non-reentrant code (parser);
- `Map`/`Set` keyed by strings for lookups; shared readonly empty constants;
- synchronous fast paths when values are already settled.

Measure complexity added to hot paths when introducing it or reviewing its cost.
Keep specialisation gated by general schema and operation properties.
Measure the ordinary path as well as the eligible path. Use fresh documents
to price plan construction, including allocations for new closures. Assess
property-access specialisation at the actual V8 load and store sites. Moving
a megamorphic access into per-name closures still incurs the access cost.
Avoid building dictionaries for fixed-shape hot state. Use the response and
compatibility dictionary boundaries in LLP 0009 and LLP 0011.


## Measurement rules

- Tools: the maintained Vitest matrix and built-package scoreboard in LLP 0013.
  Measure GC/allocation separately with Node profiling and collection controls.
- Baselines: graphql-js 16 and 17 and graphql-jit for execution; graphql.web
  also participates in parsing/printing. Baselines are timed, never expected output.
- Before timing, check each implementation's output is stable across runs and
  gqqql's output matches its own expected results.
- Record Node version, CPU, OS, power settings and commit with every result.
  Compare only numbers from the same machine and session.
- Report median, p75 and p99 with sample counts, not a single mean.
- Distinguish process startup, fresh query text, and repeated query text.
- Separate synchronous and asynchronous resolvers, and per-object from batch
  resolvers.
- Report GC time and allocation alongside throughput.
- Report losing cases, including deep narrow trees as well as wide shapes.
- Upstream numbers in reference READMEs are not gqqql results until
  reproduced.
- Measure when claiming a gain, choosing a design, or investigating a gate
  failure. Keep workload code and reproduction commands in the repository.
  Store transient results and profiles outside the checkout.
- Keep a performance change when representative measurements support it.
  Record only the adopted design in its governing LLP (LLP 0002).
  Before discarding a reusable foundation after a flat
  isolated result, check other plausible bottlenecks and representative cases.


## Workloads

Use the maintained workloads and workspace-built comparison commands in
[LLP 0013](0013-benchmark-harness.guide.md#workloads).

## Instrumentation

Limit timing to parse, validate, plan, execute and serialize. Measure selection
once and charge schedule construction to execution. The optional operation
observer reads the selected definition directly without timing or another
traversal (LLP 0016). Allocate its payload only when enabled. Keep per-field
and per-level hooks out of the executor. Tie-breaker: performance.
