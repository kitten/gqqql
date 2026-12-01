# gqqql rules

The sources of truth are the GraphQL specifications, LLPs and TLA+ models.
Read the governing LLP before implementation. Record project rules, design
justifications and exceptions only in an LLP or model. Keep other Markdown
for pointers, examples and attributed reference material or measurements.
In code, use sparse `@ref LLP NNNN#anchor` references and `NOTE(@kitten):`
only for non-obvious local intent. Keep rules, justifications and exceptions
out of comments. `pnpm run check:llp` checks both boundaries.
`packages/README.md` is the LLP map. Active LLPs describe the current
implementation and its governing rules.

The final goal is a fully spec-compliant GraphQL implementation in TypeScript
that can replace graphql-js. "Reference implementation" means the
correctness goal only, not the GraphQL Foundation's official implementation.
gqqql tracks the GraphQL working draft, with the September 2026 edition as
the published-edition reference. Cite sections as `Spec §N.N`
(`docs/support/spec-sections.md` resolves them and lists draft differences).
License: MIT only.

**Internals follow graphql-query-rs, not graphql-js.** It is vital that
gqqql takes graphql-query-rs's principles to heart for performance, rather
than graphql-js's abstractions. graphql-js is not an inspiration source for
the implementation, only for the `graphql-js` shim. Do not replicate its
utilities or object shapes outside the shim: `NameNode` wrappers,
`Location`/`Token` objects, `TypeInfo`, `GraphQLError` and schema classes,
`GraphQLResolveInfo`, `buildClientSchema`-style helpers. The shim exposes
graphql-js shapes only where its consumers need them (LLP 0000, LLP 0003,
LLP 0011).

**Avoid unnecessary work.** Compute derived data lazily, when it is used. For
example, a parser error's line and column are computed when it is reported.
The AST carries no positions. Most errors outside the parser use schema
coordinates (Q38). Custom-scalar literal diagnostics can recover locations
from the request source (LLP 0008). Drop redundant features entirely, such as "did you mean"
suggestions (LLP 0000, LLP 0005).

Repository references (every repo to use, pinned commit, role and note):
`docs/support/requirements.md`, section "Repository references".

The two top goals are correctness and high performance, in service of the
final goal. They are the tie-breakers: correctness first, then performance,
then everything else. Record which one decided a design in its LLP.

graphql-tla is the shared conformance oracle. Keep gqqql's own TLA+ specs in
per-package `tla/` directories and change spec and code together, in the
same change. Reuse graphql-tla's kit and references where they cover
something, and do not duplicate them. Record any gap or disagreement for
upstreaming to graphql-tla; anything sent upstream waits for the
maintainer's go-ahead (LLP 0004, LLP 0012).

graphql-query-rs, originally authored by the maintainer, supplies the schema
model, the schema pointer and the validation structure. Envelop inspired the
package structure only; it is not a runtime concern (LLP 0003). The executor
follows graphql-breadth-js (LLP 0009). gqqql's own runner (LLP 0016) comes
before the shim.

- Do not consult graphql-js for design, algorithms, tests or expected results.
  Read it only to define the `graphql-js` shim's compatibility surface; the
  shim exists only for libraries that expect graphql-js. Do not port its tests.
- The spec text is the source of truth; graphql-tla encodes it as the
  conformance oracle. Record readings in the governing LLP.
- Use pnpm only. Never npm or npx; use `pnpm dlx` and `pnpm exec`.
- Never set `nodeLinker`/`node-linker=hoisted`; keep the default isolated linker.
  Declare every dependency a package imports.
- Use vitest for unit tests, type tests (`expectTypeOf`, `*.test-d.ts`) and
  benchmarks (`vitest bench`).
- Root setup follows LLP 0001; per-package setup follows gql.tada as recorded
  there. Build with Rollup (ESM + CJS). The check gate runs TypeScript and
  Oxlint. Lint exceptions cite the governing LLP.
- Node 22+ for development; no Node-only APIs in library code.
- Packages depend only on lower layers in LLP 0003. Only the shim and `bench`
  declare a dependency on `graphql`.
- Small changes merged into the working draft are on by default. Large
  additions (`@defer`/`@stream`) and proposals not in the draft are behind
  flags (LLP 0000).
- Generated `.tla`/`.cfg` files are committed and never hand-edited. Every
  property needs a mutant that only it catches.
- Collect benchmark numbers when claiming a gain or choosing between designs
  (LLP 0005). Keep run artifacts outside the checkout.
- The gqqql runtime does not generate code.
- Read the governing LLP before changing a package. Update durable decisions
  in its LLP in the same change; use sparse `@ref LLP NNNN#anchor` comments.
- LLPs cite only files in this repository and other LLPs. Material that does
  not fit an LLP (references, research, snapshots, open questions, spec-gap
  readings) goes in `docs/support/`.
- No credentials, tokens or machine-local paths in the repository. Follow
  [LLP 0001](llp/0001-project-setup.guide.md#milestone-pushes) for milestone
  pushes and the separate approval requirements for other upstream actions.
- Checks for every change: `pnpm run check`, `pnpm run test`,
  `pnpm run check:llp`, `pnpm run check:graph`, `pnpm run verify:kit`,
  `pnpm run build`; `pnpm run verify:specs` for changed specs; full model
  checks on a schedule or on request.
- Run `pnpm run test:spec-examples` with the generated September 2026
  fixture on changes to conformance-sensitive code or fixtures and for
  milestone verification. Generate the fixture using
  `verification/spec-examples/README.md`.
