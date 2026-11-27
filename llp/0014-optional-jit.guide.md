# LLP 0014: Optional JIT

**Type:** Guide\
**Status:** Deferred\
**Systems:** JIT, Execution\
**Related:** LLP 0005, LLP 0009, LLP 0015

## Intent and status

Deferred until LLP 0009 and LLP 0013 have interpreter results. A JIT is
optional and never required for gqqql's default performance. Ideas without
code generation are taken into LLP 0009 first
([graphql-jit notes](../docs/support/references/graphql-jit.md)).

## Rules

- Separate package `@gqqql/jit`; no default package imports it.
- Same results as the interpreter on the whole graphql-tla kit.
- `new Function` only in this package; document that some runtimes forbid it.
- Kept only if it beats the interpreter on LLP 0013 workloads by a margin
  recorded here.

## Verification and completion

Kit parity with the interpreter and a recorded benchmark margin.
