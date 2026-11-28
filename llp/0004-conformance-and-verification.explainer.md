# LLP 0004: Conformance and verification

**Type:** Explainer\
**Status:** Active\
**Systems:** Verification, TLA, Tests\
**Related:** LLP 0000, LLP 0001, LLP 0003, LLP 0012

## Sources of truth

1. The spec: the working draft, with the September 2026 edition as the
   published-edition reference (LLP 0000).
2. graphql-tla, the shared conformance oracle: its hand-written TLA+
   references for Spec §2–§7, its conformance kit and its scenario models
   ([graphql-tla notes](../docs/support/references/graphql-tla.md)).
3. gqqql's own TLA+ specs for what graphql-tla does not cover.

graphql-js is not a source of truth, tests or expected results (LLP 0000).
gqqql does not port graphql-js's test suite.

## Reuse what graphql-tla covers

gqqql does not re-specify or re-derive anything graphql-tla already checks.
It answers graphql-tla's kit through an adapter in `verification/` that
speaks the kit's NDJSON protocol and claims each area once the governing
package passes it:

| Kit area | gqqql packages | Spec |
|---|---|---|
| `parse` (+ `parse-sdl`) | `query-parser`, `schema-parser` | §2, §3 grammar |
| `coordinate` | `query-parser`, `schema` | §2.14 |
| `schema` (+ `schema-extensions`) | `schema-parser`, `schema` | §3, §3.1 |
| `introspect` | `schema`, `execution` | §4 |
| `validate` | `validation` | §5 |
| `coerce` | `values`, `execution` | §3.5, §3.9–§3.12, §6.1, §6.2.3.1, §7.1 |
| `execution` | `execution`, `response` | §6, §7 |

The kit's reports are committed under `verification/reports/` and form the
conformance record. A claimed area may not regress. The graphql-tla version
is pinned and upgraded deliberately, with the report diff in the same change.

## gqqql's own specs

Rule: write TLA+ alongside the code, except for what graphql-tla already
covers. Where graphql-tla has a model, gqqql builds on it (extends or refines
its modules and reuses its fixtures) and never writes a second one (LLP 0012).

gqqql's own TLA+ specs are edited in parallel with the code they model, as in
graphql-tla. They cover only what graphql-tla does not model or what is
specific to gqqql's algorithms:

- the breadth-first schedule, lazy queue and batching, as a model that
  refines graphql-tla's `GraphQLResponse.tla` contract, reusing its
  `Reference.tla` and fixtures rather than restating them;
- cancellation and abort of resolvers and source iterators;
- incremental delivery for more than graphql-tla's single `@defer` and
  `@stream` operations, keeping its properties;
- overlapping subscription event executions and unsubscribe;
- SDL-to-schema building (graphql-tla's kit converts SDL with graphql-js and
  states it is not modelled);
- equivalence of composed single-pass validation with independent rules.

## Spec layout and rules

Specs live beside the code: `packages/<name>/tla/<name>.ts` (tla-ts input),
the generated `<Name>.tla` and `.cfg` committed next to it, hand-written
modules without the generated header, `<name>.mutants.mjs` beside each spec,
and shared helpers in `verification/tla/lib/`. Decided: per-package `tla/`
directories plus the private `verification/` package. The rules:

- A spec and the code it models change together, in the same change. A
  change that leaves the modelled behaviour untouched, such as a pure
  refactor, needs no spec change.
- Generated `.tla`/`.cfg` files are committed and never hand-edited.
- Every invariant and temporal property is caught by at least one mutant,
  checked with only that property enabled (graphql-tla's rule).
- A mutant is a plausible bug, not a negation of the property.
- Each spec header lists the source files it models and the spec sections it
  states, so a reader can trace code to model to spec.

The checker is the tla-ts CLI; TLC can stand in through graphql-tla's
`TLA_CHECKER` mechanism. Apalache is not used.

## Gate

- Every change: graphql-tla's vectors for every claimed area
  (`pnpm run verify:kit`), and the specs of changed packages.
- Full model checks of all specs with mutants run on a schedule or when
  requested (labelled). How that is wired into CI is a later-phase detail.

## Tests that are not model checking

- Spec examples and counter-examples (153 and 65 in both the September 2026 edition and the working draft on 2026-11-27; regenerated with the index) as
  vitest cases, one file per section, named by section number. The
  [published example inventory](../verification/spec-examples/README.md) records
  block identities and hashes, and the fixture generator verifies the pinned
  edition. Spec §A blocks 217 and 218 illustrate non-normative prose markup
  and are checked as such.
- Unit tests written from spec algorithms, per package.
- Type tests (`*.test-d.ts`) for public types and shim type compatibility.
- Property tests over generated documents and schemas to go beyond the
  model checker's bounded fixtures. [Generated execution cases](../verification/generated-execution.test.mjs)
  cover schema and executable round trips, coordinates, invalid extensions
  and selections, and independent expected data and null propagation in
  batch and per-object modes. Test names include the deterministic seed.

## Conformance criteria

The table in [requirements](../docs/support/requirements.md#conformance-criteria)
lists, per spec section, the evidence that counts as passing. gqqql is fully
spec-compliant when every row passes. SHOULD-level checks pass too unless an
LLP records why not. One such record exists: errors outside the parser have
no `locations` (Q38, LLP 0000), which affects graphql-tla's execution checks
`errorLocationsPresent` and `errorLocationsAccurate` (both SHOULDs). The gate
keeps `--strict` and allows exactly those two check ids; any other SHOULD
failure fails the gate (decided 2026-11-27, Q40; LLP 0012). Spec
examples are compared without `locations` on non-parser errors.
The default test run uses only committed fixtures. The published examples
require the hash-checked local fixture, generated as described in the
[fixture instructions](../verification/spec-examples/README.md). Use
`pnpm run test:spec-examples` for conformance-sensitive changes and
milestone verification.

A kit vector marked `unspecified` is answered and its reading recorded in
the governing LLP.

## Disagreements

graphql-tla's references were checked differentially against graphql-js
only. graphql-tla is the shared oracle, so gaps and disagreements are fixed
upstream rather than worked around in gqqql:

- record the reading in the governing LLP;
- keep the evidence in `docs/support/`;
- prepare the upstream report for graphql-tla.

Anything sent upstream (issues, pull requests) waits for the maintainer's
go-ahead. Until it is resolved, the vector stays recorded as a known
disagreement. Do not change gqqql to match a verdict the spec does not
support.
