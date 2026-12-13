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
controls in `bench/differential/` under LLP 0004; workspace-built consumer probes remain
under `bench/compat/` under LLP 0011. Neither is disposable timing scaffolding.

The schema matrix measures construction from prepared SDL, shim introspection
and full or filtered validation over interface implementations with argument and
directive checks. The document validation matrix covers shared fragment tails
with and without variables, and default, full and partial configured rule lists.
Prepare schemas and documents outside those clocks. The runtime matrix covers
decoded, Fetch and WebSocket operations with repeated or rotating sources.
The parser/printer matrix includes multiline block values.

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

Build the workspace, then run the shim scoreboard before a milestone
push (LLP 0001).

```sh
pnpm run build
scoreboard_dir=$(mktemp -d)
pnpm --filter ./bench run parity "$scoreboard_dir/gqqql-scoreboard.json"
```

[The gate](../bench/scoreboard-gate.mjs) compares workspace-built direct and HTTP
execution with GraphQL.js 17.1 in independent, mirrored processes. Every hot/fresh direct and
HTTP row requires parity in both orders. It checks authored responses, equal
hashes and HTTP document-cache activity: 16 direct rows and 14 HTTP rows,
including nested defer in direct execution. Use default timings for the gate;
smoke timings do not establish parity.

Compatibility preparation accepts an explicit empty destination through
`--destination`; the gate supplies it directly instead of parsing diagnostic
output. The shared fixture staging helper owns the probe and HTTP driver assets.
Prepared directories remain available for investigation after a run. They install
external consumer dependencies with `graphql` linked to the built workspace shim
or the pinned stock package. The native runtime links to its built workspace
package; neither arm packs or installs gqqql tarballs. Build the workspace
first. Shared output serialization, equality and hashing helpers run only in
preflight/reporting; direct and HTTP timed loops stay independent.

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

[HTTP](../bench/scoreboard-http.mjs) includes encoding and the host
boundary, reporting throughput and p99. Workspace shim/stock use Mercurius's
parsed/validated document cache. Native HTTP uses the bounded FIFO and eligible
validation/plan reuse. Include native cached and uncached controls when
investigating FIFO costs; report the stock Mercurius JIT arm separately.
Use higher-is-better units; label `1000 / latencyMs` as an ops/s equivalent.
The synthetic deep-tree HTTP fixture sets its depth, list-depth and
self-reference limits to 64; ordinary runtime security defaults still apply
to every other fixture.

For recipe retention changes, compare unique source, a seeded pool larger
than 256 and repeated text warmed through admission; sample retained heap
before/after collection and admission (LLP 0009). Do not infer allocation
savings from constructor counts alone.

## Recording and profiling

`pnpm run bench` runs the short Vitest parser/printer/execution matrix.
`GQQQL_BENCH_FULL=1` selects longer samples. `direct` exposes the built
scoreboard driver; for example:

```sh
pnpm --filter ./bench run direct hello shim cold
pnpm --filter ./bench run direct hello stock cold
```

Use independent process orders for recorded comparisons. Verify resolved ESM
and CommonJS artifacts and matching inputs/results; keep generated timing,
CPU/heap profiles and charts outside the checkout. Node's built-in CPU/heap
profilers can wrap the direct driver without a separate profiling framework.
Profile the emitted projector chunk rather than Vitest's source transform
when investigating projection or recipe module layout (LLP 0009).

## Security policy comparisons

Compare baseline and policy builds using the same schema, inputs, Node runtime,
launch path, heap settings, warmup and timing windows. Measure decoded operations
first, then adapter and WebSocket end-to-end paths; verify rejection shapes on
both decoded and wire boundaries. [LLP 0018](0018-runner-security.guide.md#benchmark-and-release-checks)
owns the security corpus, budget probes and reuse transitions.

Use mirrored paired windows and report ops/s, CPU, allocation per request,
retained heap after GC and rejection latency including p99. Report arm medians,
paired 95% throughput intervals and paired reciprocal-rate latency differences;
apply the release gate per row under the existing measurement boundaries.
Compare policy arms within each block, with one group explicitly disabled per
control, including validator allocation/optimization for static admission.
Attribute costs with independent CPU/allocation profiles. Keep fresh text and
random pools separate. Match fixed-framing/chunked Node uploads: an infinite-body
Fetch control selects the platform reader and changes both reader and ceiling.
Fixed-framing Node POST and infinite-body controls use different framing proofs
even when they share a collector.

Isolate two clock reads, one deadline addition and one comparison when pricing
clock overhead, preserving the same monotonic millisecond domain as async expiry.
Do not remove samples merely because synchronous work never yields to timers.
