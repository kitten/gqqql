# LLP 0013: Benchmark harness

**Type:** Guide\
**Status:** Active\
**Systems:** Bench\
**Related:** LLP 0001, LLP 0005, LLP 0009, LLP 0011, LLP 0015, LLP 0016

## Workloads

Keep a small maintained core in the [benchmark workspace](../bench/package.json):
parser/printer comparisons, synchronous/asynchronous and per-object/batch
execution, and the direct/HTTP GraphQL.js scoreboard. These cover fresh and
repeated text, small/wide operations, deep/flat data, callbacks, custom scalars
and staged delivery. Preserve authored output checks before timing. LLP 0005
sets the measurement requirements. Keep correctness corpora and negative
controls in `bench/differential/` under LLP 0004; packed consumer probes remain
under `bench/compat/` under LLP 0011. Neither is disposable timing scaffolding.

The core replaces overlapping tuning matrices, cold-start/stage attribution,
recording wrappers and bespoke profiler drivers. Use the maintained fixtures
for a new investigation rather than restoring a general matrix dispatcher.
Tie-breaker: maintainability after correctness and representative performance
coverage are preserved.

For response-record changes, measure Wide and both Flat 50,000 rows. Defaults
exercise projection; callbacks exercise breadth completion. Check prototypes
and descriptors separately from response hashes. Use `deep-narrow` for a
concrete callback chain and the tree-in-list row for broad/deep completion.

## Shim performance parity gate

Build the workspace, then run the packed shim scoreboard before a milestone
push (LLP 0001).

```sh
pnpm run build
scoreboard_dir=$(mktemp -d)
pnpm --filter ./bench run bench:scoreboard "$scoreboard_dir/gqqql-scoreboard.json"
```

[The gate](../bench/scoreboard-gate.mjs) compares the packed shim with
GraphQL.js 17.1 in independent, mirrored processes. Every hot/fresh direct and
HTTP row requires parity in both orders. It checks authored responses, equal
hashes and HTTP document-cache activity: 16 direct rows and 14 HTTP rows,
including nested defer in direct execution. Use default timings for the gate;
smoke timings do not establish parity.

Stage each HTTP arm at the same temporary path with default V8 heap settings.
Do not add quiet-host waits, CPU preflights or unrelated-CPU discards around
mirrored measurements or gate confirmations. Report uncertainty directly.

## Timing boundaries

[Direct scoreboard](../bench/scoreboard-direct.mjs) fresh rows charge parsing,
validation and execution for new text; JIT rows also charge compilation. Hot
rows reuse parsed/validated documents; native hot execution may reuse eligible
structural plans, while JIT hot execution reuses compiled operations. Ordinary
direct timing excludes serialization. Nested defer drains and normalizes
patches. Keep fresh and reused phases distinct.

[Packed HTTP](../bench/scoreboard-http.mjs) includes encoding and the host
boundary, reporting throughput and p99. Packed shim/stock use Mercurius's
parsed/validated document cache. Native HTTP uses the bounded FIFO and eligible
validation/plan reuse. Include native cached and uncached controls when
investigating FIFO costs; report the stock Mercurius JIT arm separately.
Use higher-is-better units; label `1000 / latencyMs` as an ops/s equivalent.

For recipe retention changes, compare unique source, a seeded pool larger
than 256 and repeated text warmed through admission; sample retained heap
before/after collection and admission (LLP 0009). Do not infer allocation
savings from constructor counts alone.

## Recording and profiling

`pnpm run bench` runs the short Vitest parser/printer/execution matrix.
`GQQQL_BENCH_FULL=1` selects longer samples. `bench:direct` exposes the built
scoreboard driver; for example:

```sh
pnpm --filter ./bench run bench:direct hello shim cold
pnpm --filter ./bench run bench:direct hello stock cold
```

Use independent process orders for recorded comparisons. Verify resolved ESM
and CommonJS artifacts and matching inputs/results; keep generated timing,
CPU/heap profiles and charts outside the checkout. Node's built-in CPU/heap
profilers can wrap the direct driver without a separate profiling framework.
Profile the emitted projector chunk rather than Vitest's source transform
when investigating projection or recipe module layout (LLP 0009).
