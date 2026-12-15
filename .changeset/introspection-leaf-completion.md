---
"@gqqql/execution": patch
---

Use ordinary scalar completion for introspection leaves to reduce
temporary allocations while preserving error paths and deadlines.
