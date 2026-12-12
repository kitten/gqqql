# gqqql contributor entrypoint

Read the governing LLP before changing a package and update durable intent in
the same change. [The LLP map](packages/README.md) routes package work.

- [Boundaries and sources of correctness](llp/0000-boundaries.explainer.md):
  goals, specification tracking, implementation ancestry and the GraphQL.js
  consultation boundary.
- [Project setup](llp/0001-project-setup.guide.md): pnpm/toolchain, packaging,
  required checks, privacy and separately authorized upstream/release actions.
- [Documentation workflow](llp/0002-using-llp-in-gqqql.guide.md): canonical rule
  ownership, source comments, references and the complete `check` command.
- [Package architecture](llp/0003-package-architecture.explainer.md): layers,
  public API, native AST/error shapes and shim-only compatibility shapes.
- [Conformance policy](llp/0004-conformance-and-verification.explainer.md):
  spec-derived expectations, permitted black-box differential comparisons,
  model obligations and published-example coverage.
- [Performance principles](llp/0005-performance-and-benchmarks.explainer.md),
  [verification mechanics](llp/0012-tla-verification.guide.md) and
  [benchmark procedures](llp/0013-benchmark-harness.guide.md).

[Source readings, pinned repositories and citation indexes](llp/references.md)
provide attributed supporting material. Active LLPs describe the current system.
