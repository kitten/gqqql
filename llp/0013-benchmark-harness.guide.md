# LLP 0013: Benchmark harness

**Type:** Guide\
**Status:** Draft\
**Systems:** Bench\
**Related:** LLP 0001, LLP 0005

## Intent and status

Draft. Build `bench/` under the rules of LLP 0005 with vitest bench. Starts
with LLP 0006 and grows with each package.

## Workloads

- Parse/print: kitchen-sink document, introspection query, large real-world
  operations, many small operations.
- Validate: same documents against a large schema, cold and warm.
- Coerce: variables with nested input objects, lists and OneOf.
- Execute, from graphql-breadth-js: flat list (N = 1…10 000), tree in list
  (depth × breadth), lazy batched field, deep narrow tree (depth 1…18).
  From graphql-jit: introspection, few resolvers, many resolvers, nested
  arrays. Each with synchronous, asynchronous, per-object and batch resolvers.
- Subscriptions: event throughput.
- Incremental: deferred fragment and streamed list payload throughput.
- End to end: gqqql's runner (LLP 0016), and yoga with gqqql through the shim
  (override), against yoga with graphql-js.
- Shim boundary: gqqql AST to `DocumentNode` and back, schema wrapping,
  `GraphQLError` and `info` construction; cold (first conversion) and warm
  (cached). Reported separately, so the cost of graphql-js shapes is visible.

## LLP 0006 parse and print

[The fixtures](../bench/workloads.ts) are authored in-repo and shared across
implementations. They cover executable grammar, a schema introspection query,
a dashboard operation with nested data and fragments, and a document with 32
small operations. This uses syntax common to the tested parsers. The draft
grammar is covered by the parser's conformance checks.

Compare gqqql with graphql.web and both installed graphql-js releases.
Parsing takes the same source string with locations disabled for baselines.
Printing takes the AST prepared by each implementation before timing.
Preflight checks compare each implementation's repeated outputs against
itself. For gqqql they also check the independently listed definition names
and verify that printing and reparsing preserves its AST.

Run `pnpm run bench` for a warm smoke test. The files run serially to avoid
competition for CPU between parse and print.

## Recording LLP 0006 results

Build the workspace packages first. The smoke test runs against source.
Recording uses the built package entry points in both Vitest and the
standalone Node runner, so gqqql and the baselines run without source
transforms. Run the same build procedure before each recording.

```sh
pnpm run build
pnpm --filter ./bench run bench:record local-session /tmp/before.json
pnpm --filter ./bench run bench:record local-session /tmp/after.json
pnpm --filter ./bench run bench:compare /tmp/before.json /tmp/after.json
```

Choose a new session label each time you set up a comparison. Keep the same
machine, power settings and Node configuration within a session. Power
settings come from `pmset -g` on macOS, or from `GQQQL_BENCH_POWER` when set.
The report contains the commit and checkout status, dependency declarations,
fixture digest, machine details, and per-case throughput, median, p75, p99,
and sample count.

[The GC runner](../bench/gc.mjs) uses a fixed warmup and iteration count for
each case. It forces a collection before measuring natural GC events and their
total duration. A separate pass uses V8 heap allocation sampling with
retention of samples for collected objects enabled. Sampled bytes cover
JavaScript heap allocations over the fixed iteration count and exclude native
allocations. Reported throughput comes from the unprofiled Vitest run.

[The comparison script](../bench/results.mjs) checks the session, machine
configuration, dependency declarations, fixture digest, GC settings and case
set. It reports deltas for every case, including regressions.
The [LLP 0006 snapshot](../docs/support/llp-0006-benchmarks.md) records the
first comparison across all four implementations.

## Steps

1. Baselines as devDependencies of `bench/` only.
2. One vitest bench file per workload; a GC runner with `--expose-gc`.
3. Result files with machine metadata; a script that compares two result files
   from the same machine.

## Verification and completion

Every workload runs as a smoke test (`vitest bench --run`). During the proof
of concept, numbers are recorded when needed (LLP 0005). A dedicated runner
produces committed baselines in the later phase.
