# graphql.web

Source: https://github.com/0no-co/graphql.web, read at `b0376b3` (2026-08-21).
`@0no-co/graphql.web@1.3.4`, MIT. Role for gqqql: basis for `@gqqql/query-parser`
(copy for now, then extend), plus printer and visitor.

## Facts

- [src/parser.ts](https://github.com/0no-co/graphql.web/blob/b0376b36f056a71f1fcdad3c26ee1bbcf299e40d/src/parser.ts) (607 lines): header says spec-compliant,
  "up-to-date with the October 2021 Edition", query language only, no schema
  language. Exports `parse`, `parseValue`, `parseType`.
- Technique: module-level cursor state (`let input: string; let idx: number`),
  `charCodeAt` loops for ignored tokens and names (`ignored()`, `name()`),
  sticky regexes (`/y`) with `lastIndex` for larger tokens (`advance()`),
  hand-written recursive descent per production (`value`, `arguments_`,
  `directives`, `type`, `selectionSet`, `variableDefinitions`,
  `fragmentDefinition`, `definitions`). `options.noLocation` skips `loc`.
- Errors are coarse: `Syntax Error: Unexpected token at ${idx} in ${kind}`.
- AST types in [src/ast.ts](https://github.com/0no-co/graphql.web/blob/b0376b36f056a71f1fcdad3c26ee1bbcf299e40d/src/ast.ts) use `Or<GraphQL.X, Local>`
  ([src/types.ts](https://github.com/0no-co/graphql.web/blob/b0376b36f056a71f1fcdad3c26ee1bbcf299e40d/src/types.ts)) so the nodes stay type-compatible with
  `graphql` when installed. `Kind` in [src/kind.js](https://github.com/0no-co/graphql.web/blob/b0376b36f056a71f1fcdad3c26ee1bbcf299e40d/src/kind.js) has
  type-system kinds commented out. [src/schemaAst.ts](https://github.com/0no-co/graphql.web/blob/b0376b36f056a71f1fcdad3c26ee1bbcf299e40d/src/schemaAst.ts) has
  type-system node *types* but no parser for them.
- Tests and benches with vitest: [src/__tests__/](https://github.com/0no-co/graphql.web/blob/b0376b36f056a71f1fcdad3c26ee1bbcf299e40d/src/__tests__)
  (`parser.bench.ts`, `printer.bench.ts`, `visitor.bench.ts`,
  `*.test-d.ts` type tests, `graphql17-compat.test.ts`).
- Performance claim in its README: "doesn't regress on GraphQL.js'
  performance". The brief says "much, much faster". Neither is measured here;
  LLP 0005 requires measuring it before relying on it (`UNVERIFIED`).

## Work needed for gqqql

- Keep the techniques, not the node shapes. graphql.web builds
  graphql-js-compatible nodes (`NameNode`s, string `Kind`, optional `loc`) so
  that it can stand in for graphql-js on clients. gqqql's parser builds
  gqqql's AST (LLP 0003); graphql-js shapes come only from the shim.
- Decided 2026-11-27: copy the techniques, no third-party license notice for
  now (gqqql is MIT only). This note records the source commit.

- Bring grammar to September 2026: full Unicode source text and `\u{…}`
  escapes, no lone surrogates (§2.1, §2.10.4), descriptions on executable
  definitions (§2.2), empty selection sets (§2.5), schema coordinates (§2.14,
  separate entry point; graphql.web has [src/coordinateAst.ts](https://github.com/0no-co/graphql.web/blob/b0376b36f056a71f1fcdad3c26ee1bbcf299e40d/src/coordinateAst.ts) types).
- Precise error positions (line/column) without slowing the success path:
  compute line/column only when an error is thrown.
- Verify against graphql-tla `parse` area and `Lexer.tla`/`Parser.tla`.
- Keep the module-state technique but make it re-entrant-safe (a nested parse
  from a callback must not corrupt state; graphql.web has no callbacks so this is
  only a rule for future extension points).
