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

The combined candidate reuses a cancellation listener within the
serialized iterator and shares variable-free selection results by compiled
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

The combined candidate was above the pre-partition control on all 14 cases
and retained the object-stream improvement. The single-stream rotation
and direct SSE encoder trials improved scalar SSE, but the wider staged
matrix showed weaker results. They were reverted. The frame still uses
one JSON serialization and one UTF-8 encode per payload.
