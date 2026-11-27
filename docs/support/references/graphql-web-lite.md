# graphql-web-lite

Source: https://github.com/0no-co/graphql-web-lite, read at `e8b88d7`
(2025-08-14). `graphql-web-lite@16.6.0-4`, MIT. Role for gqqql: how to ship a
package that stands in for `graphql` and stays compatible.

## Mechanism

- Package mirrors graphql's directory layout in `files` (`error/`,
  `execution/`, `jsutils/`, `language/`, `subscription/`, `type/`,
  `utilities/`, `validation/`) so deep imports like `graphql/language/parser` resolve.
- [scripts/rollup/importMap.mjs](https://github.com/0no-co/graphql-web-lite/blob/e8b88d7765705ae6d6a460684ffdd367d16edda3/scripts/rollup/importMap.mjs) traces every
  export of the real `graphql` package (root and each sub-module index) with
  Rollup, recording for each name the module it comes from.
- [scripts/rollup/config.mjs](https://github.com/0no-co/graphql-web-lite/blob/e8b88d7765705ae6d6a460684ffdd367d16edda3/scripts/rollup/config.mjs) generates virtual
  entry modules from that map, re-exporting from the original module unless an
  override exists in [alias/](https://github.com/0no-co/graphql-web-lite/blob/e8b88d7765705ae6d6a460684ffdd367d16edda3/alias) (e.g.
  [alias/language/parser.mjs](https://github.com/0no-co/graphql-web-lite/blob/e8b88d7765705ae6d6a460684ffdd367d16edda3/alias/language/parser.mjs) re-exports
  `parse`/`parseType`/`parseValue` from `@0no-co/graphql.web`;
  [alias/error/GraphQLError.mjs](https://github.com/0no-co/graphql-web-lite/blob/e8b88d7765705ae6d6a460684ffdd367d16edda3/alias/error/GraphQLError.mjs)).
  `manualChunks` keeps one output file per graphql module path.
- Babel transforms in [scripts/babel/](https://github.com/0no-co/graphql-web-lite/blob/e8b88d7765705ae6d6a460684ffdd367d16edda3/scripts/babel) strip dev asserts,
  `Object.freeze` and computed props.
- Overrides are tested against graphql's own behaviour in
  [alias/language/__tests__/](https://github.com/0no-co/graphql-web-lite/blob/e8b88d7765705ae6d6a460684ffdd367d16edda3/alias/language/__tests__).
- Install by alias: `"graphql": "npm:graphql-web-lite@…"`, or bundler aliases.
  With pnpm the equivalent is `pnpm.overrides`/`overrides` in
  `pnpm-workspace.yaml`: `graphql: npm:@gqqql/graphql-js@…`.
- README "Full List of Changes" documents every behavioural difference
  (`parse` without schema nodes or precise errors, `visit` without node
  validation, `GraphQLError` without locations/stack). gqqql's shim must keep
  an equivalent table.

## What gqqql takes for the shim

- Generate the export map from the real graphql package version(s) the shim
  targets, so missing names fail the build instead of failing at a user's import.
- Keep graphql's directory layout for deep imports.
- Unlike graphql-web-lite (client-only, drops schema/execution), the gqqql
  shim is aimed at servers: `execute`, `subscribe`, `validate`,
  `GraphQLSchema` and type classes must be backed by gqqql, not removed.
- A written differences table, and a test that runs consumer test suites
  (yoga, apollo-server, graphql-tools) with `graphql` overridden to the shim.
