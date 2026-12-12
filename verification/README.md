# graphql-tla verification

Run `pnpm --filter ./verification run conformance` to build the packages the
adapter uses, run the pinned kit in strict mode and publish reports after
every enabled stage passes. `conformance:built` runs the same gate after an
existing successful build; the root `pnpm verify` uses that route.

- parse and parse-sdl cover executable, type system, extension and combined
  documents. The adapter checks the native AST and returns its syntax verdict.
- schema and schema-extensions exercise building immutable schemas and running
  the default validation rules. Separate adapter tests submit the unspecified
  schema vectors and check the readings recorded in LLP 0007.
- coordinate resolves coordinates against built schemas. The coordinate-parse
  report also checks production kind and names directly against every syntax
  vector.
- introspect and custom-directives require the September 2026 profile. The
  adapter sends queries through the native executor (LLP 0009).
- validate runs all default document validation rules against the kit's SDL
  schemas and combined documents. The report records the kit's unspecified
  readings, documented in LLP 0008.

- coerce captures the arguments and paths passed to real resolvers, including
  calls below the root and arguments received by subscription source resolvers.
  It uses the unvalidated execution entry points and the standard JSON parser.
- execution lets the kit settle real resolver promises and list items, then
  records the responses and subscription lifecycle. [LLP 0012](../llp/0012-tla-verification.guide.md) records the claimed profile and strict gate.

The pinned kit has no `@defer` or `@stream` operation protocol.
The incremental model bridge runs the upstream properties directly with
`pnpm --filter ./verification run models Incremental`.

[Gate and report contract](../llp/0012-tla-verification.guide.md).

Run adapter tests with `pnpm test --project verification`. The
[published-example recipe](spec-examples/README.md) generates the fixture for
`pnpm --filter ./verification run spec-examples`. The conditional trusted-runner
comparison is `pnpm --filter ./verification run conformance:trusted`, after
ordinary conformance reports exist.
