# LLP 0014: Optional JIT

**Type:** Guide\
**Status:** Deferred\
**Systems:** JIT, Execution\
**Related:** LLP 0005, LLP 0009, LLP 0015

## Intent and status

Deferred until extensive optimisation of the interpreted paths has
finished and measurements identify a remaining workload where code
generation could help. A JIT is optional. Ideas without code generation
are taken into LLP 0009 first
([graphql-jit notes](../docs/support/references/graphql-jit.md)).

## Rules

- Separate package `@gqqql/jit`; no default package imports it.
- Same results as the interpreter on the whole graphql-tla kit.
- `new Function` only in this package; document that some runtimes forbid it.
- Kept only if it beats the interpreter on LLP 0013 workloads by a margin
  recorded here.

## Verification and completion

Kit parity with the interpreter and a recorded benchmark margin.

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
