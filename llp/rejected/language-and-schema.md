# Parser, schema and validation alternatives

These alternatives came from LLPs 0005–0008 and 0017.

| Alternative | Outcome |
| --- | --- |
| Alternate comment scanners and explicit selection parser stack | Rejected after parser workload regressions. |
| A shared selection walker with a branch for fragment arguments | Rejected after ordinary-input regressions under mixed warmup. Separate walkers share the lexer and productions. |
| Eager schema output-reference precomputation | Screened against request-side lookups. The additional schema-time setup did not establish a durable overall win. |
| Broad precomputation or extra schema frames in validation | Rejected where added setup or allocation slowed fresh and deep documents. |
| Aggressively sharing visits across field-merge scopes | Rejected where distinct spread input environments or applicability could be conflated. |
| Alternate configured-visitor composition and scheduling | Screened independently of the default rule schedule. The retained rule paths preserve independent visitor control and error order. |

The archived versions of LLPs 0006–0008 and 0017 at `d0df92f` contain the
individual variants and counterexamples.
