# Public entry points and bounds ownership

Use the [package manifests](../../packages/) to review supported imports.
The [built consumers](../export-consumers.mjs) check resolution, declarations
and README examples across the export maps. The [Oracles adapter](../gaps/bounds.test.mjs)
names implementation files for [mutation checks](../../llp/0004-conformance-and-verification.explainer.md#mutation-gaps).
An import can reach several files. Give a file ownership only when a property
asserts an effect of changing its behaviour. A source hit alone gives no such evidence.

## Runtime contracts

Read names below with the `@gqqql/` prefix. For a new export, identify its
source under `gqqql-source`, group aliases of that source and check the
observable contract before expanding ownership. Use `pnpm bounds gaps --list`
to see the current mutation targets.

| Entry | Observation or separate evidence |
| --- | --- |
| `ast` | [Syntax](syntax.mjs) checks the public node shapes. [Visitor](visitor.mjs) checks the two narrowing guards against positions in executable documents, including named fragments, fragment spreads and inline fragments. |
| `builder` | [Builder](builder.mjs) checks callback identity, arity, alias metadata, argument presence and values during execution. Compare nested type expressions with authored SDL and reject copies at argument construction. [Loader tests](../../packages/builder/src/__tests__/runtime.loaders.test.ts) cover loadable objects. |
| `builder/dev` | [Writer tests](../../packages/builder/src/__tests__/dev.test.ts) check one write, path, canonical SDL, completion identity and failures. File I/O belongs to the supplied writer. |
| `errors` | [Error records](inventory-errors.mjs) count native columns independently, check location and coordinate precedence and recover the cause only on the original response. [Disclosure tests](../../packages/errors/src/__tests__/index.test.ts) check safe marking and wrappers. |
| `visitor` | [Traversal and folding](visitor.mjs) compare ordered paths with a structural walk, filter each member's callbacks independently and check bottom-up edits, input preservation and identity of unchanged branches. [Unit tests](../../packages/visitor/src/__tests__/index.test.ts) cover stack depth and reentrancy. |
| `query-parser`, `schema-parser`, `printer` | [Syntax records](syntax.mjs), [grammar examples](../spec-examples/README.md) and [printer tests](../../packages/printer/src/__tests__/index.test.ts) check separate grammar and rendering obligations. |
| `schema`, `validation`, `values` | Use the [conformance checks](../../llp/0022-gqqql-verification.guide.md), [generated execution cases](../__tests__/generated-execution.test.mjs) and [coercion plan tests](../../packages/values/src/__tests__/index.test.ts). Direct plan reuse and enum bindings are candidates for cold and warm comparisons. |
| `execution` | [Resolver observations](resolver.mjs), [cancellation](cancellation.mjs) and [execution models](../../packages/execution/tla/README.md) cover dispatch, lifetime and ordering. |
| `runtime`, `runtime/runner`, `runtime/fetch`, `runtime/websocket` | [Admission](admission.mjs), [decoded operations](decoded.mjs) and [host resources](resources.mjs) cover requests and delivery. |
| `runtime/node`, `runtime/response` | Keep [Node wire tests](../../packages/runtime/src/__tests__/node.http-wire.test.ts) and [response tests](../../packages/runtime/src/__tests__/response.test.ts) as direct evidence. A Fetch history alone cannot establish socket behaviour or all encoder branches. |
| `graphql-js` and its runtime subpaths | [Compatibility](compatibility.mjs) and the [shim suites](../../packages/graphql-js/src/) cover language, error, execution, type, utilities and validation behaviour. Group `index`, `graphql`, `.js` aliases and re-exports with the implementation they expose. Keep version exports under packaging checks. The standalone `jsutils/isObjectLike` predicate is a candidate for a property over primitives, objects and functions. |

## Typed APIs

Use [type tests](../../llp/0001-project-setup.guide.md#tests-type-tests-and-benchmarks)
for erased contracts. The [builder tests](../../packages/builder/src/__tests__/index.test-d.ts)
exercise inferred defaults, wrappers, resolver signatures and profiles.
[Execution](../../packages/execution/src/__tests__/resolvers.test-d.ts),
[loader](../../packages/execution/src/__tests__/resolver-values.test-d.ts),
[validation](../../packages/validation/src/__tests__/index.test-d.ts),
[runner](../../packages/runtime/src/__tests__/runner.test-d.ts) and
[transport](../../packages/runtime/src/__tests__/transport.test-d.ts)
tests check their public signatures. A negative type test for replacing a
folder node with the wrong kind would complement the built `NodeByKind` import.

These shim paths and their `.js` aliases export only types. The built
consumers check imports. Use the [execution](../../packages/graphql-js/src/__tests__/index.test-d.ts)
and [language](../../packages/graphql-js/src/language/__tests__/index.test-d.ts)
type suites for more specific assertions.

| Path under `@gqqql/graphql-js/` | Type-test candidate |
| --- | --- |
| `execution/ExecutionArgs`, `execution/Executor`, `execution/incremental/IncrementalExecutor` | Assignment of request fields and ordinary, initial and subsequent result shapes |
| `language/reducer` | Kind-specific reducer callbacks |
| `utilities/typedQueryDocumentNode` | Variable and result inference and executable-only definitions |

Exclude `/internal` and `/internal/introspection` from this public inventory.
Their [integration contracts](../../llp/0003-package-architecture.explainer.md#dependency-graph)
are exercised through consuming packages.
