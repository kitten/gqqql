# LLP 0006 kit integration

`pnpm run verify:kit` runs the enabled stages in [parser-binding.mjs](parser-binding.mjs).
A stage is enabled by replacing its `null` export with a binding to the real
query parser. Both are staged off while the parser is developed separately.
An empty stage configuration still probes the NDJSON handshake with the pinned
kit. Build the parser first if the binding imports its built entry point.

- `executable` takes `{ parse, documentKind, operationKind, fragmentKind }`.
  Pass the parser's default executable `parse(source)` and the numeric tags
  exported by the AST implementation. The document has a nonempty
  `definitions` array. The adapter projects its definitions to the ordered
  labels `operation` and `fragment` and answers with the boolean verdict required
  by the kit. The kit has no AST, standalone value, standalone type or
  syntax-error offset comparisons. `parseValue`, `parseConstValue` and
  `parseType` therefore need no kit binding.
- `coordinate` takes `{ parse: parseSchemaCoordinate, project }`. The input to
  `project` is the position-free coordinate node with a numeric `kind` tag.
  Map that tag and the node's name fields to `{ kind, path }`, where `path`
  is an ordered array of names from the AST. The projection has these forms.

  | `kind` | `path` |
  | --- | --- |
  | `type` | `[type]` |
  | `member` | `[type, member]` |
  | `argument` | `[type, member, argument]` |
  | `directive` | `[directive]` |
  | `directiveArgument` | `[directive, argument]` |

  Omit punctuation from the names. The syntax gate checks every coordinate
  vector shipped with the pinned kit, using its acceptance verdict and
  production name. It formats successful projections back to the exact
  vector text to verify every name. The official `coordinate` capability
  also requires resolution against SDL and belongs with LLP 0007, as does
  `parse-sdl`.

Both parser functions take the original source string and throw a plain
record with a string `message` and an integer `offset` from 0 through
`source.length`, in UTF-16 code units, for syntax errors. Keep that check in
[parser-adapter.mjs](parser-adapter.mjs) aligned with the parser's error
contract. Unexpected exceptions and projection errors fail verification.

After enabling the bindings, run `pnpm run verify:kit`. A successful run
publishes `reports/parse.json` from the strict kit CLI and
`reports/coordinate-parse.json` from the local syntax gate, for the stages
that ran. A failed stage leaves prior reports in place. Commit reports only
after a real run against the parser implementation. The separate coordinate
syntax report records vector outcomes without claiming schema resolution or
an upstream checker self-test.

Run the adapter and gate regression tests with
`pnpm exec vitest run --config verification/vitest.config.mjs`.
