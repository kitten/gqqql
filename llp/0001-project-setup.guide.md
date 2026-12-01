# LLP 0001: Project setup

**Type:** Guide\
**Status:** Active\
**Systems:** Repository, Tooling, Packaging\
**Related:** LLP 0000, LLP 0002, LLP 0003, LLP 0004, LLP 0005, LLP 0012, LLP 0013

## Intent and status

The root setup follows linn's structure plus what a pnpm monorepo needs
([linn structure](../docs/support/references/linn-llp-structure.md)).
Per-package setup (build, tsconfig, exports, tests) follows gql.tada
([gql.tada notes](../docs/support/references/gql-tada.md)).

## Decisions

- Build: Rollup with one shared config, as gql.tada. Output: ESM and CJS.
- Node 22 or newer for development (graphql-tla's kit needs 22). Library code
  uses portable APIs. Node-specific library code belongs in the runner's
  Node adapter (LLP 0016).
- License: MIT. See the root [license](../LICENSE.md).
- Library workspace packages use `@gqqql/*`.
- Library packages are private. Declare dependencies at the importing layer. The package graph check validates declared dependencies and
  rejects undeclared workspace imports.
- Use pnpm 12, TypeScript 5.9 and Vitest 4 for the workspace. The
  shared build emits distinct ESM and CJS declarations so TypeScript resolves
  the correct module kind for each export condition.
- The root and verification package pin the same graphql-tla release. The root
  pin exposes its executable with the isolated linker.

## Tooling rules

- pnpm only. Never npm or npx. One-off tools run with `pnpm dlx`; installed
  binaries with `pnpm exec`. Pin pnpm with `packageManager` in the root
  `package.json`.
- Never set `nodeLinker` or `node-linker=hoisted`. Keep pnpm's default isolated
  linker; every package declares what it imports.
- vitest for unit tests, type tests (`expectTypeOf`, `*.test-d.ts`) and
  benchmarks (`vitest bench`).
- TypeScript strict mode everywhere; typecheck without building, through
  `paths` to package sources.
- Pin Oxlint and its type-aware engine in the workspace. Scope lint rules
  to the source that owns the contract. Use built-in rules where available
  and exercise custom rules with positive and negative fixtures. Review
  exceptions by file and declaration in the lint configuration. Every
  exception cites the LLP section that justifies its boundary.

## Root layout

```text
gqqql/
  AGENTS.md                 contributor rules (LLP 0002)
  README.md                 short project description
  llp/                      Active LLPs
  llp/rejected/             Archived proposals
  docs/support/             supporting material that is not an LLP
  packages/README.md        LLP map
  packages/<name>/          library workspaces (LLP 0003)
  verification/             private: graphql-tla adapter, TLA+ runner (LLP 0012)
  bench/                    private: benchmarks (LLP 0013)
  scripts/                  check-llp-refs.mjs, rollup.config.mjs, check-graph.mjs
  package.json              private root, scripts and development dependencies
  pnpm-workspace.yaml
  tsconfig.json             root typecheck, paths to packages/*/src
  vitest.config.ts          root config with source aliases and projects
```

`pnpm-workspace.yaml` lists `packages/*`, `verification` and `bench`, and
never sets a linker. The root follows linn, not gql.tada: gql.tada informs
everything except the root, so its root `overrides` are not copied.

Root `package.json` scripts:

| Script | Command |
|---|---|
| `check` | `tsc` (root, no emit), then `pnpm run lint` |
| `lint` | `pnpm run check:llp && oxlint --type-aware packages` |
| `test` | `vitest run --passWithNoTests` |
| `test:types` | `vitest run --typecheck.only --passWithNoTests` |
| `bench` | `pnpm --filter ./bench run bench` |
| `build` | `pnpm -r --filter ./packages/* run build` |
| `check:llp` | `node scripts/check-llp-refs.mjs` |
| `check:graph` | `node scripts/check-graph.mjs` (package graph acyclic and in layer order, LLP 0003) |
| `verify:specs` | `pnpm --filter ./verification run specs` |
| `verify:kit` | `pnpm --filter ./verification run kit` |
| `verify:trusted` | `pnpm --filter ./verification run trusted` |
| `test:spec-examples` | Run the separate published-example Vitest project with the generated fixture |

## Package template

Use this layout for library packages. The shim also exports
compatibility subpaths under LLP 0011.

- `package.json` with `name`, `version`, `sideEffects: false`, `source`,
  `main`, `module`, `types`, and `exports` entries with a source path
  and separate import and require type declarations; `files` limited to `dist/`,
  `README.md`, `LICENSE.md`; scripts
  `build` (`rollup -c ../../scripts/rollup.config.mjs`), `test`, `clean`.
- `src/index.ts`; place `*.test.ts`, `*.test-d.ts`, and `*.bench.ts` in the package.
- `tla/` when the package has TLA+ specs (LLP 0004).
- `README.md` stating its governing LLP.

The shared `scripts/rollup.config.mjs` derives inputs from `exports.*.source`,
externals from `dependencies` and `peerDependencies`, emits ESM and CJS with
sourcemaps, bundles declarations, and checks CJS output, as gql.tada's does.

## Tests, type tests and benchmarks

Root `vitest.config.ts` aliases each `@gqqql/*` import to its `src` entry so
tests run without builds, enables `typecheck` for `*.test-d.ts`, and
registers each package as a project. Benchmarks live in `bench/` and in
`*.bench.ts` files next to code; `vitest bench --run` is the smoke test
(LLP 0005).

## Checks for every change

Run locally: `check`, `test`, `check:llp`, `check:graph`, `build`, and
`verify:kit` for claimed areas. Run `verify:specs` when a spec or the code it
models changes, and full model checks on a schedule or on request (LLP 0004).

## Milestone pushes

Run the applicable checks above and the published examples from a clean
checkout. The [shim parity scoreboard](0013-benchmark-harness.guide.md#shim-performance-parity-gate)
is part of the milestone gate.

Land accepted milestones from `main`. After all milestone gates pass from a
clean checkout and the working tree is clean, inspect `git remote -v` and run
`git push origin main`. Include the origin URL
in the milestone summary. Do not push mid-milestone, force a push, rewrite
pushed history or retry around a rejection. Report a rejected push and stop.

Pull requests, merges elsewhere, tags, releases, publication and version
bumps require separate approval from the maintainer.

## Verification and completion

Run the commands above after a frozen-lockfile install. The strict kit
expects the capability profile implemented by the adapter (LLP 0012).
