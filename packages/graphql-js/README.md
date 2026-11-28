# @gqqql/graphql-js

The compatibility package exposes GraphQL.js 17.1 API shapes over gqqql's
schema, parser, validator and executor. Use it as the single `graphql`
installation in the consumer's dependency graph. The package is private
during the proof of concept. The benchmark harness uses a packed local pnpm
override without publishing it.

## Differences from GraphQL.js 17.1

Update this table in any change that alters the shim's observable differences.
Add a packed consumer probe when a change affects an end-to-end contract.

| Surface | GraphQL.js 17.1 | gqqql shim |
|---|---|---|
| Parsed documents | Ordinary AST objects with locations by default | Lazy read-only AST views always omit `loc` (Q37). Use `fromNativeDocument` for an editable public AST or `toNativeDocument` to convert back. |
| Errors | Validation and execution can refer to AST nodes and source locations | Results still carry `GraphQLError` instances. Parser locations are computed on access. Native validation and execution omit source locations (Q38) and include `extensions.coordinate` when available (Q39). Diagnostics can differ in wording. |
| Schemas | Type classes directly hold configuration and resolvers | Stable type wrappers expose writable field resolvers over immutable native schema metadata. |
| Execution | The stock executor consumes GraphQL.js ASTs and schema objects | Execution maps requests to native breadth-first plans. Resolvers receive the original context. Fields on `GraphQLResolveInfo` are resolved on access. |
| Validation | Standard rule visitors and custom rules use the GraphQL.js traversal | Standard rules use gqqql validation; custom visitors use the shim's `ValidationContext` and `TypeInfo`. |
| Incremental delivery | GraphQL.js exposes current and legacy incremental APIs | `experimentalExecuteIncrementally` adapts the current format. Legacy incremental execution is outside the supported surface. |
| Exports and identity | GraphQL.js ships its full public surface and internal module layout | Supported names and deep imports are listed in [the export map](package.json). Unsupported imports fail during resolution. ESM and CommonJS share constructors and function identities. |

Run the packed HTTP compatibility gate from a clean checkout.

```sh
pnpm install --frozen-lockfile
pnpm run build
pnpm --filter ./bench run compat shim
```

See [LLP 0011](../../llp/0011-graphql-js-shim.guide.md) and the
[compatibility evidence](../../docs/support/llp-0013-compatibility.md).
