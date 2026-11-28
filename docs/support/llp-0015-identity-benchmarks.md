# Trusted document identity measurements

Measured on 2026-11-28 using gqqql `e94f018` and the identity benchmark in
this change. Node v22.23.5, Vitest 4.1.12, Apple M3 Ultra, Darwin 27.0.0,
low-power mode off. The benchmark uses built parser and printer entry
points and holds the parsed document constant. Each case has 250 ms warmup
and 500 ms timed sampling.

The direct walker uses type tags, collection lengths and the parser's
fixed property order to feed a 64-bit FNV-1a hash. The print comparison uses
the same FNV-1a implementation over the ordinary printer's output. The
Node SHA-256 case is a second print comparison. The hashes describe
different representations and are timed independently. This experiment
measures internal identity derivation only. It has no role in deciding
which supplied IDs to trust. [LLP 0015](../../llp/0015-trusted-documents.guide.md)

| Workload | Method | Ops/s | Median/p75/p99 (µs) | Samples | GC ms | Sampled MiB |
|---|---|---:|---:|---:|---:|---:|
| kitchen-sink | walk AST + FNV-1a/64 | 26,118 | 38.00 / 38.13 / 47.87 | 13,060 | 0.92 | 120.8 |
| kitchen-sink | print + FNV-1a/64 | 49,837 | 19.79 / 19.92 / 25.08 | 24,919 | 0.59 | 78.8 |
| kitchen-sink | print + SHA-256 | 116,771 | 8.46 / 8.50 / 11.38 | 58,386 | 0.46 | 77.5 |
| introspection | walk AST + FNV-1a/64 | 16,729 | 58.46 / 58.83 / 77.00 | 8,365 | 1.47 | 221.8 |
| introspection | print + FNV-1a/64 | 38,641 | 25.63 / 25.71 / 32.83 | 19,321 | 0.49 | 101.2 |
| introspection | print + SHA-256 | 129,046 | 7.67 / 7.71 / 9.33 | 64,524 | 0.59 | 98.7 |
| order-dashboard | walk AST + FNV-1a/64 | 6,477 | 152.88 / 153.42 / 197.71 | 3,239 | 3.00 | 566.5 |
| order-dashboard | print + FNV-1a/64 | 13,937 | 71.21 / 71.38 / 81.33 | 6,969 | 1.35 | 274.6 |
| order-dashboard | print + SHA-256 | 41,406 | 23.75 / 23.96 / 32.50 | 20,704 | 0.99 | 272.8 |
| many-small-operations | walk AST + FNV-1a/64 | 6,542 | 151.13 / 151.54 / 194.58 | 3,272 | 3.04 | 549.3 |
| many-small-operations | print + FNV-1a/64 | 16,086 | 61.58 / 62.17 / 78.71 | 8,044 | 1.34 | 306.3 |
| many-small-operations | print + SHA-256 | 30,961 | 32.04 / 32.17 / 42.83 | 15,481 | 1.26 | 305.6 |

GC time and sampled JavaScript heap allocations come from separate
10,000-iteration runs after 1,000 warmup calls, with the inspector sampling
every 4,096 bytes. Native allocations are outside those samples.

The tested direct walker was slower on all four workloads and produced
more sampled allocations than either print comparison. The result covers
this walker and these fixtures. No identity implementation is selected by
this experiment.

```sh
pnpm run build
GQQQL_BENCH_FULL=1 pnpm run bench document-identity.bench.ts --config bench/vitest.record.config.ts
pnpm --filter ./bench run bench:gc document-identity
```

## Repeated HTTP requests

Measured on the same machine with the built runner at `e3aa5c4`. Each of
three runs measured the same four cases in one Vitest process. The three
request cases consume the full response body and assert the response before
timing. Registration uses a host-assigned ID so it measures parse, validation,
and planning without SHA-256 verification. The table gives the median across
runs.

| Workload | Ops/s | Median/p75/p99 (µs) | Samples | Sampled MiB | GC ms |
|---|---:|---:|---:|---:|---:|
| Ordinary warm caches | 61,988 | 14.42 / 14.79 / 23.67 | 31,007 | 40.3 | 0.65 |
| Ordinary without parse and validation caches | 16,779 | 51.83 / 53.00 / 101.79 | 8,390 | 82.7 | 9.26 |
| Registered identifier | 63,962 | 13.83 / 14.42 / 21.21 | 31,981 | 38.4 | 0.24 |
| Register one document | 26,723 | 33.92 / 35.04 / 49.08 | 13,363 | 39.4 | 1.49 |

Sampled allocation and GC use separate runs of 1,000 iterations after
1,000 warmups, sampling every 4,096 bytes. They use built runner and
execution entry points from `207516e`. The runner source and registration
policy are the same as in the throughput comparison.

Registered requests ran about 3.8× as fast as requests without parse and
validation caches. They were within 8% of ordinary warm caches in each
run, with a different winner in the third run. The warm-cache comparison
does not establish a throughput gain.

```sh
pnpm run build
GQQQL_BENCH_FULL=1 pnpm run bench trusted-documents.bench.ts --config bench/vitest.record.config.ts
pnpm --filter ./bench run bench:gc trusted-documents
pnpm run verify:trusted
```
