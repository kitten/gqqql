---
"@gqqql/execution": patch
"@gqqql/graphql-js": patch
---

Propagate failures while inspecting rejected resolver values through the execution promise. Only inherit resolver extensions from Error instances, including during subscription setup in the shim.
