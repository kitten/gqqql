---
"@gqqql/schema": patch
"@gqqql/graphql-js": patch
---

Share directive locations with the schema in introspection results. Treat these
arrays as readonly because mutating them also changes the schema.
