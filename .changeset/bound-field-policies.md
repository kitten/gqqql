---
"@gqqql/execution": patch
"@gqqql/schema": patch
---

Reuse field policy checks across abstract selections while charging each path
and checking the operation deadline. Reject unknown field policy options at
schema construction.
