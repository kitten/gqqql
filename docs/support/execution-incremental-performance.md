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
