# Execution, shim and transport alternatives

These alternatives came from LLPs 0005, 0009–0013, and 0015–0017.

| Alternative | Outcome |
| --- | --- |
| Reconstruct field-error locations by reparsing | Rejected on hot-path cost. The accepted location waiver stays in the active conformance LLP. |
| Depth-first completion for arbitrary ready work or sibling roots | Rejected when it moved getters ahead of the loader drain or replayed observed list reads on failure. |
| Compact list runs, fused response targets and positions, packed target triples, smaller positions | Rejected where storing or revisiting the records slowed wide or callback-heavy workloads. |
| Adaptive inline ready depths | Rejected after losses on the large callback fixture despite gains on deep narrow and multi-root cases. |
| Deferred row positions through lazy target objects | Removed position allocations on ordinary rows but retained a target allocation per row. The four-row repeat was effectively flat. |
| Lazy child maps in the request-local selection-scope index | Held after 16 contention-filtered blocks per row against `4708ccd`. Deep 18 fresh gained 1.48% on Node 22 and 1.54% on Node 24, but fixed Multi-root did not improve reliably. The Hello decoded fresh guard estimated −1.32% in the matrix and −0.74% in a separate 32-pair repeat. The pooled diagnostic was −0.93% (95% CI −1.83% to −0.03%), so the experiment did not clear the guard. |
| Fixed-schedule probe before warm collector admission | Rejected after cold Dashboard losses. A later variant installs the probe at warm collector admission. |
| Canonical property loops at every column width | Rejected after native deep-tree losses. The general prefix covers short columns. |
| Computed response literals and reusable response shells | Rejected where rotating keys, dictionary transitions or repeated insertion and overwrite made them slower than ordered writes. |
| Completion closure caches and eager prepared entry points | Some warm routes improved, but first-use costs or wider controls regressed. |
| Wave-end null propagation | Rejected for correctness because it changes observed callback and cancellation order. |
| Mutable pending-stage continuation records | Rejected when moving the continuation into a larger record provided no repeatable improvement. |
| A synchronous-only incremental cursor settlement path | Rejected after stream-consumption differences stayed within run variability. |
| Legacy incremental execution and an Envelop-specific execution path | Kept outside the supported shim surface. |
| Caching Node request origins or buffering more HTTP output | Rejected without a repeatable host-level benefit. |
| Normalized document printing, AST-hash cache keys and a separate trusted-documents package | Explored during planning. The shipped admission contract uses host IDs for exact source text, optional digest verification and native document-identity caches. |
| Trust without registration-time validation | Rejected for correctness. |

The original LLPs and support write-ups at `d0df92f` retain the detailed
experiment variants and observations. Those results are historical.
