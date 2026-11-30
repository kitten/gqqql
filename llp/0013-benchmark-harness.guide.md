# LLP 0013: Benchmark harness

**Type:** Guide\
**Status:** Active\
**Systems:** Bench\
**Related:** LLP 0001, LLP 0005, LLP 0009, LLP 0011, LLP 0015, LLP 0016


## Workloads

The [benchmark workspace](../bench/package.json) measures parser and printer
work, validation and coercion, warmed execution, fresh documents, incremental
delivery, subscriptions, and host transports. It includes practical small and
wide requests, deep and flat data, callbacks, batch and async work, and
custom scalars. LLP 0005 defines comparison and measurement requirements.

## Shim performance parity gate

Build the workspace, then run the packed shim scoreboard before a milestone
push (LLP 0001).

```sh
pnpm run build
pnpm --filter ./bench run bench:scoreboard /tmp/gqqql-scoreboard.json
```

[The gate](../bench/scoreboard-gate.mjs) compares the packed shim with
GraphQL.js 17.1 in independent, mirrored processes. Comparable hot and fresh
direct and HTTP rows require at least parity in both orders. It verifies
authored response hashes and independently audits the document cache.
Nested defer is included in the direct comparison.

## Timing boundaries

[Direct scoreboard](../bench/scoreboard-direct.mjs) hot execution reuses a
parsed and validated document. A hot JIT arm reuses its compiled operation.
Fresh runs use new source text and charge parse, validate and JIT compilation
where applicable. Direct timing excludes JSON serialization.

[Cold pipeline](../bench/cold-pipeline.mjs) includes parse, validate,
execution and serialization. Its instrumentation attributes stage costs.
[Cold startup](../bench/cold-start.mjs) measures a worker through first byte.
[Packed HTTP](../bench/scoreboard-http.mjs) measures throughput and p99
through the full host boundary, with explicit cache and feature checks.
Label latency reciprocals as rate equivalents when charts use them.

## Recording and profiling

Use Vitest for benchmark workloads and the workspace's built-package
drivers for stable recordings. The scripts in the
[benchmark manifest](../bench/package.json) expose recording, comparison,
CPU profiles, allocation and garbage-collection measurements. For a
runtime or build comparison, verify the resolved ESM and CommonJS artifacts,
run cases serially on the same host, compare both process orders and preserve
matching inputs and results. Retain reproducible workload code in the
workspace. Write generated timing, profiling and chart artifacts outside
the checkout.
