# LLP 0006 benchmark snapshot

Recorded 2026-11-27 from a clean checkout at `86b4e3e` on Apple M3 Ultra
(arm64, Darwin 27.0.0, Node 22.23.5, low-power mode disabled).
`bench:record` timed the built package entry points, including graphql.web
1.3.4 and graphql-js 16.15.0 and 17.1.0. Parser baselines disabled source
locations. The timing cases are warm, with independent GC and sampled
allocation passes of 10,000 iterations after 1,000 warmup iterations.

gqqql parsing trailed graphql.web on all four workloads and exceeded both
graphql-js releases on many small operations. gqqql printing was between
graphql.web and the two graphql-js baselines in all four workloads.
The fixtures and recording procedure are documented in
[LLP 0013](../../llp/0013-benchmark-harness.guide.md#recording-llp-0006-results).

## Parser hot path follow-up

The name and ignored-token scanner and field lookahead changes were measured
on the same machine and Node version in one recording session. The baseline
was `7a05539` and the measured optimization branch was `e6ac8c5`. Both ran
`pnpm run build` and `bench:record` using built entry points.

| Workload | gqqql ops/s before | gqqql ops/s after | graphql.web ops/s before | graphql.web ops/s after | gqqql share before → after |
|---|---:|---:|---:|---:|---:|
| Kitchen sink | 161,522 | 197,869 | 242,708 | 264,083 | 66.5% → 74.9% |
| Introspection | 117,923 | 144,648 | 164,245 | 187,080 | 71.8% → 77.3% |
| Order dashboard | 46,178 | 57,756 | 69,052 | 77,463 | 66.9% → 74.6% |
| Many small operations | 72,016 | 77,134 | 95,593 | 101,194 | 75.3% → 76.2% |

The unchanged graphql.web control moved by 5.9–13.9% between recordings.
The first three workloads show a gain relative to the control. The change
on many small operations was under one percentage point. graphql.web remains
ahead on all four workloads. Median, p75, and p99 improved on all four.
GC time on many small operations rose from 2.42 to 2.72 ms, and sampled
allocation on introspection rose from 116.49 to 117.16 MiB.

## LLP 0008 parser follow-up

The name-scanner lookahead change was tested before integration as
`804e99f` against `1a25c23` on the Apple M3 Ultra running Node 22.23.5.
Six same-session Vitest 4.1.12 runs covered every ordering of the base,
candidate, and graphql.web 1.3.4 built ESM entry points. Each case used
400 ms warmup and 850 ms measurement. The table gives median throughput
as a share of the graphql.web control from each run.

| Workload | Base | Candidate | Change |
|---|---:|---:|---:|
| Kitchen sink | 84.61% | 88.77% | +4.16 percentage points |
| Introspection | 97.66% | 104.47% | +6.81 percentage points |
| Order dashboard | 92.38% | 99.92% | +7.53 percentage points |
| Many small operations | 88.89% | 99.84% | +10.94 percentage points |

The normalized result improved in all six runs on all four workloads.
Kitchen-sink parsing still trailed the control by 11.23%. Dashboard and
small-operation measurements were within 0.2 percentage points of it.

## LLP 0009 block string scan

The direct delimiter search was tested as `54e55e2` against `686d435`
with the same built ESM entry points, Apple M3 Ultra, Node 22.23.5,
Vitest 4.1.12 and graphql.web 1.3.4. Twelve runs covered each ordering
twice, with 400 ms warmup and 850 ms measurement per case.

| Workload | Base median ops/s | Candidate median ops/s | graphql.web median ops/s | Paired change vs. control, median / mean |
|---|---:|---:|---:|---:|
| Kitchen sink | 240,844 | 246,422 | 267,859 | +4.94 / +4.10 pp |
| Introspection | 172,599 | 178,015 | 175,217 | +0.31 / +0.38 pp |
| Order dashboard | 74,476 | 73,996 | 72,746 | −0.46 / −0.21 pp |
| Many small operations | 106,256 | 107,246 | 105,095 | −1.46 / +0.02 pp |

Kitchen-sink throughput improved in 11 of 12 runs. Its median share of
the control rose from 90.52% to 95.53%. The other workloads moved in both
directions across runs. The many-small-operations paired median dipped
while its paired mean was flat.

## LLP 0010 indentation scan

The indentation scanner was tested as `cc03371` against `1168795`.
Six runs covered all orders of both built ESM parsers and graphql.web 1.3.4
on the same Apple M3 Ultra with Node 22.23.5. Each used 400 ms warmup and
850 ms measurement per case.

| Workload | Base median ops/s | Candidate median ops/s | graphql.web median ops/s | Median paired change vs. control |
|---|---:|---:|---:|---:|
| Kitchen sink | 238,999 | 265,314 | 248,525 | +12.06 pp |
| Introspection | 172,879 | 227,172 | 167,322 | +32.15 pp |
| Order dashboard | 71,335 | 89,433 | 69,186 | +29.18 pp |
| Many small operations | 100,913 | 101,658 | 98,283 | −0.58 pp |

Kitchen-sink throughput improved across all six pairs. Its median share of
the control rose from 96.35% to 109.34% in this session. The many-small-operations
case improved in three pairs and had a mean paired change of +0.51 pp.
The two built parsers matched across 9,317 differential AST and syntax error
cases, and the pinned parse and coordinate syntax gates passed.

## Initial comparison

| Phase | Workload | Implementation | Ops/s | Median µs | p75 µs | p99 µs | Samples | GC ms | Sampled MiB |
|---|---|---|---:|---:|---:|---:|---:|---:|---:|
| parse | kitchen-sink | gqqql | 178900 | 5.50 | 5.54 | 7.62 | 89451 | 0.92 | 95.6 |
| parse | kitchen-sink | graphql.web | 265740 | 3.67 | 3.71 | 4.92 | 132871 | 1.11 | 111.5 |
| parse | kitchen-sink | graphql 16 | 191939 | 5.04 | 5.12 | 6.96 | 95970 | 1.76 | 248.2 |
| parse | kitchen-sink | graphql 17 | 195897 | 4.92 | 5.00 | 6.88 | 97949 | 1.13 | 243.5 |
| parse | introspection | gqqql | 133372 | 7.42 | 7.46 | 10.00 | 66686 | 0.48 | 115.8 |
| parse | introspection | graphql.web | 177641 | 5.50 | 5.58 | 7.62 | 88821 | 0.52 | 138.9 |
| parse | introspection | graphql 16 | 158906 | 6.12 | 6.17 | 8.42 | 79454 | 1.20 | 293.9 |
| parse | introspection | graphql 17 | 159866 | 6.08 | 6.12 | 8.42 | 79933 | 1.10 | 279.7 |
| parse | order-dashboard | gqqql | 51842 | 18.96 | 19.04 | 26.17 | 25921 | 1.52 | 315.1 |
| parse | order-dashboard | graphql.web | 74667 | 13.08 | 13.17 | 18.04 | 37334 | 1.43 | 387.4 |
| parse | order-dashboard | graphql 16 | 56792 | 16.50 | 18.00 | 22.75 | 28396 | 3.69 | 826.5 |
| parse | order-dashboard | graphql 17 | 61837 | 15.67 | 15.79 | 21.79 | 30919 | 3.63 | 793.4 |
| parse | many-small-operations | gqqql | 77735 | 12.42 | 12.67 | 17.13 | 38868 | 1.64 | 452.7 |
| parse | many-small-operations | graphql.web | 105014 | 9.17 | 9.25 | 12.71 | 52507 | 2.92 | 542.7 |
| parse | many-small-operations | graphql 16 | 57156 | 16.63 | 16.79 | 24.00 | 28578 | 5.02 | 1165.1 |
| parse | many-small-operations | graphql 17 | 60819 | 16.21 | 16.37 | 22.21 | 30410 | 5.06 | 1155.5 |
| print | kitchen-sink | gqqql | 141364 | 6.96 | 7.04 | 9.71 | 70682 | 0.32 | 66.9 |
| print | kitchen-sink | graphql.web | 431851 | 2.25 | 2.29 | 3.04 | 215926 | 0.39 | 78.8 |
| print | kitchen-sink | graphql 16 | 60393 | 16.25 | 16.33 | 22.46 | 30197 | 1.53 | 390.2 |
| print | kitchen-sink | graphql 17 | 61533 | 15.96 | 16.04 | 21.79 | 30767 | 1.71 | 396.9 |
| print | introspection | gqqql | 160824 | 6.13 | 6.17 | 8.21 | 80413 | 0.38 | 88.3 |
| print | introspection | graphql.web | 427811 | 2.29 | 2.29 | 3.12 | 213906 | 0.50 | 81.8 |
| print | introspection | graphql 16 | 42900 | 22.92 | 23.04 | 30.12 | 21450 | 2.05 | 517.7 |
| print | introspection | graphql 17 | 44659 | 22.00 | 22.08 | 30.37 | 22330 | 1.93 | 519.6 |
| print | order-dashboard | gqqql | 48946 | 20.08 | 20.21 | 27.75 | 24473 | 1.00 | 240.0 |
| print | order-dashboard | graphql.web | 142368 | 6.83 | 6.92 | 9.50 | 71185 | 1.03 | 241.1 |
| print | order-dashboard | graphql 16 | 14718 | 64.04 | 71.46 | 119.38 | 7359 | 6.08 | 1431.9 |
| print | order-dashboard | graphql 17 | 16041 | 61.17 | 61.33 | 86.67 | 8021 | 6.61 | 1435.1 |
| print | many-small-operations | gqqql | 34859 | 28.25 | 28.50 | 38.50 | 17430 | 1.04 | 286.9 |
| print | many-small-operations | graphql.web | 127161 | 7.63 | 7.71 | 10.75 | 63581 | 0.98 | 274.5 |
| print | many-small-operations | graphql 16 | 13231 | 73.83 | 74.38 | 140.50 | 6616 | 9.73 | 1883.7 |
| print | many-small-operations | graphql 17 | 13531 | 72.50 | 72.79 | 139.38 | 6766 | 9.67 | 1885.8 |
