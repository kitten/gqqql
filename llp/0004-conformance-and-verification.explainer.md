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
   ([oracle references](references.md#oracle-references)).
3. gqqql's own TLA+ specs for what graphql-tla does not cover.

The [consultation boundary](0000-boundaries.explainer.md#sources-of-correctness)
allows black-box differential comparisons with independently authored
expectations. Neither reference output nor copied GraphQL.js tests define a
conformance verdict.

## Reuse what graphql-tla covers

Reuse graphql-tla's checks rather than re-deriving them. The NDJSON adapter in
`verification/` claims an area only after its governing package passes. The
conformance table below maps areas to spec sections; LLP 0003 maps packages.
Commit reports under `verification/reports/`. Reject regressions in claimed
areas. When changing a local proof, check its assumptions against the pinned
oracle and retain a mutant that detects the forbidden behaviour.
Pin oracle upgrades deliberately and include report diffs in the same change.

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
- trusted-document registration and readiness checks (LLP 0015);
- SDL-to-schema building (graphql-tla's kit converts SDL with graphql-js and
  states it is not modelled);
- equivalence of composed single-pass validation with independent rules.

## Spec layout and rules

Specs live beside the code: `packages/<name>/tla/<name>.ts` (tla-ts input),
the generated `<Name>.tla` and `.cfg` committed next to it, hand-written
modules without the generated header, `<name>.mutants.mjs` beside each spec,
and the installed scenario configs in `verification/tla/`.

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
  (`pnpm --filter ./verification run conformance`), and the specs of changed packages.
- Full model checks of all specs with mutants run on a schedule or when
  requested. Run `pnpm --filter ./verification run models` without a filter.

## Tests that are not model checking

- Canonical published spec examples and counter-examples as Vitest cases,
  grouped by spec section, sharing execution/response setup in the runtime
  suite. Default-run grammar/schema
  smoke tests use behavior names and preserve their independent coverage. The
  [published example inventory](../verification/spec-examples/README.md) records
  block identities and hashes, and the fixture generator verifies the pinned
  edition. Spec §A blocks 217 and 218 illustrate non-normative prose markup
  and are checked as such.
- Unit tests written from spec algorithms, per package.
- Type tests (`*.test-d.ts`) for public types and shim type compatibility.
- Property tests over generated documents and schemas to go beyond the
  model checker's bounded fixtures. [Generated execution cases](../verification/__tests__/generated-execution.test.mjs)
  cover schema and executable round trips, coordinates, invalid extensions
  and selections, and independent expected data and null propagation in
  batch and per-object modes. Test names include the deterministic seed.

### Seeded differential corpus

The [differential suite](../bench/differential/__tests__/corpus.test.ts) runs in
`pnpm run test`. The fixed corpus uses 125 stratified language
seeds, 64 execution seeds and four dedicated input seeds with 18
checks each, plus four seeds for opted-in profiles. It uses the GraphQL.js 17.1.0 already pinned in
[the bench workspace](../bench/package.json). Seed-derived decisions
and expected syntax, validation and variable-acceptance verdicts are
independent of GraphQL.js. The published spec, models and LLPs decide
whether a difference is a defect. The reference supplies a second
implementation of the common surface. Experimental feature profiles
and transport behavior have their own gates.

The [language generator](../bench/differential/language.ts) covers
literal and token boundaries, Unicode, comments, block strings,
operation definitions, fragments, and targeted invalid selections,
coercion positions, directives and subscription roots. The
[execution generator](../bench/differential/execution.ts) varies
schema wrappers, aliases, merged and abstract selections, input
defaults, enums, list coercion, nulls, and synchronous and rejected
asynchronous results. Valid cases also execute again on the same
schema and document with changed variables and root data.

Compare accepted ASTs in the public shape after omitting source
locations, token counts and empty optional arrays. Required child
lists keep their nodes and order. Syntax failures must be syntax
errors in each implementation and carry a location in both public
error views. The validation comparison checks validity. Execution
compares the presence of data, its ordered JSON, and the multiset of
error paths, including pathless request errors. Resolver-supplied
messages in the generated cases must survive. Other diagnostic
phrasing, suggestions, source references and extension metadata do
not enter the comparison. This preserves the AST and error boundaries in
LLP 0003 and LLP 0011 and the strict-kit waiver described below. No fixture
is removed based on a mismatch.

Run a longer corpus from the repository root. Use the seed printed
with the failing SDL, document and variables and set the count to
one to replay it.

```sh
GQQQL_DIFF_SEED=0x81f88d5c GQQQL_DIFF_CASES=12000 \
  pnpm exec vitest run --project bench bench/differential/__tests__/corpus.test.ts --maxWorkers=1
```

### Differential mutation coverage

[The mutation driver](../bench/differential/mutate.mjs) runs deliberate
faults in a detached scratch checkout. The
[mutant registry](../bench/differential/mutants.mjs) names the affected
source and test suite. Count a mutant as killed only when the relevant
assertion detects the fault. Compilation and infrastructure failures are
invalid runs.

## Conformance criteria

The table maps the maintained gates to the spec sections they exercise. SHOULD-level checks pass too unless an
LLP records why not. One such record exists: errors outside the parser have
no `locations` for ordinary execution errors (LLP 0000), which affects graphql-tla's execution checks
`errorLocationsPresent` and `errorLocationsAccurate` (both SHOULDs). The gate
keeps `--strict` and waives only `errorLocationsPresent` (LLP 0012).
It accepts an untested accuracy check while there are no applicable
locations. A reported accuracy failure fails the gate. Spec
examples are compared without `locations` on non-parser errors.
The default test run uses only committed fixtures. The published examples
require the hash-checked local fixture, generated as described in the
[fixture instructions](../verification/spec-examples/README.md). Use
`pnpm --filter ./verification run spec-examples` for conformance-sensitive changes and
milestone verification.

| Spec | Requirement | Evidence |
|---|---|---|
| §2 Language, Appendix C | Accept exactly the executable and type system grammars | Kit `parse` (incl. `parse-sdl`) zero failures |
| §2.14 Schema Coordinates | Parse and resolve coordinates | Kit `coordinate` zero failures |
| §3 Type System, §3.1 Extensions | Accept exactly valid schemas; apply extensions in order | Kit `schema` (with `schema-extensions`) zero failures; gqqql SDL-to-schema spec |
| §3.5, §3.9–§3.12, §6.1.2, §6.4.1 | Input coercion | Kit `coerce` zero failures |
| §4 Introspection | Introspection result for any schema | Kit `introspect` zero failures |
| §5 Validation | Every rule, no over-strictness | Kit `validate` zero failures except vectors marked `unspecified`, each with a recorded reading |
| §6 Execution, §7 Response | Only allowed responses, for every schedule | Kit `execution --strict` zero failures outside `errorLocationsPresent` (location-presence waiver); breadth model refines `GraphQLResponse.tla` |
| §6.2.2, §6.3.4 | Serial mutations | Kit `RootFieldsAreSerial` |
| §6.2.3 Subscription | Source and response streams, unsubscribe | Kit subscription scenarios; gqqql overlapping-event model |
| §6.4.4, §7.1.4–§7.1.6 | Error placement and propagation | Kit execution checks |
| §7.2 Serialization | Ordered maps, JSON | gqqql unit tests from spec examples |
| Appendix A Conformance | MUST/SHOULD requirements | Spec examples as vitest cases grouped by section; `locations` in non-parser error examples are not compared |
| Spec examples | Every numbered example and counter-example in the published HTML | Per-block assertions follow the surrounding prose, including valid syntax used in a style counter-example |

A kit vector marked `unspecified` is answered and its reading recorded in
the governing LLP.

## Published example readings

- The nullable inline-fragment directive variable in the language example
  is a validation error. The execution test also supplies a non-null
  default to demonstrate the field-collection result separately.
- The block-string style counter-example remains syntactically valid.
- Fragment ordering examples are checked for their stated ordering with
  validation bypassed after independently asserting the invalid condition.
- A fragment-only example illustrates the named validation rule. Other
  rules can reject the whole document, including unused fragments.

The generator and fixture loader verify the complete canonical inventory against
an independently pinned SHA-256 in `verification/spec-examples/extract.mjs`,
then verify each code hash. The canonical inventory includes every block's
number, section, anchors, ranges, classification and content hash. Its expanded
JSON is derivable, not a separate committed artifact. Use `--print-inventory`
to review metadata and its digest outside the checkout; update the pin only for
a deliberate published-edition change. Every section and all numbered cases
still require explicit assertions.

## Disagreements

Keep findings about graphql-tla local to this repository. Record the
spec reading and any known disagreement in the governing LLP, with
supporting evidence in `llp/references.md`. Do not prepare or send reports,
issues, pull requests or other findings upstream to graphql-tla. Do not
change gqqql to match a verdict the spec does not support.
