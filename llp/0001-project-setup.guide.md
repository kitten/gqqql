# LLP 0001: Project setup

**Type:** Guide\
**Status:** Active\
**Systems:** Repository, Tooling, Packaging\
**Related:** LLP 0000, LLP 0002, LLP 0003, LLP 0004, LLP 0005, LLP 0012, LLP 0013, LLP 0022

## Intent and status

The root setup combines the [LLP documentation structure](0002-using-llp.guide.md)
with a pnpm monorepo.

## Documentation workflow

Apply [the LLP method](0002-using-llp.guide.md) to package work. Read the
governing LLP first and update durable intent with the change. Reserve new
numbers for independently useful cross-package decisions. Use the
[architecture map](../packages/README.md) to find the owner and
[contributor entry point](../AGENTS.md) for the required reading.
Follow the [file and heading conventions](0002-using-llp.guide.md#set-up-a-repository),
including the four metadata fields and their line breaks. Leave retired
numbers unused. Keep historical experiment logs out of the public tree.

Comparison and status requests authorize findings only. Edit, commit and
push when requested. Before handoff, apply accepted patches and remove
obsolete support material, temporary tools and scratch checkouts. Give
delegated investigation groups independent worktrees, coordinate shared
dependencies and serialize final measurements (LLP 0013).

In numbered LLPs link only to repository artifacts. Put external sources
in the [reference index](references.md), attribute summaries, date snapshots
and mark unverified claims. Before relying on a newer revision, check the
original source again and refresh the citation and any affected readings.
Keep machine-local paths out of repository documentation.
Resolve `Spec §N.N` through the
[section index](references.md#graphql-section-index) and `HTTP §N.N` through
the [HTTP index](references.md#http-section-index). Generate published
examples locally under LLP 0004.

### Documentation checks

Retain public TSDoc in bundled declarations. Elsewhere in production,
tests and scripts use sparse `// @ref` references, required tool annotations
or `NOTE(@kitten):` for non-obvious local intent. Keep rationale, policy and
exceptions in their governing LLP. A leading reference can introduce
contiguous plain `//` lines describing differences from the specification.
A blank line or contributor instruction ends that block. Model sources may
state assumptions. Use block comments in tla-ts inputs because JSDoc tags
break the parser.

Keep formatter and lint suppressions out of source. Run `pnpm run fix`,
review wrapping and paragraph breaks, then run `pnpm run check`. For a
focused check run `pnpm exec node scripts/check-llp-refs.mjs`. The
[checker](../scripts/check-llp-refs.mjs) indexes active numbered files
directly under `llp/`. It checks unique numbers, source `@ref` targets and
headings and singular directory naming. It skips temporary
`.oracle-gaps-<pid>/` directories containing third-party runner code.

The [comment and prose checks](../scripts/check-documentation.mjs) flag
common rule headings and instructions in support Markdown and rationale
or exception markers in source notes. They cover scripts and tests as
well as library code. TypeScript model inputs directly under a package's
`tla/` directory are exempt from the comment check. Their references
still resolve. The [source lint rule](../scripts/lint/gqqql.mjs) shares
the comment policy. Review intent even when the
[boundary fixtures](../verification/__tests__/documentation-boundary.test.mjs)
pass.

Use inline Markdown links and `#` headings. The checker resolves local
files and Markdown heading fragments across LLPs, contributor instructions
and READMEs. It also resolves this repository's `blob/main/` file links
in [published READMEs](#packed-package-boundary) against the checkout.
It skips code examples and excludes `.scratch/` from link checks. Review
other external targets, source freshness and the meaning of renamed sections.
Trace [claims to evidence](0002-using-llp.guide.md#connect-claims-to-evidence)
and back. For models, [review the configuration and witness](0022-gqqql-verification.guide.md#reviewing-model-evidence)
that support the claim.

Run `pnpm exec vitest run --project verification lint-policy documentation-boundary portable-guides`
for focused fixtures. The [link fixtures](../verification/__tests__/lint-policy.test.mjs)
use the example LLP from the method and break its heading to test incoming
links. The [portable guide checks](../verification/__tests__/portable-guides.test.mjs)
exercise the two-caller model and property and run a separate queue consumer
of the shared harness. They cover bounded safety and selected observations.
Review fairness and progress separately.

Keep measurements in handoffs or temporary reports. Document workloads,
settings, budgets and reproduction steps. The checker flags explicit rates
and relative results in Markdown. Review other prose and tables manually.

## Decisions

- Build: Rollup with one shared config. Output: ESM and CJS.
- Node 22 or newer for development (graphql-tla's kit needs 22). Library code
  uses portable APIs. Node-specific library code belongs in the runner's
  Node adapter (LLP 0016).
- License: MIT. See the root [license](../LICENSE.md).
- Library workspace packages use `@gqqql/*`.
- Library packages are public `@gqqql/*` packages. The root, benchmark and
  verification workspaces remain private. Declare dependencies at the importing
  layer; the graph check rejects undeclared workspace imports in library sources.
- Use pnpm 12, TypeScript 5.9 and Vitest 4 for the workspace. The
  shared build emits distinct ESM and CJS declarations so TypeScript resolves
  the correct module kind for each export condition.
- The root and verification package pin the same graphql-tla release. The root
  pin exposes its executable with the isolated linker.

## Tooling rules

Never commit credentials, tokens or machine-local paths.

- pnpm only. Never npm or npx. One-off tools run with `pnpm dlx`; installed
  binaries with `pnpm exec`. Pin pnpm with `packageManager` in the root
  `package.json`.
- The [workspace](../pnpm-workspace.yaml) exempts the pinned verification
  dependency `@tanstack/oracles@0.0.8` from pnpm's release-age check so
  frozen installs can use it immediately. Remove the exception on upgrade.
- Never set `nodeLinker` or `node-linker=hoisted`. Keep pnpm's default isolated
  linker; every package declares what it imports.
- Vitest for unit tests, type tests (`expectTypeOf`, `*.test-d.ts`) and
  benchmarks (`pnpm run bench`).
- TypeScript strict mode everywhere; typecheck without building through
  package exports with `customConditions: ["gqqql-source"]`.
- Pin Oxfmt at the root. Format TypeScript under each package's `src`,
  including tests and type tests. Use two spaces, semicolons, single quotes,
  trailing commas and a preferred width of 100 columns. Preserve import order.
  Keep type test directives attached to each intended diagnostic after wrapping.
- Require braces for multiline control flow in library source. Keep compact
  single-line guards available. In blocks of six or more direct statements,
  separate an early exit guard from a following declaration and a multiline
  braced loop from its successor. Also separate adjacent loops in shorter
  blocks when the first loop is multiline and braced. Preserve comments,
  labels and existing paragraphs. Separate adjacent top-level functions,
  placing the blank line before attached documentation. Keep overload
  signatures together with their implementation. Review semantic grouping independently.
  Use `pnpm run fix` for formatting and these two layout rules only. Require
  convergence and a clean layout check before running full type-aware lint.
- Pin Oxlint and its type-aware engine in the workspace. Scope lint rules
  to the source that owns the contract. Use built-in rules where available
  and exercise custom rules with positive and negative fixtures. Review
  exceptions by file and declaration in the lint configuration. Every
  exception cites the LLP section that justifies its boundary. Replay guarded
  rules with exemptions removed in verification. Require exactly one matching
  diagnostic per approved rule, file and operation key. Disambiguate repeated
  operations by stable syntax or ownership without line numbers. Remove stale
  exemptions when moving a site. Enforce engine-controlled safe error recording
  in execution source with `gqqql/safe-engine-error`, keeping `this.fail(...)`
  reserved for untrusted causes and requiring `this.failRecord(...)` or
  `markSafeError(...)` for limit and input records (LLP 0018). Lint unused
  bindings across library source, excluding intentional omissions in object rest
  destructuring. Reject catastrophic backtracking in library source with
  `gqqql/no-unsafe-regex`: nested quantifiers that can split the same input,
  overlapping alternations under repetition, repeated optional whitespace
  around `:` or `,` followed by another whitespace quantifier, and `RegExp`
  constructors whose pattern is not a static string.

## Root layout

`packages/*` contains library workspaces; `verification` contains the private
oracle adapter/model runner; `bench` contains private benchmarks. Root
`scripts/` supplies build, graph and documentation checks. `AGENTS.md` enforces
LLPs, `packages/README.md` indexes them, and `llp/references.md` holds attributed references.

`pnpm-workspace.yaml` lists those three workspace groups and sets no linker.

The root [package manifest](../package.json) defines the everyday commands:
`check` runs TypeScript, format checking, type-aware source lint, LLP checks, the library
layer/import graph check and [model pairing](0023-model-pairing.guide.md). `lint` runs source Oxlint only; `test` runs Vitest
with its default type tests; `build` builds all library packages; `bench`
invokes the short source benchmark matrix.
`format` writes the package TypeScript baseline and `format:check` verifies it. Focus type tests with
`pnpm run test:types` (the pinned Vitest command is
`vitest run .test-d.ts --typecheck.only`, not a typecheck subcommand).

`verify` runs the ordinary CI-equivalent gate: published examples, `check`,
`test`, explicit `test:types`, `build`, all-package ESM/CJS/NodeNext imports and
built loader/builder export consumers,
all thirteen local package pack audits, then already-built conformance. Generate the local published
fixture explicitly before running it; examples run first to report a missing
fixture before an expensive build. It does not fetch specification text or
replace conditional model, trusted-registry or performance gates.

The [verification workspace](../verification/package.json) owns `conformance`
(build first), `conformance:built` (dependencies already built),
`conformance:trusted` (trusted-runner comparison after ordinary reports),
`exports:built` (all public export paths in ESM/CJS and strict NodeNext),
`builder:built` (root/dev ESM/CJS, NodeNext and parser boundaries),
`pack:audit` (local tarball metadata/contents; no installation or publication),
`models` (optionally filtered TLA+ checks) and `spec-examples` (the generated
published fixture). [LLP 0022](0022-gqqql-verification.guide.md) defines their
verification contracts.

## Package template

Use this layout for library packages. The shim also exports
compatibility subpaths under LLP 0011.

- `package.json` with `name`, `version`, `sideEffects: false`, MIT license,
  description, repository directory, bugs and homepage metadata. Keep `main`,
  `module`, `types`, and local `exports` entries with `gqqql-source` inputs
  before separate import/require declarations. Publish as public packages with
  provenance.
  `files` is limited to `dist/`, `README.md`, `LICENSE.md`; scripts
  `build` (`rollup -c ../../scripts/rollup.config.mjs`), `test`, `clean`.
- `src/index.ts` and [colocated tests](#tests-type-tests-and-benchmarks).
- `tla/` when the package has TLA+ specs (LLP 0004).
- `README.md` stating its governing LLP.

The shared `scripts/rollup.config.mjs` derives inputs from each export's
`gqqql-source` condition and externals from `dependencies` and
`peerDependencies`, emits ESM and CJS with sourcemaps, bundles declarations,
and checks CJS output. Each package has one multi-entry runtime graph and
one declaration graph, including root and subpath entries. Shared modules
are emitted once per module format so their private state is shared across
entrypoints. Clear each package's output before its runtime graph so obsolete
hashed chunks cannot accumulate in builds or cache entries. The existing clean
task also precedes cached builds, preventing cache restores from retaining
chunks from another task hash. The shim uses one CommonJS implementation with relative ESM
and declaration forwarding entries to preserve cross-format class identity.
Keep the shim's declaration inputs grouped by source directory. The pinned
declaration plugin starts a TypeScript program for each consecutive group.
Check a fresh shim build with
`NODE_OPTIONS=--max-old-space-size=2048 pnpm run build --fresh @gqqql/graphql-js`.
Execution and builder also forward ESM declarations to their canonical CJS declaration graphs
so opaque loader/ref/definition witnesses retain nominal identity across consumer modes;
their runtimes still emit independent ESM/CJS graphs with shared protocol symbols.
Only the runtime Node adapter may import Node builtins; the build rejects
other runtime entrypoints that reach them. The execution projector retains
its separate checked private chunk (LLP 0009).
The [entrypoint tests](../verification/__tests__/build-entries.test.mjs) check shared
runtime state, nominal declaration identity, Node isolation and fatal type
diagnostics with standalone built consumers.
The shared `tsconfig.base.json` owns compiler defaults. Reject unreachable
statements, unused labels and parameters, switch fallthrough and unresolved
side-effect imports. Require explicit overrides. Prefix deliberately unused
parameters with an underscore to preserve callback positions. Check dependency
declarations in the root project and retain separate built-consumer checks.
Skip duplicate library checking in individual package builds. Root and thin package
projects enable `gqqql-source`; package projects omit `rootDir` so editors
resolve live upstream source before a build. Build plugins clear that condition
and set `rootDir: './src'`, consuming ordered dependency declarations. TypeScript
diagnostics fail the build. Bundle from real paths and retain portable package
names. Treat private shared types without a public re-export as a build failure.
Strip internal declarations during bundling. Keep workspace integration
exports on typed internal entries so dependent package builds can consume them.
Map dependency subpaths referenced by root declarations through `typesVersions`
for Node10 resolution. Check those roots alongside the NodeNext consumers.
Before cutting an export, check both declaration formats, inferred signatures,
deep imports and built consumers. A source search alone misses type witnesses.

Root `build` uses pinned Turbo through `scripts/build.mjs`; optional library
package names select a dependency closure. Verification's build-first commands
use the same entrypoint. The wrapper fingerprints the running Node toolchain,
platform, architecture and package manager; Turbo hashes package inputs and
upstream build tasks. Shared compiler defaults and Rollup configuration invalidate
all builds. Each package caches only `dist/`; remote caching is disabled and
`.turbo/` stays untracked. Keep checks, tests and fresh conformance evidence
uncached. A failed build must not produce a successful cache entry.
CI restores the local artifact cache by runner, exact Node version and lockfile;
only successful main-push jobs save it. Release jobs never restore it and
build every published artifact from source. Turbo's task hashes select restored
entries by build inputs and do not authenticate their contents.

## Packed package boundary

Keep one `exports` map for development and publication. Its namespaced
`gqqql-source` condition supplies workspace source inputs; ordinary consumers
skip that condition and select the built import/require targets. Source files
are not shipped, so consumers must not enable the workspace-only condition.
Do not duplicate the export map in `publishConfig`; retain its public access
and provenance settings. Keep all supported subpaths and separate ESM/CJS
types in the packed map.

Every package carries the root MIT license or its existing MIT third-party
notices. Build the workspace before packing or publishing. Publication
builds once with `--fresh` (local cache writes only) and audits the final
tarballs before either route. Check versions
against the prepared manifests and resolve each `workspace:*` to the
corresponding package version, including snapshots.
Test and benchmark built workspace entrypoints directly, without packing or
installing temporary tarballs. Check ESM, CommonJS and declaration entrypoints
against `dist/`; package metadata still limits shipped files and declares
runtime dependencies. Release packaging must retain licenses and READMEs and
resolve workspace dependency ranges without shipping tests or scratch artifacts.
The [pack audit](../verification/pack-audit.mjs) creates temporary tarballs with
pnpm pack, reads their metadata and file lists, verifies export/chunk targets and
workspace-range rewriting, and removes them without installing or publishing.
Reject test and benchmark artifacts in both tarball paths and source map inputs.
Declaration imports require the corresponding declaration format; a runtime file
does not substitute for a missing declaration. Check relative side-effect imports
as well as imports, re-exports and require calls.
Include a standalone TypeScript usage example with imports in each package
README and the root README. The [export check](../verification/export-consumers.mjs)
typechecks each import-bearing TypeScript block as a separate strict NodeNext
consumer against built declarations. Keep signature excerpts separate.
Link from package READMEs to repository files with full URLs so readers
outside the checkout can open the source, related packages and LLPs.

The [builder consumers](../verification/builder-consumers.mjs) exercise both
builder entries against built declarations and fresh ESM/CJS processes, including
runner imports with and without the builder under an SDL-parser rejection hook.

## Release workflows

Changesets records version intent with public access, `main` as the base,
`commit: false`, and patch updates for internal dependencies. The changelog
links pull requests and commits in `kitten/gqqql` and attributes the author.
A patch summary that starts with "fix" is marked. Versioning and publication
are separate explicit commands; adding tooling does not authorize running
either. Package versions change only with maintainer authorization.
`changeset` records intent. `changeset:version` runs `changeset version` and
refreshes the lockfile without publishing. `changeset:publish` builds with
`--fresh`, audits the `latest` channel, then runs `changeset publish`.
The canary job runs `changeset version --snapshot canary`, audits the
`canary` channel, then runs `changeset publish --tag canary` without git
tags. Changesets publishes each public package whose current version is not
already on the registry, in dependency order, and skips versions that are
already published. For `latest`,
allow `0.0.0` or a stable version and reject prereleases. For `canary`, allow
`0.0.0`, a stable version, or the configured snapshot format with the UTC
timestamp and short commit. Leave the ordinary development audit usable at
`0.0.0`.

Record stable release intent with Changesets. Review the generated package
changelogs and lockfile on the version pull request. Canary snapshots follow
the pending changesets and the internal dependents those changesets bump.
They do not add a synthetic changeset, and they do not require committing a
version change or a changelog.

The [CI workflow](../.github/workflows/ci.yml) installs with the frozen lockfile,
generates the September 2026 fixture, then runs `verify` on main pushes and
pull requests. It includes the strict oracle gate after the successful build.
The [bounds workflow](../.github/workflows/bounds.yml) runs [automated discovery](0004-conformance-and-verification.explainer.md#automated-discovery)
independently of `verify` on the same events and on manual dispatch.
Workflows reference each action by full commit SHA with its release tag as a
trailing comment. Before updating a pin, check the canonical publisher's
release and resolve its tag in that repository:

```sh
git ls-remote --exit-code "git@github.com:$repository.git" "refs/tags/$tag" "refs/tags/$tag^{}"
```

Use the peeled commit for an annotated tag and the direct commit for a
lightweight tag. Compare with the published release, record the match in
the review evidence and update all action subpaths together. The offline
test checks syntax and agreement across workflows, not upstream provenance.

The [release workflow](../.github/workflows/release.yml) runs on a push to
`main`. It runs `verify` before the version job, the stable publish job, and
the canary job. The version job opens or updates the version pull request
when changesets are present. The stable publish job runs when no changesets
remain. It is gated on the GitHub environment `npm-stable`, requests an OIDC
token, and runs `changeset publish`. Changesets creates the git tags, and the
release action creates the GitHub releases. The canary job runs when
changesets are present. It is gated on the GitHub environment `npm-canary`,
requests an OIDC token, and publishes the snapshot under the `canary` dist-tag
without git tags. Both publication paths build before publication and set
provenance for pnpm. Permission to request an OIDC token stays on the stable
publish job and the canary job; no registry token is stored.

Maintainers create the `npm-stable` and `npm-canary` GitHub environments and
configure the npm trusted publisher for every package to the `kitten/gqqql`
repository and `release.yml` workflow, with direct publication allowed.
Enable GitHub Actions pull-request creation for the version-PR flow.
Public repository visibility is required for this provenance route.
A new package may need a maintainer's initial publication before its trusted
publisher can be configured. These external steps are not performed by editing
workflow files. Tooling sources are indexed in
[publishing references](references.md#publishing-tooling).

## Tests, type tests and benchmarks

Put each library suite in `__tests__` beside its module. For `src/foo.ts` use
`src/__tests__/foo.test.ts` and `src/__tests__/foo.test-d.ts`. For a nested
module such as `src/language/index.ts` use `src/language/__tests__/index.test.ts`.
Use a topic suffix such as `runner.http.test.ts` for additional suites covering
the same module. The graph check verifies the adjacent module and rejects
benchmark files under library sources. Package builds exclude `__tests__`.
Keep local fixtures beside the suites that use them. Put helpers shared by
libraries in [verification/helpers](../verification/helpers/).

The following suites use their own layout:

- [Differential tests](../bench/differential/__tests__/) compare implementations using the bench workspace's reference dependencies. Run them as correctness tests in the `bench` project.
- [Generated bounds](../verification/bounds/) run in the `bounds` project. Use [the verification guide](../verification/README.md#run-generated-bounds) for focused runs.
- [Verification tests](../verification/__tests__/) cover adapters, repository scripts and cross-package boundaries, so group them by check.
- [Published examples](../verification/spec-examples/) keep the section filenames required by the coverage inventory. Run them only through the gated `spec-examples` project.

Root `vitest.config.ts` selects `gqqql-source` through SSR resolution conditions
so Node-environment tests run without builds, preserving the installed server
default conditions. TypeScript uses the same export condition; neither config
mirrors package paths or subpaths. The namespaced condition avoids selecting
unrelated packages' generic source exports; ordinary built Node entrypoints
keep their default conditions.
Client resolution keeps its default conditions; a browser test environment would
need its own source condition. Unit mode registers each package as a project
and enables `typecheck` for `*.test-d.ts`. Run `pnpm test` or focus a project
with `pnpm exec vitest run --project schema`. Benchmark mode runs only
`bench/*.bench.ts`, one file at a time. Use `pnpm run bench` (LLP 0013).

## Checks for every change

After a frozen-lockfile install, run `check`, `test`, `build` and
`pnpm --filter ./verification run conformance:built` for every claimed area.
Use the build-first `conformance` task when its dependencies are not already
built. Run `pnpm --filter ./verification run models` when a spec or the code
it models changes, or on request. Pure refactors that preserve the modelled
behaviour need no model change (LLP 0004). The [bounds workflow](../.github/workflows/bounds.yml)
exercises selected projections separately.

For conformance-sensitive code/fixture changes and milestones, generate the
September 2026 fixture using
[the published-example recipe](../verification/spec-examples/README.md) and run
`pnpm --filter ./verification run spec-examples`.

`verify` is a convenient superset of these ordinary checks, including published
examples, not a new fixture requirement for every local documentation edit.
Conditional model, trusted-registry and performance gates still apply. The
adapter's claimed profile is defined in LLP 0022.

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
