# @gqqql/graphql-js

The compatibility package exposes GraphQL.js 17.1 API shapes over gqqql's
schema, parser, validator and executor. Use it as the single `graphql`
installation in the consumer's dependency graph. The package is private
during the proof of concept. The benchmark harness uses a packed local pnpm
override without publishing it.

## Differences from GraphQL.js 17.1

[LLP 0011](../../llp/0011-graphql-js-shim.guide.md#scope-decided) governs the compatibility boundary.

| Surface | GraphQL.js 17.1 | gqqql shim |
|---|---|---|
| Parsed documents | Ordinary AST objects with locations by default | Lazy read-only AST views always omit `loc` (Q37). Use `fromNativeDocument` for an editable public AST or `toNativeDocument` to convert back. |
| Errors | Validation and execution can refer to AST nodes and source locations | Results still carry `GraphQLError` instances. Parser locations are computed on access. Source-backed custom scalar literal validation errors include locations. Other validation and execution errors omit source locations (Q38) and include `extensions.coordinate` when available (Q39). Diagnostics can differ in wording. |
| Schemas | Type classes directly hold configuration and resolvers | Stable type wrappers expose writable field resolvers over immutable native schema metadata. |
| Execution | The stock executor consumes GraphQL.js ASTs and schema objects. Resolver info has own data properties. | Execution maps requests to native plans. Resolvers receive the original context and arguments in the same order. Resolver info reads use [shared prototype getters](../../llp/0011-graphql-js-shim.guide.md#lazy-resolver-info), which are absent from own-key enumeration and object spread. Ordinary native resolvers use the [native per-object info interface](../../llp/0009-execution.guide.md#per-object-resolver-info). |
| Writable field resolver hooks | Read when resolving each field position | See the [execution-entry hook binding](../../llp/0011-graphql-js-shim.guide.md#resolver-routing-by-coordinate). |
| Null conditional directive variable | Coercing a null variable for `@include(if:)` or `@skip(if:)` raises an execution error, even when a non-null variable default makes the use valid. | Field collection reads the coerced variable directly. Null excludes the selection for `@include` and keeps it for `@skip`. See [LLP 0009](../../llp/0009-execution.guide.md#field-plans). |
| Async iterable list results | Ordinary `execute` can consume an async iterable for a list field. | Ordinary `execute` supports synchronous iterables for list fields. The incremental executor accepts async iterables, including streamed enum values and objects with `isTypeOf`. |
| Validation | Standard rule visitors and custom rules use the GraphQL.js traversal | Standard rules use gqqql validation; custom visitors use the shim's `ValidationContext` and `TypeInfo`. |
| Extra validation rule errors | Extra and specified rule errors are interleaved in document traversal order. | Specified rule errors come first. `maxErrors` can retain a different diagnostic. See [the pinned shim tests](src/shim.test.ts#L957). |
| Directive and alias-conflict errors below a leaf | An alias conflict in the invalid selection set is reported before an unknown directive on one of the fields. | Directive validation runs before document-exit field merging. At `maxErrors: 2`, the shim keeps the leaf error and the directive error before truncation. GraphQL.js keeps the leaf error and the alias conflict. See [the pinned shim test](src/shim.test.ts#L987). |
| Split subscription execution | Exposes standalone source and selected-event execution | See [the subscription boundary](../../llp/0011-graphql-js-shim.guide.md#subscription-boundary). |
| Incremental delivery | GraphQL.js exposes current and legacy incremental APIs | `experimentalExecuteIncrementally` adapts the current format. Legacy incremental execution is outside the supported surface. |
| Feature profiles | GraphQL.js exposes standalone fragment argument and incremental entry points. | The standalone shim translates those entry points. For wrapped runtime schemas, see [LLP 0017](../../llp/0017-feature-profiles.guide.md#profile-boundaries). |
| Exports and identity | GraphQL.js ships its full public surface and internal module layout | Supported names and deep imports are listed in [the export map](package.json). Unsupported imports fail during resolution. ESM and CommonJS share constructors and function identities. |

Run the packed HTTP compatibility gate from a clean checkout.

```sh
pnpm install --frozen-lockfile
pnpm run build
pnpm --filter ./bench run compat shim
```

See [LLP 0011](../../llp/0011-graphql-js-shim.guide.md) and the
[consumer surface](../../docs/support/compat-surface.md).
