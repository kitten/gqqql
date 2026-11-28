# LLP 0000: gqqql boundaries

**Type:** Explainer\
**Status:** Active\
**Systems:** Project\
**Related:** LLP 0001, LLP 0002, LLP 0003, LLP 0004, LLP 0005, LLP 0016

## Final goal

gqqql is a fully spec-compliant GraphQL implementation in TypeScript that can
replace graphql-js. "Reference implementation" describes the correctness goal
only. gqqql does not aim to become the GraphQL Foundation's official
reference implementation. These documents describe what a proof of concept
builds towards. License: MIT only.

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
- Data nobody needs is not carried. The AST has no positions; only the
  parser tracks them, for its own errors. Validation and execution errors
  name schema elements by schema coordinate (Spec §2.14) instead of source
  locations (decided 2026-11-27, Q38).
- Redundant features are dropped entirely, not made optional. For example,
  there are no "did you mean" suggestions in error messages.

The audit of current plans against this principle is in LLP 0005,
"Unnecessary work".

Known departures from full compliance, each approved by the maintainer and
limited in scope:

- Outside parser errors, response errors have no `locations`. Spec §7.1.6
  makes `locations` a SHOULD, so this is a conscious SHOULD-level departure
  (Q38). LLP 0004 records the conformance gate, and LLP 0003 defines the error record.
- In the opt-in trusted-documents slot only, AST-hash cache keys accept
  collision risk (Q33, LLP 0015).

## Sources of correctness

Correctness comes from the spec and graphql-tla. graphql-tla is the shared
conformance oracle: it verifies what gqqql implements. Gaps or disagreements
gqqql finds are upstreamed to graphql-tla rather than worked around locally.
Opening issues or pull requests upstream is an external action and waits for
the maintainer's go-ahead. gqqql keeps its own TLA+ specs, edited in the same
change as the code they model, except where graphql-tla already covers
verification: there gqqql reuses graphql-tla and does not duplicate it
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

gqqql's own runner, `@gqqql/runner` (LLP 0016, deferred), serves GraphQL over
HTTP with gqqql's packages directly. It is prioritised over the shim.

## Non-goals

- Routers and web frameworks; a plugin system.
- Federation and composition.
- Client bundle-size minimisation.
- Matching graphql-js where it differs from the spec.
- Code generation on the default path.

## Later phase

Publishing, provenance, final package names, CI gating details,
contribution process and governance are deferred to a later phase (LLP 0001).

## Roadmap

The proof of concept proceeded through project setup (LLP 0001), executable
parsing (LLP 0006), schema (LLP 0007), validation (LLP 0008), execution
(LLP 0009), and incremental delivery (LLP 0010). Model verification and
benchmarks accompanied these stages (LLP 0012 and LLP 0013). The Fetch runner
and transport adapters (LLP 0016) preceded the compatibility shim (LLP 0011).
Trusted documents are opt-in (LLP 0015). The optional JIT was evaluated
after the interpreter passes, with the decision recorded in LLP 0014.
The next feature milestone centralises feature settings, implements
fragment arguments and makes OneOf optional (LLP 0017).

## Documentation layout

LLPs in `llp/` are the specification of gqqql. `packages/README.md` is the LLP
map; `AGENTS.md` is the enforcement layer for whoever implements the plans.
Material that does not belong in an LLP (external references, research,
snapshots, open questions) goes in `docs/support/` (LLP 0002).
