# Direct singleton selection scopes

The prototype and reference profiles on `@kitten/perf/cpu-phase-layout`
measure the random Deep 18 planning gap at `b1941c0`. Native plan entry
and collection took 3,072 ns and 2,996 ns on Nodes 22 and 24. Stock
GraphQL.js took 1,299 ns and 1,448 ns in that phase. Native still won
end to end. The JIT arm is not a planner-only comparison on this row
because unique requests compile every time.

The trial canonicalizes a singleton by its selection set in the existing
request index. It enters neither the prepared recipe lookup nor the
merged-scope trie for that singleton. The scope keeps either the raw set
or its observable list, not both. Its list is materialized only for the
existing scope view, merge and other consumers that need it. The trial
did not touch resolver views, positions, scheduling, callback lifetimes,
public `plan()`, deadlines or admission.

The same sampled execution-only allocation probe was run before timing.
Parsing and validation were outside the sampler. Each estimate used
10,000 executions.

| Random Deep 18 | Baseline bytes/request | Trial bytes/request |
| --- | ---: | ---: |
| Node 22 | 18,411 | 17,550 |
| Node 24 | 18,477 | 17,602 |

Reject the layout. Neither target row established a throughput gain,
let alone 10% on both runtimes. No timing guard had an interval wholly
below zero. The allocation savings were real in the probe but did not
translate into the target outcome. The full landing gate was not run.

Six accepted contention-filtered mirrored pairs per row, comparing with
`b1941c0`. The harness retried 26 contended pairs. Texts are unique in
random rows. Absolute rates are arm medians. Changes and intervals use
paired log throughput ratios.

| Row | Baseline ops/s | Prototype ops/s | Paired change (95% CI) |
| --- | ---: | ---: | ---: |
| deep-narrow-cold-22 | 48,792.67 | 49,310.40 | +0.64% [-2.34%, +3.71%] |
| deep-narrow-cold-24 | 50,546.26 | 51,366.95 | +0.56% [-1.25%, +2.40%] |
| deep-narrow-hot-22 | 414,271.65 | 426,388.19 | +2.46% [+0.61%, +4.34%] |
| deep-narrow-hot-24 | 460,475.01 | 460,348.52 | -0.21% [-1.70%, +1.30%] |
| deep-narrow-random-22 | 48,708.89 | 48,026.21 | -0.88% [-3.06%, +1.36%] |
| deep-narrow-random-24 | 50,316.64 | 50,843.86 | -0.19% [-1.92%, +1.57%] |
| flat50000-callbacks-hot-22 | 202.99 | 203.21 | -0.12% [-4.07%, +3.99%] |
| flat50000-callbacks-hot-24 | 240.43 | 237.23 | -1.50% [-4.22%, +1.31%] |
| flat50000-cold-22 | 682.15 | 704.43 | +2.67% [-0.63%, +6.07%] |
| flat50000-cold-24 | 793.59 | 795.39 | -0.02% [-1.46%, +1.45%] |
| hello-cold-22 | 273,221.21 | 273,283.37 | -0.54% [-3.39%, +2.38%] |
| hello-cold-24 | 280,397.25 | 287,971.31 | +2.26% [+1.32%, +3.21%] |
| hello-decoded-22 | 262,494.71 | 260,072.73 | -1.30% [-4.40%, +1.90%] |
| multi-root-hot-22 | 679,415.73 | 677,349.54 | -0.60% [-3.10%, +1.96%] |
| multi-root-hot-24 | 691,478.28 | 693,258.96 | -0.95% [-4.06%, +2.26%] |
| multi-root-random-22 | 88,252.43 | 88,904.58 | +0.28% [-1.66%, +2.25%] |
| multi-root-random-24 | 88,974.04 | 90,475.60 | +2.39% [-0.38%, +5.23%] |
| node-post-24 | 16,658.69 | 16,726.07 | +1.06% [-0.01%, +2.15%] |
| wide-cold-22 | 32,336.63 | 32,238.95 | +0.43% [-1.57%, +2.48%] |
| wide-cold-24 | 29,207.55 | 29,753.86 | +1.66% [-0.56%, +3.92%] |
| wide-hot-22 | 43,324.96 | 44,834.09 | +2.43% [-1.52%, +6.54%] |
| wide-hot-24 | 38,912.71 | 38,438.81 | -0.95% [-2.51%, +0.64%] |
