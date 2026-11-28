# graphql-tla verification

Run pnpm run verify:kit to build the packages the adapter uses, run the
pinned kit in strict mode and publish reports after every enabled stage
passes.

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
  records the responses and subscription lifecycle. The strict report can
  fail only the error location checks waived by LLP 0000. The experimental
  propagation-off fixture is outside the claimed spec profile.

The pinned kit has no `@defer` or `@stream` operation protocol.
The incremental model bridge runs the upstream properties directly with
`pnpm exec node packages/execution/tla/check-incremental.mjs`.

Syntax rejections and missing coordinate containers are normal results.
Unexpected exceptions and malformed responses fail the run. The kit report
gate requires the full pinned corpus and handshake capabilities across all
seven areas, the pinned negative controls, and the mutation and subscription
evidence described in LLP 0009.

Run adapter tests with pnpm run test --project verification.
