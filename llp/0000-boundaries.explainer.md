# LLP 0000: gqqql boundaries

**Type:** Explainer\
**Status:** Active\
**Systems:** Project\
**Related:** LLP 0001, LLP 0002, LLP 0003, LLP 0004, LLP 0005, LLP 0016

## Final goal

gqqql implements GraphQL in TypeScript, aiming for full spec compliance and
replacement of graphql-js. "Reference implementation" describes correctness,
not GraphQL Foundation status. License: MIT only.

## Spec tracking

gqqql tracks the GraphQL working draft, not only the September 2026 edition.
The September 2026 edition stays the published-edition reference. `Spec §N.N`
citations resolve through [the section index](references.md#graphql-section-index),
which also records how the draft differs from the edition. Changes merged into
the draft are on by default when they are small (editorial changes,
clarifications, validation and coercion fixes). Large additions, such as
`@defer`/`@stream`, sit behind a flag. Proposals not yet in the draft are
opt-in and experimental. The [RFC snapshot](references.md#implemented-proposals) records proposal status.
Conformance criteria trace to spec sections (LLP 0004).

## Top goals

Resolve design decisions by correctness first, performance second, then
other concerns. Name the deciding tie-breaker in the LLP. Similarity to
graphql-js matters only in the shim.

## Avoid unnecessary work

The performance goal means gqqql does no work a request does not need, and
does it cleanly rather than through special cases:

- Derived data is computed lazily, when it is used, not when its owner is
  created. For example, a parser error's line and column are computed from
  its offset when the error is reported, not when the error is created.
- Data nobody needs is not carried. The AST has no positions. Use schema
  coordinates (Spec §2.14) for ordinary validation and execution errors.
  With request source available, recover custom-scalar literal locations
  only on error (LLP 0008).
- Redundant features are dropped entirely, not made optional. For example,
  there are no "did you mean" suggestions in error messages.

See the current execution and parsing boundaries in
[LLP 0005](0005-performance-and-benchmarks.explainer.md#unnecessary-work).

Known departures from full compliance, each approved by the maintainer and
limited in scope:

- Ordinary validation and execution errors omit `locations`. Spec §7.1.6
  makes `locations` a SHOULD, so this is a conscious SHOULD-level departure.
  LLP 0004 records the conformance gate, and LLP 0003 defines the error record.

## Sources of correctness

Correctness comes from the spec and graphql-tla. graphql-tla is the shared
conformance oracle: it verifies what gqqql implements. Gaps or disagreements
gqqql finds stay local in the governing LLP and its supporting evidence
(LLP 0004). Do not send findings upstream to graphql-tla. Change local
models alongside the code they cover. Reuse the installed oracle where it covers the behavior
(LLP 0004, LLP 0012).

Do not copy or consult graphql-js source, design, algorithms or tests for
native implementation or expected results. Read its source only to define the
compatibility surface of the `graphql-js` shim (LLP 0011). Black-box differential
comparisons are allowed with independently authored expectations; the spec and
oracle decide differences, never the reference output (LLP 0004).
The [consumer import snapshot](references.md#shim-compatibility-evidence) records
compatibility evidence.

## Internal shapes follow graphql-query-rs

Internal packages follow graphql-query-rs's performance principles, never
graphql-js abstractions:

- plain monomorphic AST nodes;
- the schema pointer instead of a type-info object;
- control-flow visitors with a separate folder;
- errors collected as data;
- immutable name-keyed schema metadata.

Only `@gqqql/graphql-js` exposes graphql-js shapes, and only where its
consumers need them (LLP 0003, LLP 0011).

## Structure

Small utility packages form a pnpm monorepo (LLP 0003). The maintainer's
graphql-query-rs supplies the schema model, pointer, validation design and
module structure. Envelop informs package structure only; there is no engine
package or hook orchestration. Its runtime matters only to shim consumers
such as Yoga.

gqqql's own runner, `@gqqql/runner` (LLP 0016), serves GraphQL over
HTTP with gqqql's packages directly. Use it for native integration.

## Non-goals

- Routers and web frameworks; a plugin system.
- Federation and composition.
- Client bundle-size minimisation.
- Matching graphql-js where it differs from the spec.
- Runtime code generation and integration with third-party JITs (LLP 0005,
  LLP 0011).

## Documentation layout

LLPs in `llp/` are the specification of gqqql. `packages/README.md` is the LLP
map; `AGENTS.md` is the enforcement layer for whoever implements the plans.
Material that does not belong in an LLP (external references, research,
and specification readings) lives in the reference appendix (LLP 0002).
