---
"@gqqql/runtime": patch
"@gqqql/schema": patch
---

Reuse the disconnect listener across Node response writes and reduce work
when decoding HTTP requests. Reduce temporary allocations when extending
schemas, exporting introspection results and printing SDL.
