# Shared resolver frame and lazy leaf positions

The request-object trial on `@kitten/perf/request-objects`
keeps the current breadth scheduler. Rich views share a request frame.
An eligible leaf view starts with its parent and response key, and promotes
to a writable position for signals, exceptional completion or suspension.
Each callback still gets a distinct view. Timed, staged and batch work
keeps the existing position path. Nothing is retained across requests.

The earlier flat prepared program kept ordinary positions and views and
instead replaced scheduling with a tape. It regressed warm Deep 18 by
15.23% on Node 22 and 15.66% on Node 24. This trial tests the object
boundary independently and does not retry the tape.

## Allocation and V8 output

The measured Deep 18 routes make 19 instead of 37 explicit position
constructions, and still make 35 rich views. Warm Multi-root remains at
seven positions and no rich views. Sampling captures execution only, over
10,000 requests per arm, with parsing and validation outside the sampler.

| Workload | Node | Baseline B/request | Trial B/request |
| --- | ---: | ---: | ---: |
| Deep 18 random | 22 | 18,460 | 20,185 |
| Deep 18 random | 24 | 18,542 | 20,203 |
| Deep 18 warm | 22 | 8,655 | 10,366 |
| Deep 18 warm | 24 | 8,551 | 10,254 |
| Multi-root fixed | 22 | 4,089 | 4,078 |
| Multi-root fixed | 24 | 3,722 | 3,772 |

In Node 24's `dispatchPreparedStep` TurboFan graph, escape analysis
removes the baseline resolver-view allocation. In the trial, the view is
read after the callback and the request frame is stored on the engine.
The edited graph keeps the view and frame allocations live. Its optimized
instructions grew from 4,624 to 6,004 bytes. Fewer constructor calls did
not mean fewer physical allocations. The build, lint and type check and
all 2,606 tests, including retained views and a pending leaf error, passed.

## Throughput screen

Against `b1941c0`, six complete contention-filtered mirrored blocks per
row on Node 22.23.5 and 24.22.2. Random documents were unique per request.
An operation rate is the median of paired arms' per-process medians. The
change and 95% interval come from the paired log throughput ratios.

| Row | Baseline ops/s | Prototype ops/s | Paired change (95% CI) |
| --- | ---: | ---: | ---: |
| deep-narrow-cold-22 | 48,053.32 | 47,699.83 | -0.86% [-2.85%, +1.18%] |
| deep-narrow-cold-24 | 49,421.73 | 49,774.20 | +0.37% [-1.04%, +1.79%] |
| deep-narrow-hot-22 | 412,346.62 | 389,258.47 | -4.32% [-7.26%, -1.30%] |
| deep-narrow-hot-24 | 456,027.88 | 445,938.84 | -2.50% [-5.51%, +0.60%] |
| deep-narrow-random-22 | 47,959.77 | 48,041.89 | -0.11% [-1.38%, +1.18%] |
| deep-narrow-random-24 | 49,402.83 | 48,952.22 | -0.69% [-2.37%, +1.01%] |
| flat50000-callbacks-hot-22 | 192.23 | 191.98 | -0.73% [-4.37%, +3.06%] |
| flat50000-callbacks-hot-24 | 239.17 | 235.47 | -1.95% [-3.69%, -0.17%] |
| flat50000-cold-22 | 678.26 | 685.42 | +1.39% [-0.15%, +2.95%] |
| flat50000-cold-24 | 786.00 | 791.50 | +0.57% [-0.74%, +1.90%] |
| hello-cold-22 | 265,607.49 | 264,406.46 | -1.18% [-3.49%, +1.19%] |
| hello-cold-24 | 280,844.27 | 280,934.71 | -0.30% [-3.33%, +2.83%] |
| hello-decoded-22 | 261,479.95 | 259,868.67 | -0.83% [-3.27%, +1.68%] |
| multi-root-hot-22 | 665,545.84 | 659,419.49 | -0.95% [-2.17%, +0.28%] |
| multi-root-hot-24 | 685,291.52 | 677,358.19 | -1.20% [-3.10%, +0.74%] |
| multi-root-random-22 | 87,786.62 | 86,329.16 | -1.86% [-2.94%, -0.76%] |
| multi-root-random-24 | 86,975.59 | 87,723.96 | +0.54% [-1.02%, +2.12%] |
| node-post-24 | 16,882.68 | 16,752.60 | -0.68% [-1.56%, +0.21%] |
| wide-cold-22 | 31,675.80 | 31,207.31 | -0.56% [-4.02%, +3.03%] |
| wide-cold-24 | 29,165.46 | 28,981.85 | -0.58% [-2.02%, +0.88%] |
| wide-hot-22 | 44,170.83 | 44,468.68 | +3.29% [-7.11%, +14.84%] |
| wide-hot-24 | 38,914.28 | 38,204.77 | -0.61% [-1.75%, +0.54%] |

## Decision

Reject the layout. Neither warm nor random Deep 18 gained 15% on both
Nodes. Warm Deep 18 on Node 22, random Multi-root on Node 22 and warm
Flat 50,000 callbacks on Node 24 regressed with intervals below zero.
A follow-up must preserve the optimizer's ability to eliminate unused
resolver views before trading writable positions for virtual leaves.

The separate packed shim follow-up found no clear change in direct warm
Flat 50,000 callbacks on Node 22 between `9a924ef` and `b1941c0`.
Sixteen accepted mirrored pairs produced -0.18% [-2.06%, +1.73%] with
both arms at about 117 ops/s. Rejections were 39 attempts in the shim
follow-up and 32 attempts in the prototype screen, by the same host rule.
