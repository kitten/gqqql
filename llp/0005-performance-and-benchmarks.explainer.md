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

## Reuse and retention

Bind a runner-owned AST's parser proof to exact source and the fixed
policy and parser profile. Require that proof before reusing the positive
standard-validation stamp or entering shared planning from HTTP. A host cache
entry with no matching proof prompts a bounded reparse (LLP 0018).

Keep per-document work inside one request or delivery except for the
runner's bounded parse FIFO, successful validation stamp, and private
document plan. Schema-level precomputation may retain schema-owned
facts. Keep executable request state, coerced request values and dynamic
schedules local. A shared plan can retain data-only field argument
bindings and pure schema defaults within its existing budget (LLP 0009).

The runner can retain parsed query text in its bounded FIFO or a host-supplied
parse cache whose owner controls eviction (LLP 0016). The FIFO removes parsing
noise on repeated-text benchmarks. A cached AST may carry its successful
standard-validation stamp for the exact schema and rules. Repeated stamp hits in
the default HTTP FIFO use the same bounded document-keyed structural plan
as eligible direct execution (LLP 0009 and LLP 0016). Hold the schema
weakly and let the plan expire with the document key. Shim
AST provenance serves public identity and trusted registration admits
source (LLP 0011, LLP 0015).

Keep hot projector bindings in the private ESM and CommonJS projector
chunk enforced by the execution build (LLP 0009). Growth in planning,
breadth execution or recipes does not add bindings to that context.
Keep recipe construction in its own chunk to protect the resolver callback
loop's module context as well.

## graphql-query-rs principles, not graphql-js shapes

Use LLP 0000's graphql-query-rs shapes: monomorphic records, plain names,
always-present lists, no AST positions, a schema pointer, composed validation
and errors as data. Only the shim constructs graphql-js shapes. Measure each
conversion as its own workload (LLP 0013), never hidden in another benchmark.

## Unnecessary work

Apply LLP 0000's lazy-work principle and the governing package contracts:

- Compute syntax locations, response paths and resolver metadata on demand.
  Paths also identify staged announcements/invalidation. Native plain
  resolvers take three arguments; rich resolvers use field views; shim metadata
  uses lazy accessors (LLP 0003, LLP 0006, LLP 0009, LLP 0011).
- Recover source-backed custom-literal locations only on error. Ordinary
  diagnostics use coordinates; native records omit stacks but retain causes.
  Omit suggestions, lexer/location/name wrappers and AST positions
  (LLP 0003, LLP 0008).
- Do not collect errors under already-null positions. Resolve abstract groups
  for the concrete type, constructing them on first use unless a recipe
  supplies them (LLP 0009).
- Cache default schema validation by identity (LLP 0007). Owned ASTs may retain
  successful standard validation; eligible repeated documents share fixed
  plans/bindings. Request values and dynamic planning remain local
  (LLP 0008, LLP 0009, LLP 0016).
- Shim views are lazy; full conversion is opt-in. Omit deprecated positional
  APIs and per-field instrumentation (LLP 0011, LLP 0016).

## Coding style for hot paths

From graphcache and graphql.web
([graphcache source](../docs/support/requirements.md#repository-references)):

- indexed `for` loops and early returns; no intermediate arrays or closures
  per item;
- monomorphic object shapes, created once with all fields;
- explicit stacks and iterators instead of deep recursion where depth is
  input-controlled;
- module-level cursor state only in synchronous, non-reentrant code (parser);
- `Map`/`Set` keyed by strings for lookups; shared frozen empty constants;
- synchronous fast paths when values are already settled (graphql-breadth-js
  `ExecutionPromise`).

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
- Report losing cases. graphql-breadth-js's author measured it slower than
  graphql-js on deep narrow trees; gqqql's suite keeps that shape.
- Upstream numbers in reference READMEs are not gqqql results until
  reproduced.
- Measure when claiming a gain, choosing a design, or investigating a gate
  failure. Keep workload code and reproduction commands in the repository.
  Store transient results and profiles outside the checkout.
- Keep a performance change when representative measurements support it.
  Record the adopted design in its governing LLP and rejected trials in the
  archive (LLP 0002). Before discarding a reusable foundation after a flat
  isolated result, check other plausible bottlenecks and representative cases.


## Workloads

Use the maintained workloads and packed comparison commands in
[LLP 0013](0013-benchmark-harness.guide.md#workloads).

## Instrumentation

Decided: phase-level only (parse, validate, plan, execute, serialise). There
is no per-field or per-level hook in the executor. Tie-breaker: performance.
