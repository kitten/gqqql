# LLP 0001: Project setup

**Type:** Guide\
**Status:** Active\
**Systems:** Repository, Tooling, Packaging\
**Related:** LLP 0000, LLP 0002, LLP 0003, LLP 0004, LLP 0005, LLP 0012, LLP 0013

## Intent and status

This is the first plan. It turns the planning corpus into a working, empty
monorepo in which every later plan can land code, tests, TLA+ specs and
benchmarks. It adds no GraphQL behaviour. It sets up a proof of concept:
publishing, CI workflows and repository process are deferred to the later
phase (see [Later phase](#later-phase)).

The root setup follows linn's structure plus what a pnpm monorepo needs
([linn structure](../docs/support/references/linn-llp-structure.md)).
Per-package setup (build, tsconfig, exports, tests) follows gql.tada
([gql.tada notes](../docs/support/references/gql-tada.md)).

## Decisions

- Build: Rollup with one shared config, as gql.tada. Output: ESM and CJS.
- Lint and format: added only if needed, and then oxlint and oxfmt, not
  eslint or prettier.
- Node 22 or newer for development (graphql-tla's kit needs 22). Library code
  uses no Node-only APIs; only test, bench, verification and the runner's
  Node adapters (LLP 0016) may.
- License: MIT only, a single `LICENSE.md`. No third-party license notices
  for now, including for code copied from graphql.web.
- LLP statuses `Active`, `Draft` and `Deferred` (LLP 0002).
- Package names stay `@gqqql/*` placeholders until the later phase.
- The 14 library placeholders are private and start without internal
  dependencies. Add lower-layer dependencies when the implementation first
  imports them. The package graph check validates declared dependencies and
  rejects undeclared workspace imports.
- Use pnpm 12, TypeScript 5.9 and Vitest 4 for the initial workspace. The
  shared build emits distinct ESM and CJS declarations so TypeScript resolves
  the correct module kind for each export condition.
- The root and verification package pin the same graphql-tla release. The root
  pin exposes its executable for the documented handshake command with the
  isolated linker. An empty adapter handshake exits with status 3 in the kit,
  which the workspace verification script treats as success only before
  there are any claimed areas.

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

## Root layout

```text
gqqql/
  AGENTS.md                 contributor rules (LLP 0002)
  README.md                 short project description
  llp/                      LLPs, the specification
  docs/support/             supporting material that is not an LLP
  packages/README.md        LLP map
  packages/<name>/          published packages (LLP 0003)
  verification/             private: graphql-tla adapter, TLA+ runner (LLP 0012)
  bench/                    private: benchmarks (LLP 0013)
  scripts/                  check-llp-refs.mjs, rollup.config.mjs, check-graph.mjs
  package.json              private root, scripts only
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
| `check` | `tsc` (root, no emit) |
| `lint` | oxlint and oxfmt check, only once lint tooling is added |
| `test` | `vitest run --passWithNoTests` |
| `test:types` | `vitest run --typecheck.only --passWithNoTests` |
| `bench` | `pnpm --filter ./bench run bench` |
| `build` | `pnpm -r --filter ./packages/* run build` |
| `check:llp` | `node scripts/check-llp-refs.mjs` |
| `check:graph` | `node scripts/check-graph.mjs` (package graph acyclic and in layer order, LLP 0003) |
| `verify:specs` | `pnpm --filter ./verification run specs` |
| `verify:kit` | `pnpm --filter ./verification run kit` |

## Package template

Each package under `packages/<name>/` has, following gql.tada's
`packages/internal`:

- `package.json` with `name`, `version`, `sideEffects: false`, `source`,
  `main`, `module`, `types`, and `exports` entries each carrying `types`,
  `import`, `require` and `source` conditions; `files` limited to `dist/`,
  `README.md`, `LICENSE.md`; scripts
  `build` (`rollup -c ../../scripts/rollup.config.mjs`), `test`, `clean`.
- `src/index.ts`; tests in `src/__tests__/` as `*.test.ts`, `*.test-d.ts`,
  `*.bench.ts`.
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
How these become CI jobs is a later-phase detail.

## Steps

1. Create the root files above; port `scripts/check-llp-refs.mjs` from linn's
   checker (already present in this corpus) and make it pass.
2. Add the empty packages from LLP 0003 with the template, each exporting
   nothing yet, and `scripts/check-graph.mjs` enforcing the layer order.
3. Add `verification/` with `@0no-co/graphql-tla` and `tla-ts` pinned, an
   adapter skeleton that answers `hello` with no capabilities, and the spec
   runner (LLP 0012).
4. Add `bench/` with vitest bench, baseline devDependencies, and one parse
   benchmark (LLP 0013).
5. Record any decision taken on an open question in the LLP named for it.

## Milestone pushes

The [shim parity scoreboard](0013-benchmark-harness.guide.md#shim-performance-parity-gate)
is part of the milestone gate.

After all milestone gates pass from a clean checkout and the working tree
is clean, inspect `git remote -v` and push the current branch with
`git push origin <branch>`. Use a normal push and include the origin URL
in the milestone summary. Do not push mid-milestone, force a push, rewrite
pushed history or retry around a rejection. Report a rejected push and stop.

Pull requests, merges elsewhere, tags, releases, publication and version
bumps require separate approval from the maintainer.

## Later phase

Deferred until the proof of concept stands. Nothing here blocks the plans
above:

- publishing, release tooling (changesets) and provenance (gql.tada's notes
  are the starting point);
- final package and scope names (`@gqqql/*` stays the placeholder);
- CI workflows and gating details (required checks, labels for model checks,
  benchmark runner);
- contribution process, pull request rules and governance.

## Verification and completion

Done when, on a clean clone: `pnpm install --frozen-lockfile` succeeds with
the isolated linker; `pnpm run check`, `test`, `check:llp`,
`check:graph` and `build` pass (and `lint`, if lint tooling was added);
`pnpm exec graphql-tla run parse --adapter
"node verification/adapter.mjs"` starts, handshakes and reports that no areas
are claimed; `pnpm run bench -- --run` completes. No package declares a
dependency on `graphql` except `graphql-js` (shim, dev only for its surface
check) and `bench`; `verification` receives it only transitively through
graphql-tla's kit.
