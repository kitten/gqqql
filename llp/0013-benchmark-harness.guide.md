# LLP 0013: Benchmark harness

**Type:** Guide\
**Status:** Draft\
**Systems:** Bench\
**Related:** LLP 0001, LLP 0005, LLP 0009, LLP 0011, LLP 0015, LLP 0016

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
- Mercurius over HTTP with stock GraphQL.js 17 and the packed shim.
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

## LLP 0009 execution, coercion and subscriptions

[The execution fixtures](../bench/execution-workloads.ts) adapt the published
[breadth](../docs/support/references/graphql-breadth.md) and
[JIT](../docs/support/references/graphql-jit.md) workload shapes.

| Shape | Cases |
|---|---|
| Flat list | 1, 10, 100, 1,000 and 10,000 objects |
| Tree in a list | Chain depths 1, 6 and 18 crossed with list widths 10 and 100 |
| Lazy list | 1,000 keys through one loader invocation |
| Deep narrow | Every depth from 1 to 18 |
| Introspection | Root type and article field metadata, including nested type wrappers, plus a feed with an explicit resolver |
| Few and many resolvers | The same article and feed query with two explicit resolvers or explicit resolvers on every selected field |
| Nested arrays | 25 articles with keyword lists and 25 badge objects per article |

The `breadth` matrix group adds 1,000 mixed concrete results through
both implicit and explicit abstract resolution, a 128-row field group
that nulls rows with pending siblings, and streamed object items that
reuse variable arguments across incremental stages. The fixtures check
authored result bytes or error paths and abort counts before timing.
The abstract cases also run on GraphQL.js 17.

Each shape has synchronous and asynchronous gqqql per-object and batch
cases. The asynchronous cases use immediately fulfilled promises. For the
lazy workload, the loader supplies the sync or async behavior. The
introspection fields use the executor's built-in resolution and the feed's
ID resolver supplies the four resolver variants. The graphql-js 16 and 17
and graphql-jit baselines run the per-object workloads with ordinary
resolvers. Lazy loading uses gqqql's native API. The published
`graphql-breadth@0.1.0` package declares `dist/index.js` as its entry point
and omits that file, so the matrix has no runnable published breadth baseline.

Every case checks two responses against independently authored expected data
and checks whether the response settles synchronously. Native preflight also
checks ordered serialization and verifies that the lazy loader receives all
keys once in their original order. Preflight and schema, document and resolver
setup run outside timed callbacks. Execution measures warm operations and
awaits asynchronous results, with validation and serialization outside the
measured phase. The warm graphql-jit case compiles during setup. The separate compile-and-
execute case compiles the same prepared schema and document on every
iteration and includes its first result. Preparation and validation
remain outside both timed callbacks.

[Variable coercion](../bench/coerce.bench.ts) measures a compiled plan and
compile-plus-coerce using nested objects, lists, singleton list coercion,
defaults and OneOf inputs. [Subscriptions](../bench/subscription.bench.ts)
opens and drains a fresh stream of 128 in-memory events per iteration. The
preflight checks the complete event sequence and payloads. Multiply iteration
throughput by 128 for events per second including stream setup.

Run these from the repository root after a frozen pnpm install.

```sh
pnpm run bench execution.bench.ts coerce.bench.ts subscription.bench.ts
pnpm run build
pnpm run bench execution.bench.ts coerce.bench.ts subscription.bench.ts --config bench/vitest.record.config.ts
```

The first command uses source and the last uses built exports. Both smoke
runs passed all 34 execution shapes and the coercion and subscription cases.
The smoke matrix uses a 1 ms warmup and 5 ms measurement window with minimum
counts of one warmup and three measured iterations. Set `GQQQL_BENCH_FULL=1`
for 250 ms warmup, 500 ms measurement and minimum counts of 16 warmup and 100
measured iterations. Use `-t` to measure selected case names and
`--outputJson` for the Vitest results. The LLP 0006 recorder and GC runner
cover parse and print. Use smoke runs to verify behavior and follow LLP 0005
for throughput comparisons.

## Execution and incremental delivery analysis

The [resolver metadata](../bench/execution-hot-path.bench.ts) and
[planning](../bench/execution-planning.bench.ts) benchmarks isolate property,
method, async and batch dispatch, resolver paths and signals, and conditional
abstract selection through fresh and reused plans. The
[incremental benchmark](../bench/incremental.bench.ts) checks stage counts
and backpressure before timing complete consumption, first payload plus
cancellation, and SSE and multipart encoding. Report latency for a full
operation or explicitly name the phase. A full-stream result can be
converted to payloads per second using the preflight's fixed count.

```sh
pnpm run build
GQQQL_BENCH_FULL=1 pnpm run bench execution-hot-path.bench.ts execution-planning.bench.ts incremental.bench.ts --config bench/vitest.record.config.ts
pnpm --filter ./bench run bench:gc execution-hot-path
pnpm --filter ./bench run bench:gc execution-planning
pnpm --filter ./bench run bench:gc incremental
```

The [introspection trial](../bench/introspection.bench.ts) isolates metadata
reads with and without data fields. Its allocation selector is
`introspection`.

[Paired measurements and decisions](../docs/support/execution-incremental-performance.md)

## Profile-guided core analysis

`bench:profile` records per-workload CPU self time and sampled heap
allocation using the built package exports. Optional raw Inspector
artifacts go to `GQQQL_PROFILE_RAW_DIR`. `bench:measure` runs the same
fixtures without inspector instrumentation, rotating baseline order and
recording throughput and latency percentiles. Both commands accept a
phase and an optional workload filter. Use the packed compatibility
harness with `GQQQL_BENCH_COMPAT_PROFILE` for Yoga with the shim.

[Second-pass profiles, comparisons and decisions](../docs/support/core-performance-second-pass.md)

The `feature-profiles` phase compares profiles on shared inputs and
paired staged-delivery fixtures. See [LLP 0017](0017-feature-profiles.guide.md#verification-commands)
for the baseline input and measurement results.

## Direct GraphQL pipeline

`bench:measure pipeline` measures fresh parses, validation, execution,
and serialized results without constructing Fetch or Node requests. It
checks exact emitted bytes against authored expected data. The same
fixtures measure GraphQL.js 17 with locations disabled and graphql.web
for parsing. Catalog documents vary the number of fragment spreads and
result rows independently.

```sh
pnpm --filter ./bench run bench:measure pipeline /tmp/pipeline.json
pnpm --filter ./bench run bench:pipeline-stages /tmp/pipeline-stages.json
```

Set `GQQQL_PLAIN_RESOLVERS=1` for the metadata-free variant of the native
pipeline. Compare it with the ordinary resolver fixture in a separate
process against the same build.


`bench:pipeline-stages` adds benchmark-only clocks to the built ESM
executor through a module load hook. It times variable coercion around
the compiled plan. Completion includes outermost general completion calls
and the direct primitive leaf write and coercion. It subtracts both measured
costs from execution time so the reported stages do not overlap.
Argument coercion, planning and dispatch are part of the remaining
execution stage. Use uninstrumented paired throughput for decisions.
See the [stage and trial measurements](../docs/support/direct-pipeline-performance.md).

### Scaled async execution

The `pipeline-async` phase awaits the complete direct pipeline on both
engines. The same per-object callbacks return promises for both selected
fields on flat 10,000 and 50,000, and for ids and children on tree 24×512.
The mixed flat 10,000 fixture resolves ids asynchronously and labels
synchronously. Both engines check exact bytes against the authored fixture
before sampling. The single-build process order below also applies here.

```sh
pnpm --filter ./bench run bench:measure pipeline-async /tmp/pipeline-async.json
```

## Wide response pipeline sweep

Run each built checkout in a separate Node process with the pinned
GraphQL.js 17 control. Each pipeline independently parses, validates,
executes and serializes. Both pipelines produce the authored bytes before
timing. Run baseline, candidate, candidate, baseline serially.

```sh
GQQQL_MEASURE_MS=310 pnpm --filter ./bench run bench:measure pipeline pipeline.json ' / (gqqql|graphql-js 17) pipeline$'
GQQQL_FEATURE_PROFILE_REFERENCE="$baseline" pnpm --filter ./bench run bench:measure feature-profiles profiles.json
```

A trial loaded both gqqql builds in one process. With both builds loaded,
even a filter that only timed the candidate and GraphQL.js reported
1,971 / 2,438 ops/s on flat 1,000. A candidate-only process measured
2,542 / 2,396 with the same build. Separate build processes keep that
loading effect out of the head-to-head comparison.

`GQQQL_FEATURE_PROFILE_REFERENCE` pairs corresponding profiles from
the two runtime builds, including all eight settings combinations,
actual fragment-argument pipelines, and staged-delivery workloads.
`GQQQL_PROFILE_BASELINE` remains available for the pre-profile API
comparison in LLP 0017.

### Serial head-to-head

Apple M3 Ultra, arm64 Darwin 27.0.0, Node 22.23.5, pinned GraphQL.js
17.1.0 and built ESM gqqql at `eccc5fa`. The callbacks use standard
resolver registration. Three serial processes each recorded three
interleaved 310 ms laps per candidate and reference. Two additional
processes timed `c518ff7` against the same reference, before and after
the primary candidate pair. Results are median ops/s with minimum and
maximum in parentheses.

| Pipeline | Baseline gqqql ops/s | Candidate gqqql ops/s | GraphQL.js 17 ops/s | Candidate lead |
|---|---:|---:|---:|---:|
| flat 1 | 120,042 (106,079–123,083) | 122,322 (121,844–124,697) | 16,682 (15,869–17,264) | +633.2% |
| flat 1000 | 1,890 (1,882–1,910) | 2,526 (2,292–2,619) | 2,368 (2,188–2,453) | +6.7% |
| deep narrow 18 | 19,561 (19,131–19,846) | 20,631 (18,127–20,841) | 7,506 (6,863–7,729) | +174.9% |
| few resolvers | 28,614 (26,709–28,866) | 29,495 (27,062–30,162) | 9,128 (8,813–9,363) | +223.1% |
| nested arrays | 2,200 (2,085–2,215) | 2,836 (2,775–2,880) | 2,615 (2,560–2,637) | +8.4% |
| catalog 12x24 | 3,401 (3,186–3,462) | 4,477 (4,212–4,501) | 2,358 (2,326–2,428) | +89.9% |
| catalog 72x48 | 337 (301–341) | 476 (459–481) | 284 (270–296) | +67.9% |
| catalog 192x1 | 845 (838–877) | 896 (872–940) | 551 (513–566) | +62.7% |

Each of the three candidate processes led GraphQL.js on all eight fixture
medians. All eight baseline gqqql medians improved.

### Wide-pipeline feature controls

Two serial processes recorded three 200 ms laps per baseline and
candidate profile from built package exports. Each pair uses the same
settings. The table gives baseline → candidate median ops/s and relative
change.

| Enabled features | Warm 1 row | Pipeline 1 row | Warm 250 rows | Pipeline 250 rows |
|---|---:|---:|---:|---:|
| default | 571,494 → 574,583 (+0.5%) | 46,664 → 48,233 (+3.4%) | 20,743 → 22,850 (+10.2%) | 10,375 → 13,147 (+26.7%) |
| all off | 561,239 → 562,041 (+0.1%) | 46,138 → 48,792 (+5.8%) | 20,801 → 22,594 (+8.6%) | 10,309 → 13,112 (+27.2%) |
| all on | 567,148 → 567,596 (+0.1%) | 46,622 → 47,178 (+1.2%) | 20,693 → 22,856 (+10.5%) | 10,260 → 12,977 (+26.5%) |
| fragment arguments only | 553,729 → 572,032 (+3.3%) | 46,803 → 47,978 (+2.5%) | 20,779 → 22,801 (+9.7%) | 10,326 → 13,213 (+28.0%) |
| incremental delivery only | 558,193 → 552,716 (-1.0%) | 47,066 → 48,113 (+2.2%) | 20,887 → 22,537 (+7.9%) | 10,260 → 13,114 (+27.8%) |
| fragment arguments and OneOf | 551,059 → 570,805 (+3.6%) | 46,923 → 47,976 (+2.2%) | 20,685 → 22,791 (+10.2%) | 10,309 → 12,983 (+25.9%) |
| OneOf and incremental delivery | 560,213 → 569,254 (+1.6%) | 46,882 → 47,114 (+0.5%) | 20,864 → 22,775 (+9.2%) | 10,326 → 13,102 (+26.9%) |
| fragment arguments and incremental delivery | 560,246 → 572,719 (+2.2%) | 45,704 → 47,598 (+4.1%) | 20,577 → 22,277 (+8.3%) | 10,250 → 12,803 (+24.9%) |

| Actual construct | Baseline ops/s | Candidate ops/s | Change |
|---|---:|---:|---:|
| fragment arguments pipeline 250, all on | 9,341 (9,212–10,087) | 12,130 (11,044–12,277) | +29.9% |
| fragment arguments pipeline 250, fragment arguments only | 9,894 (9,385–9,997) | 12,315 (11,803–12,445) | +24.5% |
| fragment arguments pipeline 250, fragment arguments and OneOf | 9,713 (8,841–9,889) | 12,441 (12,358–12,499) | +28.1% |
| fragment arguments pipeline 250, fragment arguments and incremental delivery | 9,732 (9,508–9,905) | 12,172 (11,987–12,519) | +25.1% |
| staged nested defers | 71,930 (70,358–73,679) | 96,414 (94,732–97,848) | +34.0% |
| staged overlapping defer | 147,801 (146,193–152,434) | 161,876 (159,301–165,757) | +9.5% |
| staged wide streams | 5,943 (5,667–6,011) | 5,998 (5,853–6,051) | +0.9% |
| staged sync stream | 9,400 (9,188–9,815) | 9,517 (9,313–9,658) | +1.3% |
| staged object stream | 16,254 (15,616–16,806) | 16,462 (16,075–16,801) | +1.3% |
| staged async stream | 8,177 (7,764–8,342) | 8,429 (7,829–8,492) | +3.1% |

The 1.0% lower warm single-row median for incremental delivery only had
overlapping baseline and candidate ranges. All other profile medians
improved. The staged controls also improved their medians.

The clean checkout passed the frozen install, package build, 1,961 tests,
type and repository checks, 222 spec cases, the strict kit, the trusted
runner, the TLA+ models, packed compatibility consumers and benchmark
smokes. The restored single-build harness passed the bench suite again
from that checkout.

## LLP 0016 Fetch runner

[The Fetch benchmark](../bench/runner.bench.ts) compares `createRunner` with
Yoga 6.1.1 using graphql-js 17.1.0. A small GET query calls a synchronous
resolver. A JSON POST selects a named operation with variables and an
asynchronous list resolver. Both handlers use the same SDL, resolver
functions, and Node Fetch and stream constructors. Yoga logging is disabled.
Each handler must return status 200, the negotiated
`application/graphql-response+json` media type, and the authored JSON result
twice before timing.

Handlers and schemas are created once. Warm measurements include construction
of a fresh request with prepared input, request parsing, GraphQL handling with
each implementation's default caches, response serialization, and fully
reading the response body as bytes. Setup, client-side JSON decoding, and
network I/O are outside the timed phase. Run the source smoke test, then build
and rerun with built package exports.

```sh
pnpm run bench runner.bench.ts
pnpm run build
pnpm run bench runner.bench.ts --config bench/vitest.record.config.ts
```

Set `GQQQL_BENCH_FULL=1` for the longer measurement window and use
`--outputJson` to save results.

The `http-json` measurement phase adds ordered wide-list responses at
32 and 1,024 rows. It checks exact response text before timing full
response consumption. See the
[schema cursor, printer and JSON trials](../docs/support/core-shape-trials.md).

### Built Node adapter

`pnpm --filter ./bench run bench:node-http node-http.json` measures
GET, POST, POST with Fetch context, a custom Fetch wrapper, subscriptions,
and multipart incremental delivery over a keep-alive loopback connection.
Preflights compare the complete response to the Fetch handler. Timed runs
consume the body and sampling records allocation separately.
[Direct Node measurements](../docs/support/node-direct.md)

### Built WebSocket adapter

`pnpm --filter ./bench run bench:websocket websocket.json` measures
queries and complete 16-event subscriptions over one loopback connection
per host send mode. The client checks exact acknowledgement, result and
completion frames. Hosts returning `void` and hosts returning the
`ws.send` completion promise are measured independently.
[Paired results](../docs/support/performance-continuation.md#websocket-result-writes)

### Dependency boundary and separate Yoga mode

The packed probe adapts GraphQL 17's initial-and-subsequent incremental
result into the single async iterable Yoga's encoder expects. Both the
reference and packed engines load their matching schema and JIT dependencies
from the same module system when exercising their respective workloads.

Only [bench devDependencies](../bench/package.json) provide `graphql-yoga`,
its `graphql` 17.1.0 peer, and the workspace dependency on `@gqqql/runner`.
Yoga constructs its schema through its own GraphQL dependency graph. The
runner receives a native schema from `@gqqql/schema-parser` and
`@gqqql/schema`. The runner and its dependencies have no Yoga or graphql-js
dependency for this benchmark. The ordinary comparison uses real graphql-js.

To record Yoga by itself with the ordinary install, run:

```sh
GQQQL_BENCH_YOGA_ONLY=1 pnpm run bench runner.bench.ts --config bench/vitest.record.config.ts
```

[The compatibility harness](../bench/compat/run.mjs) installs the published
Yoga, Envelop and Apollo pins in a temporary standalone pnpm project. Its
baseline uses graphql-js 17.1.0. Shim mode packs the built
`@gqqql/graphql-js` and its workspace runtime dependencies, then sets a
root pnpm override for `graphql` to the relative shim tarball. There is no
source alias. To probe a shim variant, pass the absolute path of its built
checkout as the optional second argument to shim mode.

```sh
pnpm install --frozen-lockfile
pnpm run build
pnpm --filter ./bench run compat baseline
pnpm --filter ./bench run compat shim
```

The harness prints the fixture directory and leaves its lockfile and
tarballs available for reruns. It checks the real ESM and CommonJS
resolutions from installed packages that declare a GraphQL dependency or
peer, runs real HTTP and WebSocket requests against the consumers in the
[compatibility matrix](../docs/support/llp-0013-compatibility.md), then runs
the original Yoga GET and POST workloads with the
recording config. The HTTP checks cover queries, mutations, errors and
masking, introspection round trips, subscriptions over SSE, and incremental
delivery over multipart where supported. Apollo's standalone HTTP server
with the 17.1 API runs the single-result checks. Compare baseline and shim
results only after both pass the same preflight. The fixture reports peer
mismatches without failing installation so the probes can exercise Apollo
Server 5.5.2 with the shared GraphQL package. `pnpm --dir "$fixture" peers check`
reports the peer contract independently of runtime results.

[The compatibility snapshot](../docs/support/llp-0013-compatibility.md)
records the end-to-end gate and historical diagnostic runs of the pinned
source suites.

The shim benchmark covers AST round trips, schema wrapping, GraphQLError
construction and formatting, and resolver info. The cases check shapes
before timing and distinguish initial conversion from cached access.

```sh
GQQQL_BENCH_FULL=1 pnpm run bench runner.bench.ts shim.bench.ts --config bench/vitest.record.config.ts
GQQQL_BENCH_FULL=1 pnpm --filter ./bench run compat shim
```

[Built entry point measurements](../docs/support/llp-0011-benchmarks.md)
record both Fetch workloads and the boundary cases.

### Profiled shim performance

The historical 41.7k GET and 21.3k POST shim results used Envelop
`useEngine`, while graphql-js's 62.6k and 29.0k used Yoga's default
executor. Keep this mixed comparison for historical context. Use the
same `GQQQL_BENCH_ENGINE` setting on both sides for current comparisons
(`0` for Yoga's default executor and `1` for the installed engine).
`GQQQL_BENCH_COMPAT_PHASE` selects `runner` or `shim-engine` in a packed
fixture. The latter measures prepared execution without Yoga or Fetch.
The workspace `shim-boundary` phase measures conversion separately.

```sh
GQQQL_BENCH_ENGINE=0 GQQQL_BENCH_COMPAT_MEASURE=yoga-baseline.json pnpm --filter ./bench run compat baseline
GQQQL_BENCH_ENGINE=0 GQQQL_BENCH_COMPAT_MEASURE=yoga-shim.json pnpm --filter ./bench run compat shim
pnpm --filter ./bench run bench:profile shim-boundary shim-profile.json
```

[Shim and HTTP boundary measurements](../docs/support/shim-performance.md)
record the paired results, profile attribution, and the measured Node
transport prototype.

## Parser and validation follow-up

The focused parser benchmarks cover ignored tokens, Unicode and block
strings, nested selections and rejected syntax. The validation benchmarks
use one fixed schema and cover wide and deep documents, repeated fragment
pairs, input fields, directives, variables and invalid selections. A
separate warm runner workload checks parser and validation cache reuse.
The GC runner accepts the `parser-hot-path` and `validation` selectors.
[Measurements and rejected designs](../docs/support/parser-validation-performance.md)

## LLP 0015 document identity

The isolated identity benchmark compares an AST walk and ordinary printing
before hashing. It runs over the four parser workloads, with parsing kept
outside the timed loop. It measures a 64-bit FNV-1a walker, printing with the
same hash, and printing with Node's one-shot SHA-256 as a separate control.
See the [identity measurements](../docs/support/llp-0015-identity-benchmarks.md)
for the recorded costs. The [runner benchmark](../bench/trusted-documents.bench.ts)
times full repeated requests with a registered identifier, with ordinary
warm caches, and with caches disabled. Registration cost is measured on
its own. The GC runner accepts `trusted-documents`.

## Core audit workloads

The [core audit](../docs/support/performance-audit.md) records dedicated
numeric and Unicode lexer workloads, executable and SDL printing with
and without UTF-8 consumption, and subscription draining with verified
overlap and pending cancellation. Trusted registration also has a SHA-256
case that waits for and consumes the first response. The profiler and
measurement matrix share their preflights. The audit links the current
built-entry-point profiles and the paired regression sweep.

## Steps

1. Baselines as devDependencies of `bench/` only.
2. One vitest bench file per workload; a GC runner with `--expose-gc`.
3. Result files with machine metadata; a script that compares two result files
   from the same machine.

## LLP 0014 projection and completion

[The optional JIT experiment](../docs/support/llp-0014-projection-completion.md)
reports warm and compile-inclusive results with a closure control and the
graphql-jit reference. Its matrix records all execution shapes and the
host workloads. The decision is recorded in LLP 0014.

## Verification and completion

Every workload runs as a smoke test (`vitest bench --run`). During the proof
of concept, numbers are recorded when needed (LLP 0005). A dedicated runner
produces committed baselines in the later phase.

## Mercurius resolver boundary

Use separate isolated pnpm fixtures for stock GraphQL.js 17.1.0 and each
built shim revision, with Fastify 5.12.8 and Mercurius 16.13.0. The packed
shim uses an override to its local tarballs. JIT is off in the shim fixture.
The stock fixture also runs Mercurius with `jit: 1` and graphql-jit 0.10.1.

```sh
pnpm run build
pnpm --filter ./bench run compat baseline --prepare-mercurius
pnpm --filter ./bench run compat shim --prepare-mercurius
```

Run the [load driver](../bench/compat/mercurius-bench.mjs) in the directory
printed for each fixture. Use mode `stock` or `stock-jit` for the stock
fixture and `shim` for the packed fixture. Repeat in forward and reverse
order with the same workloads, without concurrent benchmark or build work.

```sh
pnpm exec node mercurius-bench.mjs measure stock hello
pnpm exec node mercurius-bench.mjs measure stock wide
pnpm exec node mercurius-bench.mjs measure stock variables
pnpm exec node mercurius-bench.mjs measure stock miss
```

Each run starts an independent loopback server with logging off. Autocannon
uses 64 connections for five seconds of warmup and ten seconds of sampling.
The wide query selects five scalar fields and five friends with two fields
from each of 100 users. The miss workload appends a fixed-width unique
comment to every request, keeping the operation and response bytes equal.
The driver verifies the response against authored bytes before and after
load and records its SHA-256 hash. It checks successful stock JIT
compilation for cached queries and zero compiles on misses. The packed
consumer gate also changes a default property resolver after the document
has been executed, then checks the same request again.

The resolver boundary round used Node 22.23.5 on an Apple M3 Ultra. The
forward order was stock without JIT, stock with JIT, the previous shim,
then the selected shim. The reverse order followed in the same session.
Each cell gives median requests per second and the range of two run
averages. All four configurations returned equal response hashes.

| Workload | Previous shim | Selected shim | Stock, jit: 0 | Stock, jit: 1 |
|---|---:|---:|---:|---:|
| Hello | 51,299 (50,998–51,600) | 49,978 (49,910–50,047) | 43,428 (42,998–43,859) | 70,985 (70,304–71,665) |
| Wide list | 2,453 (2,444–2,463) | 5,298 (5,283–5,312) | 3,043 (3,030–3,056) | 9,584 (9,365–9,803) |
| Wide list with variables | 2,442 (2,438–2,446) | 5,245 (5,237–5,253) | 3,047 (3,029–3,064) | 9,262 (9,223–9,301) |
| Unique documents | 2,204 (2,199–2,208) | 4,643 (4,630–4,656) | 2,476 (2,474–2,477) | 2,447 (2,444–2,451) |

The selected shim cut wide-list p99 from 50 ms to 23 ms. Stock p99 was
40 ms without JIT and 8–13 ms with JIT. The selected shim reached
55–57% of stock JIT throughput on the cached wide workloads. The stock
JIT run compiled zero unique documents, and the shim was 89.7% ahead on
that workload. `hello` gave up 2.6% throughput at the same 2 ms
p99. See [LLP 0011](0011-graphql-js-shim.guide.md#resolver-routing-by-coordinate)
for the dispatch and compatibility decision.

Two additional paired sweeps tried to recover the small-query cost. A
shared proxy handler with one trap for ordinary fields ran `hello` at
49,866 (49,654–50,079) req/s against 51,844 (51,577–52,112) in its
control. Delaying the resolver-info readers on that branch ran at
49,092 (48,796–49,389) against 51,856 (51,443–52,269). The two variants
preserved the wide gain at 5,293 and 5,281 req/s, respectively. Their
small-query results rejected both variants.

## Cached Mercurius routing and the interpreter floor

Use the same packed load protocol as the resolver boundary round. Run
stock `jit: 0`, stock `jit: 1`, the shim before run 53 (`hello` only),
the selected shim and a native diagnostic, then reverse the order. Check
authored response bytes and expected compile counts for every load.
The diagnostic is a harness mode. It binds the fixture's root callbacks
as native plain resolvers and uses the same Mercurius HTTP route, cached
document, variables, native completion and response bytes. It omits
GraphQL.js resolver info and argument adaptation. It is a control for
the remaining adapter cost inside the benchmark process.

```sh
pnpm exec node mercurius-bench.mjs measure shim-native-control wide
```

### Why the hello control lost throughput in run 53

The fixture installs an explicit `hello` resolver using
`defineResolvers`. Run 53 still had to build its native view and shim
resolver info, while adding a resolver Proxy to the request. Paired
worker profiles with CPU and allocation sampling showed `adapt` grow from
2.0% to 4.5% of active sampled CPU. Native registry lookup was 1.7% in
run 53, and the Proxy's `get` trap contributed a separate 0.3%. Resolver
info self time remained 6.3%. The two profiled runs returned 43,830 and
42,500 requests/s, respectively. Use the unprofiled serial runs for
the throughput comparison.

### Routing trials

Each pair below used two processes per revision with the same packed
fixture in mirrored order. The baseline is the run 53 shim.

| Trial | Hello before → after (req/s) | Wide before → after (req/s) |
|---|---:|---:|
| Plain request registry with concrete path recipes | 49,792 → 50,580 | 5,270 → 5,342 |
| Reuse the bound registry across requests | 49,833 → 51,921 | 5,268 → 5,367 |


A follow-up cached effective schemas and omitted unused result hooks.
Its `hello` median was 52,497 req/s (51,129–53,866), from a control
of 50,407 (50,367–50,448). The wide median went from 5,255 to 5,165,
with a candidate range of 4,973–5,358. Retain the bound registry without
this additional setup change. The bound-registry trial improved both
forms of the query in both laps.

### Fresh packed comparison

The paired runs used Node 22.23.5 on an Apple M3 Ultra with low-power
mode off. Values are median requests per second and the observed range
of two runs.

| Workload | Shim before run 53 | Bound registry | Stock `jit: 0` | Stock `jit: 1` | Native diagnostic |
|---|---:|---:|---:|---:|---:|
| Hello | 50,967 (50,960–50,975) | 51,600 (51,242–51,958) | 43,690 (43,169–44,211) | 71,788 (71,386–72,189) | 63,960 (63,434–64,486) |
| Wide list | — | 5,356 (5,341–5,371) | 3,050 (3,037–3,063) | 9,371 (9,352–9,389) | 6,149 (6,141–6,157) |
| Wide list with variables | — | 5,313 (5,313–5,314) | 3,036 (3,026–3,047) | 9,331 (9,186–9,477) | 6,039 (5,989–6,090) |
| Unique documents | — | 4,625 (4,620–4,629) | 2,449 (2,429–2,470) | 2,438 (2,415–2,460) | — |

Keep the bound registry. Both `hello` runs exceeded the pre-run-53
range, with a 1.2% increase at the median and the same 2 ms p99.
Cached wide p99 was 18 ms without variables and 19 ms with variables.
Stock `jit: 0` measured 40 ms on both. The stock JIT configuration
compiled the three cached operations and compiled zero unique documents.

### Remaining cost

The native diagnostic omits shim resolver adaptation and still trails
stock JIT by about 11% on `hello` and 34–35% on the two cached wide
operations. That comparison bounds what removing this shim work can
recover with the current interpreter and the same HTTP route. The
wide profile attributed 56.6% of active sampled CPU to the native
per-object dispatch, position creation, writes, and object and list
completion sites combined. Stock JIT spent 38.0% in three generated
list and object handlers. The shim continues to use the native
executor's generic dispatch and completion, including its live
positions for errors and cancellation. The result is a measured floor
for this routing approach. The fixture uses the same response bytes
for all modes.

## Native dispatch and completion through Mercurius

Measure the isolated changes in LLP 0009 and the selected combination
with built packages on an Apple M3 Ultra and Node 22.23.5. Use the same
Mercurius harness and byte preflights as the preceding round. Run fresh
stock `jit: 0` and `jit: 1`, the prior and current native diagnostic,
and the packed shim. Reverse the sequence for the second lap. Measure
the eight original, twelve scaled and four async GraphQL.js 17 pipeline
comparisons in separate built processes in the same session. Each
direct process supplies three 320 ms laps.

### Mercurius end-to-end results

Values are median requests per second with the range of the two serial
runs. Each process used 64 connections, five seconds of warmup, and ten
seconds of measurement. The native diagnostic uses the same Mercurius
HTTP route with execution adaptation bypassed. The packed shim runs
the ordinary consumer path.

| Workload | Prior native | Current native | Packed shim | Stock `jit: 0` | Stock `jit: 1` |
|---|---:|---:|---:|---:|---:|
| Hello | 63,671 (63,184–64,157) | 66,921 (66,058–67,785) | 54,132 (54,102–54,163) | 44,663 (43,990–45,337) | 71,881 (71,834–71,927) |
| Wide list | 6,153 (6,121–6,186) | 6,857 (6,790–6,924) | 6,000 (5,981–6,018) | 3,035 (3,033–3,037) | 9,733 (9,731–9,736) |
| Wide list with variables | 6,068 (6,063–6,073) | 6,779 (6,735–6,824) | 5,923 (5,915–5,932) | 3,027 (3,026–3,028) | 9,502 (9,291–9,712) |
| Unique documents | — | — | 4,997 (4,967–5,027) | 2,486 (2,479–2,494) | 2,463 (2,456–2,470) |

Native throughput rose 5.1%, 11.4%, and 11.7% on the three cached
queries. The remaining native gaps to JIT are 6.9%, 29.6%, and 28.7%.
The packed shim trails JIT by 24.7%, 38.4%, and 37.7%. Its wide p99
was 17–19 ms without variables and 20 ms with variables, from 40 ms
for both stock interpreter cases. The JIT compiled each cached query
once and compiled zero unique documents. Response hashes matched
across configurations for each workload.

### Remaining execution cost

In fresh native worker profiles, `mergeGroups` fell out of the hot
sites for `hello`. Engine construction accounts for 2.9% of active
samples, and the top sites are socket writes (15.6%), Node's next-tick
queue (11.5%), and HTTP JSON decoding (6.1%). The native diagnostic
still constructs a request engine and performs generic field completion
for a single field. The difference between it and the packed path also
includes shim setup for the ordinary request.

On the wide query, the named position creation and write sites fell
from 22.0% to 5.7% of active sampled CPU. The primitive property loop
and generic per-object dispatch together account for 29.1%. Concrete
object and object-array completion account for 25.8%. Shares describe
the remaining sample distribution, which also depends on V8 inlining.
A separate warm flat 1,000 default-property probe cut sampled JavaScript
heap allocation from 492,916 to 328,177 bytes per operation (33.4%).
The stock JIT profile assigns 37.6% to three generated object and list
handlers. Those handlers know the response structure when they run.
Native dispatch still traverses the lists, completes objects and
coerces values while retaining positions where errors or cancellation
can observe them. The retained paths reduce the measured floor while
preserving those guarantees. LLP 0009 records the broader dispatch and
scalar trials that did not improve the mixed workload.

### Direct GraphQL.js 17 comparison

The mixed pipeline sweep timed parse, validate, execute and serialize
after exact-byte preflights. All 24 original, scaled and async comparisons
were rerun. The table gives median ops/s and observed ranges for the
targeted gains and the controls that warranted a longer repeat. The
repeat ran two processes per version in ABBA order, with three 650 ms
laps per process.

| Pipeline fixture | Prior gqqql | Current gqqql | Current GraphQL.js 17 |
|---|---:|---:|---:|
| Flat 1 | 99,725 (93,999–117,559) | 119,866 (108,559–121,364) | 16,793 (16,156–17,537) |
| Catalog 72×48 | 531 (517–553) | 586 (559–613) | 264 (258–272) |
| Scaled catalog 144×96 | 141.5 (138.9–151.8) | 156.1 (138.1–162.5) | 67.6 (64.4–71.1) |
| Flat 1,000, repeat | 2,756 (2,321–2,806) | 2,793 (2,767–2,806) | 2,325 (2,277–2,416) |
| Nested arrays, repeat | 3,279 (2,898–3,335) | 3,269 (3,079–3,305) | 2,612 (2,579–2,622) |
| Scaled catalog 192×1, repeat | 939 (923–964) | 962 (923–976) | 546 (541–561) |
| Flat 50,000, repeat | 48.66 (48.33–49.05) | 48.24 (47.91–49.31) | 47.88 (47.55–48.11) |

No negative result separated from its native baseline range. The
repeat of flat 1,000 and nested arrays did not reproduce the 3–4%
median losses from the broad sweep. Flat 50,000 remained around
parity with GraphQL.js 17. Its gqqql median was flat in the broad
sweep and 0.9% lower in the repeat, with overlapping ranges. The
relative movement in that fixture includes a faster reference
process. The all-off, default, and all-on warm 250-row fixtures
improved 28.9–29.9%. Cold 250-row pipelines gained 13.5–15.1%.
Async stream consumption and pending subscription cancellation had
overlapping before and after ranges.

### All-off eligibility guards

The branch-removal diagnostic uses the same combined source with only
the new delivery and signal eligibility tests removed. Both builds
execute the two cached fixture documents with all three user-facing
features off. Each build has two processes with three 850 ms laps,
with execution timed after byte preflight.

| Native fixture | Guarded ops/s | Eligibility tests removed ops/s |
|---|---:|---:|
| Hello | 3,872,834 (3,843,372–3,961,921) | 3,829,879 (3,749,036–3,977,981) |
| Wide | 13,853 (13,262–14,071) | 13,554 (13,229–13,962) |

The ranges overlap. The guarded build shows no observed cost on either
all-off fixture. The branch-removal build serves as a diagnostic for
ordinary execution. Active delivery and cancellation retain their
eligibility checks.

## Concrete completion and shim setup through Mercurius

The base is `3072f1a`. Profile the packed shim and the native
diagnostic in separate workers on the same Mercurius operations.
The diagnostic calls native execution with a cached registry of
plain root resolvers. Both paths retain the same HTTP server, request
body and output bytes. Time unprofiled processes separately in mirrored
order with fresh stock `jit: 0` and `jit: 1` runs. The direct
GraphQL.js 17 comparison includes parse, validate, execute and
serialization.

| Active CPU site | Native hello | Shim hello | Native wide | Shim wide | Native variables | Shim variables |
|---|---:|---:|---:|---:|---:|---:|
| Shim resolver info | — | 7.8% | — | 0.4% | — | 0.5% |
| Garbage collection | 1.8% | 6.1% | 2.7% | 11.6% | 2.8% | 11.5% |
| Native object and object-array completion | — | — | 25.2% | 16.5% | 21.8% | 13.9% |

These are self-time shares of active samples. The garbage collection
figures are process-wide and leave the source of additional allocations
unresolved. The native diagnostic uses metadata-free root resolvers.
LLP 0009 describes the concrete completion trials. LLP 0011 describes
the binding and metadata trials.

### Mercurius end-to-end results

The median rates and observed ranges are in requests per second for
two serial runs per configuration on an Apple M3 Ultra with Node
22.23.5. Each lap used 64 connections, five seconds of warmup and
ten seconds of measurement. The byte checks matched across modes
for each workload. Stock JIT compiled each cached workload once.

| Workload | Prior native | Current native | Prior packed shim | Current packed shim | Stock `jit: 0` | Stock `jit: 1` |
|---|---:|---:|---:|---:|---:|---:|
| Hello | 67,817 (67,226–68,407) | 69,580 (69,257–69,903) | 54,524 (54,317–54,730) | 55,164 (54,858–55,469) | 43,812 (43,786–43,839) | 72,844 (71,247–74,441) |
| Wide list | 6,853 (6,811–6,895) | 6,919 (6,896–6,941) | 5,973 (5,950–5,995) | 6,045 (6,033–6,057) | 3,057 (3,054–3,060) | 9,529 (9,339–9,720) |
| Wide list with variables | 6,766 (6,732–6,799) | 6,805 (6,795–6,814) | 5,866 (5,834–5,897) | 5,946 (5,942–5,951) | 3,054 (3,034–3,074) | 9,491 (9,400–9,583) |
| Unique documents | — | — | 5,084 (5,064–5,103) | 5,094 (5,074–5,114) | — | — |

Native median rates rose 2.6%, 1.0% and 0.6% on the cached workloads.
Packed rates rose 1.2%, 1.2% and 1.4%. The native gap to stock JIT
is 4.5%, 27.4% and 28.3%. The packed gap is 24.3%, 36.6% and 37.4%.
The small native variables gain includes overlapping ranges. Packed
wide p99 fell from 18 to 17 ms without variables and from 20 to 19 ms
with variables. The packed throughput gap relative to the native median
fell from 12.8% to 12.6% without variables and from 13.3% to 12.6%
with variables. On hello, native singleton completion gained more
than the shim adapter, and the relative packed throughput gap grew from
19.6% to 20.7%.

### Remaining cost

The new native hello profile places engine construction below its
leading sites. The metadata-free resolver completes a primitive
directly. The packed resolver receives and can retain a full
GraphQL.js info object, which costs 8.3% of sampled hello CPU.
Request adaptation accounts for another 1.9%. The adapter reuses
methods and continues to construct metadata for user callbacks.

On native wide, the combined array loop accounts for 28.0% of active
samples and includes the child record allocation and enqueue that
were attributed separately before. On native wide with variables it
accounts for 21.8%. Native execution still builds one response object,
position and queue record per concrete result, with scalar coercion
and serialization as separate operations. The stock JIT profile in the
preceding comparison attributes 37.6% to generated object and list
handlers. The packed wide workers place 11.2–12.3% of samples in GC,
versus 2.5–2.7% on native. Per-request binding and info reads are
smaller sites on the wide workloads.

### Direct GraphQL.js 17 comparison

Each of the eight original, twelve scaled and four async pipelines
ran six 320 ms laps per build. Outputs passed byte preflight. These
rows show medians and observed ranges in operations per second.

| Pipeline | Prior gqqql | Current gqqql | Current GraphQL.js 17 |
|---|---:|---:|---:|
| Flat 1 | 116,603 (104,153–122,660) | 122,135 (99,026–124,877) | 16,349 (15,013–17,754) |
| Flat 1,000 | 2,790 (2,655–2,811) | 2,766 (2,698–2,805) | 2,366 (2,239–2,379) |
| Nested arrays | 3,224 (2,959–3,290) | 3,201 (3,071–3,283) | 2,607 (2,521–2,680) |
| Flat 50,000 | 47.04 (44.64–48.22) | 47.08 (44.84–47.64) | 47.75 (47.42–48.20) |
| Tree in list 24×512 | 228.54 (215.12–232.35) | 222.65 (212.08–228.21) | 225.59 (219.50–226.44) |
| Mixed async flat 10,000 | 210.28 (205.82–213.28) | 215.90 (210.42–219.52) | 60.32 (56.14–61.84) |

The 24 native comparisons have overlapping ranges for every lower
median. All-off warm execution at 1 and 250 rows changed from 639,067
to 638,177 and from 31,643 to 30,968 ops/s, with overlapping ranges.
Their cold pipelines changed from 50,852 to 51,765 and from 15,926
to 16,068 ops/s.

The six-lap 700 ms repeat puts the nested-array pipeline at
3,257 (3,214–3,299) and 3,277 (3,252–3,312) ops/s. The 24×512 tree
measured 227.79 (199.92–232.71) and 229.85 (219.57–231.03).
The all-off warm 250-row control moved from 31,594 to 32,653 ops/s.
Pending subscription cancellation moved from 236,615
(232,550–238,856) to 232,214 (231,268–234,571), a 1.9% lower
median with overlapping ranges.

### All-off branch-removal control

Compare the selected build with a diagnostic copy that omits the root
admission delivery check, the property-completion delivery and signal
checks, and the fragment-binding check on the cached root schedule.
Both builds use one all-off runtime for the same ordinary, cached documents.
Each build ran six 850 ms laps with exact-byte preflight.

| Workload | Guarded ops/s | Checks removed ops/s |
|---|---:|---:|
| Metadata-free hello | 6,896,573 (6,739,571–7,028,593) | 7,003,558 (6,944,320–7,021,788) |
| Default-property hello | 3,726,827 (3,631,862–3,787,775) | 3,685,790 (3,627,532–3,712,368) |
| Default-property wide | 14,400 (14,143–14,418) | 13,916 (13,828–14,246) |

Ranges overlap for all three workloads. Retain the guards used for
staged delivery, cancellation and bound fragment variables.

## Compiled execution Stage 0

Run `pnpm --filter ./bench run bench:measure mercurius-execute <report.json>`
against built packages. This uses the same schema, document, resolver and
100-user fixture as the Mercurius wide request. The native control uses
the same metadata-free root callback as the packed HTTP diagnostic.
Parsing, validation, JIT compilation, JSON serialization and transport
are outside the measured calls. All three engines must complete
synchronously and match the authored response bytes before timing.

Three standalone Node 22.23.5 processes on Apple M3 Ultra ran
the `6baa65a` executor with three 750 ms laps per process and
alternating case order. Figures are median µs/request from lap
throughput with full observed ranges.

| Exact query | Native | GraphQL.js 17 | graphql-jit |
|---|---:|---:|---:|
| Wide | 71.4 (71.0–72.9) | 209.7 (205.5–216.7) | 32.2 (29.7–35.2) |
| Wide with variables | 71.7 (71.5–72.3) | 208.6 (205.0–212.7) | 33.7 (31.4–34.3) |

The compiled reference sets a roughly 32 µs warm execution target
for this wide fixture. The native median has 39.2 µs to recover.
Two final processes repeated the same case after the argument
changes. Wide measured 72.5 µs (71.3–82.1) natively and 33.7 µs
(33.2–40.9) compiled, a 38.8 µs gap with the same response bytes.

For the independent packed heap diagnostic, prepare the compatibility
fixture and run `pnpm exec node mercurius-bench.mjs measure shim wide --profile <directory>`
inside it. Repeat for `shim-native-control`. The server worker samples
allocations at a 16 KiB interval after warmup, including objects collected
by minor and major GC. Divide the summed sample sizes by the measured
request count. Use uninstrumented laps for timing comparisons.

The compiled reference is graphql-jit 0.10.1 on GraphQL.js 17.1.0.
The wide fixture is synchronous and reads ordinary data properties.
It does not exercise known reference gaps. In separate probes the
compiled reference passed a function-valued default property into
Int coercion without calling it, and passed a nested promised leaf into
Int coercion without awaiting it. A nullable Int list whose first item
rejected produced a hole at the failed index and an extra trailing
slot. Its successful plain-data timing establishes a target for that
workload. It does not relax gqqql's behavior on those inputs.

### Matched warm wide execution

The [warm driver](../bench/mercurius-execute-workloads.mjs) adds the
built shim and holds the schema, validated document, variables and
resolver identities stable. It reuses the native and shim plans and
one compiled reference per document. Every case completes synchronously
and matches the same authored JSON bytes. The execution-only cases
return the result, and the JSON cases all call the same
`JSON.stringify` on that result. Parsing, validation, request building,
and transport are outside both timings.

```sh
pnpm run build
GQQQL_MEASURE_MS=350 pnpm --filter ./bench run bench:measure mercurius-warm warm.json \
  '^mercurius-warm / (wide|variables) / (gqqql native|gqqql shim|graphql-js 17|graphql-jit)( with JSON)?$'
GQQQL_MEASURE_MS=450 pnpm --filter ./bench run bench:measure mercurius-warm compile.json \
  '^mercurius-warm / (wide|variables) / graphql-jit compile only$'
```

Baseline `b13fb20`, Apple M3 Ultra, Node 22.23.5. The runtime cases
each warmed for 175 ms and rotated case order across three 350 ms laps
in each of two processes. Values are medians of the lap p50s in
µs/operation. Compilation had its own process and warmed for 225 ms
before three 450 ms laps. Its values price compiling the same validated
input again with a warmed compiler and V8. First-use startup is outside
this number.

| Workload and boundary | Native | Shim | GraphQL.js 17.1 | graphql-jit 0.10.1 |
|---|---:|---:|---:|---:|
| Wide, result | 69.98 | 69.44 | 197.58 | 27.58 |
| Wide, JSON | 108.81 | 109.54 | 284.15 | 65.65 |
| Wide with variables, result | 69.96 | 70.06 | 197.00 | 26.33 |
| Wide with variables, JSON | 109.29 | 109.73 | 287.65 | 64.98 |
| Wide, compile only | | | | 39.04 |
| Wide with variables, compile only | | | | 42.79 |

The wide native gap is 42.40 µs at the execution-only boundary and
43.16 µs with common JSON handling. The earlier 91.0 vs 27.8 µs
comparison also excluded JSON and compilation, but used an older build
and converted lap throughput to time. The earlier driver in the same
session on today's build gives 71.20 vs 29.37 µs on that throughput
metric. The matched driver gives 71.74 vs 29.51 µs on that metric.
The old figure describes an older run. The within-session control
attributes little of the change to the benchmark boundary.
In a broader current process that timed hello and multi-root
alongside wide, baseline native wide was 91.29 µs at lap p50,
and the selected build was 66.75 µs. The isolated replay measured
68.71 → 48.60 µs. The mixed result shows that the current build
can still exhibit the older absolute time range under a different
process workload. Use the same workload mix on both sides.

The [interpreter follow-up](0009-execution.guide.md#wide-interpreter-follow-up)
records the selected build, the mirrored retest, and the remaining
CPU and allocation shares.

### Wide interpreter feature-guard control

The selected build and a diagnostic build used the same all-off
profile and warm documents. The benchmark omitted the unused OneOf
argument type's directive from the schema. The diagnostic removed
the root incremental-admission guards, the property-prefix delivery
and signal guards, and the fragment-binding guard on the root entry.
Both builds checked authored response bytes. Six 400 ms laps per arm
in serial mirrored processes gave these median ops/s and ranges.

| Workload | Selected | Guards removed |
|---|---:|---:|
| Hello | 9,078,531 (8,937,210–9,408,461) | 8,966,496 (8,866,135–9,394,104) |
| Wide | 20,101 (19,326–20,368) | 20,291 (19,845–20,419) |
| Wide with variables | 20,210 (18,997–20,339) | 20,037 (18,854–20,250) |

The ranges overlap. The selected scalar instructions use the existing
feature and cancellation boundary.

To check the fallback runtime, remove `String.prototype.isWellFormed`
before loading either build. In six 270 ms laps per revision, native
wide measured 8,863 (8,730–8,942) → 10,286 (9,672–10,490) ops/s.
Wide with variables measured 8,877 (8,819–8,943) → 10,330
(10,016–10,492). Hello moved from 7.21 to 7.11 million ops/s
with overlapping ranges. These calls include the UTF-16 scanner on
both sides and retain the benefit of direct column validation.

### Packed wide interpreter control

The packed Mercurius native control used the original wide query,
64 connections, a five-second warm-up and a ten-second measurement.
The four isolated workers ran in baseline/change/change/baseline
order. Both builds matched the authored byte hash before and after
timing. Median throughput moved from 6,838 (6,802–6,874) to 8,117
(8,093–8,140) requests per second, up 18.7%. The two baseline p99
latencies were 18 ms. The selected workers reported 11 and 14 ms.
Transport throughput and the in-process execution timing measure
different boundaries.

The isolated in-process shim's lap p99 rose from 687 to 798 µs
for result-only and 657 to 773 µs with JSON. The packed shim
follow-up used the same four-worker order, timing windows and
response hash as the packed native control. Both baseline runs
measured 6,781 requests/s and 18 ms p99. The selected runs measured
8,045 and 8,063 requests/s with 8 and 12 ms p99. The packed result
gained 18.8% at the median. It preserves the in-process observation
as a boundary-specific caveat.

### Indexed list and scalar trials

Repeat the [matched warm measurement](#matched-warm-wide-execution) on
Node 22.23.5 and Apple M3 Ultra. The first screens used serial
baseline/candidate/candidate/baseline processes and three 220 ms
laps per process. The ordered case names, authored byte checks and
result boundary were identical. The aliased document uses the same
source reads with a different response key set. The
[`wide-scalars` workload](../bench/wide-scalar-workloads.mjs)
covers Float-only selection, a mixed built-in and enum selection,
and custom registry-backed selection. Run it with
`pnpm --filter ./bench run bench:measure wide-scalars report.json`.
The [execution LLP](0009-execution.guide.md#indexed-runs-and-concrete-list-dispatch)
records the trials and selection.

### Shim wide p99 replay

The earlier 687 → 798 µs result-only p99 and 657 → 773 µs JSON
p99 reproduce under the earlier rotating mixed workload. A replay
using Node's GC performance entries and invocation start and end
times measured 693 → 809 µs and 650 → 764 µs respectively.
All 911 calls in the slowest 1% crossed a GC interval (395 before,
516 after, both result boundaries combined). Median result time fell
from 69.52 to 48.06 µs and JSON from 107.56 to 86.10 µs. This
replay runs each warm engine and serialization mode in the same
process and allocates timing samples during measurement.

In a separate run with exactly 18,000 result-only shim calls per
process, p99 fell from 170–189 µs to 113–116 µs. There were
250 GC events per baseline process and 183–184 after. Observed GC
time per operation fell from 1.55–1.74 to 0.80–0.89 µs.
GC overlapped 718 of the 720 slowest calls. The two load patterns
explain why the tail increase can coexist with lower allocation per
call, less GC at fixed work, and a faster packed workload. The
timings attribute the mixed tail to collection overlap. They do not
attribute changes to a specific GC generation or object class.

The same instrumented replay on the later Float trial saw p99
791 → 787 µs result-only and 754 → 748 µs with JSON. GC again
overlapped every sampled tail call (1,022 calls across both builds
and boundaries). The uninstrumented matched replay gave the Float
trial a repeatable loss, while the instrumented and packed runs
showed a smaller effect. Retain the earlier scalar instructions.

### Exact wide result boundary

The [current execution scoreboard](#in-process-pipeline) holds the
isolated warm and compile-only timings. The paired figures below
record the separate packed Float experiment.

Packed Mercurius used fresh workers, 64 connections, five seconds of
warm-up and ten seconds of measurement. The baseline and Float
trial ran in mirrored order, with a stock `jit: 1` worker on each
side. All runs returned identical authored bytes.

| Wide mode | Retained req/s | Float trial req/s | Retained → Float p99 |
|---|---:|---:|---:|
| Native control | 8,102 (8,099–8,105) | 8,135 (8,125–8,145) | 8–10 → 8–14 ms |
| Packed shim | 7,982 (7,956–8,008) | 7,976 (7,942–8,009) | 8 → 8–11 ms |
| Stock `jit: 1` | 9,308 (9,259–9,357) | | 13 ms |

The packed throughput moves by less than 0.5% in both gqqql modes.
The isolated shim throughput loss is specific to the in-process
boundary used for the repeat. See the [Float trial](0009-execution.guide.md#scalar-coverage-beyond-the-wide-query).

### Wide allocation and collection

An instrumented warm native request hit 702 position constructors
(including the response root), created 601 targets (including the
root), and performed 1,500 leaf coercions. The success-record
constructor ran 1,501 times including the empty variable result.
These are source-level constructor counts. The optimizing compiler
can avoid materializing some objects on the heap.

The packed wide worker allocated an estimated 314,578 bytes per
request. The native control allocated 311,714. Object-list completion
accounted for 145,682 and 146,253 bytes respectively. The primitive
property completion loop accounted for another 64,070 and 63,939.
Together the two completion sites explain about two thirds of both
workers' sampled bytes. Node writes and Fastify response encoding
dominated the remaining large sites. The shim resolver adapter's
self allocation was about 1,979 bytes per request.

Separate CPU profiles put GC at 11.3% of active samples in the packed
wide worker and 3.8% in the native control. In an independent mirrored
run using Node's GC performance entries, minor collections averaged
0.67–0.70 ms in the packed worker versus 0.14 ms in the native
control. Each packed ten-second window also had 45 major collections.
The two native windows had none. Total observed GC duration per
request was 16.4–17.0 µs packed versus 2.74–2.76 µs native.
The larger GC share tracks more expensive collections while allocated
bytes per request rose by only 0.9%.

A separate V8 trace located the cost in young-generation survival
and promotion. The packed worker promoted about 57.5 kB per
request through minor collections, compared with 142 bytes in the
native control. Packed minor pauses had a 0.6 ms median and the
trace again saw 45 major collections. The native minor median
was 0.1 ms and it had no major collections. The samples identify
where allocations originate. They do not identify which objects
survived long enough for promotion.

The packed CJS diagnostic also called each executor directly, with
six 500 ms laps per case and no JSON serialization or HTTP. Hello
was 1.335 µs (1.328–1.364) packed versus 0.114 µs (0.112–0.114)
native. The measured shim increment was 1.22 µs in process. Wide
was 84.70 µs (82.82–87.41) packed versus 81.02 µs (80.64–82.95)
native. This run includes the shim's native-boundary costs and
excludes Fastify, so its difference cannot be inferred from HTTP
throughput.

### Stage 0 warm argument results

The baseline is `6baa65a` with the same benchmark entry points.
Node 22.23.5 on Apple M3 Ultra ran two processes per variant in
ABBA order, three 400 ms laps per process. Each pipeline
serializes its result and passes an authored-byte preflight. Throughput
is median ops/s with observed ranges. The GraphQL.js column uses
the laps interleaved with the candidate.

| Workload | Prior gqqql | Selected gqqql | GraphQL.js 17 |
|---|---:|---:|---:|
| Mixed 192, warm | 4,125 (4,071–4,159) | 6,015 (5,780–6,092) | 5,331 (5,026–5,390) |
| Mixed 192, cold | 853 (840–867) | 885 (869–905) | 343 (336–352) |
| Literal 192, warm | 7,062 (6,959–7,574) | 9,412 (9,084–9,529) | 3,042 (2,851–3,067) |
| Literal 192, cold | 634 (627–647) | 671 (668–678) | 304 (297–311) |
| Mixed 16, warm | 47,839 (46,959–48,332) | 71,520 (70,381–72,737) | 48,796 (47,795–49,283) |

Mixed 192 gained 45.8% warm and 3.8% cold. Its warm trough
exceeded the previous round's 5,381 ops/s reference median.
The sampled warm allocations moved from 594,475 to 414,921
bytes/op for mixed 192 and from 384,851 to 294,041 for literal
192, in separate inspector runs. Before the change, mixed
argument evaluation accounted for 14.0% of CPU, dispatch for
7.9%, and resolver view construction for 6.6%.

Indexed map filling and reusable wide-root collection alone
screened at 4,745 ops/s warm against the 5,371 ops/s reference.
Adding fast-property maps and node-first argument-plan lookup
screened at 6,108 against 5,634 ops/s. See
[LLP 0009](0009-execution.guide.md#warm-wide-argument-execution)
for the selected behavior.

The initial eight-pipeline control sweep showed a noisy flat-1
median of 105,173 versus 115,237 ops/s before the change. A
focused mirrored repeat gave 119,002 (109,692–120,397) versus
107,755 (97,060–125,199) ops/s. An arguments-only variant tested in
that repeat reached 5,427 (5,408–5,468) ops/s on warm mixed 192.
The selected version reached 6,111 (5,799–6,288). Retain the
root-schedule change for its wider warm margin. The small control
showed no reproducible loss.

The all-off feature guard control removed the fragment-binding and
incremental-delivery checks from the new wide-root admission in a
diagnostic build. At 1, 32 and 192 aliases, production medians were
1,296,208, 81,272 and 11,880 ops/s. Stripped medians were 1,301,196,
81,052 and 11,982. Six 450 ms laps per build overlapped at every
width, with identical authored response bytes.

## Packed resolver promotion and native entry

The Mercurius wide probe reused the same validated document, 100 users,
500 friends and synchronous field callbacks as Compiled execution Stage
0. Before the change, the packed server promoted 57,514 bytes per
request through minor collections and had 45 major collections in a
ten-second trace. The metadata-free native control promoted 142 bytes
and had zero majors. The hashes of the authored responses matched.

An idle snapshot after major GC contained no live request engines or
execution adapters. During load, a sampled cohort tagged constructors
and tested allocation generation. The engine's internal result holder
was already old at observation for 182 of 194 sampled packed requests
and zero of 222 native controls. Weak references in this diagnostic
affect the survival of sampled objects, so use them to identify the
holder, and the unmodified trace to measure promotion.

The retained graph was the projected result's user and friend objects,
their lists and backing stores. The engine's root position points to
an internal holder which still pointed to the projected data after
publication. A young result graph referenced from an old holder can
survive minor collections even when major collection can reclaim its
owner. Resolver-view path and signal closures independently captured
the engine and its request state.

| Wide diagnostic | Promoted bytes/request | Major collections |
|---|---:|---:|
| Native metadata-free control | 142 | 0 |
| Packed shim | 57,514 | 45 |
| Packed, skip shim-level info construction | 57,400 | 42 |
| Native rich resolver, supply its field view | 57,576 | 41 |
| Native rich resolver, omit its field view | 142 | 0 |
| Packed, clear the finished result holder only | 3,018 | 32 |
| Packed, detach field-view callbacks only | 55,013 | 46 |
| Packed, release the holder and detach callbacks | 143 | 0 |

Changing the holder allocation to a null-prototype object without
releasing it still promoted 3,024 bytes per request and had 30 major
collections. Use explicit release rather than relying on V8's choice
of allocation generation. The probes omitting field info were
diagnostics only. Production retains the field-view and shim info
contracts. [Execution lifetime](0009-execution.guide.md#result-representation)

The final packed build confirmed the intervention in a separate
ten-second trace. Promotion went from 57,540 to 142 bytes per request,
matching the native control. Major collections went from 45
to zero. Summed GC pause duration per request fell from 16.4 µs to
3.3 µs, with 2.8 µs for the native control. The V8 flags in these
runs enabled observation only. The workers used ordinary defaults
for the uninstrumented throughput comparisons.

The paired runs compare the complete change with `4ce3901` on Node
22.23.5 and Apple M3 Ultra. The in-process sweep used six 550 ms
laps per build. Native hello fell from 0.165 µs (0.159–0.167) to
0.114 µs (0.113–0.115) per call. The interleaved GraphQL.js 17 hello
control was 3.899 µs (3.819–4.007). Native wide was 89.4 µs
(88.4–92.2) before and 89.5 µs (88.4–91.0) after in the mixed sweep.
Cold mixed-192 moved from 909 to 919 ops/s and warm mixed-192
from 6,459 to 6,585. Flat 1,000 and nested arrays held within their
respective overlapping ranges.

Flat 1's initial screen moved from 115,176 to 109,553 ops/s with
overlapping ranges. An isolated mirrored repeat of that build
measured 129,352 (121,880–131,018) before and 127,284
(121,737–128,694) after. The exact build after moving the delivery
signal lookup reached 116,083 (114,799–116,802) in the mixed sweep.
The interleaved GraphQL.js control moved from 16,854 to 17,440.

Mercurius ran two uninstrumented processes per variant with 64
connections, three seconds of warmup and six seconds of measurement.
Baseline and stock workers were interleaved with the first build.
The final build repeated each workload in mirrored order.
The authored response hashes agreed and the compiled control verified
one compilation for each cached query. Figures are median req/s with
the observed range of both processes.

| Cached query | Native before | Native after | Packed before | Packed after | Stock interpreter | Stock compiled |
|---|---:|---:|---:|---:|---:|---:|
| Hello | 59,368 (59,179–59,557) | 64,891 (60,149–69,632) | 49,736 (49,643–49,829) | 52,027 (51,173–52,880) | 40,683 | 61,037 |
| Wide | 6,839 (6,817–6,861) | 6,854 (6,815–6,892) | 5,947 (5,869–6,026) | 6,715 (6,690–6,740) | 3,028 | 9,229 |
| Wide with variables | 6,776 (6,745–6,807) | 6,764 (6,748–6,781) | 5,909 (5,903–5,916) | 6,688 (6,685–6,691) | 3,021 | 9,064 |

The packed wide and variable workloads improved by 12.9% and 13.2%.
Native HTTP wide stayed within overlapping ranges. The spread in
native hello HTTP samples prompted an isolated mirrored replay.
It measured 59,392 (58,933–59,851) req/s before and 58,909
(58,704–59,115) after. The ranges overlap. The in-process win is
too small a share of the HTTP request to separate at this load.
[Bound entry](0009-execution.guide.md#bound-operation-entry-at-scale)

An initial all-off comparison showed a 3.2% lower median on a
192-field rich-resolver query when every view read the optional
delivery signal. Move that lookup to the engine constructor. On
the resulting build, the all-off rich control measured 34,656
ops/s with the checks and 34,679 with the new feature checks
stripped. The plain singleton measured 13.22 million and 13.26
million ops/s respectively. Each comparison used six 550 ms
laps and had overlapping ranges and identical response bytes.

## Argument coercion at scale

Run the existing nested variable workload and the wider argument
fixtures with `pnpm --filter ./bench run bench:measure coerce,argument-scale <report.json>`.
The new fixtures use 16 and 192 aliases of a resolver that consumes
all of its coerced arguments. They exercise nested input objects,
OneOf, enum and input-field defaults, singleton list promotion, and
mixed literals and variable references inside a list. The mixed
query also reuses a coerced input object at every alias. Warm runs
reuse the document and schema. Pipeline runs parse and validate a new
document before executing. Both compare authored result bytes with
the GraphQL.js 17 reference.

The packed Mercurius driver uses the same shapes at 64 aliases under
`literal-arguments` and `wide-arguments`. Pair these with the existing
`variables` workload and small query control. Run stock interpreter,
stock JIT, packed shim, and native diagnostic in serial order.

### Combined folding, structural sharing and shim layout

The paired runs used Node 22.23.5 on an Apple M3 Ultra. Each Mercurius
worker ran at 64 connections with a five-second warmup and a ten-second
measurement. The prior build is `ad36b74` with the same fixtures. The
combined build is `cef1492`. Values are median req/s with the observed
range of two runs. All accepted modes returned the same response bytes,
and stock JIT compiled each cached document once.

| Workload | Prior native | Combined native | Prior packed shim | Combined packed shim | Stock `jit: 0` | Stock `jit: 1` |
|---|---:|---:|---:|---:|---:|---:|
| Hello | 64,558 (59,418–69,699) | 64,469 (59,955–68,983) | 52,106 (49,747–54,465) | 51,395 (48,458–54,332) | 43,869 (43,423–44,316) | 72,012 (71,997–72,026) |
| Wide list with variables | 6,812 (6,811–6,812) | 6,824 (6,821–6,827) | 5,921 (5,901–5,941) | 5,932 (5,904–5,960) | 3,036 (3,010–3,062) | 9,385 (9,201–9,570) |
| Literal arguments | 12,024 (12,011–12,036) | 12,031 (12,019–12,043) | 4,249 (4,246–4,253) | 4,350 (4,301–4,399) | 6,259 (6,227–6,291) | 14,910 (14,874–14,946) |
| Mixed arguments | 5,610 (5,578–5,642) | 6,662 (6,649–6,675) | 3,201 (3,196–3,206) | 3,447 (3,442–3,451) | 8,040 (7,983–8,097) | 11,560 (11,512–11,608) |

Mixed arguments gained 18.8% natively and 7.7% through the packed
shim. Native p99 moved from 21 to 14 ms and packed p99 from
37–38 to 35 ms. The packed literal workload gained 2.4% throughput
with p99 rising from 23 to 27–28 ms. The hello ranges overlap on both
native and packed paths. The single-variable wide list changed by
less than 0.2% at the median.

### Direct coercion and pipeline results

The direct sweep used two processes and six 350 ms laps per build.
The cold pipelines include parse, validation, execution and result
serialization. The warm executions start from prepared documents
and run every resolver against the declared inputs. Values are
median ops/s with observed ranges.

| Workload | Prior gqqql | Combined gqqql | GraphQL.js 17 |
|---|---:|---:|---:|
| Nested variable plan | 23,332 (22,550–23,779) | 24,607 (23,836–24,904) | 17,203 (16,676–17,476) |
| Compile and coerce nested variables | 22,227 (22,038–22,401) | 24,457 (24,031–24,770) | 17,203 (16,676–17,476) |
| Literal 16, cold | 5,771 (5,536–5,981) | 6,988 (6,250–7,243) | 3,047 (2,693–3,164) |
| Literal 192, cold | 515 (508–527) | 631 (598–644) | 307 (299–310) |
| Mixed 192, cold | 657 (651–669) | 842 (792–848) | 341 (325–348) |
| Mixed 192, warm | 3,890 (3,823–3,906) | 4,151 (4,086–4,173) | 5,381 (5,328–5,450) |

The literal 16 pipeline recovered the isolated folding trial's
cold loss once it used the shared structural compiler. The mixed
192 warm case gained 6.7% and remained below GraphQL.js 17. Cold
throughput on that case gained 28.0% and reached 2.47× the
reference. The unchanged reference compiles and coerces variables
through its public helper for both nested-variable rows.

Separate 420 ms allocation samples measured 108,692 → 108,223
bytes per nested variable operation and 600,630 → 590,450 bytes
per warm mixed 192 operation. The literal 192 sample moved from
384,224 to 385,160 bytes. All-off pipeline medians for 1 and 250
rows rose from 51,214 to 55,098 and from 14,914 to 15,428 ops/s.

A separate all-off check compared the production build with a
build that removes the OneOf branches from structural input and
constant argument compilation. Both builds produced identical
responses for the 64-alias fixtures without OneOf types. The
mirrored run used six 500 ms laps per build. Median production
and stripped rates, respectively, were 28,238 and 27,578 ops/s
for warm literal arguments, 3,907 and 3,872 for fresh literal
arguments, 13,661 and 13,654 for warm mixed arguments, and
4,678 and 4,671 for fresh mixed arguments. The observed ranges
overlapped for all four comparisons.

In the combined packed mixed profile, resolver-info construction
accounts for 13.0% of active CPU, input adaptation for 11.2%, and
variable metadata for 10.9%. In the native diagnostic,
`compileVariableCoercion` moved from 11.3% of active samples to
3.3% after structural sharing. That diagnostic retains the shim
variable-check endpoint used by Mercurius.

On hello, the packed worker spends 8.5% of active samples building
resolver info, 1.3% in request adaptation, 1.3% in the native resolver
view and 1.5% in engine construction. GC accounts for 5.1% in the
packed worker and 1.5% in the native diagnostic. These percentages
describe each worker's CPU sample distribution. The native
diagnostic uses a metadata-free callback and a direct singleton
path on this query.

## Scaled GraphQL pipelines

The scaled sweep adds 72×48, 192×1, 144×96 and 768×1 catalogs, lists of
10,000 and 50,000 objects, a 216-level chain, a 24-level tree across 512
list entries, fragment fan-outs of 128 and 1,024, and flat documents with
1,024 and 8,192 selections. It times a fresh parse, validation, native
synchronous execution and complete response serialization. Schema setup
and authored response bytes are outside the timed region. Every native
and reference pipeline checks those bytes before timing.

The fragment sweep distributes spreads across 64-spread response
scopes and retains the shared fragment. In a single scope the GraphQL.js
17.1.0 control validated 256 spreads, but aborted validation at 384, 512
and 1,024 spreads. The grouped fixture keeps the full set of fragments
reachable and yields a comparable completed pipeline.

Run each built checkout in a separate process. Alternate baseline and
candidate in ABBA order and keep the original eight cases in their own
process so larger allocations do not warm or perturb those cases.

```sh
GQQQL_MEASURE_MS=330 pnpm --filter ./bench run bench:measure pipeline-scale scaled.json ' / (gqqql|graphql-js 17) pipeline$'
GQQQL_MEASURE_MS=330 pnpm --filter ./bench run bench:measure pipeline original.json ' / (gqqql|graphql-js 17) pipeline$'
pnpm --filter ./bench run bench:pipeline-stages scaled-stages.json --scale
pnpm --filter ./bench run bench:profile pipeline-scale scaled-profile.json
```

The scaled stage probe times parse, validation, execution and
serialization on both engines. The native probe additionally breaks out
variable coercion and completion from execution. The per-call clocks
perturb inlining and allocation, especially with many leaf writes.
Use those numbers to locate costs and use the uninstrumented pipeline
rates for throughput comparisons.

### Combined scale results

Apple M3 Ultra, arm64 Darwin 27.0.0, Node 22.23.5 and GraphQL.js 17.1.0.
The baseline is `4ed4fed`. The combined candidate is `42b0d60`, with the
liveness guard, shared-set promise grouping, concrete fragment routing
and wide abstract membership indexing. Both use ordinary resolver
registration. Each cell gives median ops/s and the observed range across
six 330 ms laps in two processes. The reference column uses the two
candidate sessions.

| Scaled fixture | Baseline gqqql | Candidate gqqql | GraphQL.js 17 | Change vs baseline | Candidate / GraphQL.js |
|---|---:|---:|---:|---:|---:|
| catalog 72x48 | 412 (381–463) | 439 (435–497) | 210 (207–258) | +6.5% | 2.09× |
| catalog 192x1 | 781 (734–886) | 740 (692–788) | 451 (442–471) | -5.2% | 1.64× |
| catalog 144x96 | 115 (106–121) | 117 (114–126) | 59.6 (57.6–73.4) | +1.6% | 1.96× |
| catalog 768x1 | 195 (164–217) | 179 (175–181) | 113 (111–116) | -8.3% | 1.58× |
| flat 10000 | 241 (207–243) | 218 (217–225) | 200 (189–208) | -9.4% | 1.09× |
| flat 50000 | 40.1 (37.1–43.9) | 40.4 (39.6–45.4) | 38.4 (37.6–46.2) | +0.6% | 1.05× |
| deep narrow 216 | 1,245 (1,138–1,372) | 1,591 (1,437–1,745) | 896 (845–954) | +27.8% | 1.78× |
| tree in list 24x512 | 128 (116–140) | 205 (180–222) | 207 (160–223) | +60.4% | 0.99× |
| fragment fan-out 128 | 1,946 (1,731–2,148) | 2,061 (1,883–2,242) | 327 (310–360) | +5.9% | 6.31× |
| fragment fan-out 1024 | 238 (201–252) | 244 (219–271) | 39.6 (36.8–43.0) | +2.5% | 6.16× |
| wide document 1024 | 1,180 (1,083–1,262) | 1,217 (1,085–1,341) | 417 (392–449) | +3.2% | 2.92× |
| wide document 8192 | 131 (118–144) | 134 (123–147) | 50.5 (45.7–54.8) | +2.1% | 2.65× |

The 192×1 and 768×1 catalog and flat 10,000 medians were lower than
the baseline bookends. Their raw ranges overlapped, and the same-session
GraphQL.js controls also slowed. The medians of per-lap native/reference
ratios changed approximately 1.57 → 1.61, 1.54 → 1.56 and 1.01 → 1.09,
respectively. The ratios and raw rates together show the host variation.

### Original pipeline controls

| Fixture | Baseline gqqql | Candidate gqqql | GraphQL.js 17 | Change vs baseline | Candidate / GraphQL.js |
|---|---:|---:|---:|---:|---:|
| flat 1 | 122,578 (118,193–124,918) | 123,591 (118,116–124,550) | 17,236 (15,822–17,640) | +0.8% | 7.17× |
| flat 1000 | 2,564 (2,422–2,566) | 2,734 (2,686–2,753) | 2,407 (2,378–2,444) | +6.6% | 1.14× |
| deep narrow 18 | 20,564 (19,718–20,966) | 21,260 (19,975–21,465) | 7,600 (7,477–7,676) | +3.4% | 2.80× |
| few resolvers | 28,778 (27,964–29,517) | 28,746 (27,877–30,143) | 8,975 (8,846–9,583) | -0.1% | 3.20× |
| nested arrays | 2,815 (2,783–2,857) | 3,215 (3,189–3,281) | 2,588 (2,542–2,682) | +14.2% | 1.24× |
| catalog 12x24 | 4,399 (4,271–4,470) | 5,040 (4,980–5,071) | 2,387 (2,349–2,428) | +14.6% | 2.11× |
| catalog 72x48 | 473 (452–480) | 536 (532–553) | 283 (272–287) | +13.4% | 1.89× |
| catalog 192x1 | 900 (872–915) | 952 (880–977) | 552 (542–565) | +5.7% | 1.72× |

### Combined asynchronous pipelines

| Fixture | Baseline gqqql | Combined gqqql | GraphQL.js 17 | Change vs baseline | Combined / GraphQL.js |
|---|---:|---:|---:|---:|---:|
| async flat 10000 | 115 (91.6–121) | 169 (160–175) | 60.4 (56.6–60.5) | +46.5% | 2.80× |
| async flat 50000 | 19.0 (16.3–20.2) | 28.7 (26.8–30.0) | 11.0 (10.4–11.2) | +51.1% | 2.60× |
| mixed flat 10000 | 165 (160–167) | 209 (205–216) | 61.5 (60.4–62.5) | +26.0% | 3.39× |
| async tree 24x512 | 88.7 (88.4–89.8) | 158 (154–159) | 49.7 (46.3–50.6) | +77.9% | 3.18× |

### Combined feature and routing controls

The 250-row pipeline gained 8.7–16.4% across feature profiles, and
the four profiles with actual fragment arguments gained 6.2–12.0%.
With all features off, the 250-row pipeline changed from
12,758 (12,689–13,059) to 13,931 (13,851–14,364) ops/s. The
one-row pipeline changed from 48,266 (45,608–48,737) to
48,793 (48,013–49,386).

The combined 384-fragment warm routing fixture changed from
6,357 (6,048–6,417) to 8,314 (8,234–8,480) ops/s. The
6-fragment warm fixture changed from 211,476 (200,396–213,883)
to 242,648 (235,966–252,944). Both cold parse-and-execute
comparisons had overlapping ranges. The targeted measurements
in LLP 0009 isolate the routing change.

The separate-process mixed repeat used 380 ms laps. Staged
delivery medians rose 1.7–8.2%, and the two event-delivery
subscription medians rose 2.1–2.2%. Canceling a pending
subscription pull changed from 234,950 (232,067–237,863) to
233,770 (228,343–238,721) ops/s.

The final 440 ms repeat on the large schema fixtures measured
all-off abstract requests at 3,261 → 3,344 ops/s and all-on
requests at 3,200 → 3,259. All-off cold build was 1,113 → 1,112
builds/s. The all-on directive-input control had fallen from
1,912 to 1,757 ops/s in the first mixed schema run. It changed
from 1,960 (1,918–1,973) to 1,931 (1,919–1,967) in the repeat.
The all-off directive-input repeat changed from 1,955 to 1,957.
LLP 0007 records the isolated costs of adding the membership index.

### Liveness change controls

Across the eight feature profiles, warm 250-row execution medians rose
13.7–19.6% and fresh 250-row pipeline medians rose 3.4–11.5%.
With all features off, warm execution went from 22,558 to 26,337 ops/s
and the full pipeline from 12,911 to 14,398 ops/s. The 250-row fragment
argument pipelines gained 8.0–12.6%.

Two additional processes repeated the one-row profile controls with
360 ms laps. All-off pipeline medians changed 49,208 → 49,083 and
51,046 → 49,398 ops/s, with overlapping observed ranges in both trials.
For the fragment-arguments-only profile, the first repeat was
50,604 → 46,627 and the second was 50,228 → 50,218. These small
changes are within the across-process variation of the measurements.

The mixed sweep used two processes per build and three 135 ms laps
per process. Nested defers completed at 89,619 → 93,060 ops/s and
overlapping defers at 158,517 → 158,035. Async streams changed from
8,025 to 7,944 ops/s with overlapping ranges. The 128-event subscription
changed from 6,355 to 6,432 ops/s. The overlapping subscription went from
3,834 to 3,804. These measurements use the error-list test from LLP
0009. An earlier trial added a boolean to each engine. Its mixed
medians fell 7.5% on async streams and 7.4% on overlapping subscriptions,
so the standalone flag was discarded.

A separate ABBA repeat used 440 ms laps on the six potentially sensitive
cases. Async streams went from 8,443 (8,352–8,475) to 8,434
(8,235–8,599) ops/s. Overlapping defers went from 169,991 to 168,470
with overlapping ranges. Object streams gained 3.8%, and subscription
medians gained 2.2–2.8%. Sync streams changed from 9,780 (9,678–9,907)
to 9,516 (9,364–9,952).

### Cost at scale

Median instrumented microseconds per operation. Native execution here
excludes variable coercion and completion. The reference measures both
within execution. The table omits native variable coercion, which measured
0–12 µs on these fixtures.

| Fixture | Query / result bytes | Native parse | Validate | Execute | Complete | Serialize | Reference parse | Validate | Execute | Serialize |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| catalog 144×96 | 8,004 / 830,492 | 72 | 319 | 5,544 | 5,379 | 1,957 | 111 | 1,376 | 11,487 | 3,963 |
| catalog 768×1 | 42,324 / 79,004 | 285 | 1,175 | 2,773 | 644 | 191 | 435 | 5,300 | 1,936 | 480 |
| flat 50,000 | 27 / 1,727,800 | 8 | 34 | 17,292 | 7,370 | 2,725 | 22 | 151 | 16,575 | 6,388 |
| deep narrow 216 | 3,890 / 4,219 | 38 | 146 | 422 | 37 | 19 | 65 | 896 | 112 | 36 |
| tree in list 24×512 | 435 / 255,150 | 7 | 37 | 3,886 | 1,850 | 603 | 13 | 177 | 3,547 | 1,579 |
| fragment fan-out 1,024 | 67,591 / 13,546 | 394 | 2,627 | 855 | 59 | 53 | 680 | 21,656 | 495 | 72 |
| wide document 8,192 | 154,541 / 121,780 | 854 | 2,522 | 2,610 | 393 | 616 | 1,274 | 15,634 | 1,938 | 727 |

The larger fragment and wide documents gain most of their lead in
validation. The 144×96 catalog spends a larger share in completion and
serialization. Serialization had 19.9% of sampled CPU in the isolated liveness profile. The 768×1
catalog trades faster validation for more execution work. Reaching 2×
on that case requires saving about 1.17 ms from its uninstrumented
5.59 ms pipeline. On the 216-level chain, native dispatch and completion
still account for 459 µs of the diagnostic stage total. The uninstrumented
pipeline needs about 70 µs off its 629 µs to reach 2×.

On the two largest resolver-heavy results, the remaining cost is in the
executor. The 50,000-row list spends just 42 µs in instrumented parse
and validation, against a roughly 25 ms uninstrumented pipeline. The
24×512 tree spends 44 µs there. The isolated liveness trial reduced
the tree’s dispatch and other execution from 5,913 to 3,575 µs and
completion from 1,968 to 1,680 µs. Resolver views alone still had
27.5% of sampled CPU on the flat list and 32.9% on the tree in that trial.

A baseline diagnostic re-registered the same callbacks through
`plainResolvers`, which skips views. Flat 50,000 went from 45.1
(44.9–45.3) to 72.6 (71.9–73.5) ops/s. The tree went from 143
(142–145) to 254 (243–257) ops/s. GraphQL.js measured 47.3 and 200
ops/s in those diagnostic sessions. Even the metadata-free control
would need to remove a further 3.2 ms and 1.4 ms per operation to reach
2× those rates. That locates the remaining ceiling in result construction
and completion as well as view creation. The headline results use
ordinary resolver registration in both implementations.

Inspector allocation samples were mostly flat across the liveness
change. Native bytes per operation went from 76.30 to 76.70 MB on
flat 50,000, 16.82 to 16.79 MB on the tree and 16.18 to 15.91 MB on
catalog 144×96. The same three GraphQL.js cases in the initial recording
sampled 74.74, 17.19 and 47.16 MB. These are sampling estimates, and the
throughput change does not depend on an allocation reduction.

### Transfer matrix

The cells map each technique to existing code, a measured transfer, or
the stage property that removes its opportunity. Request-time trials use
the scaled and original sweeps. Schema-time trials also measure build
throughput and allocated bytes per schema with corresponding feature
profiles.

| Technique | Parse | Validate | Plan | Argument prep | Execute | Complete | Serialize | Shim |
|---|---|---|---|---|---|---|---|---|
| Cursor | Lexer offset follows grammar | Cursor follows output type, frame reuse rejected | Resolved type on field plans | Coercer follows input type | Stable resolver views retain their position | Position follows each output slot | Native serializer walks constructed values | TypeInfo follows caller's visitor |
| Breadth groups and waves | Preserve source order | Group hooks by kind inside one walk | Group by response key | Share a group's coerced arguments | Dispatch shallowest ready group, settlement trials in LLP 0009 | Column elision gains did not survive the controls | Cached shape encoding lost on large catalogs | Adapt calls independently for resolver order |
| Specialised walker | Grammar-specific selection reader | Default fast walk with scheduled rules | Direct selection collection | Compiled input slots | Dispatch by field plan | Dedicated list loops | Native JSON traversal baseline | Selection-only introspection scan |
| Typed bitmaps | Grammar flags have a fixed domain | Dense merge bitmap, wide abstract overlap uses schema membership sets | Dense spread visitation lost on cold pipelines | Presence checks require supplied key names | Group IDs depend on request scopes | Nullable boundaries must retain parents | Output fields need ordered string keys | Public AST and schema identities remain objects |
| Cancellation indexing | Synchronous input | Synchronous input | Synchronous input | Synchronous input | Lazy index for pending tickets by ancestor | Skip ancestor scans until first failure | No pending work in ordinary JSON | Forward cancellation through native execution |
| Once-per-plan work | Per-source lex and parse | Schema type transitions shared, input index trials in LLP 0007 | Route applicable fragments once for each concrete schedule | Compile slots per template and scalar registry | Reuse plans across executions | Schema terminal lookup and leaf binder rejected | Precompiled key fragments lost on large lists | Cache native conversions and resolver routing |
| Primitive fast path | Numeric kind dispatch | Skip irrelevant merging for unique direct fields | Know the named return type | Share the empty argument result | Synchronous resolver values skip settlement | Primitive leaves and list items | Whole-response stringify | Apply scalar adaptation at the boundary |

Implementation anchors are the [selection parser](../packages/query-parser/src/index.ts),
[schema cursor](../packages/schema/src/reference.ts),
[validation dispatcher](../packages/validation/src/index.ts),
[merge bitmap](../packages/validation/src/merge.ts),
[execution planner](../packages/execution/src/plan.ts),
[input coercion](../packages/values/src/input.ts),
[execution engine](../packages/execution/src/engine.ts),
[response serializer](../packages/runner/src/response.ts) and
[shim adapter](../packages/graphql-js/src/execution.ts). Trial decisions
and their measurements belong with the governing
[validation](0008-validation.guide.md),
[execution](0009-execution.guide.md),
[schema](0007-schema.guide.md) and [JIT](0014-optional-jit.guide.md) LLPs.

## Pre-fragment-arguments Mercurius baseline

Packed and native controls at `044a503`, on Apple M3 Ultra and Node
22.23.5. Each case used 64 connections, five seconds of warmup and ten
seconds of measurement through Mercurius 16.13.0. The packed driver
checked identical response hashes before timing. This was one fresh
serial session, so differences near one percent represent parity at
this sample size.

| Workload | Native req/s | Packed shim req/s | Stock GraphQL.js 17 req/s | Stock `jit: 1` req/s |
|---|---:|---:|---:|---:|
| Hello | 59,594 | 52,461 | 38,681 | 59,661 |
| 100-user wide query | 6,869 | 6,675 | 3,025 | 9,571 |

## Runtime check audit

The packed comparison pairs `c66596e` with `bdbde61` on Apple M3
Ultra, Node 22.23.5 and Mercurius 16.13.0. Use the packed Mercurius
driver at 64 connections, five seconds of warmup and ten seconds of
measurement. The native control invokes the native execution boundary
inside the same packed worker and HTTP stack. Use fresh workers,
baseline–candidate–candidate–baseline ordering, and reverse the workload
order for the second group of each build. Each mode returns identical
authored response hashes across both builds. Rates are median req/s
and the observed two-run range, with p99 in milliseconds.

| Query | Mode | Before | After | Change | p99 before → after |
|---|---|---:|---:|---:|---:|
| hello | Native control | 59849 (58314–61383) | 58794 (58518–59071) | -1.76% | 2, 2 → 2, 2 |
| hello | Packed shim | 50807 (50291–51324) | 50572 (49820–51324) | -0.46% | 2, 2 → 2, 2 |
| wide | Native control | 6857 (6828–6887) | 6816 (6798–6834) | -0.60% | 18, 18 → 18, 18 |
| wide | Packed shim | 6690 (6684–6695) | 6716 (6687–6745) | 0.40% | 18, 18 → 18, 18 |
| mixed-192 | Native control | 3661 (3605–3717) | 3775 (3767–3783) | 3.11% | 33, 33 → 32, 32 |
| mixed-192 | Packed shim | 1449 (1445–1452) | 1455 (1453–1457) | 0.44% | 83, 84 → 83, 84 |

Both hello ranges and both wide ranges overlap. The narrower native
mixed-192 p99 accompanies a separated 3.11% throughput gain. The packed
mixed-192 shift is 0.44% with the same tail samples. The pre-audit main
packed literal control (`literal-arguments`, 64 aliases) measured 24 ms
p99 in both runs at 4,979 and 5,055 req/s. The 27–28 ms observed in the
earlier folding run did not recur in these samples.

For the direct mixed sweep, each side has six 220 ms laps in two
processes. The table reports median ops/s and observed ranges. The
two candidate repeat processes follow restoration of the visitor's
original cardinality dispatch, documented in LLP 0008.

| Direct workload | Before | After | Change |
|---|---:|---:|---:|
| argument-scale · mixed arguments 192 · gqqql pipeline | 865 (855–886) | 875 (845–893) | 1.11% |
| argument-scale · mixed arguments 192 · gqqql warm | 6,114 (5,939–6,291) | 6,213 (6,097–6,526) | 1.62% |
| mercurius-execute · hello · gqqql native | 8,712,907 (8,490,459–8,833,725) | 8,499,506 (7,967,276–8,839,880) | -2.45% |
| mercurius-execute · wide · gqqql native | 11,089 (10,565–11,150) | 10,997 (10,837–11,048) | -0.83% |
| coerce · nested variables · compiled plan | 24,225 (21,744–24,353) | 25,336 (23,349–25,909) | 4.59% |
| coerce · nested variables · compile and run | 23,593 (23,102–23,901) | 25,575 (24,667–26,105) | 8.40% |

The compile-and-coerce ranges separate. The retained parser, validator,
pipeline and staged-delivery changes have overlapping throughput
ranges in the mixed sweep. The same-process fragment profile
follow-up is in [LLP 0017](0017-feature-profiles.guide.md#same-process-parser-follow-up).

## Closing the packed hello gap

The loopback comparison uses Apple M3 Ultra, Node 22.23.5 and
Mercurius 16.13.0, with the same framework and resolver hooks in
both modes. The native diagnostic uses the metadata-free resolver
entry in the same packed setup. Use 64 connections, five seconds of
warmup, ten seconds of measurement, and a fresh worker per case.
Pair `80bc1d1` and `1673f56` in ABBA order, reversing the workload
sequence for the last two groups. All four routes matched the
authored response hashes. Rates are medians and observed two-run
ranges.

| Workload | Before req/s | After req/s | Change | p99 before → after |
|---|---:|---:|---:|---:|
| Native hello | 58,839 (58,617–59,062) | 59,203 (57,651–60,755) | +0.62% | 2 → 2 ms |
| Packed shim hello | 50,286 (49,889–50,684) | 57,745 (56,927–58,564) | +14.83% | 2 → 2 ms |
| Packed shim wide | 6,704 (6,657–6,751) | 6,737 (6,724–6,751) | +0.50% | 18 → 18 ms |
| Packed shim mixed-192 | 1,432 (1,411–1,454) | 1,464 (1,447–1,481) | +2.20% | 84–85 → 82–83 ms |

The hello gap fell from 14.54% to 2.46%. The wide and mixed-192
throughput ranges overlap.

### CPU attribution and trials

Separate CPU profiles of the same packed workers place the original
shim entry at 3.20 active microseconds per request inclusive. Resolver
info construction alone takes 1.60 microseconds, 8.4% of all active
CPU. Native resolver-field setup takes 0.29 microseconds. Request
adaptation inclusive takes 0.37 microseconds, including 0.09 in
binding and 0.04 in cached operation routing. Fastify serialization
is 0.44 microseconds on the shim and 0.40 on the native control.
With the isolated scalar-root route in LLP 0011, the packed shim
entry takes 0.77 active microseconds inclusive. The scalar-root
resolver info and dispatch frame takes 0.03 microseconds, request
adaptation 0.27, and Fastify serialization 0.39.

The in-process probes reuse the same schema, query and registered
resolver, with five 240 ms laps each in forward and reverse order.
Their medians are in microseconds per operation. Nested probes
measure their named layer independently.

| Probe | Before | After |
|---|---:|---:|
| Native metadata-free execute | 0.052 | 0.055 |
| Packed shim execute | 1.313 | 0.168 |
| Schema, document, binding and request adaptation | 0.071 | 0.065 |
| Adapter context construction with carried values | 0.008 | 0.007 |
| Hook call with prepared metadata and fresh args | 0.008 | 0.008 |
| Active hook binding including info construction | 0.919 | 0.030 |
| Native execution with request adapter already created | 1.272 | 0.095 |
| Success result shaping | 0.004 | 0.004 |
| Success result JSON stringification | 0.186 | 0.182 |

The first trial used literal accessors for all resolver info. It
halved isolated info construction from 0.913 to 0.461 microseconds,
but the short packed wide screen fell from 6,702 to 5,993 req/s.
The isolated scalar-root trial with lazy getters took 0.658
microseconds per direct execute. Eager root fields with one variable
getter took 0.440. The plain data-property variant took 0.171 before
isolating its native request shape. That shared-shape trial had a
1,263 req/s mixed-192 run. Keeping the general native request shape
separate restored the mixed-192 range in the matched repeat.

A diagnostic on the earlier plain-data build withheld resolver info
during the same cached hello, while keeping its hook binding and
fresh args map. It measured 58,989 and 60,455 req/s, with identical
authored result bytes for this resolver. The implementation used in
the main comparison supplies the complete resolver-info contract.

## Generalizing resolver info

The packed Mercurius and direct execution suites share a three-root
dashboard request. It combines a scalar, an aliased object with two
properties and a variable-driven short list. Both suites check its
authored response bytes. Run packed cases with
`mercurius-bench.mjs measure <mode> <workload>` from the packed
fixture and the in-process controls with
`pnpm --filter ./bench run bench:measure mercurius-execute <report> multi-root`.

### Earlier accessor rewrite

Reprofile the earlier literal-accessor trial and its original baseline
on the wide packed request. In separate workers with three seconds of
warmup and six seconds of profiling, the baseline with shared getter
descriptors measured 6,645 req/s and the literal-accessor build 5,919.
Garbage collection rose from 3.80 to 18.61 active µs per request. Total
active CPU rose from 150.95 to 169.08 µs per request. Resolver-info
construction rose from 0.29 to 0.58 µs in the HTTP profile. The largest
observed difference was GC, consistent with allocating accessor
functions per invocation. Isolated constructor timing had missed
that cost.

### Dispatch and data-property trials

In the serial short screen, the run-64 baseline measured 57,781
(57,435–58,128) req/s on hello. A shared data-property constructor
that selected operation metadata during construction measured 57,251
(56,229–58,272). Mixed-192 improved from 1,434 (1,431–1,438) to
1,853 (1,846–1,860) req/s. The variant that passes prepared metadata
into the shared constructor measured 59,899 (59,765–60,032) on hello.

The removal trial sent the isolated scalar root through the ordinary
resolver table with the same data properties. It measured 54,437
(53,061–55,813) req/s on hello and 35,341 (35,072–35,611) on
multi-root. Keeping the native plain dispatch measured 35,592
(35,269–35,915) on multi-root. The packed CJS in-process hello went
from 0.169 µs with the plain dispatch to 0.555 µs with the ordinary
dispatch. The ordinary path must construct a native resolver view
and run regular field completion. Keep the native plain dispatch
under the LLP 0011 eligibility conditions. Both dispatch paths
construct the same resolver-info shape.

### Final comparison

On Apple M3 Ultra and Node 22.23.5, run Mercurius 16.13.0 workers
one at a time in ABBA order, with the same resolver hooks, 64
connections, five seconds of warmup and ten seconds of measurement.
Reverse the workload order for the last two groups. All cases
matched their authored response hashes. Values are medians and
observed ranges in requests per second.

| Packed workload | Run 64 | Shared data properties | Change | p99 before → after |
|---|---:|---:|---:|---:|
| Native hello control | 60,063 (59,021–61,104) | 58,800 (58,195–59,405) | −2.10% | 2 → 2 ms |
| Shim hello | 58,615 (58,343–58,887) | 58,896 (58,864–58,928) | +0.48% | 2 → 2 ms |
| Shim wide | 6,719 (6,683–6,755) | 6,774 (6,766–6,782) | +0.82% | 18 → 18 ms |
| Shim mixed-192 | 1,464 (1,459–1,470) | 1,861 (1,856–1,865) | +27.09% | 83 → 63 ms |
| Shim multi-root | 32,883 (32,729–33,036) | 35,910 (35,879–35,940) | +9.21% | 3 → 3 ms |

Native execution is identical in both fixtures. The final shim
hello is 0.16% ahead of its matched native median and 0.54% below
the pooled native median of 59,213 req/s. That movement is small
relative to the overall control range. The final wide CPU profile
measured 150.44 active µs per request, including 3.56 in GC and 0.11
in resolver-info construction.

The packed CJS in-process probe extends the wide fixture with an
explicit callback on `Friend.name` at all 500 list positions. Check
authored bytes before and after timing. Compare the property-returning
callback with a callback that also reads the field name and indexed
path. Both runs reuse the schema, parsed document and context. Take
four 260 ms laps per worker with two workers per build, reversing case
order between builds. The callback without info reads measured 1,692
(1,665–1,703) → 4,912 (4,563–4,959) ops/s. The callback with info
reads measured 1,476 (1,467–1,496) → 4,820 (4,514–4,941) ops/s.
Use the common constructor for nested fields as well as roots.

## V8 pipeline diagnostics

Build the workspace and run [the V8 probe](../bench/v8-probe.mjs) under
Node with its native syntax enabled. It first checks the fixture's exact
response bytes and validation result. Its final inventory distinguishes
fast and dictionary properties, packed and holey arrays, numeric and
tagged elements, and shared maps. The optimization status values are
raw V8 bitmasks for the running version.

```sh
pnpm run build
pnpm exec node --allow-natives-syntax --trace-opt --trace-deopt \
  --trace-file-names --log-ic --log-code --log-maps --log-maps-details \
  --no-logfile-per-isolate --logfile=/tmp/gqqql-v8.log \
  bench/v8-probe.mjs execute '^Mercurius wide$'
pnpm exec node --allow-natives-syntax --trace-elements-transitions \
  --print-bytecode --print-bytecode-filter=completePropertyLeafPrefix \
  bench/v8-probe.mjs execute '^(Mercurius wide|numeric lists)$'
pnpm exec node --allow-natives-syntax --cpu-prof --cpu-prof-dir=/tmp \
  bench/v8-probe.mjs serialize '^Mercurius wide$'
```

Other probe stages are `parse`, `web-parse`, `validate`, `pipeline`,
and `jit-wide`. Set `GQQQL_V8_LAPS` to adjust the number of iterations.
Read IC transitions alongside the code entries for the same process.
The trace also contains fixture preparation and runtime internals.
Use optimization events and element transitions to locate a candidate,
and run the paired uninstrumented timing separately.

### Wide execution V8 replay

[The fixed-count wide probe](../bench/wide-v8.mjs) uses warm validated
plans, checks exact output bytes, inventories the actual result,
and optionally prints the User and Friend maps. Run each engine in a
fresh process. IC log addresses can be joined to code-creation
records before grouping by function and source location. In this
V8 version `1`, `P`, and `N` denote monomorphic, polymorphic,
and megamorphic states.

```sh
pnpm run build
pnpm exec node --allow-natives-syntax --expose-gc --log-ic --log-code \
  --log-maps --log-maps-details --no-logfile-per-isolate --logfile=/tmp/wide-ic.log \
  --trace-opt --trace-deopt --trace-file-names --trace-turbo-inlining \
  bench/wide-v8.mjs 'gqqql native' 1800
GQQQL_V8_MAPS=1 pnpm exec node --allow-natives-syntax --expose-gc \
  --trace-gc-nvp --trace-pretenuring-statistics \
  bench/wide-v8.mjs 'gqqql shim' 18000
```

Use a separate log for `graphql-jit` and the native CJS control
(`gqqql native CJS`). The [site comparison](0009-execution.guide.md#v8-site-comparison-against-the-compiled-wide-query)
matches the generated handlers to the interpreter. It uses
`--print-bytecode` to identify literal and closure operations,
and `--trace-turbo --trace-turbo-filter=completeObjectArray`
to follow allocations through escape analysis. Trace files belong
outside the checkout. The paired benchmarks run without tracing.

Two fixed-work processes per engine warmed 3,000 calls and forced a
collection before each window of 18,000 measured calls. The table
sums V8's allocation, promotion, and stop-the-world pause values
between the run markers and divides by the count. It excludes the
uncollected allocation after the last logged GC. The Inspector
sampling run is separate and includes objects collected during its
window. Allocation quantities use decimal kB.

| Wide engine | V8 allocated kB/request | Inspector sampled kB/request | Promoted bytes/request | GC pause µs/request | Major collections per window |
|---|---:|---:|---:|---:|---:|
| Native | 164.8–164.8 | 165.7 | 1.0–1.1 | 1.07–1.13 | 0 |
| Native CJS | 164.6–164.8 | | 1.2 | 1.04–1.18 | 0 |
| Shim | 167.6–172.9 | 168.6 | 52,121–52,252 | 13.18–13.22 | 14 |
| graphql-jit | 353.5–365.8 | 301.1 | 3.3 | 1.79–2.27 | 0 |

The shim spends roughly 12 µs more pause time per request than
native at fixed work even though it allocates a similar number of
bytes. Native CJS also has negligible promotion, so the module
format does not account for the shim behavior in this control.
The compiled run allocates more than either interpreter run and
promotes little. The recorded promotion and pause counts explain
why allocation volume alone does not identify the Float trial's
tail risk. The traces do not identify which specific surviving
objects caused old-space growth.

The [current execution scoreboard](#in-process-pipeline) holds the
warm timing snapshot, and the [packed scoreboard](#fastify-and-packed-mercurius)
holds the HTTP measurements. The allocations above were sampled
during the V8 investigation.

### Shim wide result list promotion

On Node 22.23.5, replay `bench/wide-v8.mjs` for 18,000 warm requests
per process. The generation census examines one request in 257
without retaining its result. The rich native CJS control registers
the same root callback in `resolvers` instead of `plainResolvers`.
Both controls and the packed run check the authored response.

```sh
GQQQL_V8_GENERATIONS=1 pnpm exec node --allow-natives-syntax --expose-gc \
  --trace-gc-nvp bench/wide-v8.mjs 'gqqql shim' 18000
GQQQL_V8_HEAP_SAMPLE=/tmp/wide-surviving.heapprofile \
  pnpm exec node --allow-natives-syntax --expose-gc bench/wide-v8.mjs 'gqqql shim' 18000
GQQQL_V8_ARRAY_SNAPSHOT=/tmp/wide-owner.heapsnapshot \
  pnpm exec node --allow-natives-syntax --expose-gc bench/wide-v8.mjs 'gqqql shim' 18000
```

Take the owner snapshot on the baseline or use the rich native CJS
mode. The snapshot forces a full collection, so the probe first
finds one already-old output list with young records and explicitly
pins it under `retainerProbe.oldUsersArray` during the snapshot.
That artificial root exposes the actual retaining edges. Its
lifetime does not estimate the lifetime of unpinned requests.

The old result `JSArray` holds its `elements` backing store, which
holds 100 projected User records. Each User's `friends` property
holds another old list with an element backing store pointing to
five projected Friend records. The captured graph comprised 600
56-byte records, 101 32-byte list wrappers, 16,336 bytes of array
elements and 100 40-byte User property arrays, or about 57 kB
of containers. Its strings and other shared values are outside
that sum. Marked young records can move to old space while their
owner is awaiting major collection. A live shim request or an
ever-growing cache is unnecessary for that retention.

In 69 of 70 sampled shim publications, both the users list and
the first friends list were already old. The response wrapper,
root dictionary and sampled User and Friend records were young.
The baseline TurboFan graph for `completeObjectArray` contains
`Allocate[Any, Old]` at the result's empty array literal after
escape analysis. The same graph with the shim allocator had no
old-space allocation node. The generation census identifies the
old arrays before the snapshot forces a major collection.
The rich CJS control had the same counts and promoted 51.8 kB
per request with 14 major collections. The plain CJS control
observed zero old objects in the censused cohort and the prior
fixed-count trace promoted around one byte per request.

The Inspector profile kept samples collected by major GC and
excluded those discarded by minor GC. The shim attributed
21.6 kB per request to concrete-array completion and 4.0 kB
to the String property loop, out of 26.0 kB sampled. These
allocation stacks include result records and the out-of-object
property storage visible in the snapshot. The info object
construction site attributed about 14 B per request. Omitting
info construction, dropping the signal closure, using a direct
synchronous return, or replacing and clearing the top wrapper
each left 51.9–52.1 kB promoted per request and 14 major
collections. The cause sits in the array storage, beneath
those compatibility shapes. Emptying the output list backing
references removed the repeated promotion. Scratch experiments
that changed the native array allocator also removed the steady
promotion. They are outside the shim fix.

Two mirrored runs per build measured the selected shim allocator
at the concrete object-array completion site. The native path used
its existing array literal. It had about 1.2 B/request of promotion
and zero major collections in both builds.

| Fixed-count shim measurement | Baseline | Shim allocator |
|---|---:|---:|
| Allocation per request | 168.2–172.3 kB | 177.55 kB |
| Promotion per request | 51,985–52,127 B | 1,787 B |
| Major collections per 18,000 | 14 | 0 |
| GC pause per request | 11.37–11.50 µs | 1.62–1.68 µs |
| Published requests with old users and first friends arrays | 69 of 70 | 0 of 70 |

The remaining promotion was concentrated at the start of the
measured window. The second half of the logged minor collections
promoted 1,832 bytes per process in total with the allocator.
The higher total allocation in the shim goes through the young
generation, where the results die without recurring promotion.

The warm paired sweep used six 220 ms laps per revision. Figures
below are medians across the laps. The selected wide result-only
ranges separated for both shim revisions (14,521–16,218 and
18,729–19,663 ops/s). Native wide ranged from 13,727–14,667
to 14,294–14,755 ops/s.

| Warm workload | Ops/s baseline → selected | p50 baseline → selected | p99 baseline → selected |
|---|---:|---:|---:|
| Wide, native | 14,525 → 14,694 | 66.92 → 65.96 µs | 117 → 103 µs |
| Wide, shim | 15,485 → 19,406 | 50.15 → 49.21 µs | 853 → 190 µs |
| Wide, shim and shared JSON | 9,865 → 10,915 | 87.81 → 89.08 µs | 800 → 221 µs |
| Wide with variables, shim | 15,402 → 19,190 | 50.40 → 49.56 µs | 869 → 190 µs |
| Aliased wide, shim | 16,073 → 19,692 | 48.90 → 49.17 µs | 845 → 176 µs |
| Wide, graphql-jit | 35,468 → 35,767 | 25.94 → 26.23 µs | 108 → 122 µs |

Native nested defers measured 95,479 → 94,614 ops/s and wide
stream consumption 5,944 → 6,048, with overlapping ranges.
The all-off 250-row control measured 41,893 → 42,357 and
the all-on control 41,592 → 42,609. The constructor-time method
selection trial had a native cost in the broad sweep
(98,693 → 90,344 nested defers and 6,026 → 5,665 wide streams
per second). The selected allocation site leaves the constructor
alone.

In the longer reversed-order replay, flat 50,000 measured
51.5 (50.4–52.8) → 52.2 (51.9–52.8) ops/s. The shim
resolver-info control measured 331,080 (327,323–334,116) →
326,590 (322,360–330,464) and the property control was within
1.1% with overlapping ranges.

A separate native-only sweep used six 530 ms laps per build.
Wide measured 14,420 (14,278–14,652) → 14,471
(14,375–14,592) ops/s, and flat 50,000 measured 40.4
(39.7–40.9) → 40.7 (40.2–41.1). Native wide with JSON
and the two variable controls changed between −0.6% and +0.7%
with overlapping ranges.

Packed Mercurius used fresh workers with 64 connections, a
five-second warmup and a ten-second measurement. Baseline and
allocator each ran twice in mirrored order and matched the
same authored response hash. Stock `jit: 1` and the native
control ran on both sides.

| Packed wide mode | Requests/s (range) | p50 | p99 by run |
|---|---:|---:|---:|
| Native control | 8,077 (8,074–8,081) | 7 ms | 8, 8 ms |
| Baseline shim | 8,043 (8,035–8,051) | 7 ms | 11, 11 ms |
| Shim allocator | 7,942 (7,905–7,978) | 7 ms | 15, 15 ms |
| Stock `jit: 1` | 9,585 (9,542–9,628) | 6 ms | 13, 8 ms |

The packed allocator loses 1.3% throughput and adds 4 ms to
p99 in these pairs. In a separate traced packed comparison,
the baseline promoted 4.3 B/request and the allocator 9.5 B,
with zero major collections across both workers' ten-second
windows and approximately 257 and 263 kB total allocation per
request. The packed baseline did not reproduce the steady
in-process promotion. The measured gain applies to the tight
execution replay, while the packed result has a transport
throughput and tail trade-off.

A factory using a slice of a private empty array reduced the
fixed-count allocation to 167.8 kB/request and promotion to
1.65 kB, with zero major collections. Its warm in-process shim
result improved from 16,479 to 18,501 ops/s and p99 from 780 to
166 µs, with p50 rising from 48.42 to 52.21 µs. Its packed
pairs moved from 8,005 to 7,823 req/s and from 7 to 8 ms p50.
The constructor factory advanced to the representative retest because
it had the smaller initial packed throughput loss.

#### Representative packed retest

On an M3 Ultra with Node 22.23.5, compare the packed shim from
`1fdadab` (off) with `8bdebba` (on). Both used the same Mercurius
16.13.0 driver and the cached 100-user `wide` request. Run
`pnpm exec node mercurius-bench.mjs measure shim wide` in each packed
fixture. Each arm used a fresh worker, 64 connections, a five-second
warmup and a ten-second measurement. Run six adjacent pairs serially,
reversing order after each pair. All workers matched the authored
response hash and had zero request errors, timeouts and non-2xx results.

All pair results are shown off → on. Latencies use the driver's
millisecond precision. The measured order is listed separately.

| Pair | Order | Off req/s | On req/s | Paired change | p50 (ms) | p99 (ms) |
|---|---|---:|---:|---:|---:|---:|
| 1 | Off → on | 8,022 | 7,871 | −1.89% | 7 → 8 | 8 → 15 |
| 2 | On → off | 8,023 | 7,875 | −1.84% | 7 → 8 | 12 → 15 |
| 3 | Off → on | 7,890 | 7,917 | +0.35% | 8 → 7 | 11 → 15 |
| 4 | On → off | 7,978 | 7,822 | −1.95% | 7 → 8 | 8 → 16 |
| 5 | Off → on | 7,987 | 7,953 | −0.43% | 7 → 7 | 8 → 15 |
| 6 | On → off | 8,012 | 7,927 | −1.06% | 7 → 7 | 14 → 15 |

The throughput medians were 7,999 (7,890–8,023) and 7,896
(7,822–7,953) requests/s. The median within-pair change was −1.45%
(−1.95% to +0.35%). The p99 medians were 9.5 and 15 ms, with
disjoint observed ranges of 8–14 and 15–16 ms. Every pair's p99 rose
by 1–8 ms. The stable p99 loss decides the allocator rejection even
though the throughput ranges overlap. The earlier 15,485 → 19,406
ops/s in-process gain removed a GC mode that was absent from the
representative packed baseline. Remove the factory and its completion
site lookup.

#### Allocation-site feedback and native HTTP controls

Node 22.23.5 uses V8 12.4.254.21-node.57. V8 records young-array
allocation mementos per literal site and counts those found live by
the scavenger. With enough observations and young-space capacity, a
ratio of at least 0.85 makes the site eligible for direct old-space
allocation. A tenure decision invalidates optimized code that assumed
young allocation. The TurboFan graph above locates the subsequent old
allocation at the output array literal. A previous compact shim trace
recorded 101 live mementos out of 115 and a transition to tenure.
A second replay using the packed CJS shim recorded 2,173 out of 2,173
at a maybe-tenure to tenure transition. The same literal creates
101 output arrays per wide execution. The lifetime of those arrays
at the point of scavenging determines the feedback. Faster allocation
of a particular JavaScript object shape by itself does not imply
young-generation placement.

The packed CJS replay with ordinary V8 feedback had 69 of 70 sampled
publications with both arrays old, 50,440 B/execution promoted and
21 major collections. Disabling allocation-site pretenuring as a
diagnostic gave zero old arrays in 70 samples, 1,649 B/execution
promoted and zero majors over the same 18,000 executions.
Both matched the authored response bytes. This control isolates
allocation-site feedback. No runtime flags change in the shipped build.

The CJS native control with rich resolver views reproduced the steady
promotion in-process. To test it over HTTP, run the same packed
Mercurius worker with the native-control adapter. Select either
`plainResolvers` or `resolvers` for the same root callback. Sample
the users array and first friends array at native execute return every
257th call, with `--allow-natives-syntax` and
`%InYoungGeneration`. Record measured-window GC with
`--trace-gc-nvp` and `--trace-pretenuring-statistics`. The batch
controls enable Mercurius `allowBatchedQueries` and send the same
operation 16 or 128 times per POST. Their preflight compares every
serialized result to the authored payload. The 128-operation case
uses eight connections. Its initial 64-connection run timed out and
was excluded.

| Native packed HTTP control | Native executions | Sampled outputs with old users or first friends array | Promotion per execution | Major GCs |
|---|---:|---:|---:|---:|
| Plain resolver | 88,174 | 0 of 344 | 4.2 B | 0 |
| Rich resolver | 87,812 | 0 of 342 | 5.6 B | 1 |
| Rich resolver, batch of 16 | 99,776 | 0 of 389 | 691 B | 3 |
| Rich resolver, batch of 128 | 91,392 | 0 of 356 | 59,669 B | 53 |

The native runtime can pretenure the same literal with rich views in
the tight replay. The tested HTTP controls did not reproduce it.
Batching increased total promotion substantially, yet the sampled
arrays were still young at native execute return. High promotion per
request alone does not establish pretenuring of this allocation site.
The runs distinguish transport-sensitive survival feedback from a
requirement of the shim or native rich resolver API.

### Compact breadth list completion trial

Compare the trial with `741a6e9` on the same Apple M3 Ultra and
Node 22.23.5. The [execution LLP](0009-execution.guide.md#compact-breadth-list-completion-trial)
describes the eligibility and fallback. Use separate processes in
baseline/trial/trial/baseline order. Each process uses three 435 ms
laps with the common [measurement harness](../bench/measure.mjs).
Report the two paired process medians in baseline → trial direction.
The range covers all six laps per side. Apply the same result handling
to native, shim and graphql-jit 0.10.1 for each warm comparison.
The JSON rows serialize all three. Cold JIT rows include parse,
validation, compilation, execution and serialization. The default
property flat controls use the ordinary flat fixture and omit the
explicit property callbacks in every executor. Nested defer uses
gqqql's staged result consumer as the control because graphql-jit
does not provide the staged delivery path. The fixtures check the
expected result before sampling.

| Workload | Ops/s by pair | Ops/s ranges | p99 µs by pair | p99 µs ranges |
|---|---:|---:|---:|---:|
| Warm, wide, gqqql native | 14,686 → 11,564 / 14,327 → 11,578 | 14,031–14,780 → 11,469–11,765 | 116 → 148 / 142 → 145 | 101–211 → 131–288 |
| Warm, wide, gqqql shim | 11,121 → 11,665 / 10,904 → 14,067 | 10,714–11,275 → 11,442–14,198 | 159 → 157 / 155 → 94 | 143–171 → 94–175 |
| Warm, wide, graphql-jit | 34,324 → 35,060 / 33,819 → 36,025 | 33,495–35,714 → 34,797–36,211 | 156 → 142 / 141 → 99 | 112–187 → 95–152 |
| Warm, wide, gqqql native with JSON | 9,435 → 7,997 / 9,219 → 8,084 | 9,159–9,498 → 7,541–8,098 | 236 → 1,049 / 241 → 1,033 | 217–257 → 1,007–1,058 |
| Warm, wide, gqqql shim with JSON | 7,827 → 8,040 / 7,564 → 9,176 | 7,554–7,927 → 7,935–9,232 | 1,165 → 1,050 / 1,207 → 149 | 1,149–1,278 → 148–1,062 |
| Warm, wide, graphql-jit with JSON | 15,150 → 15,206 / 14,899 → 15,195 | 14,826–15,194 → 15,058–15,259 | 200 → 194 / 194 → 185 | 170–225 → 167–201 |
| Warm, variables, gqqql native | 14,230 → 11,502 / 14,375 → 11,616 | 13,034–14,676 → 11,109–11,648 | 221 → 159 / 137 → 165 | 118–236 → 143–322 |
| Warm, variables, gqqql shim | 10,833 → 11,477 / 10,904 → 13,829 | 9,771–10,946 → 11,208–13,881 | 161 → 164 / 170 → 95 | 157–221 → 95–253 |
| Warm, variables, graphql-jit | 33,271 → 27,244 / 35,220 → 35,203 | 31,759–36,330 → 27,234–36,158 | 148 → 168 / 144 → 98 | 98–161 → 94–182 |
| Warm, aliased, gqqql native | 14,555 → 11,604 / 14,534 → 11,495 | 14,393–14,868 → 11,382–11,643 | 159 → 154 / 164 → 168 | 114–173 → 139–206 |
| Warm, aliased, gqqql shim | 11,144 → 11,576 / 10,863 → 14,132 | 10,799–11,186 → 11,184–14,170 | 155 → 158 / 174 → 93 | 146–218 → 91–168 |
| Warm, aliased, graphql-jit | 34,318 → 34,438 / 34,147 → 35,011 | 33,343–34,617 → 34,158–35,351 | 135 → 124 / 128 → 137 | 106–150 → 97–164 |
| Warm, aliased, gqqql native with JSON | 9,365 → 8,017 / 9,300 → 8,008 | 9,196–9,479 → 7,990–8,055 | 213 → 1,066 / 214 → 1,046 | 210–234 → 1,041–1,073 |
| Warm, aliased, gqqql shim with JSON | 7,772 → 8,022 / 7,811 → 9,101 | 7,662–7,831 → 8,005–9,153 | 1,223 → 1,063 / 1,165 → 158 | 1,132–1,322 → 149–1,068 |
| Warm, aliased, graphql-jit with JSON | 14,556 → 15,016 / 14,736 → 15,225 | 14,456–14,944 → 14,932–15,227 | 209 → 168 / 179 → 184 | 162–245 → 159–219 |
| Cold, catalog 144x96, gqqql pipeline | 177.2 → 163.9 / 173.5 → 165.2 | 166.4–179.1 → 160.5–167.1 | 9,158 → 11,058 / 9,165 → 10,423 | 6,627–9,544 → 10,076–11,839 |
| Cold, catalog 768x1, gqqql pipeline | 279.8 → 272.4 / 270.8 → 275.7 | 269.2–291.2 → 268.9–275.9 | 7,617 → 7,923 / 6,491 → 7,377 | 5,075–8,004 → 6,337–8,690 |
| Cold, flat 50000, gqqql pipeline | 49.7 → 52.5 / 50.1 → 52.1 | 49.3–50.4 → 52.0–53.1 | 25,229 → 24,753 / 21,184 → 24,946 | 20,419–26,664 → 23,916–26,361 |
| Cold, tree in list 24x512, gqqql pipeline | 229.8 → 220.7 / 227.1 → 222.7 | 219.0–231.2 → 212.3–225.4 | 5,175 → 5,630 / 5,340 → 5,500 | 5,107–5,535 → 4,916–5,791 |
| Cold, wide document 8192, gqqql pipeline | 146.3 → 150.1 / 151.0 → 152.2 | 143.1–153.1 → 145.7–152.5 | 8,781 → 8,598 / 8,455 → 8,717 | 8,302–11,319 → 8,314–9,137 |
| Views, flat 50000, native view | 57.9 → 63.5 / 58.4 → 63.1 | 57.1–58.8 → 63.0–64.1 | 23,108 → 20,528 / 18,342 → 20,306 | 18,053–23,775 → 20,088–22,539 |
| Views, flat 50000, shim info | 19.5 → 18.9 / 19.3 → 18.8 | 19.1–19.7 → 18.7–19.2 | 52,448 → 54,993 / 52,166 → 53,911 | 51,205–55,632 → 52,040–57,473 |
| Views, tree in list 24x512, native view | 273.4 → 254.8 / 260.9 → 257.4 | 258.8–273.7 → 248.3–261.7 | 4,095 → 4,691 / 4,487 → 4,610 | 4,038–4,497 → 4,584–5,005 |
| Views, tree in list 24x512, shim info | 41.1 → 43.5 / 40.6 → 40.7 | 40.1–41.2 → 39.8–44.0 | 25,782 → 25,150 / 25,698 → 26,248 | 25,115–26,680 → 24,094–28,774 |
| Incremental, nested defers, consume stages | 97,104 → 95,337 / 97,034 → 93,886 | 96,127–97,709 → 92,536–95,709 | 14 → 13 / 14 → 14 | 13–16 → 13–15 |
| Profile, warm execution 250, all off | 43,875 → 32,724 / 42,818 → 32,958 | 42,710–43,915 → 32,677–32,972 | 30 → 43 / 31 → 43 | 30–31 → 42–46 |
| Profile, warm execution 250, all on | 43,797 → 32,894 / 42,998 → 32,937 | 42,643–44,030 → 32,455–33,002 | 30 → 43 / 30 → 43 | 30–31 → 43–44 |
| Profile, pipeline 250, all off | 18,895 → 16,684 / 18,810 → 16,733 | 17,329–19,370 → 16,155–16,995 | 78 → 83 / 67 → 83 | 66–85 → 82–87 |
| Profile, fragment arguments pipeline 250, enabled construct | 17,240 → 14,686 / 16,207 → 15,053 | 14,922–17,288 → 14,088–15,374 | 87 → 127 / 89 → 116 | 75–115 → 100–130 |
| Default properties, flat 1000, native | 8,541 → 11,780 / 11,348 → 11,547 | 8,460–15,050 → 11,504–11,805 | 1,145 → 114 / 246 → 116 | 223–1,177 → 112–191 |
| Default properties, flat 1000, shim | 11,640 → 15,429 / 11,647 → 15,371 | 10,774–11,739 → 15,035–15,833 | 1,273 → 86 / 1,239 → 89 | 1,196–1,332 → 84–110 |
| Default properties, flat 1000, graphql-js 17 | 3,568 → 3,495 / 3,482 → 3,527 | 3,276–3,639 → 3,480–3,590 | 875 → 894 / 928 → 852 | 832–970 → 797–951 |
| Default properties, flat 1000, graphql-jit | 25,317 → 24,969 / 25,208 → 25,194 | 24,716–26,219 → 24,909–25,364 | 201 → 214 / 189 → 213 | 175–230 → 194–222 |
| Default properties, flat 50000, native | 169.4 → 219.3 / 160.4 → 219.0 | 158.8–169.9 → 215.0–223.4 | 12,201 → 7,846 / 8,744 → 6,718 | 8,449–12,977 → 6,069–7,954 |
| Default properties, flat 50000, shim | 222.0 → 285.0 / 217.0 → 284.7 | 213.5–224.6 → 280.4–292.9 | 9,832 → 5,753 / 8,458 → 5,443 | 8,374–10,634 → 4,239–6,126 |
| Default properties, flat 50000, graphql-js 17 | 67.5 → 66.1 / 69.7 → 67.4 | 67.0–69.8 → 65.6–69.1 | 18,829 → 20,273 / 17,653 → 19,197 | 17,476–20,252 → 18,403–20,391 |
| Default properties, flat 50000, graphql-jit | 488.4 → 485.9 / 485.9 → 492.5 | 483.0–498.2 → 475.0–495.6 | 5,939 → 6,285 / 5,925 → 6,409 | 5,623–6,374 → 6,002–6,899 |
| Cold compile, catalog 144x96, gqqql pipeline | 167.1 → 198.9 / 195.7 → 193.9 | 164.5–195.8 → 192.3–199.0 | 10,286 → 5,788 / 6,079 → 6,163 | 5,991–10,714 → 5,708–6,935 |
| Cold compile, catalog 144x96, graphql-js 17 pipeline | 74.1 → 74.5 / 73.2 → 75.1 | 71.4–74.7 → 72.5–75.2 | 17,107 → 17,581 / 15,573 → 14,688 | 15,272–19,002 → 14,388–17,966 |
| Cold compile, catalog 144x96, graphql-jit cold compile pipeline | 70.8 → 71.0 / 68.9 → 70.3 | 64.9–71.3 → 69.6–71.0 | 17,079 → 16,953 / 17,532 → 16,917 | 16,874–22,107 → 16,012–18,848 |
| Cold compile, flat 50000, gqqql pipeline | 55.5 → 54.7 / 50.8 → 52.8 | 50.6–55.8 → 51.6–54.9 | 19,270 → 22,534 / 25,350 → 24,382 | 18,803–26,552 → 20,381–26,573 |
| Cold compile, flat 50000, graphql-js 17 pipeline | 48.7 → 47.0 / 48.2 → 48.9 | 46.7–49.0 → 46.2–49.1 | 21,419 → 25,562 / 25,355 → 21,469 | 21,053–26,753 → 21,152–27,622 |
| Cold compile, flat 50000, graphql-jit cold compile pipeline | 134.7 → 136.6 / 133.5 → 136.3 | 130.5–135.6 → 132.9–142.6 | 12,733 → 12,748 / 12,717 → 12,836 | 12,349–14,032 → 10,234–14,344 |
| Cold compile, wide document 8192, gqqql pipeline | 157.7 → 156.0 / 150.1 → 153.2 | 149.8–158.6 → 150.6–157.3 | 7,228 → 9,769 / 10,260 → 8,478 | 7,214–12,293 → 8,125–12,510 |
| Cold compile, wide document 8192, graphql-js 17 pipeline | 54.2 → 54.8 / 55.5 → 56.2 | 53.6–56.1 → 54.7–56.3 | 19,623 → 19,407 / 18,658 → 19,315 | 18,654–20,569 → 18,657–19,808 |
| Cold compile, wide document 8192, graphql-jit cold compile pipeline | 9.1 → 10.0 / 9.6 → 9.6 | 3.4–10.3 → 3.4–10.6 | 109,784 → 94,906 / 100,206 → 110,416 | 93,739–280,876 → 94,863–283,772 |

Use the same packed Mercurius 16.13.0 [driver](../bench/compat/mercurius-bench.mjs)
for both revisions and the stock JIT comparator. Each worker handles
the cached wide query with 64 connections, five seconds of warmup and
a ten-second measurement. The authored response hash matched in
every arm. The packed latency resolution is one millisecond.

| Packed worker | Requests/s | p99 (ms) |
|---|---:|---:|
| Packed shim, pair 1, baseline first | 8,025 → 7,738 | 15 → 16 |
| Packed shim, pair 2, trial first | 7,941 → 7,784 | 11 → 16 |
| Packed native diagnostic, pair 1, baseline first | 8,103 → 7,773 | 11 → 16 |
| Packed native diagnostic, pair 2, trial first | 8,062 → 7,832 | 10 → 16 |
| Stock Mercurius JIT, run 1 | 9,400 | 13 |
| Stock Mercurius JIT, run 2 | 9,347 | 13 |

Inspector allocation sampling attributed 165.8 → 114.8 kB per
native wide operation and 167.8 → 118.1 kB per shim wide operation.
The candidate's source capture and compact leaf dispatch accounted for
28.5% and 22.3% of sampled native CPU. The fixed-count GC replay kept
native promotion near one byte per operation with zero major
collections on either side. On the shim the same replay promoted
52.2 → 40.3 kB per operation and had 14 → 12 majors over 18,000
operations. The allocation saving did not buy native wide
throughput. The unchanged native GC mode and the CPU shares locate
the loss in the scheduler and dispatch work. In the all-off leaf
fragment control, ordinary array completion remained half of sampled
CPU on both sides, with allocation nearly unchanged at 65.8 → 65.6
kB per operation. That control also pays for changes to the general
scheduler without entering the compact route.

The flat 50,000-row warm default-property fixture gained 29.5% and
36.6% in the two native pairs with a lower p99 in both. Its shim gained
28.4% and 31.2%. The ordinary flat pipeline includes registered
callbacks and is a separate control. The mixed wide selection lost
19.2–21.3% natively without JSON and 12.3–15.2% with JSON. Its
native JSON p99 exceeded one millisecond in both trial pairs. The
packed shim lost 3.6% and 2.0%, with p99 16 ms in both trial workers
against 15 and 11 ms in the respective baselines. The all-off profile
lost 23.0–25.4% on its warm control, even though its fragment selection
does not enter compact completion. The all-on counterpart had a
similar loss. These regressions decide the rejection.

The cold catalog control changes direction between the broad
sequence and the separate sequence with cold JIT compilation. The
cold 8,192-field native pipeline ranges overlap in both sequences.
At the slowest cold compile rates each lap contains few operations,
so its reported p99 is a coarse order statistic. The packed runs
and native wide and profile controls suffice to reject the trial.

### Handwritten leaf accessor trial

Compare runtime `f582daa` with the [fixed handwritten sites](0009-execution.guide.md#handwritten-leaf-property-accessors).
The one-literal variant did not split the feedback and stops at
the IC screen. Use Node 22.23.5 on Apple M3 Ultra and serial
ABBA processes. The mixed sweep uses three 270 ms laps per worker
and retains GraphQL.js 17 and graphql-jit references where available.
The isolated shim uses three 380 ms laps. The 50,000-row assay uses
the existing flat fixture's default root properties without passing
resolver callbacks, with a 500 ms warmup and three 450 ms laps.
The cold 8,192-field pipeline includes fresh parsing, validation,
plan building, execution and JSON.

Packed Mercurius 16.13.0 runs the same shim integration and
response hashes at 64 connections, warming for 5 seconds and
sampling for 10 seconds per worker. Match each packed execution
artifact to its unpacked build. All in-process arms check authored
result bytes. In-process p99 is in microseconds. Packed p99 is
in milliseconds at autocannon's resolution.

| Workload | Baseline → fixed median rate (observed ranges) | Rate by pair, baseline → fixed | p99 by pair, baseline → fixed |
|---|---|---|---|
| Mixed native wide | 14,546 (14,172–14,779) → 14,567 (14,496–14,729) | 14,600 → 14,655 / 14,493 → 14,521 | 122.1 → 118.9 / 133.1 → 126.9 |
| Mixed native wide with variables | 14,548 (14,256–14,746) → 14,617 (14,447–14,781) | 14,487 → 14,610 / 14,608 → 14,735 | 164.4 → 142.9 / 119.4 → 117.5 |
| Mixed shim wide | 16,065 (15,442–16,301) → 16,294 (16,122–16,361) | 15,528 → 16,256 / 16,144 → 16,356 | 833.1 → 822.8 / 789.7 → 806.7 |
| Mixed shim wide with variables | 16,002 (15,737–16,111) → 15,950 (15,545–16,291) | 16,036 → 15,975 / 15,972 → 15,926 | 827.0 → 839.3 / 834.6 → 830.3 |
| Native warm 50,000 default properties | 225 (221–230) → 219 (215–229) | 225 → 222 / 227 → 218 | 9,327 → 9,493 / 8,769 → 9,034 |
| Native cold 8,192-field pipeline | 151 (149–157) → 152 (139–154) | 155 → 146 / 150 → 153 | 8,702 → 8,327 / 8,516 → 8,550 |
| Isolated shim wide | 19,919 (19,211–20,559) → 20,352 (19,872–20,966) | 19,503 → 20,198 / 20,265 → 20,618 | 120.8 → 125.6 / 116.0 → 118.5 |
| Isolated shim wide with variables | 19,309 (18,967–19,694) → 20,133 (19,906–20,415) | 19,235 → 20,108 / 19,364 → 20,360 | 195.3 → 201.5 / 178.1 → 182.1 |
| Packed shim wide | 7,991 (7,952–8,031) → 8,070 (8,068–8,072) | 7,952 → 8,068 / 8,031 → 8,072 | 10 → 14 / 8 → 8 |
| Packed shim wide with variables | 7,660 (7,611–7,708) → 7,769 (7,758–7,779) | 7,708 → 7,758 / 7,611 → 7,779 | 16 → 15 / 16 → 15 |

The rates are operations per second in-process and requests per
second packed. The result-only native gains are at most 0.9% in
both pairs. Native wide with common JSON moved 9,389 → 9,283 and
9,093 → 9,236 ops/s. Wide with variables and JSON moved
9,340 → 9,462 and 9,200 → 9,325. Shim wide with common JSON
in isolation gained 1.7% and 4.1%, with lower tails, but the
isolated variables-and-JSON rate changed direction and its p99
was 232.1 → 251.3 and 233.8 → 235.6 µs. The unchanged wide
graphql-jit control itself varied by −13.8% and +1.9%; report
same-engine pairs rather than infer a change to the compiled
reference gap from those movements.

Repeat the property-only list and the cold controls in three
serial pairs in AB, BA, AB order. Use three 650 ms flat and
480 ms cold laps per worker.

| Repeat fixture | Baseline → fixed median ops/s (observed ranges) | Process medians by pair, baseline → fixed |
|---|---|---|
| Native warm 50,000 default properties | 222.7 (210.4–225.4) → 218.4 (209.1–220.8) | 222.2 → 219.1 / 222.6 → 215.2 / 223.0 → 214.8 |
| Native cold 8,192-field pipeline | 149.6 (143.5–154.7) → 153.3 (144.3–156.0) | 152.0 → 155.0 / 149.0 → 154.4 / 149.6 → 151.1 |
| Cold feature profile 250, all off | 19,240 (18,868–19,499) → 19,199 (18,599–19,668) | 19,268 → 19,488 / 19,131 → 19,126 / 19,368 → 19,157 |

The cold ranges overlap. The 8,192-field reference also rose
from 53.7 to 55.9 ops/s and does not support a cold win.
The all-off pipeline lost throughput in the mixed sweep
(12,999 → 12,145 ops/s) and was within 0.3% in the dedicated
repeat. The flat loss repeats, and the packed wide tail does
not hold in both orders. Reject and fully remove the trial.

#### Captured-key repeat

Repeat the original ABBA matrix with a freshly timed baseline
and [source-only, key-capturing accessors](0009-execution.guide.md#bind-the-exact-property-key-once).
The harness and timing windows are the same as the first
comparison. Packed response bytes and artifact identity are
checked again. The p99 units are unchanged.

| Workload | Baseline → captured median rate (observed ranges) | Rate by pair, baseline → captured | p99 by pair, baseline → captured |
|---|---|---|---|
| Mixed native wide | 14,320 (13,549–14,646) → 14,131 (13,844–14,427) | 14,242 → 13,949 / 14,555 → 14,386 | 167.6 → 116.5 / 121.4 → 127.2 |
| Mixed native wide with variables | 14,333 (13,826–14,696) → 14,010 (12,944–14,494) | 14,555 → 14,366 / 13,893 → 13,855 | 118.2 → 109.2 / 121.1 → 124.1 |
| Mixed shim wide | 16,021 (15,602–16,384) → 16,150 (15,472–16,295) | 15,823 → 16,250 / 16,211 → 16,050 | 813.8 → 818.0 / 811.1 → 846.0 |
| Mixed shim wide with variables | 15,928 (14,399–16,079) → 15,977 (13,848–16,103) | 15,968 → 16,050 / 15,889 → 15,217 | 829.1 → 816.3 / 848.8 → 893.0 |
| Native warm 50,000 default properties | 215 (214–219) → 210 (205–217) | 216 → 215 / 215 → 208 | 9,149 → 9,621 / 9,638 → 9,222 |
| Native cold 8,192-field pipeline | 152 (148–154) → 155 (153–157) | 151 → 153 / 152 → 157 | 8,392 → 8,173 / 8,115 → 8,364 |
| Isolated shim wide | 19,419 (18,874–19,878) → 19,779 (19,595–20,108) | 19,766 → 19,831 / 19,073 → 19,728 | 117.6 → 134.5 / 136.9 → 116.5 |
| Isolated shim wide with variables | 19,176 (18,721–19,704) → 19,524 (18,541–19,598) | 18,722 → 19,443 / 19,480 → 19,548 | 202.5 → 199.0 / 211.0 → 191.9 |
| Packed shim wide | 7,925 (7,914–7,937) → 8,053 (7,991–8,115) | 7,914 → 7,991 / 7,937 → 8,115 | 14 → 15 / 13 → 8 |
| Packed shim wide with variables | 7,719 (7,713–7,725) → 7,733 (7,730–7,737) | 7,725 → 7,737 / 7,713 → 7,730 | 16 → 16 / 16 → 16 |

The isolated shim with common JSON gained 1.6% and 1.2%
on wide, with p99 170.6 → 190.0 and 199.5 → 185.8 µs.
With variables, its JSON rates moved 10,811 → 11,091 and
11,134 → 11,042, and p99 moved 247.3 → 240.7 and
264.0 → 248.9 µs. The all-off cold pipeline medians were
18,752 → 18,897 ops/s. The cold 8,192-field reference also
rose from 54 to 55 ops/s, with overlapping ranges. Capturing
the property name is enough to split the load feedback, but
the captured-key version also loses on the property-only list
and brings no repeatable mixed native wide gain. Reject it.

### Object-list storage trials

Use runtime `4359ce4` on Apple M3 Ultra with Node 22.23.5 and
V8 12.4. Replay baseline, queue buffer, smaller position, smaller
position, queue buffer, baseline in fresh serial workers. Each
has three 270 ms mixed laps, three 380 ms isolated shim laps,
and three 450 ms default-property flat laps. The cold 8,192
case always builds a fresh document and plan and includes JSON.
Warm wide result rows exclude JSON. The staged cases drain all
payloads. See the [storage layouts](0009-execution.guide.md#per-item-breadth-queue-storage).

| Workload | Baseline rate (range) | Queue buffer rate (range) | Smaller position rate (range) |
|---|---:|---:|---:|
| Mixed native wide | 14,836 (14,472–14,895) | 14,453 (14,213–14,686) | 14,472 (12,969–14,578) |
| Mixed native wide with variables | 14,565 (14,329–14,783) | 14,522 (13,617–14,710) | 14,467 (13,965–14,584) |
| Mixed shim wide | 12,526 (12,294–12,729) | 12,346 (11,213–12,521) | 12,221 (10,859–12,545) |
| Mixed shim wide with variables | 12,319 (11,562–12,436) | 12,373 (12,049–12,538) | 12,301 (12,259–12,332) |
| 50,000 default properties | 224 (218–230) | 206 (201–212) | 222 (211–231) |
| Nested defer, native | 97,146 (94,933–97,754) | 97,381 (91,908–99,833) | 97,075 (90,610–98,626) |
| Nested defer, parser-owned shim | 95,502 (87,794–102,633) | 103,733 (95,318–104,450) | 101,019 (97,832–103,931) |
| Object stream, native | 15,272 (12,801–16,158) | 16,107 (15,601–16,378) | 15,855 (15,641–16,185) |
| Cold 8,192-field pipeline | 150 (144–154) | 153 (147–155) | 151 (148–155) |
| Isolated shim wide | 19,691 (19,350–20,009) | 19,912 (19,880–20,257) | 20,274 (20,082–20,414) |
| Isolated shim wide with variables | 19,589 (18,955–19,752) | 19,396 (18,892–19,512) | 19,526 (18,625–19,756) |
| Warm feature profile 250, all off | 42,883 (41,908–43,474) | 41,674 (40,869–42,342) | 41,054 (40,415–42,219) |
| Packed shim wide | 7,973 (7,945–8,002) | 7,994 (7,956–8,033) | 8,003 (7,975–8,032) |
| Packed shim wide with variables | 7,696 (7,694–7,697) | 7,630 (7,615–7,644) | 7,751 (7,732–7,770) |

Rates are operations per second in process and requests per
second packed. Mercurius 16.13.0 uses 64 connections, 5 seconds
of warmup and 10 seconds of sampling per worker. The packed
execution artifacts and response hashes match their arms.

| Shim p99 | Queue buffer pairs, before → trial | Smaller position pairs, before → trial |
|---|---|---|
| Isolated wide, µs | 131.8 → 138.5 / 116.9 → 132.1 | 131.8 → 74.7 / 116.9 → 76.7 |
| Isolated wide with variables, µs | 208.4 → 182.2 / 194.1 → 196.0 | 208.4 → 108.0 / 194.1 → 136.7 |
| Packed wide, ms | 12 → 13 / 15 → 14 | 12 → 8 / 15 → 13 |
| Packed wide with variables, ms | 16 → 16 / 16 → 16 | 16 → 15 / 16 → 15 |

The queue buffer lost 2.6% on native wide in both orders.
Default-property flat lost 10.1% and 4.9%, with separated
ranges, and the native wide p99 increased 23.5% and 37.7%.
Reject it. Source-property IC states held, but eliminating the
target literal did not produce a comparable total allocation
saving on wide. The larger group buffer still grows and stores
three cells per item.

Repeat the smaller-position mixed matrix in ABBA order with
three 360 ms laps and use three 650 ms flat laps. The initial
two native-wide pairs lost 2.1% and 2.9%. The repeat narrows
that loss. Cold 8,192, nested defer and the large flat list
do not show a repeatable penalty.

| Repeat fixture | Baseline → smaller median ops/s (range) | Process medians by pair, before → trial |
|---|---|---|
| Mixed native wide | 14,615 (14,250–14,907) → 14,479 (14,256–14,657) | 14,443 → 14,410 / 14,788 → 14,549 |
| Mixed native wide with variables | 14,744 (13,191–14,873) → 14,522 (14,377–14,679) | 14,730 → 14,447 / 14,758 → 14,595 |
| Mixed shim wide | 12,485 (12,411–12,522) → 12,421 (11,683–12,692) | 12,485 → 12,295 / 12,484 → 12,511 |
| 50,000 default properties | 213 (208–218) → 220 (216–222) | 212 → 218 / 217 → 221 |
| Nested defer, native | 95,010 (90,878–96,812) → 97,334 (96,220–98,963) | 96,245 → 97,589 / 93,234 → 96,376 |
| Cold 8,192-field pipeline | 154 (150–156) → 152 (149–154) | 155 → 153 / 154 → 151 |
| Warm feature profile 250, all off | 41,810 (40,106–42,851) → 40,445 (40,070–43,231) | 42,763 → 40,180 / 41,536 → 42,537 |

On warm all-off, the initial pairs were 43,353 → 41,647 and
42,573 → 40,509 ops/s. Three of four pairs lose 3.9–6.0%.
The smaller position has a real allocation saving and lower
packed wide p99 in both pairs. Those gains do not offset the
repeatable risk on the general native path. Reject both changes.

The fixed-count V8 trace covers 18,000 warm wide operations
per arm. Native allocation summed between GC events is 164.6,
164.6 and 159.8 kB/op for baseline, buffer and smaller position.
Native promotion stays near one byte/op with zero majors.
The corresponding shim values are 168.2, 171.8 and 162.6
kB/op. Shim promotion stays near 52 kB/op with 14 majors in
each arm. The isolated tail improvements do not establish a
reduction in promotion or major collections. The compiler
diagnostic and the sample agree that a smaller position saves
bytes, while replacing the target with more queue cells does
not reduce the whole wide allocation footprint.

### Plan-bound scalar completion trials

Compare runtime `036aebc` with [plan binding and generic direct
coercion](0009-execution.guide.md#plan-bound-property-serializers)
on Apple M3 Ultra and Node 22.23.5. The first replay uses serial
baseline, bound built-ins, combined, combined, bound built-ins,
baseline workers. Each worker has three 270 ms mixed laps, three
380 ms isolated shim laps, and three 450 ms default-property flat
laps. Cold 8,192 charges fresh parse, validation, planning and
execution with JSON. Wide warm rates below omit JSON. Nested
defer and object stream drain all payloads.

| Workload | Baseline rate (range) | Bound built-ins (range) | Combined (range) |
|---|---:|---:|---:|
| Mixed native wide | 14,383 (13,695–14,517) | 14,323 (14,203–14,475) | 14,465 (13,928–14,740) |
| Mixed native wide with variables | 14,072 (13,471–14,255) | 14,312 (12,670–14,387) | 14,409 (13,597–14,557) |
| Mixed shim wide | 12,209 (11,879–12,441) | 12,323 (12,199–12,456) | 12,394 (12,135–12,687) |
| Mixed shim wide with variables | 12,071 (11,953–12,249) | 12,187 (11,124–12,368) | 12,335 (12,068–12,486) |
| 50,000 default properties | 212 (202–224) | 216 (211–219) | 224 (214–225) |
| Nested defer, native | 95,972 (94,525–97,335) | 95,694 (93,820–96,817) | 93,977 (92,391–95,642) |
| Nested defer, parser-owned shim | 102,455 (101,520–103,806) | 100,327 (99,726–101,586) | 101,433 (98,849–102,293) |
| Object stream, native | 15,458 (15,235–15,848) | 15,654 (15,208–15,790) | 15,368 (14,736–15,886) |
| Cold 8,192-field pipeline | 148 (147–152) | 150 (145–151) | 148 (141–153) |
| Isolated shim wide | 19,540 (19,039–20,208) | 19,770 (19,654–20,080) | 19,863 (19,309–20,294) |
| Isolated shim wide with variables | 19,473 (18,768–19,881) | 19,659 (19,310–20,053) | 19,203 (18,770–19,405) |
| Custom scalar registry | 6,776 (6,724–6,850) | 6,735 (6,462–6,834) | 8,075 (7,692–8,166) |
| Built-ins and enum | 10,775 (10,704–11,096) | 10,606 (10,207–10,911) | 11,986 (11,904–12,034) |
| Float column | 20,662 (19,955–21,565) | 20,884 (20,642–21,298) | 22,807 (22,291–23,106) |

Packed Mercurius 16.13.0 uses the same worker sequence, 64
connections, a five-second warmup and ten seconds of sampling.
Artifacts and authored response hashes match their arms. Packed
rates are requests per second; in-process rates are operations
per second. Isolated p99 is in microseconds and packed p99 uses
the load tool's millisecond resolution.

| Shim control | Bound built-ins pairs, baseline → trial | Combined pairs, baseline → trial |
|---|---|---|
| Isolated wide p99, µs | 126.1 → 118.1 / 128.2 → 121.0 | 126.1 → 123.5 / 128.2 → 117.3 |
| Isolated variables p99, µs | 191.8 → 190.2 / 199.1 → 200.3 | 191.8 → 192.1 / 199.1 → 202.5 |
| Packed wide req/s | 7,963 → 8,005 / 8,039 → 7,979 | 7,963 → 8,019 / 8,039 → 8,022 |
| Packed wide p99, ms | 8 → 8 / 8 → 8 | 8 → 11 / 8 → 15 |
| Packed variables req/s | 7,691 → 7,676 / 7,660 → 7,700 | 7,691 → 7,719 / 7,660 → 7,729 |
| Packed variables p99, ms | 16 → 16 / 16 → 16 | 16 → 16 / 16 → 16 |

Plan binding alone has no consistent gain on native wide or
wide with variables. The two parser-owned nested-defer shim
rates fall 1.4% and 3.2%. The combined version gains 18.9% and
19.2% on registry-backed wide columns, yet packed wide p99
rises in both orders. Reject those two versions. The Float
gains come from the generic path with the same Float validator.

#### Generic column binding alone

Restore the existing built-in dispatch and remove the plan-side
weak table. Retain lazy generic column binding. Repeat the same
matrix in serial ABBA order with fresh baselines and matching
artifacts. Report rate ranges and both worker pairs.

| Workload | Baseline → generic median rate (range) | Worker medians by pair, before → trial |
|---|---|---|
| Mixed native wide | 14,117 (13,047–14,693) → 14,138 (13,705–14,636) | 14,249 → 14,045 / 13,985 → 14,214 |
| Mixed native wide with variables | 14,296 (13,865–14,625) → 14,339 (13,224–14,600) | 14,594 → 13,882 / 14,261 → 14,407 |
| Mixed shim wide | 12,329 (11,200–12,547) → 12,297 (12,157–12,560) | 12,382 → 12,327 / 12,276 → 12,240 |
| Mixed shim wide with variables | 12,412 (11,877–12,629) → 12,321 (12,243–12,504) | 12,561 → 12,475 / 12,177 → 12,283 |
| 50,000 default properties | 208 (205–221) → 222 (216–226) | 216 → 226 / 207 → 218 |
| Nested defer, native | 96,195 (94,221–96,865) → 97,005 (94,273–97,631) | 96,038 → 97,427 / 96,773 → 95,669 |
| Nested defer, parser-owned shim | 101,720 (94,265–103,196) → 102,370 (102,088–104,215) | 101,278 → 102,145 / 102,234 → 102,452 |
| Cold 8,192-field pipeline | 148 (146–150) → 147 (144–151) | 147 → 147 / 148 → 148 |
| Isolated shim wide | 19,725 (19,007–20,480) → 19,771 (17,892–19,976) | 19,523 → 19,913 / 20,374 → 18,483 |
| Isolated shim wide with variables | 19,252 (18,826–19,428) → 19,576 (19,269–20,037) | 19,284 → 19,288 / 19,220 → 20,000 |
| Custom scalar registry | 6,762 (6,601–6,828) → 7,998 (7,490–8,123) | 6,771 → 8,063 / 6,758 → 7,875 |
| Built-ins and enum | 10,906 (10,857–11,024) → 11,811 (11,322–12,035) | 11,015 → 11,970 / 10,867 → 11,334 |
| Float column | 20,767 (20,583–21,046) → 22,295 (21,454–22,873) | 20,970 → 22,838 / 20,756 → 21,630 |
| Packed wide | 8,053 (8,030–8,077) → 7,931 (7,925–7,936) | 8,077 → 7,936 / 8,030 → 7,925 |
| Packed wide with variables | 7,675 (7,675–7,676) → 7,712 (7,686–7,739) | 7,675 → 7,739 / 7,676 → 7,686 |

Isolated shim wide p99 moved 113.9 → 135.7 and
111.5 → 104.7 µs. Variables moved 188.2 → 196.3 and
192.5 → 198.8 µs. Packed wide p99 moved 11 → 13 and
13 → 12 ms, and packed variables p99 stayed at 16 ms.

Repeat the isolated and packed wide controls in fresh serial
ABBA workers. Use 520 ms in-process laps and the same packed
warmup, load and measurement windows.

| Shim repeat | Baseline → trial rate range | Rate by pair, before → trial | p99 by pair, before → trial |
|---|---|---|---|
| Isolated wide | 20,101 (19,219–20,292) → 19,712 (19,013–20,271) | 20,000 → 19,547 / 20,154 → 20,080 | 113.5 → 115.6 / 113.0 → 126.0 µs |
| Isolated wide with JSON | 11,301 (11,198–11,357) → 11,023 (10,931–11,251) | 11,263 → 10,993 / 11,327 → 11,032 | 195.5 → 186.4 / 196.4 → 183.7 µs |
| Isolated variables | 19,586 (19,116–19,664) → 19,302 (18,666–19,406) | 19,566 → 19,142 / 19,607 → 19,405 | 185.2 → 190.3 / 197.1 → 178.5 µs |
| Isolated variables with JSON | 11,136 (10,993–11,225) → 11,070 (11,000–11,182) | 11,181 → 11,017 / 11,085 → 11,159 | 237.6 → 241.5 / 249.6 → 235.3 µs |
| Packed wide | 8,010 (7,994–8,026) → 8,018 (8,012–8,025) | 8,026 → 8,012 / 7,994 → 8,025 | 11 → 9 / 15 → 14 ms |

Generic-only binding improves the registry workload by 19.1%
and 16.5%. The packed wide tail loss does not repeat. The
isolated wide JSON throughput loss does repeat at 2.4% and 2.6%,
and the result-only isolated wide tail increases in both repeat
pairs. Reject the generic-only version on the matched set.

### Compact breadth list diagnosis

Rebuild the original trial on a local branch against `b543a1b`.
Profile the native wide and default-property flat 50,000 operations
in isolated Node 22.23.5 processes on the same M3 Ultra. Check the
authored bytes before and after each run. Capture CPU samples every
100 µs in a 1.4 s run after a warmup and explicit collection. In
separate runs record `--log-ic --trace-deopt --trace-opt` and mark
the measured window. Keep instrumentation out of the timing runs.
Counts below come from a separate counter build.

| Native operation | Old array completion CPU | Trial capture CPU | Trial compact leaf CPU | Admitted runs | Captured rows | Materializations |
|---|---:|---:|---:|---:|---:|---:|
| Wide | 42.5% | 29.4% | 23.2% | 100 | 500 | 0 |
| Flat 50,000 | 51.7% | 38.1% | 22.6% | 1 | 50,000 | 0 |

The previous trial also sampled 165.8 → 114.8 kB allocation on
native wide, while its native promotion and major-collection counts
were essentially unchanged. The CPU share tables describe where
sampled time moves, while the paired timings measure the net effect.

V8 logged `readFieldProperty` as monomorphic then megamorphic
(`0 → 1 → N`) on wide with `friends` and `id` on two receiver maps.
Flat reached the same state with `id` and `label` on one map.
The trial's keyed result store in `resolveInline` also reached
`N` on both. The `queuedWork` depth, scope and type loads in wide
changed from monomorphic to polymorphic (`1 → P`) with two Work
maps. Preseeding `inline: undefined` in Work made the depth load
monomorphic and left the generic property load unchanged.
Wide moved only 18,269 → 18,542 and 18,874 → 19,144 ops/s in
the shape-only pairs. The wide baseline and original trial each
logged one warmup `collect` wrong-map deoptimization and zero
deoptimizations in the marked measurement. The flat trial's
`resolveInline` feedback bailout and `readFieldProperty`
wrong-name bailout were warmup events. Recurring deoptimization
does not explain wide's loss.

Disable compact admission entirely in an otherwise unchanged trial
build. Isolated wide moved 20,358 → 20,584 and 20,113 → 20,188
ops/s against baseline. This control retains the general queue
changes while removing capture and compact dispatch. The separate
shape-only and blocked-admission runs have a different warmup and
code cache from the original multi-workload trial. Their rates
measure the interventions in isolated processes. A mixed 32-row
fixture with an explicit second-column callback materialized once,
whereas neither target workload did.

Sweep synthetic two-leaf lists split across groups with about
2,400 total leaf rows. The parent count changes with width. Also
measure single lists and a six-by-8,192 comparison near 50,000
total leaf rows. Use three laps in each process and
baseline/trial/trial/baseline process order. The first sweep used
145–155 ms laps, and the larger sweep used 230 ms. All rates are
ops/s in baseline → trial direction.

| Leaf grouping | Pair 1 ops/s | Pair 2 ops/s | Baseline → trial ranges |
|---|---:|---:|---:|
| 1 per group | 2,796 → 2,151 | 2,744 → 2,174 | 2,612–2,806 → 2,082–2,186 |
| 2 per group | 4,006 → 3,410 | 4,105 → 3,433 | 3,829–4,176 → 3,307–3,471 |
| 5 per group | 5,387 → 4,449 | 5,322 → 4,551 | 5,137–5,424 → 4,079–4,688 |
| 8 per group | 5,749 → 4,904 | 5,808 → 5,242 | 5,319–5,873 → 4,659–5,280 |
| 16 per group | 6,533 → 5,735 | 6,431 → 5,779 | 6,235–6,600 → 5,429–5,934 |
| 32 per group | 6,687 → 6,062 | 6,728 → 5,991 | 6,525–6,866 → 5,757–6,117 |
| 64 per group | 6,765 → 6,298 | 6,701 → 6,307 | 6,527–6,857 → 6,155–6,366 |
| 128 per group | 6,621 → 6,187 | 6,819 → 6,084 | 6,500–6,873 → 5,948–6,239 |
| 256 per group | 7,095 → 6,525 | 6,909 → 6,323 | 6,870–7,211 → 6,114–6,575 |
| 512 per group | 6,243 → 6,063 | 6,270 → 6,137 | 6,087–6,318 → 5,815–6,175 |
| 1024 per group | 7,655 → 7,434 | 7,789 → 7,552 | 7,609–7,998 → 7,211–7,660 |
| 2400 per group | 6,805 → 6,128 | 6,916 → 6,392 | 6,721–7,006 → 5,899–6,409 |
| Single 2,400 ID + String | 6,919 → 6,349 | 6,998 → 6,395 | 6,788–7,014 → 6,092–6,412 |
| Single 8,192 ID + String | 1,892 → 1,828 | 1,929 → 1,878 | 1,837–1,942 → 1,795–1,916 |
| Single 8,192 Int + String | 2,046 → 1,957 | 1,986 → 1,898 | 1,891–2,050 → 1,868–1,964 |
| Six lists of 8,192 ID + String | 232.8 → 243.4 | 234.5 → 250.7 | 225.3–236.2 → 236.7–253.6 |
| Six lists of 8,192 Int + String | 240.5 → 249.7 | 229.6 → 246.9 | 228.6–243.1 → 239.6–254.0 |
| Single 32,768 ID + String | 356.4 → 437.0 | 340.6 → 442.6 | 318.8–359.6 → 415.9–443.8 |
| Single 32,768 Int + String | 347.0 → 442.8 | 367.4 → 446.6 | 343.5–371.8 → 433.2–449.4 |
| Single 50,000 ID + String | 206.9 → 234.9 | 207.1 → 237.2 | 188.9–210.3 → 231.4–240.3 |
| Single 50,000 Int + String | 189.3 → 237.9 | 211.3 → 210.6 | 176.0–214.0 → 210.0–240.3 |
| 32 per group with custom callback | 5,433 → 4,664 | 5,329 → 4,880 | 5,143–5,472 → 4,630–4,897 |

A separate 1.25 s GC trace per arm reports bytes and GC pause per
measured operation. Major counts are per traced window.

| Operation | Allocated kB | Promoted kB | GC pause µs | Major GCs |
|---|---:|---:|---:|---:|
| Flat 50,000 | 12,093.5 → 5,230.3 | 3,083.9 → 3,182.1 | 804.9 → 906.0 | 25 → 9 |
| Wide | 165.8 → 115.2 | 0.0 → 0.0 | 1.0 → 0.7 | 0 → 0 |
| Single 8,192 | 2,056.8 → 1,026.5 | 0.0 → 0.0 | 45.7 → 18.1 | 0 → 0 |
| Single 32,768 | 7,639.4 → 3,452.8 | 1,623.9 → 574.5 | 433.5 → 187.5 | 33 → 4 |

The flat trial cut allocated bytes by 57% even though recorded GC
pause per operation increased slightly. Its win does not require
less GC pause. The 32,768-row synthetic trial reduced both total
allocation and pause. The single 8,192-row trial saved allocation
and GC pause and still lost throughput. This separates the memory
benefit of position and target elision from the cost of capture and
generic leaf dispatch.

The 32,768-row length cutoff is the first sampled single-list size
with throughput wins in both pairs for both leaf mixes. It rejects
short lists before schedule lookup. These figures screen the direct
pre-iteration length read before adding the machinery a
semantics-preserving guard would need. The built in-process
comparisons use three 220 ms laps per process, with 400 ms for the
default-property flat diagnostic. Packed pairs use the same
Mercurius driver, 64 connections, five seconds of warmup and a
ten-second measurement. All packed arms returned the authored bytes.
The two process pairs are in baseline → candidate direction with
execution order reversed in pair 2. Packed rows use req/s and ms.

| Guard workload | Rates by pair | Rate ranges | p99 by pair | p99 ranges |
|---|---:|---:|---:|---:|
| mercurius-warm / wide / gqqql native | 14,268.5 → 14,296.0 / 13,665.0 → 14,406.7 | 13,559.7–14,355.5 → 14,185.2–14,445.3 | 112.2 → 102.8 / 172.5 → 108.7 | 101.7–239.1 → 99.2–155.1 |
| mercurius-warm / wide / gqqql shim | 11,998.4 → 12,182.4 / 10,953.2 → 12,154.9 | 10,342.4–12,511.3 → 11,852.8–12,631.2 | 841.7 → 839.4 / 190.8 → 855.2 | 141.7–849.0 → 798.5–861.3 |
| mercurius-warm / wide / gqqql native with JSON | 9,207.5 → 9,078.5 / 9,111.7 → 8,784.5 | 9,061.5–9,243.0 → 8,483.1–9,240.1 | 224.5 → 227.3 / 219.4 → 242.0 | 206.4–258.4 → 199.9–243.5 |
| mercurius-warm / wide / gqqql shim with JSON | 8,402.2 → 8,453.5 / 7,807.6 → 8,316.6 | 7,745.4–8,416.9 → 7,889.1–8,549.4 | 792.9 → 797.8 / 415.9 → 828.4 | 377.6–793.7 → 762.9–940.8 |
| mercurius-warm / aliased / gqqql native | 14,759.8 → 14,293.4 / 14,223.4 → 14,396.2 | 14,208.3–14,786.9 → 14,085.9–14,434.8 | 101.4 → 103.7 / 106.2 → 105.7 | 98.2–111.5 → 96.5–131.8 |
| mercurius-warm / aliased / gqqql shim | 12,744.1 → 12,593.7 / 11,184.9 → 12,548.6 | 10,631.4–12,794.0 → 12,465.5–12,608.1 | 815.8 → 816.3 / 251.0 → 837.0 | 134.6–839.0 → 814.5–860.4 |
| mercurius-warm / aliased / gqqql native with JSON | 9,356.9 → 9,252.4 / 9,078.1 → 9,083.6 | 8,971.8–9,434.2 → 9,079.6–9,255.6 | 207.1 → 203.1 / 256.7 → 212.3 | 194.5–260.5 → 197.0–246.2 |
| mercurius-warm / aliased / gqqql shim with JSON | 8,449.0 → 8,399.4 / 7,825.1 → 8,254.5 | 7,784.3–8,471.5 → 8,151.5–8,403.2 | 790.1 → 793.5 / 412.8 → 803.0 | 372.5–799.7 → 768.1–846.4 |
| pipeline-scale / catalog 144x96 / gqqql pipeline | 171.5 → 173.5 / 173.6 → 172.6 | 168.4–174.7 → 169.4–174.1 | 6,984.8 → 6,763.8 / 6,708.3 → 6,883.2 | 6,595.3–7,015.0 → 6,411.0–7,681.9 |
| pipeline-scale / catalog 768x1 / gqqql pipeline | 280.1 → 287.6 / 278.8 → 284.5 | 269.7–287.3 → 281.4–296.5 | 6,732.2 → 5,435.8 / 8,628.4 → 6,400.7 | 5,199.7–9,114.6 → 4,258.0–6,718.1 |
| pipeline-scale / flat 50000 / gqqql pipeline | 49.0 → 52.2 / 49.6 → 52.1 | 47.7–49.7 → 51.7–52.6 | 20,999.6 → 19,495.8 / 21,105.0 → 19,407.9 | 20,657.5–21,225.1 → 19,268.0–19,663.7 |
| pipeline-scale / tree in list 24x512 / gqqql pipeline | 225.4 → 221.8 / 229.7 → 230.3 | 223.5–229.8 → 221.5–231.8 | 4,860.5 → 5,106.7 / 5,005.8 → 4,801.4 | 4,701.0–6,002.7 → 4,779.6–5,149.5 |
| pipeline-scale / wide document 8192 / gqqql pipeline | 140.7 → 145.3 / 148.6 → 148.4 | 140.1–152.6 → 144.1–150.0 | 8,282.7 → 8,417.6 / 8,245.4 → 8,372.8 | 7,160.1–9,715.6 → 7,871.3–8,740.2 |
| resolver-view / flat 50000 / native view | 59.4 → 63.7 / 57.1 → 62.3 | 54.3–60.7 → 60.4–64.5 | 17,605.9 → 16,150.6 / 18,025.8 → 17,092.6 | 16,667.9–18,605.8 → 15,354.5–17,680.9 |
| resolver-view / flat 50000 / native plain | 106.1 → 121.0 / 101.4 → 117.2 | 101.2–108.1 → 115.2–123.5 | 13,777.4 → 9,723.8 / 14,275.1 → 10,046.7 | 9,985.0–15,110.1 → 9,488.6–13,237.0 |
| resolver-view / flat 50000 / shim info | 19.0 → 19.5 / 19.3 → 19.2 | 18.8–19.4 → 19.0–19.5 | 52,553.4 → 51,432.4 / 52,041.9 → 52,178.7 | 51,623.0–53,212.5 → 50,953.2–52,979.8 |
| incremental / nested defers / consume stages | 96,200.9 → 94,211.7 / 92,750.6 → 92,916.6 | 91,743.9–97,846.9 → 89,837.0–96,328.6 | 13.6 → 13.8 / 14.1 → 14.0 | 13.4–17.4 → 11.8–17.5 |
| feature-profiles / warm execution 250 / all off | 43,457.7 → 43,587.2 / 41,749.8 → 43,672.9 | 41,607.7–43,597.2 → 43,528.4–44,022.3 | 30.8 → 30.7 / 32.3 → 30.4 | 26.6–32.5 → 26.0–30.7 |
| feature-profiles / warm execution 250 / all on | 43,233.2 → 43,412.2 / 42,357.5 → 43,432.0 | 38,885.7–43,292.8 → 43,323.8–43,930.5 | 31.1 → 30.7 / 31.3 → 29.5 | 30.6–32.0 → 29.3–30.8 |
| feature-profiles / fragment arguments pipeline 250 / enabled construct | 16,621.5 → 16,248.2 / 16,656.7 → 16,383.9 | 16,257.0–17,478.3 → 15,756.2–17,314.6 | 110.0 → 102.8 / 103.5 → 111.6 | 73.0–114.1 → 74.6–133.0 |
| Default-property flat 50,000 | 222.4 → 234.8 / 213.5 → 238.8 | 212.5–226.8 → 221.7–239.5 | 9,244.8 → 8,268.5 / 7,933.5 → 8,006.5 | 7,254.0–9,492.4 → 7,777.5–9,964.8 |
| Packed shim | 7,996.9 → 8,136.7 / 8,060.6 → 8,024.2 | 7,996.9–8,060.6 → 8,024.2–8,136.7 | 15.0 → 8.0 / 12.0 → 8.0 | 12.0–15.0 → 8.0–8.0 |
| Packed shim-native-control | 8,011.8 → 8,161.5 / 8,076.9 → 8,174.4 | 8,011.8–8,076.9 → 8,161.5–8,174.4 | 10.0 → 8.0 / 15.0 → 14.0 | 10.0–15.0 → 8.0–14.0 |

The cutoff recovers the wide result-only native rate and retains
throughput gains on the default-property flat list. Native wide
with JSON lost 1.4% and 3.6% and its paired p99s rose from 225
to 227 µs and 219 to 242 µs. The packed shim traded a small
throughput gain and loss across the two pairs while reaching 8 ms
p99 in both. The packed native diagnostic gained throughput in
both pairs. Neither the packed improvement nor the large-list gain
establishes a win across workloads.

A five-row run has substantial setup and revisit cost. Short-run
overhead does not explain the whole crossover. Even a single
8,192-row list lost in both leaf mixes, while six such lists with
roughly 50,000 result rows gained. Single-list wins first separated
at 32,768 rows in this screen, and the 50,000-row Int and String
synthetic control still had one neutral pair. The crossover depends
on the allocation and live-output volume as well as the list length.

Reject the cutoff. An added read of a proxy array's length raised
an error before its custom iterator could produce the valid row.
The same input on the existing scheduler invoked only the iterator
and completed successfully. A threshold needs to avoid that read,
and the optimistic read variant did not win across workloads.
No runtime changes follow from this trial.

## Current performance scoreboard

### Shim performance parity gate

Build the workspace, then run the serial
[scoreboard gate](../bench/scoreboard-gate.mjs) with a report path.

```sh
pnpm run build
pnpm --filter ./bench run bench:scoreboard /tmp/gqqql-scoreboard.json
```

Require at least 1.0× stock GraphQL.js 17 throughput for the shim
in both mirrored runs on every comparable hot and cold execution
row. Retain the individual process results and observed ranges.
Fresh processes use the same fixture, cache boundary, request
temperature, and authored response. Packed HTTP uses Mercurius with
JIT disabled in both arms, audits the document cache separately,
and reports p99. Nested defer is compared directly because the
packed Mercurius route requires the legacy entry point that the
shim does not expose. The remaining historical diagnostics below
retain their original timing boundaries.

### Measured shim parity

Measured `df99856` on Apple M3 Ultra using Node 22.23.5.
Direct arms ran three 330 ms laps after 500 ms warmup. Packed
Mercurius 16.13.0 and Fastify 5.12.8 workers ran four measured
seconds after two seconds of warmup. The load used 64 connections
for hello, wide and variables, and four for the other workloads.
Each order used a fresh process, and both engines matched the
authored bytes and document-cache checks. A range is the observed
minimum and maximum, pooled across the two arms.

#### In-process operations/s

| Workload | Request | GraphQL.js 17 (range) | Shim (range) | Shim/stock | Mirrored ratios |
| --- | --- | ---: | ---: | ---: | ---: |
| Hello | hot | 256,319.6 (255,260.0–257,400.9) | 4,990,377.2 (4,856,700.6–5,280,615.5) | 19.47× | 19.10× / 20.01× |
| Hello | cold | 19,152.3 (18,429.2–19,892.5) | 87,182.1 (85,688.5–87,972.7) | 4.55× | 4.41× / 4.51× |
| Wide | hot | 4,749.8 (4,628.7–4,805.3) | 23,360.6 (21,950.2–23,879.8) | 4.92× | 4.99× / 4.80× |
| Wide | cold | 3,717.9 (3,648.1–3,758.3) | 15,798.0 (15,601.4–16,212.0) | 4.25× | 4.18× / 4.33× |
| Wide with variables | hot | 4,931.3 (4,701.1–5,053.5) | 22,933.0 (22,437.1–23,025.3) | 4.65× | 4.54× / 4.69× |
| Wide with variables | cold | 3,610.0 (3,499.4–3,652.3) | 14,244.8 (13,873.6–14,353.6) | 3.95× | 3.93× / 3.96× |
| Flat 50,000 defaults | hot | 70.3 (69.1–72.5) | 334.8 (325.0–341.8) | 4.76× | 4.64× / 4.82× |
| Flat 50,000 defaults | cold | 65.9 (62.1–70.2) | 330.2 (325.6–336.3) | 5.01× | 4.93× / 4.99× |
| Flat 50,000 callbacks | hot | 69.3 (68.9–72.7) | 110.0 (107.5–115.0) | 1.59× | 1.63× / 1.58× |
| Flat 50,000 callbacks | cold | 69.1 (68.7–70.7) | 111.0 (106.8–112.2) | 1.61× | 1.59× / 1.62× |
| Tree in list 24×512 | hot | 279.8 (274.0–289.1) | 495.3 (491.6–500.7) | 1.77× | 1.78× / 1.73× |
| Tree in list 24×512 | cold | 282.2 (277.4–291.5) | 455.1 (437.4–463.9) | 1.61× | 1.62× / 1.61× |
| Custom scalar 10,000 | hot | 311.9 (301.8–352.0) | 655.9 (651.3–660.1) | 2.10× | 1.89× / 2.15× |
| Custom scalar 10,000 | cold | 311.4 (290.9–342.6) | 619.3 (596.1–637.8) | 1.99× | 2.11× / 1.84× |
| Nested defer | hot | 68,797.4 (67,020.2–69,178.1) | 109,672.0 (107,462.5–112,417.4) | 1.59× | 1.60× / 1.57× |
| Nested defer | cold | 13,210.6 (12,929.4–13,686.4) | 36,316.7 (34,576.6–36,748.8) | 2.75× | 2.65× / 2.79× |

#### Packed Mercurius requests/s and p99 ms

| Workload | Request | GraphQL.js 17 (range) | Shim (range) | Shim/stock | Mirrored ratios | GraphQL.js p99 (range) | Shim p99 (range) |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Hello | hot | 43,656.0 (43,640.0–43,672.0) | 60,296.0 (60,128.0–60,464.0) | 1.38× | 1.39× / 1.38× | 2.846 (2.845–2.847) | 2.066 (2.055–2.077) |
| Hello | cold | 11,325.0 (11,260.0–11,390.0) | 26,780.0 (26,760.0–26,800.0) | 2.36× | 2.35× / 2.38× | 9.923 (8.767–11.079) | 5.191 (5.111–5.271) |
| Wide | hot | 3,049.0 (3,048.5–3,049.5) | 8,522.0 (8,514.0–8,530.0) | 2.80× | 2.80× / 2.79× | 40.815 (40.607–41.023) | 11.411 (8.407–14.415) |
| Wide | cold | 2,462.5 (2,441.5–2,483.5) | 6,806.5 (6,803.0–6,810.0) | 2.76× | 2.79× / 2.74× | 50.319 (49.695–50.943) | 18.879 (18.639–19.119) |
| Wide with variables | hot | 3,033.5 (3,025.0–3,042.0) | 8,372.0 (8,312.0–8,432.0) | 2.76× | 2.79× / 2.73× | 41.055 (40.895–41.215) | 11.407 (8.415–14.399) |
| Wide with variables | cold | 2,289.5 (2,213.0–2,366.0) | 5,898.0 (5,834.0–5,962.0) | 2.58× | 2.52× / 2.64× | 53.119 (50.719–55.519) | 30.431 (29.695–31.167) |
| Flat 50,000 defaults | hot | 46.6 (46.5–46.8) | 161.9 (161.2–162.5) | 3.47× | 3.47× / 3.48× | 161.855 (158.847–164.863) | 49.375 (49.247–49.503) |
| Flat 50,000 defaults | cold | 46.0 (46.0–46.0) | 160.0 (159.5–160.5) | 3.48× | 3.49× / 3.47× | 161.023 (159.871–162.175) | 51.631 (50.879–52.383) |
| Flat 50,000 callbacks | hot | 47.0 (46.2–47.8) | 71.1 (70.5–71.8) | 1.51× | 1.55× / 1.48× | 164.543 (157.311–171.775) | 116.159 (113.151–119.167) |
| Flat 50,000 callbacks | cold | 46.5 (46.0–47.0) | 68.5 (67.5–69.5) | 1.47× | 1.47× / 1.48× | 161.983 (158.847–165.119) | 115.807 (112.447–119.167) |
| Tree in list 24×512 | hot | 238.2 (232.0–244.5) | 375.9 (371.2–380.5) | 1.58× | 1.56× / 1.60× | 30.343 (29.375–31.311) | 18.135 (17.103–19.167) |
| Tree in list 24×512 | cold | 214.2 (209.2–219.2) | 350.9 (346.8–355.0) | 1.64× | 1.70× / 1.58× | 33.471 (32.735–34.207) | 19.055 (18.351–19.759) |
| Custom scalar 10,000 | hot | 238.4 (237.0–239.8) | 511.5 (511.0–512.0) | 2.15× | 2.13× / 2.16× | 34.655 (34.367–34.943) | 13.587 (13.551–13.623) |
| Custom scalar 10,000 | cold | 228.4 (224.8–232.0) | 501.0 (500.0–502.0) | 2.19× | 2.22× / 2.16× | 36.655 (36.447–36.863) | 13.723 (13.695–13.751) |

### Resolver-heavy attribution and trials

The first hot CPU profiles sampled `b09410b` and stock GraphQL.js
17.1.0 separately at 149 µs. Timed samples used four 320 ms laps.
The three shim losses remained present with the new baseline.
Eager compatibility paths walked every ancestor and interned
linked objects before any resolver requested its path. The
tree magnified that work with depth. Native view construction
copied field-plan metadata and created path and signal closures
for all callbacks, including those that ignored info.

| Profiled hot workload | Shim ops/s (range) | Stock ops/s (range) | Shim path recording | Native view in shim | Shim dispatch and argument adaptation | Shim GC |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Flat 50,000 callbacks | 39.0 (38.6–39.4) | 66.5 (63.4–68.6) | 14.7% | 20.0% | 10.0% | 9.1% |
| Tree in list 24×512 | 64.9 (63.5–65.2) | 287.2 (268.7–288.9) | 57.6% | 7.8% | 5.4% | 8.7% |
| Custom scalar 10,000 | 295.2 (294.6–298.4) | 341.4 (339.0–360.2) | 15.2% | 14.3% | 7.4% | 13.1% |

The dispatch column is the adapter's `resolve` frame, which
includes argument and context forwarding. Info assembly itself
took 9.0%, 3.9% and 8.2% in the same order. The custom scalar
coercion and wrapper frames accounted for about 6% on that
fixture. Error mapping and promise wrapping were absent in
these successful synchronous cases. The stock executor's view
assembly took 3.2% on the flat list. A shared prototype removes
eager path work, and the compact native view removes the eager
closures. The existing resolver binding continues to dispatch
the callback. Accessors share their implementations across
fields.

| Hot screen, ops/s (range) | Lazy public info | Lazy info and compact native view |
| --- | ---: | ---: |
| Flat 50,000 callbacks | 69.3 (68.9–70.1) | 93.7 (86.2–102.3) |
| Tree in list 24×512 | 285.4 (277.8–289.9) | 478.7 (475.4–480.3) |
| Custom scalar 10,000 | 463.5 (460.7–465.9) | 656.8 (632.9–658.1) |

The screens used one fresh process per arm and four laps, at
480 ms for lazy info and 360 ms with compact views. Lazy public
info alone left the list and tree near stock. The compact
view created the room for both packed and direct parity. The
[compatibility contract](0011-graphql-js-shim.guide.md#lazy-resolver-info)
records the accessor shape and ownership.

The first signalled scalar shortcut forwarded the native signal
through eagerly constructed public info. It lost 5.4% and 3.0%
when the callback read the signal. The selected variant uses
the lazy info shape for that route and allocates its path index
on demand. Two fresh processes per arm used four 300 ms laps
after 600 ms warmup.

| Signalled scalar callback | Prior route ops/s (range) | Forwarded shortcut ops/s (range) | Mirrored changes |
| --- | ---: | ---: | ---: |
| Ignores signal | 3.176M (2.989M–3.289M) | 3.290M (3.159M–3.351M) | +6.4%, −0.2% |
| Reads signal | 2.521M (2.364M–2.547M) | 2.535M (2.392M–2.638M) | −3.8%, +4.6% |

The final CPU samples on all three callback-heavy cases have
no `recordPath` samples. The remaining work is chiefly native
completion, callback dispatch and GC. GC took 18.5%, 20.7%
and 23.1% of the shorter final profiles. Those relative shares
describe the faster runs.

### Native controls for compact shim views

Compare native `b09410b` and the compact-view build on all 78
parse, validate, execute and result fixtures. Each ABBA worker
warmed for 360 ms and ran three 180 ms laps. All response hashes
matched. Two short controls flagged for further measurement.
The longer repeats used five 400 ms laps after 800 ms warmup per
worker.

| Native pipeline repeat | Baseline ops/s (range) | Candidate ops/s (range) | Mirrored changes |
| --- | ---: | ---: | ---: |
| Deep narrow 15 | 29,331 (24,136–29,887) | 29,525 (28,380–29,902) | +0.7%, +0.3% |
| Flat 1,000 default properties | 16,766 (16,218–17,528) | 17,021 (16,540–17,571) | +3.4%, −0.9% |

The first screen had paired changes of −2.6% and −9.1% on depth
15 and −2.8% and −3.1% on the 1,000-row control. Those losses
did not reproduce. The warmed native scoreboard repeats used
the same hot request path and six 330 ms laps across two
processes per build. Of eight fixtures, only wide with variables
flagged in both orders, −4.4% and −3.0%. A five-lap, 520 ms
repeat after 1.1 s warmup in each process put baseline at
24,364 (23,370–24,641) and the candidate at 23,914
(22,924–24,544) ops/s, with paired changes of −3.1% and +1.2%.
The longer ranges overlap.

## Run 122 hot and cold scoreboard

Measured runtime `75f91a9` on Apple M3 Ultra, Node 22.23.5 and
pnpm 12.14.0. The packed comparison uses Fastify 5.12.8, Mercurius
16.13.0, GraphQL.js 17.1.0 and graphql-jit 0.10.1. Each workload
and arm runs in a fresh process. The sequence runs serially and
reverses the arm order in the second pass. Ratios compare medians
against GraphQL.js at the same boundary and request temperature.
A dagger marks an observed range overlapping GraphQL.js for that
row. Ranges describe the sampled runs.

The same requested fields, variables, callbacks or default
per-row properties, and authored result are used across an engine
comparison. The wide input is 100 users with five friends each.
The default and callback list fixtures both return 50,000 rows.
The tree uses 24 linked levels in 512 rows and the custom scalar
fixture coerces 10,000 results. Mercurius binds a trivial root
resolver for supplied root data, since its route owns the root
object. The native Fastify route uses the supplied root directly.
The check compares ordinary response hashes across engines and
temperatures. Incremental results use the same final data and
two authored patches, with wire and payload counts described below.
[Mercurius fixtures](../bench/compat/mercurius-workloads.mjs) ·
[Execution fixtures](../bench/execution-workloads.ts)

Cold inputs rename the single operation with a fixed-width counter
on every request, including warmup. This preserves selection,
variables, result keys and source length while making each source
and parsed document fresh. The VM and prebuilt schema remain warm.
The in-process driver checks parse, validation, compile and cache
operation counts per lap. HTTP runs exercise the same source
generator and bounded production caches, with separate untimed
cache audits. Each audit sends four requests. Hot has one miss and
three hits. Cold has four misses and zero hits. The same-text controls also run natively with both runner caches
off and through Mercurius without its document LRU.

### Cache and timing boundaries

| Path | Hot | Cold |
| --- | --- | --- |
| Native in-process | Source-keyed caller map returns a validated document. The executor can reuse its operation plan, schedules and coercion plans. | Fresh source, parse, validation and fresh document-keyed planning. |
| Shim in-process | Same caller map returns a validated parser-owned document. Native execution and shim routing may reuse their document-keyed artifacts. | Fresh public AST, validation, native plan and shim routing for the new document. |
| GraphQL.js in-process | Same caller map returns a validated stock AST. Ordinary execute has no compiled-query cache in this setup. | Fresh parse and validation, then ordinary execution. |
| graphql-jit in-process | Same caller map returns the compiled query; parse, validation and compile were done before timing. | Stock parse and validation, then compile on every request before running the query. |
| Native Fastify | The gqqql Node adapter handles HTTP under Fastify. The runner's source-keyed parse cache and schema/document validation cache hit. Native document-keyed plans can be reused. | Native runner parses and validates every request and builds a fresh plan. The configured caches record misses and do not reuse input. |
| Packed Mercurius shim | Mercurius's LRU returns a parsed, validated shim document. Shim and core can reuse routing and execution plans. | Mercurius misses, then parses and validates through the shim, whose native execution has a fresh document. |
| Stock Mercurius | Mercurius's LRU returns a parsed, validated stock document. Stock execution still runs. | Mercurius misses and pays stock parse, validate and execute. |
| Compiled Mercurius | `jit: 1` compiles after the first cache hit. Timed hits reuse the document, validation result and compiled function. | Each text misses and Mercurius compiles zero times. This is the stock interpreted miss path. |

The same-text uncached direct controls reparse, validate and execute
the hot source each time, using fresh AST objects. The native HTTP
control sets `parseCache: false` and `validationCache: false`. The
Mercurius shim control sets `cache: false`. All variants keep the prebuilt schema and its type indexes. Request
variables and field results still go through execution-time coercion.

Direct processes warm for 500 ms and measure three laps of at least
330 ms each. Timed operations return the result or drain every staged
payload. JSON verifies authored results outside timing. GraphQL.js
and shim parsing use their normal public location behavior. The
compile column inside cold requests uses the sum of compile-only
spans divided by lap requests. Compile-only on a prepared AST is a
separate diagnostic. Every throughput cell uses ops/s.

HTTP starts at a loopback POST and ends when the client receives
the response, including request handling and response serialization.
Fastify hosts the gqqql Node adapter in the native arm. The shim,
stock and compiled arms use packed Mercurius. Interpreter routes
set `jit: -1` and logging is disabled. Each worker warms
for two seconds and runs a four-second measurement. The client uses
64 connections for hello, wide and wide with variables, and four
for the remaining workloads. Latency cells are in milliseconds. The
client samples every eighth successful response with 64 connections
and every successful response with four, using a microsecond histogram.
Hot JIT workers compile once before the timer. Its cold audit has
zero compiles, so cold HTTP has no separate compiled rate. A dash
also marks unsupported staged execution. The stock Mercurius route
uses the legacy incremental protocol. The native route uses its
modern multipart format. Both delivered two authored patches with
identical normalized final data. Native returns three payloads
and stock returns two. The packed shim has no legacy incremental
entry point for this Mercurius route.

The tables show the median followed by the observed minimum and
maximum. Direct ranges combine six laps. HTTP ranges combine one
measurement per worker in two mirrored runs. The raw run contains
150 direct processes, 130 timed HTTP workers and 72 untimed HTTP
audits. The reported data passed cross-boundary hash checks.

### Reading the comparisons

- **Direct callback list and deep tree.** Shim throughput is about
  0.58× and 0.22× stock in both temperatures. Reusing the document
  leaves the compatibility work for each callback in place,
  including argument adaptation and resolver-info construction.
  The [resolver-view profiles](#native-resolver-view-construction)
  locate earlier dispatch costs in callback-dense trees.
- **Direct custom scalar.** The shim reaches 0.82–0.85× stock. Its
  ordinary GraphQL.js-compatible callbacks and scalar hooks still
  run per row. Native uses the same field callback through its
  metadata-free registration and exceeds 3× stock.
- **Compiled direct execution.** Cached graphql-jit leads the
  non-staged hot fixtures. Wide changes direction when compilation
  is charged. Compiling a unique document is small relative to the
  result work on 50,000-row lists, where compiled execution still
  leads the cold native and shim arms.
- **Native versus shim on hot wide.** The shim can provide a prepared
  binding for default descendants. The direct native wide arm
  registers the live root callback through `plainResolvers` and
  keeps ordinary breadth completion below that root. The native
  cold arm supplies fresh parse and validation work more cheaply.
- **HTTP callback list, deep tree and custom scalar.** The packed shim
  remains below stock in both temperatures. The gap survives cache
  hits and is consistent with the per-callback costs in the direct
  results. This sweep does not apportion its HTTP tail.
- **Hot HTTP hello.** Native Fastify reaches 0.94× interpreted
  Mercurius despite a large in-process lead. The route boundaries
  include different request and response adapters, so the HTTP
  result cannot be assigned to GraphQL execution alone. Keeping the
  Mercurius route and substituting only native execution reaches
  60.6k req/s alongside the shim’s 59.8k.
- **Hot HTTP nested defer.** The native route reaches 0.78× stock
  throughput and has the lower measured p99. It sends three modern
  payloads versus two legacy Mercurius parts. The data do not
  isolate scheduling from wire-format work.
- **Hot HTTP compiled queries.** Stock JIT leads native and shim
  on hello, wide, both flat lists and the deep tree. Native Fastify
  leads the compiled custom-scalar path. These results include
  each route’s JSON serialization and server integration.

### Throughput relative to GraphQL.js 17

#### In-process ratios

| Workload | Native hot | Native cold | Shim hot | Shim cold | graphql-jit hot | graphql-jit cold |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Hello | 49.17× | 11.34× | 21.68× | 4.67× | 59.77× | 0.92× |
| Wide | 4.27× | 4.49× | 4.84× | 3.98× | 6.42× | 1.89× |
| Wide with variables | 4.13× | 4.32× | 4.54× | 3.70× | 6.30× | 1.83× |
| Flat 50,000 defaults | 4.86× | 5.20× | 4.60× | 4.86× | 6.12× | 5.59× |
| Flat 50,000 callbacks | 1.13× | 1.16× | 0.58× | 0.58× | 3.11× | 2.64× |
| Tree in list 24×512 | 1.28× | 1.26× | 0.22× | 0.22× | 2.65× | 0.88× |
| Custom scalar 10,000 | 3.06× | 3.11× | 0.82× | 0.85× | 3.32× | 2.75× |
| Nested defer | 1.69× | 3.70× | 1.60× | 2.72× | — | — |

#### HTTP ratios

| Workload | Native Fastify hot | Native Fastify cold | Packed Mercurius shim hot | Packed Mercurius shim cold | Mercurius graphql-jit hot | Mercurius graphql-jit cold |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Hello | 0.94× | 2.71× | 1.34× | 2.26× | 1.56× | — |
| Wide | 2.17× | 2.37× | 2.88× | 2.64× | 3.24× | — |
| Wide with variables | 2.10× | 2.30× | 2.68× | 2.38× | 3.12× | — |
| Flat 50,000 defaults | 3.92× | 4.04× | 3.38× | 3.54× | 4.13× | — |
| Flat 50,000 callbacks | 1.29× | 1.24× | 0.72× | 0.68× | 2.76× | — |
| Tree in list 24×512 | 1.30× | 1.26× | 0.26× | 0.27× | 1.86× | — |
| Custom scalar 10,000 | 2.71× | 3.01× | 0.86× | 0.79× | 2.22× | — |
| Nested defer | 0.78× | 1.51× | — | — | — | — |

### In-process pipeline

#### Hot throughput

| Workload | Native | Shim | GraphQL.js | graphql-jit |
| --- | ---: | ---: | ---: | ---: |
| Hello | 12.095M (11.453M–12.324M) | 5.332M (5.274M–5.353M) | 245,961 (243,864–249,996) | 14.700M (13.949M–14.869M) |
| Wide | 20,521 (19,806–21,027) | 23,259 (22,610–23,648) | 4,803 (4,635–4,932) | 30,842 (30,478–31,178) |
| Wide with variables | 20,399 (20,078–20,579) | 22,447 (21,892–22,608) | 4,940 (4,763–4,986) | 31,105 (30,763–31,235) |
| Flat 50,000 defaults | 348.0 (320.0–353.0) | 329.2 (319.1–338.3) | 71.57 (70.64–73.66) | 437.9 (417.5–481.9) |
| Flat 50,000 callbacks | 80.83 (73.73–81.65) | 41.11 (39.75–41.69) | 71.43 (69.30–71.69) | 222.4 (215.1–233.3) |
| Tree in list 24×512 | 360.1 (354.7–363.6) | 61.87 (53.30–64.02) | 281.3 (251.3–305.7) | 745.6 (673.9–762.5) |
| Custom scalar 10,000 | 1,101 (1,056–1,113) | 293.7 (289.8–296.6) | 359.7 (355.4–365.7) | 1,193 (1,063–1,213) |
| Nested defer | 116,169 (112,393–119,195) | 110,084 (105,485–112,391) | 68,770 (67,816–69,425) | — |

#### Cold throughput

| Workload | Native | Shim | GraphQL.js | graphql-jit |
| --- | ---: | ---: | ---: | ---: |
| Hello | 209,403 (200,390–215,038) | 86,162 (85,193–89,496) | 18,462 (16,882–19,851) | 17,008 (16,271–17,359) † |
| Wide | 16,521 (15,730–17,264) | 14,625 (14,387–14,998) | 3,678 (3,616–3,740) | 6,950 (6,771–7,291) |
| Wide with variables | 15,128 (14,499–15,479) | 12,950 (12,523–13,086) | 3,504 (3,358–3,534) | 6,413 (6,281–6,515) |
| Flat 50,000 defaults | 357.0 (348.1–365.7) | 333.9 (328.5–344.2) | 68.65 (67.64–71.26) | 383.8 (364.1–405.7) |
| Flat 50,000 callbacks | 82.42 (81.18–83.06) | 41.17 (40.07–41.55) | 70.77 (63.47–71.48) | 187.0 (182.8–199.3) |
| Tree in list 24×512 | 349.9 (299.5–356.1) | 60.66 (58.29–61.00) | 278.3 (273.9–280.4) | 245.8 (166.3–336.7) † |
| Custom scalar 10,000 | 1,065 (951.2–1,092) | 289.5 (267.9–291.0) | 342.4 (326.2–348.2) | 940.3 (883.7–1,003) |
| Nested defer | 49,620 (45,109–50,128) | 36,506 (35,559–36,745) | 13,427 (13,123–13,678) | — |

#### Compilation on cold requests, µs/request

| Workload | Compile during actual cold request | Compile-only on prepared AST | Cold total |
| --- | ---: | ---: | ---: |
| Hello | 12.13 (11.78–13.30) | 9.35 (9.23–9.93) | 58.80 (57.61–61.46) |
| Wide | 45.30 (45.24–46.70) | 41.40 (40.99–42.55) | 143.9 (137.1–147.7) |
| Wide with variables | 51.68 (50.67–52.60) | 45.57 (45.12–47.71) | 155.9 (153.5–159.2) |
| Flat 50,000 defaults | 46.59 (41.94–51.87) | 18.78 (18.65–19.13) | 2,607 (2,465–2,746) |
| Flat 50,000 callbacks | 64.38 (62.95–71.84) | 27.11 (26.89–27.26) | 5,347 (5,018–5,472) |
| Tree in list 24×512 | 360.0 (348.3–422.4) | 313.9 (308.8–315.2) | 4,072 (2,970–6,013) |
| Custom scalar 10,000 | 40.59 (36.30–46.49) | 23.15 (22.96–23.21) | 1,064 (997.5–1,132) |

### Fastify and packed Mercurius

#### Hot throughput

| Workload | Native Fastify | Packed Mercurius shim | Mercurius GraphQL.js | Mercurius graphql-jit |
| --- | ---: | ---: | ---: | ---: |
| Hello | 41,956 (41,920–41,992) | 59,796 (59,064–60,528) | 44,480 (44,064–44,896) | 69,242 (68,816–69,668) |
| Wide | 6,407 (6,402–6,412) | 8,515 (8,496–8,534) | 2,952 (2,916–2,989) | 9,574 (9,428–9,720) |
| Wide with variables | 6,394 (6,366–6,423) | 8,162 (8,104–8,220) | 3,047 (3,036–3,058) | 9,508 (9,376–9,640) |
| Flat 50,000 defaults | 185.0 (184.5–185.5) | 159.6 (154.2–165.0) | 47.25 (47.00–47.50) | 195.2 (195.0–195.5) |
| Flat 50,000 callbacks | 60.62 (59.00–62.25) | 33.62 (33.50–33.75) | 46.88 (46.75–47.00) | 129.4 (129.2–129.5) |
| Tree in list 24×512 | 309.5 (307.5–311.5) | 62.12 (62.00–62.25) | 238.1 (232.2–244.0) | 443.9 (403.5–484.2) |
| Custom scalar 10,000 | 640.0 (639.8–640.2) | 203.9 (202.2–205.5) | 236.0 (233.0–239.0) | 523.8 (467.8–579.8) |
| Nested defer | 14,823 (14,770–14,876) | — | 19,036 (18,960–19,112) | — |

#### Cold throughput

| Workload | Native Fastify | Packed Mercurius shim | Mercurius GraphQL.js | Mercurius graphql-jit |
| --- | ---: | ---: | ---: | ---: |
| Hello | 30,770 (30,740–30,800) | 25,666 (24,968–26,364) | 11,358 (11,322–11,394) | — |
| Wide | 5,900 (5,900–5,901) | 6,580 (6,568–6,593) | 2,494 (2,477–2,510) | — |
| Wide with variables | 5,572 (5,471–5,673) | 5,749 (5,663–5,835) | 2,419 (2,413–2,424) | — |
| Flat 50,000 defaults | 181.5 (181.0–182.0) | 158.8 (158.2–159.2) | 44.88 (43.75–46.00) | — |
| Flat 50,000 callbacks | 58.25 (57.50–59.00) | 32.00 (31.75–32.25) | 47.00 (46.75–47.25) | — |
| Tree in list 24×512 | 275.5 (272.5–278.5) | 58.62 (58.25–59.00) | 218.5 (217.5–219.5) | — |
| Custom scalar 10,000 | 646.9 (644.0–649.8) | 169.9 (168.8–171.0) | 214.8 (214.0–215.5) | — |
| Nested defer | 12,050 (11,990–12,110) | — | 7,996 (7,994–7,999) | — |

#### Hot p99, ms

| Workload | Native Fastify | Packed Mercurius shim | Mercurius GraphQL.js | Mercurius graphql-jit |
| --- | ---: | ---: | ---: | ---: |
| Hello | 2.952 (2.941–2.963) | 2.077 (2.063–2.091) | 2.800 (2.773–2.827) | 1.780 (1.758–1.801) |
| Wide | 19.559 (19.551–19.567) | 14.419 (14.071–14.767) | 41.727 (41.599–41.855) | 9.891 (7.039–12.743) |
| Wide with variables | 19.639 (19.567–19.711) | 12.751 (11.487–14.015) | 40.975 (40.607–41.343) | 13.203 (12.967–13.439) |
| Flat 50,000 defaults | 37.151 (36.543–37.759) | 50.655 (49.215–52.095) | 159.487 (157.823–161.151) | 39.343 (39.039–39.647) |
| Flat 50,000 callbacks | 142.271 (136.319–148.223) | 253.247 (252.799–253.695) | 163.455 (161.279–165.631) | 61.311 (61.183–61.439) |
| Tree in list 24×512 | 21.295 (20.927–21.663) | 129.471 (129.215–129.727) | 30.207 (29.631–30.783) | 16.827 (15.591–18.063) |
| Custom scalar 10,000 | 11.487 (11.119–11.855) | 50.879 (49.439–52.319) | 34.975 (34.655–35.295) | 15.687 (13.743–17.631) |
| Nested defer | 0.532 (0.529–0.534) | — | 0.942 (0.941–0.944) | — |

#### Cold p99, ms

| Workload | Native Fastify | Packed Mercurius shim | Mercurius GraphQL.js | Mercurius graphql-jit |
| --- | ---: | ---: | ---: | ---: |
| Hello | 4.425 (4.407–4.443) | 5.521 (5.363–5.679) | 10.727 (10.471–10.983) | — |
| Wide | 21.119 (21.103–21.135) | 23.127 (23.071–23.183) | 49.679 (48.639–50.719) | — |
| Wide with variables | 22.279 (21.743–22.815) | 26.823 (22.623–31.023) | 50.863 (50.623–51.103) | — |
| Flat 50,000 defaults | 37.903 (37.631–38.175) | 51.759 (51.647–51.871) | 164.863 (161.919–167.807) | — |
| Flat 50,000 callbacks | 132.447 (127.679–137.215) | 272.639 (263.679–281.599) | 155.391 (150.399–160.383) | — |
| Tree in list 24×512 | 32.295 (31.119–33.471) † | 127.039 (126.719–127.359) | 32.847 (32.511–33.183) | — |
| Custom scalar 10,000 | 11.523 (11.359–11.687) | 58.383 (57.119–59.647) | 39.903 (39.359–40.447) | — |
| Nested defer | 0.840 (0.809–0.870) | — | 1.231 (1.224–1.237) | — |

### Same-text uncached controls

| Workload | Native direct reparsed | Shim direct reparsed | Native Fastify, caches off | Mercurius shim, cache off |
| --- | ---: | ---: | ---: | ---: |
| Hello | 216,215 (192,014–220,526) | 88,949 (85,876–91,181) | 31,120 (30,952–31,288) | 27,804 (27,696–27,912) |
| Wide | 16,934 (16,292–17,309) | 14,563 (14,193–14,915) | 5,942 (5,927–5,956) | 6,688 (6,630–6,745) |
| Wide with variables | 15,699 (15,365–15,831) | 12,890 (12,668–13,188) | 5,712 (5,694–5,731) | 5,898 (5,877–5,918) |

### Native execution inside Mercurius

This diagnostic retains the shim’s parse/validate path and replaces only
execution with the native engine. It uses the same Mercurius route and
HTTP timing as the packed shim. Cells show requests/s and p99 ms. The
standalone native Fastify rows above use the native stack throughout.

| Workload | Native diagnostic hot | Shim hot | Native diagnostic cold | Shim cold |
| --- | ---: | ---: | ---: | ---: |
| Hello | 60,592 (60,104–61,080) / 2.050 (2.038–2.061) | 59,796 (59,064–60,528) / 2.077 (2.063–2.091) | 30,576 (30,440–30,712) / 4.623 (4.615–4.631) | 25,666 (24,968–26,364) / 5.521 (5.363–5.679) |
| Wide | 8,132 (8,084–8,180) / 8.491 (8.407–8.575) | 8,515 (8,496–8,534) / 14.419 (14.071–14.767) | 6,714 (6,710–6,719) / 18.631 (18.591–18.671) | 6,580 (6,568–6,593) / 23.127 (23.071–23.183) |
| Wide with variables | 7,972 (7,924–8,020) / 8.879 (8.815–8.943) | 8,162 (8,104–8,220) / 12.751 (11.487–14.015) | 5,840 (5,828–5,853) / 27.799 (27.743–27.855) | 5,749 (5,663–5,835) / 26.823 (22.623–31.023) |

## Run 108 parser, validation and Fetch snapshots

Runtime `83cff5f`, Apple M3 Ultra, Node 22.23.5. These historical
measurements cover different boundaries from the current end-to-end
scoreboard. The in-process columns show medians and observed ranges
from six 330 ms laps. Each case gets 165 ms of untimed warmup in
each of two fresh processes. The second process reverses group and
case order and each process rotates the starting case between laps.
Overlap uses N for native, S for shim, G for GraphQL.js 17, W for
graphql.web, E for editable shim validation and D for the stock Yoga
default executor. Throughput is operations/s.

#### Parsing

Parsers receive the same source with locations disabled where applicable.
The shim returns its public parser-owned document view. graphql.web is a
parser comparator. It has no validation, execution or transport column.

| Workload | Native | Shim | GraphQL.js 17 | graphql.web | Overlap |
| --- | ---: | ---: | ---: | ---: | ---: |
| kitchen-sink | 314,238 (306,215–319,519) | 201,129 (189,965–207,473) | 136,903 (126,992–140,064) | 264,907 (259,338–272,524) | — |
| introspection | 277,454 (274,710–279,953) | 178,120 (170,829–183,307) | 108,141 (105,698–111,892) | 179,164 (176,037–180,839) | S–W |
| order-dashboard | 114,734 (113,630–115,950) | 73,768 (69,063–76,578) | 40,486 (38,811–41,281) | 75,107 (71,113–76,306) | S–W |
| many-small-operations | 135,579 (130,618–137,890) | 77,834 (67,180–85,026) | 38,571 (36,247–39,169) | 109,654 (107,649–113,455) | — |
| catalog 72x48 | 51,485 (44,851–56,687) | 38,050 (32,625–43,054) | 22,481 (18,123–23,970) | 41,637 (37,886–43,332) | S–W |
| catalog 144x96 | 28,567 (27,754–28,917) | 21,412 (20,035–23,008) | 11,834 (11,669–12,346) | 22,088 (21,054–22,450) | S–W |
| catalog 768x1 | 5,340 (5,267–5,444) | 4,146 (3,845–4,464) | 2,219 (2,183–2,272) | 4,246 (4,045–4,287) | S–W |
| deep narrow 216 | 55,833 (54,409–59,524) | 35,268 (29,435–40,660) | 16,467 (15,313–17,102) | 47,923 (45,235–51,065) | — |
| fragment fan-out 1024 | 4,805 (4,686–4,928) | 3,289 (3,244–3,569) | 1,576 (1,541–1,632) | 3,938 (3,363–4,057) | S–W |
| wide document 8192 | 2,278 (2,170–2,301) | 1,732 (1,617–1,770) | 812.5 (792.7–837.3) | 1,825 (1,546–1,988) | S–W |

#### Validation

Schemas and documents are prepared outside the timer. The shim validates
its parser-owned view and an editable stock AST. Preflights check diagnostic
counts. Invalid-selection throughput includes the engine's own diagnostic
construction and suggestion policy.

| Workload | Native | Shim | GraphQL.js 17 | Shim editable | Overlap |
| --- | ---: | ---: | ---: | ---: | ---: |
| wide (valid) | 48,454 (47,589–49,656) | 25,078 (24,545–25,528) | 8,533 (8,268–8,611) | 23,662 (23,410–23,963) | — |
| deep (valid) | 38,412 (37,314–39,269) | 14,674 (13,886–14,960) | 6,522 (6,385–6,576) | 13,310 (13,089–13,627) | — |
| invalid selections (invalid) | 43,883 (43,782–44,392) | 2,479 (2,433–2,537) | 825.4 (804.0–832.6) | 2,437 (2,356–2,508) | S–E |
| directives and input objects (valid) | 9,772 (9,525–9,880) | 4,019 (3,945–4,069) | 1,780 (1,735–1,821) | 3,524 (3,287–3,576) | — |
| overlapping fragments (valid) | 13,539 (13,235–13,798) | 6,973 (6,827–7,087) | 2,621 (2,478–2,659) | 6,120 (5,901–6,224) | — |
| variables across fragments (valid) | 12,480 (11,912–12,607) | 5,291 (5,124–5,356) | 2,183 (2,091–2,244) | 4,549 (4,442–4,633) | — |
| operations sharing fragments (valid) | 1,506 (1,497–1,530) | 639.1 (607.1–657.2) | 527.5 (520.2–530.5) | 598.3 (589.0–605.9) | — |

#### Yoga Fetch end to end

Yoga 6.1.1 consumes the same Node Request and emits the same complete
response bytes on all three arms. The shim and stock GraphQL.js 17
use the same explicit Envelop `useEngine` integration. Stock Yoga's
default GraphQL Tools executor is listed separately. Cells show ops/s
and p99 in µs. These in-process arms start at Yoga's Fetch API.

| Fetch request | Packed shim useEngine | GraphQL.js 17 useEngine | Stock default executor | Rate overlap | p99 overlap |
| --- | ---: | ---: | ---: | ---: | ---: |
| GET simple query | 55,837 (50,040–58,572) / 23.0 (22.5–41.2) | 37,092 (33,649–41,843) / 33.9 (31.9–55.1) | 62,571 (57,627–64,752) / 21.4 (19.6–31.2) | S–D | S–G, S–D |
| POST variables and async list | 24,869 (17,042–26,725) / 79.4 (48.0–156.5) | 22,977 (15,885–25,181) / 77.5 (64.5–154.5) | 29,366 (21,369–30,676) / 55.8 (44.9–111.3) | S–G, S–D, G–D | S–G, S–D, G–D |

#### Standalone Fetch end to end

The native Fetch runner and both graphql-http 1.23.4 Fetch adapters
construct the same Request and drain the same response bytes. The two
graphql-http arms use identical warmed parse and validation caches,
with stock or packed shim execution. The native runner uses its own
warmed caches. Cells show ops/s and p99 in µs. There is no shared
graphql-jit transport integration for these Fetch or Yoga arms.

| Fetch request | Native runner | graphql-http + packed shim | graphql-http + GraphQL.js 17 | Rate overlap | p99 overlap |
| --- | ---: | ---: | ---: | ---: | ---: |
| GET simple query | 150,566 (147,861–153,135) / 8.9 (8.7–9.2) | 150,678 (142,094–156,384) / 8.8 (8.5–9.1) | 84,110 (74,840–90,444) / 15.5 (14.8–18.3) | N–S | N–S |
| POST variables and async list | 78,170 (73,914–80,538) / 17.2 (16.8–17.6) | 74,130 (68,687–75,503) / 17.8 (16.3–20.5) | 59,509 (57,214–62,543) / 22.5 (20.7–24.6) | N–S | N–S |

#### Production source Proxy audit

A word search at `83cff5f` covered all 86 tracked files under `src`
after excluding test files and test directories. It found no runtime
reference to the JavaScript `Proxy` constructor or `Proxy.revocable`.

## Earlier scoreboards and follow-up trials

Measured runtime revision `53d799b` on Apple M3 Ultra and Node 22.23.5.
The built packages and pinned references ran serially in a common
session. Reported timings use the median and observed range across three
330 ms laps in each of two fresh processes, with case order rotated.
The warm 50,000-row control uses 435 ms laps. Packed HTTP rows use two
fresh workers per mode. Treat about 2% as the throughput noise floor
and treat overlapping ranges as weaker evidence.

### Parser scoreboard

Each parser receives the same source with locations disabled where the
API permits it. The mixed three-engine replay and the isolated primary
or per-input replays show sensitivity to process history. The four-arm
pass includes the shim's lazy public document view in the parse result.
Its preflight compares the converted shim tree against native.

| Document | gqqql ops/s | graphql.web ops/s | GraphQL.js 17 ops/s | vs graphql.web |
| --- | ---: | ---: | ---: | ---: |
| kitchen-sink | 238,054 (234,856–240,653) | 258,764 (242,872–260,684) | 160,178 (150,596–171,214) | -8.0% |
| introspection | 152,850 (150,632–153,259) | 175,159 (173,831–178,448) | 111,543 (110,040–112,484) | -12.7% |
| order-dashboard | 67,833 (66,628–68,126) | 73,532 (72,351–74,508) | 43,530 (42,721–45,204) | -7.8% |
| many-small-operations | 111,968 (108,487–115,882) | 103,273 (97,421–106,512) | 47,026 (41,648–54,248) | +8.4% |
| catalog 72x48 | 37,806 (37,610–38,093) | 41,172 (40,121–41,470) | 26,316 (24,220–28,441) | -8.2% |
| catalog 144x96 | 19,532 (19,287–19,595) | 20,767 (20,272–21,046) | 13,141 (12,634–14,722) | -5.9% |
| catalog 768x1 | 3,698 (3,524–3,761) | 4,037 (3,928–4,076) | 2,528 (2,345–2,702) | -8.4% |
| deep narrow 216 | 35,527 (35,085–35,885) | 29,131 (26,005–29,570) | 22,167 (21,079–22,485) | +22.0% |
| fragment fan-out 1024 | 2,025 (1,984–2,070) | 2,409 (2,374–2,438) | 1,340 (1,315–1,351) | -16.0% |
| wide document 8192 | 1,081 (1,024–1,102) | 1,105 (1,099–1,112) | 824.9 (764.9–839.9) | -2.2% |

| Isolated document | gqqql ops/s | graphql.web ops/s | GraphQL.js 17 ops/s | vs graphql.web |
| --- | ---: | ---: | ---: | ---: |
| kitchen-sink | 327,517 (325,111–328,452) | 261,222 (258,961–263,212) | 191,753 (179,565–193,826) | +25.4% |
| introspection | 275,799 (244,526–277,132) | 176,770 (157,109–178,514) | 153,572 (138,083–157,347) | +56.0% |
| order-dashboard | 112,194 (108,193–114,258) | 74,047 (72,904–74,720) | 59,661 (59,297–60,183) | +51.5% |
| many-small-operations | 137,959 (133,677–141,164) | 103,413 (100,531–107,129) | 56,211 (54,678–56,957) | +33.4% |
| catalog 768x1 | 4,227 (4,194–4,294) | 4,241 (4,198–4,334) | 2,288 (2,210–2,315) | -0.3% |
| fragment fan-out 1024 | 2,703 (2,643–2,735) | 2,664 (2,431–2,691) | 1,471 (1,445–1,479) | +1.4% |
| wide document 8192 | 1,230 (1,193–1,247) | 1,050 (1,033–1,059) | 702.7 (682.4–721.2) | +17.1% |
| deep narrow 216 | 32,277 (31,609–32,919) | 34,057 (32,776–35,142) | 16,303 (15,807–16,428) | -5.2% |

| Workload | Native ops/s | Shim ops/s | graphql.web ops/s | GraphQL.js 17 ops/s |
| --- | ---: | ---: | ---: | ---: |
| kitchen-sink | 316,550 (259,129–321,863) | 200,670 (166,618–210,591) | 262,870 (226,264–269,147) | 185,885 (165,086–193,032) |
| introspection | 275,988 (273,789–280,364) | 175,889 (170,778–178,081) | 180,988 (173,668–184,101) | 154,663 (151,971–155,938) |
| order-dashboard | 113,982 (111,061–115,209) | 74,644 (73,077–77,170) | 75,509 (70,917–77,034) | 59,455 (56,653–59,937) |
| many-small-operations | 132,824 (128,525–134,376) | 89,403 (88,149–90,423) | 110,181 (104,378–112,727) | 55,865 (53,543–57,532) |
| catalog 72x48 | 53,674 (51,083–54,351) | 41,593 (40,118–42,644) | 42,572 (41,908–43,306) | 32,169 (31,160–32,330) |
| catalog 144x96 | 27,642 (26,621–27,794) | 21,798 (21,241–22,334) | 21,976 (21,887–22,158) | 16,579 (16,422–16,857) |
| catalog 768x1 | 5,187 (4,991–5,198) | 4,274 (4,054–4,338) | 4,214 (4,122–4,232) | 2,985 (2,925–2,995) |
| deep narrow 216 | 58,467 (55,631–59,478) | 37,879 (37,622–38,625) | 45,941 (45,647–46,681) | 25,943 (25,353–26,495) |
| fragment fan-out 1024 | 4,669 (4,360–4,737) | 3,627 (3,500–3,668) | 3,893 (3,858–3,936) | 2,323 (2,277–2,349) |
| wide document 8192 | 2,225 (1,974–2,270) | 1,699 (1,566–1,740) | 1,741 (1,505–1,757) | 1,004 (866.4–1,021) |

#### Mixed fragment fan-out replay

The same three-engine mixed sweep on `71c896e` measured 1,980
(1,826–2,045) ops/s for gqqql, 2,414 (2,151–2,453) for
graphql.web and 1,298 (1,129–1,352) for GraphQL.js 17 on fan-out
1,024. Fresh workers timing only that fixture measured 2,698
(2,451–2,734), 2,419 (2,232–2,656) and 1,426 (1,284–1,459),
respectively. Each range covers six timed laps on the same
machine and the same source, with locations disabled.

Relative to graphql.web, catalog 768×1 was 9.5% behind in the
mixed sweep and 1.1% behind in isolation. Wide 8,192 was 0.8%
behind mixed and 18.9% ahead isolated. Deep 216 was 21.5% ahead
mixed and 11.5% behind isolated. [LLP 0006](0006-query-parser.guide.md#mixed-fragment-fan-out-follow-up)
records the ranges and the profiles. The same fan-out query
spends more sampled time in native name scanning and GC in the
mixed process, with different V8 inlining choices across the
two histories. A single isolated rate does not predict the mixed
rate.

| Fan-out trial | Mixed process medians, baseline → trial | Isolated process medians, baseline → trial |
|---|---|---|
| Use the cached name-start character, first split | 2,055 → 2,121 / 2,043 → 2,071 | — |
| Read the two characters of `on` directly | 2,055 → 2,010 / 2,043 → 2,017 | — |
| Split and simplify the raw-coordinate reader | 2,056 → 2,048 / 2,055 → 2,105 | 2,760 → 2,194 / 2,672 → 2,814 |
| Reuse the first character in the shared scanner | 2,064 → 2,085 / 1,997 → 2,107 | 2,713 → 2,778 / 2,724 → 2,832 |

Keep the shared scanner change. Its mixed score increased from
2,032 (1,978–2,068) to 2,094 (2,073–2,113) ops/s. Against
the same-process graphql.web controls, the deficit fell from
16.1% to 14.1%. In isolation, gqqql increased from 2,719
(2,697–2,737) to 2,809 (2,767–2,841) against graphql.web at
2,672 (2,623–2,702) after the change. Reject direct keyword
reads and the split scanner for their inconsistent or slower
controls. The ranked table below retains the earlier scoreboard
so all of its rows use the same measured revision.

### Validation and input coercion scoreboard

All validation arms use prepared schemas and parsed documents. The two shim
arms use its specified rules on parser-owned and editable GraphQL.js ASTs.
Preflights check the diagnostic counts. GraphQL.js emits suggestion text
that gqqql omits. The coercion rows compare warmed and compile-and-run plans
with the corresponding GraphQL.js input coercion.

| Preparsed workload | gqqql ops/s | GraphQL.js 17 ops/s | GraphQL.js 16 ops/s | vs GraphQL.js 17 |
| --- | ---: | ---: | ---: | ---: |
| wide | 48,136 (47,913–49,956) | 8,456 (8,356–8,598) | 8,398 (7,977–8,538) | 5.69× |
| deep | 38,887 (38,285–39,402) | 6,604 (6,479–6,658) | 6,035 (5,833–6,174) | 5.89× |
| invalid selections | 44,026 (39,408–44,367) | 965.4 (935.3–990.8) | 1,012 (916.8–1,027) | 45.60× |
| directives and input objects | 9,679 (9,600–9,790) | 1,734 (1,697–1,802) | 1,713 (1,626–1,754) | 5.58× |
| overlapping fragments | 13,172 (13,054–13,629) | 2,635 (2,605–2,669) | 2,774 (2,727–2,833) | 5.00× |
| variables across fragments | 12,107 (11,426–12,354) | 2,196 (2,143–2,205) | 2,119 (2,099–2,188) | 5.51× |
| operations sharing fragments | 1,508 (1,499–1,526) | 519.7 (507.3–527.5) | 463.7 (462.1–473.4) | 2.90× |
| nested variables, compiled plan | 26,613 (25,642–26,888) | 17,432 (16,680–17,488) | 6,523 (6,258–6,615) | 1.53× |
| nested variables, compile and run | 26,846 (26,583–27,031) | 17,432 (16,680–17,488) | 6,523 (6,258–6,615) | 1.54× |

| Workload | Native ops/s | Shim parser-owned ops/s | Shim editable ops/s | GraphQL.js 17 ops/s |
| --- | ---: | ---: | ---: | ---: |
| wide | 47,731 (47,169–49,234) | 18,641 (18,297–18,996) | 17,983 (17,505–18,246) | 8,288 (8,174–8,429) |
| deep | 38,535 (38,289–39,039) | 10,759 (10,528–10,948) | 10,121 (8,891–10,209) | 6,382 (6,099–6,610) |
| invalid selections | 43,801 (43,367–44,330) | 2,693 (2,604–2,705) | 2,664 (2,611–2,709) | 993.6 (967.8–1,007) |
| directives and input objects | 9,848 (9,252–9,979) | 2,945 (2,837–2,975) | 2,677 (2,614–2,708) | 1,794 (1,702–1,826) |
| overlapping fragments | 13,642 (13,471–13,682) | 5,185 (5,083–5,259) | 4,717 (4,626–4,729) | 2,592 (2,537–2,635) |
| variables across fragments | 12,234 (11,629–12,459) | 3,858 (3,819–3,907) | 3,474 (3,389–3,514) | 2,181 (2,068–2,214) |
| operations sharing fragments | 1,487 (1,460–1,506) | 572.4 (548.0–587.0) | 546.6 (528.7–550.6) | 519.2 (513.7–526.0) |

### Shim incremental delivery

Compare the nested-defer fixture from
[`incremental-workloads.ts`](../bench/incremental-workloads.ts) against
baseline `8162076` on Apple M3 Ultra, Node 22.23.5 and GraphQL.js 17.1.0.
Time the built packages in separate processes in ABBA order. Each case
warms for half a measurement window and runs three measured laps per
process. The reported spread is the observed range across six laps.

The scoreboard case consumes all stages through its common iterator
interface and observes initial and patch data. The direct case drains
each engine's own iterator and counts payloads. Run both with the shim's
editable GraphQL.js document and with an immutable document from
`parse`. Native and stock retain prepared inputs. Preflight checks
initial and patch data, pending counts and completion counts. Native
and the shim each emit three payloads with two patches. Stock sends the
same two patches in two payloads. Amortized time per payload divides
whole-operation time by the packet count. It includes request setup,
execution and cancellation cleanup.

The editable direct baseline's inclusive CPU samples put 14.0% in
request adaptation, including 6.6% in AST conversion and 4.8% in
operation routing. The shim iterator handoff used 1.8% and its packet
view 0.8%. Error mapping had no work on these success payloads.
Garbage collection used 19.6% and abort cleanup's `DOMException`
construction 11.1%. Sampling showed 54.9 kB allocated per operation
(18.3 kB per payload), compared with 37.9 kB (12.6 kB per payload)
in native and 51.0 kB (25.5 kB per payload) in stock GraphQL.js.
The initial-payload-and-cancel probe put 18.4% in adaptation, including
9.0% in AST conversion. That probe includes early cleanup, so taking
the difference between it and a full drain does not isolate patch cost.

| Nested defer, editable shim input | Ops/s before → after (range) | p99 µs before → after (range) | Amortized µs/payload before → after |
| --- | ---: | ---: | ---: |
| Shim, scoreboard | 50,857 (49,301–51,537) → 64,093 (63,023–64,507) | 30.9 (29.1–36.0) → 24.9 (24.3–25.5) | 6.55 → 5.20 |
| GraphQL.js 17, scoreboard | 61,474 (61,010–62,580) → 61,619 (60,419–62,319) | 23.0 (21.0–24.0) → 24.3 (22.1–25.3) | 8.13 → 8.11 |
| Native, scoreboard | 105,043 (100,607–108,369) → 106,934 (105,189–108,137) | 12.4 (12.2–12.7) → 12.4 (12.3–12.8) | 3.17 → 3.12 |
| Shim, direct | 58,253 (57,493–58,865) → 74,155 (72,800–75,087) | 25.9 (25.4–26.5) → 20.9 (19.2–21.8) | 5.72 → 4.50 |
| GraphQL.js 17, direct | 68,781 (67,908–70,279) → 69,063 (64,990–69,735) | 21.0 (19.1–21.6) → 21.0 (18.8–21.8) | 7.27 → 7.24 |
| Native, direct | 112,994 (110,133–113,646) → 114,529 (108,804–115,993) | 11.6 (11.5–11.9) → 11.5 (11.5–12.0) | 2.95 → 2.91 |

The shim's mirrored scoreboard pairs were 51,233 → 64,135 and
50,482 → 64,050 ops/s with p99 31.5 → 25.2 and 29.9 → 24.6 µs.
Direct pairs were 58,630 → 73,898 and 58,066 → 74,955 ops/s with
p99 26.2 → 21.3 and 25.4 → 20.3 µs. The updated shim beats
stock throughput by 4.0% through the scoreboard and 7.4% directly.
Its direct p99 sits in stock's observed range.

In the exploratory screen, forwarding successful payloads and mapping
one continuation increased editable scoreboard throughput from 51,190
to 53,102 ops/s. Adding concrete path recipes and folding the shim's
request setup into its adapter increased it to 57,268. Direct
construction for common editable selection nodes then reached 63,222
ops/s. These are sequential screens. The table measures the combined
change in mirrored runs.

| Parser-owned input, direct drain | Ops/s before → after (range) | p99 µs before → after (range) | Amortized µs/payload before → after |
| --- | ---: | ---: | ---: |
| Nested defer, shim | 88,942 (87,107–89,351) → 108,062 (107,124–109,041) | 14.5 (14.0–17.4) → 12.3 (11.9–12.4) | 3.75 → 3.08 |
| Nested defer, native | 110,970 (109,860–113,153) → 112,784 (103,115–113,904) | 11.9 (11.5–12.1) → 11.8 (11.5–12.4) | 3.00 → 2.96 |
| Wide streams, shim | 6,109 (5,098–6,767) → 7,427 (7,347–7,580) | 344.0 (256.5–438.4) → 202.6 (196.8–206.0) | 1.35 → 1.11 |
| Wide streams, native | 6,955 (6,028–7,630) → 7,650 (7,501–7,852) | 266.1 (213.2–300.8) → 201.0 (191.5–214.5) | 1.19 → 1.08 |

Parser-owned shim direct pairs were 88,730 → 107,901 and
89,154 → 108,223 ops/s with p99 14.7 → 12.3 and 14.4 → 12.2 µs.
The shim sits 4.2% below native by median, with overlapping ranges.
In the initial-and-cancel probe its throughput went from
142,953 (134,888–144,180) to 195,883 (192,648–198,982) ops/s.
Wide streams emitted 121 payloads for both engines. Shim pairs were
5,718 → 7,382 and 6,761 → 7,525 ops/s with p99 381.5 → 201.6 and
256.6 → 203.7 µs. Native also varied, so the full stream delta
includes a faster session. Both pairs reduced the shim's direct
latency relative to native.

On the final editable direct profile, adaptation used 9.7% of CPU,
including 3.4% in AST conversion and 4.7% in operation routing.
The iterator handoff fell from 1.8% to 0.3% and packet mapping
from 0.8% to under 0.1%. Garbage collection fell to 11.9%.
Sampled allocation fell to 48.6 kB per operation, or 16.2 kB
per payload. The parser-owned shim used 38.7 kB per operation
against native's 37.6 kB. Its adaptation used 2.3% of CPU
and garbage collection 2.2%. Its largest samples were abort
cleanup (20.3%) and native leaf-array completion (16.2%).
Editable inputs still need conversion and fresh routing because
callers can change the AST between requests. No payload grouping,
resolver signatures or native execution changed.

The isolated editable-to-native conversion control measured
1.071 million (1.053–1.095) → 1.650 million (1.601–1.663)
ops/s, with p99 1.21 → 0.79 µs. Warm shim wide measured 20,277
(19,483–20,591) → 20,205 (20,087–20,410) ops/s. Its variables
control measured 19,527 (18,740–20,046) → 19,668 (19,367–19,798).
The first hello control ran at about twice its usual throughput
in one baseline process. In two dedicated mirrored pairs,
hello measured 2.64 → 2.81 and 2.78 → 2.73 million ops/s, with
baseline and candidate ranges overlapping. The default-property and
resolver-info controls also showed overlapping ranges.

### Execution scoreboard

The current native wide interpreter floor on the warm result is
19.42 µs above graphql-jit (47.46 versus 28.04 µs p50).
Common JSON changes that gap to 19.44 µs (85.23 versus
65.79 µs). The wide execution work remains parked.
[LLP 0009](0009-execution.guide.md#current-wide-interpreter-floor)
records the per-field attribution and previous trials.

The warm arms reuse parsers' documents, schemas, plans or compiled
functions and route through the same fixtures and authored response-byte
checks. The result-only and common-JSON arms exclude parse, validation,
compilation and transport. Each hello, wide, aliased and variables
fixture gets its own process. The flat 50,000 case uses default property
resolution in every arm. Sub-microsecond timings are sensitive to the
timer and call overhead.

| Prepared workload | Engine | ops/s | p50 µs | p99 µs |
| --- | ---: | ---: | ---: | ---: |
| hello | Native | 10,141,089 (9,757,900–10,233,244) | 0.083 (0.083–0.083) | 0.104 (0.084–0.125) |
| hello | Shim | 4,972,430 (4,873,985–5,020,027) | 0.167 (0.167–0.167) | 0.250 (0.250–0.250) |
| hello | GraphQL.js 17 | 250,174 (244,743–255,183) | 3.8 (3.7–3.9) | 5.2 (5.0–5.4) |
| hello | graphql-jit | 10,473,090 (9,918,385–10,868,353) | 0.083 (0.042–0.083) | 0.084 (0.084–0.125) |
| hello + JSON | Native | 3,506,668 (3,353,367–3,541,985) | 0.250 (0.250–0.250) | 0.375 (0.334–0.375) |
| hello + JSON | Shim | 2,544,832 (2,512,592–2,580,690) | 0.375 (0.334–0.375) | 0.500 (0.500–0.500) |
| hello + JSON | GraphQL.js 17 | 237,147 (234,000–241,896) | 4.0 (3.9–4.1) | 5.5 (5.3–5.7) |
| hello + JSON | graphql-jit | 5,612,208 (5,554,943–5,655,681) | 0.125 (0.125–0.166) | 0.209 (0.209–0.209) |
| wide | Native | 20,249 (19,862–20,571) | 47.5 (47.2–48.2) | 79.0 (71.2–131.6) |
| wide | Shim | 19,968 (19,398–20,606) | 48.2 (47.2–51.2) | 125.4 (117.8–142.9) |
| wide | GraphQL.js 17 | 4,832 (4,539–4,935) | 195.9 (193.4–218.3) | 345.3 (317.2–375.8) |
| wide | graphql-jit | 33,128 (29,790–35,703) | 28.0 (26.5–31.5) | 112.1 (95.8–136.3) |
| wide + JSON | Native | 11,180 (10,983–11,606) | 85.2 (84.5–90.9) | 176.2 (166.5–184.0) |
| wide + JSON | Shim | 11,225 (11,019–11,507) | 86.4 (84.8–88.8) | 198.6 (165.3–203.9) |
| wide + JSON | GraphQL.js 17 | 3,401 (3,345–3,460) | 281.7 (278.7–286.5) | 423.5 (404.2–449.2) |
| wide + JSON | graphql-jit | 14,693 (13,957–15,415) | 65.8 (62.9–70.0) | 161.9 (144.6–184.4) |
| aliased | Native | 20,315 (19,978–20,514) | 47.6 (47.2–47.9) | 83.3 (73.4–141.8) |
| aliased | Shim | 17,992 (16,145–20,237) | 48.6 (47.7–48.9) | 472.3 (109.4–841.5) |
| aliased | GraphQL.js 17 | 4,825 (4,785–4,841) | 197.0 (196.3–200.0) | 342.3 (326.3–361.4) |
| aliased | graphql-jit | 33,101 (31,379–35,563) | 28.5 (26.2–29.5) | 110.7 (102.2–137.1) |
| aliased + JSON | Native | 11,229 (10,827–11,379) | 85.9 (85.4–91.9) | 176.8 (171.1–193.0) |
| aliased + JSON | Shim | 10,449 (9,926–11,423) | 87.4 (85.8–87.7) | 478.4 (165.3–805.5) |
| aliased + JSON | GraphQL.js 17 | 3,356 (3,320–3,447) | 285.0 (280.6–286.1) | 435.4 (412.1–453.1) |
| aliased + JSON | graphql-jit | 14,622 (14,255–15,097) | 65.3 (63.2–66.4) | 159.2 (150.7–184.3) |
| variables | Native | 19,889 (19,434–20,273) | 48.4 (47.8–49.0) | 103.9 (80.5–166.8) |
| variables | Shim | 16,181 (15,591–16,285) | 49.2 (48.7–50.3) | 810.4 (797.7–852.3) |
| variables | GraphQL.js 17 | 4,814 (4,796–4,902) | 195.6 (195.0–197.4) | 341.9 (319.2–352.4) |
| variables | graphql-jit | 34,751 (33,685–35,054) | 26.9 (26.5–28.2) | 115.6 (93.5–123.1) |
| variables + JSON | Native | 11,300 (11,157–11,473) | 86.2 (85.0–87.3) | 184.3 (166.3–194.8) |
| variables + JSON | Shim | 9,968 (9,815–10,073) | 87.2 (86.8–88.2) | 785.6 (767.2–792.3) |
| variables + JSON | GraphQL.js 17 | 3,359 (3,188–3,391) | 285.2 (281.8–295.2) | 453.2 (436.8–472.2) |
| variables + JSON | graphql-jit | 15,100 (14,646–15,216) | 63.5 (63.2–66.8) | 160.1 (138.9–191.2) |
| flat 50000 | Native | 231.2 (226.7–234.1) | 3,273 (3,248–3,369) | 9,394 (8,132–10,219) |
| flat 50000 | Shim | 229.5 (216.1–236.2) | 3,355 (3,206–3,588) | 9,487 (8,722–11,064) |
| flat 50000 | GraphQL.js 17 | 71.9 (65.9–74.8) | 13,435 (13,021–14,723) | 17,702 (16,790–18,539) |
| flat 50000 | graphql-jit | 505.0 (497.5–512.1) | 1,873 (1,845–1,909) | 4,303 (3,836–4,962) |
| flat 50000 + JSON | Native | 146.7 (143.1–147.3) | 5,795 (5,749–6,015) | 11,844 (11,462–12,150) |
| flat 50000 + JSON | Shim | 146.1 (144.8–149.4) | 5,791 (5,665–6,016) | 11,617 (10,590–11,774) |
| flat 50000 + JSON | GraphQL.js 17 | 49.4 (48.2–50.1) | 19,722 (19,215–20,376) | 23,401 (22,539–24,378) |
| flat 50000 + JSON | graphql-jit | 224.7 (222.6–229.2) | 4,337 (4,253–4,407) | 6,534 (5,790–7,584) |

#### Compilation and first request

Compile-only arms recompile the same validated document and warm the
compiler before timing. Compile-and-execute arms start at the same
prepared-document boundary, compile anew and return one result. Each
cold pipeline arm instead takes the same source through parse,
validation, planning or compilation, execution and JSON. Compilation
is charged inside the JIT pipeline.

| Prepared document | Compiles/s | p50 µs | p99 µs |
| --- | ---: | ---: | ---: |
| hello | 106,826 (101,196–107,949) | 8.9 (8.9–9.5) | 12.4 (11.5–12.4) |
| wide | 23,853 (23,576–24,284) | 39.4 (39.0–40.0) | 54.3 (52.3–55.3) |
| variables | 22,067 (21,815–22,188) | 42.9 (42.7–43.2) | 59.6 (58.8–60.8) |
| aliased | 23,717 (22,936–24,021) | 39.6 (39.2–40.1) | 54.8 (54.0–55.2) |

| Workload | Engine or boundary | ops/s | p50 µs | p99 µs |
| --- | ---: | ---: | ---: | ---: |
| hello | gqqql native pipeline | 167,194 (155,812–175,154) | 3.3 (3.3–3.5) | 7.0 (6.5–7.6) |
| hello | gqqql shim pipeline | 73,528 (71,160–74,319) | 10.2 (10.2–10.4) | 20.2 (19.4–22.2) |
| hello | graphql-js 17 pipeline | 19,293 (18,929–19,365) | 49.4 (49.3–50.3) | 90.5 (73.8–104.3) |
| hello | graphql-jit pipeline | 17,343 (16,976–17,701) | 54.5 (54.1–54.8) | 220.3 (197.7–237.7) |
| hello | graphql-jit compile and execute | 103,926 (103,198–105,552) | 9.1 (9.0–9.1) | 12.4 (12.2–12.8) |
| wide | gqqql native pipeline | 9,711 (9,469–9,895) | 95.4 (94.8–96.7) | 455.8 (433.1–524.9) |
| wide | gqqql shim pipeline | 7,616 (7,366–7,832) | 111.2 (109.3–112.6) | 928.7 (921.5–1,047) |
| wide | graphql-js 17 pipeline | 2,778 (2,748–2,826) | 342.9 (339.1–344.1) | 523.6 (508.4–545.8) |
| wide | graphql-jit pipeline | 5,808 (5,692–5,981) | 161.6 (157.8–162.3) | 367.2 (341.0–392.8) |
| wide | graphql-jit compile and execute | 12,666 (12,218–13,126) | 72.5 (69.2–72.6) | 251.7 (219.8–268.6) |
| variables | gqqql native pipeline | 9,228 (8,785–9,420) | 99.8 (98.9–103.9) | 471.5 (454.0–578.0) |
| variables | gqqql shim pipeline | 7,060 (6,665–7,315) | 118.6 (116.9–122.0) | 999.5 (952.7–1,036) |
| variables | graphql-js 17 pipeline | 2,700 (2,625–2,723) | 350.7 (348.2–359.2) | 549.6 (529.4–624.0) |
| variables | graphql-jit pipeline | 5,356 (5,230–5,489) | 173.7 (173.1–177.4) | 391.5 (376.8–448.3) |
| variables | graphql-jit compile and execute | 12,142 (11,763–12,914) | 75.2 (72.1–77.0) | 267.2 (239.0–282.1) |
| multi-root | gqqql native pipeline | 51,905 (50,453–53,497) | 14.2 (14.1–14.5) | 25.8 (24.8–28.6) |
| multi-root | gqqql shim pipeline | 23,845 (23,505–24,194) | 33.1 (32.9–33.3) | 74.7 (73.3–77.1) |
| multi-root | graphql-js 17 pipeline | 13,046 (12,356–13,456) | 71.9 (71.1–73.0) | 263.7 (245.5–291.9) |
| multi-root | graphql-jit pipeline | 9,120 (9,083–9,183) | 103.4 (102.9–104.3) | 322.3 (293.2–356.5) |
| multi-root | graphql-jit compile and execute | 22,781 (22,596–22,965) | 41.2 (41.1–41.3) | 60.2 (58.2–63.2) |
| aliased | gqqql native pipeline | 9,785 (9,772–9,891) | 95.2 (94.5–95.8) | 472.2 (444.3–486.6) |
| aliased | gqqql shim pipeline | 7,661 (7,490–7,707) | 110.7 (109.9–111.9) | 968.9 (927.4–989.1) |
| aliased | graphql-js 17 pipeline | 2,726 (2,597–2,746) | 348.4 (347.0–356.2) | 555.9 (537.1–647.5) |
| aliased | graphql-jit pipeline | 5,588 (5,250–5,768) | 167.2 (165.5–185.3) | 391.7 (366.8–470.0) |
| aliased | graphql-jit compile and execute | 12,497 (12,356–12,861) | 72.4 (71.1–73.1) | 259.5 (247.6–283.3) |

#### Staged delivery, subscriptions and scale

The staged comparison drains all payloads from matching prepared
requests. Nested defer emitted native 3 payloads and 2 patches, shim 3 payloads and 2 patches, graphql-js 17 2 payloads and 2 patches. The preflight checks initial and patch data. The
direct native and shim drain checks also compare full ordered payload
bytes. Graphql-jit has no staged-delivery arm.

| Workload | Engine | ops/s | p50 µs | p99 µs |
| --- | ---: | ---: | ---: | ---: |
| overlapping defer | consume stages | 183,534 (176,787–188,604) | 5.2 (5.1–5.3) | 7.2 (7.0–7.4) |
| wide streams | consume stages | 6,300 (5,907–6,368) | 151.2 (150.3–167.6) | 251.6 (249.1–305.1) |
| sync stream | consume stages | 9,729 (9,554–9,809) | 97.5 (97.2–98.4) | 182.8 (181.6–190.7) |
| object stream | consume stages | 16,676 (16,331–16,843) | 56.9 (56.7–58.1) | 150.1 (145.3–169.5) |
| async stream | consume stages | 8,370 (7,858–8,440) | 113.5 (112.3–115.6) | 223.7 (205.4–281.5) |
| 128 events | native | 7,202 (6,636–7,340) | 132.8 (130.8–147.5) | 224.3 (205.7–309.7) |
| 128 overlapping events | native | 4,254 (4,219–4,280) | 224.9 (223.5–227.3) | 332.5 (322.8–334.0) |
| cancel pending pull | native | 241,134 (233,120–246,805) | 3.9 (3.8–4.0) | 5.5 (5.3–5.6) |
| catalog 144x96 | gqqql pipeline | 189.5 (187.6–193.0) | 5,290 (5,231–5,316) | 6,167 (5,696–7,019) |
| catalog 144x96 | graphql-js 17 pipeline | 74.7 (71.6–76.1) | 13,138 (12,827–13,276) | 15,535 (14,631–15,969) |
| flat 50000 | gqqql pipeline | 50.3 (46.3–51.7) | 19,494 (19,005–21,353) | 21,571 (20,481–24,251) |
| flat 50000 | graphql-js 17 pipeline | 47.4 (44.7–48.7) | 20,513 (20,404–22,701) | 23,510 (21,343–24,110) |
| deep narrow 216 | gqqql pipeline | 2,059 (1,994–2,083) | 420.6 (418.5–431.0) | 1,210 (1,179–1,338) |
| deep narrow 216 | graphql-js 17 pipeline | 1,001 (995.4–1,008) | 937.6 (934.1–941.6) | 1,489 (1,392–1,642) |
| wide document 8192 | gqqql pipeline | 153.2 (149.8–155.9) | 6,409 (6,206–6,459) | 8,405 (8,163–9,889) |
| wide document 8192 | graphql-js 17 pipeline | 55.2 (53.4–55.7) | 17,775 (17,632–18,503) | 19,691 (19,085–20,277) |
| nested defers | gqqql native | 106,635 (102,187–108,113) | 8.8 (8.7–8.9) | 12.6 (12.0–13.3) |
| nested defers | shim | 66,481 (64,389–67,120) | 14.3 (14.1–14.4) | 19.8 (18.9–20.0) |
| nested defers | graphql-js 17 | 61,643 (60,943–64,525) | 14.5 (14.3–14.6) | 23.6 (19.8–25.0) |

| Workload | AST and drain boundary | ops/s | p50 µs | p99 µs |
| --- | ---: | ---: | ---: | ---: |
| nested defers | native drain | 113,645 (105,438–114,386) | 8.4 (8.3–9.3) | 11.8 (11.6–12.2) |
| nested defers | shim editable drain | 76,910 (74,588–77,140) | 12.5 (12.5–12.7) | 17.5 (17.1–17.8) |
| nested defers | shim parser-owned drain | 106,775 (104,235–107,711) | 9.0 (8.9–9.1) | 12.6 (12.0–12.8) |
| wide streams | native drain | 6,909 (6,893–6,951) | 138.0 (137.6–138.3) | 227.9 (219.2–229.9) |
| wide streams | shim editable drain | 6,354 (6,271–6,442) | 149.8 (148.9–150.4) | 244.7 (233.3–256.3) |
| wide streams | shim parser-owned drain | 6,541 (6,484–6,552) | 146.4 (145.9–147.0) | 233.9 (230.3–242.3) |

#### Argument handling and editable execution

The argument suite compares cold pipelines and warm matching operations.
The editable suite compares the same warm shim document sources through
the mutable or parser-owned entry. The editable run from run 97 is
documented in [LLP 0011](0011-graphql-js-shim.guide.md#editable-execution-snapshots).

| Workload | Engine or AST boundary | ops/s | p50 µs | p99 µs |
| --- | ---: | ---: | ---: | ---: |
| literal arguments 16 | gqqql pipeline | 7,641 (7,586–7,842) | 111.7 (110.1–112.5) | 843.6 (819.1–906.0) |
| literal arguments 16 | graphql-js 17 pipeline | 3,184 (3,097–3,266) | 299.0 (293.9–306.8) | 485.2 (445.0–532.0) |
| literal arguments 16 | gqqql warm | 138,548 (136,544–140,944) | 6.5 (6.4–6.6) | 9.5 (9.0–9.7) |
| literal arguments 16 | graphql-js 17 warm | 32,395 (30,632–33,162) | 29.6 (29.4–32.5) | 41.0 (40.7–41.5) |
| mixed arguments 16 | gqqql pipeline | 9,683 (8,770–10,116) | 81.5 (79.2–85.8) | 1,158 (1,021–1,297) |
| mixed arguments 16 | graphql-js 17 pipeline | 3,541 (3,269–3,670) | 268.5 (262.7–294.5) | 473.0 (396.8–545.0) |
| mixed arguments 16 | gqqql warm | 73,382 (64,303–78,019) | 12.5 (11.8–13.3) | 18.0 (16.5–22.5) |
| mixed arguments 16 | graphql-js 17 warm | 49,656 (43,456–51,080) | 19.1 (18.7–20.8) | 25.8 (25.2–26.8) |
| literal arguments 192 | gqqql pipeline | 693.9 (662.4–712.8) | 1,210 (1,197–1,330) | 2,629 (2,495–2,825) |
| literal arguments 192 | graphql-js 17 pipeline | 320.4 (310.8–323.3) | 3,032 (3,010–3,129) | 3,805 (3,457–3,934) |
| literal arguments 192 | gqqql warm | 10,584 (9,928–10,857) | 84.5 (83.5–87.7) | 448.6 (436.8–524.6) |
| literal arguments 192 | graphql-js 17 warm | 3,094 (3,059–3,159) | 307.1 (301.5–320.5) | 460.8 (448.8–517.5) |
| mixed arguments 192 | gqqql pipeline | 943.6 (922.2–965.8) | 848.5 (843.8–856.2) | 2,373 (2,150–2,546) |
| mixed arguments 192 | graphql-js 17 pipeline | 362.5 (353.5–370.8) | 2,659 (2,617–2,720) | 3,433 (3,242–3,872) |
| mixed arguments 192 | gqqql warm | 6,591 (6,475–6,674) | 140.8 (139.8–141.2) | 481.2 (458.1–494.7) |
| mixed arguments 192 | graphql-js 17 warm | 5,636 (5,257–5,672) | 170.1 (169.0–186.2) | 328.0 (308.4–365.1) |
| hello | editable execute | 584,625 (563,496–604,230) | 1.6 (1.6–1.7) | 2.2 (2.0–2.3) |
| hello | owned execute | 4,743,498 (4,676,027–4,835,546) | 0.167 (0.167–0.167) | 0.250 (0.250–0.291) |
| wide | editable execute | 18,886 (18,614–19,026) | 51.4 (51.0–51.7) | 146.8 (141.1–152.0) |
| wide | owned execute | 20,092 (19,974–20,525) | 47.9 (47.3–48.1) | 145.0 (136.8–152.9) |
| variables | editable execute | 18,148 (17,645–18,290) | 52.7 (52.5–53.4) | 201.8 (197.9–214.2) |
| variables | owned execute | 19,728 (19,434–19,915) | 48.4 (48.1–48.9) | 194.6 (185.5–198.5) |
| multi-root | editable execute | 114,102 (111,800–116,301) | 8.0 (8.0–8.2) | 11.3 (10.8–11.4) |
| multi-root | owned execute | 207,892 (206,654–209,847) | 4.2 (4.2–4.2) | 6.0 (6.0–6.1) |
| mixed-192 | editable execute | 1,349 (1,317–1,357) | 719.4 (716.8–721.6) | 927.1 (911.0–1,033) |
| mixed-192 | owned execute | 2,644 (2,635–2,660) | 362.3 (360.7–362.7) | 549.8 (533.2–555.2) |

### Packed hello request breakdown

The starting revision was `164924e`. Use Mercurius 16.13.0 and
Fastify 5.12.8 on Node 22.23.5, with packed dependencies and the
same loopback POST as the scoreboard. All timed workers checked
the same response bytes. The stock JIT worker compiled once.

In 1,000 diagnostic calls through `server.graphql`, each mode parsed
and validated once. The warm source lookup is Mercurius's LRU hit.
No variable input was supplied, so Mercurius skipped variable
validation. It assigned its lifecycle-hook fields to context and
checked for callbacks, with no user hooks installed. Stock used
the compiled document entry. The interpreter branch built an
execution argument record and checked the returned result for
incremental delivery. Native selected the operation and looked up
its plan and the cached scalar entry. The packed shim also looked
up its routing and hook binding and built request-local resolver
info. Native completed the scalar and built a fresh null-prototype
data record. Stock JIT had already bound the resolver coordinate
and response key and built its result directly. The three workers
used Fastify's usual JSON response path.

| Sampled CPU, µs/request | Stock jit: 1 | Native diagnostic | Packed shim |
| --- | ---: | ---: | ---: |
| Mercurius `fastifyGraphQl` inclusive | 0.46 | 1.64 | 1.75 |
| Lifecycle context assignment, within that stack | 0.11 | 0.45 | 0.33 |
| Warm native checked plan, within that stack | — | 0.12 | 0.11 |
| Shim execution adaptation, within that stack | — | — | 0.32 |
| Fastify serialization inclusive | 0.30 | 0.38 | 0.35 |
| Incoming secure JSON parse, self | 0.36 | 1.14 | 1.53 |
| Node `nextTick`, self | 0.16 | 1.61 | 2.05 |

These are sampled attributions, with some child rows included in
their parents. Inlining changes which frame receives samples.
The host also spends time in body handling, routing, promise
continuations and socket writes. TurboFan optimized
`fastifyGraphQl` in all three workers. The trace recorded no
bailout in that function or the secure JSON parser during the
sample. The profile does not establish the cause of each
difference in the shared host frames.

Two separate in-process `server.graphql` runs per mode measured
median times of 0.365 µs (0.358–0.377) for stock JIT,
0.411 µs (0.405–0.415) for native and 0.572 µs (0.493–0.658)
for the shim. Adding the same `JSON.stringify` gave 0.489 µs
(0.484–0.496), 0.652 µs (0.647–0.676) and 0.830 µs
(0.739–0.886), respectively. Compilation was outside timing.
The native in-process difference with JSON is about 0.16 µs,
compared with about 2.5 µs of reciprocal throughput in the first
packed native vs stock JIT screen. The in-process timing excludes
Fastify and loopback transport.

The host diagnostic replaced execution with a fresh authored result
while retaining Mercurius's ordinary route and cache. On the packed
shim installation it reached 60,513 req/s with null-prototype data
and 62,656 with ordinary data, at p99 2 and 1 ms. The stock
installation with the same ordinary result reached 71,665 req/s at
1 ms. The actual stock JIT control varied from 61,805 to 70,083
req/s across the initial and diagnostic screens. The result-only
arms are diagnostic limits, with no field dispatch or result
coercion. They show why a faster GraphQL entry alone cannot be
credited with recovering the whole host gap. The profiles leave
the cause of the host variability open.

#### Warm entry and result representation trials

A V8 map probe confirmed that the previous singleton output used
dictionary properties. Constructing the own response key in an object
literal and then setting its prototype to null kept fast properties.
That trial raised native execution plus JSON from 3.33 to 4.71 million
ops/s and lowered execution alone from 9.14 to 7.86 million.
Packed shim went from 58,689 to 60,127 req/s while the native
diagnostic went from 59,521 to 58,492. Setting the prototype
before writing the key and reusing built-in coercers reached 4.87
million native ops/s with JSON and 8.52 million without. Its packed
shim and native diagnostic measured 58,643 and 60,170 req/s.
All four candidate workers had 2 ms p99. Keep the original record
construction. The packed screens showed no consistent win from
changing the record, and pure execution slowed.

The same-cache single-operation admission and plan-bound coercers
were measured together in two mirrored processes per build, with
three 330 ms laps per process. Output data still uses the existing
null-prototype record.

| Warm execution | Ops/s before → after (range) | p99 µs before → after (range) |
| --- | ---: | ---: |
| Native | 8,893,257 (8,667,261–8,980,855) → 9,926,440 (9,512,769–9,999,955) | 0.125 → 0.104 (0.084–0.125) |
| Shim | 4,612,504 (4,536,035–4,660,901) → 4,762,779 (4,558,937–4,920,075) | 0.291 (0.250–0.292) → 0.270 (0.250–0.292) |
| Native + JSON | 3,205,126 (3,081,646–3,339,054) → 3,444,637 (3,275,662–3,509,519) | 0.416 (0.375–0.417) → 0.375 |
| Shim + JSON | 2,409,749 (2,368,317–2,445,915) → 2,520,938 (2,476,176–2,559,598) | 0.542 (0.500–0.542) → 0.500 |
| graphql-jit + JSON | 5,592,350 (5,532,652–5,701,412) → 5,653,439 (5,584,188–5,688,439) | 0.209 (0.208–0.209) → 0.209 (0.208–0.209) |

Native direct pairs were 8.95 → 9.99 and 8.83 → 9.90 million
ops/s. With JSON they were 3.34 → 3.45 and 3.19 → 3.36 million.
Shim with JSON went from 2.37 → 2.53 and 2.41 → 2.51 million.
Wide native and shim rows with JSON measured 9,189 → 9,385 and
9,953 → 9,970, with overlapping ranges. The cold flat single-row
control measured 120,090 (113,261–122,484) → 117,291
(114,244–120,418). Flat 1,000, nested arrays and catalog controls
also overlapped. The narrowest wall-clock readings are sensitive
to the timer resolution.

#### Packed confirmation

Use 64 connections with 5 s warmup and 10 s measurement per
worker. Reverse the worker order in the second pair. The old
and candidate package sets produced the same response hash.

| Packed hello | Pair 1, req/s before → after | Pair 2, req/s before → after | p99 ms |
| --- | ---: | ---: | ---: |
| Shim | 58,643 → 60,461 | 58,247 → 58,506 | 2 in all workers |
| Native diagnostic | 60,740 → 60,327 | 60,673 → 59,708 | 2 in all workers |
| Stock jit: 1 control | 63,068 | 70,932 | 1 in both workers |

The packed shim median rose from 58,445 to 59,484 req/s (+1.8%).
The ranges overlap. Stock still led in both pairs. Two additional
mirrored native pairs measured 58,783 → 60,871 and 58,980 → 59,620
req/s, both with 2 ms p99. Across all four native pairs the median
was 59,827 (58,783–60,740) → 60,018 (59,620–60,871).
The in-process gain shows that the native entry does less work,
with a much smaller change visible through the packed HTTP route.
The stock JIT tail remains one millisecond lower at the driver's
millisecond precision.

#### Separate Mercurius dispatch from the host path

Repeat the packed POST at gqqql `ba2b333` with the same Mercurius,
Fastify, response bytes and 64 connections. Read the response event
before Autocannon records its integer-millisecond histogram. The
optional `GQQQL_BENCH_PRECISE_P99=1` driver records every eighth
successful response in an integer-microsecond histogram and prints
`p99Microseconds` and `sampledLatencies`. This is sampled client
latency under load.

The two warm POST branches use the same HTTP route and body schema,
the same query LRU, and the same lifecycle context and error
finalizer. The LRU hit skips GraphQL parse and document validation.
Omitted variables skip variable validation in both. No user
lifecycle or reply callbacks run on this fixture. The ordinary
branch builds execution arguments, awaits `execute`, and checks
`initialResult`. The JIT branch checks its cached binding and
awaits `query`. Both hand the result to Fastify. A counter on the
compiled query's `stringify` recorded zero calls. Fastify's
serializer for the Mercurius POST response schema runs in both
arms and serializes the arbitrary `data` record through its
additional-property path. The JIT compiler's optional
query-specific serializer is outside this route.

The diagnostic workers replace either executor with a function
returning a fresh ordinary result. The compiled-slot control
installs that function in the same cache slot during warmup.
It reaches the JIT dispatch branch without generating a query
function. The plain control returns the same result from
`execute`. The real stock JIT control uses one compilation and
the real shim uses its interpreter. Each worker verifies the
same response bytes before and after load.

Four fresh workers per case ran in alternating forward and reverse
order, warming for 4 s and measuring for 6 s. Values are medians
and full worker ranges.

| Installation and callback | Requests/s | p99 µs |
| --- | ---: | ---: |
| Stock, actual JIT | 71,397 (70,752–71,445) | 1,736 (1,729–1,750) |
| Stock, compiled-slot fresh result | 71,947 (71,733–72,192) | 1,724 (1,716–1,733) |
| Stock, plain fresh result | 71,957 (71,499–72,363) | 1,722 (1,713–1,734) |
| Shim, actual interpreter | 59,323 (58,336–60,245) | 2,094 (2,067–2,129) |
| Shim, compiled-slot fresh result | 63,541 (61,989–63,707) | 1,962 (1,948–2,004) |
| Shim, plain fresh result | 61,171 (60,405–62,448) | 2,034 (1,980–2,057) |

On stock the two fresh-result callbacks delivered effectively
the same throughput. On the shim installation the compiled
slot gained 3.9% by median, equivalent to 0.61 µs of reciprocal
throughput. The same plain callback across both installations
still differed by 10,786 req/s, equivalent to 2.45 µs of
reciprocal throughput. The shim plain callback and stock actual
JIT differed by 298 µs at p99. The integer histogram's apparent
2 ms versus 1 ms exaggerates that difference.

Isolate host steps on the shim installation with the plain
fresh-result callback. Each row uses two mirrored pairs,
with 3 s warmup and 5 s measurement. Each temporary change
applies only to this authored success request. The controls
keep the normal HTTP listener and verify the same bytes.

| Host ablation | Requests/s by pair, before → trial | p99 µs by pair, before → trial |
| --- | ---: | ---: |
| Fastify response schema serializer → `JSON.stringify` | 61,162 → 60,509 / 61,782 → 64,042 | 2,041 → 1,970 / 2,015 → 1,942 |
| Fastify response schema serializer → prebuilt JSON bytes | 62,774 → 64,922 / 61,488 → 64,522 | 1,973 → 1,917 / 2,018 → 1,913 |
| Mercurius LRU hit → single cached entry | 63,024 → 62,147 / 61,078 → 63,997 | 1,973 → 2,008 / 2,029 → 1,934 |
| Install only the four empty request hook slots | 61,334 → 63,203 / 61,450 → 63,344 | 2,023 → 1,963 / 2,018 → 1,966 |
| Bypass success error and resolution checks, preserving the async return | 60,739 → 61,194 / 61,277 → 63,171 | 2,042 → 2,025 / 2,032 → 1,949 |
| Bypass Fastify's empty pre-serialization and on-send hook guards | 63,952 → 60,650 / 61,059 → 60,694 | 1,951 → 2,049 / 2,033 → 2,045 |
| Omit Mercurius's async POST on-request hook with CSRF disabled | 61,494 → 62,230 / 60,688 → 62,282 | 2,032 → 2,001 / 2,038 → 1,987 |
| Remove the POST body schema, retaining its response schema | 61,213 → 72,941 / 61,264 → 63,280 | 2,034 → 1,713 / 2,019 → 1,963 |
| Replace secure JSON parsing with the fixture's already parsed body | 60,950 → 63,146 / 63,293 → 64,042 | 2,033 → 1,972 / 1,962 → 1,949 |

The fixed-byte result saves about 0.65 µs of reciprocal throughput
by median. It omits actual serialization. Replacing the schema
serializer with ordinary JSON had no repeatable throughput benefit.
Reducing empty lifecycle setup saves about 0.48 µs and belongs to
Mercurius, which owns those context slots. Cache, error-guard and
reply-guard edits show mixed or host-sized changes. Removing the
body schema changes the HTTP route's setup as well as validation.
The body parser and body validation are shared Fastify request
checks. The measured ablations do not establish an additive
per-step budget and do not replace those checks in production.

For a narrower validation control, keep both route schemas and
replace only Fastify's body-validator call with its successful
return. In three mirrored pairs, requests/s were 60,987 → 62,683,
61,376 → 62,613 and 61,248 → 63,691. p99 was 2,036 → 1,979,
2,027 → 1,978 and 2,029 → 1,955 µs. The median saving is about
0.37 µs of reciprocal throughput. The larger gain in the
72,941 req/s worker appeared only with the schema registration
change.

With V8's optimizing tiers disabled in the server worker, the
same plain fresh-result callback measured 20,354 (20,216–20,491)
req/s on stock and 20,267 (20,190–20,344) on the shim installation.
Their p99 medians were 6,139 and 6,161 µs. These two mirrored
pairs put the same-callback installation gap below 0.5% in
that diagnostic. Disabling optimization is a diagnostic control.

Load both GraphQL packages before Mercurius registers its routes.
Keep the synthetic plain callback. Compare using the installation's
own API with selecting the other package's API for schema and
document setup. The load-only arm leaves all Mercurius imports
pointing to their original exports.

| Host installation | Package used for setup | Requests/s median (range) | p99 µs median (range) |
| --- | --- | ---: | ---: |
| Stock | Stock, plus unused shim import | 72,211 (72,058–72,365) | 1,722 (1,717–1,726) |
| Stock | Shim, both loaded | 71,718 (71,571–71,866) | 1,728 (1,726–1,730) |
| Shim | Shim, plus unused stock import | 71,866 (71,021–72,710) | 1,722 (1,711–1,733) |
| Shim | Stock, both loaded | 71,936 (71,763–72,109) | 1,726 (1,720–1,732) |

The unused stock import moves the shim's fresh-result throughput
into the stock range while retaining the shim's own schema and
document APIs. Selecting the other API adds no repeatable gain in
these controls. The actual shim interpreter also responds to the
unused import. Two mirrored pairs rose from 57,904 to 67,989
and from 58,853 to 68,277 req/s, with p99 2,131 → 1,818 and
2,115 → 1,822 µs. No operation compiled in any of those four
workers. Combined with the V8 tier control, this makes
startup-sensitive optimization of the shared host path the main
observed source of the installation gap. The exact V8 optimization
decision remains unidentified. The untouched shim plain controls
across the ablation blocks ranged from 60,688 to 63,952 req/s,
a spread of about 5.4%. Effects under 2% in single pairs are
within that variation. The fixed-byte, lifecycle and validation
trials quantify work owned by Fastify or Mercurius. Production
keeps the same request and serialization path. Loading an unused
implementation to steer the optimizer is a diagnostic and creates
an additional dependency without removing request work.

#### Trace the two Mercurius startups

At `32ed69c`, compare the fresh ordinary result callback on the
same packed shim installation, with and without the unused stock
import before route registration. Mercurius uses the shim in
both cases. Keep the 64-connection POST and check the authored
bytes and zero compile count before and after load.

The first attempt uses two mirrored pairs with a 3 s warmup and
4 s measurement. Record `--trace-opt`, `--trace-deopt`,
`--trace-file-names`, `--trace-turbo-inlining`, `--log-code`
and `--log-ic` in the server worker. Take a CPU profile at a
100 µs sampling interval during the measured segment. With those
diagnostics the pairs measured 58,776 → 67,376 and
56,216 → 67,508 req/s, with p99 2,127 → 1,852 and
2,217 → 1,843 µs.

Map the IC program counters to their logged JavaScript code
regions, retaining transitions and source positions. All four
workers have the same state tallies at the mapped host sites.
For example, `fastifyGraphQl` has 22 monomorphic sites and two
sites logged in state `X`. `rawBody` has seven monomorphic and
two polymorphic sites. `ContentTypeParser.run` has four
monomorphic sites. No mapped site in those functions, the
secure parser or Fastify's validation or pre-handler continuation
went megamorphic in either startup. This test holds result
allocation and shape constant.

CPU profile samples attributed to Node's `nextTick` dropped from
2.10 to 0.17 µs per completed request. The samples span request
read, write completion and stream teardown callers. The secure
JSON parser's `_parse` self samples dropped from 1.00 to 0.39 µs
and Mercurius's `fastifyGraphQl` from 0.39 to 0.17 µs.
These are sample attributions, which can move across frames
when V8 changes inlining.

TurboFan compiles `nextTick` in all four workers. Its logged code
size is 1,912 and 2,012 bytes without the stock import and 1,740
bytes in both imported workers. `ContentTypeParser.run` goes from
3,756 bytes in each control to 2,000 in each imported worker.
Fastify's `validationCompleted` inlines the pre-handler and
`wrapThenable` in both imported workers. Its compiled body is
1,260 bytes there. Only one control emits a standalone optimized
body, at 480 bytes. Both startups show isolated wrong-map
bailouts on request stream paths. The differing code sizes
and inlining identify candidates for a causal test.

The second attempt pairs the same startups without profiler
sampling. Each worker warms for 2 s and measures for 4 s.
Exclusion uses the negative TurboFan name filter. It prevents
standalone compilation of that function while leaving callers
eligible for inlining. Global inlining suppression is a
separate control.

| Server control | Requests/s by pair, plain → import | p99 µs by pair, plain → import |
| --- | ---: | ---: |
| Default optimizer | 61,040 → 71,280 / 60,832 → 71,104 | 2,033 → 1,736 / 2,041 → 1,737 |
| Disable TurboFan inlining | 49,000 → 55,408 / 49,520 → 55,296 | 2,553 → 2,249 / 2,513 → 2,239 |
| Compile synchronously, 3 s warmup and 5 s measurement | 62,922 → 72,083 / 61,501 → 72,109 | 1,961 → 1,716 / 2,013 → 1,731 |
| Exclude `nextTick` | 58,952 → 66,144 / 59,072 → 66,396 | 2,105 → 1,878 / 2,099 → 1,866 |
| Exclude `validationCompleted` | 61,456 → 72,432 / 61,808 → 71,824 | 2,026 → 1,707 / 2,024 → 1,721 |
| Exclude `ContentTypeParser.run` | 62,472 → 70,784 / 56,896 → 71,264 | 1,977 → 1,732 / 1,787 → 1,744 |
| Exclude `_parse` | 60,680 → 72,288 / 61,848 → 72,080 | 2,049 → 1,718 / 2,023 → 1,714 |
| Load the stock modules after warmup | 62,864 → 63,208 / 62,472 → 61,112 | 1,963 → 1,958 / 1,982 → 2,032 |

Turning off JS inlining preserves about 2.2 µs of the default
2.4 µs reciprocal-throughput difference. Excluding `nextTick`
narrows it to about 1.9 µs, through lower throughput on the
imported workers. The other individual exclusions preserve
the gap. The standalone `nextTick` code is implicated in
part of the effect. The trace does not establish that a
specific inlining decision explains the remaining gap.
Synchronous compilation retains the fast and slow regimes.
Loading the same modules after warmup produces mixed changes
within the measured host variation.

Separate `--print-opt-code --print-opt-code-filter=nextTick`
replays reproduce the 1,912 and 2,012 byte instruction bodies
in the controls and 1,740 bytes in both imported workers.
All four disassemblies list the same 13 inlined functions,
including `newAsyncId` and the queue helpers. The shorter body
contains two exits with the generic deopt reason versus five or
six in the controls. The trace shows no `nextTick` bailout.
Code size and the presence of a deopt exit do not establish how
much time its hot instruction sequence takes.

Bisect the cold import while keeping Mercurius's modules
pointed at the original shim exports. A screen of the stock
top-level `graphql/graphql` and `graphql/harness` modules
reached 72,080 and 72,838 req/s. Importing only
`graphql/validation/validate` was also sufficient. No call
to the imported validation function is necessary. Importing
the stock execution entry, language entry, type entry, type
validation, or either diagnostics module alone measured
61,192–63,702 req/s. Importing the shim's own execution
subpath earlier measured 63,984.

Narrower screens of stock `specifiedRules`, `TypeInfo` and
`ValidationContext` measured 61,501, 61,520 and 63,894 req/s,
respectively. The smallest sufficient import tested was
`graphql/validation/validate` with its transitive module graph.
In 3 s warmup and 5 s measurement pairs, the narrower entry
and its parent reproduced the improvement.

| Cold module import | Requests/s by pair, plain → import | p99 µs by pair, plain → import |
| --- | ---: | ---: |
| `graphql/graphql` | 61,533 → 72,250 / 62,006 → 72,147 | 2,023 → 1,722 / 2,011 → 1,724 |
| `graphql/validation/validate` | 60,867 → 72,224 / 60,995 → 68,202 | 2,046 → 1,722 / 2,032 → 1,747 |

The narrow validation import also reproduces the 1,740 byte
`nextTick` body with the same 13 inlined functions. It moves
the host into its fast regime while all warmed GraphQL results
come from the same authored callback. The two attempts locate
the effect in startup-sensitive optimization of shared Node
and Fastify code. They do not isolate a single compiler decision
that explains the full gap. Code specialization distributed
across request reading, tick scheduling and reply continuations
remains a candidate. Concurrent compilation alone and a
changed property IC at the mapped sites are unsupported by
these controls. There is no measured change to a shim object
or call pattern to carry into production.

### Packed Mercurius scoreboard

Separate Mercurius 16.13.0 and Fastify 5.12.8 workers use 64
connections, five seconds of warmup and a ten-second measurement.
The second round reverses mode order for each query. Stock `jit: 0`
runs GraphQL.js 17.1.0 and `jit: 1` runs graphql-jit 0.10.1.
The driver verifies the compile count and identical authored response
bytes. The native diagnostic keeps the packed route and substitutes
native execution. HTTP latency uses the load driver's millisecond precision.

| Cached HTTP POST | Mercurius mode | Requests/s by worker | Requests/s median (range) | p99 ms by worker |
| --- | ---: | ---: | ---: | ---: |
| hello | GraphQL.js 17, jit: 0 | 43,911 / 44,243 | 44,077 (43,911–44,243) | 2 / 2 |
| hello | graphql-jit, jit: 1 | 60,828 / 71,927 | 66,377 (60,828–71,927) | 2 / 1 |
| hello | Packed shim | 58,937 / 58,599 | 58,768 (58,599–58,937) | 2 / 2 |
| hello | Native control | 59,878 / 60,851 | 60,365 (59,878–60,851) | 2 / 2 |
| wide | GraphQL.js 17, jit: 0 | 3,045 / 3,045 | 3,045 (3,045–3,045) | 40 / 40 |
| wide | graphql-jit, jit: 1 | 9,710 / 9,288 | 9,499 (9,288–9,710) | 7 / 13 |
| wide | Packed shim | 8,098 / 7,949 | 8,024 (7,949–8,098) | 11 / 11 |
| wide | Native control | 8,056 / 8,141 | 8,098 (8,056–8,141) | 14 / 10 |
| variables | GraphQL.js 17, jit: 0 | 2,873 / 3,058 | 2,965 (2,873–3,058) | 41 / 40 |
| variables | graphql-jit, jit: 1 | 9,374 / 9,096 | 9,235 (9,096–9,374) | 7 / 13 |
| variables | Packed shim | 7,694 / 7,729 | 7,711 (7,694–7,729) | 16 / 16 |

### Runner scoreboard

Fetch arms build each request and consume the complete response. The
explicit Yoga integration matches `useEngine` across the shim and
GraphQL.js. Yoga's stock default executor is a separate control.
Node HTTP and WebSocket use loopback and reuse the connection. WebSocket
timings count completed operations.

| Fetch workload | Engine or cache | ops/s | p50 µs | p99 µs |
| --- | ---: | ---: | ---: | ---: |
| GET simple query | gqqql runner | 145,923 (140,044–148,537) | 6.6 (6.5–6.9) | 9.1 (8.9–9.5) |
| POST variables and async list | gqqql runner | 76,441 (72,046–77,791) | 12.6 (12.4–13.4) | 17.6 (17.3–18.3) |
| validation cache hit | gqqql runner | 61,995 (60,312–62,751) | 15.7 (15.5–15.9) | 21.3 (20.7–22.1) |
| wide JSON 32 rows | gqqql runner | 42,729 (42,434–43,044) | 22.7 (22.6–22.9) | 31.3 (31.0–31.8) |
| wide JSON 1024 rows | gqqql runner | 2,062 (2,037–2,069) | 468.1 (466.5–472.5) | 729.2 (699.0–782.7) |
| hello | owned cache | 97,498 (94,835–97,838) | 9.9 (9.9–10.0) | 13.7 (12.7–14.3) |
| hello | caller cache | 96,930 (96,544–97,632) | 10.0 (9.9–10.0) | 13.8 (13.8–14.0) |
| wide | owned cache | 6,332 (5,790–6,404) | 151.7 (151.5–168.3) | 312.7 (298.0–404.7) |
| wide | caller cache | 6,284 (5,828–6,417) | 152.4 (150.3–168.8) | 327.4 (290.8–389.6) |
| mixed-192 | owned cache | 5,800 (5,103–5,864) | 167.1 (166.3–190.0) | 305.0 (300.5–451.5) |
| mixed-192 | caller cache | 5,680 (5,313–5,884) | 168.8 (165.6–187.1) | 333.9 (301.0–392.2) |
| GET simple query | Yoga + shim | 58,036 (51,997–59,633) | 16.4 (16.2–16.7) | 23.9 (22.4–38.1) |
| POST variables and async list | Yoga + shim | 26,040 (23,977–27,085) | 34.4 (34.0–37.0) | 60.4 (47.4–91.1) |
| GET simple query | Yoga stock default | 62,685 (55,405–64,642) | 15.1 (14.9–15.8) | 21.6 (20.8–34.9) |
| POST variables and async list | Yoga stock default | 29,805 (29,125–30,579) | 31.3 (30.9–32.0) | 52.5 (45.0–55.7) |
| GET simple query | Yoga + GraphQL.js 17 via useEngine | 40,535 (34,970–41,734) | 23.7 (23.2–26.3) | 32.9 (31.8–54.4) |
| POST variables and async list | Yoga + GraphQL.js 17 via useEngine | 24,594 (22,484–25,010) | 37.5 (37.3–39.3) | 71.5 (59.3–109.4) |

| Node HTTP workload | req/s | p50 µs | p99 µs |
| --- | ---: | ---: | ---: |
| GET | 20,247 (19,552–20,773) | 47.5 (47.0–48.8) | 86.6 (62.1–96.1) |
| POST | 18,454 (16,971–18,866) | 53.6 (53.0–54.9) | 73.7 (66.0–120.6) |
| POST with Fetch context | 15,776 (15,369–16,098) | 61.3 (59.6–61.8) | 95.5 (87.7–111.0) |
| Custom Fetch | 16,908 (16,397–17,704) | 55.9 (54.3–57.5) | 98.6 (85.7–123.8) |
| SSE subscription | 13,812 (13,473–14,373) | 70.2 (68.2–71.8) | 100.1 (87.2–119.3) |
| Multipart stream | 10,947 (10,405–11,210) | 87.8 (85.5–92.2) | 171.9 (126.5–206.3) |

| WebSocket operation | Host send | ops/s |
| --- | ---: | ---: |
| query | sync | 33,312 (32,840–34,464) |
| subscription, 16 events | sync | 9,380 (9,303–9,429) |
| query | async | 32,546 (31,377–33,546) |
| subscription, 16 events | async | 8,808 (8,766–8,888) |

### Ranked remaining gaps

Rank the pre-change medians by throughput lost relative to the displayed reference,
within each matched boundary. Include internal native controls to
separate surface adaptation from engine work. Mark overlapping observed
ranges and omit deficits at or below 2%. Warm and cold rows have distinct
costs. Packed HTTP uses requests/s; other rows use operations/s.
The likely cause column combines existing profiles and the boundary
comparison. A range overlap or an inferred cause is weaker evidence
than a paired runtime change.

| Boundary | Workload | gqqql arm | Reference | gqqql / ref per s | Deficit | Status | Likely cost |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Validation | invalid selections | gqqql shim editable | all rules | 2,664 / 43,801 | 93.9% | Open | Compatibility error construction; generic walk is secondary |
| Validation | invalid selections | gqqql shim parser-owned | all rules | 2,693 / 43,801 | 93.9% | Open | Compatibility error construction; generic walk is secondary |
| Warm shim AST | hello | editable execute | owned execute | 584,625 / 4,743,498 | 87.7% | Open | Exact editable AST projection and routing, with distinct scalar-root admission |
| Validation | deep | gqqql shim editable | all rules | 10,121 / 38,535 | 73.7% | Open | Shim uses authored rule order and a composed walker, plus editable AST conversion |
| Validation | directives and input objects | gqqql shim editable | all rules | 2,677 / 9,848 | 72.8% | Open | Shim uses authored rule order and a composed walker, plus editable AST conversion |
| Validation | deep | gqqql shim parser-owned | all rules | 10,759 / 38,535 | 72.1% | Open | Shim uses authored rule order and a composed walker, plus editable AST conversion |
| Validation | variables across fragments | gqqql shim editable | all rules | 3,474 / 12,234 | 71.6% | Open | Shim uses authored rule order and a composed walker, plus editable AST conversion |
| Validation | directives and input objects | gqqql shim parser-owned | all rules | 2,945 / 9,848 | 70.1% | Open | Shim uses authored rule order and a composed walker, plus editable AST conversion |
| Validation | variables across fragments | gqqql shim parser-owned | all rules | 3,858 / 12,234 | 68.5% | Open | Shim uses authored rule order and a composed walker, plus editable AST conversion |
| Validation | overlapping fragments | gqqql shim editable | all rules | 4,717 / 13,642 | 65.4% | Open | Shim uses authored rule order and a composed walker, plus editable AST conversion |
| Validation | operations sharing fragments | gqqql shim editable | all rules | 546.6 / 1,487 | 63.2% | Open | Shim uses authored rule order and a composed walker, plus editable AST conversion |
| Validation | wide | gqqql shim editable | all rules | 17,983 / 47,731 | 62.3% | Open | Shim uses authored rule order and a composed walker, plus editable AST conversion |
| Validation | overlapping fragments | gqqql shim parser-owned | all rules | 5,185 / 13,642 | 62.0% | Open | Shim uses authored rule order and a composed walker, plus editable AST conversion |
| Validation | operations sharing fragments | gqqql shim parser-owned | all rules | 572.4 / 1,487 | 61.5% | Open | Shim uses authored rule order and a composed walker, plus editable AST conversion |
| Validation | wide | gqqql shim parser-owned | all rules | 18,641 / 47,731 | 60.9% | Open | Shim uses authored rule order and a composed walker, plus editable AST conversion |
| Cold shim boundary | hello | gqqql shim pipeline | gqqql native pipeline | 73,528 / 167,194 | 56.0% | Open | Shim validation dispatch, public AST view and execution adaptation |
| Warm result with JSON | hello | gqqql shim with JSON | graphql-jit with JSON | 2,544,832 / 5,612,208 | 54.7% | Open | Entry and resolver binding; common JSON also exposes result object shape |
| Warm result | flat 50000 | shim | graphql-jit | 229.5 / 505.0 | 54.5% | Parked, 50k default properties | Per-row result positions and breadth completion |
| Warm result | flat 50000 | native | graphql-jit | 231.2 / 505.0 | 54.2% | Parked, 50k default properties | Per-row result positions and breadth completion |
| Cold shim boundary | multi-root | gqqql shim pipeline | gqqql native pipeline | 23,845 / 51,905 | 54.1% | Open | Shim validation dispatch, public AST view and execution adaptation |
| Warm result | variables | gqqql shim | graphql-jit | 16,181 / 34,751 | 53.4% | Parked, wide interpreter | Breadth position and result materialization, plus shim routing on the shim arms |
| Warm result | hello | gqqql shim | graphql-jit | 4,972,430 / 10,473,090 | 52.5% | Open | Entry and resolver binding; common JSON also exposes result object shape |
| Warm shim boundary | hello | gqqql shim | gqqql native | 4,972,430 / 10,141,089 | 51.0% | Open | Shim request, result and resolver-info adaptation |
| Warm shim AST | mixed-192 | editable execute | owned execute | 1,349 / 2,644 | 49.0% | Open | Exact editable AST projection and routing, with distinct scalar-root admission |
| Warm result | aliased | gqqql shim | graphql-jit | 17,992 / 33,101 | 45.6% | Parked, wide interpreter | Breadth position and result materialization, plus shim routing on the shim arms |
| Warm shim AST | multi-root | editable execute | owned execute | 114,102 / 207,892 | 45.1% | Open | Exact editable AST projection and routing, with distinct scalar-root admission |
| Warm result | variables | gqqql native | graphql-jit | 19,889 / 34,751 | 42.8% | Parked, wide interpreter | Breadth position and result materialization, plus shim routing on the shim arms |
| Warm result | wide | gqqql shim | graphql-jit | 19,968 / 33,128 | 39.7% | Parked, wide interpreter | Breadth position and result materialization, plus shim routing on the shim arms |
| Warm result | wide | gqqql native | graphql-jit | 20,249 / 33,128 | 38.9% | Parked, wide interpreter | Breadth position and result materialization, plus shim routing on the shim arms |
| Warm result | aliased | gqqql native | graphql-jit | 20,315 / 33,101 | 38.6% | Parked, wide interpreter | Breadth position and result materialization, plus shim routing on the shim arms |
| Warm result with JSON | hello | gqqql native with JSON | graphql-jit with JSON | 3,506,668 / 5,612,208 | 37.5% | Open | Entry and resolver binding; common JSON also exposes result object shape |
| Warm result with JSON | flat 50000 | shim with JSON | graphql-jit with JSON | 146.1 / 224.7 | 35.0% | Parked, 50k default properties | Per-row result positions and breadth completion |
| Warm result with JSON | flat 50000 | native with JSON | graphql-jit with JSON | 146.7 / 224.7 | 34.7% | Parked, 50k default properties | Per-row result positions and breadth completion |
| Warm result with JSON | variables | gqqql shim with JSON | graphql-jit with JSON | 9,968 / 15,100 | 34.0% | Parked, wide interpreter | Breadth position and result materialization, plus shim routing on the shim arms |
| Staged drain | nested defers | shim editable drain | native drain | 76,910 / 113,645 | 32.3% | Open | Exact AST projection on editable input and compatibility iterator overhead |
| Warm result with JSON | aliased | gqqql shim with JSON | graphql-jit with JSON | 10,449 / 14,622 | 28.5% | Parked, wide interpreter | Breadth position and result materialization, plus shim routing on the shim arms |
| Warm shim boundary | hello | gqqql shim with JSON | gqqql native with JSON | 2,544,832 / 3,506,668 | 27.4% | Open | Shim request, result and resolver-info adaptation |
| Warm result with JSON | variables | gqqql native with JSON | graphql-jit with JSON | 11,300 / 15,100 | 25.2% | Parked, wide interpreter | Breadth position and result materialization, plus shim routing on the shim arms |
| Warm result with JSON | wide | gqqql native with JSON | graphql-jit with JSON | 11,180 / 14,693 | 23.9% | Parked, wide interpreter | Breadth position and result materialization, plus shim routing on the shim arms |
| Mixed parse | kitchen-sink | gqqql shim | graphql.web | 200,670 / 262,870 | 23.7% | Open | Mixed parser feedback, plus public document wrapping for the shim |
| Warm result with JSON | wide | gqqql shim with JSON | graphql-jit with JSON | 11,225 / 14,693 | 23.6% | Parked, wide interpreter | Breadth position and result materialization, plus shim routing on the shim arms |
| Cold shim boundary | variables | gqqql shim pipeline | gqqql native pipeline | 7,060 / 9,228 | 23.5% | Open | Shim validation dispatch, public AST view and execution adaptation |
| Warm result with JSON | aliased | gqqql native with JSON | graphql-jit with JSON | 11,229 / 14,622 | 23.2% | Parked, wide interpreter | Breadth position and result materialization, plus shim routing on the shim arms |
| Cold shim boundary | aliased | gqqql shim pipeline | gqqql native pipeline | 7,661 / 9,785 | 21.7% | Open | Shim validation dispatch, public AST view and execution adaptation |
| Cold shim boundary | wide | gqqql shim pipeline | gqqql native pipeline | 7,616 / 9,711 | 21.6% | Open | Shim validation dispatch, public AST view and execution adaptation |
| Mixed parse | many-small-operations | gqqql shim | graphql.web | 89,403 / 110,181 | 18.9% | Open | Mixed parser feedback, plus public document wrapping for the shim |
| Warm shim boundary | variables | gqqql shim | gqqql native | 16,181 / 19,889 | 18.6% | Open | Shim request, result and resolver-info adaptation |
| Mixed parse | deep narrow 216 | gqqql shim | graphql.web | 37,879 / 45,941 | 17.5% | Open | Mixed parser feedback, plus public document wrapping for the shim |
| Packed HTTP | variables | shim | stock jit: 1 | 7,711 / 9,235 | 16.5% | Parked, wide interpreter | Wide execution carried through transport |
| Mixed native parser | fragment fan-out 1024 | gqqql parse | graphql.web parse | 2,025 / 2,409 | 16.0% | Open | Parser specialization and process feedback |
| Packed HTTP | wide | shim | stock jit: 1 | 8,024 / 9,499 | 15.5% | Parked, wide interpreter | Wide execution carried through transport |
| Packed HTTP | wide | shim-native-control | stock jit: 1 | 8,098 / 9,499 | 14.7% | Parked, wide interpreter | Wide execution carried through transport |
| Mixed native parser | introspection | gqqql | graphql.web | 152,850 / 175,159 | 12.7% | Open | Parser specialization and process feedback |
| Fetch host | POST variables and async list | Yoga + shim | Yoga stock default | 26,040 / 29,805 | 12.6% | Open | Request and result adapters; stock default uses a different executor |
| Warm shim boundary | variables | gqqql shim with JSON | gqqql native with JSON | 9,968 / 11,300 | 11.8% | Open | Shim request, result and resolver-info adaptation |
| Packed HTTP | hello | shim | stock jit: 1 | 58,768 / 66,377 | 11.5% | Parked, packed hello host | Node/Fastify optimization and module order |
| Warm shim boundary | aliased | gqqql shim | gqqql native | 17,992 / 20,315 | 11.4% · overlap | Open | Shim request, result and resolver-info adaptation |
| Packed HTTP | hello | shim-native-control | stock jit: 1 | 60,365 / 66,377 | 9.1% · overlap | Parked, packed hello host | Node/Fastify optimization and module order |
| Mixed native parser | catalog 768x1 | gqqql parse | graphql.web parse | 3,698 / 4,037 | 8.4% | Open | Parser specialization and process feedback |
| Mixed native parser | catalog 72x48 | gqqql parse | graphql.web parse | 37,806 / 41,172 | 8.2% | Open | Parser specialization and process feedback |
| Staged drain | wide streams | shim editable drain | native drain | 6,354 / 6,909 | 8.0% | Open | Exact AST projection on editable input and compatibility iterator overhead |
| Warm shim AST | variables | editable execute | owned execute | 18,148 / 19,728 | 8.0% | Open | Exact editable AST projection and routing, with distinct scalar-root admission |
| Mixed native parser | kitchen-sink | gqqql | graphql.web | 238,054 / 258,764 | 8.0% | Open | Parser specialization and process feedback |
| Mixed native parser | order-dashboard | gqqql | graphql.web | 67,833 / 73,532 | 7.8% | Open | Parser specialization and process feedback |
| Fetch host | GET simple query | Yoga + shim | Yoga stock default | 58,036 / 62,685 | 7.4% · overlap | Open | Request and result adapters; stock default uses a different executor |
| Warm shim boundary | aliased | gqqql shim with JSON | gqqql native with JSON | 10,449 / 11,229 | 6.9% · overlap | Open | Shim request, result and resolver-info adaptation |
| Mixed parse | fragment fan-out 1024 | gqqql shim | graphql.web | 3,627 / 3,893 | 6.8% | Open | Mixed parser feedback, plus public document wrapping for the shim |
| Staged drain | nested defers | shim parser-owned drain | native drain | 106,775 / 113,645 | 6.0% · overlap | Open | Exact AST projection on editable input and compatibility iterator overhead |
| Warm shim AST | wide | editable execute | owned execute | 18,886 / 20,092 | 6.0% | Open | Exact editable AST projection and routing, with distinct scalar-root admission |
| Mixed native parser | catalog 144x96 | gqqql parse | graphql.web parse | 19,532 / 20,767 | 5.9% | Open | Parser specialization and process feedback |
| Staged drain | wide streams | shim parser-owned drain | native drain | 6,541 / 6,909 | 5.3% | Open | Exact AST projection on editable input and compatibility iterator overhead |
| Isolated parse | deep narrow 216 | gqqql parse | graphql.web parse | 32,277 / 34,057 | 5.2% · overlap | Open | Parser specialization and process feedback |
| Warm result | hello | gqqql native | graphql-jit | 10,141,089 / 10,473,090 | 3.2% · overlap | Open | Entry and resolver binding; common JSON also exposes result object shape |
| Mixed parse | introspection | gqqql shim | graphql.web | 175,889 / 180,988 | 2.8% · overlap | Open | Mixed parser feedback, plus public document wrapping for the shim |
| Mixed parse | wide document 8192 | gqqql shim | graphql.web | 1,699 / 1,741 | 2.4% · overlap | Open | Mixed parser feedback, plus public document wrapping for the shim |
| Mixed parse | catalog 72x48 | gqqql shim | graphql.web | 41,593 / 42,572 | 2.3% · overlap | Open | Mixed parser feedback, plus public document wrapping for the shim |
| Mixed native parser | wide document 8192 | gqqql parse | graphql.web parse | 1,081 / 1,105 | 2.2% · overlap | Open | Parser specialization and process feedback |

#### Cuts kept in this round

[Grouping the shim's specified-rule visitor hooks](0011-graphql-js-shim.guide.md#dispatch-for-specified-validation-rules)
raises parser-owned wide validation from 18,553 to 23,925 ops/s.
The valid fixtures gained 11–37%. The cold hello and multi-root
pipelines gained 18% and 22%. Error order, caps, feature behavior
and explicit custom dispatch are checked separately.

[Shared compatibility error descriptors](0011-graphql-js-shim.guide.md#error-descriptors-without-source-metadata)
reduce parser-owned invalid-selection p99 from 970 to 547 µs and
editable p99 from 991 to 471 µs on top of grouped dispatch. Median
throughput moves 2,772 → 2,858 and 2,793 → 2,891 respectively,
with overlapping ranges. Native validation still leads, especially
when reporting every problem on invalid documents. The exact
before/after controls and rejected trials are in the governing LLPs.

#### Next costs by likely cause

1. **Compatibility diagnostics and validation dispatch.** On the invalid
   fixture, the `GraphQLError` constructor accounted for 77.3–77.5% of
   shim CPU samples and 62.2–63.6% of sampled allocated bytes. The
   composed walk accounted for another 7.9–8.0% of CPU. On valid wide
   validation, the composed walk alone accounted for 49.8–51.3% of CPU.
   Target compatibility object construction on the invalid path and
   rule dispatch on the valid path while preserving stack, error order,
   limits and custom visitors.
2. **Warm editable execution.** The scalar-root case has the largest
   ratio, while mixed-192 and nested defer carry more absolute work.
   Exact snapshot comparison took 12.5% of CPU samples on editable
   nested defer and was absent from parser-owned replay. The next
   useful experiment would remove redundant projection allocations
   while accounting for every deep executable value.
3. **Warm shim request entry.** The `adapt` frame accounted for 11.7%
   of hello result-only CPU samples and 7.9% with common JSON. The
   remaining JSON cost includes result shape and serialization. The
   separate packed Node/Fastify host deficit stays parked.
4. **Mixed native parsing.** Fan-out and introspection spend about a
   third of sampled native CPU in name scanning. Introspection spends
   another 18.2% advancing through ignored tokens. The isolated
   parser runs change the relative order on several inputs. Verify a
   change in both process histories and against the same graphql.web
   control before attributing a win to a lexer edit.
5. **Shim tail under tight wide replays.** Result-only shim p99 on
   variables was 810 µs against 104 µs native, and aliased was
   472 µs against 83 µs. The aliased ranges crossed from a low-tail
   to a high-tail regime. Fixed-count V8 traces of 18,000 warmed
   queries promoted about 52–53 kB per shim request and performed
   14 major GCs for each shape. Native promoted about 1 B per
   request and performed zero major GCs. The same promotion also
   occurred in the isolated wide trace, whose measured p99 was
   less pronounced. These are in-process observations. The earlier
   packed experiment did not reproduce the pretenuring and rejected
   a shim-specific allocator. The native wide interpreter and 50k
   default-property list stay parked.

#### Follow-up on editable comparison and remaining diagnostic cost

The [key-order comparison trial](0011-graphql-js-shim.guide.md#key-order-stored-with-the-immutable-snapshot)
takes sampled editable nested-defer allocation from 44,967 to
43,469 bytes/op. The full native projection still allocates on
each request. The three parked items keep their status.

[Direct diagnostic conversion](0011-graphql-js-shim.guide.md#direct-conversion-of-native-diagnostic-records)
removes the intermediate response record and reduces invalid-selection
allocation and latency. Construction of compatible Error objects
dominates the residual shim cost. Keep the public diagnostics.

The [editable AST replay at `71cfdd4`](0011-graphql-js-shim.guide.md#editable-projection-and-scalar-comparison-replay)
puts exact comparison at 26.7% of sampled editable hello CPU, 25.2%
on mixed-192 and 9.2% on nested defer. Projection and comparison
together with conversion entry account for 20.1% on editable
nested defer. The matched drain delivers all payloads at 75,652
ops/s editable, 100,465 parser-owned and 113,455 native.

The callback reuse trial moved editable nested defer 75,896 →
75,421 ops/s and raised first-use hello p99 in both pairs. Comparing
scalars directly reached 77,576 ops/s on the reversed nested-defer
replay and held editable packed wide throughput and p99 within
0.3% in both pairs. Parser-owned wide p99 rose from 162 to 191 µs
in the repeated mixed in-process sweep. Neither trial met the
keep threshold across the matched executions and tails.

### Depth-first admission cost

The [depth-first admission witnesses](0009-execution.guide.md#depth-first-completion-admission-under-breadth)
reject the
trial before an executor change. The diagnostic scanned the existing
Mercurius wide (600 records and 101 arrays) and flat 50,000 default-property
inputs on Node 22.23.5 and an M3 Ultra. It reused the selected layout.
The direct scan reads each selected property. The brand-only scan
visits the same containers using Node's `util.types.isProxy`. The
descriptor scan combines that brand check with own data descriptors
and a stock iterator check. These scans produce no execution result.
Each value is the median of three serial 500 ms laps and their range.

| Input | Direct scan, µs | Node brand scan, µs | Brand plus selected descriptors, µs |
| --- | ---: | ---: | ---: |
| Mercurius wide | 12.92 (11.69–13.29) | 3.63 (3.52–3.86) | 43.09 (41.53–46.69) |
| Flat 50,000 | 737.89 (678.14–753.35) | 292.60 (282.74–316.25) | 2,666.72 (2,623.06–2,740.63) |

For wide, V8 heap sampling on the isolated selected-descriptor walk
attributed about 153.4 kB per scan to `getOwnPropertyDescriptor`. The
guard's named loads for reflection and descriptor values logged
uninitialized-to-monomorphic transitions. The trace reported no
deoptimizations in the guard. The profile measures guard allocations
without any position or target creation, so it cannot establish an
allocation reduction for a full executor.

Separate unmodified controls used three 260 ms laps at `dcefa21`.
Warm wide was 11,248 native and 11,570 shim ops/s with p99 111 and
157 µs. With variables it was 14,575 native and 13,721 shim ops/s
with p99 108 and 215 µs. Native and parser-owned shim nested defer
reached 84,014 and 78,733 ops/s. The cold native 8,192-field pipeline
reached 118 ops/s with p99 9.12 ms. These are baseline controls.
The correctness witnesses disqualified the scratch admission, so
there is no before/after execution or packed-p99 result for it.

## Default-property depth-first trials

The [scheduling contract](0009-execution.guide.md#default-property-scheduling-contract)
permits hidden completion of successful default work. These trials
use one root object-list island. A failed attempt discards its private
result and runs the breadth path for the entire island, which
preserves error order and the live error that owns a shared null.

The runtime baseline is `2ea55d9`, measured with Node 22.23.5 on
Apple M3 Ultra. The in-process driver uses the warmed Mercurius
wide fixture, both 50,000-row forms, the 24×512 tree and the full
nested-defer drain. The fair wide comparison keeps result-only
and result-plus-JSON arms separate and verifies authored bytes.
Three 290 ms laps ran per process, reversing case order in the
second process. Baseline bracketed the first generic, flat and
switch measurements. The unrolled and root-dispatch series used
the same baseline laps and mirrored workload order in subsequent
processes. A new baseline bracket surrounds the scalar and split
follow-ups. Each candidate cell gives six-lap median ops/s and two
changes against the corresponding baseline process median.

The generic walk recursively dispatches a single property-read site.
The flat trial has its own loop for scalar-only list items. The
eight-site switch and unrolled trials split keyed-load feedback across
fixed source sites. The root-dispatch variant selects the unrolled
route at root entry, leaving the ordinary array completion routine
intact. All four nested variants complete a private result before
publication. The initial generic variant missed the existing
iterability membership check and had the wider completion entry.
The later nested builds preserve that check.

| Workload / engine | Baseline ops/s (range) | Generic walk | Flat scalar list | Eight-site switch | Unrolled reads | Root dispatch selection |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| wide / gqqql native | 12,360 (11,326–12,802) | 15,719 (+35.0%, +26.4%) | 11,245 (-2.5%, -10.4%) | 12,742 (+9.4%, +3.4%) | 13,341 (+17.1%, +5.0%) | 12,723 (+14.6%, +0.9%) |
| wide / gqqql shim | 11,159 (10,933–11,364) | 15,891 (+40.4%, +42.4%) | 12,279 (+10.8%, +9.5%) | 12,380 (+10.9%, +10.9%) | 13,144 (+16.8%, +18.7%) | 13,170 (+18.6%, +16.7%) |
| wide / gqqql native with JSON | 8,413 (8,266–8,558) | 9,797 (+17.1%, +15.8%) | 7,699 (-7.0%, -10.1%) | 8,447 (+1.2%, -0.4%) | 8,788 (+5.4%, +3.5%) | 8,574 (+2.4%, +1.4%) |
| wide / gqqql shim with JSON | 7,739 (7,562–7,965) | 9,780 (+21.5%, +23.8%) | 8,295 (+9.4%, +3.2%) | 8,442 (+8.6%, +7.0%) | 8,799 (+14.4%, +10.4%) | 8,630 (+12.5%, +8.6%) |
| variables / gqqql native with JSON | 8,368 (7,482–8,568) | 9,707 (+16.5%, +14.2%) | 7,622 (-8.4%, -10.2%) | 8,479 (+1.4%, -0.1%) | 8,721 (+5.2%, +2.4%) | 8,530 (+5.3%, -0.5%) |
| variables / gqqql shim with JSON | 7,546 (6,922–7,775) | 9,683 (+30.9%, +26.1%) | 8,110 (+13.0%, +5.6%) | 8,283 (+11.6%, +8.0%) | 8,720 (+17.5%, +13.6%) | 8,541 (+17.1%, +11.3%) |
| flat 50000 default properties / native | 162.8 (150.2–165.2) | 220.0 (+35.9%, +34.7%) | 247.6 (+56.1%, +49.8%) | 184.4 (+9.0%, +13.1%) | 190.3 (+22.8%, +14.2%) | 186.0 (+23.7%, +9.2%) |
| flat 50000 default properties / shim | 171.8 (168.5–175.6) | 230.8 (+32.9%, +36.4%) | 244.9 (+45.1%, +44.6%) | 181.8 (+3.0%, +9.1%) | 194.5 (+13.0%, +14.2%) | 188.6 (+10.3%, -0.8%) |
| flat 50000 / native | 59.0 (55.5–59.7) | 58.1 (+0.9%, -5.3%) | 63.1 (+8.0%, +6.0%) | 59.7 (+0.5%, +1.7%) | 60.2 (+1.6%, +2.5%) | 56.2 (+1.5%, -14.4%) |
| flat 50000 / shim | 19.1 (18.7–19.5) | 19.1 (-0.9%, +0.7%) | 18.5 (-5.0%, -1.8%) | 18.8 (-2.1%, -1.7%) | 18.8 (-2.2%, -1.1%) | 17.5 (-2.0%, -15.5%) |
| tree in list 24x512 / native | 260.0 (257.8–268.9) | 247.7 (-4.5%, -6.4%) | 260.9 (+0.1%, -1.1%) | 247.8 (-4.1%, -7.2%) | 250.7 (-3.5%, -4.8%) | 247.0 (-4.4%, -7.1%) |
| tree in list 24x512 / shim | 41.0 (39.8–41.5) | 43.5 (+6.4%, +6.0%) | 41.5 (+2.3%, -0.1%) | 43.3 (+5.2%, +5.5%) | 43.3 (+6.1%, +4.8%) | 43.4 (+6.5%, +4.8%) |
| nested defers / native drain | 105,403 (95,043–108,866) | 100,417 (-4.8%, -6.1%) | 107,912 (+3.9%, -3.2%) | 102,271 (-1.6%, -7.7%) | 102,866 (-2.2%, -6.3%) | 98,631 (-6.5%, -8.9%) |
| nested defers / shim parser-owned drain | 102,134 (89,833–104,057) | 94,155 (-6.7%, -8.2%) | 102,896 (+0.7%, +0.8%) | 95,482 (-4.0%, -8.7%) | 95,567 (-4.7%, -6.6%) | 94,212 (-7.9%, -7.7%) |

The generic walk improved isolated native wide with JSON by 16–17%
and the native default-property list by about 35%. Deep-tree native
lost 4–6% and shim nested defer lost 7–8% in the paired comparisons.
The flat trial improved the default-property list by 50–56% and
lost 7–10% on native wide with JSON. In the fixed-count unrolled wide
replay, the `id` and `name` load sites each saw two maps and became
polymorphic. Four other sites stayed monomorphic. An unrelated
shared load still became megamorphic. Sampling with 500 ms CPU and
heap windows put native wide at 165,739 → 61,572 allocated bytes/op.
The baseline's `completeObjectArray` accounted for 87.7% of sampled
allocation. The unrolled build spent 67.5% of sampled CPU in
`project` and 22.6% in its result-write helper. These are isolated
measurements. The packed results below use a different boundary.

The packed Mercurius 16.13.0 / Fastify 5.12.8 shim measures 64
connections, five seconds of warmup and ten seconds per fresh worker.
Two pairs per build ran in forward and reverse order with identical
authored response hashes. The harness samples one in eight successful
response latencies at microsecond precision.

| Packed build | Paired throughput, req/s | Paired p99, ms |
| --- | ---: | ---: |
| Unrolled reads | 7,950 → 7,415 / 7,985 → 7,463 | 11.967 → 15.847 / 8.687 → 15.999 |
| Root dispatch selection | 7,950 → 7,475 / 7,985 → 7,454 | 11.967 → 15.871 / 8.687 → 15.839 |

### Locating the packed cost

A second diagnostic used the same two packed installations, warmed
Mercurius schema and ordinary wide bytes. It compared the installed
CommonJS shim directly, the same call with JSON, Fastify's in-process
inject path, and a separate injected path returning one prebuilt
authored result. It ran three 400 ms laps per process in baseline,
unrolled, unrolled, baseline order. Each cell shows the two pairs'
medians. GC time is the sum of observed GC event durations normalized
per thousand calls, including their collection work.

| Boundary | Paired ops/s | Paired GC ms per thousand calls |
| --- | ---: | ---: |
| Packed CommonJS, execute | 20,614 → 17,370 / 19,861 → 17,661 | 0.84 → 11.93 / 0.89 → 11.39 |
| Packed CommonJS, execute and JSON | 11,397 → 10,386 / 11,386 → 10,500 | 1.41 → 12.72 / 1.30 → 11.82 |
| Mercurius inject | 7,730 → 7,226 / 7,489 → 7,436 | 7.01 → 17.66 / 7.58 → 15.47 |
| Mercurius inject with prebuilt result | 13,211 → 13,339 / 12,926 → 13,348 | 4.45 → 4.45 / 4.66 → 4.50 |

The packed CommonJS regression is present before response
serialization. The inject p99 moved from 388 to 912 µs and from
432 to 836 µs. The prebuilt experiment leaves the transport and
serializer active while removing per-call execution and allocation.
These controls implicate packed execution and GC. They do not
isolate the effect of a single allocation site.

### Direct scalar writes and list allocation sites

The direct scalar variant keeps unrolled reads, dispatches object
leaves without recursing through the generic projector, and separates
the structural plan from runtime bindings. It only trusts an absent
resolver registry or the shim's own prepared resolver table.
The native wide fixture with a caller-provided registry consequently
uses breadth in both follow-up variants. The second variant further
separates the outer and nested array allocation sites. Neither
variant changes the null-propagation or callback rules.

| Workload / engine | Baseline ops/s (range) | Direct scalar writes | Split list allocations |
| --- | ---: | ---: | ---: |
| wide / gqqql native | 12,460.7 (12,239.0–12,556.1) | 10,977.5 (10,792.1–11,146.2) / -12.5%, -9.7% | 10,820.4 (10,702.7–10,887.0) / -13.3%, -11.5% |
| wide / gqqql shim | 11,031.0 (10,538.8–11,149.4) | 13,533.9 (13,339.0–13,666.9) / +22.7%, +26.3% | 13,377.4 (13,276.8–13,472.4) / +20.8%, +25.6% |
| wide / gqqql native with JSON | 8,301.0 (8,106.7–8,415.1) | 7,709.9 (7,560.3–7,846.7) / -6.2%, -8.7% | 7,555.6 (7,343.1–7,755.9) / -9.1%, -8.9% |
| wide / gqqql shim with JSON | 7,719.2 (7,362.6–7,843.3) | 8,823.9 (8,233.0–8,967.2) / +18.0%, +12.9% | 8,786.8 (8,668.2–8,813.2) / +16.7%, +12.5% |
| variables / gqqql native with JSON | 8,322.2 (8,183.5–8,520.3) | 7,648.4 (6,961.2–7,739.2) / -10.7%, -7.4% | 7,538.5 (7,427.6–7,625.8) / -10.0%, -9.0% |
| variables / gqqql shim with JSON | 7,604.3 (7,394.3–7,687.9) | 8,693.6 (8,459.1–8,899.2) / +14.1%, +14.3% | 8,726.5 (8,411.4–8,819.8) / +14.2%, +15.8% |
| flat 50000 default properties / native | 164.4 (156.0–165.6) | 166.6 (153.4–168.6) / -1.7%, +2.1% | 165.9 (162.7–171.5) / +3.9%, -0.5% |
| flat 50000 default properties / shim | 171.2 (164.2–178.2) | 197.0 (192.6–199.1) / +16.4%, +13.2% | 200.5 (190.2–209.4) / +18.9%, +15.0% |
| flat 50000 / native | 58.7 (55.9–60.1) | 63.6 (59.5–64.3) / +9.5%, +8.1% | 58.9 (50.6–64.0) / +9.2%, -13.7% |
| flat 50000 / shim | 19.3 (19.1–19.5) | 19.1 (17.4–19.3) / -2.5%, -0.1% | 17.8 (14.4–18.9) / -3.1%, -21.2% |
| tree in list 24x512 / native | 264.5 (254.3–267.8) | 260.1 (253.8–266.2) / -1.2%, -1.0% | 262.4 (259.3–266.2) / +0.9%, +0.1% |
| tree in list 24x512 / shim | 41.1 (39.5–41.9) | 43.4 (42.5–44.6) / +7.1%, +4.3% | 43.7 (43.3–44.6) / +6.5%, +7.4% |
| nested defers / native drain | 106,691.4 (104,271.1–106,833.5) | 104,592.9 (90,558.3–108,766.6) / -0.7%, -3.2% | 105,945.1 (104,871.8–106,739.0) / -0.7%, -0.7% |
| nested defers / shim parser-owned drain | 99,741.2 (97,096.9–103,131.0) | 96,507.8 (79,684.8–98,118.8) / -5.1%, -3.2% | 96,147.0 (92,418.9–97,411.7) / -5.8%, -3.8% |

| Packed build | Pair throughput, req/s | Pair p99, ms |
| --- | ---: | ---: |
| Direct scalar writes | 7,950 → 7,534 / 8,027 → 7,551 | 15.263 → 15.767 / 8.607 → 15.815 |
| Split list allocations | 7,950 → 7,513 / 8,027 → 7,557 | 15.263 → 15.631 / 8.607 → 15.783 |

A separate V8 generation probe sampled 108 requests per build and
checked each result against the same wide bytes. After one await,
the baseline had 107 old outer arrays and 107 old child arrays.
The unrolled and direct-scalar variants had zero old arrays in
both positions. Splitting the sites changed this to 108 old outer
arrays and zero old child arrays. The sampled row objects stayed
young in these await arms. The direct, no-await probe showed the
same array split, with one old sample at both positions for the
direct-scalar build. Changing tenure did not restore HTTP throughput
or p99.

The direct scalar design is the local foundation. It improved
isolated shim wide throughput by 23–26% across the two pairs and
kept the native deep-tree throughput within 1.2%. Disabling the
speculative route for arbitrary registries also exposed the
remaining breadth control cost on native wide. Both follow-up
builds lost about 5–6% on packed wide throughput. The second
packed pair also retained a clear p99 gap. The split allocation
variant added a second site without resolving that cost and had
a slower callback-list pair. The local branch preserves the
simpler plan and completer while the later breadth-control and
packed execution work remain measurable.

### Retention in the packed wide worker

The follow-up compared `2ea55d9` with `750a801` on Node 22.23.5
on an Apple M3 Ultra. The diagnostic repeated the packed Mercurius
wide execution boundary without HTTP or JSON. Each process ran
three 400 ms laps. All variants checked the same authored bytes.
`--trace-gc-verbose`, `--trace-gc-nvp` and
`--trace-pretenuring-statistics` traced separate repetitions.
Allocation and promotion below are totals reported at collections
inside each window divided by the request count. Pause is the sum
of collection pauses per thousand requests. The table gives lap
medians, with the major collection count per lap.

| Packed CommonJS execution | Ops/s | Allocated B/request | Promoted B/request | GC ms/1,000 requests | Major collections/lap |
| --- | ---: | ---: | ---: | ---: | ---: |
| Breadth baseline | 20,388 | 167,502 | 73 | 1.03 | 0 |
| Depth-first foundation | 17,533 | 65,389 | 54,352 | 11.56 | 4 |
| Release the published root position's target | 22,303 | 62,894 | 42 | 0.38 | 0 |
| Publish into a separate root dictionary | 22,913 | 64,471 | 225 | 0.51 | 0 |
| Allocate root field positions through a separate constructor | 23,025 | 64,242 | 41 | 0.38 | 0 |

The baseline's promotion across laps was 73–271 B/request. The
depth-first build promoted 53.8–54.6 kB/request. TurboFan's
`resolvePerObject` graphs show an old-generation allocation in
the inlined `createPosition` on the root field dispatch. The optimized
projector allocates its output in young space. A packed CommonJS
heap snapshot retained only the root's native resolver view after
dropping the returned result. The strong path runs from the view's
`path` closure context to the `Position`, its `target` response
dictionary, and `users` and its list and row graph. Removing that
view from the strong graph removes 58,864 bytes, including 57,768
bytes reached through `users`. After clearing the captured view,
executing 2,000 further requests and collecting at idle, the
two-field record count returns to its warm level. The idle strong
heap is within 14 kB of the warm heap.

In this regime, an unreachable old position still contributes
remembered old-to-young edges until a major collection reclaims
the position. Minor collections keep its young response graph alive
long enough to promote it. All three source changes independently
suppress the measured promotion. The retained view dominates 912 B
after target release and 1,096 B with a separate dictionary. In
the latter case its old target retains only the reserved null slot.
The separate constructor changes the allocation feedback site and
leaves the response graph reachable, with 59,560 B dominated by the
retained view.

A second diagnostic ran 18,000 calls after 6,000 warmup calls and
an explicit major collection. The breadth baseline also reached
a high-promotion regime in that replay. Both breadth arrays were
already old in 120 of 121 generation samples. The depth-first arrays
and rows were young at return in all 121 samples, yet its promotion
was 53.7 kB/request against breadth's 52.6 kB/request. Adding an
await to each call left promotion effectively unchanged. Disabling
allocation-site pretenuring for diagnosis dropped depth-first
promotion to 1.7 kB/request and major collections from 12 to 1.
The equivalent active native ESM path with a bound root callback
and a prepared registry promoted 53.3 kB/request against its
49.8 kB/request breadth baseline. Loading the shim's ESM entry
from the same packed installation yielded 53.6 against 52.7 kB.
The native control with a caller-owned resolver registry takes
breadth even on the branch, so it cannot distinguish module format
from which execution path ran. The matched replays locate the
effect in V8 allocation-site state and the lifetime of the
position's target.

The packed HTTP runs used fresh Mercurius workers, the same
wide response hash, 64 connections, five seconds of warmup and
ten seconds of measurement. The processes ran baseline, target
release, separate dictionary, separate constructor and then in
reverse order. The table shows both pairs with baseline first.
P99 samples one in eight successful response latencies.

| Change | Paired requests/s | Paired p99, ms |
| --- | ---: | ---: |
| Release the position target | 7,983 → 8,569 / 8,002 → 8,507 | 9.399 → 14.479 / 14.375 → 14.847 |
| Publish a separate dictionary | 7,983 → 8,480 / 8,002 → 8,517 | 9.399 → 14.103 / 14.375 → 14.711 |
| Separate constructor | 7,983 → 8,498 / 8,002 → 8,471 | 9.399 → 9.575 / 14.375 → 14.807 |

The direct matrix used three 290 ms laps per case and process,
with cases reversed in the second arm. Each cell is the six-lap
median ops/s. The baseline column includes the six-lap range.
Candidate columns give the change in the process median against
each mirrored baseline. These are matched warm execution or payload
drain runs. The unchanged graphql-jit wide control moved by −5%
to +24%, so large changes with disjoint ranges carry more weight
than small shifts. The native wide workload uses a caller resolver
registry and remains on breadth. The native tree and default flat
controls exercise direct property completion.

| Workload / engine | Baseline ops/s (range) | Release target | Separate dictionary | Separate constructor |
| --- | ---: | ---: | ---: | ---: |
| flat 50,000 / native | 59.1 (54.8–59.4) | 62.4 / +5.3%, +3.9% | 62.3 / +5.9%, +4.5% | 62.6 / +5.3%, +6.2% |
| flat 50,000 / shim | 19.2 (18.6–19.8) | 18.2 / -7.3%, -1.6% | 18.5 / -5.6%, -3.6% | 18.1 / -9.7%, +0.3% |
| flat 50,000 default properties / native | 159.2 (158.0–163.6) | 167.0 / +3.5%, +5.1% | 159.0 / +2.3%, +0.1% | 166.1 / +5.0%, +3.8% |
| flat 50,000 default properties / shim | 171.9 (169.3–173.6) | 245.4 / +41.8%, +43.7% | 250.5 / +45.7%, +45.7% | 197.2 / +16.9%, +14.1% |
| tree 24×512 / native | 260.5 (252.3–268.9) | 260.3 / +2.2%, -1.9% | 257.3 / +0.3%, -2.6% | 262.9 / +4.3%, -2.6% |
| tree 24×512 / shim | 41.2 (40.8–42.5) | 43.4 / +2.1%, +5.4% | 43.8 / +3.9%, +6.4% | 42.8 / +0.8%, +4.7% |
| wide / gqqql native | 12,502 (11,926–12,648) | 10,740 / -14.2%, -13.8% | 11,067 / -12.6%, -11.3% | 10,776 / -22.5%, -12.8% |
| wide / gqqql shim | 11,093 (9,992–11,346) | 15,951 / +45.2%, +45.9% | 15,812 / +41.3%, +47.2% | 13,500 / +9.2%, +27.4% |
| wide / gqqql native with JSON | 8,429 (8,228–8,520) | 7,769 / -6.9%, -8.1% | 7,743 / -8.2%, -7.4% | 7,668 / -15.0%, -8.3% |
| wide / gqqql shim with JSON | 7,678 (7,593–7,910) | 9,802 / +27.3%, +28.1% | 9,871 / +27.6%, +29.6% | 8,559 / -1.1%, +17.7% |
| variables / gqqql native | 12,437 (12,305–12,646) | 10,773 / -12.5%, -14.5% | 10,805 / -13.0%, -13.3% | 10,876 / -14.6%, -12.5% |
| variables / gqqql shim | 11,009 (10,576–11,320) | 15,298 / +38.7%, +39.6% | 15,525 / +41.7%, +41.5% | 13,364 / +19.5%, +24.3% |
| variables / gqqql native with JSON | 8,423 (8,235–8,464) | 7,692 / -7.5%, -9.0% | 7,687 / -11.2%, -8.6% | 7,626 / -8.2%, -9.7% |
| variables / gqqql shim with JSON | 7,621 (7,462–7,795) | 9,716 / +30.9%, +26.9% | 9,762 / +30.4%, +27.3% | 8,803 / +18.3%, +14.4% |
| nested defer / native drain | 104,187 (103,478–106,761) | 105,542 / +1.8%, +0.5% | 104,301 / +0.7%, -0.9% | 105,667 / +1.5%, +0.9% |
| nested defer / shim parser-owned drain | 101,057 (100,068–103,132) | 94,532 / -4.9%, -7.6% | 95,677 / -6.8%, -4.6% | 95,829 / -4.9%, -6.5% |

Target release restores packed wide throughput in both pairs
(+7.3%, +6.3%), while its p99 is 5.080 and 0.472 ms higher. The
constructor's p99 is closer in both pairs, at the cost of affecting
root field allocation even outside successful projection. All
three builds have lower native wide and variable throughput,
including with JSON, and lower parser-owned shim nested-defer
throughput. Target release's shim nested defer still loses 4.9%
and 7.6% and has disjoint ranges against the baseline. Its native
tree moves +2.2% and −1.9%, with overlapping ranges, so the earlier
4–6% loss did not reproduce. Its isolated shim wide p99 fell
from 188 to 79 µs and 257 to 83 µs. HTTP p99 retains a separate
load and collection boundary.

The branch keeps the direct target release and remains local.
Correctness preserves access to resolver paths and signals after
publication. Performance favors severing the retaining edge only
when projection has succeeded. The other avenues confirm the cause
but either allocate an extra dictionary or change the common
field-position site. The remaining regressions prevent integration
into main.

### Breadth fallback, staged drain and packed queueing

This follow-up uses the same `2ea55d9` baseline and the
target-release build `3bbe5be`, with Node 22.23.5 on an Apple M3
Ultra. The first serial baseline, branch, branch, baseline sweep
reversed the case order for the second pair. The 290 ms lap
medians reproduced the native wide loss, 12,548 → 11,283 and
12,692 → 10,789 ops/s. With JSON they moved 8,365 → 7,741 and
8,475 → 7,750 ops/s. Parser-owned shim nested defer moved 97,885 →
94,896 and 101,038 → 95,100 ops/s. Authored bytes and the staged
payload sequence were checked before timing.

The native wide fixture supplies `plainResolvers`. The current
projector rejects that registry before compiling a depth plan or
reading the result. The earlier generic trial's gain exercised a
different route. It recursively consulted caller registry entries
ahead of dispatch and could project after finding no descendant
callbacks. Current [registry lookup semantics](0009-execution.guide.md#default-property-scheduling-contract)
reserve those reads for actual field dispatch. The native benchmark
does one ordinary completion for each list. The direct cost added
to the shared breadth loop is the admission guard at the root and
each nested object list. That guard and the added code also change
what V8 compiles in the mixed process.

Isolated fixed-count CPU profiles ran 24,000 native wide executions
or 100,000 complete staged drains after warming the same case.
Native wide took 53.91 → 54.28 and 54.83 → 53.70 µs/request.
The six helpers inlined into `completeObjectArray` were the same.
That function accounted for about 22 µs/request in both builds.
Shim nested defer took 10.34 → 10.36 and 10.02 → 10.15 µs/drain.
Its only array is a scalar list. It neither tests object-array
admission nor runs projection. The branch adds an own symbol for
prepared resolvers to shim requests, copied by staged preparation
and by the three stage engines. A scoped-marker trial excludes the
symbol from incremental and subscription requests. Swapping either
baseline artifact into an isolated staged sweep gave 105,423–106,141
ops/s with baseline shim plus branch engine and 103,536–104,426 with
baseline engine plus branch shim. Those fresh, staged-only
processes start with different feedback from the mixed sweep.

The next serial sweep measured each variant twice around the
same baseline bracket and reversed case order in the second arm.
Cells give six-lap median ops/s and the two paired changes against
the baseline process median. The diagnostic strip removes the
projection call and module from the engine with the branch shim
still installed. Moving admission leaves the breadth array loop
separate and tests at the existing object-array edge in
`complete`. The separate-engine trial binds the prepared
singleton's plan at execution entry and uses an override only for
an eligible request. Binding still precedes projection, with
iterator validation at the original completion boundary.

| Workload | Breadth baseline | Target release | Projection removed (diagnostic) | Marker only on ordinary requests | Admission in object-array dispatch | Separate plan-selected engine | Separate engine and scoped marker |
| ---  | ---:  | ---:  | ---:  | ---:  | ---:  | ---:  | ---:  |
| Native wide | 11,056 (10,565–11,140) | 10,951 / -1.8%, -0.9% | 10,882 / -2.4%, -2.2% | 10,975 / -0.7%, -1.0% | 11,416 / +10.8%, -3.3% | 11,090 / +1.6%, -1.0% | 10,725 / -1.8%, -4.3% |
| Native wide + JSON | 7,665 (7,529–7,723) | 7,775 / +3.3%, +0.3% | 7,695 / +1.2%, +0.6% | 7,774 / +1.7%, +1.8% | 7,917 / +9.6%, -1.1% | 7,802 / +2.8%, +1.9% | 7,655 / -1.1%, +0.3% |
| Native variables | 10,723 (10,430–11,026) | 11,031 / +3.0%, +2.6% | 10,696 / +1.0%, -0.7% | 11,068 / +3.6%, +3.0% | 11,445 / +14.6%, -1.7% | 11,116 / +3.8%, +2.8% | 10,862 / +2.1%, +1.1% |
| Native variables + JSON | 7,690 (7,525–7,760) | 7,687 / -0.4%, +0.1% | 7,614 / -1.4%, -1.1% | 7,668 / -0.2%, +0.7% | 7,786 / +5.5%, -1.5% | 7,726 / -1.0%, +0.3% | 7,668 / -1.9%, +0.4% |
| Shim wide | 11,893 (11,766–12,322) | 15,858 / +31.9%, +35.3% | 11,902 / -0.7%, +1.2% | 15,923 / +36.8%, +34.6% | 15,759 / +31.8%, +33.2% | 16,366 / +36.3%, +39.4% | 15,706 / +30.7%, +33.4% |
| Shim wide + JSON | 8,228 (7,990–8,301) | 9,831 / +22.2%, +18.3% | 8,166 / +0.1%, -1.7% | 9,991 / +22.2%, +20.6% | 9,676 / +18.3%, +16.9% | 9,995 / +19.6%, +21.9% | 9,893 / +20.0%, +20.6% |
| Shim variables | 11,778 (11,415–11,986) | 15,822 / +37.1%, +33.7% | 11,767 / +2.6%, -1.2% | 15,839 / +39.2%, +30.5% | 15,612 / +37.7%, +30.1% | 15,985 / +39.1%, +34.9% | 15,594 / +36.3%, +31.2% |
| Shim variables + JSON | 8,111 (7,912–8,219) | 9,737 / +16.9%, +21.0% | 8,094 / -2.0%, +0.3% | 9,822 / +18.7%, +22.6% | 9,247 / +19.5%, +7.7% | 9,907 / +20.9%, +22.5% | 9,718 / +17.5%, +20.8% |
| Native 50k default properties | 170.5 (167.4–172.0) | 156.2 / -4.4%, -11.7% | 163.3 / -3.2%, -5.1% | 168.7 / -0.4%, -1.2% | 165.9 / -5.0%, -0.9% | 172.3 / +1.8%, +0.4% | 169.0 / -1.8%, +0.9% |
| Shim 50k default properties | 161.9 (157.8–166.0) | 228.0 / +55.9%, +32.0% | 159.1 / -0.7%, -3.3% | 246.4 / +54.3%, +49.4% | 240.9 / +50.6%, +46.2% | 244.9 / +57.4%, +46.6% | 246.6 / +53.2%, +50.0% |
| Native 50k callbacks | 63.5 (61.9–64.1) | 63.1 / +0.0%, -0.2% | 63.0 / -1.0%, -0.1% | 62.9 / +1.3%, -4.8% | 59.7 / -6.7%, -0.8% | 63.6 / +2.6%, -1.8% | 62.3 / -1.8%, +0.4% |
| Shim 50k callbacks | 18.8 (18.3–19.3) | 19.1 / +0.2%, +3.7% | 18.9 / -0.3%, +2.3% | 18.6 / +0.2%, -1.5% | 18.6 / -3.2%, +1.0% | 18.6 / -8.5%, +2.6% | 18.8 / -1.6%, +0.6% |
| Native tree 24×512 | 256.3 (252.1–260.4) | 249.4 / +1.0%, -11.0% | 262.4 / -1.0%, +2.6% | 262.1 / -2.9%, +2.3% | 258.1 / +0.7%, +3.0% | 263.6 / +4.4%, +2.3% | 262.2 / +2.7%, -0.3% |
| Shim tree 24×512 | 41.5 (39.3–42.0) | 42.9 / +5.8%, -16.3% | 41.0 / -1.8%, -0.9% | 43.9 / +3.6%, +7.4% | 43.6 / +3.5%, +5.0% | 43.0 / +3.5%, +4.9% | 43.0 / +2.8%, +4.5% |
| Native nested defer | 106,023 (105,622–108,229) | 106,182 / -1.7%, +1.1% | 108,233 / +3.0%, +1.1% | 105,653 / +1.4%, -0.9% | 101,909 / -4.7%, -1.6% | 103,252 / -5.9%, +0.3% | 104,558 / -0.6%, -1.4% |
| Shim nested defer | 98,389 (96,271–99,296) | 95,634 / -3.9%, -2.1% | 99,139 / -0.5%, +2.6% | 94,466 / -3.1%, -4.2% | 96,062 / -2.2%, -2.9% | 95,607 / -3.0%, -8.6% | 93,300 / -6.5%, -4.5% |

The native wide regression was order-sensitive. Moving admission
gave +10.8% in one arm and −3.3% in the other. The same arm that
gained throughput had a wide p99 of 862 µs instead of 161 µs in
the reversed arm. The strip recovered nested defer with the
branch shim and its symbol present. Scoped marking alone and the
separate engine left the mixed deferred drain slower. The staged
loss therefore also depends on the shared engine build and
mixed-process state. Isolated CPU samples show no corresponding
loss inside the deferred handler.

GC traces bounded the mixed-process effect. The staged baseline
promoted 0.51–0.63 kB/drain with 0.48–0.56 ms pause per thousand
drains. The branch promoted 1.78–1.96 kB/drain with 0.61–0.64 ms
pause. Removing the projection code with the branch shim still
installed brought these to 0.50–0.74 kB and 0.48–0.58 ms. The
three builds showed the same staged transition deoptimizations
in `run` and `coerceArguments`. The extra collector pauses alone
account for about 0.1 µs/drain, less than the whole staged gap.
Disabling allocation-site pretenuring brought both builds to
24–42 B promoted per drain, and the throughput gap shrank to
within 2%. Disabling the optimizing tiers also made the two builds
track within 2%, at lower absolute throughput. These interventions
identify mixed JIT and allocation-site state as contributors, with
no evidence of duplicated graph traversal in the deferred path.
The trace does not identify a single staged IC or retained object
that explains the entire difference.

| Diagnostic settings | Paired native wide ops/s | Paired shim nested defer ops/s |
| --- | ---: | ---: |
| No TurboFan or Maglev | 4,045 → 4,020 / 4,013 → 4,034 | 26,786 → 26,664 / 26,620 → 26,270 |
| No allocation-site pretenuring | 13,455 → 14,049 / 14,653 → 14,158 | 103,971 → 103,282 / 104,398 → 102,449 |

In traced native wide with ordinary tuning, both builds reached
the high-promotion state in the mixed process, at roughly
52–55 kB/request. Its branch and baseline ran 10,591 and 10,699
ops/s in that traced order. With pretenuring off the two builds
promoted under 36 B/request and p99 stayed near 100 µs. These flags
are diagnostic. The paired wins depend on normal runtime settings.

The packed timing diagnostic keeps the authored bytes, Mercurius
16.13.0, Fastify 5.12.8, five seconds of warmup and ten nominal
seconds of measurement. It records every successful response at
microsecond precision. With 64 closed-loop connections, the
branch's worker GC pause fell from 2.68 to 1.52 and 2.79 to
1.49 ms per thousand requests. P99 was 8.551 → 8.495 and
8.639 → 8.247 ms. P99.5 was 8.663 → 14.775 and 8.855 →
14.847 ms. The cliff lies near the percentile cutoff. At 16
connections the same builds measured 7,988 → 8,453 and 8,036 →
8,375 req/s, with p99 3.963 → 3.709 and 3.949 → 3.751 ms.

A separate timing build matched responses by client port and
request ordinal. It paired a one-in-eight sample per socket
with Fastify's `onRequest` and `onResponse` in the worker,
using both processes' monotonic clocks with epoch anchors. The
worker and client records matched for more than 99.9% of sampled
responses. The branch's 64 and 71 samples at or above 12 ms
spent a median 15.156 and 15.023 ms before the request hook.
The median hook-to-response span was 0.114 ms in both arms
and the median post-hook span was 0.016–0.017 ms. Two sockets
accounted for 62 of 64 and 67 of 71 tail samples. The worker's
largest GC pause was about 1.4 ms and the client's was under
0.5 ms in these windows. Typical latency was one service cycle,
roughly 7.6 ms, and the slow socket group waited about two cycles.
These measurements locate the extra wait ahead of the request
handler under closed-loop saturation. They do not identify which
socket readiness or callback scheduling decision caused a socket
to miss that cycle. The lower-concurrency intervention kept the
throughput gain and removed the p99 cliff without changing the
executor. The uninstrumented standard runs remain the packed
compatibility control.

The uninstrumented 64-connection series used the standard sampled
p99 driver. It ran baseline, target release, scoped marker,
moved admission and separate engine, then reversed that order.
Hashes matched in every arm. The stop tick rounded these nominal
ten-second measurements to eleven seconds in the driver's report.

| Packed wide trial | Paired requests/s | Paired p99, ms |
| --- | ---: | ---: |
| Target release | 7,989 → 8,533 / 7,992 → 8,562 | 8.679 → 14.703 / 15.375 → 14.679 |
| Scoped marker | 7,989 → 8,395 / 7,992 → 8,544 | 8.679 → 15.015 / 15.375 → 14.823 |
| Moved admission | 7,989 → 8,537 / 7,992 → 8,496 | 8.679 → 14.775 / 15.375 → 14.775 |
| Separate engine | 7,989 → 8,445 / 7,992 → 8,512 | 8.679 → 9.999 / 15.375 → 14.791 |

All three new runtime trials retained the packed throughput gain.
The standard p99 result stayed above the paired baseline in at
least one arm for each. The baseline itself crossed the cliff between the two arms,
from 8.679 to 15.375 ms.
The current target-release foundation stays local. Neither moving
admission nor changing the resolver marker established a win across
all paired breadth, staged and packed controls.

### Synchronous callback and scalar trials

The native merge comparison starts at `2ea55d9`. The existing
depth-first foundation is `f382354`, with the runtime from
`3bbe5be`. Node 22.23.5 ran on an Apple M3 Ultra. Each arm and
workload used a fresh process to isolate feedback from other
fixtures. Each process built the schema once, validated and checked
the authored result bytes in preflight, warmed for 230 ms and
measured three laps of at least 230 ms. The two arms ran the build
order forward and then backward, serially.

The native pipeline parses a fresh document, validates it,
executes the resulting document once and returns the synchronous
result. JSON is used for byte verification outside timed windows.
The native Mercurius-shaped workload retains its live public
`plainResolvers` table. The existing 50,000-row workload keeps its
full-info resolvers. A separately labeled metadata-free variant
passes those callbacks through `plainResolvers`. A no-resolver
variant omits the resolver options. The custom scalar fixture
executes 10,000 rows with a primitive input to an output hook.
Warm controls use the same API and a cached document.

The keyed-journal trial binds descendant callbacks before
projection. It captures raw results, completed scalar outputs and
throws by response occurrence. Breadth fallback takes recorded
outcomes at the original path and applies ordinary liveness and
error selection. The delayed-index trial appends outcomes with
their paths and constructs the path lookup only when falling back.
Both probes supply full-info callbacks with regular resolver views
over detached positions. The frontier prefix leaves registry lookup
and callback order at the existing breadth dispatch. It invokes
metadata-free callbacks in the selected leaf column and writes
successful primitive values directly, keeping the first exceptional
value for ordinary completion. In that comparator, full-info
callbacks and nested object completion still use breadth.

The table shows ops/s as the six-lap median and observed range.
Candidate cells add the two changes against the corresponding
baseline process median. There is no HTTP or serialized response in
the merge comparison.


| Native case | 2ea55d9 | Foundation | Keyed journal | Delayed index | Frontier prefix |
| --- | ---: | ---: | ---: | ---: | ---: |
| wide | 16,235 (14,161–17,221) | 13,902 (12,159–16,941) / -19.0%, -2.7% | 18,021 (17,007–18,533) / +13.3%, +8.1% | 18,267 (17,849–18,634) / +15.1%, +8.9% | 16,639 (15,749–17,257) / +3.5%, +0.9% |
| variables | 14,609 (12,925–16,158) | 13,620 (12,725–15,604) / -2.0%, -2.6% | 16,642 (16,060–17,082) / +25.4%, +8.0% | 16,795 (15,963–17,317) / +27.7%, +8.0% | 15,039 (14,508–15,999) / +16.5%, -5.0% |
| flat 1 | 134,444 (92,544–144,524) | 147,330 (141,461–149,477) / +19.9%, +4.4% | 125,801 (121,866–130,024) / +1.0%, -10.7% | 123,124 (111,158–134,437) / +8.2%, -19.7% | 129,771 (99,465–147,904) / -8.9%, +3.5% |
| flat 1000 | 3,651 (3,355–3,928) | 3,696 (3,309–3,876) / -2.5%, -2.2% | 1,660 (1,623–1,673) / -52.0%, -57.4% | 2,947 (2,681–2,979) / -13.7%, -25.0% | 3,858 (3,573–3,913) / +8.7%, -1.5% |
| flat 50000 | 60.9 (54.5–67.9) | 66.7 (61.9–70.2) / +16.9%, +3.6% | 21.9 (20.8–22.9) / -59.3%, -68.2% | 36.1 (33.0–37.6) / -36.5%, -44.3% | 66.1 (64.4–67.5) / +19.3%, -0.0% |
| flat 50000 plain | 123.9 (102.9–148.5) | 124.2 (106.8–128.5) / +6.4%, -15.0% | 40.8 (40.3–41.2) / -62.2%, -72.5% | 88.7 (85.7–90.6) / -20.1%, -39.6% | 175.7 (166.2–177.5) / +62.5%, +18.3% |
| flat 50000 properties | 206.8 (189.4–219.3) | 347.3 (337.2–355.1) / +75.0%, +66.3% | 343.1 (333.4–350.9) / +77.5%, +61.1% | 346.7 (339.9–355.8) / +78.5%, +62.8% | 340.9 (332.4–351.0) / +72.9%, +60.8% |
| nested arrays | 3,756 (3,189–4,175) | 3,945 (3,649–4,219) / +11.0%, +0.7% | 4,080 (4,034–4,203) / +22.8%, -0.8% | 4,001 (3,896–4,181) / +18.3%, +0.1% | 4,128 (3,990–4,208) / +23.3%, +1.1% |
| few resolvers | 30,684 (26,334–36,582) | 33,939 (31,542–36,652) / +18.5%, -0.4% | 34,796 (34,141–36,599) / +24.1%, -4.4% | 35,620 (34,952–36,049) / +25.2%, -2.0% | 35,385 (34,610–36,104) / +26.9%, -3.3% |
| deep narrow 18 | 21,750 (19,758–25,093) | 23,696 (22,642–25,656) / +13.1%, -2.9% | 25,158 (22,580–25,456) / +21.4%, +2.3% | 23,913 (22,566–25,137) / +16.8%, +0.6% | 25,404 (25,159–25,845) / +25.6%, +4.3% |
| tree in list 24x512 | 251.1 (229.1–260.6) | 250.2 (234.3–271.8) / +1.8%, +2.7% | 50.8 (49.4–51.8) / -77.8%, -80.5% | 93.8 (91.6–96.8) / -60.1%, -63.5% | 260.9 (257.3–265.7) / +14.2%, -0.8% |
| catalog 12x24 | 8,503 (7,566–10,050) | 9,366 (8,531–10,004) / +15.5%, +2.3% | 9,533 (8,594–9,965) / +15.4%, -0.1% | 9,689 (9,317–9,904) / +24.1%, +0.1% | 9,339 (8,844–10,045) / +19.4%, -3.3% |
| catalog 72x48 | 1,183 (1,089–1,298) | 1,237 (1,193–1,304) / +9.3%, +0.7% | 1,291 (1,259–1,303) / +19.0%, -1.3% | 1,299 (1,198–1,309) / +19.0%, +0.4% | 1,292 (1,253–1,302) / +18.1%, -0.1% |
| catalog 192x1 | 1,241 (1,110–1,355) | 1,299 (1,258–1,343) / +11.7%, -1.3% | 1,362 (1,348–1,368) / +20.4%, +0.8% | 1,305 (1,230–1,342) / +18.6%, -8.7% | 1,369 (1,335–1,399) / +19.0%, +2.6% |
| wide document 8192 | 180.8 (148.8–197.3) | 194.9 (171.1–201.8) / +11.7%, +2.2% | 198.6 (193.0–201.5) / +23.5%, +2.5% | 194.2 (190.5–195.1) / +20.6%, +0.6% | 193.7 (187.7–197.5) / +21.4%, -1.9% |
| custom 10000 | 862.6 (735.3–989.1) | 969.4 (916.2–986.8) / +27.8%, -0.8% | 213.8 (206.3–216.7) / -71.2%, -78.4% | 459.9 (444.9–468.4) / -38.8%, -52.6% | 1,095 (1,012–1,105) / +49.1%, +10.1% |
| wide warm | 18,602 (15,549–20,633) | 20,048 (18,405–20,554) / +22.7%, -1.8% | 24,262 (23,419–24,635) / +52.7%, +15.9% | 23,972 (22,845–24,876) / +52.7%, +14.3% | 20,353 (20,087–20,432) / +25.7%, -1.0% |
| flat 50000 warm | 56.6 (51.3–66.2) | 66.0 (64.6–67.1) / +27.3%, +2.5% | 21.4 (21.0–22.6) / -58.2%, -67.6% | 34.7 (33.1–36.6) / -32.8%, -46.4% | 66.7 (64.0–67.5) / +30.8%, +0.3% |
| flat 50000 plain warm | 120.1 (105.9–136.5) | 136.1 (127.7–139.2) / +25.9%, +0.0% | 40.4 (38.7–41.2) / -63.8%, -69.1% | 91.6 (85.7–92.9) / -14.6%, -31.3% | 178.0 (176.0–182.0) / +67.6%, +33.2% |
| custom 10000 warm | 879.0 (747.7–1,004) | 979.9 (965.8–991.1) / +31.7%, -3.3% | 234.8 (231.3–235.6) / -68.6%, -76.5% | 427.3 (375.3–464.6) / -46.3%, -57.1% | 1,080 (1,052–1,103) / +42.9%, +10.1% |

The partial-result journal attaches each output container before
populating it. A successful leaf already lives in the output at its
response path. The separate journal retains raw composite callback
values and exceptional slots, so the common case avoids one entry
and one copied path per completed leaf. This probe ran a separate
targeted baseline bracket with the same process and lap discipline.

| Native pipeline | Baseline ops/s (range) | Partial-result journal ops/s (range) | Paired changes |
| --- | ---: | ---: | ---: |
| wide | 16,659 (16,442–17,185) | 18,184 (17,281–18,546) | +11.6%, +3.2% |
| variables | 14,900 (14,568–15,440) | 16,603 (14,299–17,351) | +6.5%, +15.0% |
| flat 50000 | 67.1 (66.2–67.7) | 53.3 (48.9–54.2) | -21.3%, -19.5% |
| flat 50000 plain | 125.0 (123.1–127.7) | 195.7 (178.7–201.1) | +54.8%, +58.7% |
| custom 10000 | 976.4 (968.7–980.6) | 951.4 (929.2–970.6) | -1.0%, -4.7% |
| tree in list 24x512 | 254.7 (250.5–260.4) | 111.6 (106.1–117.0) | -55.7%, -56.1% |

The wide gains in the early-binding trials come from admitting
default descendants after a caller registry scan. The selected
root resolver already executes on breadth. On the full-info 50k
list, resolver views still required paths and allocated detached
positions. The journals added per-call storage in the first two
trials. The partial-result layout removed most of that storage
but still lost on full-info callbacks and the deep tree. The
frontier prefix improved the metadata-free 50k pipeline by
18–63% and the custom scalar pipeline by 10–49%. Its native
wide-with-variables arm still lost 5.0% in reverse. Several
unaffected controls also moved materially between the two arms,
including the wide document, which spends most of its time
before execution. The native comparison did not establish a
clear win across the suite.

All early-binding designs failed the same focused correctness
probes. A getter on the later resolver coordinate changed an
earlier response from `before` to `after`. Breadth published
`rows/1/a` in both the baseline and prototypes, but the prototypes
called the scalar hook for `rows/0/b` before that winner nulled the
list. The order changed from `a0, a1` to `a0, b0, a1`. A promise
from that suppressed slot escaped as an unhandled rejection.
A rich callback retained the right path but its signal remained
live after the failed list, while breadth exposed an aborted
signal. All builds recorded two reads and one subscription for the
separate thenable witness. The frontier prefix matched the
baseline on these probes. The unmerged trials leave the
implementation and schedule-model inputs at the foundation.


The shim and packed runs are integration follow-ups. They do
not determine the native merge comparison. The staged benchmark
ran each build in a fresh process, three 290 ms laps per staged
case. The packed Mercurius 16.13.0 / Fastify 5.12.8 driver ran
fresh workers for each arm and concurrency, with five seconds of
warmup and ten nominal seconds of measurement. The build and
connection orders were reversed in the second arm. Each arm
checked the same authored bytes, and p99 samples one in eight
successful response times at microsecond precision.

| Packed wide variant | Connections | Paired req/s | Paired p99, ms |
| --- | ---: | ---: | ---: |
| Foundation | 16 | 8,065 → 8,605 / 8,055 → 8,575 | 3.823 → 3.525 / 3.839 → 3.523 |
| Foundation | 64 | 8,051 → 8,487 / 8,041 → 8,565 | 8.599 → 14.895 / 15.087 → 14.703 |
| Frontier prefix | 16 | 8,065 → 8,600 / 8,055 → 8,473 | 3.823 → 3.495 / 3.839 → 3.733 |
| Frontier prefix | 64 | 8,051 → 8,501 / 8,041 → 8,524 | 8.599 → 14.335 / 15.087 → 14.527 |

| Parser-owned shim nested defer | Paired ops/s | Observed ranges, baseline → variant |
| --- | ---: | ---: |
| Foundation | 106,557 → 105,860 / 103,002 → 106,399 | 101,725–106,754 → 105,385–106,808 |
| Frontier prefix | 106,557 → 89,658 / 103,002 → 106,592 | 101,725–106,754 → 89,397–107,059 |


The reverse baseline's integration run resumed after a harness
variable collision, extending that end of the bracket by about
five minutes. Native runs had already completed. The integration
trials report the existing foundation and the frontier comparator,
with the correctness-rejected journals kept to in-process probes.
The existing foundation remains local. No candidate meets the
correctness and native-performance criteria together.

### Native end-to-end gate for the retained foundation

This comparison builds `2ea55d9` and `6a94d47` from their own
detached checkouts and frozen installs. The latter uses the
retained runtime from `3bbe5be`. It ran on Node 22.23.5 on
Apple M3 Ultra. The timed work is native parse, validate,
execute and return the result. Schema and resolver setup stay
outside the timed windows. Async fixtures await execution. The
six native staged controls drain their payloads in process. JSON
and response hashes are used for the preflight only. All 78 cases
matched between builds. Shim and Mercurius transport measurements
are outside this gate.

The sweep includes every shape in the ordinary execution matrix,
the standard and scaled pipelines, the dedicated asynchronous
pipelines, selected batch controls, the wide and argument
workloads, a custom scalar control, and matched default reads
at six flat sizes and on the deep tree in a list. A fresh Node
process runs each build and fixture. Each fixture runs baseline,
foundation, foundation, baseline, serially. Three hundred sixty
milliseconds of warmup precede four laps of at least 180 ms.
The table shows each build's eight-lap median and min–max. Paired
changes use the process medians in the two orders.

| Native fixture | Baseline ops/s (range) | Foundation ops/s (range) | Paired changes |
| --- | ---: | ---: | ---: |
| flat 1 | 116,317 (95,248–130,024) | 115,072 (89,761–128,126) | +0.3%, -2.8% |
| flat 10 | 97,778 (94,598–99,311) | 98,633 (86,611–99,613) | -1.2%, +1.5% |
| flat 100 | 27,041 (26,498–27,565) | 27,054 (26,238–27,340) | +0.1%, +0.2% |
| flat 1000 | 3,241 (3,176–3,304) | 3,252 (3,090–3,284) | +0.9%, -0.4% |
| flat 10000 | 333.5 (323.5–339.0) | 336.0 (325.9–340.2) | -2.0%, +3.2% |
| tree in list 1x10 | 121,061 (112,558–126,425) | 121,570 (109,280–126,788) | +1.1%, +0.4% |
| tree in list 1x100 | 41,190 (39,864–41,883) | 40,438 (35,914–41,441) | -3.7%, +0.3% |
| tree in list 6x10 | 30,887 (30,604–32,060) | 30,359 (29,623–31,610) | -2.5%, -1.7% |
| tree in list 6x100 | 5,371 (5,316–5,498) | 5,452 (5,292–5,572) | +1.2%, +0.9% |
| tree in list 18x10 | 11,087 (10,663–11,318) | 10,961 (10,676–11,400) | -1.6%, -1.2% |
| tree in list 18x100 | 1,771 (1,704–1,824) | 1,778 (1,758–1,808) | -1.0%, +1.7% |
| lazy list 1000 | 3,721 (3,579–3,769) | 3,710 (3,518–3,855) | +1.7%, -1.1% |
| deep narrow 1 | 151,426 (72,476–165,990) | 162,202 (146,369–163,981) | -1.0%, +27.2% |
| deep narrow 2 | 117,876 (110,394–121,810) | 115,658 (109,163–120,577) | -4.2%, +0.0% |
| deep narrow 3 | 93,254 (88,855–96,460) | 93,529 (84,143–96,811) | +0.1%, +2.8% |
| deep narrow 4 | 79,147 (74,969–82,345) | 77,190 (73,504–79,092) | -2.4%, -2.6% |
| deep narrow 5 | 65,691 (50,812–69,348) | 65,465 (40,675–68,938) | -1.0%, -5.3% |
| deep narrow 6 | 54,044 (44,887–56,141) | 52,926 (41,214–56,042) | -1.4%, -2.2% |
| deep narrow 7 | 53,884 (52,590–54,915) | 52,614 (46,076–53,777) | -2.5%, -2.0% |
| deep narrow 8 | 48,755 (47,798–49,472) | 48,661 (45,043–49,360) | -1.3%, +0.1% |
| deep narrow 9 | 43,757 (43,160–44,292) | 43,794 (39,094–44,238) | +1.1%, -4.0% |
| deep narrow 10 | 40,462 (38,724–40,853) | 40,005 (37,234–40,363) | -2.1%, -1.6% |
| deep narrow 11 | 36,581 (35,546–37,644) | 36,517 (33,588–37,188) | -0.4%, -1.7% |
| deep narrow 12 | 34,481 (32,932–34,905) | 34,163 (32,649–35,155) | -0.9%, -1.5% |
| deep narrow 13 | 32,727 (31,923–33,325) | 32,665 (29,540–33,113) | +0.6%, -4.9% |
| deep narrow 14 | 30,237 (29,739–30,753) | 30,269 (29,072–30,832) | +0.5%, -1.2% |
| deep narrow 15 | 26,148 (24,854–26,788) | 28,679 (24,982–29,277) | +13.7%, +6.0% |
| deep narrow 16 | 26,526 (21,931–27,719) | 26,044 (22,308–27,078) | -1.0%, -4.2% |
| deep narrow 17 | 25,952 (25,388–26,399) | 25,569 (24,303–26,061) | -1.6%, -2.6% |
| deep narrow 18 | 24,604 (23,948–24,874) | 23,928 (23,082–24,803) | -3.0%, -1.3% |
| introspection | 29,197 (26,147–30,049) | 29,062 (24,908–29,860) | +1.2%, -6.1% |
| few resolvers | 35,212 (33,161–36,791) | 35,234 (34,181–36,762) | -0.7%, +1.3% |
| many resolvers | 30,809 (30,701–32,241) | 30,408 (28,975–31,595) | -0.4%, -1.8% |
| nested arrays | 3,555 (3,331–3,619) | 3,524 (3,281–3,598) | -0.2%, -1.4% |
| catalog 12x24 | 9,737 (8,955–10,077) | 9,825 (8,764–10,180) | +0.3%, +1.5% |
| catalog 72x48 | 1,106 (1,090–1,127) | 1,105 (1,093–1,120) | -0.3%, -0.8% |
| catalog 192x1 | 1,336 (1,316–1,348) | 1,324 (1,313–1,342) | -0.3%, -1.4% |
| catalog 144x96 | 292.4 (284.8–297.2) | 285.1 (283.0–294.3) | -2.4%, -1.7% |
| catalog 768x1 | 314.3 (306.4–320.2) | 317.2 (305.1–319.7) | +0.4%, +1.2% |
| flat 50000 | 66.1 (62.9–67.0) | 66.7 (65.1–67.4) | +1.1%, +0.2% |
| deep narrow 216 | 2,269 (2,220–2,308) | 2,285 (2,088–2,315) | -0.3%, +0.9% |
| tree in list 24x512 | 268.1 (254.8–277.3) | 267.2 (263.0–274.2) | +0.9%, -1.4% |
| fragment fan-out 128 | 2,529 (2,446–2,590) | 2,512 (2,358–2,552) | -2.7%, -0.5% |
| fragment fan-out 1024 | 291.2 (253.5–299.3) | 296.0 (286.4–303.1) | +13.2%, -0.4% |
| wide document 1024 | 1,579 (1,515–1,632) | 1,584 (1,496–1,623) | -2.2%, +1.8% |
| wide document 8192 | 169.2 (147.2–189.3) | 184.8 (175.2–192.6) | -0.4%, +21.9% |
| flat 1 default properties | 130,228 (86,417–153,769) | 111,526 (34,944–128,055) | -5.4%, -22.1% |
| flat 10 default properties | 128,684 (94,481–135,868) | 117,751 (91,266–133,785) | -8.9%, -11.6% |
| flat 100 default properties | 70,227 (55,850–75,136) | 76,156 (60,287–84,424) | +5.4%, +8.9% |
| flat 1000 default properties | 14,900 (14,619–15,214) | 16,665 (16,173–16,922) | +13.2%, +10.9% |
| flat 10000 default properties | 1,662 (1,619–1,694) | 1,891 (1,843–1,910) | +13.7%, +14.5% |
| flat 50000 default properties | 226.9 (222.0–232.7) | 383.1 (359.7–390.5) | +71.3%, +68.5% |
| tree in list 24x512 default properties | 1,089 (1,050–1,119) | 1,649 (1,638–1,667) | +53.0%, +50.5% |
| flat 50000 metadata-free | 126.2 (120.6–129.5) | 127.2 (123.0–129.5) | +1.4%, +0.1% |
| async flat 10000 | 178.3 (165.8–202.3) | 207.1 (202.5–213.4) | +6.9%, +20.4% |
| async flat 50000 | 25.8 (24.4–27.1) | 26.3 (25.3–28.1) | +3.7%, +1.6% |
| mixed flat 10000 | 219.7 (192.2–254.4) | 195.3 (192.3–198.9) | -0.6%, -22.6% |
| async tree 24x512 | 187.8 (165.6–200.3) | 190.8 (183.9–193.7) | -0.3%, +1.0% |
| batch flat 1 | 124,862 (105,186–126,794) | 124,562 (117,422–128,078) | -0.3%, -2.1% |
| batch flat 1000 | 4,597 (4,248–4,763) | 4,602 (4,534–4,746) | -0.1%, +2.1% |
| batch flat 50000 | 84.6 (79.4–88.1) | 83.2 (72.1–86.4) | -0.7%, -0.2% |
| batch tree in list 18x100 | 2,004 (1,923–2,031) | 2,000 (1,926–2,021) | +1.7%, -0.9% |
| batch tree in list 24x512 | 278.6 (276.6–281.7) | 276.8 (269.1–279.0) | -0.6%, -1.6% |
| wide host fixture hello | 225,259 (211,582–243,215) | 225,527 (203,489–231,533) | -0.9%, -0.5% |
| wide host fixture wide | 16,654 (16,433–17,103) | 16,596 (15,581–16,868) | -0.6%, -0.1% |
| wide host fixture variables | 15,225 (14,997–15,712) | 15,100 (14,823–15,822) | -2.4%, +1.7% |
| wide host fixture multi-root | 64,157 (55,732–68,440) | 63,419 (53,993–67,058) | +3.8%, -4.8% |
| wide host fixture wide-arguments | 2,728 (2,159–3,132) | 2,947 (2,375–3,121) | -6.4%, +15.6% |
| wide host fixture mixed-192 | 1,044 (956.7–1,093) | 1,045 (985.1–1,084) | +1.9%, -1.4% |
| wide host fixture literal-arguments | 2,197 (2,182–2,252) | 2,231 (2,106–2,290) | +1.6%, +1.6% |
| wide host fixture aliased | 16,597 (15,984–16,777) | 16,209 (15,806–16,619) | -0.1%, -4.2% |
| staged nested defers | 50,080 (48,043–52,731) | 49,088 (44,210–52,649) | -4.3%, +0.3% |
| staged overlapping defer | 65,688 (56,241–68,921) | 63,451 (56,693–67,199) | -4.6%, -0.3% |
| staged wide streams | 6,554 (6,196–6,724) | 6,436 (5,929–6,698) | +0.6%, -4.9% |
| staged sync stream | 10,036 (9,657–10,392) | 9,550 (9,148–10,158) | -2.7%, -6.9% |
| staged object stream | 14,966 (14,683–15,420) | 14,902 (14,026–15,254) | -1.5%, -1.4% |
| staged async stream | 8,380 (7,842–8,473) | 8,310 (7,735–8,633) | +3.0%, -1.5% |
| custom scalar 10000 | 1,021 (1,000–1,032) | 1,009 (826.5–1,021) | -1.2%, -7.7% |

The longer repeat includes the nine cases that initially fell by
more than 1.5% in both process medians or separated in both
orders. It repeats the same per-fixture bracket with 600 ms of
warmup and five laps of at least 300 ms. The sustained default-read
checks below additionally give each process 250,000 warmup calls.
Every timed call still parses and validates a new document.

| Native fixture | Baseline ops/s (range) | Foundation ops/s (range) | Paired changes |
| --- | ---: | ---: | ---: |
| tree in list 6x10 | 30,276 (28,666–31,015) | 30,101 (29,189–31,359) | +1.1%, -2.4% |
| deep narrow 4 | 78,032 (76,298–79,719) | 78,994 (76,743–81,001) | +0.0%, +2.8% |
| deep narrow 7 | 52,074 (50,138–54,079) | 53,561 (50,550–55,983) | +2.4%, +3.5% |
| deep narrow 10 | 40,148 (39,356–41,356) | 40,354 (39,496–41,448) | +1.6%, -0.3% |
| deep narrow 17 | 25,928 (25,546–26,262) | 26,035 (24,064–26,362) | -0.9%, +1.0% |
| catalog 144x96 | 286.8 (267.2–293.8) | 293.9 (276.6–301.8) | +3.4%, +1.4% |
| flat 1 default properties | 147,527 (96,533–153,609) | 130,647 (56,466–139,003) | -21.4%, +0.6% |
| flat 10 default properties | 130,279 (88,496–134,610) | 130,701 (83,553–137,149) | -7.9%, -1.5% |
| staged sync stream | 10,047 (9,509–10,151) | 9,858 (8,965–10,224) | -2.6%, -0.6% |

The smaller default-read cases were sensitive to warmup and
process state. The two equal-warmup brackets use five 310 ms
laps. The sustained one-row bracket uses six 800 ms laps. These
are independent processes in the same two orders as the full
sweep. Each pair below reports the same observed lap ranges
and paired process medians as the full table.

#### First equal-warmup bracket

| Native fixture | Baseline ops/s (range) | Foundation ops/s (range) | Paired changes |
| --- | ---: | ---: | ---: |
| flat 1 default properties | 149,144 (134,621–153,977) | 140,829 (120,631–145,964) | -5.6%, -5.7% |
| flat 10 default properties | 130,324 (127,713–137,459) | 131,237 (128,676–136,767) | +1.5%, +0.5% |

#### Second equal-warmup bracket

| Native fixture | Baseline ops/s (range) | Foundation ops/s (range) | Paired changes |
| --- | ---: | ---: | ---: |
| flat 1 default properties | 123,149 (68,054–142,138) | 132,069 (124,283–139,974) | +7.3%, +10.3% |
| flat 10 default properties | 130,094 (127,824–135,318) | 127,787 (119,533–131,322) | -0.6%, -2.6% |

#### Sustained one-row bracket

| Native fixture | Baseline ops/s (range) | Foundation ops/s (range) | Paired changes |
| --- | ---: | ---: | ---: |
| flat 1 default properties | 143,908 (134,976–147,126) | 140,285 (136,482–142,749) | -1.8%, -3.3% |

The eight-lap ranges overlap on all initial downside cases. The
longer brackets found no fixture with a loss reproduced outside
the observed ranges. The one-row default-read median was lower
in both orders of the sustained repeat, by 1.8% and 3.3%. Its
ranges overlap in both orders, including in the pooled
134,976–147,126 versus 136,482–142,749 ops/s comparison.
The signs reverse in the second equal-warmup bracket. Native
sync stream's longer repeat moved −2.6% and −0.6%, with overlapping
ranges. Native wide moved −0.6% and −0.1% in the full sweep.
The 50,000-row default-read pipeline gained 71.3% and 68.5%
with disjoint ranges. The 24×512 default-read tree gained 53.0%
and 50.5%.

Separate CPU sampling and GC traces diagnose the cold one-row
cost. In that profiled fresh-document run, the foundation moved
from 128,333 to 102,321 ops/s and sampled about 0.35 µs/op
in the added `depthPlan` and output `compile` frames alone.
Reported collector pauses moved from 2.0 to 3.2 ms per thousand
calls inside the timed windows. With an already validated
document reused, the same profiler comparison moved from 1.33
to 3.07 million ops/s and had no hot samples in output
`compile`. The 10-row profiled comparison moved from 124,041 to
122,670 ops/s cold and from 752,359 to 1,182,601 ops/s cached.
The added planning work is real and can dominate tiny cold
selections, while extra GC in one profiled run can amplify it.
The profiling runs explain the cost and are separate from the
paired gate.

The retained foundation clears the native gate. The benchmark
ranges and follow-ups govern this decision. The earlier results
for temporary synchronous callback designs and transport
boundaries remain separate.

### Native E2E breadth dispatch trials

The baseline is `0c3d8c1`, built in a detached checkout on Node
22.23.5 and Apple M3 Ultra. All timed requests use the native
parse, validate, execute and result boundary. The schema and
resolver setup stay outside the loop. JSON and response hashes
check authored results before timing. Each measured arm and
fixture has a fresh process. The build order reverses for the
second arm per fixture, and all runs are serial. Native staged
delivery drains its payloads without encoding them.

Separate V8 CPU and GC profiles before the edits distinguish
the callback workloads. The table shows approximate sampled
self time per operation in microseconds.

| Profile | Resolver view | Per-object dispatch | Concrete array completion | Collector |
| --- | ---: | ---: | ---: | ---: |
| Flat 50,000 with full-info callbacks | 6,582 | 3,194 | 2,371 | 1,944 |
| Flat 50,000 with metadata-free callbacks | — | 2,211 | 2,355 | 1,588 |
| Tree in list 24×512 | 1,732 | 769 | 17 | 473 |
| Async flat 50,000 | 6,685 | 4,089 | 2,366 | 11,905 |
| Wide root callback with default descendants | — | 1.60 | 22.43 | 3.99 |

The metadata-free row delta separates view formation from
per-object dispatch. The depth scan and enqueue work were
smaller on these shapes. The wide operation still spends much
of its time on concrete arrays and the existing scalar property
loops. These profiles are diagnostic and use the same authored
results as the timing driver.

Five changes were screened independently. The envelope for each
build used two fresh processes with four 150 ms laps per
process. Each cell below shows the median of eight laps, their
min–max, and the changes in the two matched process medians.

- **Batch** extracts batch position collection, invocation and
  settlement captures from the per-field dispatcher. V8 bytecode
  for `resolveField` shrank from 1,044 to 416 bytes and lost its
  entry `CreateFunctionContext`. Batch retains the existing path.
- **Queue** reads the last enqueued group's depth when there is
  exactly one ready depth and the group is still present. Other
  waves use the same minimum-depth scan.
- **Slot** binds the response key and required bit once per
  column. It uses the same position shape and defers the initial
  null write to the general completion boundary. Primitive
  success writes only the completed value.
- **Shape** builds a metadata template once per bound per-object
  callback column. Each callback receives a fresh own-key clone
  with the existing positional readers and signal descriptor.
- **Direct** builds the existing default projection from cached,
  directive-free, unmerged selections rather than paying for
  general field grouping when those selections are known.

| Native pipeline | Baseline ops/s (range) | Batch | Queue | Slot | Shape | Direct |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| flat 1 | 123,493 (91,853–132,317) | 125,376 (89,380–145,983) / +6.0%, -0.5% | 125,052 (90,298–144,063) / +2.1%, -0.7% | 124,698 (91,939–132,646) / +1.0%, -0.1% | 121,188 (95,348–132,022) / -1.9%, -12.0% | 128,460 (92,807–139,776) / +6.3%, +0.3% |
| flat 1000 | 3,264 (3,216–3,304) | 3,217 (3,079–3,288) / -1.2%, -3.0% | 3,263 (3,016–3,293) / +0.2%, -0.9% | 3,395 (3,217–3,457) / +4.2%, +2.6% | 3,114 (2,999–3,146) / -5.6%, -4.7% | 3,247 (3,171–3,299) / +0.9%, -1.4% |
| flat 50000 | 67.0 (65.5–67.8) | 66.2 (63.7–67.6) / +1.4%, -2.7% | 67.3 (64.5–68.0) / +1.8%, +0.2% | 69.3 (64.9–70.2) / +5.5%, +1.6% | 63.0 (58.3–64.1) / -4.2%, -6.3% | 66.2 (65.1–67.7) / +0.6%, -1.6% |
| flat 50000 metadata-free | 125.2 (107.3–131.9) | 125.2 (114.1–132.2) / -0.6%, +12.2% | 122.8 (112.5–126.1) / -4.8%, +12.1% | 132.0 (122.9–135.7) / -0.6%, +21.1% | 124.6 (118.1–129.0) / -0.7%, +12.2% | 125.6 (123.6–131.0) / -0.6%, +13.5% |
| flat 1 default properties | 137,341 (132,386–146,288) | 138,396 (129,851–144,413) / +0.8%, +1.6% | 139,219 (128,269–149,571) / +4.3%, -0.2% | 119,790 (95,611–129,767) / -10.8%, -15.9% | 130,308 (100,806–138,443) / -1.4%, -9.2% | 142,659 (100,726–150,679) / -7.1%, +8.0% |
| flat 50000 default properties | 384.3 (377.7–390.7) | 379.4 (369.3–395.1) / +0.5%, -1.5% | 385.3 (377.2–393.5) / -1.7%, +2.4% | 391.6 (390.0–396.1) / +0.9%, +3.1% | 376.0 (358.0–384.4) / -3.3%, +0.6% | 384.4 (350.4–393.1) / +0.1%, +0.6% |
| tree in list 24x512 | 261.9 (246.5–275.8) | 266.8 (256.2–278.6) / +4.2%, -0.1% | 262.8 (240.1–278.8) / -2.4%, +1.5% | 285.9 (279.2–295.7) / +9.8%, +8.3% | 249.8 (244.5–263.6) / -4.8%, -4.2% | 271.9 (265.5–282.2) / +4.5%, +1.9% |
| deep narrow 18 | 24,424 (24,173–24,808) | 24,279 (22,589–25,116) / -0.5%, -2.8% | 24,641 (20,865–26,199) / -0.5%, +1.4% | 24,697 (21,289–25,433) / +2.6%, +0.4% | 24,098 (22,465–24,973) / -3.3%, +0.1% | 24,691 (23,705–25,445) / +1.4%, +0.6% |
| nested arrays | 3,550 (3,439–3,610) | 3,520 (3,370–3,627) / -1.9%, -0.1% | 3,498 (3,013–3,586) / +0.1%, -11.3% | 3,709 (3,597–3,737) / +4.1%, +5.1% | 3,413 (3,350–3,465) / -4.2%, -3.4% | 3,542 (3,345–3,617) / -1.1%, -0.0% |
| wide host fixture wide | 16,322 (15,902–16,688) | 16,830 (16,651–16,893) / +3.5%, +2.2% | 16,555 (16,238–17,021) / +1.6%, +1.8% | 16,566 (15,942–17,181) / +3.1%, -0.4% | 16,680 (16,024–16,918) / +1.7%, +1.3% | 16,597 (15,695–17,103) / +3.9%, -0.5% |
| wide host fixture variables | 14,848 (13,609–15,550) | 15,234 (14,922–15,668) / +1.4%, +2.9% | 14,700 (13,705–15,469) / -1.9%, -2.9% | 15,454 (14,999–15,695) / +3.0%, +3.8% | 15,411 (15,109–15,670) / +2.8%, +3.1% | 14,970 (14,659–15,776) / +0.4%, +0.6% |
| wide document 8192 | 186.7 (175.1–192.9) | 187.8 (185.4–194.3) / -0.0%, +2.2% | 188.6 (184.2–196.4) / -0.5%, +3.4% | 186.7 (183.3–191.8) / -0.3%, +1.4% | 187.3 (183.2–192.7) / -0.6%, +2.7% | 188.0 (169.1–198.8) / +1.1%, +0.5% |
| staged nested defers | 50,933 (45,683–53,802) | 50,689 (46,433–53,745) / -1.4%, +1.1% | 51,094 (47,598–53,796) / -1.1%, +2.0% | 47,921 (42,270–52,422) / -8.4%, -2.4% | 49,746 (44,547–53,418) / -4.1%, -0.6% | 49,727 (46,846–52,979) / -5.5%, +2.0% |
| batch flat 1000 | 4,561 (4,209–4,690) | 4,636 (4,486–4,705) / +2.8%, +0.9% | 4,483 (4,255–4,595) / +1.2%, -3.7% | 4,606 (4,473–4,666) / +1.8%, +0.3% | 4,587 (4,435–4,699) / +1.9%, +0.4% | 4,544 (4,400–4,675) / -0.6%, +0.4% |
| async flat 50000 | 34.2 (31.3–35.2) | 34.9 (32.5–36.1) / +4.4%, -1.3% | 34.8 (32.5–36.1) / +0.4%, +1.4% | 34.9 (32.7–37.7) / +4.3%, -0.1% | 34.1 (32.8–35.5) / +1.1%, -4.2% | 34.3 (32.4–36.1) / +2.3%, -3.4% |

Batch extraction removed the bytecode context but the flat 1,000
pairs fell 1.2% and 3.0%. The queue shortcut left the flat callback
list within overlapping ranges and lost a nested-array pair.
Shape cloning slowed the full-info 50,000 row by 4.2% and 6.3%
even though it copied each plan's own metadata in the same order.
These costs do not qualify for a change. Slot gave the best
callback-tree and nested-array pairs. Its one-row default control
lost in both screen orders.

The longer targeted sweep uses four 255 ms laps per process.
**Hoist** retains the old null placeholder and isolates binding
the response key and required bit. **Combined** delays the
placeholder and uses direct collection for the existing cold
projection. It leaves live resolver binding and wave selection
on their original paths. All variants passed the scratch order
witnesses for asynchronous siblings, exact alias key order,
nullable failure, and retained resolver paths and signals.

| Native pipeline | Baseline ops/s (range) | Slot | Hoist | Direct | Combined |
| --- | ---: | ---: | ---: | ---: | ---: |
| flat 1 default properties | 139,495 (135,715–147,672) | 137,659 (127,605–141,918) / -0.8%, -4.5% | 132,459 (128,266–141,813) / -6.4%, -3.9% | 136,059 (109,015–158,102) / -9.7%, +5.1% | 143,480 (75,081–154,102) / -9.3%, +2.9% |
| flat 1000 | 3,291 (3,157–3,375) | 3,442 (3,171–3,462) / +4.7%, +1.7% | 3,273 (3,147–3,360) / -1.8%, -0.3% | 3,264 (3,078–3,310) / -0.8%, -3.4% | 3,311 (3,166–3,495) / +2.6%, +0.2% |
| flat 50000 | 61.2 (53.2–67.8) | 62.9 (56.6–70.4) / +1.4%, +4.0% | 66.8 (58.2–67.8) / +16.1%, +0.1% | 66.3 (65.7–68.3) / +14.3%, +0.5% | 69.1 (68.1–70.5) / +19.4%, +5.2% |
| flat 50000 metadata-free | 124.3 (122.3–127.1) | 135.4 (125.0–137.9) / +9.1%, +6.6% | 124.8 (121.1–127.9) / +1.7%, -3.1% | 125.2 (124.4–127.7) / +0.3%, +1.4% | 136.0 (128.7–137.9) / +9.7%, +5.8% |
| tree in list 24x512 | 268.5 (264.0–270.1) | 288.2 (267.4–296.1) / +8.1%, +7.6% | 269.3 (266.2–272.4) / -0.4%, +1.4% | 266.9 (260.8–275.8) / -0.4%, +0.2% | 286.8 (280.9–290.4) / +6.3%, +7.8% |
| wide host fixture wide | 16,518 (15,910–17,152) | 15,668 (14,144–16,606) / -11.9%, -1.5% | 15,418 (14,407–16,914) / -12.1%, +1.1% | 16,583 (16,187–17,048) / +0.6%, -0.0% | 16,709 (16,116–17,228) / +1.6%, +1.7% |
| staged nested defers | 51,071 (50,298–52,970) | 50,922 (47,868–52,908) / -2.5%, +0.1% | 50,955 (49,772–52,842) / +0.8%, -1.0% | 51,509 (49,855–53,334) / +1.7%, -0.5% | 51,155 (46,641–52,905) / -3.7%, +0.8% |

Hoisting alone did not reproduce the slot trial's improvement on
the tree. The slot-only wide repeat lost 11.9% and 1.5%, while the
combination held up in both pairs. The profile does not locate
that slot-only loss in array completion. The separately profiled
wide replay measured 15,088 for baseline, 15,807 for slot, and
15,065 ops/s for the combination. The live root callback registry
keeps this workload on breadth, so direct collection does not
account for its timing change.

The profiled cold one-row control shows where the direct collector
does run. Inclusive `depthPlan` time was approximately 0.92 µs/op
on baseline, 1.00 with slot alone, and 0.49 with the combination.
The sampled `mergeGroups` time under it fell from 0.26 µs/op to
no samples. On the callback tree, the profiled baseline and
combination measured 254.5 and 272.0 ops/s, with sampled
`resolvePerObject` self time of 0.79 and 0.68 ms/op. These profiles
describe implementation costs. The merge gate uses the ordinary
unprofiled pipeline.

The combination ran all 78 cases from the retained foundation's
native gate. The two processes for each build and workload each
warmed for 360 ms and ran four 180 ms or longer laps. Ranges are
the eight observed laps and the paired changes use their process
medians. Response hashes matched in every case.

| Native pipeline | Baseline ops/s (range) | Combined |
| --- | ---: | ---: |
| flat 1 | 109,875 (91,804–130,927) | 119,033 (79,570–134,619) / +1.0%, +8.3% |
| flat 10 | 97,233 (96,302–100,008) | 97,316 (94,183–100,547) / -1.4%, +0.1% |
| flat 100 | 26,758 (25,776–27,037) | 27,438 (25,596–28,294) / +3.9%, +2.4% |
| flat 1000 | 3,239 (3,197–3,291) | 3,330 (3,231–3,419) / +3.2%, +2.8% |
| flat 10000 | 334.8 (316.2–345.2) | 347.2 (327.2–357.5) / +3.7%, +6.6% |
| tree in list 1x10 | 121,672 (115,093–125,957) | 122,842 (116,743–129,243) / +1.0%, +1.1% |
| tree in list 1x100 | 41,938 (40,620–42,592) | 41,436 (40,730–43,146) / -2.1%, -0.7% |
| tree in list 6x10 | 30,712 (30,587–31,010) | 30,432 (28,987–31,248) / -1.5%, -0.3% |
| tree in list 6x100 | 5,409 (5,273–5,562) | 5,531 (5,188–5,658) / +1.8%, +3.5% |
| tree in list 18x10 | 11,222 (10,982–11,476) | 11,179 (10,485–11,591) / +0.3%, -1.2% |
| tree in list 18x100 | 1,763 (1,582–1,808) | 1,825 (1,736–1,863) / +3.3%, +3.2% |
| lazy list 1000 | 3,749 (3,170–3,810) | 3,711 (3,346–3,870) / +1.0%, -0.4% |
| deep narrow 1 | 164,170 (146,281–166,655) | 144,011 (95,728–163,468) / -24.8%, -1.3% |
| deep narrow 2 | 117,543 (113,042–123,024) | 117,217 (111,302–123,971) / -2.8%, +2.0% |
| deep narrow 3 | 93,403 (88,853–94,755) | 94,761 (82,419–96,168) / +1.0%, +2.8% |
| deep narrow 4 | 80,045 (77,552–83,251) | 80,166 (75,214–81,333) / -2.0%, +0.8% |
| deep narrow 5 | 62,097 (46,242–67,594) | 64,246 (53,029–68,625) / +7.9%, +5.3% |
| deep narrow 6 | 56,785 (45,337–59,803) | 53,514 (41,829–56,625) / -9.7%, +1.8% |
| deep narrow 7 | 54,068 (52,937–54,653) | 53,503 (52,254–55,874) / -0.2%, -0.4% |
| deep narrow 8 | 49,060 (45,547–49,249) | 48,264 (46,496–49,536) / +0.5%, -1.2% |
| deep narrow 9 | 44,377 (42,969–45,335) | 44,292 (43,698–45,192) / -1.9%, +1.0% |
| deep narrow 10 | 40,365 (39,821–41,497) | 39,949 (39,058–40,382) / -0.4%, -1.4% |
| deep narrow 11 | 36,650 (34,293–37,122) | 36,846 (35,770–37,983) / +2.4%, -1.0% |
| deep narrow 12 | 34,808 (32,158–35,301) | 34,623 (31,286–35,097) / -3.1%, +2.3% |
| deep narrow 13 | 32,352 (30,549–32,913) | 32,650 (30,221–33,063) / +2.7%, +0.3% |
| deep narrow 14 | 29,610 (27,326–30,794) | 30,593 (29,433–31,449) / +6.7%, -0.0% |
| deep narrow 15 | 28,836 (25,869–29,458) | 28,918 (27,180–29,290) / +0.9%, -0.3% |
| deep narrow 16 | 27,535 (27,402–28,010) | 27,233 (23,390–27,787) / -8.7%, +0.7% |
| deep narrow 17 | 26,001 (23,903–26,309) | 25,771 (24,142–26,436) / +1.0%, -0.1% |
| deep narrow 18 | 24,753 (24,181–24,973) | 24,908 (24,031–25,025) / +0.3%, +1.3% |
| introspection | 29,655 (26,937–30,487) | 29,364 (27,681–30,403) / -0.6%, -1.5% |
| few resolvers | 34,805 (34,700–36,819) | 34,803 (34,518–36,081) / +0.6%, -0.3% |
| many resolvers | 30,853 (26,716–32,212) | 31,050 (28,763–32,376) / +1.1%, +0.7% |
| nested arrays | 3,574 (3,262–3,626) | 3,698 (3,477–3,785) / +2.1%, +4.9% |
| catalog 12x24 | 9,679 (7,982–10,131) | 9,707 (8,665–10,065) / -0.1%, +0.3% |
| catalog 72x48 | 1,106 (1,076–1,129) | 1,116 (1,092–1,131) / +1.6%, +0.7% |
| catalog 192x1 | 1,310 (1,185–1,340) | 1,309 (1,208–1,358) / +0.3%, -0.8% |
| catalog 144x96 | 254.8 (244.6–291.8) | 253.9 (235.2–283.9) / -1.4%, -6.3% |
| catalog 768x1 | 311.8 (280.6–327.2) | 317.8 (312.3–321.8) / +0.4%, +3.5% |
| flat 50000 | 65.5 (59.0–68.0) | 69.5 (65.7–70.5) / +10.0%, +3.5% |
| deep narrow 216 | 2,239 (2,153–2,307) | 2,271 (2,257–2,327) / +3.0%, -1.1% |
| tree in list 24x512 | 266.1 (248.2–273.6) | 288.8 (281.5–294.5) / +8.6%, +8.3% |
| fragment fan-out 128 | 2,537 (2,448–2,614) | 2,546 (2,512–2,587) / +1.0%, +0.3% |
| fragment fan-out 1024 | 293.5 (289.6–299.2) | 295.8 (291.4–298.8) / -0.4%, +1.5% |
| wide document 1024 | 1,606 (1,552–1,666) | 1,628 (1,580–1,649) / -1.3%, +2.7% |
| wide document 8192 | 186.0 (179.9–190.5) | 193.0 (185.7–196.8) / +3.7%, +3.5% |
| flat 1 default properties | 126,212 (99,566–134,446) | 143,952 (135,216–150,016) / +19.6%, +15.4% |
| flat 10 default properties | 124,912 (92,874–135,611) | 133,067 (121,100–141,314) / +20.8%, -0.6% |
| flat 100 default properties | 73,083 (58,042–84,886) | 80,746 (66,259–88,338) / +3.2%, +32.9% |
| flat 1000 default properties | 15,934 (14,662–17,360) | 16,813 (15,079–16,932) / +13.3%, -1.1% |
| flat 10000 default properties | 1,886 (1,836–1,936) | 1,928 (1,908–1,941) / -0.0%, +4.5% |
| flat 50000 default properties | 386.0 (373.0–393.2) | 381.2 (337.6–392.5) / -0.7%, -4.1% |
| tree in list 24x512 default properties | 1,576 (1,537–1,608) | 1,648 (1,626–1,664) / +3.5%, +4.8% |
| flat 50000 metadata-free | 123.2 (117.8–128.1) | 131.2 (124.1–135.1) / +6.9%, +7.6% |
| async flat 10000 | 208.5 (199.3–216.2) | 204.1 (190.7–214.9) / -1.5%, -2.4% |
| async flat 50000 | 35.1 (34.0–35.7) | 34.7 (30.9–36.0) / -1.4%, +0.4% |
| mixed flat 10000 | 254.1 (245.6–258.7) | 259.3 (248.4–263.6) / +5.2%, +0.6% |
| async tree 24x512 | 188.5 (182.5–197.0) | 188.3 (176.3–199.0) / -0.3%, +1.6% |
| batch flat 1 | 124,798 (115,665–127,104) | 121,570 (110,954–129,775) / -0.8%, -2.6% |
| batch flat 1000 | 4,601 (4,392–4,764) | 4,548 (4,462–4,702) / +0.2%, -2.8% |
| batch flat 50000 | 86.3 (80.4–88.6) | 83.6 (80.5–87.6) / -2.3%, -1.3% |
| batch tree in list 18x100 | 1,970 (1,817–2,024) | 1,964 (1,737–2,012) / -0.2%, -0.4% |
| batch tree in list 24x512 | 274.8 (246.2–279.7) | 274.6 (268.7–276.8) / -0.2%, -0.1% |
| wide host fixture hello | 225,170 (192,736–241,252) | 222,589 (205,398–237,291) / +8.7%, -5.7% |
| wide host fixture wide | 16,635 (16,231–16,965) | 16,574 (16,063–16,842) / -1.7%, +1.8% |
| wide host fixture variables | 14,996 (14,606–15,882) | 15,015 (14,481–15,574) / +1.2%, -1.5% |
| wide host fixture multi-root | 64,042 (62,044–67,716) | 62,399 (52,774–67,736) / -2.7%, -1.3% |
| wide host fixture wide-arguments | 2,918 (2,785–3,102) | 3,006 (2,746–3,112) / +3.3%, +0.3% |
| wide host fixture mixed-192 | 1,036 (990.6–1,090) | 1,048 (1,002–1,088) / +0.9%, +2.4% |
| wide host fixture literal-arguments | 2,170 (2,143–2,225) | 2,183 (2,162–2,223) / +0.6%, +0.1% |
| wide host fixture aliased | 16,380 (16,199–16,660) | 16,544 (16,425–17,051) / +0.9%, +1.7% |
| staged nested defers | 49,332 (47,571–52,676) | 50,520 (48,171–53,720) / +3.2%, +1.2% |
| staged overlapping defer | 63,315 (55,158–68,130) | 63,663 (57,748–67,550) / +4.8%, -1.6% |
| staged wide streams | 6,563 (6,145–6,660) | 6,435 (6,098–6,601) / -3.5%, -0.2% |
| staged sync stream | 9,899 (8,797–10,146) | 9,905 (9,314–10,213) / +1.7%, -0.9% |
| staged object stream | 15,017 (14,155–15,219) | 14,947 (14,608–15,141) / -0.8%, -0.1% |
| staged async stream | 8,173 (7,774–8,853) | 8,571 (8,077–8,942) / +6.0%, +1.4% |
| custom scalar 10000 | 1,010 (999.5–1,026) | 1,055 (1,012–1,066) / +3.3%, +4.7% |

Deep narrow 1 and catalog 144×96 triggered the recheck because
both initial process medians fell and one pair's ranges separated.
The fresh repeat warms for 600 ms and runs five 300 ms or longer
laps in each order.

| Native pipeline | Baseline ops/s (range) | Combined |
| --- | ---: | ---: |
| deep narrow 1 | 153,313 (112,602–161,233) | 154,871 (117,186–161,200) / +1.8%, -0.8% |
| catalog 144x96 | 287.8 (268.0–297.6) | 295.0 (281.3–302.3) / +2.7%, +2.2% |

The rechecks showed no reproducible loss outside the observed
ranges. The combined implementation gained 8.6% and 8.3% on
the callback tree, 10.0% and 3.5% on the full-info 50,000-row list,
6.9% and 7.6% on the metadata-free list, and 19.6% and 15.4%
on one default row. The native wide pair held within 2% in both
orders. Keep the combination. The isolated batch, queue, shape
and hoist probes stay out of the runtime.

## Post-POC review pipeline control

The original eight built pipelines ran in separate Node 22.23.5 processes
on an M3 Ultra in baseline, candidate, candidate, baseline order. Each
process measured three 260 ms laps per case after the authored byte
preflight. The baseline was `4270853`, which uses the runtime sources
from `9083a97`. The candidate was `8e2abdb`.

| Pipeline | Baseline ops/s (range) | Candidate ops/s (range) |
|---|---:|---:|
| Flat 1 | 124,624 (121,348–129,056) | 122,100 (118,766–125,030) |
| Flat 1,000 | 2,880 (2,799–2,926) | 2,887 (2,818–2,909) |
| Deep narrow 18 | 22,328 (21,560–22,640) | 22,562 (22,414–22,836) |
| Few resolvers | 28,894 (27,598–30,926) | 29,787 (24,061–30,424) |
| Nested arrays | 3,373 (3,277–3,403) | 3,343 (3,172–3,389) |
| Catalog 12×24 | 5,778 (5,632–5,924) | 5,628 (5,317–5,841) |
| Catalog 72×48 | 639 (602–650) | 623 (591–651) |
| Catalog 192×1 | 1,187 (1,126–1,221) | 1,190 (1,156–1,207) |

All eight ranges overlapped. The unchanged GraphQL.js 17 control
medians moved between −3.0% and +2.9%.

### Native resolver-view construction

Baseline `2dcfb8d`, Node 22.23.5, Apple M3 Ultra. Every timed request
parses a fresh document, validates against the same prebuilt schema,
executes, and returns its native result. A staged request drains native
payloads. Hashes of authored response bytes are checked before timing.
JSON serialization, HTTP, schema construction, and resolver registration
are outside the measured interval. Runs are serial, with a fresh
process per fixture and arm, and the installation order reverses for
the second pair. Ranges are observed lap extrema.

On flat 50,000 the root list is read as a property and each row calls
two ordinary resolvers. The callbacks read the parent and never inspect
the 100,000 resolver views. Each unmerged view has 11 own metadata
properties, an enumerable and configurable `signal` getter, and two
fresh, detachable reader functions that share a closure context.
The readers create paths and signals on demand. Thus the 6.63 ms
of sampled constructor self time, about 66 ns per view, covers building
the record, installing the descriptor, and creating the two readers
and their captured state. It contains no path traversal or controller
allocation for this input. In the separate native profile the ordinary
registry reached 63.1 ops/s and the same callbacks in the metadata-free
registry reached 132.6. V8 GC logs recorded 67.6 versus 28.2 MB allocated,
4.19 versus 3.18 MB promoted, and 1.73 versus 1.45 ms of pauses per
operation. These are whole-request totals. The tree spent 1.63 ms/op
in view construction and the async list spent 6.66 ms/op.

Sharing a view across rows changes object identity and retained paths.
Putting common metadata on a prototype changes own keys, spread, and
reflection. The earlier clone trial paid for copying those own keys,
and the [accessor-literal trial](#earlier-accessor-rewrite) paid for a new
getter per invocation. These trials retain distinct ordinary objects
and use one shared getter with the original descriptor and insertion
order. No plan-field function identities are added at shared sites, so
they avoid the prior per-name accessor call-site problem.

- **Getter** invokes the host getter-install intrinsic directly. It
  preserves the shared getter's receiver and the existing lazy readers.
  Hosts without that intrinsic select ordinary descriptor installation
  at module initialization.
- **WeakMap** keeps the descriptor path and moves the three signal memo
  slots from the eager closure context into a position-keyed weak cache
  populated on the first signal read.
- **Position** puts the memo beside the existing owned signal scopes,
  also allocated on demand. It uses the existing optional slot rather
  than modifying the ordinary position constructor. Neither memo trial
  changes the lifetime of the root result target or stores a strong
  position reference in a plan or process-wide cache.

The initial screen used four laps of at least 225 ms in each process
and a 450 ms warmup. Cells show the median and range of eight laps.
The two percentages compare the process medians in order.

| Native pipeline | Baseline ops/s (range) | Getter | WeakMap |
| --- | ---: | ---: | ---: |
| flat 50000 | 69.4 (64.2–70.4) | 77.4 (74.3–79.4) / +10.9%, +15.1% | 67.0 (66.0–70.9) / -4.6%, +1.5% |
| flat 1000 | 3,407 (3,074–3,567) | 3,837 (3,581–3,970) / +12.0%, +12.3% | 3,413 (3,304–3,529) / +0.4%, +0.2% |
| tree in list 24x512 | 283.1 (272.3–287.7) | 322.7 (297.4–327.9) / +13.1%, +14.5% | 287.4 (281.4–291.8) / +3.6%, +1.0% |
| nested arrays | 3,726 (3,394–3,817) | 4,054 (3,915–4,111) / +10.5%, +8.5% | 3,710 (3,604–3,786) / +1.1%, -0.1% |
| async flat 50000 | 35.3 (34.1–35.8) | 37.1 (36.3–38.2) / +5.8%, +3.6% | 35.4 (33.6–37.1) / +0.4%, -1.2% |
| flat 50000 metadata-free | 136.8 (135.8–139.7) | 133.3 (126.7–135.8) / -3.2%, -2.8% | 134.2 (129.2–139.4) / +0.1%, -4.2% |
| flat 1 | 134,098 (77,735–144,879) | 107,700 (74,426–125,737) / -11.2%, -24.1% | 124,044 (78,522–130,003) / +1.6%, -12.3% |
| deep narrow 18 | 24,510 (23,574–25,176) | 24,827 (23,664–25,337) / -0.3%, +3.9% | 24,634 (24,321–25,050) / -0.1%, +3.0% |
| wide host fixture wide | 16,707 (16,049–17,181) | 16,297 (15,669–16,672) / +0.5%, -4.5% | 16,363 (15,167–16,842) / -1.5%, -1.4% |
| wide document 8192 | 191.4 (188.0–194.9) | 188.4 (183.7–193.3) / -0.1%, -2.5% | 189.7 (177.7–194.2) / -0.6%, -1.9% |
| staged nested defers | 49,933 (48,144–51,824) | 50,461 (46,815–52,141) / -0.7%, +3.3% | 50,212 (41,814–52,843) / -0.6%, +2.7% |
| batch flat 1000 | 4,603 (4,526–4,743) | 4,656 (4,279–4,743) / +1.7%, -0.6% | 4,610 (4,436–4,731) / +0.4%, -1.3% |

The follow-up used 260 ms laps and a 520 ms warmup. The 1,000-row reader
controls have the same two callbacks per row, with each callback also
reading the first path key or checking that `signal` equals
`signalAt(0)`. A focused witness checked descriptor flags, shared
getter identity, unique views, detachment, index coercion, and
replacing the receiver's signal reader. Getter also passed with
the host getter-install intrinsic removed before module import.

| Native pipeline | Baseline ops/s (range) | Getter | WeakMap | Position |
| --- | ---: | ---: | ---: | ---: |
| flat 50000 | 68.5 (65.3–69.9) | 75.3 (72.7–77.5) / +8.3%, +12.8% | 69.1 (67.0–71.6) / -1.7%, +3.9% | 70.5 (68.4–72.7) / +1.7%, +4.7% |
| flat 1000 path readers | 2,883 (2,613–2,932) | 3,301 (3,015–3,380) / +16.0%, +12.6% | 2,915 (2,742–3,026) / +5.3%, -0.9% | 2,977 (2,833–3,022) / +5.1%, +0.8% |
| flat 1000 signal readers | 1,227 (1,206–1,249) | 1,286 (1,272–1,303) / +5.3%, +4.1% | 561.5 (457.6–629.9) / -56.6%, -52.8% | 1,254 (1,234–1,268) / +2.6%, +1.3% |

V8 bytecode showed the shared reader context still has seven slots
with Getter. Both memo variants reduced it to four. Position's
small median gain on the 50,000-row list overlapped baseline and
neither reader control separated. WeakMap lost 52.8–56.6% when
the callbacks actually read signals. Reject both memo variants.

In an isolated view-shape probe both getter installs left fast
properties and shared the same V8 map. On the separate flat 50,000
profile, Getter reduced sampled `resolverFieldAt` self time from
6.63 to 4.98 ms/op. Whole-request allocation was 69.9 MB/op,
promotion 3.97 MB/op and GC pauses 1.69 ms/op, against 67.6 MB,
4.19 MB and 1.73 ms. This is a reduction in descriptor-install
work with the same view and reader allocations. The profiles do
not show a material decrease in GC pauses or a new promotion cost.

Getter ran all 78 native fixtures with 360 ms warmup and four laps
of at least 180 ms per process. All response hashes matched.
Thirty-five fixtures improved in both orders, with eleven
fixtures showing separated ranges in the faster direction. None
had an entirely lower pooled range.

| Native pipeline | Baseline ops/s (range) | Getter |
| --- | ---: | ---: |
| flat 1 | 122,331 (87,831–128,127) | 113,325 (98,292–134,218) / +0.4%, -9.3% |
| flat 10 | 90,790 (52,847–105,419) | 102,489 (91,625–107,520) / +16.9%, +8.5% |
| flat 100 | 27,738 (26,636–27,966) | 30,289 (29,430–31,183) / +9.7%, +8.8% |
| flat 1000 | 3,358 (3,250–3,436) | 3,844 (3,649–3,924) / +13.8%, +13.5% |
| flat 10000 | 347.9 (338.1–359.7) | 393.0 (357.4–408.3) / +10.2%, +10.2% |
| tree in list 1x10 | 121,445 (110,848–128,852) | 122,695 (118,975–130,964) / -1.3%, +1.2% |
| tree in list 1x100 | 42,294 (38,475–43,126) | 45,022 (41,170–46,075) / +9.3%, +2.9% |
| tree in list 6x10 | 30,926 (29,507–31,212) | 33,041 (31,299–33,644) / +4.3%, +9.0% |
| tree in list 6x100 | 5,611 (5,498–5,700) | 6,184 (5,738–6,320) / +12.6%, +7.4% |
| tree in list 18x10 | 11,143 (10,813–11,598) | 12,033 (11,722–12,399) / +6.2%, +11.7% |
| tree in list 18x100 | 1,846 (1,816–1,872) | 2,045 (1,890–2,078) / +10.6%, +9.2% |
| lazy list 1000 | 3,723 (3,466–3,823) | 4,017 (3,839–4,099) / +6.8%, +9.1% |
| deep narrow 1 | 149,795 (99,754–163,255) | 140,578 (97,250–161,248) / -15.1%, +23.1% |
| deep narrow 2 | 115,443 (99,892–119,925) | 118,907 (107,725–125,788) / -0.7%, +15.8% |
| deep narrow 3 | 95,449 (92,715–98,280) | 95,984 (76,358–96,425) / -3.2%, +0.8% |
| deep narrow 4 | 78,463 (77,135–82,209) | 79,970 (74,702–83,024) / +0.5%, +2.6% |
| deep narrow 5 | 68,026 (66,763–69,386) | 67,514 (60,636–68,165) / -1.7%, -0.5% |
| deep narrow 6 | 58,490 (44,657–60,216) | 51,918 (41,105–57,727) / -7.2%, -13.1% |
| deep narrow 7 | 53,392 (52,855–54,714) | 54,238 (50,297–54,998) / +1.0%, +2.2% |
| deep narrow 8 | 48,887 (46,982–50,102) | 49,132 (45,569–49,570) / -0.4%, +0.5% |
| deep narrow 9 | 44,097 (43,063–44,784) | 44,954 (41,494–45,667) / -0.9%, +3.4% |
| deep narrow 10 | 40,793 (40,312–41,371) | 39,876 (37,831–41,925) / -0.6%, -5.2% |
| deep narrow 11 | 36,778 (35,555–37,148) | 37,610 (33,900–38,115) / +0.5%, +2.0% |
| deep narrow 12 | 34,962 (34,481–35,370) | 35,035 (32,549–35,625) / -0.1%, -0.4% |
| deep narrow 13 | 32,551 (32,110–32,792) | 32,400 (30,042–33,864) / -0.7%, +0.7% |
| deep narrow 14 | 29,633 (24,907–31,378) | 28,523 (26,871–31,333) / -11.0%, +10.1% |
| deep narrow 15 | 28,942 (25,521–29,144) | 27,373 (25,563–29,288) / -3.1%, -0.8% |
| deep narrow 16 | 26,090 (18,921–27,648) | 24,979 (21,999–26,258) / +7.1%, -9.0% |
| deep narrow 17 | 25,825 (24,883–26,359) | 25,730 (24,436–26,964) / -2.6%, +1.7% |
| deep narrow 18 | 24,610 (23,786–24,891) | 25,361 (22,005–25,654) / +3.6%, +2.4% |
| introspection | 29,458 (29,327–30,744) | 29,899 (29,333–30,819) / +0.5%, +2.1% |
| few resolvers | 34,902 (34,132–36,497) | 35,160 (33,925–36,776) / +1.7%, -0.3% |
| many resolvers | 30,998 (30,580–32,322) | 31,942 (31,679–32,209) / +3.4%, +2.8% |
| nested arrays | 3,697 (3,627–3,753) | 4,073 (3,900–4,155) / +10.2%, +10.6% |
| catalog 12x24 | 9,788 (9,181–10,107) | 9,805 (9,177–9,926) / +0.0%, +0.1% |
| catalog 72x48 | 1,204 (1,109–1,356) | 1,330 (1,286–1,349) / -0.6%, +19.6% |
| catalog 192x1 | 1,339 (1,246–1,355) | 1,345 (1,320–1,363) / +1.6%, -0.3% |
| catalog 144x96 | 290.4 (262.2–298.5) | 295.1 (271.2–302.3) / +1.0%, +2.0% |
| catalog 768x1 | 316.1 (291.9–321.7) | 319.6 (292.3–321.4) / +0.7%, +1.4% |
| flat 50000 | 65.4 (58.0–70.0) | 74.3 (69.4–77.3) / +12.8%, +12.1% |
| deep narrow 216 | 2,207 (1,692–2,332) | 2,342 (2,261–2,374) / +12.9%, +0.9% |
| tree in list 24x512 | 286.9 (275.2–291.8) | 303.5 (270.1–320.1) / +1.5%, +10.6% |
| fragment fan-out 128 | 2,534 (2,463–2,596) | 2,537 (2,497–2,602) / -0.4%, -0.4% |
| fragment fan-out 1024 | 295.5 (264.9–304.1) | 295.4 (288.8–299.5) / -0.3%, -0.1% |
| wide document 1024 | 1,593 (1,561–1,623) | 1,617 (1,580–1,669) / +2.2%, +1.0% |
| wide document 8192 | 187.1 (179.0–191.1) | 192.3 (189.8–197.6) / +2.3%, +4.9% |
| flat 1 default properties | 146,835 (133,875–150,247) | 111,748 (42,655–138,420) / -23.9%, -18.8% |
| flat 10 default properties | 132,115 (122,639–137,314) | 129,590 (92,049–136,786) / +0.5%, -14.9% |
| flat 100 default properties | 76,446 (61,043–88,538) | 83,201 (61,075–90,025) / +9.1%, +1.1% |
| flat 1000 default properties | 16,553 (16,419–17,229) | 16,831 (16,354–17,254) / +1.8%, -0.8% |
| flat 10000 default properties | 1,900 (1,829–1,937) | 1,912 (1,870–1,972) / -1.3%, +2.9% |
| flat 50000 default properties | 383.0 (358.5–390.5) | 387.0 (345.9–390.4) / +3.0%, -1.8% |
| tree in list 24x512 default properties | 1,577 (1,480–1,610) | 1,629 (1,503–1,650) / +2.8%, +2.4% |
| flat 50000 metadata-free | 136.9 (130.0–140.9) | 136.0 (127.4–140.5) / +3.1%, -5.8% |
| async flat 10000 | 204.4 (189.1–213.9) | 220.9 (215.1–226.1) / +6.9%, +11.8% |
| async flat 50000 | 34.7 (34.4–35.3) | 37.3 (32.5–38.2) / +7.3%, +4.9% |
| mixed flat 10000 | 256.7 (231.7–263.4) | 283.4 (273.9–285.4) / +9.4%, +11.4% |
| async tree 24x512 | 190.1 (184.9–196.8) | 206.6 (202.3–214.4) / +7.2%, +9.9% |
| batch flat 1 | 121,004 (116,421–127,191) | 118,918 (115,924–129,555) / +0.5%, -1.7% |
| batch flat 1000 | 4,550 (4,402–4,698) | 4,540 (4,170–4,767) / -4.9%, +2.0% |
| batch flat 50000 | 77.7 (69.5–87.6) | 72.8 (66.4–82.5) / +4.7%, -11.1% |
| batch tree in list 18x100 | 1,995 (1,935–2,020) | 1,974 (1,840–2,004) / -2.0%, -1.3% |
| batch tree in list 24x512 | 276.6 (272.4–278.9) | 276.1 (263.5–281.6) / +0.1%, -1.6% |
| wide host fixture hello | 227,094 (189,215–232,143) | 223,095 (199,077–227,966) / -1.5%, -1.9% |
| wide host fixture wide | 16,048 (14,600–17,251) | 16,581 (15,430–16,910) / +2.6%, +0.1% |
| wide host fixture variables | 15,151 (13,952–15,797) | 15,253 (14,299–15,682) / +1.6%, +1.5% |
| wide host fixture multi-root | 63,357 (55,247–67,052) | 64,397 (59,269–66,357) / -1.2%, +3.2% |
| wide host fixture wide-arguments | 3,094 (2,679–3,164) | 3,023 (2,603–3,144) / -4.6%, -2.3% |
| wide host fixture mixed-192 | 1,043 (992.6–1,098) | 1,021 (991.8–1,088) / -0.7%, -2.2% |
| wide host fixture literal-arguments | 2,201 (2,119–2,234) | 2,207 (2,180–2,270) / +1.1%, +0.1% |
| wide host fixture aliased | 16,388 (15,596–16,847) | 16,455 (16,093–16,735) / +1.2%, -0.5% |
| staged nested defers | 49,225 (46,708–53,003) | 49,785 (47,591–52,379) / +5.2%, -1.7% |
| staged overlapping defer | 63,929 (61,121–68,281) | 63,077 (57,211–68,258) / -2.4%, -0.6% |
| staged wide streams | 6,424 (6,008–6,672) | 6,481 (6,133–6,620) / +3.1%, -0.1% |
| staged sync stream | 10,126 (9,975–10,261) | 9,959 (9,204–10,232) / -0.3%, -4.5% |
| staged object stream | 14,733 (13,316–15,454) | 14,808 (14,377–15,366) / +2.5%, -1.0% |
| staged async stream | 8,354 (7,864–8,399) | 8,198 (7,484–8,546) / -2.4%, +1.1% |
| custom scalar 10000 | 1,040 (940.3–1,064) | 1,059 (1,052–1,071) / +3.0%, +0.0% |

The short screen's one-row and metadata-free controls and the
full sweep's two-order losses were repeated with 720 ms warmup
and five laps of at least 360 ms. Deep narrow 6, the one-row
default-property control and the wide-arguments case did not
reproduce the short-run losses. The ordinary one-row medians
were lower in the longer pairs, with overlapping ranges and
opposite directions in the first full sweep. The hello control
reversed direction across the longer pairs. These observations
bound the short-query result. Keep Getter for the repeatable
callback-heavy wins.

| Native pipeline | Baseline ops/s (range) | Getter |
| --- | ---: | ---: |
| deep narrow 6 | 57,935 (45,242–60,433) | 58,779 (49,511–62,348) / +0.6%, +2.3% |
| flat 1 | 132,069 (101,927–141,499) | 127,556 (100,058–142,612) / -3.8%, -2.1% |
| flat 1 default properties | 139,984 (79,788–149,395) | 141,291 (135,000–148,916) / -2.4%, +18.3% |
| flat 50000 metadata-free | 132.9 (129.4–136.1) | 135.4 (123.9–138.8) / +0.7%, +1.7% |
| wide host fixture hello | 230,174 (189,448–236,949) | 217,661 (210,877–230,227) / -7.7%, +2.4% |
| wide host fixture wide-arguments | 2,800 (2,654–2,975) | 3,103 (2,905–3,176) / +9.1%, +9.5% |

### Native synchronous leaf completion after the getter change

Baseline `793e972`, Node 22.23.5 on Apple M3 Ultra. Each measured
operation parses a fresh document, validates it against a prebuilt
schema, executes, and returns the native result. Staged fixtures
drain native payloads. JSON encoding verifies authored bytes before
timing. There is no HTTP or timed serialization. Each build and
fixture uses a fresh process, all timings are serial, and the second
pair reverses the build order. Tables report median ops/s, observed
lap extrema, and the two paired changes in process medians.

The run 114 journal witnesses still set the schedule boundary.
Prebinding a live registry can run a later getter before an earlier
resolver reads its input. A non-null failure in one row can suppress
a different row's sibling scalar hook. Journaling results cannot
unrun that hook or restore cancellation ownership to a detached
position. A resolver can also return a thenable despite using an
ordinary function. The experiments therefore advance terminal leaf
completion within the selected column. They never call a resolver
or a hook ahead of its breadth frontier.

- **Prefix** ports the run 114 metadata-free leaf loop and routes
  throws directly to the existing field failure path. A successful
  primitive result is coerced and written without creating a field
  position. The first null, object, or function goes to ordinary
  completion with its value already captured.
- **Full info** admits rich leaf callbacks to the same kind of
  prefix using their real response positions and views. The first
  exceptional value carries its original position into settlement.
- **Fused** moves the positionless write into the generic loop,
  resuming direct completion on later rows even after the column
  has needed a position or scheduled a thenable.

The screen used 470 ms warmup and three laps of at least 235 ms in
each process. Every variant matched the run 114 probes for live
binding, suppressed scalar hooks, signal cancellation and retained
paths, thenable getter reads, and rejection containment.

| Native pipeline | Baseline ops/s (range) | Prefix | Full info | Fused |
| --- | ---: | ---: | ---: | ---: |
| flat 50000 metadata-free | 133.5 (130.2–137.5) | 182.6 (180.2–184.7) / +37.1%, +36.9% | 173.9 (165.1–184.0) / +34.6%, +26.3% | 175.9 (163.7–178.3) / +33.9%, +31.3% |
| custom scalar 10000 | 1,059 (1,042–1,070) | 1,119 (1,108–1,147) / +4.1%, +8.4% | 1,135 (1,112–1,154) / +4.7%, +9.0% | 1,135 (1,050–1,154) / +6.4%, +8.3% |
| flat 50000 | 78.0 (77.2–78.8) | 77.4 (71.0–78.9) / -0.6%, -2.1% | 76.5 (70.0–77.3) / -1.4%, -2.1% | 78.1 (75.6–78.9) / +0.5%, +0.3% |
| tree in list 24x512 | 324.3 (318.4–328.1) | 325.6 (318.3–327.0) / -0.4%, +0.9% | 312.7 (306.4–318.1) / -3.2%, -4.4% | 324.0 (316.9–326.1) / -0.8%, +0.4% |
| async flat 50000 | 37.5 (36.5–37.7) | 37.3 (36.3–38.0) / -0.7%, -0.8% | 36.3 (34.1–37.1) / -2.6%, -4.0% | 37.4 (35.8–37.7) / +0.0%, -1.0% |
| wide host fixture wide | 15,213 (14,461–16,731) | 16,208 (15,205–16,776) / -3.6%, +13.9% | 15,017 (14,428–16,671) / -10.8%, +9.5% | 15,579 (14,550–16,459) / -11.4%, +10.8% |
| wide host fixture variables | 14,669 (14,173–15,419) | 15,206 (14,870–15,586) / +7.1%, +1.7% | 15,084 (14,757–15,286) / +4.9%, +1.7% | 15,371 (15,139–15,574) / +7.2%, +2.9% |
| flat 1 | 117,837 (79,808–126,581) | 115,895 (81,241–128,778) / +0.8%, -4.0% | 124,148 (103,966–138,557) / +13.9%, -5.6% | 120,483 (105,602–133,731) / +4.1%, -3.1% |
| flat 1 default properties | 144,922 (142,299–155,210) | 119,509 (117,035–133,893) / -16.9%, -18.1% | 142,254 (139,441–152,373) / -2.0%, -1.7% | 120,268 (87,240–135,472) / -14.4%, -19.6% |
| staged nested defers | 51,110 (48,669–52,276) | 51,549 (49,802–52,828) / +1.9%, +0.3% | 51,073 (48,711–52,823) / +2.0%, -0.6% | 50,091 (49,533–52,062) / -1.6%, -0.1% |
| nested arrays | 4,068 (3,939–4,110) | 4,103 (4,036–4,151) / +0.5%, +3.2% | 4,116 (3,941–4,209) / +1.1%, +3.2% | 4,048 (3,985–4,147) / -0.8%, +1.8% |
| wide document 8192 | 192.2 (187.8–196.0) | 189.7 (180.4–196.1) / +2.1%, -5.5% | 196.0 (179.7–198.1) / +2.8%, +0.3% | 193.1 (178.5–196.1) / +1.0%, -0.9% |

The full-info prefix retained the position and resolver view on every
successful row. On the callback tree it lost 3.2% and 4.4% in the screen.
The separate CPU profiles show view construction rising from 1.27 to
1.42 ms/op, with whole-request allocation rising from 13.4 to 14.8 MB.
GC pauses were 0.42 ms/op on both builds. The new loop saves neither
position nor view allocation on this workload. Fused gained 31–34%
on the large metadata-free list compared with 37% in both orders for
Prefix. It put the extra branch in the shared row loop and lost
14–20% on the one-row default control in the screen. Prefix also lost
there in that screen, but the longer repetitions below did not
confirm that loss.

The refined prefix binds the key and nullability for the prefix,
and creates the ordinary position only when reporting a throw or
handing a captured value back. It ran the original 78-fixture native
pipeline gate and gained 35.2% and 33.7% on flat 50,000 metadata-free
and 8.9% and 9.4% on custom scalar 10,000. In a separate run with
longer laps it measured wide with variables at +0.7% and -19.0%,
with overlapping ranges. The full sweep gave -1.1% and +3.9%.
That query has a root callback returning a list and no selected
plain scalar callback. It never enters the new prefix. The separate
profile showed 0.4 µs/op more GC pause time, while sampled
concrete-array completion measured 23.2 versus 23.1 µs/op.
That does not account for the outlying 19% throughput pair.

The flat 50,000 metadata-free profile shows why the leaf driver helps.
V8 GC traces show allocated bytes dropping from 32.4 to 16.4 MB/op,
promotion staying at 3.22–3.27 MB/op, and pauses falling from 1.44 to
0.89 ms/op. Successful leaves no longer allocate positions. On custom
scalar 10,000, allocation fell from 4.27 to 3.47 MB/op and pauses
from 0.077 to 0.059 ms/op. Scalar hooks still run once at the ordinary
coercion point.

The refined prefix's first sweep also had two-order short-lap
drops on catalog 12×24 and 72×48, at -9.6%/-9.3% and -10.2%/-15.0%.
Neither catalog enters the prefix. The CPU/GC profiles did not
reproduce a change of that size. For 72×48, concrete-array completion
was 130 versus 132 µs/op and GC pauses were 0.180 versus 0.176 ms/op.
The longer repeat brought these controls back into overlapping
ranges.

The **isolated** leaf driver leaves the generic row loop intact
and continues writing primitives directly after an exceptional row.
It retains the same pending-column thresholds and settles values
through the same helpers. It reads the engine suspension state
at admission rather than probing a caller's signal property.
The longer bracket ran four laps of at least 375 ms in each process,
after 750 ms warmup.

| Native pipeline | Baseline ops/s (range) | Refined prefix | Isolated |
| --- | ---: | ---: | ---: |
| catalog 12x24 | 9,918 (9,574–10,048) | 9,950 (9,774–10,105) / +0.7%, +0.6% | 9,981 (9,338–10,104) / +1.8%, -2.6% |
| catalog 72x48 | 1,118 (1,084–1,129) | 1,112 (1,068–1,130) / -0.7%, +0.2% | 1,115 (1,086–1,130) / +0.6%, -1.5% |
| catalog 768x1 | 314.5 (306.6–319.5) | 314.1 (305.7–317.9) / -2.0%, +1.4% | 314.0 (309.3–317.1) / -1.3%, +1.0% |
| custom scalar 10000 | 990.8 (911.9–1,066) | 1,154 (1,084–1,157) / +25.8%, +8.2% | 1,148 (1,139–1,162) / +25.4%, +7.7% |
| deep narrow 1 | 153,694 (116,575–163,824) | 151,765 (105,036–164,532) / -0.4%, +1.2% | 151,840 (115,815–164,681) / -9.5%, +5.4% |
| deep narrow 216 | 2,354 (2,306–2,410) | 2,342 (2,255–2,375) / +0.0%, -0.8% | 2,345 (2,297–2,366) / -0.2%, -0.7% |
| deep narrow 6 | 58,161 (48,400–61,781) | 56,669 (50,393–60,258) / -0.4%, -4.0% | 58,215 (51,393–63,401) / +1.3%, -0.7% |
| deep narrow 7 | 53,908 (52,281–55,597) | 53,959 (51,884–55,279) / +1.4%, -1.0% | 53,796 (51,794–55,988) / +1.3%, -1.1% |
| deep narrow 9 | 45,245 (44,946–45,977) | 44,942 (44,201–45,710) / -1.5%, -1.0% | 44,323 (42,777–44,929) / -2.8%, -2.9% |
| flat 1 default properties | 144,463 (116,057–151,282) | 145,820 (142,511–152,330) / -0.1%, +1.9% | 141,924 (98,787–150,988) / -3.6%, +2.6% |
| flat 50000 default properties | 381.0 (376.6–389.5) | 386.3 (371.9–396.7) / +0.6%, +2.8% | 380.6 (371.6–395.3) / +3.9%, -1.6% |
| flat 50000 metadata-free | 134.6 (130.1–137.5) | 181.0 (156.0–185.6) / +36.9%, +26.4% | 165.1 (145.0–183.5) / +37.8%, +6.2% |
| wide host fixture variables | 15,593 (15,142–15,974) | 15,226 (14,949–15,973) / -2.9%, +0.6% | 15,474 (14,786–16,022) / +0.6%, -1.7% |

On a separate mixed plain control, one in sixteen callbacks for
`Widget.id` returns an already resolved promise. There are 10,000
rows and the `label` callback is synchronous. The two fresh
processes per build each ran four laps of at least 310 ms, after
620 ms of warmup.

| Native pipeline | Baseline ops/s (range) | Refined prefix | Fused | Isolated |
| --- | ---: | ---: | ---: | ---: |
| mixed plain 10000 | 928.9 (891.0–941.3) | 951.6 (929.0–970.8) / +3.1%, +3.5% | 973.1 (913.4–981.8) / +1.8%, +6.3% | 1,008 (999.7–1,015) / +8.3%, +9.7% |

Isolated's larger mixed win comes from continuing direct writes
after the first promise. It also duplicates exceptional settlement
dispatch and lost 2.8% and 2.9% on deep narrow 9 with separated
ranges. That fixture never enters the isolated loop. The separate
loop does not remove the control-workload variation. Keep a single
exceptional path through normal completion.

The final prefix uses the engine's suspension state. Before the
first suspension a caller abort listener cannot interrupt a resolver
at this frontier. Later drains and incremental delivery keep the
ordinary path. This avoids adding reads of a caller's `signal`
property. The thenable regression covers a captured rejecting value
whose field is suppressed by a later non-null failure. The captured
value is subscribed once, the failure path stays on the live row,
and suppressed callbacks and hooks do not run.

All 78 fixtures were repeated with this exact runtime, with 360 ms
warmup and four laps of at least 180 ms per process. Every response
hash matched.

| Native pipeline | Baseline ops/s (range) | Final prefix |
| --- | ---: | ---: |
| flat 1 | 123,984 (100,603–148,602) | 117,030 (91,044–129,503) / +2.7%, -9.5% |
| flat 10 | 103,212 (99,180–105,447) | 103,729 (100,322–105,816) / +2.9%, -2.2% |
| flat 100 | 30,228 (28,158–30,838) | 30,343 (29,786–30,883) / +1.6%, +0.1% |
| flat 1000 | 3,742 (3,513–3,857) | 3,799 (3,731–3,863) / +3.8%, +0.1% |
| flat 10000 | 391.2 (367.0–399.9) | 390.6 (385.2–398.8) / +0.8%, -1.0% |
| tree in list 1x10 | 125,640 (118,775–128,067) | 125,500 (115,306–128,865) / +3.6%, -2.8% |
| tree in list 1x100 | 44,660 (42,885–46,502) | 44,717 (43,906–46,480) / +3.1%, +0.2% |
| tree in list 6x10 | 32,976 (31,079–33,342) | 32,989 (32,204–33,275) / +1.4%, -0.9% |
| tree in list 6x100 | 6,116 (5,680–6,297) | 6,240 (6,143–6,363) / +7.0%, -0.3% |
| tree in list 18x10 | 12,100 (11,382–12,368) | 12,141 (11,515–12,398) / +1.4%, -1.6% |
| tree in list 18x100 | 2,063 (1,870–2,090) | 2,062 (2,039–2,080) / +3.3%, -1.4% |
| lazy list 1000 | 4,039 (3,888–4,215) | 3,994 (3,874–4,087) / -3.6%, +1.0% |
| deep narrow 1 | 146,762 (69,861–165,716) | 147,578 (98,289–169,824) / +10.5%, -0.5% |
| deep narrow 2 | 122,058 (113,278–123,633) | 120,090 (113,156–122,241) / -0.8%, -1.5% |
| deep narrow 3 | 88,598 (80,213–97,016) | 95,754 (91,670–97,099) / +0.6%, +16.8% |
| deep narrow 4 | 80,254 (77,921–81,896) | 81,566 (77,072–83,493) / +2.5%, +0.7% |
| deep narrow 5 | 65,805 (46,442–69,791) | 68,385 (65,043–69,749) / +14.1%, -0.1% |
| deep narrow 6 | 54,139 (46,038–57,957) | 53,968 (45,454–57,466) / +0.2%, -2.4% |
| deep narrow 7 | 54,887 (53,077–55,792) | 54,907 (53,993–56,064) / +0.4%, +0.3% |
| deep narrow 8 | 49,585 (49,148–50,259) | 49,074 (48,371–50,053) / -1.2%, -1.0% |
| deep narrow 9 | 45,094 (43,203–46,220) | 45,151 (43,557–46,112) / -0.5%, +0.3% |
| deep narrow 10 | 40,892 (39,352–42,237) | 40,745 (37,083–41,816) / -4.2%, +0.4% |
| deep narrow 11 | 37,735 (37,109–38,164) | 37,513 (36,491–38,164) / -1.1%, +0.2% |
| deep narrow 12 | 35,368 (32,016–36,192) | 34,929 (33,108–35,363) / -1.6%, -2.0% |
| deep narrow 13 | 32,884 (31,559–33,157) | 32,938 (32,648–33,428) / +0.7%, +0.5% |
| deep narrow 14 | 31,075 (27,922–31,487) | 31,213 (29,539–31,420) / -1.4%, +3.0% |
| deep narrow 15 | 29,372 (28,064–29,630) | 26,618 (25,692–27,506) / -9.7%, -7.6% |
| deep narrow 16 | 27,759 (25,842–28,538) | 27,216 (23,179–28,103) / -9.3%, +2.2% |
| deep narrow 17 | 24,243 (22,877–26,399) | 24,053 (22,721–27,067) / -0.3%, +2.6% |
| deep narrow 18 | 25,264 (23,287–25,911) | 25,174 (24,917–25,392) / -1.3%, +3.3% |
| introspection | 29,666 (29,286–30,292) | 29,813 (27,937–30,721) / -0.1%, +0.8% |
| few resolvers | 34,152 (29,227–36,308) | 34,597 (33,065–36,177) / +5.3%, +0.9% |
| many resolvers | 31,638 (29,309–32,203) | 31,085 (29,658–32,795) / -0.2%, -3.0% |
| nested arrays | 4,014 (3,894–4,168) | 4,050 (4,008–4,154) / +0.8%, +0.9% |
| catalog 12x24 | 9,883 (8,977–10,352) | 9,717 (9,140–10,042) / +0.4%, -5.0% |
| catalog 72x48 | 1,171 (1,109–1,318) | 1,210 (1,096–1,358) / +1.7%, +1.2% |
| catalog 192x1 | 1,340 (1,313–1,365) | 1,352 (1,321–1,385) / +1.8%, -0.9% |
| catalog 144x96 | 287.8 (279.8–293.7) | 294.8 (275.6–300.1) / +4.1%, -1.4% |
| catalog 768x1 | 321.8 (313.7–334.1) | 315.3 (305.1–321.9) / -3.9%, -2.2% |
| flat 50000 | 78.3 (74.7–80.3) | 75.4 (69.3–78.6) / -0.9%, -5.8% |
| deep narrow 216 | 2,173 (1,558–2,371) | 2,334 (2,231–2,369) / +16.9%, +1.5% |
| tree in list 24x512 | 322.1 (309.8–324.4) | 320.5 (316.7–323.6) / -0.8%, -0.7% |
| fragment fan-out 128 | 2,526 (2,465–2,625) | 2,523 (2,479–2,622) / -2.6%, +3.2% |
| fragment fan-out 1024 | 293.6 (289.7–296.9) | 294.4 (288.3–300.7) / -0.3%, +1.2% |
| wide document 1024 | 1,616 (1,575–1,657) | 1,608 (1,557–1,648) / -1.3%, +1.6% |
| wide document 8192 | 193.2 (188.5–198.9) | 183.9 (173.4–194.2) / -5.7%, -3.9% |
| flat 1 default properties | 143,888 (134,506–152,670) | 133,843 (113,373–148,514) / -17.4%, +1.0% |
| flat 10 default properties | 129,620 (30,007–138,700) | 130,677 (122,256–136,444) / +13.9%, -0.9% |
| flat 100 default properties | 78,642 (58,705–88,654) | 78,402 (60,413–87,119) / -0.7%, +1.2% |
| flat 1000 default properties | 17,121 (16,804–17,238) | 16,655 (14,973–17,338) / -3.7%, -0.7% |
| flat 10000 default properties | 1,891 (1,766–1,973) | 1,931 (1,869–1,953) / -1.2%, +6.4% |
| flat 50000 default properties | 385.7 (377.0–395.4) | 384.7 (348.0–394.2) / +0.2%, -0.5% |
| tree in list 24x512 default properties | 1,450 (1,254–1,592) | 1,551 (1,514–1,615) / -0.1%, +16.1% |
| flat 50000 metadata-free | 125.6 (113.2–137.1) | 176.8 (159.2–188.9) / +48.9%, +31.5% |
| async flat 10000 | 220.8 (214.7–222.9) | 219.2 (202.6–229.2) / -2.2%, -0.7% |
| async flat 50000 | 36.9 (34.3–38.0) | 36.7 (35.6–37.5) / +1.0%, -1.7% |
| mixed flat 10000 | 283.8 (275.0–289.2) | 286.8 (271.5–289.9) / +2.6%, -1.7% |
| async tree 24x512 | 210.0 (195.3–214.9) | 205.8 (194.2–212.5) / +0.2%, -4.4% |
| batch flat 1 | 122,867 (114,047–129,652) | 124,182 (118,283–131,081) / +2.3%, +0.2% |
| batch flat 1000 | 4,598 (4,393–4,652) | 4,523 (4,309–4,626) / -2.0%, -1.4% |
| batch flat 50000 | 81.9 (76.7–85.3) | 86.0 (84.2–87.7) / +3.6%, +6.6% |
| batch tree in list 18x100 | 1,976 (1,928–2,009) | 1,991 (1,885–2,013) / +1.5%, -0.0% |
| batch tree in list 24x512 | 276.6 (249.2–280.3) | 273.4 (271.6–279.5) / -2.4%, +0.5% |
| wide host fixture hello | 221,819 (194,494–230,411) | 217,021 (110,866–230,015) / -10.4%, +4.3% |
| wide host fixture wide | 16,272 (15,282–16,681) | 16,524 (15,329–16,803) / +2.2%, +0.3% |
| wide host fixture variables | 14,798 (13,733–15,583) | 15,044 (14,196–15,774) / +1.3%, +0.2% |
| wide host fixture multi-root | 63,111 (55,239–67,458) | 62,768 (54,480–66,647) / -0.5%, -1.4% |
| wide host fixture wide-arguments | 3,018 (2,759–3,105) | 3,013 (2,644–3,147) / +0.1%, -0.6% |
| wide host fixture mixed-192 | 1,042 (971.3–1,091) | 1,042 (999.5–1,098) / -0.8%, +0.4% |
| wide host fixture literal-arguments | 2,215 (2,166–2,276) | 2,216 (2,176–2,253) / -1.4%, +0.5% |
| wide host fixture aliased | 16,415 (16,151–16,825) | 16,554 (15,985–17,030) / +1.5%, -0.7% |
| staged nested defers | 49,615 (45,251–53,424) | 50,736 (49,624–53,477) / +1.5%, +3.9% |
| staged overlapping defer | 64,600 (57,855–68,866) | 63,734 (57,572–68,875) / +2.7%, -4.6% |
| staged wide streams | 6,423 (6,188–6,651) | 6,668 (6,140–6,741) / +4.6%, +2.9% |
| staged sync stream | 9,910 (9,464–10,204) | 10,156 (9,781–10,393) / +4.5%, -0.1% |
| staged object stream | 14,819 (14,133–15,011) | 15,042 (14,871–15,624) / +2.1%, +1.3% |
| staged async stream | 8,647 (8,131–8,876) | 8,243 (7,621–8,549) / -0.1%, -10.5% |
| custom scalar 10000 | 1,024 (942.0–1,059) | 1,153 (1,131–1,167) / +12.7%, +10.8% |

The final repeat ran 740 ms of warmup and five laps of at least
370 ms per process on the suspect controls. The short-sweep deep
narrow 15 loss did not reproduce. The one-row and catalog controls
that do not call the prefix remain sensitive to process and lap
length. The measurements do not attribute those short-run shifts
to additional scalar or resolver work.

| Native pipeline | Baseline ops/s (range) | Final prefix |
| --- | ---: | ---: |
| catalog 12x24 | 9,788 (9,452–10,004) | 9,891 (9,442–10,072) / +0.2%, +2.9% |
| catalog 72x48 | 1,115 (1,077–1,134) | 1,128 (1,083–1,139) / -2.3%, +1.7% |
| catalog 768x1 | 316.9 (312.4–320.2) | 313.7 (298.6–317.6) / -1.9%, -0.5% |
| deep narrow 12 | 35,335 (33,881–35,759) | 35,495 (34,019–36,261) / +0.6%, +0.3% |
| deep narrow 15 | 29,404 (28,709–29,737) | 29,560 (28,390–30,026) / +0.6%, +0.4% |
| flat 1 default properties | 128,131 (60,145–150,642) | 140,961 (99,686–150,456) / +1.6%, +46.1% |
| flat 1000 default properties | 16,728 (16,210–17,432) | 16,648 (15,028–17,122) / -0.4%, -2.6% |
| flat 50000 | 76.0 (70.9–77.2) | 76.9 (75.1–78.5) / +0.8%, +2.8% |
| wide document 8192 | 190.0 (178.7–195.0) | 189.2 (184.9–193.4) / +2.5%, -3.1% |
| wide host fixture variables | 15,186 (14,638–15,983) | 15,442 (14,461–15,878) / -1.0%, +0.3% |

The flat 50,000 metadata-free and custom-scalar gains separated
in the final sweep. The larger losses from that sweep did not
repeat outside the measured ranges. Keep the final prefix under
the same native merge gate as the retained default foundation.

### Native completion grouping

Baseline `897f4a6`, Node 22.23.5 on Apple M3 Ultra. Each operation
parses a fresh document, validates against a prebuilt schema, executes,
and returns the native result. Staged cases drain native payloads.
Authored response hashes are checked before timing. JSON encoding,
HTTP, schema construction and setup are outside the timed window.
Every build, arm and workload uses a fresh process. Runs are serial
and the second arm reverses the first arm's build order. Cells report
median ops/s, the range of timed laps and the two paired changes in
process medians.

Depth-first preparation is eligible when the returned value's
selected descendants can complete with pure default reads and no
observable callbacks, hooks or iterator work. A callback returning
an object synchronously says nothing about descendant registry
bindings, failures in sibling columns or pending work. The
projector requires a solitary query root with a closed output
program and a known default or prepared binding. The metadata-free
leaf prefix acts after live field dispatch and only before the first
suspension. It already handles custom leaf coercion at the same
frontier. The two are governed by the same observable boundary.

The [breadth-js design](../docs/support/references/graphql-breadth.md)
gathers facts bottom-up per concrete selection and still drains
discovered scopes and loader work together. Repeated results benefit
from amortizing dispatch across each group. In gqqql, the retained
default foundation saved positions and grouping on large pure trees.
In the early binder trial the journals lost on full-info lists and
trees, even before accounting for their suppression and signal
failures. In the frontier prefix trial wide with variables had only
a composite root callback and spent no time in the new leaf loop.
Its outlying short-run loss did not persist in the native sweep.
These observations favor using a proof about upcoming work rather
than predicting from the number of rows or the last return value.

- **Static object** extends the solitary root projection to a
  concrete object already returned by its ordinary resolver or default
  method. It carries the completed root classification into the
  projector, avoiding an extra read of its thenable property.
- **Ready group** represents one queued depth, scope and concrete
  group directly as a work record. A distinct group promotes the same
  queue field to the ordinary map. It consumes work at the existing
  drain boundary, in the same order and with ordinary positions.
  The earlier singleton trial added a separate slot alongside the
  queue. This variant specializes the storage itself.
- **Compile fold** gathers the descendant coordinate set in the same
  pass that compiles the default output tree. It removes a second
  traversal and one stored coordinate from every instruction. The
  coordinate order is unchanged. The compiled tree has the same
  depth-first and breadth admission boundary.
- **Lazy footprint** leaves the instruction shape intact and builds
  the coordinate set only the first time a prepared binding needs it.
  It lets the native no-registry path skip that calculation.

The first screen runs a 450 ms warmup and three laps of at least 225 ms
per process. The two diagnostic object-root fixtures use the depth-18
schema and selection with default descendants. One uses a root
property and the other returns the same object from a default method.

| Native pipeline | Baseline ops/s (range) | Static object | Ready group | Compile fold |
| --- | ---: | ---: | ---: | ---: |
| object root default depth 18 | 27,736 (25,985–29,421) | 33,738 (32,780–33,815) / +29.8%, +14.7% | 28,378 (23,861–29,767) / +0.6%, +1.2% | 26,936 (23,033–28,655) / -1.4%, -3.3% |
| object root sync method depth 18 | 26,852 (23,179–29,376) | 33,151 (31,085–33,373) / +31.5%, +11.9% | 25,845 (20,935–29,842) / +17.3%, -16.8% | 26,301 (24,509–28,725) / +3.0%, -3.9% |
| deep narrow 18 | 24,625 (22,362–25,221) | 25,260 (23,460–25,621) / +4.2%, +2.2% | 24,328 (21,880–25,917) / -1.7%, +4.0% | 25,121 (24,144–25,472) / +4.1%, +1.4% |
| deep narrow 1 | 146,508 (103,555–159,681) | 147,388 (92,546–165,673) / +4.5%, -11.5% | 146,483 (108,124–168,675) / -0.8%, +5.7% | 144,529 (92,014–163,554) / -13.6%, +1.8% |
| flat 50000 default properties | 386.4 (379.5–390.9) | 373.9 (351.9–380.2) / -8.8%, -3.3% | 378.4 (363.8–382.6) / -2.6%, -1.9% | 359.2 (344.6–380.2) / -10.6%, -3.8% |
| flat 50000 | 66.9 (61.8–79.8) | 70.1 (66.8–75.4) / -3.4%, +4.0% | 64.6 (61.6–74.1) / -13.6%, -6.2% | 67.7 (66.9–69.8) / -9.7%, +3.1% |
| flat 50000 metadata-free | 148.2 (142.0–153.5) | 143.1 (141.3–149.3) / -1.9%, -4.7% | 152.4 (134.4–182.5) / +22.2%, -5.6% | 179.2 (162.7–181.9) / +20.4%, +21.3% |
| tree in list 24x512 | 277.3 (248.8–313.6) | 258.8 (249.2–317.9) / -1.8%, -2.0% | 283.7 (251.0–319.9) / -0.2%, +2.1% | 293.9 (277.2–325.2) / +21.3%, -7.7% |
| nested arrays | 3,886 (3,472–4,152) | 3,785 (3,646–4,053) / +2.6%, -5.6% | 3,729 (3,605–4,173) / +1.9%, -5.3% | 3,805 (3,613–3,837) / +5.6%, -6.6% |
| wide host fixture variables | 14,738 (13,928–15,718) | 15,118 (14,733–15,479) / -2.9%, +9.1% | 14,855 (14,219–15,165) / -4.1%, +7.8% | 15,266 (14,953–15,298) / -1.3%, +9.3% |
| staged nested defers | 45,873 (38,956–51,778) | 46,954 (38,341–53,280) / -1.6%, +1.6% | 48,543 (46,754–52,685) / -4.4%, +19.9% | 50,820 (50,195–52,491) / -0.6%, +27.8% |
| async flat 50000 | 33.9 (29.9–37.3) | 37.4 (36.4–38.5) / +21.4%, +1.0% | 37.3 (33.5–38.5) / +20.3%, -1.2% | 36.8 (34.8–38.2) / +22.0%, +0.3% |
| wide document 8192 | 193.0 (189.6–198.3) | 193.2 (187.1–196.3) / +0.2%, -0.9% | 190.2 (174.3–197.5) / -0.1%, -2.9% | 190.8 (187.9–194.3) / +0.5%, -2.9% |

The 310 ms screen repeat used 620 ms warmup and four laps per
process. It adds the lazy footprint alternative and one-row plan
construction as a control.

| Native pipeline | Baseline ops/s (range) | Ready group | Compile fold | Lazy footprint |
| --- | ---: | ---: | ---: | ---: |
| object root sync method depth 18 | 25,704 (23,784–27,925) | 29,894 (29,610–30,226) / +15.5%, +18.0% | 26,164 (24,719–28,180) / +2.4%, +1.8% | 27,679 (23,181–28,821) / +11.9%, -0.0% |
| deep narrow 18 | 25,189 (24,675–25,644) | 24,994 (23,354–26,011) / +0.6%, -1.6% | 25,023 (24,661–25,314) / +1.3%, -1.5% | 25,106 (24,595–25,535) / +0.6%, +0.1% |
| flat 1 default properties | 144,161 (87,430–147,143) | 138,780 (90,476–142,967) / -5.0%, -0.7% | 148,321 (142,006–151,582) / +0.8%, +15.4% | 147,424 (131,446–153,670) / -1.7%, +16.5% |
| flat 50000 default properties | 372.2 (353.9–383.5) | 378.0 (359.4–382.2) / +2.3%, -1.0% | 388.4 (372.0–391.6) / +4.7%, +1.5% | 385.0 (376.5–387.9) / +3.8%, +3.1% |
| flat 50000 | 77.8 (75.8–79.8) | 77.5 (74.6–78.5) / -3.1%, +0.9% | 75.2 (69.1–78.5) / -7.0%, -0.0% | 77.4 (73.4–79.4) / -1.1%, -0.3% |
| flat 50000 metadata-free | 184.4 (179.9–188.0) | 181.7 (178.5–183.9) / -1.1%, -1.8% | 180.2 (176.6–187.5) / -2.7%, -1.7% | 177.8 (170.3–190.6) / +3.0%, -4.0% |
| wide host fixture variables | 15,153 (13,857–15,937) | 15,013 (14,609–15,569) / +1.5%, -1.7% | 15,072 (14,414–15,550) / +1.4%, -2.3% | 15,164 (14,978–15,530) / +1.7%, -0.3% |
| staged nested defers | 50,975 (47,118–51,842) | 51,020 (48,628–51,854) / -0.0%, +3.8% | 48,725 (43,962–51,387) / -6.1%, +2.7% | 51,440 (50,486–51,990) / -0.5%, +6.3% |

The ready group saved the map for chains with one queued group.
The sync method control gained 15.5% and 18.0% in the longer
bracket, while rich deep narrow 18 stayed within its ranges. The
first sweep's rich flat 50,000 loss is consistent with the profiler.
Sampled `enqueue` self time increased from 81 to 423 µs/op,
while GC pauses rose from 1.67 to 1.74 ms/op and promotion fell
from 4.15 to 4.02 MB/op. On the metadata-free list enqueue rose
from 104 to 334 µs/op while GC pauses fell from 0.94 to 0.90 ms.
V8 inlined the 403-byte baseline enqueue into array completion,
and declined the 502-byte ready group version. The 97-byte split
keeps append in that hot function and moves queue promotion out.
V8 inlines it again. The split bracket uses 570 ms warmup and four
285 ms laps.

| Native pipeline | Baseline ops/s (range) | Ready group | Split enqueue |
| --- | ---: | ---: | ---: |
| flat 50000 | 76.1 (75.0–76.9) | 76.7 (72.2–77.6) / +2.4%, -1.5% | 76.7 (73.2–79.2) / +4.6%, -2.8% |
| flat 50000 metadata-free | 180.0 (174.5–186.6) | 175.0 (165.8–181.0) / -2.3%, -2.8% | 179.4 (162.2–183.6) / +0.2%, -2.3% |
| object root sync method depth 18 | 25,146 (23,081–28,889) | 28,690 (23,984–29,638) / +2.3%, +20.2% | 26,740 (23,184–29,501) / +1.4%, +10.0% |
| deep narrow 18 | 25,398 (24,393–25,836) | 25,228 (23,831–25,818) / -1.0%, +0.9% | 25,556 (24,067–26,133) / +0.3%, +2.6% |
| staged nested defers | 51,039 (49,029–51,215) | 51,116 (48,935–53,054) / -0.2%, +1.1% | 50,629 (48,891–51,717) / -0.2%, -2.5% |
| wide host fixture variables | 15,350 (14,676–15,709) | 14,956 (13,328–15,478) / -0.4%, -3.2% | 15,373 (14,457–15,659) / +0.7%, -1.0% |

Splitting restores the hot inlining site but gives no broad native
win. Deep narrow 18 is still dominated by ordinary planning and
callback/view work. The lazy footprint's cold target improved in
both repeat orders with overlapping ranges. Its separate profile
saved 53 kB/op of total observed allocation on the 50,000-row
default list. The full operation already allocates about 4 MB/op,
and the lazy mode adds a cache state. Prefer the single compile
pass, which removes one node property and the separate walk.

The isolated compile fold ran all 78 fixtures. Its two-order
short-run losses were repeated with a 750 ms warmup and five laps
of at least 375 ms. No case repeated a separated loss. In particular,
the metadata-free list went from 182.3 (169.7–184.0) to 182.9
(171.2–184.9) ops/s. The fold can accompany a wider root boundary.

The root trials separate language behavior from the executor's
purity contract. An accessor that changes which registry
`request.resolvers` returns makes the baseline invoke a live
descendant callback returning 7. The object trial can read an
earlier undefined option and return the default value 1 instead.
The GraphQL spec does not define the reads of that JavaScript
option. A nested `then` getter that becomes callable on its second
read also distinguishes the paths. Breadth made four reads and
one subscription and returned 2, whereas the object trial made
one read, never subscribed and returned 1. The retained list
projector already follows the latter behavior on that input.

The stable-then probe returns the same function on every read,
but its getter records a change read by a sibling callback. The
breadth object path reports the sibling's original value 0. The
projected object path reads the getter before abandoning the
island and reports 1. Both paths subscribe once. The existing
list projection also reports 1. The supported purity boundary
allows classification reads to be repeated or moved. A getter
used to communicate with a sibling is outside that boundary.
Resolver and thenable calls themselves, cancellation and failure
publication retain the ordinary frontier.

The next bracket uses 650 ms warmup and four 325 ms laps.
Static object extracts the record walk so the settled root does
not repeat its thenability probe. The combined build adds the
compile fold. Both lose on the default read 50,000-row list.

| Native pipeline | Baseline ops/s (range) | Static object | Static object + compile fold |
| --- | ---: | ---: | ---: |
| object root default depth 18 | 25,024 (22,655–29,088) | 33,216 (32,126–34,205) / +26.8%, +35.4% | 33,518 (31,544–34,269) / +27.6%, +35.1% |
| object root sync method depth 18 | 25,443 (24,285–27,030) | 33,342 (31,784–33,856) / +31.7%, +30.4% | 33,768 (31,805–34,209) / +30.7%, +32.1% |
| flat 1 default properties | 141,495 (88,338–148,457) | 145,696 (140,724–150,200) / +11.0%, +0.6% | 142,251 (87,302–149,351) / +13.2%, -10.4% |
| flat 50000 default properties | 389.7 (382.2–396.7) | 366.1 (342.1–376.7) / -5.3%, -5.3% | 369.7 (360.6–373.7) / -6.8%, -3.3% |
| flat 50000 | 77.4 (75.8–78.7) | 77.4 (73.4–79.1) / -1.8%, +1.6% | 78.2 (76.1–79.7) / -0.2%, +1.2% |
| deep narrow 18 | 25,073 (24,646–25,356) | 24,575 (21,527–25,282) / -1.0%, -1.9% | 25,189 (24,355–25,603) / +0.7%, +0.5% |
| wide host fixture variables | 15,282 (14,406–15,824) | 15,021 (14,841–15,666) / -0.0%, -1.5% | 15,356 (14,808–16,043) / +3.8%, -0.4% |
| staged nested defers | 50,494 (49,296–51,517) | 50,557 (49,624–51,455) / +0.5%, +0.2% | 50,400 (48,348–51,880) / +0.5%, -0.8% |

The shared entry reuses the original hot projection loop for both
returned containers. A settled object can be inspected again at
that entry. The separate default-list CPU/GC profiles measured
350.1 ops/s baseline, 341.9 on split record projection and 360.7
on the shared entry. Allocation was 4.08, 4.07 and 4.04 MB/op and
pause time was 0.063 ms/op in all three at this precision.
The split-record profile moved 1.77 ms/op into `projectRecord`
and left 0.40 ms/op in `project`. Baseline `project` was 2.11
ms/op and the shared entry was 2.10 ms/op. The slowdown tracks
the projector change, with no corresponding growth in observed
allocation or GC pauses.

The shared-entry screen warms for 720 ms and measures four laps
of at least 360 ms in each process. It recovers the default-list
control and retains the object-root improvement.

| Native pipeline | Baseline ops/s (range) | Shared entry |
| --- | ---: | ---: |
| object root sync method depth 18 | 23,482 (22,268–26,865) | 32,907 (29,794–34,321) / +42.2%, +31.1% |
| flat 50000 default properties | 383.9 (370.5–388.3) | 384.4 (380.1–388.0) / +2.2%, -1.0% |
| flat 50000 | 76.4 (69.7–78.4) | 76.7 (73.4–79.2) / -1.5%, +7.1% |
| flat 1 default properties | 141,373 (116,132–151,052) | 139,694 (104,901–148,866) / +6.2%, -11.1% |
| nested arrays | 4,118 (4,045–4,189) | 4,092 (3,945–4,185) / -0.4%, -0.9% |
| deep narrow 18 | 24,793 (24,480–25,458) | 25,203 (24,276–25,373) / +0.7%, +0.4% |
| wide host fixture variables | 15,247 (13,544–15,629) | 15,634 (14,724–15,991) / +3.6%, +1.2% |

The exact shared-entry build ran all 78 native pipeline fixtures
with 360 ms warmup and four laps of at least 180 ms per process.
Every response hash matched.

| Native pipeline | Baseline ops/s (range) | Shared entry |
| --- | ---: | ---: |
| flat 1 | 117,461 (82,777–133,542) | 120,284 (91,586–147,560) / -5.8%, +10.6% |
| flat 10 | 102,130 (97,921–105,343) | 103,817 (93,642–105,654) / +1.8%, +0.1% |
| flat 100 | 30,275 (28,716–30,985) | 29,772 (28,134–30,705) / -0.0%, -3.8% |
| flat 1000 | 3,855 (3,712–3,965) | 3,803 (3,447–3,914) / -2.8%, -0.6% |
| flat 10000 | 390.2 (383.5–398.2) | 381.2 (360.4–392.4) / +0.0%, -5.3% |
| tree in list 1x10 | 127,569 (115,492–131,574) | 126,498 (116,909–133,368) / +0.2%, -2.6% |
| tree in list 1x100 | 45,926 (44,110–46,370) | 45,368 (43,103–46,460) / -1.5%, +0.1% |
| tree in list 6x10 | 33,040 (31,052–33,491) | 32,829 (29,962–33,417) / +2.3%, -4.5% |
| tree in list 6x100 | 6,156 (5,993–6,290) | 6,191 (5,771–6,318) / -0.1%, -0.2% |
| tree in list 18x10 | 11,975 (10,718–12,451) | 11,764 (10,480–12,183) / +6.4%, -5.7% |
| tree in list 18x100 | 2,064 (2,047–2,079) | 2,039 (1,992–2,055) / -0.7%, -2.3% |
| lazy list 1000 | 3,938 (3,796–4,091) | 4,087 (3,642–4,197) / +3.8%, +2.9% |
| deep narrow 1 | 146,652 (81,287–164,850) | 131,713 (98,722–144,969) / +2.6%, -19.6% |
| deep narrow 2 | 120,503 (109,426–124,749) | 117,845 (112,109–122,263) / -0.4%, -4.3% |
| deep narrow 3 | 95,434 (92,623–99,772) | 94,906 (91,385–96,910) / -0.2%, -1.2% |
| deep narrow 4 | 78,822 (74,557–81,947) | 79,765 (75,922–82,784) / +4.2%, +1.0% |
| deep narrow 5 | 64,215 (45,464–72,459) | 68,374 (66,505–69,320) / +11.3%, +4.1% |
| deep narrow 6 | 55,585 (46,287–62,458) | 53,275 (45,271–57,269) / -8.3%, -0.2% |
| deep narrow 7 | 54,698 (53,602–55,427) | 54,608 (51,915–55,863) / -2.4%, +1.5% |
| deep narrow 8 | 50,053 (43,855–50,990) | 48,782 (44,572–49,439) / -2.5%, -3.4% |
| deep narrow 9 | 44,876 (44,661–45,705) | 44,728 (42,960–45,771) / -0.3%, -1.5% |
| deep narrow 10 | 40,881 (39,522–42,544) | 40,585 (34,999–41,462) / -0.3%, -1.1% |
| deep narrow 11 | 37,208 (35,848–37,632) | 37,185 (34,002–37,842) / -1.1%, +2.6% |
| deep narrow 12 | 34,236 (31,842–35,892) | 35,512 (31,913–36,343) / -2.0%, +6.2% |
| deep narrow 13 | 32,894 (32,049–33,193) | 32,531 (31,014–33,445) / -3.4%, +0.5% |
| deep narrow 14 | 31,192 (30,086–31,544) | 30,849 (28,880–31,432) / -1.8%, -1.4% |
| deep narrow 15 | 27,867 (26,368–29,902) | 27,425 (24,796–29,479) / -1.7%, -1.8% |
| deep narrow 16 | 26,683 (22,604–28,119) | 26,562 (22,633–28,177) / -0.4%, -0.1% |
| deep narrow 17 | 26,225 (24,921–26,621) | 26,093 (24,580–26,715) / -2.0%, +0.4% |
| deep narrow 18 | 25,132 (24,736–25,425) | 24,840 (24,677–25,243) / -0.2%, -1.3% |
| introspection | 29,597 (28,465–30,681) | 29,626 (29,132–30,899) / -0.7%, +0.9% |
| few resolvers | 35,219 (34,229–36,949) | 35,281 (34,497–37,077) / +0.8%, +0.2% |
| many resolvers | 31,476 (30,046–33,087) | 31,308 (30,450–32,238) / -1.3%, -0.0% |
| nested arrays | 4,055 (3,920–4,131) | 4,080 (3,874–4,203) / +0.6%, +0.2% |
| catalog 12x24 | 9,606 (9,141–10,163) | 9,727 (9,120–10,190) / -0.9%, +2.5% |
| catalog 72x48 | 1,075 (966.4–1,142) | 1,110 (1,090–1,126) / +1.3%, +10.3% |
| catalog 192x1 | 1,338 (1,260–1,362) | 1,320 (1,235–1,348) / -1.0%, -1.8% |
| catalog 144x96 | 293.8 (270.2–299.7) | 291.5 (287.2–294.6) / +0.2%, -0.8% |
| catalog 768x1 | 316.8 (302.7–324.0) | 315.3 (307.3–318.3) / -1.4%, +0.1% |
| flat 50000 | 77.4 (70.5–78.9) | 78.4 (75.5–80.1) / +3.2%, -1.1% |
| deep narrow 216 | 2,295 (2,172–2,346) | 2,322 (2,248–2,361) / -0.0%, +4.0% |
| tree in list 24x512 | 325.7 (318.8–329.1) | 322.7 (318.2–325.5) / -1.4%, +0.1% |
| fragment fan-out 128 | 2,483 (2,385–2,591) | 2,508 (2,424–2,559) / -0.8%, +2.1% |
| fragment fan-out 1024 | 285.9 (270.2–293.3) | 294.5 (286.5–297.4) / +1.6%, +7.6% |
| wide document 1024 | 1,379 (1,254–1,638) | 1,488 (1,346–1,662) / +6.7%, +5.3% |
| wide document 8192 | 143.3 (141.2–148.0) | 143.5 (138.3–148.1) / +0.5%, -0.8% |
| flat 1 default properties | 122,678 (105,651–148,364) | 112,612 (103,873–125,704) / +1.5%, -23.4% |
| flat 10 default properties | 131,133 (122,960–139,649) | 135,971 (124,222–140,721) / +3.6%, +1.6% |
| flat 100 default properties | 78,201 (61,308–88,292) | 65,973 (61,991–74,777) / -13.1%, -18.8% |
| flat 1000 default properties | 16,895 (16,759–17,665) | 17,034 (16,866–17,286) / +2.0%, -0.9% |
| flat 10000 default properties | 1,875 (1,863–1,896) | 1,865 (1,775–1,923) / -0.2%, -1.4% |
| flat 50000 default properties | 379.9 (367.3–390.8) | 389.4 (385.1–396.6) / +1.1%, +3.5% |
| tree in list 24x512 default properties | 1,631 (1,600–1,658) | 1,574 (1,506–1,605) / -4.2%, -2.8% |
| flat 50000 metadata-free | 185.2 (179.9–187.7) | 178.6 (176.0–185.8) / -1.5%, -4.4% |
| async flat 10000 | 220.0 (215.9–223.6) | 220.0 (189.8–227.9) / -0.2%, -3.5% |
| async flat 50000 | 37.1 (35.8–38.1) | 37.2 (33.5–37.5) / -0.9%, +0.8% |
| mixed flat 10000 | 280.8 (265.5–287.2) | 282.4 (257.7–287.3) / +0.4%, +0.4% |
| async tree 24x512 | 210.2 (197.5–212.4) | 205.9 (196.8–211.7) / -1.8%, -1.9% |
| batch flat 1 | 122,667 (114,511–125,098) | 123,431 (109,843–128,335) / +3.0%, +0.8% |
| batch flat 1000 | 4,589 (4,492–4,677) | 4,527 (4,150–4,683) / +0.5%, -3.3% |
| batch flat 50000 | 84.6 (76.2–89.9) | 80.4 (76.8–83.1) / -0.5%, -7.8% |
| batch tree in list 18x100 | 1,982 (1,937–1,992) | 1,975 (1,966–1,995) / -0.1%, -0.7% |
| batch tree in list 24x512 | 276.0 (272.9–279.1) | 271.5 (238.6–275.5) / -2.5%, -1.3% |
| wide host fixture hello | 223,220 (194,389–235,921) | 227,703 (201,225–245,244) / +6.1%, -3.1% |
| wide host fixture wide | 16,793 (16,607–17,196) | 16,523 (16,173–16,872) / -1.0%, -1.9% |
| wide host fixture variables | 14,835 (14,438–15,260) | 15,063 (12,369–15,443) / +1.4%, +0.7% |
| wide host fixture multi-root | 62,299 (61,154–66,877) | 62,036 (60,109–63,688) / -1.8%, +0.3% |
| wide host fixture wide-arguments | 3,007 (2,726–3,111) | 3,015 (2,719–3,139) / -2.2%, +0.2% |
| wide host fixture mixed-192 | 1,045 (1,008–1,075) | 1,046 (974.6–1,101) / +1.7%, -0.1% |
| wide host fixture literal-arguments | 2,223 (2,183–2,269) | 2,212 (2,082–2,255) / -1.3%, -0.1% |
| wide host fixture aliased | 16,434 (14,877–16,659) | 16,338 (16,116–16,812) / -0.9%, +0.8% |
| staged nested defers | 49,494 (48,666–51,640) | 49,878 (44,911–52,107) / -0.5%, +0.8% |
| staged overlapping defer | 61,319 (55,531–64,689) | 63,018 (42,067–68,228) / +5.3%, -6.0% |
| staged wide streams | 6,399 (5,749–6,651) | 6,380 (5,320–6,647) / -4.3%, -1.5% |
| staged sync stream | 9,748 (8,790–10,196) | 9,941 (9,336–10,235) / +3.6%, -1.2% |
| staged object stream | 15,072 (14,109–15,518) | 14,771 (14,125–15,331) / -2.3%, -2.7% |
| staged async stream | 8,483 (7,917–8,561) | 8,413 (7,922–8,551) / +1.7%, -1.8% |
| custom scalar 10000 | 1,137 (1,119–1,152) | 1,134 (1,095–1,165) / -1.4%, +1.1% |

Suspect controls ran five laps of at least 375 ms per process,
after 750 ms warmup.

| Native pipeline | Baseline ops/s (range) | Shared entry |
| --- | ---: | ---: |
| async tree 24x512 | 206.4 (202.4–209.5) | 203.7 (198.7–207.6) / -1.1%, -1.5% |
| batch flat 50000 | 85.8 (83.9–87.5) | 85.0 (78.2–86.9) / -3.4%, +0.3% |
| batch tree in list 24x512 | 277.7 (270.5–279.1) | 274.8 (270.8–277.2) / -1.0%, -0.8% |
| deep narrow 15 | 28,824 (22,948–29,886) | 28,810 (24,764–30,102) / +0.3%, +10.9% |
| deep narrow 18 | 24,939 (22,879–25,594) | 25,099 (23,625–25,710) / -2.2%, +1.9% |
| deep narrow 8 | 49,355 (45,958–49,900) | 48,631 (47,382–50,681) / -0.4%, +1.5% |
| flat 100 default properties | 77,862 (53,569–81,524) | 77,714 (60,611–80,076) / +0.9%, -0.5% |
| flat 50000 default properties | 394.2 (385.3–398.3) | 387.1 (372.9–390.4) / -2.7%, +0.3% |
| flat 50000 metadata-free | 185.0 (182.5–188.8) | 180.6 (167.5–185.5) / -0.7%, -2.3% |
| staged object stream | 14,993 (14,764–15,626) | 14,676 (12,647–15,705) / +1.2%, -5.2% |
| tree in list 18x100 | 2,056 (1,988–2,074) | 2,049 (1,949–2,066) / -1.4%, +0.8% |
| tree in list 24x512 default properties | 1,580 (1,555–1,628) | 1,568 (1,532–1,603) / -2.5%, -0.0% |
| wide host fixture variables | 14,167 (12,103–16,011) | 15,785 (14,170–16,198) / +23.6%, +0.9% |

The longer repeats show overlapping ranges on the default tree,
metadata-free list and other suspects. The shared entry removes
five production source lines across the engine and compiler while
extending the supported object-root case. Keep it under the native
gate, with the same frontier for observable work.

### Wide HTTP with a request abort signal

The [scoreboard](#current-performance-scoreboard) compares two HTTP
stacks and separately includes native execution inside the shim's
Mercurius installation. The latter originally replaced the shim's
executor with a live `plainResolvers` table and omitted a signal.
The Fastify native route supplied a signal through the Node adapter.
The shim supplied its prepared resolver binding so the default
descendants could project depth-first. Neither comparison held
resolver admission and signal presence constant.

The follow-up isolates these inputs on the `cb9d23f` baseline.
In the same packed Mercurius route, an unused shared signal
moved wide from 8,054 (8,021–8,087) to 6,765 (6,733–6,797)
req/s. Wide with variables moved from 8,009 (8,008–8,009) to
6,650 (6,571–6,729). The shared signal excludes controller
creation as the explanation. In-process, with a validated wide
document, that signal moved native plain execution from 47.8
(47.6–50.2) to 70.3 (69.8–71.8) µs/op. The signal disabled
the property column's position-free prefix.

Changing only the prepared marker on a native ordinary resolver
table in Mercurius moved wide from 7,176 (7,152–7,200) to
8,571 (8,560–8,582) req/s. The packed shim measured 8,460
(8,432–8,488). The native prepared path selects the same pure
descendant projection. In-process, native prepared was 43.5
(42.6–45.2) µs/op and native prepared with the shared signal was
43.5 (42.1–43.9). The measured signal cost came from the breadth
fast-path guard.

The removal admits position-free property completion with a
signal and omits the post-read probes for a getter aborting the
request. Default value inspection follows the existing purity
boundary. Cancellation while a parent is pending still prevents
the next wave from reading its fields. Error invalidation between
items of an active column retains its liveness check. The Node
adapter still installs its request abort signal. The same-host
control still injects its shared signal throughout.

Node 22.23.5 on Apple M3 Ultra. Each arm uses a fresh
process, run serially in both orders. Packed HTTP workers warm
for two seconds and measure four, with 64 connections for wide,
variables and hello and four for the large and staged controls.
Cells show the median and both worker extrema. The HTTP client
records every eighth successful response at 64 connections and
every response at four. In-process checks warm for 500 ms and
run three 450 ms laps per process. They return the result without
JSON encoding. Every fixture checks authored response bytes, or
normalized staged data and both patches, before and after timing.

| Hot HTTP workload | Base req/s (range) | Candidate req/s (range) | Paired change | Base p99 ms (range) | Candidate p99 ms (range) |
| --- | ---: | ---: | ---: | ---: | ---: |
| Wide · Native Fastify | 6,412 (6,404–6,420) | 7,636 (7,608–7,663) | +19.7%, +18.5% | 19.519 (19.471–19.567) | 16.431 (16.335–16.527) |
| Wide · Native in Mercurius with signal | 6,776 (6,766–6,787) | 8,136 (8,086–8,186) | +19.5%, +20.6% | 18.495 (18.447–18.543) | 10.507 (8.407–12.607) |
| Variables · Native Fastify | 6,403 (6,391–6,415) | 7,568 (7,556–7,581) | +18.6%, +17.8% | 19.575 (19.551–19.599) | 16.583 (16.575–16.591) |
| Variables · Native in Mercurius with signal | 6,679 (6,627–6,731) | 7,992 (7,988–7,995) | +18.7%, +20.6% | 18.799 (18.671–18.927) | 14.411 (13.239–15.583) |
| Hello · Native Fastify | 42,076 (42,064–42,088) | 41,848 (41,688–42,008) | -0.1%, -1.0% | 2.959 (2.959–2.959) | 2.971 (2.965–2.977) |
| Wide · Packed shim | 8,469 (8,448–8,490) | 8,477 (8,468–8,486) | -0.0%, +0.2% | 14.835 (14.775–14.895) | 14.887 (14.767–15.007) |
| Flat 50,000 defaults · Native Fastify | 184.4 (183.8–185.0) | 185.0 (181.0–189.0) | -2.2%, +2.9% | 35.071 (34.527–35.615) | 35.391 (33.087–37.695) |
| Flat 50,000 callbacks · Native Fastify | 61.1 (60.5–61.8) | 59.4 (59.0–59.8) | -1.2%, -4.5% | 135.487 (135.295–135.679) | 146.111 (145.791–146.431) |
| Nested defer · Native Fastify | 14,718 (14,556–14,880) | 14,939 (14,922–14,956) | +0.5%, +2.5% | 0.517 (0.484–0.550) | 0.517 (0.504–0.530) |

| In-process workload | Base µs/op (range) | Candidate µs/op (range) |
| --- | ---: | ---: |
| wide, plain | 48.274 (47.342–52.532) | 49.265 (47.939–52.668) |
| wide, plain with signal | 70.977 (69.388–73.036) | 47.629 (46.988–48.330) |
| variables, plain | 48.630 (48.023–49.373) | 48.459 (46.813–49.850) |
| variables, plain with signal | 70.663 (70.229–71.834) | 47.357 (47.278–48.429) |

The wide and variables gains reproduced in both orders. The packed
shim already bypassed the guard on these queries and held steady.
A longer repeat of the full-info callback control (three seconds
warmup, seven measured) overlapped the baseline in throughput and p99.
The cold wide control used a distinct operation name for each request
and matched the same response hash across builds and hosts.

| Follow-up HTTP control | Base req/s (range) | Candidate req/s (range) | Paired change | Base p99 ms (range) | Candidate p99 ms (range) |
| --- | ---: | ---: | ---: | ---: | ---: |
| Cold wide · Native Fastify | 5,859 (5,816–5,902) | 6,856 (6,840–6,872) | +18.2%, +15.9% | 21.199 (21.135–21.263) | 18.175 (18.127–18.223) |
| Cold wide · Native in Mercurius with signal | 5,772 (5,767–5,777) | 6,707 (6,703–6,710) | +16.4%, +16.0% | 21.679 (21.551–21.807) | 18.647 (18.591–18.703) |
| Hot flat 50,000 callbacks · Native Fastify, longer run | 61.1 (60.0–62.2) | 61.2 (60.6–61.7) | −0.7%, +1.0% | 123.967 (116.223–131.711) | 122.527 (121.151–123.903) |

### Post-run-132 baseline

Revision `b787562`, Node 22.23.5 on Apple M3 Ultra. This baseline
precedes the incremental delivery changes. Each arm uses a fresh
worker, validated result hashes, and both serial orders. The
standing shim runs and supplemental native and JIT pairs ran
serially. Direct rates are operations/s over three 330 ms laps
per worker and six laps per pair of orders, after 500 ms warmup. The HTTP cells report requests/s
with observed worker ranges and p99 ranges in milliseconds.
Workers used two seconds of warmup and four measured seconds,
with 64 connections for hello, wide and variables and four for
larger workloads. Cold HTTP requests use unique source texts,
so Mercurius with JIT enabled does not compile a cold miss.
Direct JIT cold includes compilation. The compile-only row
measures that work independently. Shim on packed Mercurius
has no legacy incremental entry point, and JIT has no staged
delivery case here.

The run 132 minimum of 1.190× came from one packed hot callback
tree pair. Its shim rates were 386 and 291.25 requests/s against
231.25 and 244.75 for stock. On the same runtime sources here,
the shim reaches 339.0–341.75 against 206.75–208.50, a ratio of
1.639× in both orders. The lowest current pair is 1.346× on
packed hot hello (58.64–59.34k shim versus 43.55–43.85k stock).
All 30 rows pass. The old low tree worker did not reproduce
and does not isolate a runtime regression.

#### Direct execution

| Fixture | Native | Shim | GraphQL.js 17.1 | graphql-jit |
| --- | ---: | ---: | ---: | ---: |
| Hello · hot | 10,416,044 (10,126,506–10,732,438) | 5,102,755 (4,904,187–5,363,666) | 253,534 (250,107–253,845) | 12,962,406 (12,784,591–13,082,562) |
| Hello · cold | 169,523 (164,948–178,010) | 87,924 (85,491–88,673) | 19,735 (19,429–20,062) | 14,782 (14,296–14,984) |
| Wide · hot | 21,068 (20,612–21,611) | 22,926 (21,243–23,843) | 4,997 (4,829–5,095) | 28,031 (27,661–28,537) |
| Wide · cold | 16,147 (15,541–17,776) | 15,856 (15,533–16,043) | 3,691 (3,623–3,775) | 6,012 (5,750–6,181) |
| Wide with variables · hot | 20,322 (20,159–20,605) | 23,420 (23,006–23,656) | 4,950 (4,750–5,007) | 26,533 (26,303–26,942) |
| Wide with variables · cold | 14,432 (14,072–14,894) | 14,196 (13,966–14,551) | 3,544 (3,489–3,648) | 5,367 (5,250–5,640) |
| Flat 50,000 defaults · hot | 301.0 (295.0–324.0) | 336.7 (330.2–341.4) | 67.1 (63.8–67.8) | 356.5 (351.8–364.5) |
| Flat 50,000 defaults · cold | 299.8 (281.3–313.4) | 343.3 (334.8–351.0) | 61.4 (53.9–70.4) | 292.1 (277.8–310.3) |
| Flat 50,000 callbacks · hot | 132.0 (128.3–138.4) | 111.6 (108.2–113.6) | 67.0 (61.0–73.6) | 185.3 (173.8–197.8) |
| Flat 50,000 callbacks · cold | 125.0 (122.2–128.5) | 107.6 (104.5–110.7) | 68.5 (67.7–68.9) | 149.2 (146.1–153.6) |
| Tree in list 24×512 · hot | 819.4 (816.0–821.1) | 489.3 (487.3–493.7) | 298.0 (286.0–305.0) | 661.0 (648.2–672.4) |
| Tree in list 24×512 · cold | 775.4 (760.4–782.1) | 459.5 (449.4–466.4) | 285.0 (275.4–291.7) | 175.4 (134.8–322.6) |
| Custom scalar 10,000 · hot | 922.1 (882.9–974.9) | 592.0 (487.7–645.3) | 326.0 (300.3–353.7) | 967.2 (924.0–989.7) |
| Custom scalar 10,000 · cold | 921.9 (885.2–958.8) | 542.0 (512.8–607.0) | 343.0 (288.9–348.2) | 739.8 (724.0–770.0) |
| Nested defer · hot | 95,445 (94,931–96,831) | 112,144 (110,645–112,772) | 68,493 (66,580–69,125) | — |
| Nested defer · cold | 39,259 (37,571–40,460) | 36,583 (36,077–37,102) | 13,340 (12,767–13,571) | — |

#### HTTP

| Fixture | Native Fastify | Mercurius shim | Mercurius stock | Mercurius stock, JIT enabled |
| --- | ---: | ---: | ---: | ---: |
| Hello · hot | 43,864 (43,704–44,024) / 2.757–2.797 | 58,992 (58,640–59,344) / 2.083–2.099 | 43,700 (43,552–43,848) / 2.811–2.877 | 71,328 (70,992–71,664) / 1.648–1.667 |
| Hello · cold | 31,330 (31,216–31,444) / 3.857–3.867 | 26,896 (26,796–26,996) / 5.139–5.151 | 11,328 (11,286–11,370) / 6.063–9.623 | 11,761 (11,730–11,792) / 9.111–9.135 |
| Wide · hot | 7,664 (7,540–7,789) / 16.095–16.687 | 8,533 (8,524–8,542) / 11.791–14.367 | 3,024 (3,004–3,044) / 40.735–41.151 | 9,485 (9,318–9,652) / 12.951–13.279 |
| Wide · cold | 6,952 (6,940–6,965) / 18.047–18.111 | 6,808 (6,786–6,829) / 18.671–18.815 | 2,392 (2,294–2,488) / 49.055–54.175 | 2,128 (2,124–2,132) / 58.239–58.751 |
| Wide with variables · hot | 7,889 (7,833–7,945) / 15.959–16.039 | 8,428 (8,416–8,440) / 14.871–14.943 | 2,995 (2,946–3,045) / 40.831–41.759 | 9,338 (9,164–9,512) / 7.387–13.567 |
| Wide with variables · cold | 6,640 (6,616–6,665) / 18.703–19.119 | 5,928 (5,883–5,972) / 24.927–33.215 | 2,353 (2,338–2,368) / 51.423–55.199 | 2,056 (2,053–2,059) / 60.543–60.927 |
| Flat 50,000 defaults · hot | 149.6 (148.5–150.8) / 47.775–47.967 | 146.6 (143.8–149.5) / 50.815–55.935 | 41.4 (41.2–41.5) / 175.231–187.903 | 160.4 (160.2–160.5) / 49.599–50.207 |
| Flat 50,000 defaults · cold | 152.6 (152.5–152.8) / 47.679–57.727 | 150.4 (142.5–158.2) / 52.223–56.511 | 46.0 (45.2–46.8) / 159.487–166.399 | 37.1 (37.0–37.2) / 197.631–262.911 |
| Flat 50,000 callbacks · hot | 81.5 (78.8–84.2) / 110.143–141.567 | 66.4 (63.0–69.8) / 107.071–174.847 | 41.2 (41.0–41.5) / 188.799–210.431 | 110.5 (102.0–119.0) / 67.647–95.999 |
| Flat 50,000 callbacks · cold | 76.6 (75.5–77.8) / 117.247–126.911 | 61.6 (61.5–61.8) / 145.023–148.479 | 41.1 (40.8–41.5) / 212.607–215.551 | 37.0 (36.8–37.2) / 281.343–287.743 |
| Tree in list 24×512 · hot | 527.6 (524.8–530.5) / 12.791–12.895 | 340.4 (339.0–341.8) / 18.575–18.767 | 207.6 (206.8–208.5) / 34.623–34.879 | 410.6 (406.5–414.8) / 16.351–17.407 |
| Tree in list 24×512 · cold | 486.8 (485.2–488.2) / 14.031–14.399 | 312.4 (310.0–314.8) / 20.063–21.999 | 187.4 (183.0–191.8) / 37.727–40.095 | 185.4 (183.2–187.5) / 38.271–38.623 |
| Custom scalar 10,000 · hot | 578.6 (561.8–595.5) / 11.183–11.999 | 431.0 (428.0–434.0) / 14.815–15.159 | 208.8 (207.5–210.0) / 40.479–41.023 | 519.4 (512.8–526.0) / 13.655–13.887 |
| Custom scalar 10,000 · cold | 563.6 (547.5–579.8) / 11.479–11.823 | 390.6 (379.0–402.2) / 17.743–18.975 | 196.1 (195.8–196.5) / 43.583–44.191 | 193.0 (186.2–199.8) / 43.359–46.175 |
| Nested defer · hot | 14,635 (14,626–14,644) / 0.564–0.570 | — | 18,212 (18,100–18,324) / 1.163–1.167 | — |
| Nested defer · cold | 11,677 (11,646–11,708) / 0.965–0.981 | — | 7,461 (7,392–7,530) / 1.451–1.462 | — |

#### JIT compilation only

| Fixture | Compilations/s (range) |
| --- | ---: |
| Hello | 94,942 (94,435–95,580) |
| Wide | 20,476 (20,307–20,714) |
| Wide with variables | 18,716 (18,594–18,826) |
| Flat 50,000 defaults | 41,356 (40,347–41,606) |
| Flat 50,000 callbacks | 30,555 (29,026–32,208) |
| Tree in list 24×512 | 2,727 (2,688–2,750) |
| Custom scalar 10,000 | 35,179 (34,856–35,266) |

### Modern incremental payload costs

The six [staged workloads](../bench/incremental-workloads.ts) were replayed
on the post-run-132 baseline with prepared documents and schemas. Native
used ESM, and the parser-owned shim used CJS. Each worker ran three
300 ms laps, with two serial orders and fresh processes. The direct
measurements exclude JSON and transport. Initial time ends at the first
result. Subsequent time divides the remaining drain, including the final
iterator read, by the number of later payloads. The two gqqql consumers
matched complete payload hashes. GraphQL.js 17.1 matched the reassembled
data hashes with its own grouping.

The encoding columns replay the already published native frames. JSON
includes the response paths and IDs. The labeled control adds a synthetic
label to each pending entry. The UTF-8 column also encodes the JSON.
SSE and multipart include their framing and encoder pulls.

| Workload | Payloads / patches / announcements / completions / path segments | Native initial / subsequent µs | Shim initial / subsequent µs | Native JSON / labeled JSON / UTF-8 µs | Native SSE / multipart µs |
| --- | ---: | ---: | ---: | ---: | ---: |
| Nested defer | 3 / 2 / 2 / 2 / 2 | 2.37 / 3.73 | 2.89 / 4.01 | 0.871 / 0.943 / 1.090 | 2.26 / 2.46 |
| Overlapping defer | 1 / 0 / 0 / 0 / 0 | 5.60 / — | 6.15 / — | 0.312 / 0.314 / 0.459 | 2.79 / 3.01 |
| Wide streams | 121 / 96 / 24 / 24 / 168 | 14.00 / 1.27 | 14.23 / 1.30 | 0.218 / 0.222 / 0.379 | 0.87 / 1.00 |
| Sync stream | 129 / 127 / 1 / 1 / 129 | 3.28 / 0.79 | 3.70 / 0.84 | 0.195 / 0.198 / 0.355 | 0.86 / 0.96 |
| Object stream with defer | 49 / 47 / 25 / 25 / 97 | 4.05 / 1.19 | 4.77 / 1.24 | 0.476 / 0.507 / 0.661 | 1.23 / 1.32 |
| Async stream | 129 / 127 / 1 / 1 / 129 | 4.37 / 0.94 | 5.03 / 1.00 | 0.195 / 0.202 / 0.362 | 0.88 / 0.98 |

GraphQL.js 17.1 emitted two payloads for nested defer, overlapping
defer and wide streams, three for sync and object streams, and 66
for the async stream. Its respective later-payload times were
12.70, 7.00, 106.78, 23.56, 31.94 and 3.00 µs. The wide-stream
second payload carries 24 stream patches. gqqql publishes one
item per patch and schedules pulls on demand, so per-operation and
per-payload ratios describe different amounts of work.

Separate 1.8-second inspector profiles sampled the direct drain. For
nested defer, normal close spent 21.4% of native self samples in
`DOMException` construction (21.0% for the shim). Leaf-list completion
accounted for 12.5% and merging and collecting fields for another 14.3%
native. Overlapping defer completed inline and spent 71.1% of native
samples and 68.2% of shim samples constructing the normal close reason.
The close preserves resolver-visible signal identity, state and reason.

On wide streams, the next-payload function, including the inlined scan
of live work, took 42.9% of native and 40.3% of shim self samples.
Advancing the stream took a further 6.3% and 5.9%. For a single sync
stream those shares were 15.8% and 15.4% for next-payload and 10.7% and
11.1% for advance. Engine construction took about 6% for both engines.
The object stream schedules additional deferred work and therefore
publishes 25 announcements. Next-payload accounted for 11.8% of native
and 11.2% of shim samples. For the async stream, the source generator
took 6.2% and 5.9%, on top of 13.6% and 13.1% in next-payload. Its
later frames took about 0.15–0.16 µs more than the matching sync frames.
Formatting labels and paths and encoding JSON cost separately from
these execution samples.

#### Skip scans between announcements and invalidations

The [scheduler](0010-incremental-delivery.guide.md#execution-and-validation-decisions)
now checks for new work or explicit path invalidation before scanning the
ledger. It
allocates a pending array only when it publishes an announcement. There
are still 121 wide stream payloads and byte-identical results in both
arms. The measurements below are a separate, serial mirrored screen
with three 300 ms laps per fresh worker.

| Workload | Native before → after ops/s (ranges) | Shim before → after ops/s (ranges) | Native subsequent µs | Shim subsequent µs |
| --- | ---: | ---: | ---: | ---: |
| Nested defer | 101,957 (101,339–103,165) → 101,933 (100,440–104,354) | 94,657 (93,651–95,862) → 96,233 (95,609–97,944) | 3.70 → 3.72 | 3.88 → 3.73 |
| Overlapping defer | 186,217 (184,278–189,782) → 186,948 (182,227–188,137) | 175,628 (174,041–177,200) → 172,831 (171,145–175,659) | — | — |
| Wide streams | 6,431 (6,348–6,670) → 9,649 (9,394–9,917) | 6,166 (6,030–6,249) → 9,332 (9,045–9,373) | 1.19 → 0.76 | 1.23 → 0.78 |
| Sync stream | 10,038 (9,756–10,339) → 10,602 (10,468–10,960) | 9,564 (9,365–9,754) → 9,826 (9,595–10,145) | 0.75 → 0.71 | 0.79 → 0.77 |
| Object stream with defer | 16,627 (16,012–17,361) → 17,773 (16,704–18,905) | 15,128 (15,047–15,556) → 15,350 (15,109–15,614) | 1.17 → 1.09 | 1.28 → 1.26 |
| Async stream | 7,759 (7,579–7,935) → 7,982 (7,792–8,063) | 7,493 (7,080–7,888) → 7,374 (7,159–7,519) | 0.97 → 0.94 | 1.00 → 1.01 |

The short async shim screen gave overlapping ranges. In the longer
four-lap, 550 ms repeat the scan change improved async stream by 4.6% and
5.2% in the two shim orders and 11.7% and 4.4% in native. Overlapping
defer moved +0.2% and −1.0% in the shim and +1.6% and −2.7% in native,
with no repeatable loss. The larger alternative also specialized the
construction of a single stream patch. It took wide native to 10,044
ops/s (9,847–10,250), but it put overlapping defer shim throughput at
172,196 (169,449–172,641) against 175,628 (174,041–177,200). The
longer overlapping-defer repeat remained −1.9% and −1.5%, and the
async shim improvement moved from +5.3% in one order to +0.4% in
the other. The smaller scan change is retained.

In the follow-up wide-stream profile, next-payload self share fell
from 42.9% to 15.2% in native and 40.3% to 15.0% in the shim.

#### Native execution controls

The 78-fixture native parse, validate and execute sweep compared only
the baseline and revised execution bundles. Each fixture ran in fresh
processes in both orders, with 360 ms warmup and four 180 ms laps per
worker. Staged cases drained every payload. All 78 response hashes
matched across builds.

| Staged fixture | Baseline ops/s (range) | Scan change ops/s (range) | Paired median changes |
| --- | ---: | ---: | ---: |
| Nested defer | 40,918 (37,008–43,763) | 41,386 (37,124–44,304) | +1.3%, +2.2% |
| Overlapping defer | 52,776 (51,985–56,608) | 53,453 (50,931–59,676) | −0.5%, +2.0% |
| Wide streams | 5,638 (5,391–5,857) | 8,359 (7,773–8,442) | +46.7%, +48.5% |
| Sync stream | 8,508 (7,877–8,676) | 8,571 (7,962–8,786) | +2.0%, −0.6% |
| Object stream with defer | 12,737 (12,441–13,083) | 12,947 (12,791–13,286) | +2.0%, +0.8% |
| Async stream | 7,197 (6,568–7,277) | 7,390 (6,766–7,563) | +4.0%, +2.0% |

Catalog 768×1 and the multi-root control triggered retests after both
short-worker medians fell by more than 2%. With 750 ms warmup and
five 375 ms laps per worker, catalog moved from 268.7 ops/s
(265.5–271.3) to 272.5 (266.5–279.5), up 2.5% and 0.2% in the
two orders. Multi-root moved from 52,590 (51,738–54,106) to
52,735 (51,392–54,750), up 0.7% and down 1.0%. Neither slowdown
reproduced.

#### Clean-checkout shim scoreboard

The first final scoreboard passed 29 of 30 rows, including all packed
HTTP rows. The cold direct 50,000-callback shim worker measured 82.5
ops/s in one order and 48.0 in the other, against 55.3 and 56.5 for
stock. Another benchmark process was active on the host. Longer laps
in separate checkouts cleared stock but still showed a baseline-to-
candidate difference. With only the execution bundle swapped in the
same checkout, the baseline medians were 96.2 and 90.0 ops/s and the
candidate medians were 98.5 and 94.3. Their pooled ranges were
86.7–99.9 and 91.4–101.4. All payload hashes matched.

The second full scoreboard on `c861c6f` ran with 1 s warmup and five
500 ms direct laps per worker, with the baseline HTTP setup. All 30
rows cleared both orders. The lowest pair was 1.284× on packed hot
hello, with 54,720–62,368 shim requests/s against 42,632–45,896 for
stock. The shim p99 was 1.872–2.081 ms against 2.603–2.691 ms.
Cold direct 50,000 callbacks cleared stock at 1.573× and 1.494×.
Nested defer reached 91,893 ops/s hot (89,363–93,950) and 29,138 cold
(28,686–29,357) in the shim. Stock reached 54,715 (53,701–55,928)
and 10,971 (10,780–11,022), respectively.

#### Legacy multipart assessment

The native runner's existing multipart response carries modern payloads.
Stock Mercurius selects GraphQL.js 17.1's legacy incremental executor.
In a direct nested-defer spot comparison, both GraphQL.js modes
published two payloads and reconstructed identical data. Legacy
measured 54,898 ops/s (54,359–55,819), with 5.78 µs to initial and
12.24 µs per later frame. Modern measured 53,441 ops/s, with 6.02 µs
initial and 12.70 µs per later frame. Replaying the captured frames
through the multipart encoder cost 2.945 µs per legacy frame and
2.974 µs per modern frame. For the larger async stream, legacy put
192 path segments on the wire against two in the modern mode, raising
JSON time from 0.171 to 0.218 µs per frame.

The [packed nested-defer measurements](#post-run-132-baseline) compare
the existing native modern route with stock Mercurius's legacy route.
They include different host paths and payload grouping. The direct
comparison leaves no large encoding cost to remove. If a consumer
needs the old route, the compatibility entry would be named
`legacyExecuteIncrementally` in the shim. It would translate modern
pending IDs and relative patch paths to the legacy absolute paths
while preserving cancellation and publication order. No new API is
needed for the current native runner.

### Isolated compact native resolver view sweep

The [inherited resolver view](0009-execution.guide.md#per-object-resolver-info)
at `8297b1e` was tested independently of the HTTP runner changes
against `ffb9bb8`. The existing 78-fixture native sweep uses a fresh
document for each parse, validate and execute operation. Staged cases
drain their payloads. Only the execution ESM bundle changes between
arms. Each fixture and arm uses a fresh Node 22.23.5 process on Apple
M3 Ultra. Workers ran serially in both orders after 360 ms warmup,
with four 180 ms laps. All 78 fixtures matched response hashes.

The callback tree moved from 321.0 (318.2–323.8) to 902.9
(851.2–916.6) ops/s. The ordinary flat 50,000 list moved from
76.6 (74.1–81.2) to 130.7 (124.6–138.8). Its async variant moved
from 37.0 (35.2–37.8) to 52.2 (50.2–52.9). Three controls flagged
in the short sweep. Their follow-ups, and three adjacent controls,
ran five 375 ms laps after 750 ms warmup in each order.

| Repeat | Baseline ops/s (range) | Compact view ops/s (range) | Paired changes |
| --- | ---: | ---: | ---: |
| flat 100 default properties | 80,119.4 (63,129.2–83,214.6) | 79,279.4 (63,652.5–82,049.4) | -3.1%, +0.9% |
| wide host fixture hello | 217,649.7 (158,545.5–238,658.6) | 223,557.9 (197,989.2–225,760.1) | -0.7%, +6.8% |
| custom scalar 10000 | 1,143.8 (1,046.4–1,176.4) | 1,148.7 (1,103.1–1,175.6) | +4.3%, -3.4% |
| wide host fixture wide | 18,238.4 (16,533.8–18,863.1) | 18,838.3 (17,984.9–19,340.7) | +3.6%, +1.6% |
| wide host fixture variables | 16,516.2 (15,771.6–17,488.9) | 16,683.8 (15,958.2–17,526.6) | +1.5%, +1.7% |
| flat 1000 default properties | 16,918.4 (16,457.2–17,563.3) | 17,305.9 (16,451.2–17,689.6) | +2.1%, +2.5% |

The short-run losses did not repeat in both orders, and each
flagged control's repeat ranges overlap. The native sweep found no
repeatable loss beyond the two-percent investigation threshold.

### Same-host Fastify and Mercurius request paths

With the compact executor and the runner upload and Accept candidate,
hot hello served 50.7k requests/s through the raw Fastify route
and 60.8k through native execution inside Mercurius. The raw route
hijacks the reply, collects and decodes its own request body, handles
disconnects and writes directly to Node. Mercurius uses Fastify's
event-driven body parser, own cache and context hooks, followed by
`reply.send` and its compiled response serializer. In the matched
hello profiles, the raw route spent 20.4% of non-idle self-sample
time in socket `writev`, 2.8% in runner parameter handling and 1.4%
in URL construction. Mercurius spent 14.2% in `writev`, 5.8% in
secure JSON parsing, and 2.5% each in cache lookup and context hooks.
This is a request and reply path difference on the same Fastify
host. Native resolver work on the tiny query is already negligible.

For hot wide the two rates were within 1.5% in the HTTP matrix,
with serialization at 29.6% of raw-route self-sample time versus
24.8% in Mercurius's serializer. At 16 connections, wide p99
overlapped (3.597–3.607 versus 3.595–3.653 ms), and wide with
variables switched p99 order between runs. The larger p99 spread
at 64 connections did not isolate a runner stage. Hot callback
list and tree throughput reversed in the profiled repeat (96.8
versus 94.0 and 577 versus 570 requests/s). Cold callback runs
already led on rate in the matrix and switched p99 order. Their
profiles were dominated by execution, serialization and GC.

The separate pair using the same native runner on bare Node
and Fastify isolates host cost. Bare Node served hot hello at
62.6k versus 50.8k requests/s, with p99 1.972–1.992 versus
2.431–2.445 ms. The same host substitution moved hot wide from
8.44k to 8.62k requests/s. The executor, runner and response
bytes matched across hosts.

### Direct Node runner candidate recheck

The two runner changes from `f8c56be` were built against `458156d`,
with lower packages held fixed. The public benawad/node-graphql-benchmarks
POST comparison at `3e6ac85` used 100 connections, pipelining five and
60 seconds each for warmup and measurement. It measured +2.7% and
+4.3% throughput with baseline p99 39–53 ms and candidate p99 39 ms
in both orders. The requests omitted Accept, so the gain is evidence
for the upload collector.

The GET repeat reused the [loopback request driver](../bench/node-http.mjs)
with one keep-alive connection, a Fastify raw route as a second host,
2.2 seconds warmup and four 2.2-second laps per worker on Node 22.23.5
on Apple M3 Ultra. Fresh worker pairs alternated order. The original
modern JSON GET used the existing exact modern media route. The
legacy JSON GET exercised the proposed shortcut. All response hashes
matched.

| GET host and Accept | Pairs | Baseline ops/s (range) | Candidate ops/s (range) | Baseline p99 µs (range) | Candidate p99 µs (range) |
| --- | ---: | ---: | ---: | ---: | ---: |
| Bare Node, modern | 6 | 21,093 (20,890–21,251) | 21,037 (19,140–21,207) | 62.69 (58.04–70.75) | 62.54 (57.29–84.08) |
| Fastify, modern | 6 | 20,380 (19,995–20,655) | 20,541 (19,995–20,687) | 64.58 (60.08–75.79) | 63.33 (59.67–73.04) |
| Bare Node, legacy | 2 | 20,907 (20,271–21,047) | 21,235 (20,911–21,374) | 65.06 (60.38–77.58) | 61.48 (58.17–79.29) |
| Fastify, legacy | 6 | 20,183 (19,282–20,446) | 20,389 (19,854–20,859) | 63.56 (60.79–83.96) | 63.92 (59.67–81.17) |

The old Node modern-JSON p99 increases, 62.4 to 82.6 µs and
67.2 to 71.5 µs, did not repeat. The six paired p99 changes were
−0.3%, −1.1%, −1.2%, +1.5%, −8.0% and +10.6%. Only one
candidate lap reached 84.08 µs, and it was also the slowest on
throughput at 19,140 ops/s. Across all six pairs, each worker-median
throughput change stayed within 0.6%. The legacy comparison bypasses
media parsing only for the candidate and its longer Fastify repeat
also showed no consistent p99 increase.

The HTTP matrix held the runner host and workload fixed across
hot and cold hello, wide, variables, flat lists with and without
callbacks, deep tree, custom scalars and nested defer. Two mirrored
pairs per row used two seconds warmup and two seconds measured.
Exact legacy JSON was used for ordinary POST. All 32 result hashes
matched. Bare Node hot hello moved from 53,928 to 62,472 requests/s
and Fastify from 43,072 to 50,504, with respective p99 ranges moving
from 2.283–2.299 to 1.965–1.983 ms and 2.891–2.895 to 2.449 ms.
Hot wide gained 1.8–2.1% on bare Node and 2.1–2.8% on Fastify.
The sole short-run flag was bare Node cold custom scalars, with
p99 up 5.6% and 5.2%. Three seconds warmup and nine seconds measured
put the repeat p99 at 9.935–9.983 ms baseline and 9.895–10.263 ms
candidate, or +2.8% and −0.4% by order, with throughput within 1%.

Separate Fetch and Node controls covered GET, variable-bearing POST,
Fetch context, custom Fetch, SSE and multipart. The longer direct Fetch
repeat put gqqql GET at 153,213 → 153,068 ops/s and p99 at
8.79 → 8.77 µs, and POST at 83,066 → 83,627 ops/s and
15.96 → 15.88 µs. Loopback POST improved 18,524 → 18,944 ops/s,
and POST with Fetch context improved 16,350 → 16,754 ops/s.
Multipart p99 rose in the first longer repeat, so the baseline,
collector-only and combined builds ran in all six possible orders,
each with four 2.4-second laps and a 2.4-second warmup. Their median
throughput was 12,646, 12,631 and 12,641 ops/s. P99 was 116.02 µs
(99.92–188.42), 112.69 µs (100.67–151.00) and 116.21 µs
(101.88–153.29), respectively. The combined build's p99 was
higher in two orders and lower in four. The extended tests support
retaining both changes.

### Static scalar writes and projected records

The baseline was `2169d7e`, built with Node 22.23.5 on Apple M3 Ultra.
Each candidate changed only the execution bundle. The 78 native fixtures
ran both hot and fresh for each isolated candidate and the combination.
Hot reused one validated document. Each fresh operation parsed a unique
source, validated it and executed it against the same schema. Staged
fixtures drained complete payloads. Fresh workers alternated order, with
240 ms warmup and three 120 ms laps each. Flagged rows used 750 ms
warmup and five 375 ms laps, with additional repeats for unstable controls.
Native result hashes matched in every pair.

The scalar trial binds the canonical scalar name once at rich callback
dispatch. Its four call sites bypass the generic leaf lookup and result
unwrapping at the existing primitive write. The constructor trial gives
the projector one shared empty derived constructor and clears the output
prototype before writing any fields. It leaves breadth allocations alone.
The trials add no generated code, closures per field, or new caches.

The exact scoreboard workloads also ran against the constructor and
combined builds using their regular request boundary. Each worker had
750 ms warmup and four 400 ms laps. Rate from the broad sweep and latency
from this focused comparison are reported separately.

Independent scalar throughput, in ops/s.

| Phase | Fixture | Baseline (range) | Static scalar (range) | Paired changes |
| --- | --- | ---: | ---: | ---: |
| hot | flat 50000 | 139.3 (131.3–144.3) | 156.6 (143.0–170.5) | +18.0%, +12.7% |
| hot | tree in list 24x512 | 983.1 (962.1–989.8) | 1,041.7 (1,030.0–1,055.3) | +5.0%, +7.6% |
| fresh | flat 50000 | 132.1 (124.4–136.0) | 146.0 (139.3–149.5) | +4.5%, +12.6% |
| fresh | tree in list 24x512 | 908.1 (799.5–915.0) | 984.6 (968.8–997.9) | +8.4%, +9.2% |

Exact native scoreboard latency, in µs/op.

| Trial | Fixture | Phase | Baseline (range) | Candidate (range) | Paired changes |
| --- | --- | --- | ---: | ---: | ---: |
| Constructor | wide | hot | 44.173 (41.536–48.095) | 40.498 (39.543–42.999) | -3.5%, -11.8% |
| Constructor | variables | hot | 41.307 (40.419–45.856) | 40.645 (39.350–44.633) | +7.2%, -4.1% |
| Constructor | flat50000 | hot | 2972.404 (2912.556–3138.771) | 2682.962 (2601.045–2730.743) | -8.9%, -11.9% |
| Constructor | flat50000-callbacks | hot | 6290.180 (6132.027–6547.052) | 6381.900 (6285.027–6503.592) | +1.0%, +0.6% |
| Constructor | deep-tree | hot | 1072.361 (1051.775–1097.833) | 1069.031 (1051.768–1082.225) | +0.7%, -2.2% |
| Constructor | wide | cold | 54.218 (52.679–55.181) | 52.212 (51.917–53.389) | -4.1%, -1.7% |
| Constructor | variables | cold | 58.007 (57.417–61.316) | 57.228 (56.270–57.667) | -1.9%, -1.9% |
| Constructor | flat50000 | cold | 2896.823 (2847.690–2986.322) | 2651.912 (2588.534–2669.794) | -9.5%, -8.1% |
| Constructor | flat50000-callbacks | cold | 6293.262 (6229.765–6573.054) | 6320.136 (6241.513–6493.462) | -0.4%, +2.1% |
| Constructor | deep-tree | cold | 1120.269 (1107.162–1157.239) | 1125.204 (1112.883–1144.103) | +0.3%, +0.1% |
| Combined | wide | hot | 41.420 (40.438–44.179) | 40.472 (39.546–42.128) | +0.7%, -6.1% |
| Combined | variables | hot | 43.031 (42.427–43.904) | 40.327 (39.815–42.091) | -5.8%, -7.0% |
| Combined | flat50000 | hot | 2923.246 (2863.779–3119.541) | 2651.969 (2619.548–2778.053) | -8.0%, -10.2% |
| Combined | flat50000-callbacks | hot | 6292.336 (6177.814–6457.205) | 5306.177 (5204.498–5395.814) | -16.9%, -15.7% |
| Combined | deep-tree | hot | 1075.716 (1062.385–1113.157) | 1006.182 (973.830–1010.710) | -7.5%, -7.4% |
| Combined | wide | cold | 53.419 (52.986–55.458) | 52.398 (51.588–54.520) | -2.5%, -1.6% |
| Combined | variables | cold | 57.579 (56.478–58.835) | 56.176 (55.945–57.224) | -0.3%, -3.2% |
| Combined | flat50000 | cold | 2907.229 (2827.852–2973.751) | 2665.373 (2602.944–2723.463) | -9.2%, -7.7% |
| Combined | flat50000-callbacks | cold | 6233.629 (6175.533–6590.778) | 5453.635 (5381.907–5595.248) | -12.9%, -12.2% |
| Combined | deep-tree | cold | 1123.314 (1107.680–1150.430) | 1046.911 (1035.549–1073.692) | -6.8%, -6.8% |

The scalar's short and first longer repeats flagged fresh one-row
default projection. Three additional mirrored comparisons with
650 ms laps gave paired changes of +3.9%/+2.3%, +0.5%/−4.5% and
−3.6%/−15.9%. Across 36 laps per arm its median was 138,906 ops/s
(78,623–145,481) against 141,021 (131,209–147,116), a 1.5%
difference. Both V8 traces inlined the same projection functions and
declined to inline `resolvePerObject` at its caller. The traces also
showed below-median baseline laps. They did not isolate a change to the
projection algorithm or a consistent loss. The constructor's first
direct hot hello comparison was 0.083 → 0.088 µs. Six longer pairs
ranged from −6.8% to +0.7% in latency, with no repeatable increase.

Each packed comparison used Fastify 5.12.8 and Mercurius 16.13.0
with separate workers. The standing shim gate tests 30 fixture,
boundary and temperature rows against GraphQL.js 17.1. Matched
before-and-after trials also checked p99 at the same packed module
paths. They covered all 14 shim HTTP rows and eight native route
controls, with two seconds warmup and measurement, then nine
measured seconds for flags. The scalar's packed native hot wide
repeat held rate (−0.6%/+0.8%) and p99 (+0.5%/−0.7%). The packed
shim callback list gained 8.0% in each order and p99 fell 15.2%
and 2.6%. In the constructor's cold shim controls, the wide p99
repeat fell 2.2% and 2.0%. The callback tree p99 changed by
+16.4% and −12.7%, with pooled p99 23.775 → 23.839 ms and
throughput 343.1 → 343.3 requests/s.

The standing shim gate passed 30 of 30 rows for each arm. The lowest
paired shim/GraphQL.js ratios were 1.348× for static scalar writes,
1.372× for the constructor and 1.356× for the combination, all on
packed hot hello. The combined native sweep flagged three controls.
Their longer paired results were +0.8%/+3.2% on hot deep narrow 9,
+0.5%/+0.5% on hot catalog 144×96, and +0.7%/+0.7% on fresh deep
narrow 17. The combined packed shim callback list gained 6.4% and
10.5% on hot requests, with p99 down 6.3% and 7.7%.

Combined cold wide with variables initially raised packed shim p99
41–83%. Its longer repeat gained 0.8% and 1.4% of rate while p99
fell 1.3% and 2.3%. Hot custom scalars reached a slower worker mode
in the combined arm, with 392 versus 500 requests/s and 24.415
versus 13.311 ms p99 in the first longer pair. The reverse pair
held (+0.8% rate, −2.0% p99). Three more mirrored runs measured
442 requests/s (363–503) and 15.699 ms p99 (13.367–27.647) on
baseline versus 477 (380–502) and 14.667 ms (13.207–25.391) on
combined. The slow mode appeared on both builds. Registered scalar
hooks bypass the changed coercion and allocation sites in this
fixture. Separate GC traces showed one major collection per worker,
908–921 ms total pauses, and 14.8–15.1 MiB promoted in each run,
with no build-specific separation. The traces did not isolate the
cause of the slow mode. The matched run evidence supports keeping
both changes.

Schema-prepared output records remain rejected. The earlier
research trials lost 35.9–42.5% in hot wide, including when schema
and selection field order matched. Cached shell layouts and
pre-initialized properties are outside the shared constructor
change.

#### V8 profile after the scalar and constructor changes

The exact wide native query used `2169d7e` and `30b2814` in opposite
orders in two fresh Node 22.23.5 processes. Each arm used 650 ms
warmup and a 1.7 s window at a requested 150 µs V8 sampling
interval, with authored response bytes checked in both builds.

| Order | Build | Ticks | ObjectSetPrototypeOf | KeyedStoreIC_Megamorphic | GC |
| --- | --- | ---: | ---: | ---: | ---: |
| Baseline first | Baseline | 7,436 | 29.4% | 26.2% | 0.6% |
| Baseline first | Shipped | 7,431 | 30.2% | 22.7% | 1.0% |
| Shipped first | Shipped | 7,426 | 31.2% | 22.3% | 0.8% |
| Shipped first | Baseline | 7,435 | 30.5% | 24.7% | 0.7% |

These are sample fractions. The constructor still clears the
prototype before each projected record's first write. Actual User
and Friend outputs in both builds had fast properties, a null
prototype, and equal maps between siblings. A separate six-write
probe found dictionary properties with `Object.create(null)` and
a null-prototype literal. Clearing the prototype on an empty
ordinary object or derived instance kept fast properties.

Splitting writes at existing projection positions could change
keyed-store feedback without caching response keys. A useful
comparison needs aliases, reordered fields and multiple documents
in the same process. Replacing prototype setup with direct
null-prototype allocation would have to offset dictionary writes.
The shape probe alone gives no performance basis for that change.

### Extension inventory at 30b2814

The inventory groups retained runtime changes by the work they avoid.
It reconciles [the perf audit](../docs/support/performance-audit.md),
[the transfer review](0005-performance-and-benchmarks.explainer.md#graphcache-and-graphql-jit-transfer-inventory)
and the subsequent package history. Earlier trials that were reverted
remain evidence against extending a technique. The coverage column
describes the built runtime at the baseline. An extension is a candidate
only where its additional work and effect on guarantees can be tested.

| Optimisation and source | Current coverage | Candidate extension | Guarantee risk and disposition |
| --- | --- | --- | --- |
| Position-free tagged AST and shared frozen empties (`d66e7f5`, `1602ad7`) | Native executable and SDL syntax. No source-position objects or lists allocated for absent children. | Build editable shim input with native empties when conversion owns the result. | The public shim AST is editable. Sharing its lists would couple independent documents. Keep the boundary. |
| Module-local fixed-shape lexer cursor and shared SDL tokens (`7fb44a0`, `3be6dc9`) | Synchronous native query and SDL input with no user callbacks. | Reuse the layout in another synchronous scanner. | Configured traversal, coercion and transport can reenter or overlap. A shared cursor there would overwrite live state. |
| Name lookahead, first-character reuse, and fragment keyword reads (`e58d6b5`, `3dc22b6`, `41a486c`, `2a73c7b`, `5735ee0`, `f582daa`) | Native executable/SDL name reads and lookahead at known grammar positions. | Share scans at additional keyword positions with a verified token boundary. | Prefixes are valid names and speculative scans affect syntax locations. The lexer already shares the token primitives. |
| Ignored-token, indentation, number, Unicode and block-string scans (`ed7abaa`, `b6f315d`, `365803d`, `54390ed`, `60b359d`, `23b69bf`) | Known lexical classes with lazy syntax location on failure. | Inline more ignored-token cases in the shared cursor. | CRLF, BOM, comments, escaped delimiters, surrogate pairs and error offsets remain exact. The unconditional sticky comment scan hurt short inputs. |
| Seed nonempty argument and selection arrays (`1c58bab`, `d8832d6`) | Grammar productions requiring a first item. | Apply where a production can prove its first entry before allocating. | Optional and error productions must distinguish empty and malformed input. Avoid extra guards on every list. |
| Share ordinary parser and isolate proposal grammar (`3282603`, `b9e5e3c`) | Standard documents avoid fragment-binding writes, including under the enabled profile. | Apply the same seam to another gated grammar. | New flags and entry points need a separate decision. Avoid extra work for normal prefix tokens. |
| Fewer printer intermediates (`f70e98b`, `1781311`) | Selection sets, block strings, and optional field syntax. | Emit more optional SDL sections directly. | Preserve exact whitespace and round-trip source. Profiles do not identify a large remaining emitter cost. |
| Immutable schema indexes, one-time reference resolution and wide abstract membership (`c823392`, `c0a3128`) | Named type and field lookups, schema pointer, subtype membership. | Extend the wide index to narrower memberships. | Membership and declaration order are distinct. Index footprint and construction can exceed narrow lookup savings. |
| Shared schema frames and typed visitor cardinality (`0b4f77a`, `bdbde61`, `f706db7`) | Native AST edges and validation cursor transitions with known layout. | Share more frame information with configured rules. | Configured visitors can stop, skip, inspect paths or reenter. The composed heap stack lost deep throughput. |
| Default kind dispatch, path-free walk and empty exit checks (`bdd41a4`, `699e257`, `925467d`) | Built-in validation order only, with no unnecessary reference walk. | Specialise known rule subsets. | Rule selection, order, maxErrors and skip semantics are observable. Shim specified rules already have their own dispatch. |
| Single configured visitor and active links (`ccd0b19`, `d5d6aee`) | Configured traversal skips inactive rules and avoids an active list for one visitor. | Carry active links into another composed traversal. | Reentrant calls and independent BREAK/SKIP state need separate ownership. |
| Pair eligibility, singleton and identical ordered spread-only merge groups (`8b2e928`, `cd63f20`, `85c06d5`) | Default validation skips impossible pairs and compacts known group shapes. | Skip more pairs with an exact proof of disjoint response keys. | Conditional and abstract overlap or a change to diagnostic order can defeat a local proof. |
| Merge scope bitmap and bounded fragment-argument comparisons (`5bf67e0`, `b1d8e9b`, `8e2abdb`, `8ef5e13`, `af22ae5`) | Known scope visitation and matched response paths. Exact binding identities stay where conflicts are observable. | Apply dense IDs to another finite traversal built in one pass. | Exact binding scope and compared fields matter. A membership bit cannot substitute for equality of bindings. |
| Ordered fragment usages, cached closures and resolved argument positions (`739287f`, `77fc05b`, `89e0664`) | Shared validation work within an operation or fragment graph. | Reuse a schema-owned slot independent of document bindings. | Bindings and variable names belong to documents and scopes. Keep the existing cache ownership. |
| Literal OneOf marker and uniqueness cardinality (`fc0eb01`, `48b4f7a`) | Resolved input object flags and lists with fewer than two entries. | Use the same marker in another resolved input path. | Missing and explicit null remain distinct, and checking duplicate names may require authored order. |
| Ordered coercion slots, singleton lists and structural input plans (`e998ab9`, `3025352`, `cef1492`, `16955ef`) | Native input/variable/argument coercion with schema-owned structural work. | Share further purely structural steps across input entry points. | Input path, singleton coercion, omission, defaults, OneOf and hook call count must stay visible. |
| Bound variables, pure literal folding and empty argument reuse (`152ba37`, `c8e4d25`, `6072e5b`) | Constant built-in/enum input and already-coerced variables, with no lookup for zero arguments. | Fold another immutable built-in coercion step. | Values from custom scalar hooks may be mutable or request-dependent. No folding or reuse across those calls. |
| Schema-resolved profiles and separate fragment-environment paths (`03f4f29`, `d80b11d`, `f4f535d`, `73b50f7`, `5b47d10`) | Ordinary collection avoids proposal scope allocation; profile is resolved at schema/runtime construction. | Guard an additional pure action with information already present at entry. | No new public flag. Flag-off work and lexical spread scope must remain exact. |
| Lazy concrete selections, return types and applicability (`5f7a14b`, `bb54458`, [field plans](0009-execution.guide.md#field-plans)) | Selection scope and concrete type, with ordered merged response keys. | Reuse schema-owned structural facts across different documents. | Aliases, variable directives, bindings and fragment order belong to the document. Do not add document memoisation. |
| Cached root schedule and prepared entry (`b5cd9b6`, `0c2800e`, `6072e5b`, `8351fad`, `37693c8`, `ba2b333`) | Known wide roots and a solitary scalar root, with resolver and signal from the active request. | Share existing dispatch with a compatible multi-root entry. | Mutation seriality, root arguments, precedence, cancellation and cold planning remain. A larger entry would compete with the already-admitted wide schedule. |
| One ready breadth group and last-group reuse (`46673be`, `ba32f19`, `f0c55e6`, `adcb51a`) | Shallowest ready depth; allocate group maps only for competing groups. | Extend a single-group representation to detached loader/settlement work. | Depth, concrete type, enqueue rank and batch parity remain. Prior queue reductions moved cost to another path. |
| Direct response positions and delayed primitive slot reservation (`79ece6a`, `c2f37f1`, `2dcfb8d`) | Successful synchronous scalar writes; pending and composite fields reserve ordered keys. | Settle primitive results without a second general completion lookup. | A pending field still needs its slot before later fields publish and cancellation still owns the original position. |
| Lazy ancestor checks, cancellation index and grouped thenables (`dd7417a`, `099d65d`, `42b0d60`, `951ab4e`) | Synchronous successes and wide pending columns; promote to indexed tickets after failures. | Shortcut fulfillment when canonical leaf and live ticket are already known. | Every rejection is consumed once, a cancelled position cannot publish, and first error order stays at the frontier. |
| Lazy path construction, stable compact views and signal ownership (`207516e`, `64f8da6`, `b9ecb28`, `4d04bc2`, `4649b03`, `a082b41`, `3943d64`, `8297b1e`) | Native and shim per-object views, with request-owned lifetime and metadata-free registration where chosen. | Apply shared accessors to another resolver view only if its shape is equivalent. | Batch views have one coordinate and many positions. Retained views must keep their original path and signal. Do not pool reachable data. |
| Dense concrete and leaf arrays, fast child records and root release (`180ca4d`, `9d6ac1c`, `0c2800e`, `3bbe5be`) | Ordinary list/array and object completion, with generic handling for custom iterators and exceptional items. | Try the constructor recipe at the two breadth child-record allocations. | Preserve own key order, null prototype, breadth lifetime and dense indexes. More live records can change GC promotion and p99. |
| Implicit type name and canonical property prefix (`fab91cb`, `e8b8ac0`, `72bc36c`, `b783360`) | Default metadata and built-in primitive columns. Fallback receives the first exceptional observation without rereading. | Apply static calls where list or promise completion has already narrowed the type. | Custom iterators, hooks, signals and throwing methods keep their existing branch and observation count. |
| Metadata-free synchronous prefix (`897f4a6`) | Plain callbacks at the live frontier through the first nonprimitive value or error. | Narrow continuation after compatible settlement. | Resumption after a promise needs the existing live ticket and suppressed-field checks. No speculative callbacks. |
| Rich callback scalar writes (`c59a8c7`) | Boolean, ID, Int and String on non-null primitive writes without a scalar registry. | Try the same calls in scalar arrays, then consider per-field and grouped promise fulfillment. | Must retain reserved slot, terminal error path, signal release and liveness; no registry shortcut for custom scalars. |
| Depth-first default projection (`750a801`, `75f91a9`, `e2076e0`, `2dcfb8d`) | Solitary concrete object/list roots with closed, direct, argumentless default descendants and standard array iteration. | Admit a proved synchronous resolver or custom scalar subtree. | A return value cannot certify descendant purity or prevent pending work. Earlier prefix and journal trials hit order, error or performance failures. Keep the existing frontier until there is a stronger proof. |
| Shared constructor and fixed projection reads (`30b2814`, [V8 evidence](#v8-profile-after-the-scalar-and-constructor-changes)) | Projection records have fast properties and null prototypes; existing source reads use fixed positions. | Split the response writes at those same positions. | Mixed fields and alias names can still make fixed sites megamorphic. Keep error fallback, own keys and all unsupported-shape behavior. |
| Subscription group reuse and overlapping events (`14e904a`, [subscriptions](0009-execution.guide.md#executor)) | One operation's groups reused across compatible events, ordered publication and bounded overlap. | Reuse a schema-only leaf classification across subscriptions. | Each event's value, plan bindings, errors, root and cancellation scope remain separate. |
| Incremental selection partitions and overlapped defer inlining (`9d5a732`, `8496fb6`) | Per-delivery reuse by scope/type; existing static inlined overlap path for zero variables and no fragment bindings. | Reuse schema structural facts before evaluating directives. | Pending announcements and field merging depend on request variables and fragment scope. No new document or cross-request stage cache. |
| Pending-work scan elision (`c861c6f`) | All stages with neither new announcements nor path invalidation. Already applies to defer and stream publication. | Skip the initial empty live-source check, or narrow the signed invalidation walk only with existing state. | Stage-local source liveness differs from published-work liveness. A dead source must close once even before announcement; invalidation must finish every affected ID in ledger order. |
| Owned pending paths and direct successful shim payloads (`164924e`, `cd7dd62`) | Copy client-visible notice paths and return compatible success packets with no shim recopy. | Reuse further error-free payload parts only if ownership is already distinct. | Mutating a public notice cannot redirect an iterator, a patch, a later payload or retained core state. |
| Stream frame rendering and serial publication (`e42ba68`, [delivery](0010-incremental-delivery.guide.md#execution-and-validation-decisions)) | Complete SSE or multipart frame per pull with cancellation propagation. | Fast frame for already-buffered single results, using the same encoder. | Demand, backpressure, error/completion boundaries and wire bytes remain exact. Piece pre-encoding incurred copies in the audit. |
| Shim selection-only routing and grouped specified rules (`00900c0`, `ce50598`, `308426e`) | Introspection and fragment spread discovery and the precise specified validation rule list. | Use a limited walk where a consumer contract requires only selection facts. | Editable visitor rules may inspect every edge; do not substitute a subset for custom visitors. |
| Shim-owned AST reuse and exact editable snapshots (`335a727`, `53d799b`, `f2d5f6d`) | Immutable owned documents and rechecked editable execution projections. | Transfer cached key order to another verified immutable structure. | Deep edits, accessors, inherited members and exotic arrays constrain reuse. Frozen identity alone was unsafe. |
| Shim route binding, method adaptation, lazy metadata and argument layouts (`2effb4b`, `142aa5e`, `0db846c`, `21c10a6`, `1673f56`, `d5882f6`, `5014e5e`, `84b7744`) | Coordinate binding at entry; default and rich fields forward appropriate info, arguments and signal. | Share one structural view layout without caching request hooks or values. | Between-request updates, editable schemas and AST semantics, method receiver, and resolver-retained info stay observable. |
| Shim schema descriptors and one-pass diagnostic adaptation (`67bf12c`, `683c376`, `71c896e`, `ee93c44`) | Known schema views and native errors, preserving public Error shape. | Share another identical descriptor with no source metadata. | Extension setters, causes, locations and Error property flags belong to the public surface. |
| One Fetch header assembly and JSON initializer (`cf60a8b`, `f7618e1`, `3802c94`) | Immediate default results and the reader's existing decoded-state handoff. | Avoid intermediate init objects for another compatible fixed representation. | Per-response mutable headers, HEAD and cancellation remain distinct. |
| Profile-scoped bounded caches and trusted identity (`bb4d41f`, `4cc57ea`, `ff16307`, `57b8d44`) | HTTP and WS parse/validation reuse and explicitly registered sources. | Share the same cache across hosts only with existing profile keys and ownership. | Caller retention policy, schema identity, hashes, feature separation and rejection of mutated code remain. No new document memoisation. |
| Direct Node handling and buffered reply writes (`9c860d5`, [transport trials](0016-runner.guide.md#cancellation-and-buffered-node-replies)) | Adapter owns the exact runner transport; custom Fetch wrappers and streaming use existing body & reply boundaries. | The same adapter can serve any host handing it a fresh raw Node request. | A host that has already parsed the body owns that state. A host-specific bridge or public option needs separate approval. Content-Length increased wide UTF-8 allocation. |
| Node upload collector (`2169d7e`) | Fresh unread Node streams, including Fastify raw passthrough; active/paused or ended streams use the iterator. | Transfer one-chunk retention to another reader that owns the whole fresh stream. | Existing Fetch streams can be locked, cancelled or backpressured. Already-consumed/middleware streams cannot restart. No safe collection shortcut for those routes. |
| Exact modern/legacy JSON Accept shortcut (`cf60a8b`, `2169d7e`) | Shared HTTP handler on Fetch and Node, before method-specific request processing. | Reuse exact legacy matching when an error selects its response type. Normalised tokens and streaming media need general negotiation. | Case, parameters, q=0, wildcard precedence, subscription classification and incremental negotiation still apply. A shortcut adds work to common requests unless it can reuse an existing parser result. |
| Synchronous WS writes after acknowledgement (`2c059a4`, `49fb06d`) | Writer continuation only when the transport send doesn't suspend; operation gate still waits for acknowledgement. | Use the same synchronous boundary in another owned writer. | Never treat a backpressured or rejected asynchronous send as synchronous. Preserve publication and close order. |

#### Trial order

Start with split projection stores, which targets the 22–23% wide
keyed-store sample share. Next price the constructor at breadth child
record allocation, then canonical scalar calls on primitive list items.
Probe the empty initial-delivery work and exact legacy JSON error
selection independently. The earlier callback-subtree journals,
schema-prepared records, and general scan elision across invalidation
do not have the same guarantee boundary.

#### Split writes at existing projection positions

Two private trials wrote at the eight existing read positions. The first
recursed through the general projector for each field. The second kept the
scalar classification from the shared store and returned a value to its
caller for assignment. Both retained the existing admission and fallback.
Neither added an alias cache or a function per field.

The wide mix rotates the original query, an alias-heavy query with an own
`__proto__` key, reordered User and Friend fields, named and inline
fragments, and both outcomes of variable `@skip` and `@include`. The first
three run the default projector. The fragment and conditional selections
exercise breadth fallback in the same process. Preflight checked authored
response bytes, key order, null prototypes and the aliased own key. Clean
workers timed the original query after the same preflight. Fresh workers
parsed and validated unique source texts.

Each pair used independent workers and both orders. The first trial used
five 400 ms laps and the second five 750 ms laps. Warmup was twice the lap
length. Values are paired changes in throughput.

| Trial | Clean hot | Mixed hot | Clean fresh | Mixed fresh |
| --- | ---: | ---: | ---: | ---: |
| Call the general projector for each field | −5.5%, −4.3% | −3.9%, −0.1% | −5.1%, −0.9% | −1.5%, −0.7% |
| Preserve scalar classification in a helper | −0.5%, −1.3% | −0.9%, +0.1% | −1.7%, +9.8% | +0.5%, +0.6% |

Separate V8 IC logging saw five exercised baseline assignment sites
enter state `N` and six exercised split sites enter `N`. The other two
fixed positions were unused in these selections. This occurred in both
worker modes. The assignment family still receives runtime keys and
receiver maps, even at fixed positions. Reject the first variant for its
hot-wide loss and the second because it adds a megamorphic site without
a repeatable gain. Keep the shared scalar-kind stores. Neither trial
advanced to the full release matrix.

#### Extend the shared constructor to breadth records

A separate shared derived constructor replaced null-prototype child
record allocation in concrete object completion and object-array
completion. It retained the ordinary positions, queue and signal
handling. The default projector kept its existing constructor.
All 77 focused execution tests passed and timed response hashes
matched. The screen used Node 22.23.5 on Apple M3 Ultra, independent
workers in both orders, five 450 ms laps and 900 ms warmup.
Rates are ops/s and ranges are observed across both orders.

| Fixture | Baseline | Trial | Pairs |
| --- | ---: | ---: | ---: |
| Hot flat 50,000 rich callbacks | 164.5 (157.8–170.2) | 148.1 (139.0–153.3) | −9.7%, −12.3% |
| Hot callback tree 24×512 | 1,028.8 (985.6–1,045.7) | 963.1 (943.6–964.4) | −6.4%, −7.8% |
| Hot flat 50,000 metadata-free callbacks | 181.4 (171.6–187.5) | 164.2 (154.6–168.6) | −8.5%, −11.4% |
| Hot batch flat 50,000 | 88.7 (85.0–93.6) | 82.7 (79.2–84.3) | −5.8%, −9.4% |
| Fresh flat 50,000 metadata-free callbacks | 186.6 (177.9–189.5) | 165.7 (159.4–171.1) | −12.3%, −8.8% |
| Fresh batch flat 50,000 | 83.8 (78.6–88.8) | 80.7 (79.2–81.1) | −3.3%, −5.0% |
| Hot default wide control | 25,212.9 (24,242.2–25,567.6) | 25,511.7 (24,974.7–25,683.2) | +1.5%, +0.6% |

Reject the breadth extension. The default projector benefits from
the constructor in its own write loop. Transferring the allocation
alone to the breadth queue lost throughput on both large callback
shapes and the batch path.

#### Static scalar calls inside primitive arrays

The trial resolves the canonical scalar name once at list entry. For each
non-null primitive it calls the existing Boolean, ID, Int or String
coercer directly when there is no scalar registry. Other leaf types,
object-like entries and nulls use the current completion routes.
The list iterator, index, nullable slot and per-item failure position
stay intact. All 77 execution tests passed. V8 logging on catalog
144×96 recorded a monomorphic indexed array store in both builds.
That fixture exercised the direct Int branch.

Use separate processes in both orders for the 78 native fixtures
with both reused and fresh parsed and validated documents. The main
screen used three 120 ms laps and 240 ms warmup. The eight flagged
rows repeated with five 375 ms laps and 750 ms warmup. All 156 rows
matched response hashes. Results below are ops/s, with pooled
observed ranges and per-order deltas. The three losses use the longer
repeat. The other rows use the full sweep.

| Fixture | Baseline | Trial | Pairs |
| --- | ---: | ---: | ---: |
| Hot catalog 144×96 | 347.0 (328.6–365.1) | 377.5 (317.4–381.7) | +2.6%, +5.2% |
| Fresh catalog 144×96 | 298.1 (282.6–310.1) | 327.5 (298.3–337.5) | +8.8%, +10.9% |
| Hot nested defer | 117,703 (116,385–119,802) | 135,891 (125,704–138,253) | +16.1%, +12.5% |
| Fresh nested defer | 47,153 (41,645–52,555) | 51,688 (44,987–53,937) | +8.0%, +11.2% |
| Hot catalog 72×48 | 1,850.6 (1,798.6–1,869.1) | 1,770.1 (1,710.8–1,804.2) | −4.9%, −3.4% |
| Fresh flat 100 | 65,106 (52,456–67,805) | 61,327 (50,586–65,179) | −6.3%, −7.3% |
| Fresh deep narrow 18 | 26,655 (22,603–27,534) | 23,005 (15,483–24,178) | −14.5%, −11.5% |

The fresh flat and deep controls have no scalar-array completion.
These measurements do not attribute their losses to work done inside
that loop. Both orders repeated below baseline on those controls and
on the smaller hot catalog. Reject this transfer despite the larger
catalog and defer wins.

The candidate passed all 30 shim scoreboard rows against GraphQL.js 17.1.
The minimum median ratio was 1.389× on packed hot hello (60,172 vs
43,308 req/s, with paired ratios 1.396× and 1.383×). In a separate
22-row comparison with the baseline, all packed response hashes matched.
The short packed screen used two seconds of warmup and two seconds of
load. Hot wide and wide with variables at 64 connections triggered a
tail retest with three seconds of warmup and nine seconds of load.
The early 8.79 → 14.61 ms wide p99 difference did not repeat. The
original release build remains in place because of the native losses.

| Hot packed shim tail retest | Baseline req/s | Trial req/s | Baseline p99 (ms) | Trial p99 (ms) | p99 pairs |
| --- | ---: | ---: | ---: | ---: | ---: |
| Wide | 8,715.6 (8,687.6–8,743.6) | 8,656.0 (8,637.8–8,674.2) | 14.07 (13.74–14.39) | 14.15 (13.78–14.52) | +5.6%, −4.3% |
| Wide with variables | 8,543.6 (8,508.9–8,578.2) | 8,544.0 (8,540.0–8,548.0) | 14.44 (14.05–14.84) | 14.76 (14.75–14.76) | −0.5%, +5.0% |

#### Skip empty initial delivery work

Skip the initial live-source pass when there are no sources, and
allocate its completed array only when announcements exist. The
existing checks still run for live sources and track registered
work. Subsequent patches and invalidation are unchanged.

All six hot staged fixtures matched response hashes over five
450 ms laps per worker with 900 ms warmup. Values are paired ops/s
deltas. The overlapping defer runs the initial route with no pending
entries, and the stream cases retain the required source checks.

| Fixture | Baseline ops/s | Trial ops/s | Pairs |
| --- | ---: | ---: | ---: |
| Nested defer | 109,883 (92,098–118,841) | 117,047 (109,841–120,708) | −4.1%, +21.1% |
| Overlapping defer | 210,307 (198,360–219,195) | 213,377 (212,194–216,470) | −2.0%, +2.1% |
| Wide streams | 11,116 (11,041–11,304) | 11,178 (10,877–11,235) | −1.0%, +0.8% |
| Synchronous stream | 11,978 (11,757–12,130) | 11,921 (11,855–12,012) | −0.8%, −0.3% |
| Object stream | 20,417 (20,035–20,549) | 20,341 (20,104–20,611) | −0.9%, ≈0% |
| Asynchronous stream | 9,943 (9,645–10,193) | 10,222 (9,780–10,421) | −1.6%, +5.2% |

Reject the initial-stage checks. The case that avoids both pieces of
work has overlapping ranges and reverses with order. Keep the
existing announcement and invalidation conditions.

#### Reuse exact JSON selection on request errors

When an exact `application/json` request reaches the existing legacy
error fallback, the modern JSON media type cannot match that header.
Use the known comparison there and give the same modern response.
Accept lists, weights, parameters and wildcards keep negotiation.
Successful replies take the existing write path. Status, media type
and response bytes match the baseline.

Loopback used Node 22.23.5 on Apple M3 Ultra, one keep-alive connection,
fresh workers in both orders, and Fastify's raw-stream route and bare
`node:http`. Each arm compared the HTTP response with Fetch for status,
content type and body. For an invalid GET with exact JSON, both
implementations sent 422 with the modern content type. The initial
bare-Node pairs gained 2.0% and 2.6% over four 1.3 s laps. The longer
repeat used four 3.2 s laps and one lap of warmup. Rate and p99 are
pooled medians with observed ranges, followed by paired changes.

| Host | Case | Baseline → trial req/s | Baseline → trial p99 (µs) | Throughput pairs | p99 pairs |
| --- | --- | ---: | ---: | ---: | ---: |
| Bare Node | Invalid GET | 21,073.4 (20,838.6–21,237.8) → 21,550.4 (21,490.8–21,665.6) | 61.0 (58.1–71.2) → 59.5 (58.5–66.4) | +1.9%, +2.5% | −1.8%, −2.6% |
| Fastify | Invalid GET | 20,629.2 (18,490.8–20,768.0) → 20,814.5 (20,765.2–20,897.6) | 63.8 (60.0–87.6) → 62.4 (61.3–64.3) | +0.9%, +4.2% | +1.6%, −14.1% |
| Bare Node | Valid GET | 21,139.7 (20,983.6–21,264.6) → 21,143.0 (21,077.6–21,229.0) | 61.6 (58.0–66.4) → 60.6 (58.9–64.0) | +0.0%, −0.1% | −1.4%, −0.8% |
| Fastify | Valid GET | 20,524.7 (20,323.8–20,716.5) → 20,564.7 (20,391.9–20,632.3) | 62.4 (59.8–65.4) → 62.0 (61.0–65.0) | −1.0%, +1.4% | −0.9%, +1.4% |
| Bare Node | Valid POST | 19,119.8 (19,001.3–19,461.6) → 19,141.6 (18,774.6–19,266.9) | 70.1 (66.1–80.6) → 67.3 (64.7–86.5) | +0.0%, −0.0% | −1.2%, −2.3% |
| Fastify | Valid POST | 18,763.3 (17,016.5–19,172.0) → 18,824.3 (18,673.3–19,995.9) | 74.7 (66.3–147.3) → 78.3 (66.5–163.5) | +8.2%, −0.5% | +32.2%, +4.6% |

The Fastify POST tail flagged. Six more alternating pairs used 3.5 s
warmup and four 3.5 s measured laps. Throughput pairs were −1.0%,
−1.2%, +1.3%, +0.1%, +0.2% and +0.2%. The p99 pairs were +21.7%,
+1.4%, −1.2%, +0.7%, +1.9% and −2.8%. Baseline p99 was 68.9 µs
(65.7–80.2), against 70.7 µs (65.3–92.9) in the trial. Only one
pair was slower by more than 2%; the other five did not reproduce
the original two-order loss.

The 78-fixture native sweep ran hot and fresh, with response hashes
matching across 624 workers. The two arms used byte-identical
execution artifacts and the direct fixture imported no runner.
Six apparent losses in the short screen repeated with five 375 ms
laps. Every repeat had overlapping ranges. Paired throughput deltas
ranged from −7.8% to +6.8%, and none lost more than 2% in both
orders. The identical artifacts give an A/A control for interpreting
that spread.

The standing shim gate passed all 30 rows against GraphQL.js 17.1.
The lowest ratio was packed hot hello, 60,296 vs 43,712 req/s
(1.379× overall, 1.381× and 1.378× paired). Also compare packed
native baseline and trial on all 16 hot and cold HTTP rows. Payload
hashes matched. The packed screen used two seconds of warmup and
two seconds of load per arm. The one flagged row, hot flat 50,000
callbacks, uses its longer three-second warmup and nine-second
load repeat in the table below. These are p99 ranges across
workers and paired changes, in microseconds and percent.

| Packed native case | Baseline → trial p99 (µs) | Throughput pairs | p99 pairs |
| --- | ---: | ---: | ---: |
| Hot hello | 2,446 (2,445–2,447) → 2,469 (2,465–2,473) | −0.8%, −1.3% | +1.1%, +0.8% |
| Hot wide | 14,835 (14,799–14,871) → 14,723 (14,663–14,783) | +0.3%, +1.1% | −0.6%, −0.9% |
| Hot wide with variables | 14,859 (14,807–14,911) → 14,807 (14,799–14,815) | +0.2%, +0.5% | −0.1%, −0.6% |
| Hot flat 50,000 callbacks, longer repeat | 73,727 (73,471–73,983) → 73,663 (73,279–74,047) | −0.3%, +0.3% | +0.1%, −0.3% |
| Cold wide | 16,583 (16,479–16,687) → 16,695 (16,655–16,735) | +0.8%, −1.1% | −0.2%, +1.6% |
| Cold wide with variables | 17,287 (17,247–17,327) → 17,303 (17,295–17,311) | −0.2%, +0.9% | −0.2%, +0.4% |

Keep the exact-header shortcut in the shared runner error response.
It saves a second media negotiation for that header. Other request
paths keep the current handling.

### Wide store and prototype attribution at 554a84c

Attribute the cost to the executing tier before changing allocation.
Run the matched direct scoreboard with Node 22.23.5 on Apple M3 Ultra.
Each fixture runs in a fresh process, checks authored response bytes,
warms for 650 ms, then runs a 1.4 s lap. Use V8 `--prof` at the
requested 150 µs interval and decode the JavaScript frame locations
with `--prof-process --preprocess`. Read the final 1.4 s of ticks to
include asynchronous continuation frames. The windows have 6,082–6,121
classified ticks. In a separate untimed pass, count explicit calls
with their immediate JavaScript frame for one verified response.

#### Prototype setup

| Fixture | Explicit calls per response | Main prototype stack as share of ticks | All megamorphic keyed-store stacks |
| --- | --- | --- | ---: |
| Native hot wide | 600 project, 1 arguments | Project 31.25% | 22.55% |
| Native hot wide with variables | 600 project, 1 arguments | Project 31.09%, arguments 0.21% | 20.58% |
| Shim hot wide | 600 project, 1 arguments | Project 29.69% | 21.51% |
| Shim hot wide with variables | 600 project, 1 arguments | Project 29.71%, arguments 0.03% | 21.73% |
| Native hot flat 50,000 defaults | 50,000 project | Project 37.84% | 17.40% |
| Native hot flat 50,000 callbacks | 50,000 breadth list items | Breadth list 19.62% | 9.63% |
| Shim hot flat 50,000 callbacks | 50,000 breadth list items | Breadth list 13.26% | 6.59% |
| Native hot tree 24×512 | 512 breadth list items, 11,776 breadth objects | Breadth list 0.93%, object 24.34% | 18.07% |
| Native fresh catalog 144×96 | 13,824 breadth list items, 144 breadth objects, 144 arguments | Breadth list 8.06%, arguments 0.07% | 10.26% |
| Native fresh mixed-192 | 192 arguments | Arguments 0.41% | 1.45% |
| Native hot nested defer | 1 breadth object | Node abort/DOMException 1.15%, breadth object 0.34% | 0.62% |
| Shim hot nested defer | 1 breadth object | Node abort/DOMException 0.82%, breadth object 0.15% | 0.33% |

The explicit rows name the call in
[project](../packages/execution/src/depth.ts), the two allocations in
[completeObjectArray and completeObject](../packages/execution/src/engine.ts),
and the call in [argument materialisation](../packages/values/src/input.ts).
The Node abort frames use an intrinsic captured by Node and appear
in the sampling trace. A few samples resolve to an adjacent call
instruction instead of the allocation line. The exact counts establish
the wide attribution: 100 User records plus 500 Friend records, both
through the same projector call. Resolver views, shim error construction
and info contribute no attributed prototype setup on wide. The shared
constructor gives the instances the same starting map. The builtin
still has to change each fresh instance's immediate prototype.

Spec §§3.6, 6.3.3, 7.1.5 and 7.2.2 describe response names and order,
using the [section index](../docs/support/spec-sections.md).
The spec's ordered result map has no JavaScript prototype requirement.
The repository asserts both root and projected list-item null
prototypes via [the result-shape tests](../packages/execution/src/execution.test.ts#L682).
The same test checks the own enumerable `__proto__` alias. An ordinary
result would also expose inherited names such as `constructor` and
`toString`. Preserve the immediate null prototype even when an
alternative gives identical JSON.

Probe allocations before and after adding six ordered keys including
`__proto__`. Record `%HasFastProperties` and use `%HaveSameMap` to
compare completed siblings. Use V8 intrinsics only in bench probes.

| Allocation | Immediate null prototype | Fast properties empty / filled | Own `__proto__` by assignment |
| --- | --- | --- | --- |
| Shared derived constructor, set null | Yes | Yes / yes | Yes |
| Allocate with `Object.create(null)` | Yes | No / no | Yes |
| Literal `{ __proto__: null }` | Yes | No / no | Yes |
| Shared constructor, `Reflect.setPrototypeOf` | Yes | Yes / yes | Yes |
| `Object.create` of a frozen shared null-prototype base | No | Yes / yes | Yes |
| Constructor with `.prototype = null` | No | Yes / yes | No |
| Ordinary object literal | No | Yes / yes | No |

Each successful allocator gave equal maps for its last two filled
siblings. Equal maps alone cannot distinguish dictionary storage.
A bare `class extends null` throws when its implicit constructor
calls the absent super constructor. Returning an explicit object
from its constructor delegates allocation to one of the rows above.
A class whose prototype object inherits from null still exposes that
prototype object. Keep these shape-changing alternatives out of
execution. On this V8 build, removing the transition via direct
null allocation trades fast properties for a name dictionary, even
though both results satisfy the JavaScript contract.

#### Retain the shared projected-record allocator

Compare the shape-preserving `Reflect.setPrototypeOf` and
`Object.create(null)` variants independently against the shared
constructor. The direct-null trial measures the dictionary tradeoff.
Each pair uses fresh processes in both orders, five 460 ms laps,
920 ms warmup and matched response hashes. Both variants also pass
the mixed-layout parity check including the own `__proto__`
descriptor and child null prototypes. Values are ops/s with
observed ranges and per-order deltas.

| Allocator and fixture | Baseline | Trial | Pairs |
| --- | ---: | ---: | ---: |
| Reflect, hot wide | 25,366 (25,097–25,703) | 25,385 (25,030–25,708) | +0.5%, ≈0% |
| Reflect, hot wide with variables | 25,099 (24,931–25,480) | 24,988 (24,541–25,400) | −1.3%, +1.6% |
| Reflect, hot flat 50,000 defaults | 400.0 (379.7–402.0) | 402.8 (390.3–406.7) | +0.8%, +0.7% |
| Reflect, fresh wide | 19,257 (19,128–19,738) | 19,234 (17,901–19,706) | +0.2%, −0.2% |
| Reflect, fresh 8,192 fields | 190.0 (171.8–194.9) | 189.4 (181.1–192.6) | −0.5%, +0.6% |
| Direct null, hot wide | 24,908 (23,922–25,704) | 27,652 (27,392–27,875) | +13.7%, +7.9% |
| Direct null, hot wide with variables | 25,285 (24,610–25,455) | 27,744 (27,071–27,967) | +9.2%, +10.3% |
| Direct null, hot flat 50,000 defaults | 399.8 (383.9–404.9) | 335.7 (324.7–338.6) | −15.9%, −16.4% |
| Direct null, fresh wide | 19,050 (18,758–19,492) | 5,202 (5,068–5,350) | −72.6%, −72.6% |
| Direct null, fresh 8,192 fields | 188.8 (163.9–194.6) | 187.5 (166.4–191.9) | +12.6%, −5.8% |

The direct-null profile confirms why eliminating the named builtin
is an insufficient gate. Fresh wide prototype samples fall from
23.21% to 0.02%, while 71.30% of the trial's ticks land below
`store` in unresolved native frames. Of those, 2,696 of 6,114
total ticks decode to the ID assignment in the caller. The fresh
trial records 3.11% GC against 5.58% in the baseline. The loss
sits on named property writes in dictionary-backed records.
The trace does not resolve the native leaf under the ID store.

Reject direct null allocation for the fresh and 50,000-row
losses and retain the fast-property representation. The Reflect
variant keeps the transition at the same position and yields
no measurable benefit. Keep the current allocator. Neither
allocation trial advances to the full release matrix.

#### Keyed output stores and write families

Trace the seven assignments in [the projector's store](../packages/execution/src/depth.ts)
with Node's `--log-ic`. Run original-only and mixed workers. In a
separate untimed pass print the receiver map before each assignment.
Count distinct maps across each key sequence in one isolate. The IC
log alone stops reporting new maps after a transition to `N`; use
the receiver probe for the counts rather than inferring them from
the transition log.

For the mixed run rotate the original, aliased, reordered, named
fragment, inline fragment and both variable-directive outcomes.
Check authored response bytes. Add a two-type abstract list as a
fallback control. Fragments, directives and the abstract return
type run on breadth and produce no projector-store observations.
The three direct concrete layouts account for the combined wide
map counts. Probe nullable and enum output on a separate fixture,
since wide does not exercise those two statements.

Force V8 string internalization in a separate diagnostic bundle,
one identical spelling per call, via `%InternalizeString`. The
diagnostic changes the name representation and preserves aliases
and property order. It is not a runtime candidate. In the table
`1` is monomorphic, `P` polymorphic and `N` megamorphic.

| Store | Natural IC on original / mix | Original maps / names | Mixed maps / names | Interned IC on original / mix |
| --- | --- | ---: | ---: | --- |
| Nullable | — / — | 0 / 0 | 0 / 0 | — / — |
| Composite | N / N | 1 / 1 | 3 / 1 | 1 / P |
| Boolean | N / N | 1 / 1 | 3 / 1 | 1 / P |
| ID | N / N | 1 / 1 | 5 / 2 | 1 / N |
| Int | N / N | 1 / 1 | 3 / 2 | 1 / N |
| String | N / N | 2 / 2 | 5 / 4 | N / N |
| General leaf | — / — | 0 / 0 | 0 / 0 | — / — |

The nullable/enum control logs the nullable site as `N` with two
maps and names (`x` and `y`), both with and without interned
keys. Its enum write uses one map and the single name `y` at
the general leaf site, which stays at `1` in both arms.

For the original query, ID writes `id` to empty User and Friend
records with the same map. The String site writes `name` after
`id`, then `team` after four keys, so it varies by both name
and map even in that one query. The nullable and general leaf
statements are dormant on wide. Alias spelling changes the
incoming key and creates new receiver prefixes. Reordering alone
changes receiver prefixes for `friends`, `active` and `score`
while those key spellings stay fixed. Composite and Boolean
progress through three observed prefixes in the interned mix.
ID and Int turn megamorphic as soon as their additional names
reach the assignment.

On clean wide the original receiver and name spelling are constant
at four sites, yet their logs show `0 → 1 → N` with the same map
and spelling. The representation intervention changes all four
to `0 → 1`. Separate the string-key effect from hidden-class
diversity. Neither type count nor field position alone predicts
the required store handler. The String site has real name and
map diversity after internalization.

For a monomorphic write, keep the interned response name and
receiver prefix map stable at the assignment. Schema-defined names,
aliases and their selected order can still split those maps. The
[all-store split](#split-writes-at-existing-projection-positions)
lost throughput at this baseline, and
[general key canonicalization](0009-execution.guide.md#key-canonicalization-trial)
failed the cold and shim controls. Apply the later results for
[projected key interning](#intern-response-names-in-the-existing-projection-program)
and [String-only positions](#re-adjudicate-the-projected-string-split-at-360e868)
to the narrower paths. Use mixed throughput and p99 to interpret
changes in mixed IC state.

#### Keep static scalar calls out of primitive list completion

The prior prototype changes only `completeLeafArray`. Its
classification is already lazy with respect to planning. The
request reads the eligible scalar name only when it reaches
a concrete leaf array. Flat 100 and deep narrow 18 have no
scalar list and never enter that method.

Use one short mirrored probe. In its plan-only arm, time
`plan(schema, document)` on batches of 512 separately parsed
and validated documents. Each process uses an untimed warmup
lap and four measured laps of 4,096 documents. The full fresh
arm uses the same fixtures but times parse, validate and execute
over five 280 ms laps. Both orders match response hashes.
Rates are pooled ops/s with observed ranges.

| Scope and fixture | Baseline | Scalar list trial | Pairs |
| --- | ---: | ---: | ---: |
| Plan only, flat 100 | 2.12M (1.48–3.43M) | 1.86M (0.83–3.30M) | −45.8%, +33.9% |
| Plan only, deep narrow 18 | 1.55M (1.09–2.20M) | 1.54M (1.12–2.24M) | +0.7%, +1.1% |
| Plan only, catalog 72×48 | 421k (395–464k) | 417k (384–453k) | −4.7%, +2.0% |
| Full fresh, flat 100 | 64,242 (48,449–65,957) | 64,402 (46,394–68,508) | −2.2%, +4.0% |
| Full fresh, deep narrow 18 | 24,769 (23,006–26,720) | 25,118 (22,937–26,696) | +3.7%, +1.3% |
| Full fresh, catalog 72×48 | 1,188 (1,078–1,356) | 1,236 (1,101–1,294) | +16.3%, −9.7% |

The probe finds no additional plan-build work to defer. The planner
and field collection are identical between arms, including lazy
field-plan materialisation outside the plan-only measurement.
The two earlier fresh losses did not repeat here, and the short
probe does not supersede the longer paired hot-catalog loss. Keep
[the prior rejection](#static-scalar-calls-inside-primitive-arrays).

#### GraphQL.js 17 result shape

Keep the immediate null prototype and own alias guarantees checked by
[the execution tests](../packages/execution/src/execution.test.ts#L677).
Check the stock package pinned in [the bench workspace](../bench/package.json)
with `execute` on a plain query, an aliased query, and a mutation.
Use both synchronous and promise-returning field values. Inspect the
result envelope, root data, and the first child of a list. Run the
same cases through native gqqql and the shim.

| Observation | GraphQL.js 17.1.0 | gqqql native and shim |
| --- | --- | --- |
| Immediate prototype of successful execution envelope | `Object.prototype` | `Object.prototype` |
| Immediate prototype of root data and selected list item | `null` | `null` |
| `__proto__` absent from the selection | Absent as both an own and inherited property of data | Same |
| `__proto__` used as a response alias | Own writable, enumerable, configurable data property at root and on the list item | Same |
| Aliased mutation root | Immediate null prototype and own `__proto__` data property | Same |

The probes produce identical JSON, including
`{"data":{"__proto__":"Hello","items":[{"__proto__":"row","again":"row"}]}}`
for the aliased query. An inherited accessor and a null-prototype
object used as a *parent* would both yield a different observable
result. Keep the existing result-shape tests.

#### Reuse of receiver maps

Check receiver maps with `%HaveSameMap` and
`%HasFastProperties` in a bench-only process on Node 22.23.5.
Use separately parsed documents and new output rows with the shared
projector constructor. Siblings and two fresh documents selecting
`id name score` used the same fast map. The reordered selection
`score name id`, the alias `id __proto__: name score`, and the
subset `id name` each used a different fast map. All retained
the immediate null prototype and correct key order.

Reuse already follows the ordered key prefix that leads to a
write. On wide, User and Friend can share the empty map before
writing `id` and the one-key map before writing `name`.
Pre-seeding complete layouts separates those two receiver maps
at the `id` site. It also leaves separate `name` and `team`
spellings for the shared String site. A cache keyed by the
complete interned key list would duplicate the transition sharing
that V8 already provides and would retain more selections,
including arbitrary aliases. Sorting keys to reuse one layout
would change response order.

Probe pre-seeding separately with the same constructor and three
keys. Seeding with undefined initially kept fast properties, but
the tested overwrite sequence turned that record into a dictionary.
Typed placeholders retained fast properties. Copying the entries
with `Object.assign` into a fresh null-prototype constructed
record produced the same fast map as ordinary writes. Using that
copy as a shell would still require three inserts and three overwrites
per record.
Spreading the seed used `Object.prototype`; inheriting from
it published no own entries. Reject those alternatives on shape.
No evidence warrants another timed pre-seed trial. The earlier
[schema-prepared layout trial](#static-scalar-writes-and-projected-records)
lost 35.9–42.5% even with matching schema order. Keep the shared
constructor and one ordered insertion per response field.

#### Intern response names in the existing projection program

At `e9775e4`, recover the response name from one temporary computed
own key when compiling an existing projection instruction. Retain
the same spelling for aliases, including `__proto__`. This changes
the key value already stored in the program and adds no new cache,
request-time hooks, or work in breadth field-plan construction.
Both bundles passed 77 focused execution tests and the response
shape preflight.

Use Node 22.23.5 on Apple M3 Ultra. Run fresh workers in both orders
with five 650 ms laps and 1.3 s warmup for the focused wide replay.
The mixed workers rotate aliases, distinct key order, named and
inline fragments, and both variable-directive outcomes. The clean
timing arm repeats the original query after the same parity preflight.
Fresh workers parse and validate unique documents. Responses have
identical bytes, own alias descriptors and null prototypes.

| Replay | Baseline ops/s | Interned ops/s | Pairs |
| --- | ---: | ---: | ---: |
| clean hot | 21,901 (21,290–22,315) | 22,241 (21,755–22,432) | +1.5%, +1.6% |
| clean fresh | 17,398 (16,772–17,780) | 17,685 (15,930–17,868) | −0.3%, +1.9% |
| mixed hot | 20,798 (20,165–21,088) | 21,004 (20,397–21,314) | −0.3%, +2.0% |
| mixed fresh | 15,996 (15,745–16,224) | 16,231 (15,748–16,320) | +1.9%, +0.3% |

The candidate's V8 `--log-ic` trace in an original-only worker
keeps the composite, Boolean, ID and Int sites in state `1` while
the String site reaches `N` on `name` and `team`. The baseline
reaches `N` at all five sites. In the mixed run
the composite and Boolean stores reach `P`, and ID, Int and
String reach `N`. Interpret the mixed run separately from the
original-only trace. The alias and order controls exercise the
same runtime rules as any other input.

Run the 78-fixture sweep on both hot and fresh documents with
three 120 ms laps and 240 ms warmup, in fresh processes and
both orders. All 624 result samples match by fixture. Retest the
seven flagged rows with five 375 ms laps. Six clear that repeat.
Throughput below is ops/s, with observed range and paired deltas.

| Fixture | Baseline | Interned | Pairs |
| --- | ---: | ---: | ---: |
| hot flat 50,000 default properties | 385.9 (369.2–407.7) | 477.2 (440.4–482.3) | +23.7%, +20.6% |
| hot wide | 24,961.4 (22,873.2–25,620.0) | 28,081.8 (26,671.5–29,056.9) | +10.8%, +13.7% |
| hot wide with variables | 24,901.4 (24,543.5–25,335.4) | 26,816.0 (25,325.7–28,461.0) | +14.7%, +1.3% |
| fresh 8,192 fields | 172.4 (170.5–191.1) | 174.3 (164.5–193.5) | +8.4%, −7.6% |
| fresh flat 50,000 default properties | 379.5 (361.6–383.2) | 456.1 (436.0–466.7) | +22.1%, +19.1% |
| fresh wide | 18,915.7 (18,540.2–19,504.6) | 20,185.8 (19,553.3–20,730.2) | +6.4%, +7.1% |
| fresh wide with variables | 16,796.5 (16,415.2–17,749.4) | 17,755.2 (17,292.8–18,412.6) | +6.0%, +7.3% |

Fresh flat 50,000 rich callbacks initially lost 3.0% and 9.7%,
then 2.9% and 6.0% in the first repeat. Its first selected field
has a registered resolver, so the projector rejects it before
compiling an instruction. Six further alternating pairs with
five 850 ms laps and 1.7 s warmup gave +0.7%, +1.5%, +1.1%,
−0.9%, +4.6% and −2.8%. Pooled rates were 149.2 (128.1–152.8)
and 150.3 (143.9–156.6) ops/s. The two-order loss did not repeat.

The standing 30-row shim gate against stock GraphQL.js 17.1 passed
in both orders. Packed hot hello set the floor, 59,032
(58,224–59,840) vs 43,392 (43,072–43,712) req/s, or 1.360×
pooled and 1.389× and 1.332× in the two orders. The separate
matched 22-row packed benchmark used two seconds of warmup and
two seconds of measurement and verified response hashes.

| Packed fixture | Baseline → trial req/s (pooled) | Throughput pairs | Baseline → trial p99 (ms), ranges | p99 pairs |
| --- | ---: | ---: | ---: | ---: |
| Hot shim wide | 8,680 → 9,074 | +3.7%, +5.4% | 14.37 (14.32–14.42) → 13.97 (13.95–13.99) | −3.3%, −2.3% |
| Hot native wide | 8,508 → 8,944 | +5.8%, +4.5% | 14.78 (14.70–14.85) → 14.08 (13.88–14.27) | −5.6%, −3.9% |
| Cold native wide | 7,448 → 7,729 | +3.4%, +4.1% | 16.72 (16.69–16.75) → 16.20 (16.19–16.21) | −3.2%, −3.0% |
| Hot shim flat 50,000 defaults | 166.2 → 178.8 | +7.2%, +7.8% | 49.36 (49.31–49.41) → 46.58 (46.21–46.94) | −6.3%, −5.0% |
| Cold shim flat 50,000 defaults | 161.8 → 173.2 | +6.8%, +7.4% | 50.45 (50.40–50.50) → 47.44 (47.20–47.68) | −6.3%, −5.6% |

Repeat flagged packed rows with three seconds of warmup and nine
seconds of load. The hot shim tree p99 was 20.44 ms (20.27–20.61)
against 20.83 ms (20.46–21.20), or +2.9% and +0.9% paired.
Hot native nested defer was within 2.1% in both throughput pairs
and within 1.1% in the p99 pairs. Cold shim variables p99 moved
+11.2% and −3.7% in opposite orders. Two further mirrored repeats
used 12 seconds of load. Their p99 changes were −2.6%, +5.5%,
+0.5% and −0.5%. In the last pair of workers it measured
27.68 ms (27.57–27.79) vs 27.67 ms (27.42–27.92).

Hot shim variables initially had one high-tail pair after a
low baseline (7.90 → 14.22 ms), and the reverse order was flat.
Two additional 12-second mirrored repeats gained 3.7–4.9%
in throughput in every pair. Their p99 changes were −1.7%,
−6.8%, −4.9% and −43.0%. The initial direction did not repeat.
Keep the projected instruction interning. It clears the full
gate and preserves the result shape without a new cache.

### Lifetime of interned response keys at ea5148f

Compile the existing projection instruction with
`Object.keys({ [field.responseKey]: 0 })` and retain only its one
returned name. The computed property is an own property, including
for `__proto__`. V8's ordinary property-key machinery puts the
name into its internalized string table. On the pinned Node build
the table is isolate-owned under the default flags. The table itself
can live as long as the isolate. During major collection, V8's
`ClearStringTableJobItem` removes entries whose strings have no
other live owner. Shape transitions also clear unreachable target
maps. This leaves V8 free to retain its normal table capacity,
inline-cache state and live shapes.

The temporary object and key array have no owners after compilation.
The stored name occupies the existing `Instruction.key` slot, the
same slot that previously held the original response string. The
[projector plan](../packages/execution/src/depth-plan.ts) is weakly
keyed by its root field plan. The [operation plan](../packages/execution/src/plan.ts)
is weakly keyed by schema, document and operation. An operation plan
that refers back to its document does not keep an otherwise unreachable
document alive through the weak cache. Interning adds no memoisation:
there is no new per-document entry, string-keyed map or retained
projection result. Keeping a document or result alive can still keep
its own names alive. The [runner's default parse cache](0016-runner.guide.md)
can keep its last 256 documents alive.

The field plan sets the response key to the alias if present and the
authored field name otherwise. Both use the same key-compilation
statement. The unaliased field has already resolved to a schema field,
and its spelling comes from the executable document. An untimed
instrumented request recorded both the fresh alias and the unaliased
`label` at that statement.

Run the [response-key retention probe](../bench/response-key-retention.mjs)
after building. Run each mode in a fresh process with `--expose-gc`.

```sh
pnpm exec node --expose-gc bench/response-key-retention.mjs native
pnpm exec node --expose-gc bench/response-key-retention.mjs shim
pnpm exec node --expose-gc bench/response-key-retention.mjs runner
pnpm exec node --expose-gc bench/response-key-retention.mjs native retain
```

Keep one schema and request entry live. Warm up with 10,000 documents,
then send another 100,000 in batches of 10,000. Use a seeded permutation
of 32-bit suffixes so every alias is unique and the run is repeatable.
First require the projection interning step to observe both a probe
alias and an unaliased field. Restore the ordinary key extractor
before the warmup and collection measurements. Check each alias
and ordinary field in the response. Collect three times after each
batch and record heap use before taking the final snapshot. Inspect the snapshot string table for exact generated
names. The runner uses its default parse cache and consumes each
Fetch response. The positive control roots every measured result row.

| Mode | After-collection JavaScript heap range (KiB) | Final heap (KiB) | Final snapshot alias names |
| --- | ---: | ---: | ---: |
| Native direct | 6,217–7,086 | 6,220 | 0 |
| Shim direct | 8,888–9,921 | 8,914 | 0 |
| Fetch runner | 10,790–12,133 | 10,809 | 256 |
| Native, rows retained | 9,454–30,006 | 30,006 | 100,000 |

The pool of live names and live heap settle after full collection.
The runner's 256 surviving names match its existing cache bound.
V8-reported malloced memory ended at 272 KiB in both direct runs and
280 KiB in the runner. RSS and allocator capacity can retain a
high-water mark independently of object liveness. Gate post-collection heap spread at 2 MiB and live names at
128 for direct calls or 512 for the default runner. Keep both
alias and unaliased names on the current compilation path. The probe gives no
evidence for narrowing interning to schema names.

### Execution hotspots after response-name interning

Profile `ea5148f` with Node 22.23.5 on Apple M3 Ultra. Use two
fresh processes per fixture with the matched direct scoreboard.
Check the authored result, warm for 750 ms and measure for
1.4 s. Record V8 ticks at a requested 150 µs interval. Decode
the final 1.4 s with `--prof-process --preprocess`, including
inlined JavaScript locations. Each window has 6,095–6,117
classified ticks. These are sample shares, not time deltas.

| Fixture | Ranked attributed costs | Candidate and constraint |
| --- | --- | --- |
| Hot wide | 1. Projected record prototype transition, 34.7–36.2%. 2. Projector loop, read and recursion frames, 21.5–23.0% outside the transition. 3. Megamorphic String write, 10.0–10.3%. 4. String well-formedness check, 5.0–6.1%. | Keep the transition for fast properties and the null-prototype guarantee. Trial splitting only successful String writes at the existing read positions. The two hot names already share the same scalar routine, so another serializer binding alone leaves the mixed key and map. Keep Unicode checks and use the ordinary fallback for non-string values. |
| Hot flat 50,000 defaults | 1. Projected record transition, 44.3–45.0%. 2. Projector loop and recursion frames, 22.8–23.7% outside the transition. 3. GC, 12.1–12.6%. | Price any list-loop change against the iterator contract and inspect allocation lifetimes first. Keep the result allocation and the release of the root write target. A larger dense-array path that reads source length would reintroduce the proxy/custom-iterator failure. |
| Hot callback tree 24×512 | 1. Breadth child-record transitions, 25.3–25.5%. 2. Megamorphic position-slot write, 17.8–18.3%. 3. Megamorphic resolver-column lookup, 7.2–7.5%. 4. GC, 6.9–7.2%. | Price splitting established object-field writes from indexed writes at a caller that already knows the target. Keep backtracking, slot reservation and null propagation on their existing ownership paths. The coordinate lookup samples distinguish column selection from per-parent callback cost. |
| Fresh wide | 1. Projected record transition, 25.2–25.3%. 2. Projector loop and recursion frames, 16.9–17.5% outside the transition. 3. Megamorphic String write, 7.4%. 4. GC, 6.0–6.1%. Validation entry is another 4.0–4.1% and projection instruction building is 2.7–2.8%. | Include fresh text in the String-store gate. Reuse evidence already in the validated field plan only where it requires neither a second walk nor cross-document ownership. Schema-level facts do not supply alias spelling or selection order. |

The profile's prototype frames are `project` and the breadth
object/list completion sites already identified above. Keep
the current allocator until a result-compatible fast-properties
alternative is demonstrated. Select the String-store trial because
its one shared assignment is directly attributable in both hot
and fresh wide, and changing it needs neither broader scheduling
changes nor new ownership.

#### Split only the projected String stores

Move the successful string-valued built-in String write to each
existing source-read position. Reuse the observed value, the
same interned response key and the same canonical String coercer.
Leave nulls, wrong types, thenables, errors and all other kinds
in `store`. No additional read, new cache, per-field function or
generated code participates. This differs from the earlier split:
the admitted String keys are now interned and the other scalar
classifications keep their shared sites. All 77 focused execution
tests and the mixed alias byte/prototype/descriptor checks pass.

Use V8 `--log-ic` in separate original-only and mixed workers.
In the original query the shared String store reaches `N` after
seeing `name` and `team`. In the trial both executed sites stay
monomorphic. With aliases and field reordering, the first site
sees both `__proto__` and `who`, and the fifth site sees both
`team` and `name`. Each reaches `N`. The other kind-specific
store states remain unchanged. The overall mixed projector
goes from three megamorphic stores to four. The extra site
appears even though mixed throughput holds.

Run the original and mixed hot and fresh replays in both orders,
five 520 ms laps after 1.04 s warmup per process. As in the
earlier mixed replay, fragments and variable directives
exercise fallback. Values are ops/s with observed ranges and
paired throughput deltas.

| Replay | Baseline | Trial | Pairs |
| --- | ---: | ---: | ---: |
| clean hot | 22,484 (21,633–22,680) | 24,878 (24,150–25,190) | +12.3%, +10.3% |
| clean fresh | 17,880 (17,423–18,111) | 19,181 (18,582–19,312) | +6.6%, +7.7% |
| mixed hot | 20,918 (18,685–21,404) | 21,609 (20,935–21,896) | +5.6%, +1.0% |
| mixed fresh | 16,208 (15,536–16,335) | 16,284 (16,029–16,645) | +2.1%, −0.1% |

Run the 78 native fixtures hot and fresh in independent workers
in both orders. Three 120 ms laps follow 240 ms warmup. All 624
workers verify response hashes by fixture. Ten flagged rows
repeat in two orders with five 375 ms laps and 750 ms warmup.
For the no-String fresh default tree, the repeat reduced the
initial losses of 7.2% and 14.5% to 1.4% and 1.8%; the repeat
ranges overlap, 1,944–2,021 vs 1,888–1,986 ops/s. No row
remained flagged in that repeat.

| Native fixture | Baseline ops/s | Trial ops/s | Pairs |
| --- | ---: | ---: | ---: |
| hot tree in list 24x512 | 1,018.6 (936.7–1,057.7) | 1,047.8 (1,036.2–1,059.7) | +2.0%, +3.8% |
| hot flat 50,000 default properties | 474.6 (460.8–481.5) | 495.7 (454.7–509.7) | +4.9%, +4.0% |
| hot wide | 28,423.7 (27,884.8–29,066.3) | 32,445.2 (31,035.2–32,752.5) | +10.9%, +13.2% |
| hot wide with variables | 28,332.7 (27,714.3–28,564.1) | 32,160.7 (31,913.5–32,515.5) | +12.4%, +15.4% |
| fresh 8,192 fields | 179.2 (172.8–192.8) | 187.9 (179.2–194.6) | +7.6%, −1.0% |
| fresh flat 50,000 default properties | 414.1 (346.6–464.1) | 413.3 (391.4–454.1) | −1.2%, +4.3% |
| fresh wide | 20,423.9 (19,500.3–20,687.8) | 22,039.2 (21,064.4–23,186.3) | +7.8%, +8.0% |
| fresh wide with variables | 18,027.3 (17,577.8–18,636.0) | 19,610.8 (19,150.8–20,547.5) | +8.4%, +9.2% |

The trial passes the 30-row shim scoreboard against GraphQL.js
17.1 in both orders. The floor is packed hot hello at 1.377×
pooled and 1.374× and 1.380× paired. Run the separate 22-row
matched packed replay with two seconds of warmup and measurement
and matching response bytes. Hot shim wide gained 5.6% and 4.8%
(9,012 → 9,482 req/s pooled); p99 moved +28.6% and −5.0%
across the two orders. Hot native wide gained 4.9% and 2.9%.
Its p99 fell from 14.16 to 13.60 ms, with −4.6% and −3.4%
deltas. Cold shim wide gained 4.1% and 3.9%, with p99 −3.9%
and +4.1%.

Repeat the two flagged packed fixtures with three seconds of
warmup and nine seconds of load. The cold shim tree holds with
overlapping ranges. Hot shim flat 50,000 callbacks initially
lost 5.9% and 13.7% in throughput and had higher p99 in both
orders. Its longer repeat has the following results.

| Packed repeat | Baseline → trial req/s | Throughput pairs | Baseline → trial p99 (ms), ranges | p99 pairs |
| --- | ---: | ---: | ---: | ---: |
| Hot shim 50,000 callbacks | 76.8 → 75.8 | +0.3%, −2.9% | 98.59 (98.43–98.75) → 101.63 (100.35–102.91) | +1.6%, +4.6% |
| Cold shim tree | 352.3 → 350.1 | +0.6%, −1.8% | 23.99 (22.03–25.95) → 23.02 (23.01–23.04) | −11.3%, +4.6% |

The callback fixture has registered child resolvers and bypasses
projection. Its packed loss is a whole-build effect under this
comparison; the measurement does not attribute it to the String
assignment itself. At `360e868` the split stayed local after
the mixed trace added a megamorphic store and two packed callback
pairs had a higher tail. The longer [re-adjudication](#re-adjudicate-the-projected-string-split-at-360e868)
uses mixed throughput and p99 and ten callback pairs to resolve
those observations.


#### Re-adjudicate the projected String split at 360e868

Use the same built baseline and trial as above, Node 22.23.5
on Apple M3 Ultra, and the same packed Mercurius shim worker.
Alternate ten fresh-process pairs at 64 connections, with three
seconds of warmup and twelve seconds of load in each worker.
Check the response hash in every arm. Rates are req/s and tails
are p99 in milliseconds. Odd pairs run baseline first.

| Pair | Baseline → trial req/s | Change | Baseline → trial p99 (ms) | Change |
| --- | ---: | ---: | ---: | ---: |
| 1 | 73.50 → 75.84 | +3.2% | 111.935 → 101.119 | −9.7% |
| 2 | 73.75 → 76.75 | +4.1% | 102.783 → 100.095 | −2.6% |
| 3 | 74.50 → 76.75 | +3.0% | 102.335 → 103.167 | +0.8% |
| 4 | 74.17 → 76.59 | +3.3% | 102.399 → 102.207 | −0.2% |
| 5 | 74.34 → 76.25 | +2.6% | 109.887 → 99.903 | −9.1% |
| 6 | 74.00 → 76.75 | +3.7% | 103.423 → 99.903 | −3.4% |
| 7 | 76.67 → 72.34 | −5.6% | 99.135 → 110.463 | +11.4% |
| 8 | 76.92 → 75.42 | −2.0% | 98.751 → 102.399 | +3.7% |
| 9 | 76.84 → 75.84 | −1.3% | 100.095 → 101.311 | +1.2% |
| 10 | 76.25 → 76.59 | +0.4% | 101.823 → 100.735 | −1.1% |

The callback p99 pooled median was 102.37 ms (98.75–111.94)
against 101.22 ms (99.90–110.46). Throughput was 74.42
(73.50–76.92) against 76.42 (72.34–76.75) req/s. The earlier
two-order tail rise did not reproduce across the ten pairs.
In a separate untimed packed V8 coverage check, both builds
made four projection admission attempts and zero projector or
store calls for the callback workload. The wide positive control
made 2,804 projector calls in each build. Its shared-store
calls dropped from 6,400 to 3,600 with the split. The callback
measurements provide no evidence of time spent on the split
path.

Replay the clean and mixed native cases with four independent
pairs per arm, repeating both orders. Use five 650 ms laps and
1.3 s warmup, with the same preflight for bytes, own alias
descriptor and null prototype. Measure request latency in the
timed replay with a monotonic high-resolution clock and take
nearest-rank p99 per lap. Sort the samples after the throughput
window. The mixed case still exercises aliases, reordering,
fragments and both variable-directive outcomes.

| Replay | Baseline → trial ops/s, observed ranges | Throughput pairs | Baseline → trial p99 (µs), observed ranges | p99 pairs |
| --- | ---: | ---: | ---: | ---: |
| Clean hot | 22,154 (21,467–22,747) → 25,086 (24,177–25,599) | +14.1%, +12.2%, +12.6%, +13.2% | 58.65 (54.58–59.83) → 52.75 (49.83–54.17) | −10.7%, −8.8%, −10.8%, −11.5% |
| Clean fresh | 17,643 (16,906–17,999) → 19,182 (17,548–19,353) | +8.3%, +7.8%, +7.8%, +8.2% | 79.00 (73.12–90.92) → 76.10 (68.12–85.50) | −6.4%, −9.2%, +6.2%, −4.5% |
| Mixed hot | 21,269 (20,531–21,547) → 21,643 (21,038–21,936) | +2.1%, +0.4%, +1.0%, +2.4% | 64.67 (62.33–67.00) → 64.83 (62.75–66.37) | −1.2%, +2.0%, +0.3%, +0.8% |
| Mixed fresh | 16,106 (14,064–16,281) → 16,321 (15,785–16,526) | +0.4%, +13.5%, +1.3%, +2.1% | 215.92 (121.37–352.33) → 215.25 (126.00–323.29) | +10.0%, −10.4%, −12.0%, −0.1% |

The mixed measurement retains the extra megamorphic String site
and holds throughput and p99. Take the measured cost on the
mixed workload as the gate for that observation.

Repeat the other wide tails that reversed in the earlier short
packed replay with three seconds of warmup and twelve seconds
of load. The final matched pairs are:

| Packed fixture | Throughput pairs | Baseline → trial p99 (ms), ranges | p99 pairs |
| --- | ---: | ---: | ---: |
| Hot shim wide | +4.5%, +6.4% | 13.55 (13.19–13.90) → 12.41 (11.58–13.24) | −4.8%, −12.2% |
| Cold shim wide with variables | +3.8%, +2.9% | 28.58 (27.76–29.39) → 27.30 (26.96–27.65) | −5.9%, −2.9% |

Keep the exact measured String-only split. It clears the prior
78-fixture hot and fresh sweep and all 30 shim scoreboard rows,
with the longer packed and mixed tails above. The review changes
only tests, the retention bench and contract text. Compare the
landed execution bundles byte for byte with the measured trial.

### Correctness review of f92069e through 360e868

The independent read-only Claude Opus 5.5 review found no runtime
correctness regressions in the compact resolver view, incremental
pending scan, runner paths, primitive result coercion, or projected
records and response names. Resolve the coverage and contract findings
as follows.

| Finding | Resolution |
| --- | --- |
| Canonical scalar calls also admit a resumed plain column with a fallback binding. | Describe that condition in LLP 0009. The plain synchronous prefix still uses the existing coercion entry. Test invalid ID and Int responses, nullable rows, wave-ordered aliased errors, and exact resolver-call counts through rich and resumed plain callbacks. Use a fractional number for the invalid ID. Integer BigInt IDs already serialize to strings. |
| The heap probe could pass on breadth without exercising projection. | Require an untimed observation of both compiled keys before the retained-heap run. Restore the extractor before any churn samples. |
| Compact view metadata was described only in terms of inheritance and spreading. | State the read-only accessor and receiver requirements in LLP 0009. Assert the getter-only alias and the detached and substituted-receiver cases on an ordinary retained view. |
| First reading a retained view's signal after release creates a late signal scope. | Keep the existing lifetime. Both the closure and compact-view versions retain the scope through the live view, and lazy per-position reads reuse the signal. The review found no new retention across requests. |
| The legacy-JSON error status and media choice predates the shortcut. | Keep the existing HTTP selection. The exact shortcut changes only how the already-selected fallback is reached. |

The reviewer did not execute the oracle or models. Include the strict
kit, conformance examples, mutation checks and TLA+ in the clean
milestone gate.

### Pure inspection and dispatch cleanup

The baseline is `72bc36c`, which already admitted live signals to
the default-property column. Node 22.23.5 on Apple M3 Ultra. The
isolated native and shim runs used distinct processes in ABBA order
and three 160 ms laps after a 280 ms warmup. Follow-up variants
used three 210 ms laps after 350 ms warmup. Each arm checked the
response before timing. Rates are operations/s, with pooled
median and observed range. Pair changes are process-median deltas.

| Isolated change and target | Baseline | Trial | Pairs |
| --- | ---: | ---: | ---: |
| Registry membership without a prepared marker, root-only bindings | 31,301 (31,074–31,558) | 41,261 (40,907–42,067) | +33.7%, +31.2% |
| Same membership change, native warm wide | 20,440 (18,773–20,790) | 23,825 (23,244–23,966) | +14.1%, +23.0% |
| Same membership change, shim warm wide | 22,895 (22,778–23,654) | 23,517 (23,221–23,816) | +2.3%, +1.7% |
| Remove post-callback liveness recheck, full-info column | 9,859 (9,572–9,990) | 9,698 (9,609–9,771) | −1.9%, −1.5% |
| Remove post-callback liveness recheck, plain mixed column | 24,551 (24,097–24,932) | 22,956 (22,448–25,377) | −6.5%, +2.4% |
| Admit plain prefix after suspension | 22,666 (22,400–22,959) | 24,735 (24,444–25,116) | +7.4%, +11.0% |
| Admit default scalar prefix in staged engines | 18,535 (18,024–18,702) | 22,089 (20,446–22,181) | +18.6%, +19.8% |
| Admit plain scalar prefix in staged engines | 15,727 (14,067–18,343) | 19,102 (18,655–20,229) | +36.3%, +13.2% |
| Drop the second synchronous cursor check, staged initial list | 11,807 (11,712–12,081) | 11,796 (11,553–11,974) | −0.6%, +0.7% |
| Native scalar shortcut with a live signal | 4,359,991 (4,091,345–4,439,325) | 13,358,577 (12,031,495–13,482,414) | +187.2%, +201.7% |
| Same native shortcut, no signal | 14,002,908 (13,536,514–14,094,535) | 13,731,496 (13,587,440–14,121,192) | +0.2%, −2.1% |
| Same native shortcut, unrelated bindings and fallback present | 3,325,844 (3,270,119–3,371,134) | 8,629,529 (8,135,389–9,350,778) | +170.7%, +146.9% |
| Abstract hook cache, hooked list | 4,211 (4,136–4,272) | 4,188 (4,123–4,268) | −1.1%, −0.5% |
| Remove implicit typename presence check, native abstract list | 24,368 (23,664–24,857) | 24,586 (23,358–25,103) | −1.5%, +0.2% |
| Read shim typename once, keeping membership check | 3,062 (2,841–3,096) | 3,064 (2,741–3,123) | +4.9%, −2.8% |
| Bind method adapter in constructor, method-backed column | 14,001 (13,208–14,211) | 14,230 (14,049–14,424) | +1.0%, +3.2% |
| Single thenable classification, full-info column | 9,780 (9,630–9,898) | 9,875 (9,742–10,014) | +1.6%, +1.0% |
| Single thenable classification, resumed column | 22,386 (21,972–23,106) | 22,576 (22,251–23,058) | +0.9%, +0.4% |
| Skip iterator membership check, default projection | 40,532 (38,227–40,994) | 40,668 (39,836–41,583) | −0.6%, +2.6% |
| Nullable null stays in the plain prefix | 25,198 (24,810–25,884) | 25,982 (25,168–26,382) | +2.8%, +3.1% |

Reading values in each registry during projection is unnecessary.
A selected own key conservatively blocks projection, even if the
binding resolves to undefined. A throwing proxy membership probe
falls back to the ordinary dispatch. Stable custom iterators still
supply their own sequence and own cleanup. Dropping the global
iterator-intrinsic guard and the membership check together moved
the targeted fixture by −1.5% and −0.5%. That first fixture kept
its ordinary native registry, so it could not attribute a
projection benefit. The second trial measures only membership on
an eligible list. Its longer repeat used four 420 ms laps and
840 ms warmup per process. On the 50,000-row default list,
membership removal fell from 385.7 (381.0–390.4) to
374.8 (336.9–376.9) ops/s, −2.4% and −5.5%. Keep the probe.

The native singleton shortcut's first version paid additional
generic lookups on the no-signal arm and fell 2.0% and 7.1%.
Checking for competing tables first collapses the common case.
The shim shortcut still lacks a resolver-visible request signal.
Routing a signalled shim request through that shortcut would drop
cancellation ownership. It continues to use the normal request
adaptation. The existing parser-owned scalar route measures
259 ns/op (251–263) without a signal and 281 ns/op (275–306)
with one. These are two four-lap processes per case, and the
difference includes all request adaptation and engine work.

The abstract cache allocates and looks up entries to save a stable
hook lookup. The hooked case showed no gain, so keep the original
lookup. Preserve typename presence semantics for stable proxies
that supply distinct membership and read results. The shim scalar
type decision can use its already-read name. Constructor binding
would read the adapter on every request before any method runs.
A second trial retained the first invocation boundary and kept the
adapter in a column-local variable. The method-backed case moved
from 14,235 (13,887–14,340) to 14,309 (14,163–14,438) ops/s,
+1.2% and −0.1%. Keep the existing lookup.

The incremental cursor check can move to resumed reads, but this
does not shorten the implementation or improve the staged cursor
screen. Keep the cursor guard. Mixed columns preserve the handoff of the
captured callable or pending value to ordinary completion, and the
nullable-null change avoids the handoff for that common case.

Editable AST lists can use custom map and species to return different
structures even with stable inputs. The same shim scalar request
takes 1,039 ns/op (1,032–1,046) on a warm editable document,
with conversion, exact snapshot comparison, and routing included.
This measures the full editable request including those checks.
The runner's transport reflection measures 12.6 ns per adapter
construction (12.5–12.9). Exact handler ownership still matters
because a forwarding proxy can override invocation.
See [LLP 0011](0011-graphql-js-shim.guide.md#key-order-stored-with-the-immutable-snapshot)
and [LLP 0016](0016-runner.guide.md#shape).

The first integrated trial compiled a closed tree before consulting
its binding footprint. Cold deep narrow 18 fell from 25,041
(23,863–26,262) to 23,360 (22,863–24,008) ops/s, −6.5% and −7.8%.
Native warm wide improved in isolation, so the cold cost called
for an earlier rejection. A selected first field now rejects
projection before that compilation. The retest used four 240 ms
laps per process and put deep narrow 18 at 25,202
(24,772–25,651), against 24,898 (23,336–25,599), +0.1% and +2.7%.
The same revision improved the native wide parse, validate and
execute pipeline by +10.2% and +15.2%. The shorter mixed-field
probe and the cold 50,000-row default case prompted longer
controls. The repeated timing ranges below include that variation.

The selected build restored the iterator probe and used the early
coordinate check. The native gate ran all 78 parse, validate,
execute and result fixtures in fresh ABBA processes with a 360 ms
warmup and three 180 ms laps. Responses matched in all four arms.
The two suspect controls had longer repeats. The metadata-free
list came within 2% on the longer pooled run, with overlapping
ranges. Deep narrow 2 varied between processes. The last repeat
put one order within 0.1% and one down 2.3%, with overlapping
ranges. The smaller and larger deep controls held their ranges.


| Native pipeline | Baseline ops/s (range) | Candidate ops/s (range) | Paired change |
| --- | ---: | ---: | ---: |
| deep narrow 2 | 121,241.2 (113,098.2–122,496.9) | 117,554.0 (112,091.7–118,483.7) | -3.2%, -2.9% |
| deep narrow 18 | 24,796.0 (22,738.8–25,128.0) | 24,725.7 (24,398.0–25,171.9) | -1.5%, +2.8% |
| tree in list 24x512 | 318.0 (312.0–320.7) | 317.7 (306.3–323.5) | -0.1%, +1.6% |
| wide document 8192 | 186.1 (163.8–194.8) | 191.2 (184.3–195.3) | +2.3%, +2.4% |
| flat 50000 default properties | 382.5 (353.7–390.5) | 397.3 (394.0–401.4) | +2.4%, +5.3% |
| wide host fixture wide | 16,740.7 (15,783.0–16,947.7) | 17,887.0 (16,362.4–18,739.9) | +6.2%, +10.5% |
| wide host fixture variables | 15,349.4 (15,039.8–15,783.9) | 16,723.8 (16,258.2–17,462.2) | +8.2%, +9.4% |
| wide host fixture mixed-192 | 1,041.3 (998.8–1,056.9) | 1,037.3 (998.5–1,052.9) | +0.7%, -1.3% |
| staged nested defers | 50,053.1 (47,824.1–52,810.4) | 49,240.1 (46,114.5–52,709.2) | -2.9%, -0.4% |

The longest three native repeats used five 425 ms laps and an
850 ms warmup per process. The extra deep-narrow repeats used
four 290 ms laps and a 580 ms warmup.

| Longer native controls | Baseline ops/s (range) | Candidate ops/s (range) | Paired change |
| --- | ---: | ---: | ---: |
| deep narrow 2 | 119,371.2 (108,760.3–122,424.9) | 104,509.9 (91,833.3–120,256.0) | -18.7%, -1.5% |
| flat 50000 metadata-free | 182.1 (177.1–187.3) | 179.2 (170.7–183.4) | -2.2%, -1.5% |
| flat 50000 default properties | 381.9 (376.0–398.7) | 392.8 (388.3–396.2) | -0.8%, +3.4% |
| Deep narrow 2, second repeat | 120,065.2 (111,047.1–122,422.8) | 115,430.1 (108,273.3–121,705.9) | -5.1%, -1.5% |
| Deep narrow 2, third repeat | 120,902.4 (114,503.7–121,855.7) | 119,203.1 (118,427.4–122,568.9) | -2.3%, +0.1% |

The isolated shim controls used four 240 ms laps and a 550 ms
warmup per fresh process. The staged cases drain all payloads.

| Shim control | Baseline ops/s (range) | Candidate ops/s (range) | Paired change |
| --- | ---: | ---: | ---: |
| hello · warm shim execute | 5,414,693.0 (5,011,067.3–5,484,636.5) | 5,334,989.4 (5,228,735.7–5,410,038.8) | -2.9%, -0.5% |
| wide · warm shim execute | 22,890.1 (22,369.8–23,624.9) | 23,197.5 (22,609.3–23,439.2) | +1.0%, +0.9% |
| variables · warm shim execute | 22,248.8 (21,854.7–22,713.1) | 21,871.1 (21,105.8–22,383.0) | -2.5%, -0.9% |
| hello · editable execute | 761,218.1 (724,664.5–765,666.8) | 761,538.2 (748,932.3–768,085.5) | -0.1%, +2.2% |
| mixed-192 · editable execute | 1,493.9 (1,474.8–1,510.7) | 1,505.3 (1,457.1–1,517.0) | +0.5%, +0.8% |
| nested defers · shim parser-owned drain | 109,647.7 (108,501.9–110,367.2) | 107,143.6 (101,071.6–109,987.8) | -0.5%, -2.7% |
| nested defers · shim editable drain | 79,246.5 (73,025.8–80,334.1) | 79,582.1 (76,776.3–79,899.5) | +0.7%, -0.4% |
| wide streams · shim parser-owned drain | 6,985.0 (6,215.7–7,056.7) | 7,086.2 (7,001.8–7,092.8) | +1.5%, +3.0% |

The packed Mercurius 16.13.0 workers used the same requests and
response hashes in separate processes at 64 connections. Each
short run warmed for two seconds and timed four. The wide repeat
warmed for three seconds and timed seven. One short baseline wide
process had a much lower p99. The longer repeat showed one
near-flat pair and one improvement. Mercurius's legacy incremental
entry is unavailable in the shim, so staged comparison uses the
direct drain above.

| Packed shim | Baseline req/s (range) | Candidate req/s (range) | Paired change | Baseline p99 ms (range) | Candidate p99 ms (range) |
| --- | ---: | ---: | ---: | ---: | ---: |
| Hello | 60,000.0 (59,504.0–60,496.0) | 60,128.0 (59,944.0–60,312.0) | -0.3%, +0.7% | 2.078 (2.061–2.095) | 2.074 (2.067–2.081) |
| Wide | 8,476.0 (8,440.0–8,512.0) | 8,482.0 (8,480.0–8,484.0) | +0.5%, -0.4% | 11.547 (8.247–14.847) | 14.879 (14.847–14.911) |
| Wide with variables | 8,244.2 (8,182.0–8,306.5) | 8,164.2 (8,161.5–8,167.0) | -0.3%, -1.7% | 14.919 (14.575–15.263) | 14.123 (13.087–15.159) |
| Wide, longer repeat | 8,610.9 (8,503.4–8,718.3) | 8,512.6 (8,408.6–8,616.6) | -1.2%, -1.1% | 14.355 (13.823–14.887) | 12.363 (10.823–13.903) |

### Fresh-document stage attribution at `3aeb22f`

Use the [cold pipeline probe](../bench/cold-pipeline.mjs) to measure
fresh requests on a warm schema. Change the operation name on every
request. The stage probe confirms one parse and validation per request,
including on the native runner with its ordinary bounded caches, and
at least one planning call. GraphQL.js and the shim parse with
`noLocation: true` on these valid documents. Validate response bytes
against the fixture and compare hashes across engines.

The direct run measures parse, validate, execute and JSON encoding of
the final result. The Fetch run sends the same JSON POST body and
consumes the response body. Use `@gqqql/runner` for native and the
same `graphql-http` Fetch adapter for the other three arms. The latter
uses each engine's parse, validation, operation lookup and execution,
and includes the adapter's JSON replacer. Compare direct with Fetch within
each arm to see the boundary cost. Comparing Fetch engines includes
the difference in adapters. There is no network or HTTP server in this
stage profile.

On Node 22.23.5 and an Apple M3 Ultra, use fresh serial processes in
native, shim, GraphQL.js, graphql-jit order and then reverse that order
for stage timing. Warm up for two lap durations and report medians and
observed ranges over six timed laps, each 220 ms (270 ms for the list and
custom-scalar controls). Use independent six-lap mirrored measurements
with timers and loader probes off for raw latency. GraphQL.js is 17.1.0
and graphql-jit is 0.10.1. Charge graphql-jit's compile on every request and
include the same result serialization.

In each table the two shares are in **parse / validate / plan /
execute / serialize / other** order. Wall shares use the median
measured per-stage time, normalized to the sum. Planning includes
operation selection preparation where intercepted, field collection,
depth projection compilation and the shim's routing adapter. The stock
planning probe isolates field collection, with other execution setup
charged to execution. For graphql-jit, planning is full compilation.
Variable coercion not performed inside these probes stays in execution.
Other includes document salting, measurement bookkeeping and, on the
Fetch boundary, request body work and consumption of the encoded result.
Charge GC pauses to the phase active when they occur.

Collect allocation separately using V8 HeapProfiler sampling at 4 KiB,
including objects collected by minor and major GC. Keep probe frames on
the sampling stack with `--no-turbo-inlining --no-maglev-inlining`.
Use the nearest stage marker for each allocation and normalize each
stage's sampled bytes over the completed requests. Round stage shares to
the nearest percent. Treat bytes/op as
allocation estimates under that configuration rather than exact counts
or retained sizes. The separately sampled 520 ms windows complete three
graphql-jit compilations per boundary on 8,192 fields, so use those
bytes/op for scale and attribution. Whole-request comparisons use the
normally optimized raw processes.

```sh
pnpm run build
GQQQL_COLD_LAP_MS=220 pnpm --filter ./bench exec node cold-pipeline.mjs native direct wide8192 time
GQQQL_COLD_LAP_MS=260 pnpm --filter ./bench exec node --no-turbo-inlining --no-maglev-inlining cold-pipeline.mjs native direct wide8192 alloc
```

#### In process

| Fixture | Engine | Raw µs/op [range] | Instrumented µs/op [range] | Wall % | Sampled KiB/op | Allocation % |
| --- | --- | ---: | ---: | --- | ---: | --- |
| Hello | Native | 5.0 [4.9–5.0] | 5.5 [5.3–5.6] | 6 / 58 / 13 / 12 / 5 / 6 | 14.6 | 5 / 70 / 12 / 8 / 1 / 4 |
| Hello | Shim | 11.6 [11.4–12.9] | 12.2 [11.9–12.7] | 9 / 49 / 21 / 16 / 3 / 3 | 25.8 | 5 / 55 / 21 / 16 / 1 / 2 |
| Hello | GraphQL.js | 55.7 [50.5–61.9] | 59.8 [51.6–67.9] | 1 / 86 / 0 / 11 / 1 / 1 | 156.1 | 1 / 94 / 1 / 4 / 0 / 0 |
| Hello | graphql-jit | 57.8 [56.7–61.9] | 58.9 [57.6–60.1] | 1 / 77 / 20 / 1 / 0 / 1 | 175.8 | 1 / 84 / 14 / 1 / 0 / 0 |
| Wide | Native | 85.2 [82.8–88.7] | 86.3 [84.5–93.8] | 1 / 7 / 4 / 41 / 47 / 1 | 115.0 | 2 / 11 / 7 / 59 / 21 / 0 |
| Wide | Shim | 93.8 [89.7–100.3] | 96.7 [92.6–99.9] | 2 / 11 / 6 / 37 / 44 / 1 | 128.6 | 2 / 16 / 10 / 53 / 18 / 0 |
| Wide | GraphQL.js | 360.1 [350.1–372.5] | 352.4 [348.6–364.9] | 1 / 16 / 0 / 58 / 24 / 0 | 1,429.7 | 0 / 11 / 0 / 83 / 5 / 0 |
| Wide | graphql-jit | 170.6 [166.6–180.3] | 171.8 [169.4–190.2] | 1 / 34 / 24 / 19 / 22 / 0 | 604.7 | 1 / 26 / 16 / 53 / 4 / 0 |
| Wide variables | Native | 89.6 [86.3–101.2] | 91.0 [87.3–91.7] | 1 / 9 / 4 / 39 / 45 / 1 | 122.7 | 2 / 15 / 7 / 56 / 19 / 1 |
| Wide variables | Shim | 102.9 [98.9–105.0] | 104.1 [99.1–106.0] | 2 / 16 / 6 / 36 / 39 / 1 | 136.6 | 2 / 19 / 10 / 51 / 17 / 0 |
| Wide variables | GraphQL.js | 365.3 [360.8–376.1] | 359.7 [354.9–369.4] | 1 / 18 / 0 / 57 / 24 / 0 | 1,435.5 | 0 / 11 / 0 / 83 / 5 / 0 |
| Wide variables | graphql-jit | 185.1 [180.6–189.9] | 183.9 [179.4–189.2] | 1 / 35 / 25 / 18 / 20 / 0 | 625.6 | 1 / 27 / 17 / 51 / 4 / 0 |
| Mixed 192 aliases | Native | 1,005.0 [987.5–1,093.0] | 995.0 [988.6–1,046.4] | 13 / 49 / 3 / 34 / 2 / 0 | 2,195.1 | 12 / 35 / 4 / 47 / 0 / 0 |
| Mixed 192 aliases | Shim | 1,901.3 [1,880.9–1,938.2] | 1,917.2 [1,886.1–2,023.1] | 6 / 63 / 3 / 27 / 1 / 0 | 2,961.4 | 9 / 33 / 5 / 53 / 0 / 0 |
| Mixed 192 aliases | GraphQL.js | 2,649.7 [2,621.9–2,686.6] | 2,659.9 [2,637.4–2,667.5] | 6 / 86 / 0 / 6 / 1 / 0 | 3,281.2 | 25 / 57 / 1 / 17 / 0 / 0 |
| Mixed 192 aliases | graphql-jit | 4,585.7 [4,442.0–4,610.1] | 4,557.5 [4,413.2–4,678.8] | 4 / 51 / 40 / 4 / 0 / 0 | 8,200.0 | 10 / 23 / 64 / 3 / 0 / 0 |
| Catalog 72×48 | Native | 1,219.7 [1,125.9–1,304.1] | 1,146.8 [1,138.0–1,152.1] | 2 / 10 / 6 / 49 / 33 / 0 | 2,887.8 | 2 / 6 / 9 / 76 / 7 / 0 |
| Catalog 72×48 | Shim | 1,269.8 [1,249.1–1,482.9] | 1,285.1 [1,277.3–1,361.3] | 2 / 16 / 6 / 47 / 29 / 0 | 2,989.2 | 1 / 7 / 9 / 75 / 7 / 0 |
| Catalog 72×48 | GraphQL.js | 3,729.0 [3,687.9–3,844.4] | 3,833.1 [3,790.0–3,970.6] | 1 / 15 / 2 / 60 / 22 / 0 | 12,971.6 | 1 / 4 / 2 / 89 / 4 / 0 |
| Catalog 72×48 | graphql-jit | 4,603.8 [4,477.5–4,665.7] | 4,617.2 [4,486.2–4,936.8] | 1 / 12 / 47 / 31 / 9 / 0 | 12,206.7 | 1 / 4 / 52 / 40 / 2 / 0 |
| Tree 24×512 | Native | 1,532.5 [1,508.9–1,566.3] | 1,571.1 [1,544.2–1,592.9] | 0 / 1 / 1 / 65 / 32 / 0 | 6,451.5 | 0 / 0 / 1 / 95 / 4 / 0 |
| Tree 24×512 | Shim | 2,446.5 [2,364.1–2,630.3] | 2,447.5 [2,397.7–2,506.6] | 0 / 2 / 1 / 75 / 22 / 0 | 15,334.4 | 0 / 0 / 0 / 97 / 2 / 0 |
| Tree 24×512 | GraphQL.js | 4,325.2 [4,144.0–4,355.3] | 4,343.5 [4,340.2–4,578.8] | 0 / 3 / 0 / 61 / 35 / 0 | 17,930.6 | 0 / 1 / 0 / 68 / 6 / 25 |
| Tree 24×512 | graphql-jit | 7,298.4 [3,400.5–8,508.6] | 7,254.7 [3,273.9–10,117.3] | 0 / 3 / 5 / 84 / 8 / 0 | 33,630.9 | 0 / 1 / 4 / 94 / 1 / 0 |
| Fan-out 1,024 | Native | 3,553.8 [3,496.5–3,589.3] | 3,576.8 [3,534.8–3,592.4] | 9 / 69 / 14 / 6 / 2 / 0 | 9,294.0 | 7 / 74 / 16 / 3 / 0 / 0 |
| Fan-out 1,024 | Shim | 5,028.9 [4,743.5–5,108.6] | 5,023.0 [4,954.0–5,154.7] | 7 / 75 / 12 / 5 / 1 / 0 | 9,756.9 | 7 / 75 / 15 / 3 / 0 / 0 |
| Fan-out 1,024 | GraphQL.js | 21,671.6 [21,572.0–21,734.9] | 21,648.4 [21,317.8–21,939.1] | 3 / 94 / 1 / 1 / 0 / 0 | 29,931.7 | 8 / 87 / 2 / 3 / 0 / 0 |
| Fan-out 1,024 | graphql-jit | 24,510.6 [23,951.2–25,493.6] | 24,401.8 [23,768.0–24,962.9] | 3 / 85 / 11 / 1 / 0 / 0 | 35,375.6 | 7 / 74 / 19 / 0 / 0 / 0 |
| Wide 8,192 | Native | 5,942.6 [5,746.6–6,029.6] | 5,980.3 [5,781.7–6,531.6] | 12 / 40 / 19 / 17 / 11 / 0 | 9,486.0 | 15 / 23 / 41 / 18 / 3 / 0 |
| Wide 8,192 | Shim | 8,540.1 [8,434.8–8,610.3] | 8,667.5 [8,435.5–8,942.1] | 8 / 50 / 22 / 10 / 9 / 0 | 13,336.0 | 11 / 36 / 39 / 13 / 2 / 0 |
| Wide 8,192 | GraphQL.js | 17,744.2 [17,432.1–18,557.7] | 17,635.0 [17,245.7–18,209.4] | 7 / 80 / 2 / 7 / 4 / 0 | 24,024.6 | 18 / 51 / 5 / 24 / 1 / 0 |
| Wide 8,192 | graphql-jit | 93,309.1 [90,242.8–113,512.1] | 92,057.3 [88,732.9–112,739.6] | 3 / 17 / 73 / 7 / 1 / 0 | 147,859.7 | 3 / 8 / 85 / 3 / 0 / 1 |
| 50,000 default reads | Native | 4,787.3 [4,628.3–4,908.7] | 4,724.3 [4,718.5–4,848.1] | 0 / 0 / 0 / 44 / 55 / 0 | 4,859.5 | 0 / 0 / 0 / 65 / 35 / 0 |
| 50,000 default reads | Shim | 4,673.0 [4,605.9–4,753.1] | 4,678.8 [4,640.5–4,773.5] | 0 / 0 / 0 / 46 / 53 / 0 | 4,863.1 | 0 / 0 / 0 / 65 / 35 / 0 |
| 50,000 default reads | GraphQL.js | 19,687.2 [19,518.1–20,999.8] | 20,226.1 [19,776.1–20,606.9] | 0 / 1 / 0 / 69 / 30 / 0 | 79,242.7 | 0 / 0 / 0 / 94 / 6 / 0 |
| 50,000 default reads | graphql-jit | 4,669.4 [4,504.4–4,896.2] | 4,659.7 [4,595.0–5,007.6] | 0 / 2 / 1 / 44 / 53 / 0 | 25,406.7 | 0 / 1 / 0 / 92 / 7 / 0 |
| 50,000 callbacks | Native | 8,007.4 [7,855.7–8,457.8] | 7,979.2 [7,794.2–8,373.2] | 0 / 0 / 0 / 68 / 32 / 0 | 31,887.1 | 0 / 0 / 0 / 95 / 5 / 0 |
| 50,000 callbacks | Shim | 10,858.8 [10,672.2–11,013.5] | 11,471.5 [11,353.2–11,932.8] | 0 / 0 / 0 / 77 / 22 / 0 | 68,546.2 | 0 / 0 / 0 / 97 / 2 / 0 |
| 50,000 callbacks | GraphQL.js | 20,106.4 [19,509.6–20,588.4] | 20,435.8 [20,074.9–20,886.8] | 0 / 1 / 0 / 69 / 30 / 0 | 78,893.9 | 0 / 0 / 0 / 94 / 6 / 0 |
| 50,000 callbacks | graphql-jit | 7,831.0 [7,574.0–8,130.6] | 7,882.5 [7,470.4–8,147.1] | 0 / 1 / 1 / 66 / 31 / 0 | 76,138.1 | 0 / 0 / 0 / 97 / 2 / 0 |
| Custom scalars 10,000 | Native | 1,372.5 [1,357.1–1,486.7] | 1,387.7 [1,378.9–1,413.2] | 0 / 1 / 0 / 63 / 36 / 0 | 5,204.0 | 0 / 0 / 0 / 93 / 6 / 0 |
| Custom scalars 10,000 | Shim | 1,886.4 [1,859.5–1,921.6] | 1,935.1 [1,874.6–2,013.3] | 0 / 1 / 0 / 70 / 28 / 0 | 11,168.2 | 0 / 0 / 0 / 97 / 3 / 0 |
| Custom scalars 10,000 | GraphQL.js | 3,646.4 [3,574.0–4,154.3] | 3,671.7 [3,641.1–3,727.4] | 0 / 2 / 0 / 66 / 32 / 0 | 16,194.2 | 0 / 1 / 0 / 93 / 6 / 0 |
| Custom scalars 10,000 | graphql-jit | 1,373.9 [1,348.4–1,388.4] | 1,418.9 [1,401.3–1,495.8] | 0 / 5 / 3 / 54 / 38 / 0 | 10,990.7 | 0 / 1 / 1 / 95 / 3 / 0 |

#### Fetch

| Fixture | Engine | Raw µs/op [range] | Instrumented µs/op [range] | Wall % | Sampled KiB/op | Allocation % |
| --- | --- | ---: | ---: | --- | ---: | --- |
| Hello | Native | 15.7 [15.5–15.9] | 16.7 [16.2–17.3] | 2 / 19 / 4 / 5 / 2 / 67 | 40.6 | 2 / 25 / 5 / 3 / 0 / 65 |
| Hello | Shim | 22.1 [21.6–22.7] | 23.3 [22.9–25.3] | 5 / 24 / 5 / 8 / 3 / 56 | 52.4 | 3 / 27 / 6 / 8 / 1 / 56 |
| Hello | GraphQL.js | 64.2 [63.7–68.5] | 64.4 [61.6–66.1] | 1 / 72 / 0 / 9 / 1 / 16 | 184.3 | 1 / 80 / 0 / 3 / 0 / 15 |
| Hello | graphql-jit | 70.4 [67.4–81.8] | 70.9 [69.2–74.7] | 1 / 65 / 18 / 1 / 1 / 15 | 203.9 | 1 / 73 / 12 / 1 / 0 / 14 |
| Wide | Native | 110.3 [102.4–115.8] | 105.6 [99.9–110.1] | 1 / 6 / 4 / 34 / 40 / 16 | 165.7 | 1 / 8 / 5 / 41 / 14 / 31 |
| Wide | Shim | 164.3 [159.4–183.1] | 164.6 [160.3–177.3] | 1 / 7 / 4 / 22 / 56 / 11 | 184.5 | 1 / 11 / 7 / 37 / 13 / 30 |
| Wide | GraphQL.js | 449.1 [438.9–465.3] | 448.6 [436.5–466.8] | 1 / 14 / 0 / 48 / 32 / 6 | 1,474.9 | 0 / 11 / 0 / 80 / 5 / 4 |
| Wide | graphql-jit | 252.3 [244.0–267.3] | 252.9 [239.8–269.2] | 1 / 25 / 18 / 13 / 35 / 8 | 663.3 | 1 / 24 / 15 / 48 / 4 / 8 |
| Wide variables | Native | 106.8 [104.6–112.0] | 111.0 [106.3–119.5] | 1 / 8 / 3 / 33 / 38 / 16 | 174.0 | 1 / 11 / 5 / 40 / 14 / 29 |
| Wide variables | Shim | 178.9 [173.8–194.0] | 172.8 [169.5–190.4] | 1 / 10 / 4 / 22 / 52 / 11 | 192.3 | 2 / 14 / 7 / 37 / 12 / 29 |
| Wide variables | GraphQL.js | 461.4 [447.0–481.9] | 470.3 [453.7–480.8] | 1 / 16 / 0 / 47 / 30 / 6 | 1,489.3 | 0 / 11 / 0 / 80 / 5 / 4 |
| Wide variables | graphql-jit | 283.8 [263.9–292.1] | 272.4 [262.2–296.2] | 1 / 25 / 19 / 13 / 33 / 9 | 676.6 | 1 / 25 / 16 / 47 / 4 / 8 |
| Mixed 192 aliases | Native | 1,209.4 [1,159.8–1,478.9] | 1,254.5 [1,191.8–1,498.3] | 8 / 42 / 2 / 31 / 1 / 16 | 2,342.9 | 11 / 33 / 4 / 45 / 0 / 6 |
| Mixed 192 aliases | Shim | 2,080.0 [2,060.4–2,136.0] | 2,085.3 [2,053.3–2,102.5] | 4 / 57 / 3 / 28 / 1 / 8 | 3,063.0 | 8 / 32 / 4 / 51 / 0 / 4 |
| Mixed 192 aliases | GraphQL.js | 2,831.1 [2,807.2–2,882.8] | 2,872.1 [2,844.3–2,966.1] | 5 / 82 / 0 / 6 / 1 / 5 | 3,382.0 | 23 / 55 / 1 / 17 / 0 / 4 |
| Mixed 192 aliases | graphql-jit | 4,788.0 [4,669.9–4,871.0] | 4,790.9 [4,717.0–5,257.6] | 3 / 49 / 40 / 4 / 0 / 4 | 8,337.2 | 9 / 22 / 63 / 3 / 0 / 2 |
| Catalog 72×48 | Native | 1,281.4 [1,274.0–1,319.9] | 1,326.2 [1,308.4–1,354.1] | 1 / 9 / 6 / 45 / 31 / 8 | 3,128.7 | 1 / 6 / 9 / 70 / 7 / 8 |
| Catalog 72×48 | Shim | 2,227.1 [2,214.0–2,278.4] | 2,252.3 [2,206.6–2,307.3] | 1 / 12 / 4 / 34 / 44 / 5 | 3,265.7 | 1 / 7 / 8 / 69 / 6 / 8 |
| Catalog 72×48 | GraphQL.js | 4,469.6 [4,435.9–4,547.7] | 4,563.6 [4,472.5–4,695.7] | 1 / 13 / 1 / 50 / 31 / 3 | 13,270.3 | 1 / 4 / 2 / 87 / 4 / 2 |
| Catalog 72×48 | graphql-jit | 5,452.4 [5,228.3–5,968.8] | 5,352.1 [5,147.5–5,484.1] | 1 / 11 / 40 / 26 / 19 / 3 | 12,475.5 | 1 / 4 / 51 / 39 / 2 / 2 |
| Tree 24×512 | Native | 1,777.6 [1,619.9–1,939.7] | 1,663.9 [1,654.3–1,676.8] | 0 / 1 / 1 / 62 / 30 / 5 | 6,738.3 | 0 / 0 / 1 / 91 / 4 / 4 |
| Tree 24×512 | Shim | 3,075.8 [3,025.8–3,143.0] | 3,103.9 [3,009.1–3,418.8] | 0 / 2 / 1 / 61 / 32 / 4 | 15,569.2 | 0 / 0 / 0 / 96 / 2 / 2 |
| Tree 24×512 | GraphQL.js | 5,037.7 [4,913.3–5,195.6] | 4,989.0 [4,961.6–5,135.5] | 0 / 3 / 0 / 54 / 39 / 2 | 18,120.6 | 0 / 1 / 0 / 68 / 6 / 25 |
| Tree 24×512 | graphql-jit | 10,560.4 [3,555.3–11,187.8] | 10,143.5 [3,740.7–11,798.6] | 0 / 2 / 4 / 82 / 11 / 2 | 33,725.4 | 0 / 1 / 4 / 94 / 1 / 1 |
| Fan-out 1,024 | Native | 3,863.5 [3,633.4–4,797.9] | 3,906.6 [3,702.8–4,446.8] | 6 / 65 / 14 / 6 / 1 / 8 | 9,532.4 | 6 / 72 / 15 / 3 / 0 / 4 |
| Fan-out 1,024 | Shim | 5,286.7 [5,156.9–5,336.1] | 5,179.0 [5,029.5–5,513.0] | 5 / 74 / 10 / 5 / 2 / 5 | 10,000.9 | 6 / 73 / 15 / 2 / 0 / 3 |
| Fan-out 1,024 | GraphQL.js | 22,128.8 [21,752.0–23,866.1] | 22,180.7 [21,847.1–22,539.4] | 3 / 93 / 1 / 1 / 0 / 1 | 30,005.5 | 7 / 86 / 2 / 3 / 0 / 1 |
| Fan-out 1,024 | graphql-jit | 24,525.8 [23,940.6–25,510.2] | 24,702.1 [23,873.9–25,173.4] | 2 / 84 / 11 / 1 / 0 / 2 | 35,838.4 | 6 / 73 / 19 / 1 / 0 / 1 |
| Wide 8,192 | Native | 6,396.1 [6,281.1–7,277.7] | 7,766.6 [6,252.9–8,168.5] | 8 / 36 / 19 / 18 / 10 / 9 | 10,239.4 | 12 / 21 / 38 / 17 / 2 / 9 |
| Wide 8,192 | Shim | 9,698.6 [8,990.1–10,483.7] | 10,894.7 [9,497.9–11,654.9] | 5 / 45 / 21 / 11 / 11 / 7 | 14,059.0 | 9 / 34 / 37 / 12 / 2 / 6 |
| Wide 8,192 | GraphQL.js | 17,996.3 [17,671.8–18,375.4] | 18,141.6 [17,744.3–19,355.7] | 6 / 77 / 2 / 7 / 5 / 3 | 24,378.0 | 17 / 50 / 5 / 23 / 1 / 3 |
| Wide 8,192 | graphql-jit | 90,605.1 [89,743.1–108,509.3] | 101,239.7 [91,997.0–110,555.3] | 2 / 15 / 74 / 7 / 1 / 1 | 158,564.7 | 3 / 8 / 80 / 8 / 0 / 1 |
| 50,000 default reads | Native | 5,078.3 [4,990.5–5,265.5] | 5,132.7 [5,039.2–5,427.8] | 0 / 0 / 0 / 42 / 50 / 7 | 6,591.0 | 0 / 0 / 0 / 48 / 26 / 26 |
| 50,000 default reads | Shim | 9,167.6 [9,002.6–9,321.7] | 9,179.4 [9,106.2–9,238.3] | 0 / 0 / 0 / 23 / 72 / 4 | 7,778.2 | 0 / 0 / 0 / 40 / 37 / 22 |
| 50,000 default reads | GraphQL.js | 24,599.4 [24,207.5–25,660.6] | 25,161.3 [24,571.7–25,842.8] | 0 / 1 / 0 / 57 / 40 / 2 | 82,617.3 | 0 / 0 / 0 / 90 / 7 / 2 |
| 50,000 default reads | graphql-jit | 9,128.5 [8,792.0–9,755.9] | 9,210.9 [9,123.9–9,578.2] | 0 / 1 / 1 / 24 / 71 / 4 | 28,474.7 | 0 / 1 / 0 / 83 / 10 / 6 |
| 50,000 callbacks | Native | 8,553.6 [8,389.6–8,945.0] | 9,176.0 [9,008.5–9,240.5] | 0 / 0 / 0 / 65 / 30 / 4 | 33,638.4 | 0 / 0 / 0 / 90 / 5 / 5 |
| 50,000 callbacks | Shim | 16,189.4 [15,830.7–17,449.9] | 15,992.1 [15,741.4–16,268.0] | 0 / 0 / 0 / 55 / 42 / 3 | 71,519.4 | 0 / 0 / 0 / 93 / 4 / 2 |
| 50,000 callbacks | GraphQL.js | 24,988.8 [24,511.5–26,026.5] | 25,150.4 [24,658.9–25,681.2] | 0 / 1 / 0 / 57 / 40 / 2 | 81,675.6 | 0 / 0 / 0 / 90 / 7 / 2 |
| 50,000 callbacks | graphql-jit | 13,047.4 [12,605.8–13,596.4] | 12,965.9 [12,587.5–13,172.0] | 0 / 1 / 1 / 45 / 51 / 3 | 78,959.5 | 0 / 0 / 0 / 94 / 4 / 2 |
| Custom scalars 10,000 | Native | 1,507.2 [1,484.4–1,559.2] | 1,510.2 [1,481.3–1,561.9] | 0 / 1 / 0 / 60 / 33 / 7 | 5,550.9 | 0 / 0 / 0 / 88 / 6 / 6 |
| Custom scalars 10,000 | Shim | 2,897.1 [2,697.0–3,069.3] | 3,041.4 [3,008.3–3,094.7] | 0 / 1 / 0 / 53 / 40 / 5 | 11,528.2 | 0 / 0 / 0 / 94 / 3 / 3 |
| Custom scalars 10,000 | GraphQL.js | 4,588.1 [4,467.9–5,002.2] | 4,776.6 [4,490.7–4,832.5] | 0 / 2 / 0 / 54 / 40 / 3 | 16,505.9 | 0 / 1 / 0 / 91 / 6 / 2 |
| Custom scalars 10,000 | graphql-jit | 2,214.7 [2,198.8–2,330.0] | 2,238.2 [2,193.3–2,301.1] | 0 / 3 / 2 / 34 / 55 / 5 | 11,308.6 | 0 / 1 / 1 / 92 / 3 / 3 |


#### Cold costs to investigate first

1. Start with validation for document-heavy requests. Direct validation
   takes about 2.44 ms native and 4.31 ms shim at 8,192 fields, 2.45 ms
   and 3.75 ms on the fragment fan-out, and 0.49 ms and 1.20 ms on mixed
   arguments. Fan-out validation alone samples about 6.8 and 7.2 MiB
   per request. The validation node-entry path takes 17.7% of native
   8,192-field CPU, and the merge eligibility scan takes 7.5%.
   The shim visits the configured rules through its compatibility walk
   and runs the field merger at document exit. The native uniqueness
   scan lets the default walk skip that merger on this document.
   On mixed arguments the shim spends 15.8% in that walk and a further
   7.2% in its execution input value adaptation. These are self-time
   samples. Attribute the same node-entry function once per sample.
2. Check first-use planning where the response has many distinct selected
   keys. At 8,192 fields, native planning takes about 1.17 ms and samples
   3.84 MiB per request. The shim takes about 1.94 ms and samples 5.07
   MiB, with concrete response-path routing alone at 5.7% of the raw
   CPU profile. Native field collection accounts for 7.0% of the raw
   CPU there, and compiling selection entries another 3.5%. Reusing a
   fresh response-key group without its singleton container can reduce
   first-use allocation without retaining a document. Compare with
   graphql-jit, whose compilation alone takes about 66 ms and samples
   roughly 122 MiB per direct request on this document.
3. Separate result-size costs from cold preparation. On the wide host
   fixture direct native and shim spend roughly 35 µs executing and
   40–42 µs encoding JSON. The projector accounts for 29.7% and 27.3%
   of their respective raw CPU profiles. For 50,000 callbacks and the
   deep tree, first execution dominates and the planning share is at
   most 1% in-process. Direct callback execution samples about 30 MiB
   native and 65 MiB shim per list. Repeated callback adaptation or JSON
   replacement on large results calls for execution or adapter work.
   Those profiles give little justification for changing fresh-document
   planning on the strength of a large-list result.

Use the profiler on the uninstrumented direct arm to check these hot
functions. The profile samples the last 1.65 s of three 600 ms
measurement laps at 160 µs intervals. For serialization, the direct
probe shows the native JSON encoder under its caller in V8. Keep
the remaining unclassified sampled allocations under Other.


#### Duplicate keys and singleton field groups

Screen independent built variants against the same base. Use two
mirrored pairs with three 400 ms measured laps and an 800 ms warmup
per process. Each cell reports raw fresh JSON pipeline latency in µs
with observed min–max. Paired changes are latency changes, so lower is
faster. Each pair checks identical response bytes. A validation-only
trial can change native cold work. The shim's configured traversal
already bypasses this native merge eligibility scan.

The validation trial replaces the separate membership lookup and insert
with an insertion and a size check. Each predecessor reached by the
loop has a distinct response key, so failure to grow the set enables
normal merging at document exit. Non-field selections, small sets,
and the scoped fragment path keep their existing checks. The cold
8,192-field direct latency fell in both orders. The initial baseline
order was substantially slower, so do not use its 14.9% as the size of
the expected improvement. Native Fetch held in both orders.

| Fresh pipeline | Base µs/op (range) | Set size check µs/op (range) | Paired changes |
| --- | ---: | ---: | ---: |
| Catalog 72×48 · native direct | 1,132.7 (1,126.4–1,158.8) | 1,135.1 (1,125.4–1,190.5) | -0.1%, +0.5% |
| Tree 24×512 · native direct | 1,531.7 (1,502.2–1,555.0) | 1,542.3 (1,510.0–1,567.4) | +2.6%, +0.0% |
| Fan-out 1,024 · native direct | 3,535.8 (3,518.0–3,540.6) | 3,561.9 (3,524.8–3,660.0) | +0.8%, +0.7% |
| Hello · native direct | 5.0 (4.9–5.2) | 4.9 (4.8–5.1) | -1.7%, -1.9% |
| Mixed 192 aliases · native direct | 1,046.6 (976.7–1,196.9) | 978.3 (962.8–982.8) | -1.2%, -9.4% |
| Wide · native direct | 82.4 (82.1–88.0) | 82.8 (81.9–84.9) | +0.3%, +0.4% |
| Wide 8,192 · native direct | 6,542.2 (5,936.5–7,108.0) | 5,894.0 (5,758.9–6,250.6) | -14.9%, -3.3% |
| Wide 8,192 · native Fetch | 6,486.1 (6,419.9–7,030.8) | 6,535.8 (6,403.8–6,676.5) | +0.2%, +0.0% |
| Wide 8,192 · shim direct | 8,486.3 (8,280.3–8,753.9) | 8,336.9 (8,229.6–8,506.9) | -1.2%, -1.9% |
| Wide 8,192 · shim Fetch | 9,107.1 (8,822.6–9,541.8) | 9,097.8 (8,912.6–9,204.9) | +0.2%, +0.1% |

The collection trial stores the first field plan directly in a response
key group and creates an array on the second occurrence. The scoped
collector retains its existing representation. Both representations
use the same first-seen key order, merge order and incremental branch.
On 8,192 fields, sampled planning allocation fell from 3.82 to
3.39 MiB/request. Direct latency held at about 5.90 ms. Mixed 192 moved
1.0% and 1.9% slower, and neither native wide nor the large wide case
showed a repeatable throughput gain. Retain the uniform arrays.
The avoided allocation alone did not justify a second representation.

| Fresh pipeline | Base µs/op (range) | Singleton group µs/op (range) | Paired changes |
| --- | ---: | ---: | ---: |
| Catalog 72×48 · native direct | 1,135.5 (1,127.8–1,178.2) | 1,134.9 (1,132.1–1,138.8) | -0.0%, -0.1% |
| Tree 24×512 · native direct | 1,540.9 (1,515.2–1,548.2) | 1,539.8 (1,522.2–1,568.9) | -0.9%, +1.3% |
| Fan-out 1,024 · native direct | 3,523.7 (3,484.8–3,568.4) | 3,551.6 (3,487.1–3,584.9) | +0.1%, +1.4% |
| Hello · native direct | 5.1 (4.9–5.3) | 5.0 (4.9–5.2) | -2.0%, +0.3% |
| Mixed 192 aliases · native direct | 980.0 (965.7–995.9) | 994.1 (987.9–1,013.9) | +1.0%, +1.9% |
| Wide · native direct | 84.2 (82.8–85.5) | 83.0 (82.4–84.9) | -1.1%, -1.9% |
| Wide 8,192 · native direct | 5,891.3 (5,868.4–6,045.5) | 5,897.3 (5,857.8–6,285.5) | +0.9%, -0.4% |
| Wide 8,192 · native Fetch | 6,581.2 (6,383.6–6,820.0) | 6,394.1 (6,324.5–6,855.9) | +0.2%, -5.0% |
| Wide 8,192 · shim direct | 8,417.0 (8,229.3–8,865.7) | 8,313.1 (8,253.6–8,404.3) | -1.3%, -1.2% |
| Wide 8,192 · shim Fetch | 9,039.5 (8,889.8–9,389.7) | 8,890.7 (8,845.9–9,351.1) | -2.4%, -1.5% |

##### Native sweep decision

Check both fresh and warm execution before promoting a cold optimization.
The size-check variant ran 78 fixtures in each state, in fresh mirrored
processes with a 360 ms warmup and three measured 180 ms laps. All 624
processes returned matching response hashes within their fixture.
Fresh 8,192-field throughput rose from 189.2 (185.2–194.2) to 191.8
(188.0–199.0) ops/s, +0.4% and +2.3% by order. Nine controls triggered
longer checks. The rows below repeat those controls with a 750 ms
warmup and five measured 375 ms laps per process.

| Document | Native fixture | Base ops/s (range) | Set size check ops/s (range) | Paired changes |
| --- | --- | ---: | ---: | ---: |
| hot | Tree in list 1×10 | 862,278.0 (846,271.7–871,954.8) | 861,019.8 (824,588.6–884,157.1) | -0.3%, -0.2% |
| hot | Wide host · variables | 32,225.9 (30,434.8–32,363.0) | 32,355.3 (32,166.7–32,487.1) | -0.0%, +1.0% |
| hot | Wide host · literal-arguments | 65,899.0 (65,142.7–67,524.7) | 65,116.1 (64,359.7–66,216.8) | -2.6%, +0.8% |
| hot | Wide host · aliased | 31,134.5 (30,491.6–32,369.1) | 31,793.7 (31,244.5–32,505.0) | +2.5%, +1.5% |
| hot | staged async stream | 9,899.4 (9,269.1–10,084.2) | 9,779.0 (9,610.2–9,895.1) | -2.2%, +1.8% |
| fresh | Tree in list 1×10 | 145,748.1 (142,576.4–148,945.7) | 137,805.9 (96,898.0–144,826.9) | -4.8%, -6.1% |
| fresh | Tree in list 1×100 | 83,462.6 (76,284.6–85,241.1) | 81,117.3 (74,901.1–85,036.9) | -5.4%, +2.1% |
| fresh | Catalog 144×96 | 294.3 (291.3–299.5) | 296.3 (281.6–300.8) | +0.1%, +2.1% |
| fresh | Wide host · wide-arguments | 3,156.9 (3,103.8–3,178.2) | 3,161.7 (2,924.0–3,207.4) | -2.2%, +0.7% |

Keep the current membership test before insertion. The fresh 10-row
tree lost 10.9% and 10.6% in the first sweep and 4.8% and 6.1% on the
repeat. The smaller win on the broad 8,192-field test does not justify
that loss. Both candidates stop at the native screen or sweep and do
not proceed to packed tails. These measurements leave the runtime
unchanged.

### Hot Mercurius hello parity recheck at `160fd6e`

Compare both sides of a parity ratio in the same session. The lowest
pair at both milestones was packed Mercurius `hello` with a hot
document and GraphQL.js 17.1 in interpreter mode. At `ce3e0e7` its
two ratios were 1.339× and 1.378×. In the cursor-entry measurement
for `160fd6e` they were 1.269× and 1.371×. The 1.269× reading
combined 55,120 shim req/s with 43,424 stock req/s. The reverse
pair reached 59,640 shim req/s and 43,504 stock req/s.

Repeat the row in four serial mirrored pairs on Node 22.23.5 and
Apple M3 Ultra. Use 64 connections, five seconds of warmup, and
12 measured seconds per fresh process. Swap only the validation
artifact in the same packed shim installation. Run the same stock
installation between the two shim processes in each pair. Require
equal response hashes and confirm a single document miss followed
by three cache hits in the separate preflight for each arm. Mercurius
parses and validates on the miss. The measured hot requests use its
document cache.

| Pair | `ce3e0e7` req/s | `160fd6e` req/s | Stock req/s | Shim change | Shim / stock | Shim p99 µs |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 59,712 | 58,867 | 43,579 | −1.42% | 1.370 → 1.351 | 2,089 → 2,079 |
| 2 | 59,659 | 60,264 | 43,680 | +1.01% | 1.366 → 1.380 | 2,087 → 2,065 |
| 3 | 60,013 | 59,787 | 45,043 | −0.38% | 1.332 → 1.327 | 2,069 → 2,081 |
| 4 | 59,992 | 60,200 | 44,045 | +0.35% | 1.362 → 1.367 | 2,073 → 2,077 |

Shim throughput holds across the mirrored pairs. Its medians are
59,852 and 59,993 req/s with overlapping observed ranges
(59,659–60,013 and 58,867–60,264). Stock varies from 43,579 to
45,043 req/s and lowers both ratios in pair 3. Pooled shim p99
holds at 2,080 and 2,078 µs. Use the longer paired measurements
when comparing the milestones. The historical 1.269× outlier
does not reproduce.

### Fresh large-list completion and JSON at `a391caf`

Measure the default-property and callback forms of the flat 10,000-
and 50,000-row fixtures through native gqqql, the shim and GraphQL.js
17.1. Use [the cold pipeline probe](../bench/cold-pipeline.mjs) on
Node 22.23.5 and Apple M3 Ultra. Change the operation name for each
request and keep the schema and resolver registry warm. Check the
authored bytes in each arm. The 10,000-row result is 327,800 bytes
and the 50,000-row result is 1,727,800 bytes.

Use separate processes in native, shim, stock order and then in
reverse. Run a 700 ms warmup and three 350 ms laps. Record raw
latency separately from phase timers and collect allocation
samples with inlining disabled. For the first execution in each
process, time one request after schema construction and before
warming the executor.

```sh
pnpm --filter ./bench exec node cold-pipeline.mjs native direct flat50000 time list-detail
pnpm --filter ./bench exec node cold-pipeline.mjs shim direct flat50000 cpu list-detail
pnpm --filter ./bench exec node --no-turbo-inlining --no-maglev-inlining cold-pipeline.mjs stock direct flat50000 alloc list-detail
```

| List | Engine | Raw µs (range) | Plan µs | Execute µs | Projected portion µs | JSON µs |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| 10,000 defaults | Native | 895.3 (877.8–912.1) | 3.3 | 405.1 | 401.5 | 491.5 |
| 10,000 defaults | Shim | 913.1 (904.8–935.3) | 5.4 | 399.9 | 396.1 | 493.3 |
| 10,000 defaults | GraphQL.js | 3,952.8 (3,903.1–4,107.9) | 1.8 | 2,549.6 | — | 1,275.1 |
| 50,000 defaults | Native | 4,607.0 (4,587.3–4,647.7) | 5.7 | 2,068.7 | 2,063.7 | 2,584.7 |
| 50,000 defaults | Shim | 4,672.6 (4,552.8–4,784.5) | 9.0 | 2,099.5 | 2,093.8 | 2,525.5 |
| 50,000 defaults | GraphQL.js | 20,724.1 (19,526.9–21,901.3) | 3.4 | 15,059.0 | — | 6,369.0 |
| 10,000 callbacks | Native | 1,234.4 (1,228.5–1,255.9) | 3.7 | 746.7 | 0.2 | 497.4 |
| 10,000 callbacks | Shim | 2,007.8 (1,942.0–2,033.1) | 9.4 | 1,435.0 | 0.3 | 505.6 |
| 10,000 callbacks | GraphQL.js | 3,942.9 (3,833.5–3,955.8) | 1.7 | 2,434.9 | — | 1,294.3 |
| 50,000 callbacks | Native | 8,720.9 (8,187.5–9,706.5) | 13.0 | 6,031.9 | 0.7 | 2,703.6 |
| 50,000 callbacks | Shim | 10,871.9 (10,769.6–11,179.4) | 15.8 | 8,766.4 | 0.5 | 2,538.9 |
| 50,000 callbacks | GraphQL.js | 20,019.5 (19,777.2–20,724.5) | 3.0 | 13,996.2 | — | 6,229.1 |

Execution excludes the planning timers. The projected portion is
included in execution and also measures the brief eligibility probe
on callbacks. The GraphQL.js planning timer wraps field collection.
The shim planning timer wraps `adapt`. Its scope includes executable
AST lookup or conversion, native schema and compatibility profile
selection, scalar hook discovery, resolver routing and binding. Read
the shim plan column as adapter plus planning time and the GraphQL.js
column as field collection. Compare stage medians as separate probes
since GC can fall in different phases.

On a fresh 50,000-default document, the first execution in a new
process takes 7.46 ms native, 7.08 ms shim and 30.94 ms stock,
including the engine work in the execute column. First measured
planning takes 0.29, 0.83 and 0.12 ms, respectively. The warm
process still builds a plan for each fresh document, but plans
cost only 5.7, 9.0 and 3.4 µs. In the first-request trace,
`project` optimizes and enters optimized code by OSR in native
and shim. Stock optimizes `completeValue` and `executeFields`
and OSRs in `completeIterableValue`. The observed keyed ID/label
reads and distinct writes become monomorphic in the projector.
Stock's shared response write becomes megamorphic as the key
changes from `key` to `label`. The traces show no first-request
deoptimization. The first-process time includes tiering and
first use of the engine, so do not charge that premium to every
fresh document.

The projected record constructor accounts for about 1,956 KiB
per 50,000-row request in the separate allocation profile.
The remaining allocation attributed to `project` is about
1,186 KiB, including the output array. Both native and shim
spend nearly the entire default execution phase in projection.
The 50,000 callback fixtures instead spend their largest named
CPU share in `completeObjectArray` (about 28.6% native and
16.9% shim of profile time). The shim also samples about 13.8%
under resolver adaptation. Keep the callback control separate
when assessing changes to the projector.

#### JSON string output and byte materialization

Build the result once in each engine and repeatedly run the same
`JSON.stringify` call. The default fixture's labels are ASCII
and contain no escapes. Compare a separate diagnostic result
with one quote per label, replacing two ASCII characters to hold
the encoded length constant. Measure UTF-8 conversion separately
by calling `Buffer.from` on the finished plain string. Use
four 450 ms laps after 900 ms warmup per case.

| Rows | Engine | Plain stringify µs | One quote per label µs | UTF-8 copy µs |
| --- | --- | ---: | ---: | ---: |
| 10,000 | Native | 489.5 | 494.6 | 21.3 |
| 10,000 | Shim | 491.6 | 502.9 | 21.2 |
| 10,000 | GraphQL.js | 1,136.4 | 1,137.4 | 18.1 |
| 50,000 | Native | 2,470.8 | 2,515.1 | 93.1 |
| 50,000 | Shim | 2,457.3 | 2,485.9 | 93.4 |
| 50,000 | GraphQL.js | 5,628.5 | 5,684.3 | 93.2 |

The prepared gqqql results still cost 2.46–2.47 ms at 50,000
rows. Materializing the encoded bytes is a separate 0.093 ms.
An added escape per row costs 29–44 µs through gqqql at the same
output size. The allocation sample attributes 1,688 KiB to
native and shim JSON, close to the final 1,687.3 KiB string.
Stock samples 4,823 KiB in that phase and its prepared result
stays slower. Keep the existing JSON emitter and result shape.
The confirmed cost is traversal and production of the string
at this boundary, with little extra escape or copying work
to remove from the gqqql path. Screen the object-list completion
loop next.

Check the result shape outside timing. On this V8 build, all
three engines' row objects have an immediate null prototype.
`%HasFastProperties` is true for native and shim and false for
GraphQL.js. Preserve the gqqql allocation contract and the
existing [fast-property representation](#retain-the-shared-projected-record-allocator).
In a separate V8 tick profile of the 50,000-row shim default
fixture, 401 of 25,746 ticks name `ObjectSetPrototypeOf`
directly, and 4,756 unresolved native ticks sit below that
builtin. Attribute these to the record transition. The tick
profile does not resolve separate JSON encoding and escaping
functions on this build. Use the prepared-output measurements
above for that distinction.

#### Object-item projection loop

Keep the list iterator and the existing result shape and validation.
The trial chooses the object item kind once per list and passes the
known field instructions into a shared row projector. The item loop
still checks nullability, lazy values, explicit failures and thenables.
Other items continue through the generic projector. The same
constructor and prototype transition still run once per row.

Screen native and shim in mirrored process order with three 420 ms
laps and 840 ms warmup. All authored result hashes match. The 141
focused execution and shim tests pass on the trial.

| Fresh fixture | Engine | Base µs (range) | Trial µs (range) | Paired latency |
| --- | --- | ---: | ---: | ---: |
| flat10000 | native | 894.6 (884.2–944.1) | 875.8 (873.7–880.0) | -3.1%, -1.8% |
| flat10000 | shim | 911.9 (900.2–931.5) | 891.4 (879.9–898.8) | -3.4%, -1.9% |
| flat50000 | native | 4,680.3 (4,567.1–4,740.3) | 4,822.5 (4,509.6–4,981.6) | -0.5%, +4.3% |
| flat50000 | shim | 4,692.2 (4,667.9–4,776.2) | 4,893.6 (4,746.0–4,953.0) | +5.2%, +4.2% |
| flat10000-callbacks | native | 1,255.3 (1,229.4–1,262.9) | 1,257.7 (1,247.4–1,310.0) | +1.3%, -0.1% |
| flat10000-callbacks | shim | 1,993.3 (1,980.3–2,014.6) | 1,981.4 (1,970.1–2,015.7) | -0.3%, +0.6% |
| flat50000-callbacks | native | 8,086.8 (7,958.2–8,609.6) | 7,991.1 (7,916.2–8,298.6) | -0.6%, -1.8% |
| flat50000-callbacks | shim | 10,844.4 (10,726.3–11,488.4) | 10,786.0 (10,719.3–10,927.4) | -0.1%, -0.7% |
| wide | native | 82.3 (81.2–83.2) | 80.3 (79.9–81.5) | -1.3%, -3.2% |
| wide | shim | 90.4 (89.5–91.4) | 88.5 (87.9–89.0) | -2.3%, -2.2% |
| deep-tree | native | 1,538.6 (1,517.4–1,621.9) | 1,545.3 (1,522.1–1,711.4) | -1.9%, -0.4% |
| deep-tree | shim | 2,470.6 (2,408.2–2,549.2) | 2,461.7 (2,376.2–2,474.8) | -3.3%, +0.6% |

Repeat the default lists with three 620 ms laps and 1.24 seconds
of warmup. Read projection and JSON from separate instrumented runs.

| Fresh fixture | Engine | Base µs (range) | Trial µs (range) | Paired latency |
| --- | --- | ---: | ---: | ---: |
| flat10000 | native | 897.9 (886.2–923.2) | 883.0 (871.6–890.0) | -1.4%, -2.2% |
| flat10000 | shim | 904.5 (898.7–919.4) | 894.5 (883.8–903.1) | -2.0%, +0.2% |
| flat50000 | native | 4,604.6 (4,577.4–4,628.0) | 4,787.7 (4,761.1–4,930.1) | +3.7%, +3.9% |
| flat50000 | shim | 4,697.4 (4,653.8–4,815.9) | 4,825.3 (4,588.1–4,906.8) | +1.4%, +3.3% |

Reject the loop split on the fresh 50,000-row list. In those
longer runs, native projection increases from 2.07 to 2.36 ms
and shim projection increases from 2.15 to 2.32 ms. JSON is
slightly faster in both trial probes. Sampled shim allocation
inside projection rises from 3,144 to 5,086 KiB. The
`ProjectedRecord` allocation stays near 1,950 KiB, and the
`project` loop gains about 1,951 KiB, or roughly 40 bytes per
item. The sampler does not identify the extra object type.
Separate GC traces over about 3.5 seconds after the first
request show 129 to 186 collections and 39 to 48 ms of pause
per second. The smaller list's gain does not offset the larger
list's allocation and latency losses. Keep the generic iterator
loop. The trial stops before the packed tail and parity gates.

### First response from a new Node process

Use [cold-start.mjs](../bench/cold-start.mjs) after a production build.
Run `pnpm --filter ./bench exec node cold-start.mjs raw 36` for first-byte
latency and `pnpm --filter ./bench exec node cold-start.mjs detail 12`
for stage attribution. The baseline is `c979aee`, Node 22.23.5, Apple M3
Ultra, with the workspace's built packages and stock GraphQL.js 17.1.0.
Launch a new process for each sample. Rotate the engine order, run each
rotation forwards and backwards, and wait for each process to exit
before launching the next. Use public ESM entry points. Native loads the
five packages used by the direct SDL-to-result path; the shim's ESM
entry loads its shared CommonJS implementation (LLP 0011). There is no
HTTP host, prior request, process snapshot or engine-cache hit.

Start the parent clock before spawn and stop it when the first response
byte arrives on stdout. Each worker builds a schema from SDL, installs
any fixture resolvers, parses, validates once, executes synchronously
and writes native `JSON.stringify` output. Shim and stock parse with
`noLocation: true`. The parent checks the SHA-256 of the complete
response against the fixture's expected bytes on every launch. Hello
and wide use the existing Mercurius document and selected root
callback. The 10,000-row list uses the existing aliased flat fixture,
with default property reads. Prepare its input file in the parent so the
worker does not pay for TypeScript stripping or unrelated fixtures.
The measured workers spend 1.55–1.62 ms preparing fixture input, which
is included in the first-byte column and separate from all engine stages.

Use the boot-only control to bound harness and startup cost. It takes
32.07 ms (31.24–34.67 ms) from spawn to first byte and 13.48 ms
(12.79–15.31 ms) on the worker clock before writing. The worker clocks
include Node startup but exclude the parent launch and pipe handoff.
Use the parent number when comparing first-byte latency on this host.

| Fixture | Engine | Spawn to first byte, ms (range) | Worker before write, ms (range) |
| --- | --- | ---: | ---: |
| Hello | Native | 44.94 (42.97–49.41) | 26.61 (24.80–28.98) |
| Hello | Shim | 54.41 (53.17–59.43) | 35.97 (34.86–40.26) |
| Hello | GraphQL.js | 64.81 (63.06–73.34) | 46.47 (45.03–52.11) |
| Wide | Native | 46.36 (45.24–51.60) | 27.79 (26.88–31.00) |
| Wide | Shim | 56.64 (54.74–63.68) | 38.04 (36.50–42.74) |
| Wide | GraphQL.js | 67.28 (66.08–72.64) | 48.92 (47.83–53.11) |
| 10,000 rows | Native | 49.90 (48.00–56.52) | 30.78 (29.65–36.83) |
| 10,000 rows | Shim | 58.67 (56.72–62.72) | 39.89 (38.52–42.46) |
| 10,000 rows | GraphQL.js | 76.25 (74.71–80.77) | 57.82 (56.26–61.91) |

Use the raw worker medians for major stages. The plan column comes
from separate instrumented runs, so it is a substage of execute and
should not be added to the raw total. It includes operation and field
collection/schedules plus projector plan construction where applicable.
The GraphQL.js column times operation and subfield collection. The
schema column includes parsing SDL and building the schema.

| Fixture | Engine | Load and init, ms | Schema | Bind hooks | Parse | Validate | Plan within execute | Execute incl. plan | JSON |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Hello | Native | 8.615 | 1.126 | 0.016 | 0.059 | 0.788 | 0.127 | 0.267 | 0.007 |
| Hello | Shim | 16.834 | 1.368 | 0.377 | 0.174 | 1.212 | 0.104 | 0.722 | 0.008 |
| Hello | GraphQL.js | 24.882 | 3.284 | 0.017 | 0.069 | 2.010 | 0.082 | 0.629 | 0.008 |
| Wide | Native | 8.636 | 1.126 | 0.016 | 0.071 | 1.020 | 0.300 | 1.529 | 0.051 |
| Wide | Shim | 16.907 | 1.348 | 0.393 | 0.190 | 1.660 | 0.276 | 2.093 | 0.051 |
| Wide | GraphQL.js | 24.830 | 3.282 | 0.017 | 0.088 | 2.333 | 0.168 | 2.843 | 0.100 |
| 10,000 rows | Native | 9.323 | 0.806 | 0.008 | 0.065 | 0.844 | 0.222 | 3.655 | 0.662 |
| 10,000 rows | Shim | 17.642 | 0.814 | 0.015 | 0.181 | 1.271 | 0.198 | 3.889 | 0.651 |
| 10,000 rows | GraphQL.js | 25.578 | 2.263 | 0.013 | 0.088 | 1.871 | 0.102 | 11.279 | 1.200 |

Read module load as the largest engine-controlled stage. The load
hook sees 10 files (335 KiB of source) for native, 24 (552 KiB) for the
shim, and 170 (625 KiB) for GraphQL.js. The shim loads the core plus
14 compatibility files. Its extra import time accounts for about 80%
of the wide first-byte difference from native. The shim eagerly builds
an empty native schema for its specified scalar facade at import
(0.57–0.62 ms), then compiles five input and five output scalar plans
(0.11 ms combined). The rest of the import interval includes module
resolution, reading, compilation and evaluation. The file counts
describe the import graph and do not time each of those activities
separately.

Keep schema construction separate from first-use work. Building the
native schema freezes definitions and indexes fields, directives
and possible types. Native build exclusive of SDL parsing takes
0.94–0.96 ms for the Mercurius schema and 0.61 ms for the list schema.
Wrapping the shim schema takes 0.06 ms. Its public field views are
built on first access, including about 0.25 ms during hook binding on
hello and wide and 0.16–0.20 ms during execution on wide and the list.
On first execution the shim also constructs the schema's resolver
coordinate table and per-operation routes, measured together at
0.34–0.42 ms exclusive of field views and scalar hook discovery. The
schema scalar registry takes 0.02–0.06 ms. GraphQL.js performs its
first full schema validation in document validation (0.61 ms for
the list, about 0.95 ms for hello and wide). Its repeat schema check
at execution takes about 0.001 ms.

Measure compiled coercion slots in the first execution. Compiler calls
take 0.24 ms native and 0.19 ms shim on wide, which supplies the
literal default for `limit`. They take about 0.01 ms on the list.
After planning, the projector accounts for 2.69 ms native and 3.03 ms
shim on 10,000 rows. Separate first-request V8 runs with
`--trace-opt --trace-osr --trace-deopt` show the projector scheduled
and compiled for TurboFan during the native and shim runs. Stock
compiles `completeValue` and requests on-stack replacement in
`completeIterableValue`. These traces establish that the first
execution pays for cold code while tiering starts. They do not
establish a per-row compilation cost.

#### Cold-start trials

Screen each change independently with six mirrored pairs. Each arm
in each pair uses six new workers per fixture, for 36 launches per
engine and fixture per arm. Stock and native run unchanged alongside
each shim arm. The paired percentage is the median difference in
latency between paired lap medians, with its observed range.

| Trial | Fixture | Base first byte, ms (range) | Trial first byte, ms (range) | Paired latency change (range) |
| --- | --- | ---: | ---: | ---: |
| Defer specified-scalar input compilation | Hello | 54.83 (52.96–61.62) | 54.06 (52.07–55.90) | −1.52% (−3.05% to −1.20%) |
| Defer specified-scalar input compilation | Wide | 57.13 (54.94–61.14) | 55.91 (53.99–61.80) | −2.02% (−3.35% to +0.54%) |
| Defer specified-scalar input compilation | 10,000 rows | 58.95 (57.23–63.24) | 58.15 (56.98–64.22) | −0.70% (−3.61% to −0.08%) |
| Drop external side-effect-only imports | Hello | 54.96 (53.10–62.21) | 54.16 (53.03–63.31) | −1.29% (−2.51% to +1.46%) |
| Drop external side-effect-only imports | Wide | 57.00 (54.96–60.74) | 56.47 (54.78–62.24) | −1.29% (−1.84% to +1.53%) |
| Drop external side-effect-only imports | 10,000 rows | 58.51 (57.18–68.80) | 58.33 (57.04–62.98) | −0.38% (−0.99% to +2.20%) |

Retain eager specified-scalar setup. The lazy trial kept public scalar
objects and deferred the common empty schema and each input plan to
the first public input-coercion call. The three fixtures made no such
call. The shim module interval fell by 0.70–0.90 ms. On the list,
first schema build rose from 0.83 to 0.95 ms and first execute rose
from 3.90 to 4.19 ms (paired +7.49%, with all six pairs slower).
Part of the import saving moved to first use of schema-building code.
First-byte medians improved on all three fixtures. Every paired
median improved on hello and the list; wide is the only fixture whose
paired range crosses zero. The list's slower first execution decides
against the trial. Leave the public scalar call path as built.

Keep the existing shim chunk layout. The Rollup trial suppressed
side-effect-only dependencies on externals, whose package manifests
declare `sideEffects: false`. It rearranged reexports and chunks
without reducing the 24 files actually loaded. The module interval
fell by 0.11–0.23 ms. Wide first execution took 2.34 ms against
2.08 ms, a paired +11.98% (all six pairs slower), and the paired
first-byte ranges cross zero on all three fixtures. The changed
chunk layout and execution movement are observed together. The
measurements do not isolate a V8 mechanism for that movement.

Keep the runtime and package layout as measured at `c979aee`.
The first-execution regression rejects lazy scalar setup. The
first-byte screen rules out the Rollup side-effect import trial.
Both stop before the full performance acceptance gates. The loader graph dominates the
remaining native-to-shim difference. Preserve shared ESM/CommonJS
class and rule identity while assessing any future packaging change.

### Independent validation and routing review

The independent review of `3aeb22f..4c30346` found no correctness
regression in the cursor-entry fold, configured merge gate or
scope-based path recipes. Keep the conservative merge admission.
Only fields in the same response-key group can conflict, including
when their field directives differ. Repeated aliases in one set or any
unresolved spread or inline fragment enable the full merger. The
cursor reports the same two checks before subsequent field hooks, so
caps preserve diagnostics in the same order. Configured validation
still runs those checks through rule hooks (LLP 0008).

Keep a separate child map per concrete parent selection scope
(LLP 0011). Identical aliases in different parents reach different trie
entries, and numeric list indices neither advance the recipe nor
receive a typename. Existing fallbacks for abstract parents,
unresolved fragments and repeated keys remain appropriate. The
review did not establish a regression from the older root-typename
fallback. The reported allocation reductions in LLP 0011 refer to the
specified measurements, including the unchanged bare execution row
that does no validation.

The review also noted a pre-existing difference on
`{ count { name } }` with `count: Int`. A direct GraphQL.js 17.1
comparison confirms that stock reports the invalid leaf selection and
skips validating fields inside it. The shim additionally reports that
`name` is undefined on `Int`, the rule reading covered by
[merge.test.ts](../packages/validation/src/merge.test.ts).
With `maxErrors: 1` the shim reports the parent error and the cap
sentinel while stock returns only the parent error. This difference
does not come from the cursor fold or the configured merge gate. The
review leaves diagnostics and the public differences table as they are.

### Attribution of the shim's cold imports

Use [cold-import.mjs](../bench/cold-import.mjs) on a production build.
From `bench`, run `pnpm exec node cold-import.mjs <native|shim>
<esm|cjs> <raw|trace|init|cpu>` once per fresh process. Use the same
native package set as the first-byte worker. Alternate
native ESM → shim ESM → shim CommonJS → native CommonJS with the
reverse order. Measure 20 launches per arm and mode on `4c30346`,
Node 22.23.5, Apple M3 Ultra. The raw interval covers only the dynamic
imports or require calls. Trace hooks time synchronous resolution and
source loads, and the CommonJS compile-and-run hook subtracts nested
hooks. The trace is slower than the raw run and may take a different
loader path. Compare one mode at a time.

| Public entry | Raw import median, ms (range) | Traced import, ms | Resolution, ms (calls) | Load, ms (files) | CommonJS compile + run, ms |
| --- | ---: | ---: | ---: | ---: | ---: |
| Native ESM | 9.18 (8.87–10.42) | 9.46 | 4.55 (24) | 0.53 (10) | — |
| Native CommonJS | 8.67 (8.58–10.07) | 9.13 | 4.25 (24) | 0.31 (10) | 4.27 |
| Shim ESM | 17.29 (16.88–18.83) | 18.12 | 6.93 (100) | 0.61 (24) | 8.49 |
| Shim CommonJS | 15.09 (14.71–18.01) | 15.83 | 6.68 (99) | 0.85 (23) | 8.14 |

Compare formats before choosing a target. Of the raw 8.11 ms ESM
difference, 6.42 ms remains with both arms in CommonJS. In the
CommonJS trace the shim adds about 2.43 ms in resolution, 0.54 ms
in source loads and 3.88 ms in compile-and-run. These are differences
between stage medians. In separate 50 µs CPU samples, Node's
`wrapSafe` accounts for 6.88 ms per shim ESM launch on average, against
3.71 ms in ESM compilation for native and 3.61 ms in `wrapSafe` for
native CommonJS. Shim ESM adds a mean 1.16 ms across the CommonJS
export lexer's `parseCJS` and `parseSource`. The raw ESM-to-CommonJS
difference also includes the ESM bridge and its resolution work.
Sampled compiler and lexer times overlap the traced stages. Use them
to attribute the stages, without adding them to the wall time.

Read per-file medians from the shim ESM trace. Hashes in private
chunk filenames are omitted below. File loads account for under
0.08 ms per row. Resolution is grouped by resolved target across
callers. Compare the shared core's CommonJS compile-and-run column
to native CommonJS to separate it from the compatibility files.

| Loaded module | Shim resolution, ms | Shim CommonJS compile + run, ms | Native CommonJS compile + run, ms |
| --- | ---: | ---: | ---: |
| AST | 2.068 | 0.093 | 0.089 |
| Errors | 1.119 | 0.064 | 0.045 |
| Schema | 0.611 | 1.235 | 1.212 |
| Executable parser | 0.529 | 0.363 | 0.374 |
| Printer | 0.314 | 0.123 | 0.112 |
| Values | 0.198 | 0.215 | 0.278 |
| Validation | 0.177 | 0.838 | 0.896 |
| Visitor | 0.169 | 0.111 | 0.126 |
| SDL parser | 0.139 | 0.117 | 0.172 |
| Execution | 0.119 | 1.027 | 0.956 |
| Shim ESM entry | 0.808 | — | — |
| Shim CommonJS entry | 0.088 | 0.688 | — |
| Shim scalar hooks and schema views | 0.034 | 1.340 | — |
| Shim AST conversion | 0.068 | 0.609 | — |
| Shim execution | 0.030 | 0.446 | — |
| Shim lexer and errors | 0.200 | 0.360 | — |
| Shim validation | 0.067 | 0.291 | — |
| Shim parser entry | 0.030 | 0.166 | — |
| Shim value adapters | 0.040 | 0.140 | — |
| Shim schema build facade | 0.025 | 0.095 | — |
| Shim source | 0.141 | 0.055 | — |
| Shim utilities | 0.031 | 0.054 | — |
| Shim spread walker | 0.049 | 0.043 | — |
| Shim AST entry | 0.045 | 0.017 | — |

The compatibility modules add about 4.3 ms of compile-and-run when
summing their row medians. Common core compile-and-run stays close
between arms. In native traces, the largest resolution totals are AST,
schema and SDL parser (1.23, 1.01 and 0.53 ms in ESM). In the shim ESM
trace the core AST and errors resolve from more callers. The repeated
loads resolve the same files and do not create extra module instances.

Use `init` separately to time executed top-level statements instead
of treating the entire file's compile-and-run time as eager
initialisation. These are medians from 20 fresh shim ESM workers with
timing anchors around statements in the built files. Groups include
closure and object construction between anchors. They are a
targeted attribution of eager work, with different overhead from
the raw and CPU-only runs.

| Top-level work | Shim µs (range) |
| --- | ---: |
| Core schema builtins, directives, introspection types and meta fields | 380 (355–437) |
| Core's four default validation schedules | 129 (118–152) |
| Core executor's quiet abort signal | 42 (38–49) |
| Shim's empty native schema for specified scalars | 759 (729–957) |
| Five shim specified scalar objects and their ten coercion plans | 180 (174–244) |
| Shim AST conversion layouts and visitor keys | 128 (125–164) |
| Root CommonJS export assignments | 102 (97–115) |
| Shim specified directives and three meta-field definitions | 89 (84–124) |
| Shim specified-rule adapters and dispatch arrays | 41 (39–56) |
| Shim directive location object | 14 (13–22) |
| Shim token kinds and punctuation set | 9 (8–12) |
| Shim lexer regex literals | 6 (5–10) |

Core schema builtins, schedules and the idle signal also run in
native. Beyond the empty schema and scalar setup, the measured
shim-specific eager statements account for about 0.39 ms above.
The AST keys, directive objects and rules are exposed through the
current public entries. The shim's introspection schema views and
per-schema routing tables stay lazy. Keep the focus on import-graph
cost, which is larger than these statement groups.

#### Coalesce compatibility chunks

Group the shim schema, value and feature-profile sources with their
dependencies in one Rollup chunk. Keep the existing public entries and
shared CommonJS implementation. Rollup's explicit-members-only
variant creates new cycles between the lexer, schema and value chunks.
Use the transitive variant for measurement. It reduces the shim ESM
trace from 24 files and 100 resolutions to 15 files and 54 resolutions,
with median resolution time falling from 6.93 to 5.39 ms. The identity
probe compares the export list at every declared entry and checks
identity across load formats and deep imports, once root-first and
once deep-first. Both orders pass. All response hashes match.

Run six mirrored pairs of six workers per fixture per arm. Repeat the
list independently after the full screen. The last two columns use
paired lap medians with observed ranges of their differences.

| Fixture | Base first byte, ms (range) | Trial first byte, ms (range) | Paired first-byte change (range) | Paired first execute change (range) |
| --- | ---: | ---: | ---: | ---: |
| Hello | 57.42 (53.52–75.72) | 53.13 (50.76–60.82) | −4.10% (−17.67% to −3.61%) | −1.08% (−13.32% to −0.43%) |
| Wide | 56.62 (55.09–71.49) | 54.99 (52.93–60.79) | −3.28% (−14.34% to −1.51%) | +0.40% (−12.31% to +0.78%) |
| 10,000 rows | 59.68 (57.00–73.73) | 57.48 (55.33–60.62) | −3.96% (−16.98% to −0.95%) | +6.76% (−4.42% to +9.45%) |
| 10,000 rows, repeat | 58.85 (57.22–64.59) | 57.07 (55.16–61.93) | −2.32% (−7.62% to +0.44%) | +9.58% (+6.80% to +11.13%) |

Reject the chunk change on first execution. In the dedicated repeat
the same 10,000-row shim execution took 3.91 ms against 4.29 ms.
Unchanged native execution took 3.68 ms in both arms. The shorter
import recovers 1.9 ms, but the cost of the first list operation is
part of the acceptance bar. Separate V8 traces (12 workers per arm)
show five scavenges on every launch, with total median pauses of
1.38 and 1.48 ms. Both arms optimise `project`, with no projector
deopt or on-stack replacement entry observed. The baseline has a
Node path-normalisation deopt that goes away in the trial. These
traces do not isolate the cause of the execution loss. Retain the
existing chunk layout and stop before the full performance acceptance
gates.

### Fixed breadth field schedules

Compare `1b53b67` and `5fc1cfd` on Node 22.23.5 on the same host.
Run a fresh process per arm in each order. Hot runs reuse a parsed and
validated document. Fresh runs parse and validate a new document before
executing it. Assert the response digest in every arm. Run all 78 native
fixtures at both temperatures, using three 90 ms laps per process, and
repeat flagged rows with five 330 ms laps. All 624 initial responses
match. The longer repeats find no reproducible throughput loss. The
standing shim scoreboard passes all 30 rows. Its lowest mirrored ratio
is 1.349× GraphQL.js 17.1.

Use three 330 ms laps after 500 ms warmup for the direct target replay.
These are pooled medians and observed ranges, in operations per second.

| Fixture | Engine | Baseline | Reuse | Mirrored change |
| --- | --- | ---: | ---: | ---: |
| Deep 18, hot | Native | 107,491 (104,475–108,315) | 203,416 (196,877–210,095) | +88.9%, +93.8% |
| Deep 18, hot | Shim | 93,485 (92,768–96,633) | 165,891 (164,391–170,024) | +75.8%, +78.1% |
| Multi-root, hot | Native | 428,451 (412,115–432,863) | 681,327 (666,323–696,270) | +57.4%, +61.9% |
| Multi-root, hot | Shim | 363,606 (345,479–379,613) | 495,085 (478,345–538,469) | +34.5%, +39.1% |
| Multi-root, fresh | Shim | 39,146 (36,844–39,686) | 39,301 (37,457–40,107) | +2.8%, −1.2% |
| Flat 1,000, hot | Shim | 7,825 (7,619–7,867) | 7,867 (7,713–7,902) | −0.4%, +1.1% |

Check packed shim tails against the baseline in both orders. Hot
multi-root gains 7.7% and 1.7%, with p99 at 3.029 → 2.823 ms and
2.661 → 2.795 ms. Cold hello p99 is 5.199 → 5.231 ms and
5.307 → 5.239 ms. Cold wide p99 changes +5.4% and −27.0%.
The longer cold deep-tree repeat gives +62.2% and −0.5% throughput
with −47.2% and +13.7% p99. Its throughput and p99 ranges overlap.
Use the mirrored results to distinguish the loss in one order from a
repeatable tail regression.

Keep schedule admission at the first ordinary breadth collection
in each engine. Reject the narrow width cutoff and the earlier
concrete-scope promotion on fresh catalog 768×1. The latter loses
6.3% and 10.3% in longer pairs. Reject the private plan-cache-hit
variant on hot default-property rows. Its longer repeats lose
3.6% and 5.4% on flat 50,000, and 5.6% and 5.8% on the 24×512 tree.

Keep the schedule implementation separate from the ordinary planner.
The earlier scope-local candidate loses 15.7% and 14.4% on the default
24×512 tree when both bundles run from the same path. The emitted JS
projector is identical, but TurboFan emits 6,240 → 6,696 bytes and
118 → 142 deopt points for its reoptimised function with the same
seven inlined functions. The default-property CPU profiles sample
the projector and no breadth collector frames. The standalone
schedule-module trial restores the projector's bundle position
and clears that tree control in the longer repeat (−0.4%, −0.6%).
Its per-scope admission still loses on fresh Deep 5 (−16.7%, −14.2%).
Choosing the isolated collector once per engine clears the cold
target in the longer targeted pair (+2.0%, −1.4%). See
[LLP 0010](0010-incremental-delivery.guide.md) for staged collection's
separate execution contract.

### Unified lazy resolver info

Compare with `3c15e5c` on Node 22.23.5. Run fresh worker processes
in both orders and verify each response hash. For the longer direct
control, warm for 1,100 ms and measure four 650 ms laps. Hot requests
reuse parsed and validated documents. Fresh requests parse and validate
a new document.

Use inherited lazy metadata for every resolver callback. The shim
shares one accessor prototype across ordinary, editable, incremental
and subscription execution. The old nested-array route spent 28.6%
of CPU samples in path recording and 7.8% in info construction over
1,407 callbacks per operation. Keep linked path identity when metadata
is read. Each retained subscription view keeps the path scope from
its event. Ordinary queries allocate their path index on demand.
[Resolver info](0011-graphql-js-shim.guide.md#lazy-resolver-info)

Keep frozen input records in their existing native representation.
Reuse ordered entries for native-owned variable objects within a
shim execution. Each callback still receives writable container
copies. Keep scalar hook values opaque and read live public enum
values. [Argument adaptation](0011-graphql-js-shim.guide.md#variable-and-argument-adaptation)

| Shim workload | Baseline ops/s (range) | Candidate ops/s (range) | Mirrored change |
| --- | ---: | ---: | ---: |
| Nested arrays, hot | 2,574 (2,424–2,583) | 8,550 (8,099–8,642) | +235.1%, +234.8% |
| Nested arrays, fresh | 2,036 (1,058–2,131) | 5,636 (4,335–5,756) | +148.3%, +201.6% |
| Mixed-192, hot | 3,364 (3,173–3,575) | 4,867 (4,816–4,968) | +39.5%, +50.4% |
| Mixed-192, fresh | 475 (453–527) | 521 (461–532) | +8.3%, +2.1% |
| Nested defer, hot | 112,479 (107,909–112,991) | 109,381 (103,777–114,262) | −5.7%, −0.2% |

The prototype-transition input allocator improves hot mixed-192 by
26.5% and 24.5% in isolation. V8 reports fast properties on its frozen
three-field record and dictionary properties on the original record.
With lazy info and entry reuse, the allocator variant loses 6.4%
and 8.8% on fresh catalog 72×48. Compare the two emitted bundles from
the same checkout path. That replay clears the apparent hot catalog
768×1, fresh flat 10,000, and fresh hello losses. Removing the allocator
gives −0.5% and −18.2% on fresh catalog 72×48, with overlapping ranges.
The isolated native allocator and indexed-info variants also give
mixed orders on that row.

Reject a native linked-path memo behind eager shim info. It gives
+1.9% and +0.5% on hot nested arrays and costs 10.6% on hot hello in
one order. Reject scalar-list slicing and cached copy slots. On top
of input-entry reuse they reduce hot mixed-192 gains to 11–17% and
10–12% over baseline respectively. Cached copy slots also cost
2.5% and 4.0% on fresh mixed-192. Separately bound variable slots
for lists give +36.6% and +35.1% on hot mixed-192, below the 37.8%
and 38.2% from entry reuse alone on the prototype-allocator trial.

Use 800 ms warmup and four 500 ms laps for the mirrored GraphQL.js
17.1 comparison. The response hashes match in both orders.

| Fixture | GraphQL.js ops/s (range) | Shim ops/s (range) | Mirrored ratio |
| --- | ---: | ---: | ---: |
| Nested arrays, hot | 5,245 (4,996–5,507) | 8,408 (7,530–8,469) | 1.509×, 1.570× |
| Nested arrays, fresh | 3,408 (3,366–3,429) | 5,712 (5,290–5,795) | 1.675×, 1.668× |
| Mixed-192, hot | 6,622 (6,446–6,675) | 4,837 (4,730–4,954) | 0.735×, 0.730× |
| Mixed-192, fresh | 359 (316–369) | 484 (425–530) | 1.463×, 1.257× |

Hot mixed-192 still spends time assembling native arguments and
materialising writable copies for each callback. GraphQL.js returns
the coerced variable value itself when substituting a variable into
an argument. This baseline shim still made per-callback copies.

Run packed Mercurius controls with two seconds of warmup and four
seconds of measurement. Use 64 connections for hello, wide and
mixed arguments, and four for nested arrays, custom scalars and
the callback tree. Check the response bytes before and after each
lap. Measure nested defer directly because packed Mercurius's legacy
incremental entry point is unavailable in the shim.

| Packed shim workload | Mirrored throughput change | Mirrored p99 change |
| --- | ---: | ---: |
| Cold hello | +4.9%, +5.3% | −0.5%, −4.6% |
| Hot wide | −0.7%, −0.2% | +37.6%, +4.7% |
| Hot nested arrays | +118.2%, +113.5% | −62.1%, −62.7% |
| Hot mixed-192 | +21.3%, +21.5% | −17.4%, −17.4% |
| Cold mixed-192 | +14.3%, +13.5% | −4.2%, −5.2% |
| Cold custom scalars | −1.3%, −27.2% | +1.4%, +90.1% |
| Cold callback tree | +2.7%, −2.3% | −12.3%, +10.4% |

Repeat the two flagged packed rows after four seconds of warmup and
nine seconds of measurement. Cold custom scalars change +5.7% and
−10.7% in throughput, with −6.9% and +17.0% p99. Hot wide changes
−0.1% and +0.4% in throughput, with −0.2% and +77.0% p99. Hot wide's
longer baseline tails range from 7.299 to 13.279 ms across orders.
The candidate tails are 12.919 and 13.247 ms. Report the low
baseline tail as well as the overlap.

On the native sweep, load the baseline and candidate output bundles
at the same checkout path. Test all 78 fixtures hot and fresh with
three 90 ms laps per process and two mirrored orders. All 624
response hashes match. Repeat the seven flagged rows with five
330 ms laps. No longer repeat has losses above 2% in both orders
or a separated slowdown range. The fresh 10-row tree changes
−1.1% and −11.4%, with observed ranges that overlap.

Run the standing 30-row parity matrix with the same version of stock
GraphQL.js. All rows pass in both orders. The lowest mirrored ratio is
1.365× on packed fresh flat 50,000 with callbacks. The additional
mixed-192 and nested-array comparisons above use separate controls.

A further nine-second packed wide repeat gives −0.2% and −1.2%
throughput, with −4.2% and +1.3% p99. Its p99 changes are
13.215 → 12.663 ms and 13.175 → 13.343 ms. The 77% observation
does not reproduce.

Use the same packed Mercurius worker setup to compare the two
additional hot fixtures with stock GraphQL.js 17.1. The JSON
response hashes match in both orders.

| Fixture | Stock req/s (range) | Shim req/s (range) | Stock p99 (ms) | Shim p99 (ms) |
| --- | ---: | ---: | ---: | ---: |
| Nested arrays | 3,052.5–3,301 | 4,991–5,029 | 2.163–2.591 | 1.335–1.353 |
| Mixed-192 | 3,686.5–3,794.5 | 2,628–2,857.5 | 32.927–33.759 | 43.327–48.927 |

In the candidate's hot mixed-192 CPU profile, bound argument
evaluation includes 21.9% of sampled time, shim input conversion
includes 20.4%, and shim resolver dispatch itself accounts for 18.6%.
Read the first two percentages as inclusive shares.

### Hot mixed-192 input conversion

At `f1617e7`, run the hot direct fixture in fresh Node 22.23.5
processes in both orders. Warm for 800 ms and collect four 500 ms
laps. Check the same response digest in each arm. The table gives
rounded median µs per operation in each order.

| Arm | First order | Second order |
| --- | ---: | ---: |
| Native | 108 | 119 |
| GraphQL.js 17.1 | 155 | 165 |
| Shim | 206 | 207 |
| Diagnostic, skip shim input conversion | 152 | 171 |
| Diagnostic, reuse a repeated input-object copy | 168 | 168 |
| Indexed entry copy | 201 | 207 |
| Spread the top-level argument map before adaptation | 209 | 226 |

The shim profile attributes 21.3% of sampled time to input
conversion inclusive, 22.5% to native bound argument evaluation
inclusive, and 19.2% to shim resolver dispatch itself. The two
conversion diagnostics recover most of the stock gap, but change
observable input behavior. With two aliases consuming the same
variable, mutating the first alias's list produces lengths 2 and 2
on GraphQL.js and 2 and 1 on the shim. Both preserve the raw
variable's original list. The shim's per-callback writable copies
and live enum adaptation are covered by the [shim tests](../packages/graphql-js/src/shim.test.ts).

Reject primitive-first type dispatch and exact-prototype routing.
Primitive-first dispatch costs 4.4% and 4.2%. Exact-prototype
routing costs 25.1% and 20.6%.
An indexed copy with scalar-list mapping gives +0.1% and −15.7%
latency on hot mixed-192 and +4.5% and −2.1% on fresh mixed-192
in the control replay. Those copy-preserving trials retain the existing
conversion.

The packed replay uses 64 connections and two seconds of warmup
before four seconds of measurement per arm. The response hashes
match. The stock arm serves 3,655–3,845 req/s at 32.2–36.0 ms p99.
The shim serves 2,811–2,813 req/s at 44.1 ms p99. Reusing the input
object in the diagnostic raises the shim to 3,001–3,202 req/s at
38.8–43.6 ms p99. Skipping input conversion reaches 3,045–3,311
req/s at 37.4–41.1 ms p99. A separate packed gap remains even with
input conversion bypassed.

### Share coerced inputs within the request

With request-local sharing enabled, repeat the same hot and fresh
fixtures on Node 22.23.5 with baseline and candidate bundles at the
same checkout path. Use 800 ms warmup and four 500 ms laps.
Compare response hashes in every arm.

| In-process mixed-192 latency, µs | Order A | Order B |
| --- | ---: | ---: |
| Hot baseline → sharing | 222.4 → 171.8 | 205.7 → 167.9 |
| Hot GraphQL.js 17.1 | 154.2 | 151.8 |
| Fresh baseline → sharing | 1,916.9 → 1,858.4 | 2,019.1 → 1,896.1 |

In the longer direct checks, cold hello changes +2.2% and −0.6%
in latency, fresh custom scalars +1.7% and +0.3%, and hot nested
arrays −0.3% and −2.4%. The observed ranges overlap.

| Packed hot mixed-192 | Order A | Order B |
| --- | ---: | ---: |
| Baseline → sharing, req/s | 2,854 → 2,944 | 2,804 → 3,206 |
| GraphQL.js 17.1, req/s | 3,471 | 3,272 |
| Baseline → sharing, p99 ms | 44.35 → 41.79 | 44.29 → 38.40 |
| GraphQL.js 17.1, p99 ms | 36.29 | 38.30 |

Use 64 connections and two seconds of warmup before four seconds
of packed measurement. Cold mixed-192 throughput rises 0.8% and
1.0%. Its p99 changes +34.5% and −3.8%, with overlapping ranges.
Hot wide throughput moves +0.8% and −4.2%, and p99 ranges overlap.

The packed Mercurius 16.13.0 hook probe starts with a valid Int
variable of 1. Replacing the variable map in `preExecution` gives 2.
Editing the original map in place gives 3. Editing it to an invalid
value yields a coercion error. The native runner validates the
document and executes one pass of variable coercion. A prepared
native execution value would carry the coerced snapshot and its
schema, operation and scalar bindings together.

Before the hook snapshot, the shim ran the input scalar once for
execution and again to rebuild the `asyncWorkFinished` arguments.
A probe with one custom scalar variable observes one
call against GraphQL.js 17.1. The hook is absent from the mixed-192
benchmark. See [the shim hook](../packages/graphql-js/src/execution.ts)
and [argument adaptation](0011-graphql-js-shim.guide.md#variable-and-argument-adaptation).

The standing shim matrix passes all 30 rows, with a lowest paired
ratio of 1.275× for packed hot hello. The mixed-192 row is an
additional comparison. The native executor, values, and runner
runtime bundles are byte-identical in the sharing comparison.

A baseline native stream probe returns three items from one resolver call.
It passes a variable-bearing literal to a custom scalar argument.
The scalar literal hook runs once with ordinary completion and
three times with `@stream(initialCount: 1)`. The initial field
and each detached item prepare the same field arguments. The
duplicate occurs at the completion-engine boundary.
[Stream item entry](../packages/execution/src/engine.ts)

### Aligned shim argument maps

Measure against `1d7598f` with fresh Node 22.23.5 processes and
matching response hashes. Keep source and built bundles at the same
checkout path across both orders. For the direct screen, use 800 ms
warmup and four 500 ms laps. Report order-specific medians and the
observed range across both orders.

The baseline hot mixed-192 CPU samples attribute 20.7% of self
time to native bound-argument evaluation, 19.4% to shim resolver
dispatch, 8.8% to input adaptation, and 11.5% to the fixture's
resolver body. The diagnostic that skipped input adaptation while
still producing a fresh outer map took 129.2 and 141.6 µs versus
169.7 and 168.5 µs. Removing info construction took 169.6 and
163.5 µs in the same orders. The adaptation bypass only works
for the probe as written. The shipped bridge retains resolver
values and each call's map. Selecting scalar list item copies
or bypassing enum adaptation in isolation gave no repeatable gain.

| Direct latency in µs | Baseline A / B (range) | Aligned A / B (range) | GraphQL.js 17.1 A / B (range) |
| --- | ---: | ---: | ---: |
| Hot mixed-192 | 185.90 / 181.43 (166.52–199.18) | 149.42 / 146.81 (145.47–159.58) | 159.63 / 151.03 (149.67–167.61) |
| Fresh mixed-192 | 2,040.27 / 2,072.09 (2,005.82–2,188.41) | 1,956.31 / 2,070.18 (1,909.39–2,166.90) | — |
| Hot wide with variables | 32.00 / 32.32 (31.57–34.60) | 32.07 / 32.74 (31.56–33.01) | — |
| Fresh hello | 10.42 / 10.02 (9.82–10.80) | 10.24 / 10.13 (10.00–11.37) | — |

Use the one-pass [aligned argument map](0011-graphql-js-shim.guide.md#variable-and-argument-adaptation)
for matching multi-argument layouts. A layout allocation and scalar
classification for lone argument fields increased the variables
control by 2.6% and 3.1%. Keep the original adaptation for those fields.
The two former duplicate coercion sites above each call the tested
scalar once with the [stream handoff](0010-incremental-delivery.guide.md)
and [shim hook snapshot](0011-graphql-js-shim.guide.md#variable-and-argument-adaptation).

In packed Mercurius at 64 connections, use two seconds of warmup,
then measure for four seconds per worker. The hot mixed-192 arm
retains the same response hash and improves in both orders. Its
throughput remains below stock on this request boundary.

| Packed hot mixed-192 | Order A | Order B |
| --- | ---: | ---: |
| Baseline → aligned, req/s | 3,246 → 3,326 | 3,099 → 3,305 |
| GraphQL.js 17.1, req/s | 3,775 | 3,565 |
| Baseline → aligned, p99 ms | 38.46 → 36.80 | 39.74 → 36.77 |
| GraphQL.js 17.1, p99 ms | 32.61 | 34.18 |

Replay the packed CommonJS executors in process with the same document
and response hash. Aligned execution takes 150.13 and 150.65 µs versus
157.79 and 157.04 µs for stock. Add the separate variable preflight
that Mercurius calls on this query to both arms. Aligned execution plus preflight
takes 205.46 and 209.73 µs versus 178.02 and 179.59 µs for stock.
Preflight alone takes 56.30 and 57.67 µs in the shim and 21.38 and
20.91 µs in stock. The packed shim profile attributes 56.0% of
preflight samples to `variableMetadata` self time and 3.8% to
`inputValue` self time. The extra cost is in the public variable
metadata of the separate preflight call. Keep each call's coercion
independent across the Mercurius `preExecution` boundary.

Use the [native variable layout](0011-graphql-js-shim.guide.md#variable-and-argument-adaptation)
to skip public AST reads without a declared default. Create fresh
public wrapper and signature objects. Use the previous named type
for adjacent definitions with the same type name during one metadata
build with the standard schema method. The layout and scalar
pass-through screen took 33.11 and 32.75 µs. The separate type-lookup
probe took 25.40 and 27.57 µs, versus 35.30 and 37.89 µs in its
paired controls. In the final clean build the isolated shim preflight
takes 26.09 and 26.79 µs, versus 21.00 and 21.99 µs in GraphQL.js.

Repeat packed hot mixed-192 with three seconds of warmup and seven
seconds of measurement. Keep the 64 connections and response hash.

| Packed hot mixed-192, final | Order A | Order B |
| --- | ---: | ---: |
| Baseline → updated shim, req/s | 3,264 → 3,656 | 3,201 → 3,768 |
| GraphQL.js 17.1, req/s | 3,781 | 3,867 |
| Baseline → updated shim, p99 ms | 38.02 → 33.02 | 38.50 → 32.64 |
| GraphQL.js 17.1, p99 ms | 32.58 | 31.92 |

| Packed CommonJS replay, µs | Baseline A / B (range) | Updated A / B (range) | GraphQL.js 17.1 A / B (range) |
| --- | ---: | ---: | ---: |
| Execute | 171.51 / 170.83 (166.44–175.01) | 151.65 / 154.96 (147.85–158.87) | 156.98 / 150.87 (149.99–169.41) |
| Preflight then execute | 219.19 / 230.00 (218.57–239.13) | 183.32 / 181.86 (179.43–198.21) | 176.83 / 183.03 (175.36–188.50) |

The final packed throughput is 2.6–3.3% below stock with p99
1.4–2.3% higher. The isolate that includes preflight has overlapping
ranges. The remaining isolated preflight difference is about 5 µs.

| Packed control | Baseline A / B, req/s | Updated A / B, req/s | Baseline A / B, p99 ms | Updated A / B, p99 ms |
| --- | ---: | ---: | ---: | ---: |
| Fresh mixed-192 | 282 / 276 | 396 / 397 | 1,903 / 1,920 | 1,456 / 1,449 |
| Fresh hello | 28,568 / 28,264 | 28,080 / 27,968 | 5.11 / 5.23 | 5.52 / 5.36 |
| Hot wide | 9,428 / 9,552 | 9,522 / 9,480 | 13.30 / 7.23 | 12.67 / 13.31 |
| Hot wide with variables | 9,346 / 9,688 | 9,394 / 9,330 | 12.23 / 7.22 | 11.90 / 13.19 |
| Fresh custom scalars | 456 / 362 | 465 / 490 | 19.28 / 26.70 | 15.54 / 14.12 |
| Fresh deep tree | 371 / 338 | 353 / 333 | 18.70 / 30.99 | 25.78 / 20.67 |

Repeat fresh hello with four seconds of warmup and nine seconds
of measurement in two mirrored pairs. Throughput medians pool
to 28,288 and 28,372 req/s. Baseline p99 was 5.10 and 5.02 ms
in the first pair and 5.32 and 5.13 ms in the second. Updated p99
was 5.09 and 5.71 ms, then 5.01 and 5.41 ms. The p99 windows overlap
and neither pair shows an increase in both orders.

Only observe a prepared variable map when it differs from the
empty-variable sentinel. Reading the observer slot unconditionally
slowed native hot Deep 1 by 5.6% and 5.0% in the longer control.
The sentinel check measured +0.3% and +0.2% in throughput for
that row. The shim completion hook already uses the empty snapshot
for operations without variables.

Run the 78 native fixtures hot and fresh in both orders with
three 65 ms laps per process. All 624 response hashes match.
Repeat the 15 flagged rows with four 270 ms laps. Fresh flat 100
default properties is the one row still flagged there. With five
520 ms laps it measures −1.9% and +6.0% throughput in the two
orders. Its final baseline and updated ranges overlap. Hot
nested defer measures +1.9% and +3.9% on the longer rerun.

The 30-row shim parity matrix against GraphQL.js 17.1 passes
both orders on every row. Packed hot hello sets the lowest
paired ratio at 1.366×. Report mixed-192 separately because it
is outside that matrix.

### Primitive writes in short breadth columns

Compare `a844c11` with extending the general default-property prefix
to short scalar and enum columns. The canonical built-in loops keep
their existing width threshold. The direct scoreboard runs a fresh
process per arm and fixture on Node 22.23.5 on Apple M3 Ultra. Each
fixture runs in baseline, updated, updated, baseline order. Allow 450 ms
of warmup and take three 260 ms laps per process. Each pair checks the
same response digest. Hot runs reuse the validated document. Fresh
runs time parse, validation and execution.

| Fixture | Engine | Baseline ops/s | Updated ops/s | Paired changes |
| --- | --- | ---: | ---: | ---: |
| Multi-root, hot | Native | 675,578 | 693,551 | +3.2%, +1.4% |
| Multi-root, fresh | Native | 57,835 | 58,269 | -1.0%, +2.5% |
| Hello, hot | Native | 11,987,319 | 12,110,943 | -1.5%, +2.3% |
| Deep 18, hot | Native | 215,264 | 214,075 | -0.6%, -0.5% |
| Wide, hot | Native | 31,358 | 31,435 | +2.6%, -3.5% |
| Flat 50,000 defaults, hot | Native | 460 | 459 | +0.1%, +0.1% |
| Flat 50,000 callbacks, hot | Native | 182 | 183 | -3.3%, +2.6% |
| Tree in list, hot | Native | 1,016 | 1,011 | +1.6%, -1.5% |
| Custom scalars, hot | Native | 1,101 | 1,105 | +1.2%, -0.6% |
| Nested defer, hot | Native | 116,438 | 119,293 | +0.7%, +3.0% |

The full canonical prefix trial gained 12.0% and 10.2% in hot
native multi-root and lost 4.4% and 3.7% on the native deep tree.
Combining
the general prefix with early fixed root dispatch gained 6.6%
and 5.7% in the longer native multi-root repeats but lost 2.7%
and 3.7% on native flat 50,000 callbacks. A separate trial read
default properties before allocating a position in the general
resolver loop. With the same early root dispatch, it gained 6.1%
and 4.9% on hot native multi-root in the longer repeats. The
nested-defer comparison moved -8.1% and +3.9%. Retain the
narrower change at the ordinary field frontier.

### Multi-root allocation and queue controls

Profile hot native Dashboard with the short-column change. Sample one
isolated Node 22.23.5 process for five 850 ms timing laps after warmup.
Self samples account for 13.8% in the default-property prefix, 9.6% in
object-array completion, 11.7% in per-object dispatch, 4.8% in queue
drain and 3.5% in engine construction. Coercion and argument-plan
dispatch appear separately. Inlining and startup affect attribution.

The queue control keeps the first two distinct ready depths inline
until competing groups at one depth or a third depth promote the
request to the existing maps. Its narrower variant also starts an
isolated list root on the original queue. Both preserve the shallowest
ready depth, group insertion order and loader drain boundaries. Compare
against the short-column build in separate processes in both orders
with 450 ms warmup and three 255 ms laps. The broad variant increases
hot native multi-root by 3.0% and 4.7%, and deep 18 by 10.0% and 16.8%.
It reduces flat 50,000 callback throughput by 7.4% and 4.9%. With the
list restriction, multi-root gains 1.8% and 4.8% and the large callback
case still loses 4.5% and 2.9%. Reject both representations on
performance grounds.

Use a handwritten fixed-shape control to estimate the cost of request
coercion and response allocation independently of scheduling. It
calls the same root resolvers, retains built-in output coercion, and
matches native data and prototypes at limits 0, 1, 2, 4, 8 and 100.
Each value below pools five 350 ms laps from each of two fresh
processes in mirrored order after 650 ms warmup.

| Dashboard control | Median ops/s |
| --- | ---: |
| Native executor, short columns | 695,597 |
| Fixed resolver and output walk, standard input coercion | 1,492,602 |
| Fixed walk, fused valid Int input and frozen argument record | 1,617,962 |
| Fixed walk, static output literals with null prototypes, standard input coercion | 2,376,446 |
| Fixed walk, computed response keys with null prototypes, standard input coercion | 781,386 |

The fixed controls measure valid inputs and exclude general resolver
dispatch, settlement, and failure handling. They isolate record layout
as well as queue work. The gap between static and computed writes
does not establish that the interpreter can obtain the static record
layout for arbitrary response keys. The 4× target from the original
675,578 ops/s baseline is about 2.70 million ops/s.

### Crossed input and response-layout controls

Run the same Dashboard resolver calls and built-in result coercers with
static or computed response keys and standard or fused input coercion.
Both fused arms use the same frozen null-prototype argument record.
They close over this operation's Int variable and default, and use the
native executor for invalid input. Check results at limits 0, 1, 2, 4,
8, and 100, plus missing, null and out-of-range inputs. Each cell pools
five 350 ms laps from each of two fresh Node 22.23.5 processes in
mirrored order after 650 ms warmup.

| Variant | Valid ops/s | Defaulted ops/s | Invalid ops/s |
| --- | ---: | ---: | ---: |
| Native executor | 686,548 | 689,812 | 7,288,426 |
| Static keys, standard input | 2,199,760 | 2,155,166 | 5,565,184 |
| Static keys, fused input | 2,404,365 | 2,439,047 | 6,947,440 |
| Computed keys, standard input | 777,767 | 794,250 | 5,475,769 |
| Computed keys, fused input | 795,674 | 793,236 | 6,237,552 |

The best valid median is about 416 ns per request. The fixed arms
still exclude general scheduling, resolver metadata, settlement and
failure handling. The invalid cohort times each control's check and
native fallback. Treat 4× as a reference point for the experiment.
Throughput gains below it still qualify for investigation.

### Isolated response-record construction

Supply precomputed primitive values and retain 128 records in a ring.
Compare static literals, computed literals, and allocation followed by
ordered assignments. Set the result prototype to null in each arm.
Stable calls use one pair of keys. Rotated calls use eight ordered
pairs, including reversed fields and `__proto__`. Check enumeration
order and own writable, configurable, enumerable descriptors. Pool
four 250 ms laps from each of two fresh processes after 400 ms warmup.
These rates count two-field records.

| Builder | Stable records/s | Rotated records/s |
| --- | ---: | ---: |
| Static literal | 33,506,112 | |
| Computed literal | 30,092,810 | 5,909,183 |
| Allocate and assign | 33,707,532 | 22,595,224 |

Separate V8 diagnostics find fast properties on all 128 retained
records for every arm. Stable builders produce one receiver map.
Both rotating builders produce eight. GC interval estimates are
about 40 allocated bytes per static record versus 56 for either
dynamic builder, including with rotated keys. The assignment sites
go from monomorphic in the stable run to megamorphic in the rotating
run. The IC log does not expose comparable computed-literal stores.
The large rotating throughput gap persists with similar measured
allocation and fast-property outcomes. This does not identify the
instruction-level cause. Keep ordered assignment for arbitrary keys.

### Fixed-field lookup and deferred row positions

Test separate bundle variants against the retained short-column
engine. The lookup variant reads an admitted fixed schedule before
consulting the request-local map for ordinary queries. The deferred
variant retains the existing ready batches and response records, and
gives ordinary concrete root-list rows a shared parent, result and
required bit. Each row memoizes its position on first access. The
combined variant uses both changes. A separate counting run constructs
zero row positions for two primitive rows and two for the same rows
with a rich resolver. Both runs still allocate two queued targets.

For the size sweep, reuse validated Dashboard documents and vary the
list limit. The rotated case interleaves four alias combinations,
including `__proto__`. Each variant runs in its own process in each
order after 350 ms warmup and takes three 220 ms laps. Compare serialized
results for every document. The same differential witnesses compare
resolver and loader traces, null failure order, batch grouping, pending
settlement, array iterator cleanup, abort, retained paths and signals,
and concurrent requests with different variables and bindings.

| Rows and keys | Baseline ops/s | Fixed lookup | Deferred positions | Combined |
| --- | ---: | ---: | ---: | ---: |
| 0 stable | 1,144,558 | 1,223,490 | 1,131,621 | 1,203,839 |
| 0 rotated | 1,093,173 | 1,134,827 | 1,055,494 | 1,070,924 |
| 1 stable | 885,052 | 948,287 | 863,742 | 881,885 |
| 1 rotated | 761,988 | 859,196 | 765,400 | 837,959 |
| 4 stable | 666,208 | 733,836 | 680,256 | 718,397 |
| 4 rotated | 596,601 | 644,992 | 605,832 | 655,212 |
| 100 stable | 114,172 | 134,083 | 125,773 | 136,000 |
| 100 rotated | 114,048 | 133,945 | 139,067 | 137,869 |

Repeat selected direct scoreboard cases in both orders with four
350 ms laps after 600 ms warmup. The lookup bypass improves warm
native Dashboard by 9.4% and 7.2%, and deep 18 by 28.5% and 25.3%.
It slows fresh native Dashboard by 3.8% and 6.4%. Deferred positions alone move hot native
Dashboard +2.1% and -1.2%. They reduce position allocations, with a
target allocation still needed per row.

Restricting the fixed-schedule probe to engines that already select
the warm collector yields +6.6% and +4.2% on hot native Dashboard
and +25.5% and +26.1% on deep 18. Fresh Dashboard moves -1.3% and
-7.6%, and flat 50,000 callbacks fall 1.5% and 2.7% in the two
orders. Use three 300 ms laps after 500 ms warmup for this comparison.
Retain the existing engine dispatch and queue representation.

The earlier paired controls for the shim in these trials used a bundle
selector that intercepted only the ESM executor. The shim loads the
CJS executor. Those runs timed the same build in both arms, so exclude
them from decisions about the variants.

### Install fixed lookup at collector admission

Choose the fixed lookup method only when ordinary breadth collection
first selects the warm collector for a query. The first collection
keeps its request-local entry. Subsequent fixed hits can bypass that
entry, and misses and dynamic scopes use the ordinary lookup. A separate
counter run observed zero promotions in fresh native and shim Dashboard
and promotions in both hot routes. Skipping the cache write alone leaves
the repeated lookup in place and moved hot native Dashboard -1.7% and
-2.3% in the screen.

Compare the built change with the retained short-column engine in
mirrored fresh processes after 550 ms warmup and four 330 ms laps per
arm. The bundle selector handles ESM and CJS explicitly. The authored
response digest matches in each cell.

| Fixture | Baseline ops/s | Updated ops/s | Paired changes |
| --- | ---: | ---: | ---: |
| Dashboard fresh, native | 51,957 | 61,189 | +16.2%, +2.3% |
| Dashboard hot, native | 709,270 | 732,142 | +3.5%, +2.9% |
| Dashboard hot, shim | 589,190 | 596,337 | +2.2%, +0.4% |
| Deep narrow 18 hot, native | 213,880 | 255,938 | +19.0%, +19.3% |
| Flat 50,000 callbacks hot, native | 181 | 185 | +1.4%, +2.0% |
| Wide hot, native | 32,672 | 32,882 | +1.1%, -0.5% |
| Nested defer hot, native | 112,453 | 108,521 | +0.8%, +11.7% |
| Dashboard fresh, shim | 38,607 | 39,255 | +1.1%, +1.7% |

Fresh native Dashboard and nested defer vary by process order. The
nested-defer pooled median is lower while both process pairs favor
the update. The measured warm gain and absence of the earlier paired
fresh loss select installation at collector admission.
