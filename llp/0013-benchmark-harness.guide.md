# LLP 0013: Benchmark harness

**Type:** Guide\
**Status:** Active\
**Systems:** Bench\
**Related:** LLP 0001, LLP 0005, LLP 0009, LLP 0011, LLP 0015, LLP 0016


## Workloads

Lead comparisons with fresh-query throughput. The [benchmark workspace](../bench/package.json)
measures parser and printer work, validation and coercion, execution, incremental
delivery, subscriptions, and host transports. It includes practical small and
wide requests, deep and flat data, callbacks, batch and async work, and
custom scalars. LLP 0005 defines comparison and measurement requirements.
For an external-suite comparison use the existing `node-graphql-benchmarks`
workloads without adding fixtures to that suite. Run that comparison separately
from the maintained in-repository benchmarks and parity gate.

For response-record allocation comparisons, measure Wide and both Flat 50,000
rows. The default-property row exercises projection and the callback row
exercises breadth completion. Check response prototypes and property
descriptors separately from the scoreboard's response hashes.

Use `deep-narrow` to measure request-local field collection through a chain
of concrete objects with callbacks. Vary selection width, directives and
repeated response keys when comparing collection costs. Warm direct runs reuse
the parsed document and exercise shared plans where eligible (LLP 0009).

Median direct fresh-query throughput on Apple M3 Ultra, in operations per
second. Each result uses four independent processes with four 425 ms
measurement windows per process. Fresh timing includes parsing, validation
and execution.

| Workload | Node 22.23.5 | Node 24.22.2 |
|---|---:|---:|
| Deep 18 | 41,110 | 42,477 |
| Wide | 31,336 | 29,298 |
| Multi-root | 81,030 | 82,841 |
| Flat 50,000 defaults | 702 | 799 |
| Flat 50,000 callbacks | 206 | 223 |

## Shim performance parity gate

Build the workspace, then run the packed shim scoreboard before a milestone
push (LLP 0001).

```sh
pnpm run build
scoreboard_dir=$(mktemp -d)
pnpm --filter ./bench run bench:scoreboard "$scoreboard_dir/gqqql-scoreboard.json"
```

[The gate](../bench/scoreboard-gate.mjs) compares the packed shim with
GraphQL.js 17.1 in independent, mirrored processes. Every hot and fresh
direct and HTTP row requires at least parity in both orders. The gate verifies
responses against authored fixtures, compares their hashes, and audits
the HTTP document cache. The matrix has 16 direct rows and 14 HTTP rows.
Nested defer runs in the direct comparison. Use the default timing for
the gate. Run on a quiet host. If contention invalidates a measurement,
repeat the mirrored runs on a quiet host and retain both results.
Stage each packed HTTP arm in the same temporary launch directory,
including cache audits. Compare both engines with the same absolute
pack location and default V8 heap settings.

## Timing boundaries

[Direct scoreboard](../bench/scoreboard-direct.mjs) fresh runs use new source
text and charge parsing, validation and any JIT compilation. Repeated-text
rows must identify which phases reuse work. Hot direct runs reuse a
parsed and validated document. Warm native direct execution also reuses
the eligible structural document plan. A hot JIT arm reuses its compiled
operation. Hot native HTTP uses the bounded parse FIFO, standard-validation
stamps, and eligible structural document plans. Packed shim and stock HTTP
use Mercurius's host cache for parsed and validated queries. Direct timing
excludes wire encoding for ordinary results.
The nested-defer driver drains the stream and normalizes patches.

[Cold pipeline](../bench/cold-pipeline.mjs) includes parse, validate,
execution and serialization. Its instrumentation attributes stage costs.
[Cold startup](../bench/cold-start.mjs) measures a worker through first byte.
[Packed HTTP](../bench/scoreboard-http.mjs) measures throughput and p99
through the full host boundary, with explicit cache and feature checks.
Report cache state for each engine and include native runner measurements
with its cache enabled and disabled. Report the stock Mercurius JIT arm
independently of ordinary GraphQL.js.
Use higher-is-better units in comparison charts. Convert latency in
milliseconds to `1000 / ms` and label it as an ops/s equivalent.

Measure FIFO overhead with unique source texts in both arms. Compare
the default FIFO with `parseCache: false` and time parsing, lookup, eviction,
insertion, freezing and validation stamps separately when profiling a miss.
Warm the default FIFO through promotion before timing repeated text
(LLP 0016). On the one-field fresh decoded workload, the default FIFO
measures 234,790 ops/s and `parseCache: false` measures 242,349 ops/s
(3.1% lower throughput with the FIFO). These medians use 14 windows of
400 ms per arm on Node 22.23.5.

Measure recipe reuse through the decoded runner with its default FIFO.
Compare unique source text, a seeded random pool larger than 256 entries,
and a repeated source warmed through recipe admission.
Sample retained heap after collection both before and after the recipe
admission step and at several points in the random stream (LLP 0009).

## Recording and profiling

For a short harness smoke run, run `pnpm run bench`. The default Vitest
matrix uses short samples unless `GQQQL_BENCH_FULL=1` is set.

Use Vitest for benchmark workloads and the workspace's built-package
drivers for stable recordings. The scripts in the
[benchmark manifest](../bench/package.json) expose recording, comparison,
CPU profiles, allocation and garbage-collection measurements. For a
runtime or build comparison, verify the resolved ESM and CommonJS artifacts,
run cases serially on the same host, compare both process orders and preserve
matching inputs and results. Apply the contention protocol around the
mirrored confirmation driver. The scoreboard does not sample host CPU
itself. For gate confirmations, sample unrelated
process CPU before and after each matched block and every 250 ms during
it. Wait before starting if an unrelated process reaches 80% of one
logical CPU or unrelated processes total 200%. Reject the entire block
on either threshold during or after sampling, retain the samples and
reason, and repeat all arms in the same order.
Profile the emitted projector chunk from the
built execution package when measuring projection. The source transform used
by tests does not reproduce the packed module layout (LLP 0009).
Measure default-property and callback-heavy workloads when changing the
emitted projector or recipe chunks. Retain reproducible workload code in
the workspace. Write generated timing, profiling and chart artifacts
outside the checkout. See
[prepared plan milestone measurements](../docs/support/prepared-plan-milestones.md)
for paired evidence behind the structural plan and scheduler choices.
