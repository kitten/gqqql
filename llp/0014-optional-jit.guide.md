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

The interpreter remains the execution engine. The workspace has no JIT package.
[The experiment report](../docs/support/llp-0014-projection-completion.md)
records the full matrix, allocation samples, reference timings, parity
checks and compile break-even estimates.

## Scaled projection retrial

The scale profile still found most of the 50,000-row and 24×512 tree
cost in dispatch and completion. A private experiment compared a
generated projection and a closure interpreter over the same validated
projection plan. The reference was the ordinary interpreter with the
liveness change from LLP 0009. Both projection backends used synchronous
plain input records, arrays and canonical `Int` and `String` values.
The byte preflight checked each result against the authored response,
including the GraphQL JIT 0.10.1 controls.

These are execution-only medians in ops/s across six rotated 290 ms
laps. Compile-charged rows include projection planning and compilation
after validation. All rows exclude serialization.

| Variant | Flat 10,000 | Flat 50,000 | Tree 24×512 |
|---|---:|---:|---:|
| Interpreter | 657 | 127 | 634 |
| Closures, warm | 2,717 | 287 | 2,294 |
| Generated, warm | 4,831 | 360 | 3,963 |
| Closures, compilation charged | 2,667 | 284 | 2,283 |
| Generated, compilation charged | 4,542 | 362 | 3,276 |
| GraphQL JIT, warm | 2,897 | 534 | 3,057 |
| GraphQL JIT, compilation charged | 2,672 | 459 | 2,033 |

Generation improved on identical closure plans by 26–78% warm. The
50,000-row generated warm range was 338–368 ops/s, against 228–296 for
closures. The 24×512 ranges were 3,902–4,058 and 2,226–2,323. Those
comparisons isolate the generated projector from the much larger
difference between the projection contract and a full engine. Most of
the interpreter-to-generated gap also appeared with closures alone.

Keep the workspace free of a production JIT. The experimental projection
contract covers a single ordinary query and fixed selection shape. It
does not establish parity for application resolvers, custom coercion,
iterators, error propagation, cancellation or staged delivery. It also
cannot execute where dynamic JavaScript compilation is disabled. A
warm gain on closed inputs does not establish the benefit of supporting
the same semantics as the interpreter. Correctness decided.

## Closure-only kernel comparison

[LLP 0009](0009-execution.guide.md#closure-kernel-comparison) records the
separate breadth-column and depth-first closed-subtree builds, their
paired measurements against the interpreter and reference engines, and
the scheduling and bailout trade-offs. Both use closures in their local
executor builds. The code-generation decision above remains in effect.

## Rules for a future experiment

- Separate package `@gqqql/jit`; no default package imports it.
- Same results as the interpreter on the whole graphql-tla kit.
- `new Function` only in this package; document that some runtimes forbid it.
- Kept only if it beats the interpreter on LLP 0013 workloads by a margin
  recorded here.

## Verification and completion

The prototype passed the strict graphql-tla gate under Q40 and the
published specification examples. The recorded performance comparison
closed the experiment with no JIT implementation adopted.
