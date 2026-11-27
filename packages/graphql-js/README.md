# @gqqql/graphql-js

The compatibility package exposes GraphQL.js 17.1 API shapes over gqqql's
schema, parser, validator and executor. Use it as the single `graphql`
installation in the consumer's dependency graph. The package is private
during the proof of concept. The benchmark harness uses a packed local pnpm
override without publishing it.

| Surface | Behaviour |
|---|---|
| Language | Parsed AST views read lazily and omit `loc`. The explicit `fromNativeDocument` and `toNativeDocument` converters bridge editable ASTs and gqqql documents. |
| Deep imports | `graphql/index`, `graphql/type`, `graphql/language/parser`, `graphql/language/lexer`, `graphql/validation/validate`, `graphql/execution/values` and `graphql/jsutils/isObjectLike`. Each also accepts the `.js` spelling. `graphql-tag` uses `graphql/language/ast`, and the Apollo Server 3 integration uses `graphql/execution`. |
| Schema | Stable wrappers expose type classes and writable field resolvers. gqqql's underlying schema metadata remains immutable. |
| Execution | Request arguments map to native execution. Resolvers receive the original context and lazily computed fields on `GraphQLResolveInfo`. |
| Errors | Results carry `GraphQLError` instances. Parser errors compute locations on access. For native validation and execution errors gqqql supplies schema coordinates where available. |
| Validation | Standard rules use gqqql's verdicts and diagnostics. Custom visitors use the shim's `ValidationContext` and `TypeInfo`. |
| Incremental delivery | `experimentalExecuteIncrementally` adapts the current payload format. |
| Export and module identity | Supported imports are explicit. ESM and CommonJS entries share the same implementation and class identities. |

Run the packed HTTP compatibility gate from a clean checkout.

```sh
pnpm install --frozen-lockfile
pnpm run build
pnpm --filter ./bench run compat shim
```

See [LLP 0011](../../llp/0011-graphql-js-shim.guide.md) and the
[compatibility evidence](../../docs/support/llp-0013-compatibility.md).
