---
"@gqqql/runtime": patch
"@gqqql/schema": patch
---

Queue Node response frames while writes can proceed and reduce work when
decoding HTTP requests. Reduce temporary allocations when extending schemas,
exporting introspection results and printing SDL.
