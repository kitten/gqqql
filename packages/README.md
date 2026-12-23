# Architecture map

These design notes (LLPs) explain how [gqqql](../README.md) works and how to check it.

| Topic | Design notes |
| --- | --- |
| How the packages fit together | [0003 Package architecture](../llp/0003-package-architecture.explainer.md) |
| Parsing executable documents | [0006 Query parser](../llp/0006-query-parser.guide.md) |
| Building schemas from SDL | [0007 Schema parser and schema](../llp/0007-schema.guide.md) |
| Defining types and loaders in TypeScript | [0019 Code-first schemas and breadth-aligned loading](../llp/0019-code-first-builder.guide.md) |
| Checking operations against a schema | [0008 Validation](../llp/0008-validation.guide.md) |
| Resolving fields and coercing inputs | [0009 Values and execution](../llp/0009-execution.guide.md) |
| Sending deferred fields and streamed lists | [0010 Incremental delivery](../llp/0010-incremental-delivery.guide.md) |
| GraphQL.js compatibility | [0011 GraphQL.js shim](../llp/0011-graphql-js-shim.guide.md) |
| Serving requests | [0016 Runner](../llp/0016-runner.guide.md), [0018 Security defaults](../llp/0018-runner-security.guide.md) |
| Registering operations by ID | [0015 Trusted documents and document identity](../llp/0015-trusted-documents.guide.md) |
| Enabling language extensions | [0017 Feature profiles](../llp/0017-feature-profiles.guide.md) |
| Interpreting the specification | [0000 Boundaries](../llp/0000-boundaries.explainer.md), [normative sources](../llp/references.md) |
| Checking correctness | [0004 Conformance](../llp/0004-conformance-and-verification.explainer.md), [0022 Model and conformance checks](../llp/0022-gqqql-verification.guide.md) |
| Generated bounds and TanStack Oracles | [0004 Setup and commands](../llp/0004-conformance-and-verification.explainer.md#generated-bounds), [mutation gaps](../llp/0004-conformance-and-verification.explainer.md#mutation-gaps) |
| Measuring performance | [0005 Performance and benchmarks](../llp/0005-performance-and-benchmarks.explainer.md), [0013 Benchmark harness](../llp/0013-benchmark-harness.guide.md) |
| Working in this repository | [0001 Project setup](../llp/0001-project-setup.guide.md) |

## Reusable guides

These methods can be adopted independently. The last column shows how this repository applies each one.

| Method | What another project supplies | Local application |
| --- | --- | --- |
| [0002 Using LLP](../llp/0002-using-llp.guide.md) | Decision owners, navigation and checks | [Contributor workflow](../llp/0001-project-setup.guide.md#documentation-workflow) |
| [0012 TLA+ verification](../llp/0012-tla-verification.guide.md) | Models, bounded scenarios and drivers | [Model runner](../llp/0022-gqqql-verification.guide.md#model-runner) and [property index](../llp/0023-model-pairing.guide.md) |
| [0021 Property-based fuzzing](../llp/0021-property-based-fuzzing.guide.md) | Contracts, input domains and observations | [Bounds suite](../llp/0004-conformance-and-verification.explainer.md#generated-bounds) |
