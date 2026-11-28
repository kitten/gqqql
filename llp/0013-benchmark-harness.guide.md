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
