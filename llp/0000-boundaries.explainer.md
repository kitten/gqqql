# LLP 0000: gqqql boundaries

**Type:** Explainer\
**Status:** Active\
**Systems:** Project\
**Related:** LLP 0001, LLP 0002, LLP 0003, LLP 0004, LLP 0005, LLP 0016

## Final goal

gqqql implements GraphQL in TypeScript. Full spec compliance and the ability
to replace graphql-js are project goals. "Reference implementation"
describes the correctness goal only. gqqql does not aim to become the GraphQL Foundation's official
reference implementation. License: MIT only.

## Spec tracking

gqqql tracks the GraphQL working draft, not only the September 2026 edition.
The September 2026 edition stays the published-edition reference. `Spec §N.N`
citations resolve through [the section index](../docs/support/spec-sections.md),
which also records how the draft differs from the edition. Changes merged into
the draft are on by default when they are small (editorial changes,
clarifications, validation and coercion fixes). Large additions, such as
`@defer`/`@stream`, sit behind a flag. Proposals not yet in the draft are
opt-in and experimental. The [RFC snapshot](../docs/support/rfcs.md) records proposal status.
Conformance criteria trace to spec sections (LLP 0004).

## Top goals

The two top goals are correctness and high performance, both in service of
the final goal. They are the tie-breakers for every design decision:
correctness first, then performance, then everything else (ergonomics, size,
effort). Similarity to graphql-js is not a criterion outside the shim. An LLP
that records a decision names the tie-breaker that decided it.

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
  makes `locations` a SHOULD, so this is a conscious SHOULD-level departure
  (Q38). LLP 0004 records the conformance gate, and LLP 0003 defines the error record.

## Sources of correctness

Correctness comes from the spec and graphql-tla. graphql-tla is the shared
conformance oracle: it verifies what gqqql implements. Gaps or disagreements
gqqql finds stay local in the governing LLP and its supporting evidence
(LLP 0004). Do not send findings upstream to graphql-tla. Change local
models alongside the code they cover. Reuse the installed oracle where it covers the behavior
(LLP 0004, LLP 0012).

graphql-js is not a source of design, algorithms, tests or verdicts. It is
read only to define the compatibility surface of the `graphql-js` shim
package, which exists only so that libraries expecting graphql-js work with
gqqql (LLP 0011). The [consumer import snapshot](../docs/support/compat-surface.md) records the evidence.

## Internal shapes follow graphql-query-rs

It is vital that gqqql takes graphql-query-rs's principles to heart for
performance, rather than graphql-js's abstractions. graphql-js is not an
inspiration source for the GraphQL implementation, only for the shim.
graphql-js adds utilities and sub-optimal shapes that are used across the
ecosystem, and gqqql does not replicate them outside the shim.
graphql-query-rs generally has better principles, and every internal package
follows them:

- plain monomorphic AST nodes;
- the schema pointer instead of a type-info object;
- control-flow visitors with a separate folder;
- errors collected as data;
- immutable name-keyed schema metadata.

Only `@gqqql/graphql-js` exposes graphql-js shapes, and only where its
consumers need them (LLP 0003, LLP 0011).

## Structure

A pnpm monorepo of small utility packages. graphql-query-rs's module
structure informs the split, and so does envelop's repository shape, but
only as inspiration for package structure. Envelop is not a runtime concern
for gqqql: there is no engine package and no hook orchestration. Outside
package structure, envelop matters only for shim compatibility, because yoga
runs on it. graphql-query-rs was originally authored by the maintainer and
supplies the schema model, the schema pointer and the validation design
(LLP 0003).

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
and specification readings) goes in `docs/support/` (LLP 0002).
