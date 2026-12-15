---
"@gqqql/validation": patch
"@gqqql/graphql-js": patch
---

Reduce repeated validation work when operations share fragments with
repeated variable uses or incremental delivery checks. Preserve diagnostic
order and per-operation errors.
