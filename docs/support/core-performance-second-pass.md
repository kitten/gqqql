# Profile-guided core performance

The baseline is gqqql `9d5a732`, measured with built exports on an Apple M3
Ultra running Darwin 27.0.0, arm64, Node v22.23.5 and pnpm 12.14.0.
Low-power mode was off. The [baseline profile summary](core-performance-baseline-profiles.json)
contains 412 CPU and heap profiles, including the 34 execution shapes and
their applicable resolver modes and baselines. Each entry gives the five
largest self-time and allocation sites, the number of operations sampled,
and JavaScript heap sample bytes per operation. A call site can account
for allocations made by an inlined function. The heap figures include
samples collected by GC. They measure allocation traffic and exclude native
Fetch, encoding, and V8 allocations outside the sampled heap.

Profiles use a 100 µs CPU sampling interval and 4,096-byte heap sampling.
Warmup, CPU capture, and heap capture run separately. The initial matrix
used 120 ms for each phase per case. Inspector overhead and runtime
`(program)` samples appear in CPU capture. Treat their shares as profiler
or runtime overhead and use the other named frames to choose experiments.
Throughput is measured independently with inspector sampling disabled.

```sh
pnpm run build
GQQQL_PROFILE_MS=120 pnpm --filter ./bench run bench:profile all /tmp/core-profile.json
GQQQL_MEASURE_MS=100 pnpm --filter ./bench run bench:measure all /tmp/core-throughput.json
```

Both commands reuse the LLP 0013 fixtures. To inspect the call stacks in
DevTools, set `GQQQL_PROFILE_RAW_DIR` when profiling. The reference comparison
uses graphql.web 1.3.4 for language operations, graphql-js 16.15.0
and 17.1.0 for language, validation, coercion and per-object execution,
graphql-jit 0.10.1 for per-object execution, and Yoga 6.1.1 for Fetch.
Expected results are authored in the harness. graphql-query-rs supplies
techniques, including compact AST nodes, composed validation and schema
pointers. Its schema-less validator and Rust runtime are outside these
TypeScript workload comparisons. The published graphql-breadth build is
unavailable as recorded in LLP 0013. gqqql's lazy batch, subscription,
and incremental profiles remain separately identifiable in the matrix.

## Scalar SSE and incremental scheduling

The initial rerun swapped the pre-partition artifact, `9d5a732`, and a
trial in three process-order rotations. Scalar SSE on `9d5a732` was
5.8–8.3% slower than the pre-partition artifact. The SSE CPU and heap
profiles pointed to frame conversion, promises around each payload and
the execution stage. The narrower CPU recording also put
`addEventListener` and `removeEventListener` in the hot path. The local
promise-slot trial recovered 8.8–9.8% over the pre-partition control on SSE,
but regressed initial delivery and cancellation by 6–21%. It was reverted.

The combined trial reused a cancellation listener within the
serialized iterator and shared both ordinary and incremental variable-free selections by compiled
scope and concrete type. It allocates the listener on the first stage
pull. Interruption, ordered pulls, and source closure follow the same
delivery model. Eligibility for the cross-request cache is structural,
so no variable comparison is needed. Requests with declared variables
still collect against their own coerced values, and the subscription root
retains its stricter discovery check.

The following comparison ran the built variants in one Node process using
the same incremental workload factory. It alternated order across five
250 ms laps after 225 ms warmup per variant. A second copy of the control
ran the same operations through separate fixture closures. The table gives
the medians of the within-lap changes from the pre-partition artifact.

| Workload / case | Duplicate control | 9d5a732 | Static selection | Static selection plus listener |
|---|---:|---:|---:|---:|
| nested defers / consume stages | +0.2% | +0.5% | +14.3% | +15.0% |
| nested defers / initial and cancel | -0.0% | -0.4% | +22.3% | +24.6% |
| overlapping defer / consume stages | +0.1% | -2.2% | +18.9% | +20.2% |
| overlapping defer / initial and cancel | -0.0% | -2.6% | +19.7% | +19.5% |
| wide streams / consume stages | +1.3% | +1.4% | +0.9% | +11.0% |
| wide streams / initial and cancel | -1.4% | +1.2% | +6.5% | +5.7% |
| sync stream / consume stages | -0.2% | -1.2% | +0.4% | +18.0% |
| sync stream / initial and cancel | +0.7% | +1.3% | +18.0% | +17.8% |
| sync stream / SSE | +0.3% | -0.6% | +0.6% | +10.6% |
| sync stream / multipart | +0.4% | -1.2% | +0.1% | +10.4% |
| object stream / consume stages | +0.8% | +30.7% | +36.1% | +52.7% |
| object stream / initial and cancel | -0.5% | +0.4% | +27.3% | +28.7% |
| async stream / consume stages | +0.6% | +0.4% | +1.3% | +15.5% |
| async stream / initial and cancel | +0.3% | +0.1% | +14.7% | +15.3% |

That broad candidate was above the pre-partition control on the 14
incremental cases. The ordinary execution sweep found three lazy-loader
modes 7.3–7.8% slower in every lap, and an async batch flat-list case also
fell. Cross-request collection reuse was narrowed to incremental
partitions. Ordinary queries continue to collect groups per execution. The single-stream rotation trial was reverted.
The encoder experiment is measured independently below.
### Rejected incremental selection and listener trial

The narrowed trial moved cross-request selection reuse into incremental
collection and restored the ordinary source path. These five rotated
pairs used the same control, fixtures and measurement windows as the
broad trial. The change still altered the combined execution artifact.

| Workload / case | Duplicate control | 9d5a732 | Narrowed build |
|---|---:|---:|---:|
| nested defers / consume stages | -0.3% | -0.8% | +15.7% |
| nested defers / initial and cancel | -0.2% | +0.2% | +24.0% |
| overlapping defer / consume stages | -0.0% | -2.6% | +18.2% |
| overlapping defer / initial and cancel | +0.3% | -1.7% | +19.2% |
| wide streams / consume stages | +0.1% | -0.2% | +12.5% |
| wide streams / initial and cancel | -0.1% | +0.8% | +5.0% |
| sync stream / consume stages | +0.3% | +0.7% | +19.8% |
| sync stream / initial and cancel | +0.5% | +0.9% | +18.0% |
| sync stream / SSE | +0.1% | -0.8% | +11.0% |
| sync stream / multipart | +0.6% | -0.6% | +9.5% |
| object stream / consume stages | -0.8% | +35.4% | +58.5% |
| object stream / initial and cancel | +0.8% | -0.0% | +28.4% |
| async stream / consume stages | -0.5% | -1.9% | +15.3% |
| async stream / initial and cancel | -1.5% | -4.4% | +15.0% |

All 14 medians improved against the pre-partition artifact. The duplicate control medians ranged from −1.5% to +0.8%. Scalar SSE recovered by 11.0% against the pre-partition artifact and by 12.4%
against `9d5a732` on the median paired comparison. Median throughput was
5,382, 5,333 and 5,992 streams/s on the pre-partition, prior and narrowed builds.
Object streams with nested defers gained 58.5% against the pre-partition
artifact.

Separate 1,000-iteration allocation and GC runs sampled 1,101.1, 1,099.3
and 1,038.6 MiB for scalar SSE, with 5.68, 5.67 and 6.03 ms of GC time.
They sampled 570.4, 473.8 and 440.7 MiB for the object stream, with
2.94, 2.64 and 2.42 ms of GC time. Each variant ran after 1,000 warmup
operations. The scalar SSE result shows a throughput and allocation win
with slightly higher observed GC time in this sample.

The 136-case ordinary execution sweep landed near its duplicate control
overall. Five longer, focused laps found repeatable 5.8–9.8% losses
on the lazy workload and 7.2–8.5% losses in three large flat-list modes.
The change was reverted. The result does not establish which generated
code or VM decision caused the ordinary losses. It establishes that
restricting a hot path in the TypeScript source alone did not isolate
the measured effect in the built artifact.

## Isolated SSE encoder

The retained fix replaces the nested async generator for SSE with one queued framing step over interruptible input. One pull reads one payload and produces one UTF-8 frame. Cancellation, blocked reads, and concurrent pull order are tested. The ordinary execution artifact compares byte for byte with `9d5a732`. Multipart still uses its boundary generator.

The five-lap experiment held the execution artifact fixed for the prior and encoder builds. It also included the execution artifact from before partition reuse and a duplicate of that control. Deltas are medians of within-lap ratios.

| Workload / case | Duplicate vs. pre-partition | Prior vs. pre-partition | Encoder vs. pre-partition | Encoder vs. prior |
|---|---:|---:|---:|---:|
| nested defers / consume stages | -0.8% | -0.1% | -0.1% | +0.1% |
| nested defers / initial and cancel | -0.6% | +0.5% | +0.2% | -0.2% |
| overlapping defer / consume stages | -0.0% | +0.7% | -0.0% | -0.4% |
| overlapping defer / initial and cancel | +0.5% | -0.5% | -0.3% | +0.5% |
| wide streams / consume stages | +0.0% | +1.1% | +0.9% | -0.4% |
| wide streams / initial and cancel | +0.5% | +0.6% | +0.3% | -0.1% |
| sync stream / consume stages | -0.4% | +1.1% | +0.2% | -0.8% |
| sync stream / initial and cancel | -0.2% | -0.9% | +0.0% | -0.1% |
| sync stream / SSE | -0.2% | +0.8% | +6.2% | +5.4% |
| sync stream / multipart | -0.8% | +0.4% | +1.6% | +1.0% |
| object stream / consume stages | -1.1% | +33.1% | +32.4% | -0.3% |
| object stream / initial and cancel | +0.4% | -0.7% | -0.6% | +0.1% |
| async stream / consume stages | +0.4% | +0.3% | +0.1% | -0.3% |
| async stream / initial and cancel | +0.0% | -1.3% | -1.3% | +0.4% |

Scalar SSE improved by 6.2% against the pre-partition control and 5.4% against the prior build. The five paired deltas against the prior build were −0.1%, +5.4%, +5.0%, +12.2%, and +5.6%. All other median differences versus the prior build were between −0.8% and +1.0%, and the object-stream gain from prior partition reuse held. The duplicate-control median differences ranged from −1.1% to +0.5%.

Over 1,000 operations after 1,000 warmups, scalar SSE sampled 1,100.0 → 1,088.3 MiB with 5.65 → 4.75 ms of GC time. Multipart sampled 1,109.5 → 1,107.5 MiB with 4.49 → 4.72 ms of GC time.

## Parser and validation trials

The parser profile places selection construction, name scans, and ignored
token scans at the top. The selection loop already creates fixed-shape AST
records and shared empty children. Reusing the lookahead character between
fields avoids a repeated probe. It helped short comments but was mixed on
the four main documents. Deep selections and malformed input were slower
in all three pairs. The trial was reverted. Position tracking, fragment
syntax, lexical Unicode checks, and the non-reentrant cursor stay in place.

| Workload / case | Before ops/s | After ops/s | Paired throughput changes | Before p50/p75/p99 µs | After p50/p75/p99 µs | Before/after samples |
|---|---:|---:|---:|---:|---:|---:|
| parse kitchen-sink / gqqql | 246,300 | 248,272 | +1.7%, -0.6%, +0.8% | 4.0/4.0/5.5 | 4.0/4.0/5.4 | 123150/124136 |
| parse introspection / gqqql | 190,007 | 192,144 | +4.5%, -4.0%, +0.7% | 5.2/5.2/7.0 | 5.1/5.1/7.0 | 95004/96072 |
| parse order-dashboard / gqqql | 71,431 | 73,548 | +8.0%, +0.0%, +2.3% | 13.7/13.8/19.0 | 13.4/13.4/18.3 | 35716/36775 |
| parse many-small-operations / gqqql | 89,100 | 88,645 | +1.4%, -0.5%, -1.8% | 10.9/11.0/15.1 | 11.0/11.1/15.1 | 44551/44323 |
| parse comments short / gqqql | 321,164 | 344,338 | +7.7%, +8.4%, +5.8% | 3.0/3.1/4.2 | 2.8/2.9/3.9 | 160583/172169 |
| parse comments long / gqqql | 18,981 | 19,112 | -1.7%, +0.1%, +2.0% | 51.9/52.1/67.0 | 51.7/51.8/67.9 | 9491/9557 |
| parse whitespace / gqqql | 85,089 | 86,638 | +3.0%, +1.7%, +1.6% | 11.6/11.6/16.0 | 11.4/11.4/15.8 | 42545/43319 |
| parse unicode escapes / gqqql | 58,952 | 58,290 | -4.1%, -0.4%, -0.2% | 16.7/16.8/23.0 | 16.8/17.0/23.2 | 29476/29145 |
| parse single-line block strings / gqqql | 123,653 | 126,859 | +0.5%, +0.7%, +4.1% | 7.8/7.9/11.0 | 7.6/7.7/10.6 | 61827/63430 |
| parse multiline block strings / gqqql | 74,872 | 76,183 | +1.8%, +1.3%, +4.4% | 13.0/13.4/17.9 | 12.9/13.0/17.5 | 37437/38092 |
| parse deep selections / gqqql | 114,716 | 113,720 | -0.9%, -1.6%, -0.8% | 8.5/8.6/11.7 | 8.5/8.6/11.8 | 57358/56860 |
| parse malformed / gqqql | 643,782 | 639,223 | -1.1%, -0.7%, -0.2% | 1.5/1.5/2.1 | 1.5/1.6/2.1 | 321892/319612 |

Validation spends self time in the composed visitor and allocates most on
field-selection merging, variable and directive rule state, and response
key groups. The visitor trial switched the known child-key tables to indexed
iteration and skipped path pushes for empty lists. It helped isolated
field merging, but whole-document results varied and the deep-case median
was slower. It was reverted. Sharing a traversal and reusing the schema
pointer already apply the graphql-query-rs techniques. The remaining
merge allocations carry pair and fragment state across repeated shapes.
Changing their ownership would require proof for fragment cycles and
mutually exclusive branches as well as broad measurements.

| Workload / case | Before ops/s | After ops/s | Paired throughput changes | Before p50/p75/p99 µs | After p50/p75/p99 µs | Before/after samples |
|---|---:|---:|---:|---:|---:|---:|
| validate wide / all rules | 9,620 | 9,831 | -1.5%, +1.2%, +5.6% | 98.2/105.4/138.6 | 97.5/98.7/135.0 | 4811/4916 |
| validate deep / all rules | 5,453 | 5,317 | -6.8%, +1.9%, +8.6% | 180.2/181.3/241.0 | 181.5/188.0/246.3 | 2727/2659 |
| validate invalid selections / all rules | 9,723 | 9,961 | -3.8%, +4.8%, +5.1% | 95.7/96.5/139.0 | 93.2/94.4/129.4 | 4862/4981 |
| validate directives and input objects / all rules | 1,442 | 1,427 | -6.3%, -1.0%, +6.1% | 684.8/689.8/917.7 | 693.8/699.2/923.3 | 721/714 |
| validate overlapping fragments / all rules | 2,420 | 2,456 | -6.7%, +1.5%, +4.8% | 404.6/407.1/605.2 | 396.9/402.2/585.4 | 1210/1228 |
| validate overlapping fragments / field merging | 9,459 | 10,211 | +1.3%, +8.8%, +9.9% | 98.0/98.9/252.0 | 94.6/95.3/234.9 | 4730/5106 |
| validate variables across fragments / all rules | 1,876 | 1,940 | -4.8%, +3.5%, +6.8% | 515.3/518.5/853.9 | 506.8/510.9/832.0 | 938/971 |

The parser's sampled bytes per document changed by less than 1% in the
four main fixtures. Visitor allocated bytes per operation also stayed
within 1% across all seven modes. For example, the overlap-heavy
validation case moved from 311,577 to 311,640 sampled bytes/op.

## Remaining hot spots

| Area | What the profiles show and why the work remains |
|---|---|
| Lexer and printer | Name slices and selection arrays produce the API's AST. The ignored-token scanner and the tested lookahead change give the tradeoff above. Printing allocates strings in `render`, `join` and `braces` to produce nested input and output text. A different formatting implementation would need both round-trip and throughput evidence. |
| Rule traversal and merging | `walk`, schema-pointer enter/leave, and state for merge pairs and variable uses run during cold validation. The visitor trial removed incidental path operations. It left allocation traffic essentially constant. The runner's warm validation cache avoids the traversal for repeated requests. |
| Coercion | Nested object and list coercers allocate the coerced value, key snapshots and error outcomes. Warm plans already share type and literal decisions. Default insertion, single-item list wrapping and OneOf checks are observable on the fixture, so use that fixture to evaluate any specialization. |
| Ordinary execution | A trial sharing collected groups across variable-free requests improved the median of 136 cases by 17.8%, but incurred repeatable losses on lazy loading. It and the incremental-only variant were reverted. Field dispatch, resolver metadata and completion still dominate at high field counts. Individual rows show those costs increasing with method, promise and batch boundaries. The same positions enforce order, null propagation, errors and cancellation. A replacement needs equivalent schedules across the modeled cases. |
| Subscription execution | Each event still gets a response object, completion state and an ordered waiter. The overlap and unsubscribe contract needs independent per-event state. The profiling command measures draining the same 128 events rather than the setup promise alone. |
| Stream and defer work | Stage-by-stage EventTarget registration remains after the shared-listener trial lost on ordinary execution. Pending/completed bookkeeping and item indexes are per delivery. Skipping publication work based on an unverified concurrency assumption could expose updates after cancellation or after a boundary error. Natural closure still propagates the signal. The profile's `DOMException` cost includes the observable abort reason. |
| Encoding and body traffic | The native SSE encoder still converts each complete JSON payload once. Optional multipart delimiters, SSE framing and stream returns are observable. Node Fetch body consumption and UTF-8 conversion also appear in the profiles, and the benchmark keeps both in the request path. |

## Fetch runner

The CPU profiles of the warm GET and async POST include Node Fetch header
and body handling, response-group collection, and JSON serialization. The
runner trial removes a duplicate header construction and uses the exact
default representation for an absent Accept header or the modern media
type alone. Other header values still follow full negotiation. Header
lifetime and order within the GraphQL payload do not change.

| Workload / case | Before ops/s | After ops/s | Paired throughput changes | Before p50/p75/p99 µs | After p50/p75/p99 µs | Before/after samples |
|---|---:|---:|---:|---:|---:|---:|
| Fetch GET simple query / gqqql runner | 102,652 | 112,570 | +5.1%, +9.4%, +17.4% | 8.8/9.0/14.2 | 8.0/8.2/12.8 | 51327/56285 |
| Fetch GET simple query / Yoga | 61,532 | 62,427 | -0.3%, +3.1%, +0.2% | 15.5/15.7/22.0 | 15.4/15.6/21.6 | 30767/31214 |
| Fetch POST variables and async list / gqqql runner | 56,080 | 60,811 | +7.6%, +8.4%, +12.4% | 15.8/16.3/25.5 | 14.6/14.9/23.8 | 28040/30406 |
| Fetch POST variables and async list / Yoga | 28,783 | 28,726 | +1.4%, -1.6%, -4.7% | 32.5/33.1/50.5 | 32.5/33.0/54.1 | 14392/14363 |
| repeated trusted document / ordinary warm caches | 73,114 | 76,830 | +6.8%, +5.1%, +4.9% | 13.2/13.4/18.7 | 12.6/12.7/18.0 | 36557/38415 |
| repeated trusted document / ordinary uncached | 18,523 | 18,477 | +3.6%, -1.0%, -0.2% | 49.8/50.7/75.3 | 49.3/50.4/77.2 | 9262/9239 |
| repeated trusted document / registered identifier | 75,085 | 77,363 | +1.2%, +4.0%, +9.3% | 13.0/13.1/18.0 | 12.5/12.7/17.4 | 37543/38682 |
| repeated trusted document / register one document | 27,729 | 27,985 | +2.2%, +1.4%, +0.9% | 33.6/33.9/46.6 | 33.2/33.6/46.3 | 13872/13993 |

The isolated runner change lowered sampled allocation from 26,321 to
24,217 bytes per GET and from 44,833 to 42,938 per POST in the 550 ms
profiling runs. Ordinary cached and registered operations gained across
all three pairs. Uncached requests were within the changing control's
range, with sampled heap allocation moving from 82.7 to 80.3 MiB per
1,000 requests. Cached and registered allocations fell from 39.5 to
38.5 MiB and 39.2 to 37.2 MiB respectively. Registration alone does not
exercise the changed path.

The GET profile's other large allocations remain field dispatch, engine
maps, and consuming the response body. Ordinary field grouping stays on the request path after the broader trial.
The remaining maps track execution state. The POST
profile also includes reading the JSON request, promises and the byte
stream used to consume the response. Keep these in the end-to-end
measurement because both handlers consume the same inputs and outputs.
Removing them from the benchmark would measure another API. The cache-hit
fixture still checks document and validation-result identity outside the
timed callback.
