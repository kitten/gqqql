# Prerelease direct benchmark sample

Measured 2026-12-12 on Apple M3 Ultra (arm64), Node.js 24.22.3,
using the built workspace shim and GraphQL.js 17.1.0. This is a small
single-host sample, not the full packed-shim direct/HTTP parity gate.

The existing [direct scoreboard driver](../../bench/scoreboard-direct.mjs)
ran each row in two independent process orders: shim then stock, and stock
then shim. Each process used the defaults: 500 ms warmup and three 330 ms
measurement windows. Rates below are medians over all six windows per
engine. Ratios divide those medians; no confidence interval is claimed.
The driver checked authored expected results and response hashes before
measurement. Both engines and both orders produced identical hashes per
fixture.

Hot rows reuse a parsed and validated document and measure execution. Cold
rows use new source text and include parsing, validation and execution.
Schema construction and ordinary response serialization are outside timing.
The tree fixture has 24 nested levels across 512 list items. Fixture sources:
[scoreboard fixtures](../../bench/scoreboard-fixtures.mjs) and
[execution workloads](../../bench/execution-workloads.ts).

| Workload | State | gqqql shim ops/s | GraphQL.js ops/s | Ratio |
|---|---|---:|---:|---:|
| Hello | hot | 2,207,548 | 431,599 | 5.11× |
| Hello | cold | 120,442 | 18,066 | 6.67× |
| Tree in list 24×512 | hot | 634 | 354 | 1.79× |
| Tree in list 24×512 | cold | 596 | 320 | 1.86× |

Reproduction from the built checkout, with raw outputs kept outside the
checkout:

```sh
pnpm run build
pnpm --filter ./bench exec node scoreboard-direct.mjs hello shim hot
pnpm --filter ./bench exec node scoreboard-direct.mjs hello stock hot
```

The sampled IDs were `hello` and `deep-tree`, phases `hot` and `cold`,
with each engine order reversed for the second pair. Workload, cache state,
hardware and runtime affect the result. This sample says nothing about
HTTP throughput, other Node versions or the native runner's security overhead.

Per-process median rates, in execution order:

| Workload / state | Shim-first shim | Shim-first stock | Stock-first stock | Stock-first shim |
|---|---:|---:|---:|---:|
| hello / hot | 2,189,755 | 431,582 | 431,615 | 2,224,755 |
| hello / cold | 123,287 | 17,954 | 18,543 | 118,099 |
| deep-tree / hot | 644 | 355 | 353 | 626 |
| deep-tree / cold | 600 | 325 | 319 | 592 |
