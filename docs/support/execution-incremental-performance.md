# Execution and incremental delivery measurements

Measured 2026-11-28 on Apple M3 Ultra, Darwin 27.0.0, Node v22.23.5,
Vitest 4.1.12, with low-power mode off. Each comparison swaps the built
execution ESM artifact between three same-session run pairs, reversing
order for the middle pair. Vitest uses 250 ms warmup and 500 ms sampling
per case. The tables give the medians of the three runs and the individual
within-pair throughput deltas. GC and sampled JavaScript heap allocation are
separate runs of 1,000 operations after 1,000 warmup calls. The sampling
interval is 4,096 bytes. Native allocations are outside these samples.

## Resolver metadata

Baseline `3d160cf`. Default native property and meta-field reads no longer
construct resolver field metadata. Method, explicit, fallback and batch
resolvers still receive metadata. Position signals create their cache on
first access. Completion carries the arguments needed by an abstract
resolver. The same change avoids the unused wrapper on streamed items.

| Workload / case | Before ops/s | Before p50/p75/p99 (µs) | Samples | After ops/s | After p50/p75/p99 (µs) | Samples | Paired throughput changes | MiB before → after | GC ms before → after |
|---|---|---|---|---|---|---|---|---|---|
| flat 1000 / native | 645 | 1059.6/2055.9/3070.3 | 323 | 2,697 | 344.1/353.1/574.4 | 1,349 | +299.8%, +336.5%, +242.6% | 4960.2 → 1930.3 | 310.44 → 17.03 |
| flat 1000 / method | 649 | 1072.5/2043.1/3098.8 | 325 | 1,198 | 602.6/1260.9/1962.9 | 599 | +90.4%, +82.3%, +53.9% | 4961.2 → 3253.7 | 323.36 → 179.37 |
| flat 1000 / path and signal | 571 | 1509.8/2193.6/4283.5 | 286 | 906 | 767.6/1576.3/2481.7 | 454 | +60.0%, +58.9%, +32.8% | 5919.2 → 4419.6 | 427.35 → 311.87 |
| flat 1000 / async resolver | 617 | 1173.2/2094.5/3937.3 | 309 | 1,112 | 683.1/1281.8/2092.0 | 556 | +79.6%, +84.1%, +54.9% | 5338.0 → 3638.1 | 328.27 → 195.66 |
| flat 1000 / batch resolver | 945 | 756.1/1391.2/3038.9 | 473 | 1,994 | 337.5/360.7/1612.2 | 997 | +123.1%, +110.8%, +74.8% | 3115.3 → 1670.5 | 233.43 → 137.80 |
| lazy list 1000 / native | 888 | 830.2/1582.4/2587.8 | 445 | 1,272 | 578.0/719.0/1943.4 | 637 | +44.4%, +45.3%, +1.7% | 3074.9 → 2897.1 | 232.72 → 195.18 |
| deep narrow 18 / native | 23,709 | 29.0/29.5/883.3 | 11,855 | 56,299 | 17.0/17.2/23.9 | 28,150 | +141.9%, +138.9%, +112.8% | 140.1 → 85.9 | 11.66 → 0.44 |
| introspection / native | 15,242 | 44.8/45.5/1020.7 | 7,621 | 46,851 | 20.6/20.8/28.7 | 23,426 | +209.3%, +213.1%, +169.5% | 201.8 → 98.7 | 18.56 → 0.56 |

The flat property, narrow and introspection cases showed the largest
gains. At 1,000 lazy loads the paired throughput gain ranged from 1.7%
to 45.3%. Every case sampled fewer allocated bytes. The native runtime,
strict kit, TLA+ models, and spec examples check the preserved semantics.

```sh
pnpm run build
GQQQL_BENCH_FULL=1 pnpm run bench execution-hot-path.bench.ts --config bench/vitest.record.config.ts
pnpm --filter ./bench run bench:gc execution-hot-path
```

## Queue and conditional planning trials

The baseline is `207516e` for both trials. The queue trial used a single
work entry for each depth until a second scope or concrete type required
maps. The conditional planning trial compiled directive predicates while
building a concrete selection and reused them during collection. It also
retained the selected `@defer` directive to avoid a later lookup.

### Queue representation

| Workload / case | Before ops/s | Before p50/p75/p99 (µs) | Samples | After ops/s | After p50/p75/p99 (µs) | Samples | Paired throughput changes | MiB before → after | GC ms before → after |
|---|---|---|---|---|---|---|---|---|---|
| flat 1000 / native | 2,814 | 336.0/339.6/509.8 | 1,408 | 2,795 | 332.2/341.5/532.7 | 1,398 | +1.5%, +4.2%, -2.1% | 1926.5 → 1930.8 | 16.53 → 16.93 |
| flat 1000 / method | 1,154 | 604.0/1278.6/2710.0 | 578 | 1,250 | 595.0/1129.0/1932.2 | 625 | +8.4%, +9.9%, -3.7% | 3253.1 → 3260.9 | 192.77 → 189.36 |
| flat 1000 / path and signal | 919 | 748.7/1559.2/2527.6 | 460 | 916 | 754.3/1572.0/2536.7 | 459 | -1.0%, -3.7%, -0.3% | 4416.5 → 4409.4 | 318.42 → 318.30 |
| flat 1000 / async resolver | 1,129 | 679.3/1299.7/2049.0 | 565 | 1,126 | 670.0/1285.1/2079.7 | 565 | -0.3%, +22.5%, -3.0% | 3645.5 → 3625.2 | 198.35 → 194.29 |
| flat 1000 / batch resolver | 1,941 | 333.7/384.9/1646.2 | 971 | 2,096 | 324.2/329.8/1495.4 | 1,048 | +2.5%, +9.0%, +7.6% | 1669.6 → 1664.5 | 156.21 → 138.58 |
| lazy list 1000 / native | 1,209 | 603.9/1180.7/2214.4 | 605 | 1,278 | 569.5/704.0/1962.8 | 639 | +28.0%, +8.0%, +5.4% | 2898.8 → 2892.4 | 189.05 → 189.23 |
| deep narrow 18 / native | 55,663 | 17.2/17.4/23.9 | 27,832 | 59,232 | 16.3/16.5/22.6 | 29,616 | +50.9%, +6.3%, +6.4% | 86.8 → 77.7 | 0.46 → 0.43 |
| introspection / native | 46,299 | 20.7/21.0/28.8 | 23,150 | 47,506 | 20.3/20.5/28.2 | 23,753 | +53.6%, +1.5%, +2.6% | 97.9 → 96.6 | 0.69 → 0.56 |

The single-entry queue helped the deep narrow case, with lower sampled
allocation and a throughput gain in each pair. The first pair was an
outlier on both narrow and introspection workloads. Path and signal
throughput fell in all three pairs, and the ordinary flat case barely
moved. The trial was reverted. Breadth scheduling and batching already
share work by depth, scope and concrete type.

### Conditional predicates

| Workload / case | Before ops/s | Before p50/p75/p99 (µs) | Samples | After ops/s | After p50/p75/p99 (µs) | Samples | Paired throughput changes | MiB before → after | GC ms before → after |
|---|---|---|---|---|---|---|---|---|---|
| conditional abstract selection / reused document | 18,960 | 71.0/72.1/669.8 | 9,480 | 19,450 | 69.8/71.3/689.5 | 9,725 | -2.8%, +3.7%, +1.2% | 212.0 → 203.4 | 12.93 → 11.24 |
| conditional abstract selection / fresh document | 11,350 | 102.3/104.5/997.8 | 5,675 | 10,876 | 104.1/107.6/1011.4 | 5,439 | -2.3%, -5.8%, -3.4% | 285.7 → 300.9 | 23.90 → 23.95 |

The fixture alternates a Boolean input, selects two concrete object types,
and includes 20 guarded, aliased fields with constant arguments. Fresh
documents include cold parse and planning with validation disabled in
both variants. Warm results were mixed and all three cold comparisons
lost. Predicate compilation was reverted. Existing per-document plans
still cache concrete selections and coercion.

```sh
GQQQL_BENCH_FULL=1 pnpm run bench execution-planning.bench.ts --config bench/vitest.record.config.ts
pnpm --filter ./bench run bench:gc execution-planning
```

## Introspection context reuse

The trial cached the schema's introspection context with a weak key while
continuing to construct fresh introspection views. Its control and trial
used the post-metadata execution artifact and swapped only the built schema
entry. The metadata-only and mixed requests each read both introspection
root fields.

| Workload / case | Before ops/s | Before p50/p75/p99 (µs) | Samples | After ops/s | After p50/p75/p99 (µs) | Samples | Paired throughput changes | MiB before → after | GC ms before → after |
|---|---|---|---|---|---|---|---|---|---|
| schema metadata / native | 188,281 | 5.1/5.2/7.2 | 94,141 | 191,078 | 5.0/5.0/7.0 | 95,539 | -2.7%, +1.7%, +3.0% | 311.8 → 302.9 | 2.43 → 2.28 |
| mixed introspection / native | 156,115 | 6.2/6.3/8.6 | 78,058 | 159,691 | 6.0/6.1/8.3 | 79,846 | +2.3%, +1.1%, +3.9% | 363.7 → 351.3 | 1.45 → 1.57 |

The context cache lowered sampled allocation by about 3% on both workloads.
Throughput was mixed for metadata and the mixed request's gains were
small. The cache was reverted, avoiding retained context for every schema
that runs introspection. Existing lazy views still build only selected
metadata.

```sh
GQQQL_BENCH_FULL=1 pnpm run bench introspection.bench.ts --config bench/vitest.record.config.ts
pnpm --filter ./bench run bench:gc introspection
```

## Incremental stage setup

The broad trial reused collection results across all stages, shared stage
configuration, memoised evaluated stream options, and avoided constructing
a completion closure for synchronous list cursor reads.

| Workload / case | Before ops/s | Before p50/p75/p99 (µs) | Samples | After ops/s | After p50/p75/p99 (µs) | Samples | Paired throughput changes | MiB before → after | GC ms before → after |
|---|---|---|---|---|---|---|---|---|---|
| nested defers / consume stages | 52,644 | 18.0/18.2/32.7 | 26,322 | 52,326 | 18.1/18.3/30.0 | 26,164 | -1.3%, -1.8%, -0.0% | 82.7 → 84.3 | 1.04 → 1.05 |
| nested defers / initial and cancel | 177,312 | 5.4/5.5/7.7 | 88,657 | 173,198 | 5.5/5.6/7.7 | 86,600 | -2.8%, -2.5%, -2.3% | 19.2 → 19.5 | 0.26 → 0.38 |
| overlapping defer / consume stages | 134,691 | 7.1/7.3/9.9 | 67,346 | 132,229 | 7.3/7.4/10.2 | 66,115 | +1.7%, -4.7%, -1.8% | 19.2 → 19.5 | 0.25 → 0.25 |
| overlapping defer / initial and cancel | 132,064 | 7.3/7.4/10.1 | 66,032 | 131,123 | 7.3/7.5/10.2 | 65,562 | +0.8%, -4.2%, -0.7% | 18.5 → 18.9 | 0.25 → 0.21 |
| wide streams / consume stages | 5,685 | 166.8/167.8/276.1 | 2,843 | 5,773 | 164.2/165.5/273.9 | 2,887 | +1.4%, +3.3%, -0.1% | 1229.5 → 1221.2 | 6.74 → 5.89 |
| wide streams / initial and cancel | 40,611 | 23.6/23.8/33.1 | 20,306 | 42,494 | 22.6/22.8/31.5 | 21,247 | +3.7%, +4.8%, +11.4% | 103.7 → 101.7 | 0.82 → 1.08 |
| sync stream / consume stages | 9,092 | 104.4/105.3/190.0 | 4,547 | 9,193 | 103.4/104.5/193.1 | 4,597 | +2.3%, +2.2%, -2.1% | 816.4 → 803.8 | 3.98 → 3.78 |
| sync stream / initial and cancel | 163,469 | 5.8/6.0/8.2 | 81,735 | 159,715 | 6.0/6.1/8.2 | 79,859 | -0.7%, -3.1%, -2.3% | 18.9 → 20.6 | 0.21 → 0.35 |
| sync stream / SSE | 5,169 | 183.3/185.0/291.4 | 2,585 | 4,952 | 180.6/182.1/585.3 | 2,477 | +1.8%, -0.1%, -4.2% | 1099.1 → 1092.0 | 6.07 → 5.69 |
| sync stream / multipart | 4,965 | 186.6/193.0/307.7 | 2,483 | 5,172 | 186.1/188.3/285.9 | 2,586 | +6.4%, +4.9%, +1.3% | 1110.8 → 1099.8 | 5.01 → 5.22 |
| object stream / consume stages | 10,464 | 92.0/92.5/170.1 | 5,233 | 13,963 | 68.5/69.2/148.6 | 6,982 | +33.9%, +24.0%, +34.3% | 571.4 → 464.9 | 2.96 → 2.46 |
| object stream / initial and cancel | 140,043 | 7.0/7.1/9.8 | 70,022 | 132,864 | 7.2/7.3/10.1 | 66,432 | -5.1%, -4.4%, -5.1% | 25.1 → 26.4 | 0.19 → 0.18 |
| async stream / consume stages | 7,955 | 120.2/121.1/202.8 | 3,978 | 8,010 | 119.1/120.1/200.7 | 4,006 | -0.1%, +0.7%, +2.2% | 912.6 → 901.3 | 5.35 → 4.39 |
| async stream / initial and cancel | 139,960 | 6.8/7.0/9.5 | 69,981 | 141,076 | 6.8/6.9/9.5 | 70,538 | +4.1%, -3.3%, +0.8% | 21.3 → 22.3 | 0.24 → 0.25 |

Object streams improved in every pair. The upfront work reduced throughput
for initial delivery followed by cancellation, and full synchronous and
asynchronous scalar streams were mixed. The broader trial was reverted in
favour of isolating collection reuse in subsequent stages.

### Collection in subsequent stages

The retained change begins memoisation only when a subsequent stage first
collects fields. It saves each scope and concrete type's partition for
the lifetime of the response. Initial delivery still collects directly.
The trial dimensions and execution baseline are the same as the broad trial.

| Workload / case | Before ops/s | Before p50/p75/p99 (µs) | Samples | After ops/s | After p50/p75/p99 (µs) | Samples | Paired throughput changes | MiB before → after | GC ms before → after |
|---|---|---|---|---|---|---|---|---|---|
| nested defers / consume stages | 52,911 | 18.0/18.2/31.4 | 26,456 | 53,526 | 17.8/18.0/71.8 | 26,763 | -0.4%, -0.2%, +1.9% | 83.3 → 83.2 | 0.99 → 1.01 |
| nested defers / initial and cancel | 178,013 | 5.4/5.5/7.5 | 89,007 | 174,041 | 5.5/5.6/7.7 | 87,021 | -1.5%, -4.0%, -2.0% | 18.7 → 19.2 | 0.25 → 0.27 |
| overlapping defer / consume stages | 133,619 | 7.2/7.3/10.0 | 66,810 | 133,748 | 7.2/7.3/10.0 | 66,875 | +0.9%, -1.8%, +3.8% | 18.7 → 18.3 | 0.24 → 0.26 |
| overlapping defer / initial and cancel | 130,869 | 7.3/7.5/10.2 | 65,435 | 131,954 | 7.3/7.4/10.1 | 65,977 | +0.9%, +0.6%, +1.1% | 19.1 → 17.4 | 0.25 → 0.24 |
| wide streams / consume stages | 5,710 | 166.8/168.4/271.3 | 2,856 | 5,706 | 166.4/168.4/261.9 | 2,854 | -0.5%, +0.4%, +4.5% | 1230.7 → 1230.6 | 6.89 → 7.33 |
| wide streams / initial and cancel | 40,710 | 23.7/23.9/32.9 | 20,356 | 40,647 | 23.5/23.8/33.0 | 20,324 | -0.9%, +2.7%, -0.4% | 103.5 → 104.7 | 0.79 → 0.76 |
| sync stream / consume stages | 9,132 | 104.4/105.1/184.0 | 4,566 | 9,003 | 105.3/107.0/198.1 | 4,502 | -1.6%, -1.0%, -1.4% | 815.6 → 816.4 | 3.81 → 3.74 |
| sync stream / initial and cancel | 164,948 | 5.8/5.9/8.1 | 82,475 | 161,855 | 5.8/6.0/8.3 | 80,928 | +3.7%, -1.9%, -2.6% | 19.1 → 19.5 | 0.33 → 0.22 |
| sync stream / SSE | 5,215 | 182.7/184.3/287.2 | 2,608 | 4,850 | 184.5/185.7/595.2 | 2,425 | -11.7%, -0.8%, -7.0% | 1097.1 → 1097.6 | 5.45 → 6.20 |
| sync stream / multipart | 5,041 | 186.5/200.5/302.4 | 2,521 | 5,189 | 185.1/187.0/276.5 | 2,595 | +4.3%, +2.9%, +0.2% | 1105.7 → 1105.9 | 6.05 → 5.32 |
| object stream / consume stages | 10,556 | 91.2/91.8/169.6 | 5,279 | 13,473 | 70.4/71.1/154.5 | 6,737 | +29.1%, +27.6%, +27.2% | 572.1 → 471.4 | 2.93 → 2.50 |
| object stream / initial and cancel | 137,638 | 7.0/7.1/9.6 | 68,820 | 135,672 | 7.0/7.2/9.8 | 67,836 | -1.4%, +1.1%, -5.1% | 25.4 → 25.4 | 0.19 → 0.23 |
| async stream / consume stages | 7,863 | 121.4/122.4/204.8 | 3,932 | 7,941 | 120.1/121.0/203.5 | 3,971 | +5.9%, -0.2%, +1.0% | 910.8 → 911.5 | 4.84 → 4.30 |
| async stream / initial and cancel | 142,307 | 6.7/6.8/9.5 | 71,154 | 142,652 | 6.8/6.9/9.2 | 71,326 | +0.7%, +1.1%, -0.7% | 21.2 → 21.4 | 0.24 → 0.21 |

The stream of objects with nested defers gained 27–29% in every pair and
sampled 18% fewer allocated bytes. The scalar and initial-only cases were
close or mixed. SSE on the scalar stream measured 0.8–11.7% slower,
including slower tail latency, while multipart was 0.2–4.3% faster. The
SSE workload does not encounter repeated object selection partitions.
The recorded benefit is limited to the object-stream case. The benchmark
preflight verifies one pull after the initial result, zero reads during
a consumer pause, one source return, and no result after cancellation.

```sh
GQQQL_BENCH_FULL=1 pnpm run bench incremental.bench.ts --config bench/vitest.record.config.ts
pnpm --filter ./bench run bench:gc incremental
```

## Encoding and protocol boundaries

This trial encoded fixed framing bytes once per stream, encoded each JSON
payload separately, then copied prefix, body, and suffix into a contiguous
output chunk. The baseline encodes the complete framed string once per
chunk. The execution artifact was `207516e` for both.

| Workload / case | Before ops/s | Before p50/p75/p99 (µs) | Samples | After ops/s | After p50/p75/p99 (µs) | Samples | Paired throughput changes | MiB before → after | GC ms before → after |
|---|---|---|---|---|---|---|---|---|---|
| sync stream / SSE | 4,935 | 188.7/195.2/292.2 | 2,468 | 4,640 | 203.5/207.3/300.0 | 2,320 | -2.8%, -7.8%, -5.3% | 1102.2 → 1104.3 | 5.99 → 7.74 |
| sync stream / multipart | 5,102 | 188.0/191.3/280.7 | 2,551 | 4,782 | 201.8/203.9/309.7 | 2,392 | -2.4%, -6.3%, -10.4% | 1107.8 → 1102.8 | 4.65 → 8.08 |

The extra copies lost throughput in every pair for both formats. The
single encode per frame was retained. Platform JSON serialization still
handles dynamic values and errors, including application-defined scalar
results. The optional JIT remains deferred. The native and encoded scalar
stream cases separately expose the cost of formatting and emitting a full
129-payload stream.

The existing subscription benchmark measured 4,234 operations/s while
opening and draining 128 events per operation. The median, p75 and p99
were 225.8, 229.5 and 313.5 µs over 2,118 samples. This path has different
scheduling requirements from staged delivery. The existing variable
coercion comparison measured 24,645 operations/s with a compiled plan and
23,982 operations/s when compiling and running each time. The respective
p50/p75/p99 latencies were 38.7/40.4/68.4 and 40.1/41.1/67.2 µs, over
12,323 and 11,991 samples. These are single-session controls for behaviour
already in use.

## Audit observations

| Lesson | Decision and evidence |
|---|---|
| Monomorphic records, ordinary arrays and maps, schema pointers, explicit worklists | The [planner](../../packages/execution/src/plan.ts) already walks selections on a stack and uses the concrete type and response key for grouping. Work and positions carry stable shapes. The narrower queue representation was tested above and reverted. Type refs and list completion still use the schema and current nullable position. |
| Module-local cursor and visitor composition | Selection collection has a specialised traversal. Runtime state remains request-owned so callbacks can re-enter and overlapping requests can settle independently. The asynchronous resolver and subscription preflights cover cases where module-global state cannot be used. |
| Precomputed and lazy data | Concrete layouts and coercion plans already use cached metadata. Resolver metadata is now constructed only for actual callbacks. Predicate compilation and schema context retention were trialled and reverted. Stage partition reuse is retained, and the broad incremental options and cursor variant was rejected. |
| Synchronous continuation, lazy loaders and breadth scheduling | Present in the [engine](../../packages/execution/src/engine.ts). The lazy and batch cases are paired above. Stream pulling and subscription publication continue to have separate schedules. |
| Error records, lazy paths, boundary propagation and cancellation | The executor builds error paths on demand and tracks dead positions before later work can publish. Deferred work must build paths when announcing pending IDs. The backpressure probe and full mutant-covered checks verify these behaviours. Post-pass trimming would change when cancellation happens. |
| Framing, specialised output and transport lifetime | Each format emits a full frame on demand. The separate framing trial rejected extra copies. Run the existing packed compatibility gate for transport correctness. Distinct SSE connections remain the runner route, with WebSocket deferred by LLP 0016. |
| Host caches, phase boundaries and identity | Ordinary execution uses AST identity. The runner caches requests separately and now offers strict opt-in registration. [Trusted-document measurements](llp-0015-identity-benchmarks.md) reject the tested AST walker and show how repeated registration workloads compare with warm and uncached execution. |
| Shim and JIT | Compatibility is verified separately. This pass changes interpreted execution only. |
