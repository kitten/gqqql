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
design. Use `graphql-jit` as a benchmark and study its output to identify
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

It is vital that gqqql takes graphql-query-rs's principles to heart for
performance, rather than graphql-js's abstractions (LLP 0000). Internal data
shapes come from graphql-query-rs: monomorphic AST nodes with plain-string
names, always-present lists and no positions; a schema pointer instead of
a type-info object; one composed validation pass; errors as data. They do not
come from graphql-js's utilities and object shapes. Only the shim builds
graphql-js shapes, and only where consumers need them. Any conversion cost
is measured as its own workload (LLP 0013) and is never hidden inside another
benchmark.

## Unnecessary work

LLP 0000's principle: compute derived data lazily, when it is used, and drop
redundant features entirely. Implement it cleanly, not as special cases.
Apply the following boundaries when changing a hot path:

| Work | Decision | Where |
|---|---|---|
| Parser error line/column | Computed when the error is reported, from the parser's offset and the source | LLP 0003, LLP 0006 |
| `locations` on validation and execution errors | Recover locations on source-backed custom literal errors. Ordinary errors use schema coordinates (Q38). | LLP 0003, LLP 0008, LLP 0009 |
| "Did you mean" suggestions | Dropped | LLP 0008 |
| Stack traces | Native records carry no stack field. Keep the thrown value as the resolver error cause. | LLP 0003 |
| `Location`, `Token`, `Source` objects; `NameNode` wrappers; node positions | Dropped; the AST carries no positions (Q38) | LLP 0003 |
| Response paths | Build paths on demand for errors and resolver metadata. Staged delivery also uses paths to announce and invalidate work. | LLP 0009 |
| Resolver metadata | Plain resolvers take three arguments. Rich resolvers receive a native field view. The shim exposes public metadata through lazy accessors. | LLP 0009, LLP 0011 |
| Errors under already-nulled positions | Never collected | LLP 0009 |
| Field plans for abstract selections | Select the field group for the concrete type resolved by the request. Build the group on first use when no recipe supplies it. | LLP 0009 |
| Schema validation | Cache default schema validation by schema identity | LLP 0007 |
| Validation and planning | The bounded runner parse cache carries successful standard validation on owned ASTs. Eligible repeated documents share fixed-inclusion field plans and eligible argument bindings. Coerced request values and dynamic planning stay request-local. | LLP 0008, LLP 0009, LLP 0016 |
| Shim views of graphql-js shapes | Lazy and only where a consumer reads them; full converter opt-in | LLP 0011 |
| Per-field instrumentation | Dropped; phase-level only | LLP 0016 |
| Deprecated graphql-js positional APIs | Dropped | LLP 0011 |

## Coding style for hot paths

From graphcache and graphql.web
([graphcache notes](../docs/support/references/graphcache.md)):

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

- Tool: `vitest bench`, in `bench/` and `*.bench.ts` files; GC and allocation
  measured separately with `node --expose-gc` runs.
- Baselines: graphql-js 16 and 17, graphql-jit, graphql-breadth-js, and
  graphql.web for parsing. Baselines are timed, never used as expected output.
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
