# LLP 0014: Optional JIT

**Type:** Guide\
**Status:** Active\
**Systems:** JIT, Execution\
**Related:** LLP 0005, LLP 0009, LLP 0015

## Intent and status

The projection and completion JIT was rejected after measurement against
the optimised interpreter at `89cc671`. Correctness held for the
prototype. Performance decided whether to keep it.

Across 34 execution shapes, the median warm change was −3.5% for
synchronous per-object execution, −15.2% for asynchronous per-object
execution, +19.4% for synchronous batch execution and +14.3% for
asynchronous batch execution. Precomputing the same groups and type
choices with closures yielded +18.2% and +13.7% on the two batch modes.
The strongest initial generated batch result over closures fell from
+44.2% to a +3.5% paired median on rerun. Compilation plus execution
was slower than the interpreter on 133 of 136 native cases.

The prototype stays on a local experiment branch. The interpreter
remains the execution engine and the JIT package remains a stub.
[The experiment report](../docs/support/llp-0014-projection-completion.md)
records the full matrix, allocation samples, reference timings, parity
checks and compile break-even estimates.

## Rules for a future experiment

- Separate package `@gqqql/jit`; no default package imports it.
- Same results as the interpreter on the whole graphql-tla kit.
- `new Function` only in this package; document that some runtimes forbid it.
- Kept only if it beats the interpreter on LLP 0013 workloads by a margin
  recorded here.

## Preliminary experiment

An unretained prototype materialized schema-derived introspection data and
left dynamic fields with the interpreter. A built-entry-point recording
on Node 22.23.5, Apple M3 Ultra, arm64 Darwin 27.0.0 with low-power mode
off produced the following results against the interpreter at this phase's
starting revision, `2861291`. Each case used 250 ms warmup and 500 ms
measurement.

| Workload | Interpreter ops/s | Warm prototype ops/s | Compile + execute ops/s |
|---|---:|---:|---:|
| Schema-only variant | 22,545 | 277,194 | 8,132 |
| Existing mixed introspection workload | 19,398 | 75,284 | 5,892 |

The warm result suggests repeated schema-derived work is worth investigating
in the interpreter. Compilation costs more than a single interpreted call
in both workloads. These preliminary numbers precede interpreter
optimisation and cover only introspection. A future JIT decision requires a
new comparison against the optimised interpreter.

The temporary prototype also matched the interpreter's strict
graphql-tla reports, including the existing location waiver. The
experiment compared introspection vectors directly and delegated dynamic
work to the interpreter. The code and temporary verification mode were
removed when this plan was deferred.

## Verification and completion

The prototype passed the strict graphql-tla gate under Q40 and the
published specification examples. The recorded performance comparison
closed the experiment with no JIT implementation adopted.
