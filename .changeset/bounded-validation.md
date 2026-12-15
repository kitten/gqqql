---
"@gqqql/validation": patch
"@gqqql/graphql-js": patch
"@gqqql/runtime": patch
---

Bound standalone field merging and validation diagnostic text. Report
these limits as `OPERATION_LIMIT_EXCEEDED` in the runner. Preserve the
schema's feature profile when sorting it through the GraphQL.js shim.
Apply incremental validation in the shim for schemas bound to incremental
delivery. Keep authored directives on unbound schemas under ordinary checks.
