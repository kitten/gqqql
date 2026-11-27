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

Opt-in slots are later goals that users choose; the default path never needs
them. They are the JIT (LLP 0014) and trusted documents with document
identity (LLP 0015). The default caches key on the `Document` object
(`WeakMap`); identity-keyed caches belong to the LLP 0015 slot.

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
| Dev-only diagnostics | Behind `process.env.NODE_ENV !== 'production'` | below |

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
- dev-only diagnostics behind `process.env.NODE_ENV !== 'production'`, with
  numeric error codes;
- synchronous fast paths when values are already settled (graphql-breadth-js
  `ExecutionPromise`).

During the proof of concept, a technique that adds complexity is measured
once when it is introduced or questioned, not on every commit.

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
