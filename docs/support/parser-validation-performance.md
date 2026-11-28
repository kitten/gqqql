# Parser and validation performance pass

Measured on 2026-11-28 with Node 22.23.5, Vitest 4.1.12 and pnpm 12.14.0,
on an Apple M3 Ultra running Darwin 27.0.0 with low-power mode off. The
initial baseline is `54e587e`. Timings load built entry points. The variants
ran in separate processes, with reversed order in repeated comparisons.

## Parser

The four original fixtures use graphql.web as an unchanged timed control.
The focused fixtures isolate short and long comments, indentation, Unicode
escapes, block strings, nested selections and syntax failure. Focused runs
use 250 ms warmup and 500 ms sampling. GC and JavaScript heap sampling use
10,000 iterations after 1,000 warmup calls. The sampled allocation figures
exclude native allocations. [Workloads](../../bench/parser-hot-path.ts)

The kept change returns a single split line directly if it contains
nonblank text. Other lines take the existing common-indent and blank-edge
path, with no slice before joining when every line is retained.

| Focused workload | Variant | Ops/s, runs 1 and 2 | Median, p75, p99 (µs), run 2 | Samples, run 2 | GC ms | Sampled MiB |
|---|---|---:|---:|---:|---:|---:|
| single-line block strings | Before | 110,457 / 110,986 | 8.75 / 8.87 / 12.04 | 55,493 | 1.40 | 354.1 |
| single-line block strings | After | 123,207 / 123,543 | 7.87 / 7.96 / 10.92 | 61,772 | 1.62 | 352.8 |
| multiline block strings | Before | 67,481 / 65,860 | 14.71 / 15.00 / 20.29 | 32,930 | 1.77 | 462.1 |
| multiline block strings | After | 71,286 / 72,202 | 13.37 / 13.67 / 18.42 | 36,101 | 1.68 | 426.5 |

Single-line throughput improved 11.3–11.5% and multiline throughput improved
5.6–9.6%. Multiline sampled allocation fell 7.7%. Single-line allocation
was nearly flat, and sampled GC time increased by 0.22 ms for that case.
The original fixtures ranged from −2.4% to +6.8% after normalising to the
graphql.web control, without a repeatable loss. The focused indentation
fixture moved −0.7% and −0.6%.

### Applied and rejected lessons

| Lesson | Result |
|---|---|
| Uniform AST, shared empty lists, direct tree construction and one shared lexer for executable and SDL syntax | Already applied. These benchmarks retain the existing AST shape. Schema indexes are built by the schema subsystem. |
| Module-local cursor, character-code scanning, sticky regexes and reused lookahead | Already applied. The block-string change skips intermediate arrays and joins. Rejected the unconditional sticky comment scanner. It gained 134–136% on long comments and lost 8–16% on short comments and 29–32% on whitespace over three paired runs. A hybrid that switched after 32 code units gained 123–126% on long comments and lost 2–11% on whitespace. |
| Explicit stack for nested selections | Rejected the tested selection stack. It lost 3–10% on the depth-128 fixture and 15–17% on introspection relative to the control. Sampled allocations on depth 128 rose from 390.7 to 578.5 MiB. The tested stack handled selections only. Other grammar productions still require separate depth work. |
| Derive directive indexes on demand and format syntax positions only for errors | Already applied. The focused experiment times an extra tree walk and side-table construction on a parsed kitchen-sink document, and a separate eager line-start pass. These are cost probes for eager work. Neither changes core parser diagnostics. |
| Source-string cache at the host boundary, separate shim timing, conformance outside benchmark timing | Already applied by the runner and harness. This pass leaves request identity, the shim and syntax error shape alone. |

The candidate was covered by the strict parse and coordinate kits, the
section examples, and a focused regression for spaces, tabs and U+2028
inside single-line block strings.

```sh
pnpm run build
GQQQL_BENCH_FULL=1 pnpm run bench parse.bench.ts parser-hot-path.bench.ts --config bench/vitest.record.config.ts
GQQQL_BENCH_FULL=1 pnpm run bench parser-policy.bench.ts --config bench/vitest.record.config.ts
pnpm --filter ./bench run bench:gc parser-hot-path
```

The eager-work probe measured parse only at 242,743 ops/s (121,372 samples), parse and index directives at 76,992 ops/s (38,497 samples), parse and index line starts at 196,631 ops/s (98,317 samples).
