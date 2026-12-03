# Prepared scalar variable slots

The trial stores an immutable scalar slot list in the existing bounded
operation recipe and replaces per-request variable program compilation
on a reused query without scalar hooks. The list holds only names, scalar
types, nullability and primitive defaults. Own-property reads, scalar
coercion, input error paths and deadline checks still run per request.
The ordinary compiler handles other inputs. No registry read, scheduler
transition or resolver view changes.

The trial did not clear its screen. Warm Multi-root improved only on Node
22, and Node 22 warm and random Deep 18 lost throughput. The random Deep
18 row has no variables or reused plan, so the retained slots do not run
there. The common preparation function grew from 522 to 551 bytes of V8
bytecode on Node 22. The trace showed no lost inline at operation entry:
the caller still inlines the ordinary template entry and leaves
preparation out of line in both builds. The screen does not establish
which effect caused the random-row loss.

Heap sampling of 10,000 executions after warmup attributed 4,735 → 4,115
bytes per warm Multi-root request to library code on Node 22 and
4,556 → 3,931 on Node 24. Random Multi-root was nearly unchanged
(8,932 → 8,934 and 9,275 → 9,256 bytes). Reduced allocation did not
establish a warm throughput win on both Nodes.

## Throughput screen

The reference is `b580de2`. Rates are medians. Changes and 95% intervals
use paired log ratios. The existing contention filter applies to both
arms. Random request texts are unique.

| Row | Baseline ops/s | Trial ops/s | Paired change [95% CI] |
|---|---:|---:|---:|
| deep-narrow-cold-22 | 48,050 | 47,686 | -1.00% [-3.04%, +1.09%] |
| deep-narrow-cold-24 | 49,867 | 50,394 | -0.45% [-2.77%, +1.93%] |
| deep-narrow-hot-22 | 422,321 | 414,987 | -1.54% [-3.02%, -0.03%] |
| deep-narrow-hot-24 | 450,972 | 453,910 | +0.30% [-0.52%, +1.12%] |
| deep-narrow-random-22 | 47,546 | 47,041 | -0.92% [-1.61%, -0.22%] |
| deep-narrow-random-24 | 49,359 | 49,781 | +0.52% [-0.50%, +1.55%] |
| flat50000-callbacks-hot-22 | 198 | 203 | +1.12% [-2.30%, +4.66%] |
| flat50000-callbacks-hot-24 | 239 | 239 | +1.30% [-3.24%, +6.05%] |
| flat50000-cold-22 | 691 | 660 | -3.12% [-6.77%, +0.67%] |
| flat50000-cold-24 | 785 | 782 | -0.60% [-2.55%, +1.39%] |
| hello-cold-22 | 265,821 | 266,808 | +0.38% [-2.83%, +3.70%] |
| hello-cold-24 | 278,069 | 279,928 | +2.26% [-1.97%, +6.68%] |
| hello-decoded-22 | 260,468 | 257,343 | +0.15% [-1.64%, +1.98%] |
| multi-root-hot-22 | 750,024 | 757,470 | +1.40% [+0.10%, +2.73%] |
| multi-root-hot-24 | 773,590 | 746,551 | -2.58% [-6.00%, +0.97%] |
| multi-root-random-22 | 87,215 | 86,903 | -0.50% [-1.74%, +0.76%] |
| multi-root-random-24 | 87,506 | 87,436 | +0.35% [-1.49%, +2.22%] |
| node-post-24 | 16,911 | 16,860 | -0.24% [-1.41%, +0.94%] |
| wide-cold-22 | 31,862 | 32,309 | +0.98% [-2.21%, +4.28%] |
| wide-cold-24 | 29,209 | 29,044 | +0.54% [-1.23%, +2.35%] |

Eight accepted mirrored pairs per row, 53 discarded pair attempts.
Clear wins on target: multi-root-hot-22
Clear regressions: deep-narrow-hot-22, deep-narrow-random-22
Verdict: does not pass
