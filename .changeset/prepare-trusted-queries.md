---
"@gqqql/execution": patch
"@gqqql/runtime": patch
---

Set `prepareTrustedQueries: true` on HTTP and WebSocket runners to prepare
eligible trusted queries at startup in the existing document cache.
