# LLP 0005: Performance and benchmarks

**Type:** Explainer\
**Status:** Active\
**Systems:** Performance, Bench\
**Related:** LLP 0000, LLP 0001, LLP 0009, LLP 0011, LLP 0013, LLP 0014, LLP 0015, LLP 0016

## Position

High performance is one of the two top goals and the second tie-breaker after
correctness (LLP 0000). Performance comes from data structures and
algorithms first: per-document precomputation, the schema pointer,
single-pass validation, breadth-first execution and allocation discipline.
Code generation is optional and never required for gqqql's default
performance (LLP 0014).

Trusted documents and document identity are opt-in (LLP 0015). Default
caches key on the `Document` object (`WeakMap`). Identity-keyed caches belong
to the trusted document slot. LLP 0014 records the rejection of the
projection and completion JIT after measurement.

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
Audit of the plans (2026-11-27):

| Work | Decision | Where |
|---|---|---|
| Parser error line/column | Computed when the error is reported, from the parser's offset and the source | LLP 0003, LLP 0006 |
| `locations` on validation and execution errors | Not produced; schema coordinates instead (Q38, a SHOULD-level departure) | LLP 0003, LLP 0008, LLP 0009 |
| Error message details (printed values, type names) | Rendered when the error is reported | LLP 0003, LLP 0008 |
| "Did you mean" suggestions | Dropped | LLP 0008 |
| Stack traces | None; error records are plain data, and a thrown resolver error is kept as the cause | LLP 0003 |
| `Location`, `Token`, `Source` objects; `NameNode` wrappers; node positions | Dropped; the AST carries no positions (Q38) | LLP 0003 |
| Response paths | Built only for errors or when a resolver asks | LLP 0009 |
| `info` objects | None natively; the shim builds them lazily | LLP 0009, LLP 0011 |
| Errors under already-nulled positions | Never collected | LLP 0009 |
| Field plans for abstract selections | Per resolved concrete type, on first use | LLP 0009 |
| Schema validation | Once per schema, not per request | LLP 0007 |
| Validation and planning | Once per (schema, document), cached by the runner or the host | LLP 0008, LLP 0016 |
| Shim views of graphql-js shapes | Lazy and only where a consumer reads them; full converter opt-in | LLP 0011 |
| Per-field instrumentation | Dropped; phase-level only | LLP 0016 |
| Deprecated graphql-js positional APIs | Dropped | LLP 0011 |
| Dev-only diagnostics | No debug stack or warning pipeline in the core | below |

New plans add rows here when they find work of either kind.

## Coding style for hot paths

From graphcache and graphql.web
([graphcache notes](../docs/support/references/graphcache.md)):

- indexed `for` loops and early returns; no intermediate arrays or closures
  per item;
- monomorphic object shapes, created once with all fields;
- explicit stacks and iterators instead of deep recursion where depth is
  input-controlled;
- module-level cursor state only in synchronous, non-reentrant code (parser);
- precompute per document and per schema once, cache in `WeakMap`s;
- `Map`/`Set` keyed by strings for lookups; shared frozen empty constants;
- synchronous fast paths when values are already settled (graphql-breadth-js
  `ExecutionPromise`).

During the proof of concept, a technique that adds complexity is measured
once when it is introduced or questioned, not on every commit.

### Graphcache and graphql-jit transfer inventory

The [reference pins](../docs/support/requirements.md#repository-references)
and [performance audit](../docs/support/performance-audit.md) identify the
original transfers. The remaining-technique review starts at `f26b42c`.

| Technique | Disposition at the baseline |
|---|---|
| Graphcache module-local current state | The synchronous lexer already uses it. [LLP 0006 design notes](0006-query-parser.guide.md#design-notes) cover the parser and point to the scanner trials. Configured validation can reenter through callbacks, and execution can overlap while a resolver retains its view. See [LLP 0008 active links](0008-validation.guide.md#active-links-for-configured-composition) and [LLP 0009 resolver views](0009-execution.guide.md#metadata-free-per-object-resolvers). |
| Explicit iterators and indexed loops | Execution collection uses an explicit selection stack. Indexed input slots are measured in [LLP 0009 field plans](0009-execution.guide.md#field-plans). The general parser stack and composed-validation heap stack were rejected in [LLP 0006 design notes](0006-query-parser.guide.md#design-notes) and [LLP 0008 design notes](0008-validation.guide.md#design-notes). An application array's iterator can be observable during list completion, as described in [LLP 0009 wide dispatch](0009-execution.guide.md#wide-response-dispatch). |
| Avoid intermediate arrays | Ordered singleton coercion produces the frozen result directly, as measured in [LLP 0009 field plans](0009-execution.guide.md#field-plans). Validation's singleton merge groups and shared spread-only groups are covered by [LLP 0008 merge visitation](0008-validation.guide.md#field-merge-scope-visitation) and the [merge measurements](../docs/support/interpreted-hotspots.md#validation-field-merging). |
| Monomorphic accessors and stable shapes | Native resolver views retain the shared getter descriptor after the accessor literal, placeholder and prototype-fork trials. [LLP 0009 resolver views](0009-execution.guide.md#metadata-free-per-object-resolvers) records both the measurements and the lifetime constraint. |
| String-keyed maps and sets | Applied to schema name indexes, fragment lookup and reachability, and response-key grouping. See [LLP 0007 schema model](0007-schema.guide.md#schema-model), [LLP 0008 traversal state](0008-validation.guide.md#traversal-state-inventory) and [LLP 0009 field plans](0009-execution.guide.md#field-plans). Graphcache's entity and field-key serialization serves its normalized client store. Execution already has response keys and uses identity where fragment scope or pending work distinguishes otherwise equal keys. |
| Deferred or batched work | Native lazy loaders and breadth groups already batch by loader and field. The [lazy-batch measurements](../docs/support/interpreted-hotspots.md#warm-per-object-execution) cover synchronous settlement and shared metadata. [LLP 0009 grouped settlement](0009-execution.guide.md#grouped-promise-settlement-at-scale) and [LLP 0010 continuation records](0010-incremental-delivery.guide.md#mutable-stage-continuation-records) cover rejected scheduling or state variants. The [loader compaction trial](0009-execution.guide.md#compacting-a-detached-loader-batch) tests a remaining allocation site. Graphcache's GC and persistence queues serve client cache retention and storage. |
| Per-document precomputation | Concrete layouts and named return types are planned once as needed. Eager directive indexes increased parse work in the [parser trials](../docs/support/parser-validation-performance.md#parser), linked from [LLP 0006 design notes](0006-query-parser.guide.md#design-notes). |
| Coercion plan as data and literal argument folding | Applied, with built-in and enum folding, request-dependent slots and lazy custom scalar hooks. [LLP 0009 field plans](0009-execution.guide.md#field-plans) includes the cold/warm comparisons and the rejected whole-map literal specialization. |
| Skip/include as plan predicates | Rejected after the cold regression measured in the [conditional predicate trial](../docs/support/execution-incremental-performance.md#conditional-predicates). [LLP 0009 field plans](0009-execution.guide.md#field-plans) retains literal/coerced-variable reads at collection and records the explicit-null behavior. |
| Null trimming as a post-pass | Inapplicable to the executor's live null boundaries. [LLP 0009 remaining breadth work](0009-execution.guide.md#remaining-breadth-work) records the abort and resolver-order constraint. [LLP 0010 delivery decisions](0010-incremental-delivery.guide.md#execution-and-validation-decisions) records the already-published boundary. [The physical-write-only trial](0009-execution.guide.md#finalizing-only-the-physical-null-write) also failed to show a repeatable win. |
| Plan-ordered JSON | Rejected under [LLP 0009 cached shape serialization](0009-execution.guide.md#cached-shape-serialization-at-scale). |
| Debug stacks and error construction | Core response errors are plain records and keep a resolver's original cause out of band. The GraphQL.js shim exposes an Error API to callers, including the original Error. See [LLP 0003 error records](0003-package-architecture.explainer.md#error-records) and [LLP 0011](0011-graphql-js-shim.guide.md). The diagnostic control below measures the existing plain-record path. |

### Stack capture in native diagnostics

Keep the native syntax and execution diagnostics as plain records
([source](../packages/errors/src/index.ts), LLP 0003). Parser
location formatting still runs when a client needs the response.
Application errors retain their original cause.

A Node 22.23.5 control constructed and formatted the same syntax
diagnostic through the built errors package. A separate process
for each arm used three 250 ms laps and reversed the arm order
on repeat. The response bytes were identical. The plain record
measured 20.09 million ops/s (19.24–21.47 million). An Error
with the same fields reached 0.84 million (0.81–0.87 million).
With V8 stack capture disabled for that process it reached 3.31
million (3.26–3.43 million). This isolates the shape of error
creation and formatting from parsing. Keep the existing records
without an executor stack-capture option. Performance decides.

### Non-kernel transfer follow-up

The baseline is `7819f7b` on Apple M3 Ultra, arm64 Darwin 27.0.0,
Node 22.23.5, with Low Power Mode off. Each comparison uses built
entry points in fresh processes in ABBA order. The first passes use
three 320 ms laps per process. The benchmark harness checks authored
results, or exact ASTs and syntax records for parser variants, before
timing. The ranges below are observed throughput ranges. Allocation
and GC samples come from separate 320 ms profiler windows. Earlier
measured rows in the inventory retain their decisions.

| Remaining transfer | Decision and evidence |
|---|---|
| Module-local cursor layout | Keep one fixed-shape record. The phase-isolated repeat gained 4.1% on kitchen sink and 7.5% on many small operations. [LLP 0006 cursor comparison](0006-query-parser.guide.md#module-local-cursor-and-shared-empty-lists). The parser remains synchronous with one module-owned cursor. |
| Shared frozen empties | Keep. The fresh-array control slowed introspection 12.3% and fragment fan-out 9.6%, and allocated 40.4% more bytes on wide 8,192. [LLP 0006 empty-list comparison](0006-query-parser.guide.md#module-local-cursor-and-shared-empty-lists). |
| String-keyed membership | Keep the native collector's `Set<string>`. Its null-prototype alternative was 10.7–11.7% slower on the two cold overlap cases. [LLP 0009 membership comparison](0009-execution.guide.md#fragment-visit-membership-storage). |
| Deferred and monomorphic shim schema metadata | Keep direct accessor descriptors for 28.9% faster cold concrete wrapping. Reject lazy abstract maps after a 4.1% warm lookup loss. [LLP 0011 schema-view measurements](0011-graphql-js-shim.guide.md#schema-view-construction). |
| Development-only warnings and numeric codes | The browser-safe core has no debug-warning or fresh-stack path to compile out. Syntax and execution error messages remain part of the response. The plain-record, stack-on and stack-off controls are [above](#stack-capture-in-native-diagnostics). |

**Kernel-blocked.** Per-type opcode programs for generated or
closure-built projection and completion, and GraphQL result building
that relies on the selected kernel's closed-subtree or column schedule,
wait for the A/B decision. [LLP 0009 Stage 0](0009-execution.guide.md#stage-0-reading-on-completion-order).
The ordinary completion contract still covers resolver observability,
cancellation and publication. The post-pass null-write and plan-ordered
JSON trials are already measured and do not wait on that decision.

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
- Separate cold (first call, including planning and caches) from warm.
- Separate synchronous and asynchronous resolvers, and per-object from batch
  resolvers.
- Report GC time and allocation alongside throughput.
- Report losing cases. graphql-breadth-js's author measured it slower than
  graphql-js on deep narrow trees; gqqql's suite keeps that shape.
- Upstream numbers in reference READMEs are not gqqql results until
  reproduced.
- Decided for the proof of concept: numbers are recorded when needed, not per
  commit. That holds as long as the correctness gates pass and each
  component is believed to reach high performance. Numbers are recorded when
  claiming a gain, choosing between designs, or when a gate looks off. A
  dedicated benchmark runner comes in the later phase. `vitest bench --run`
  is a smoke test only.

## Workloads

Defined in LLP 0013: parse, print, validate, coerce, execute (flat list, tree
in list, lazy batched field, deep narrow tree, introspection, few/many
resolvers, nested arrays), subscriptions, incremental delivery, shim
conversion, and end to end through gqqql's runner and through yoga with and
without the shim.

## Instrumentation

Decided: phase-level only (parse, validate, plan, execute, serialise). There
is no per-field or per-level hook in the executor. Tie-breaker: performance.
