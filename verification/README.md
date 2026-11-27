# graphql-tla verification

Run pnpm run verify:kit to build the packages the adapter uses, run the
pinned kit in strict mode and publish reports after every enabled stage
passes.

- parse and parse-sdl cover executable, type system, extension and combined
  documents. The adapter checks the native AST and returns its syntax verdict.
- schema and schema-extensions exercise building immutable schemas and running
  the default validation rules. Vectors the kit marks unspecified are excluded.
- coordinate resolves coordinates against built schemas. The coordinate-parse
  report also checks production kind and names directly against every syntax
  vector.
- introspect and custom-directives require the September 2026 profile. The
  adapter projects the package's introspection views through the requested
  selections. LLP 0009 supplies the general executor.
- validate runs all default document validation rules against the kit's SDL
  schemas and combined documents. The report records the kit's unspecified
  readings, documented in LLP 0008.

Syntax rejections and missing coordinate containers are normal results.
Unexpected exceptions and malformed responses fail the run. The kit report
gate requires coverage of all graded vectors in each claimed area.

Run adapter tests with pnpm run test --project verification.
