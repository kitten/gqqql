---
"@gqqql/validation": patch
"@gqqql/graphql-js": patch
"@gqqql/runtime": patch
---

Bound standalone field merging and validation diagnostic text. Report
these limits as `OPERATION_LIMIT_EXCEEDED` in the runner. Preserve the
schema's feature profile when sorting it through the GraphQL.js shim.
Validate `@defer` and `@stream` on every shim schema, including unbound
schemas with user-defined directives. Match native incremental validation
without enabling incremental execution.
