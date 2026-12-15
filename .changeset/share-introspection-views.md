---
"@gqqql/schema": patch
---

Reduce memory use for introspection queries that visit the same schema
members through many paths. Keep response objects independent.
