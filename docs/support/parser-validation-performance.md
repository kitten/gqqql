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

The eager-work probe measured parse only at 242,743 ops/s (121,372
samples), parse and index directives at 76,992 ops/s (38,497 samples), and
parse and index line starts at 196,631 ops/s (98,317 samples). The rejected
comment scans changed sampled allocation by less than 1.2 MiB on the
three ignored-token fixtures. Their throughput losses determined the
decision.

## Validation

The validation baseline is `23b69bf`, which includes the parser change.
The samples use a built, fixed schema and pre-parsed documents. Direct
validation runs fresh rule state every time. The separate warm HTTP sample
reuses both the parsed document and validation result. Sampling uses the
same warmup and measurement windows as the focused parser cases.
[Validation fixtures](../../bench/validation-workloads.ts)

The kept change skips allocation and lookup work in uniqueness rules when
the candidate list has fewer than two entries. The rules for unknown
arguments, unknown input fields, directive existence and directive
placement still run independently.

| Direct workload | Variant | Ops/s, paired runs 1–3 | Median, p75, p99 (µs), run 3 | Samples, run 3 | GC ms | Sampled MiB |
|---|---|---:|---:|---:|---:|---:|
| wide | Before | 9,383 / 9,479 / 9,713 | 99.96 / 101.08 / 137.04 | 4,857 | 16.62 | 1036.2 |
| wide | After | 10,015 / 10,021 / 9,992 | 97.42 / 98.29 / 131.00 | 4,996 | 18.30 | 734.0 |
| deep | Before | 5,367 / 5,308 / 5,136 | 198.88 / 200.63 / 253.46 | 2,568 | 21.00 | 1494.7 |
| deep | After | 5,592 / 5,542 / 5,529 | 176.75 / 178.92 / 243.75 | 2,765 | 22.09 | 1183.0 |
| invalid selections | Before | 9,965 / 9,633 / 9,880 | 95.92 / 96.79 / 132.46 | 4,940 | 40.33 | 1085.9 |
| invalid selections | After | 10,220 / 9,912 / 10,011 | 94.50 / 95.25 / 129.04 | 5,006 | 41.46 | 785.2 |
| directives and input objects | Before | 1,434 / 1,365 / 1,430 | 691.60 / 694.87 / 886.88 | 716 | 33.78 | 3413.0 |
| directives and input objects | After | 1,456 / 1,410 / 1,460 | 673.17 / 681.67 / 893.25 | 731 | 36.95 | 2785.6 |
| overlapping fragments | Before | 2,474 / 2,390 / 2,472 | 397.21 / 398.87 / 584.46 | 1,236 | 39.84 | 3913.3 |
| overlapping fragments | After | 2,506 / 2,507 / 2,446 | 401.83 / 406.08 / 623.38 | 1,223 | 40.55 | 2973.6 |
| variables across fragments | Before | 1,926 / 1,841 / 1,943 | 505.25 / 509.13 / 808.25 | 972 | 57.42 | 3070.7 |
| variables across fragments | After | 1,890 / 1,923 / 1,897 | 508.71 / 512.29 / 810.83 | 949 | 60.02 | 2565.0 |

Sampled heap allocation fell 16.5–29.2% across all six full-rule
workloads. Wide and deep throughput improved in all three pairs
(2.9–6.7% and 4.2–7.7%). The invalid and directive-heavy cases also
improved in all three pairs. Throughput mixed on fragment-heavy
(−1.1% to +4.9%) and variable-heavy documents (−2.4% to +4.5%).
Isolated field merging moved −2.0% to +1.5% in throughput and +0.4% in
sampled allocation. The warm HTTP control moved −1.8% to +3.2%.

### Applied and rejected lessons

- Retained one composed AST walk with independent rule state and a common
  schema pointer. The tested heap stack for the visitor was 2.2–6.6% slower
  on deep validation and 3.8–24.1% slower on full validation of overlapping
  fragments. Its deep-case sampled allocation rose from 1,494.7 to
  1,601.4 MiB. Fragment reachability and field-pair comparison already use
  explicit worklists.
- Retained name-based schema lookups, memoised field pairs and fragment
  reachability. An additional per-operation flattened variable-usage cache
  moved variable throughput between −1.7% and +3.7% across three pairs.
  Sampled allocation fell 2.2% and GC time rose from 57.42 to 61.22 ms
  on that workload. The prototype offered no repeatable throughput gain.
- Retained per-call validation state for independent and nested rule calls.
  The lexer uses module-local state only while parsing synchronously with
  no user callbacks.
- Retained error records, the error cap and schema coordinates. The tests
  cover invalid selections and preserve the default validation profile.
  Rejected per-frame getters for lazy owner coordinates. Compared with the
  kept uniqueness change, they lost 15.1–16.2% on wide validation in two
  pairs, with sampled allocation rising from 734.0 to 1,006.7 MiB.
- Retained host caching by schema and document identity. The warm control
  verifies the cache entry was reused. Trusted document registration,
  execution-specific techniques and shim timing are outside this pass.

```sh
GQQQL_BENCH_FULL=1 pnpm run bench validation.bench.ts --config bench/vitest.record.config.ts
pnpm --filter ./bench run bench:gc validation
```
