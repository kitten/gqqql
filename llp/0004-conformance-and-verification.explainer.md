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

### Seeded differential corpus

The [differential suite](../bench/differential/corpus.test.ts) runs in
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
not enter the comparison. This preserves Q37–Q39 and the Q40 gate
reading described below. No fixture is removed based on a mismatch.

Run a longer corpus from the repository root. Use the seed printed
with the failing SDL, document and variables and set the count to
one to replay it.

```sh
GQQQL_DIFF_SEED=0x81f88d5c GQQQL_DIFF_CASES=12000 \
  pnpm exec vitest run --project bench bench/differential/corpus.test.ts --maxWorkers=1
```

### Differential mutation coverage

Run [the mutation check](../bench/differential/mutate.mjs) from the
repository root. The historical mode targets the original test file at
the run 77 commit. The current mode runs the complete fixed corpus at
the selected revision. The check installs the frozen lockfile in a
detached scratch worktree and compiles each independent fault before
running the differential tests. It counts assertion failures, reports
the failing test and seed, restores the file, and verifies the unmutated
corpus before and after. Surviving faults fail the current-mode command.
The mutation reporter records each assertion and its cause chain before
Vitest's console reporter formats errors. It rejects setup, runtime and
timeout failures as mutation evidence.
Mutations never run in production modules or normal gates.

```sh
pnpm exec node bench/differential/mutate.mjs 565665c --original
pnpm exec node bench/differential/mutate.mjs HEAD
```

The original fixed corpus caught 9 of 17 faults. Giving every invalid
language template a witness, adding escaped-string witnesses, and
generating a non-null root failure brought the count to 13. The
OneOf and custom scalar cases added two, and the fragment binding and
staged delivery cases cover the final two. The table lists a rejecting
seed in the expanded fixed corpus for each fault.

| Fault | Run 77 fixed corpus | Expanded fixed corpus | Rejecting seed |
|---|---|---|---:|
| `parse-leading-zero` | caught | caught | 1 |
| `parse-newline-escape` | survived | caught | 64 |
| `validate-unknown-field` | survived | caught | 2 |
| `validate-subscription-root-count` | survived | caught | 106 |
| `coerce-singleton-list` | caught | caught | 396815099 |
| `coerce-default` | caught | caught | 2663973911 |
| `coerce-empty-oneof` | survived | caught | 9538140 |
| `coerce-custom-output` | survived | caught | 9538140 |
| `collect-ignore-skip` | caught | caught | 2663973911 |
| `collect-drop-merged-selections` | caught | caught | 396815099 |
| `collect-ignore-fragment-bindings` | survived | caught | 1628 |
| `null-omit-bubbling` | caught | caught | 9538142 |
| `null-drop-error-indices` | caught | caught | 2663973911 |
| `null-retain-root-data` | survived | caught | 9538142 |
| `shim-drop-ast-alias` | caught | caught | 0 |
| `shim-drop-result-errors` | caught | caught | 9538142 |
| `incremental-overshoot-initial-count` | survived | caught | 1628 |

#### Observed differential reach

[The reach report](../bench/differential/reach.mjs) runs the fixture
generators through the built native parser, validator and executor.
It counts features once per fixture or instrumented execution request.
It emits both the fixed and extended profiles as JSON.

```sh
pnpm run build
GQQQL_DIFF_SEED=0x81f88d5c GQQQL_DIFF_CASES=12000 \
  pnpm exec node bench/differential/reach.mjs
```

| Corpus | Fixed fixtures / valid documents / requests | Extended fixtures / valid documents / requests |
|---|---:|---:|
| Language | 125 / 64 / 0 | 12,000 / 6,000 / 0 |
| Execution with warm replays | 64 / 64 / 105 | 12,000 / 12,000 / 19,573 |
| OneOf and custom scalars | 72 / 56 / 56 | 72 / 56 / 56 |
| Flagged fragment arguments and delivery | 24 / 16 / 24 | 24 / 16 / 24 |

The fixed language cases include 34 syntax failures and 27 validation
failures. The extended language cases include 3,000 of each. Committed
input and profile seeds stay fixed during the long run.

| Feature | Fixed corpus witnesses | What is checked |
|---|---|---|
| Fragments and inline fragments | 24 valid language documents contain named spreads, eight contain typed inline fragments and eight untyped inline fragments | Syntax, AST contents, validation and abstract selection execution |
| Aliases and merged selections | 64 execution documents contain aliases and 27 contain repeated response keys | Ordered response keys and merged children |
| Variable conditions | 59 execution documents contain each of `@skip` and `@include` with a variable | Selection changes across cold execution and warm replays |
| Variable coercion, defaults and input objects | 59 execution fixtures define input objects; 50 execution requests omit a variable with a default and 23 produce pathless errors | Validated bindings, defaults, omission, rejection and singleton-list promotion |
| Enums, interfaces and unions | 59 execution schemas define enums; 29 define an interface and 30 define a union | Enum input and result values and concrete selection at abstract positions |
| Non-null, lists, schema definitions and extensions | 64 execution schemas use non-null; 59 use nested lists; five use an explicit root and object extension | Nullable and non-null boundaries, ten root-null requests and 72 error paths with list indices |
| OneOf and custom scalars | 72 schemas declare both; of 56 attempted requests, 28 have pathless errors and 12 report field errors | OneOf raw and coerced-member checks, and observed scalar variable, literal and output hooks |
| Fragment arguments | 12 validated documents have both local definitions and supplied spread arguments | Nested scopes, omission, defaults, nulls, and merge validity |
| Deferred and streamed results | Four of each reach completion, with eight disabled-directive controls | Initial result, labelled pending path, item placement, ordered data or items, and completion. Joining adjacent stream item patches with the same label preserves the comparison across scheduler batching. |

The two public reference differences in the specialized input cases
are recorded under [validation](0008-validation.guide.md#validation-api)
and [coercion](0009-execution.guide.md#field-plans). The tests assert
each expected outcome separately.

#### Schema and subscription differential corpus

The normal test gate includes three additional suites against GraphQL.js
17.1.0. [Introspection](../bench/differential/introspection.test.ts) uses
16 seeds and executes the full query with deprecated entries both included
and excluded. [SDL](../bench/differential/sdl.test.ts) uses 16 seeds to
exercise building, extensions, all nine printer/builder combinations and
invalid-schema verdicts. [Subscriptions](../bench/differential/subscription.test.ts)
use 64 seeds and ten fixed source endings to check source construction and
pulls, per-event payloads, async field errors, error paths and iterator
cleanup. The authored expectations also constrain the GraphQL.js oracle.

Replay the long corpus with 2,048 generated cases per surface and ten
additional fixed subscription cases:

```sh
GQQQL_DIFF_SEED=0x4e71c2ad GQQQL_DIFF_CASES=2048 pnpm exec vitest run \
  --project bench --maxWorkers=1 bench/differential/introspection.test.ts \
  bench/differential/sdl.test.ts bench/differential/subscription.test.ts
```

The schema comparisons are recorded in [LLP 0007](0007-schema.guide.md#introspection-and-coordinates)
and the subscription comparisons in [LLP 0009](0009-execution.guide.md#subscription-source-failures).

All 6,144 generated cases passed the preceding comparison. In a detached
scratch checkout, `pnpm exec node bench/differential/mutate.mjs HEAD --surfaces`
type-checked each [fault](../bench/differential/mutants.mjs) independently.
All eight failed assertions in the intended suite. The unmutated and
restored checkouts passed the same 92 tests.

| Surface | Seeded faults detected |
|---|---|
| Introspection | Exclude deprecated entries even when requested; omit `specifiedByURL` |
| SDL | Drop extension fields; omit input defaults from the printer |
| Subscription | Use the setup root for event execution; close after one event; hide source rejection; let cleanup rejection replace the source error |

#### Delivery and transport differential corpus

The normal test gate also runs:

| Suite | Default cases | Long run | Reached behavior |
|---|---:|---:|---|
| [Incremental](../bench/differential/incremental.test.ts) | 63 | 4,103 | Native, shim and GraphQL.js 17.1.0 with nested defers, streamed nullable and required items, contained errors, terminal errors, descendant pruning, source failure and cancellation before or during a pull |
| [HTTP](../bench/differential/http.test.ts) | 72 | 2,104 | Fetch, native Node HTTP and graphql-http 1.23.1 with method and operation selection, variables and extensions, negotiation, request bytes, response status/media and errors |
| [WebSocket](../bench/differential/websocket.test.ts) | 48 | 2,064 | Native and graphql-ws 6.4.3 with acknowledgement and close codes, multiplexing, ordered query and subscription results, terminal errors, cancellation and source cleanup |

The 8,271-case run passed with the following seed and case count.
The count applies to each seeded generator. Fixed witnesses run as well.

```sh
GQQQL_DIFF_SEED=0x6de14b2c GQQQL_DIFF_CASES=2048 pnpm exec vitest run \
  --project bench --maxWorkers=1 bench/differential/incremental.test.ts \
  bench/differential/http.test.ts bench/differential/websocket.test.ts
```

Authored assertions constrain both implementations where the spec allows
alternative schedules or response choices. The recorded comparisons are
in [LLP 0010](0010-incremental-delivery.guide.md#execution-and-validation-decisions)
and [LLP 0016](0016-runner.guide.md#protocol-differential-readings).

The same 15 new faults were applied to the earlier differential corpus
at `01a8a8b` and the expanded corpus. The full replay caught all 40
faults, including the 25 existing controls. Each new fault produced an
assertion in the intended suite. The unmutated and restored checkout
passed the same 293 differential tests.

| Surface | Earlier corpus | Expanded corpus | Faults |
|---|---:|---:|---|
| Incremental delivery | 2/6 | 6/6 | Offset pending IDs, omit successful completions, move a contained defer error to completion, offset the stream index, leave the source open on return, keep work below an invalidated parent |
| HTTP | 0/5 | 5/5 | Wrong GET mutation status, wrong JSON media type, omit variables, treat partial execution as a 200, accept unsupported request media |
| WebSocket | 0/4 | 4/4 | Replace the acknowledgement, complete before the result, use the wrong duplicate-ID close code, leave the source open on client completion |
| Total | 2/15 | 15/15 | |

```sh
pnpm exec node bench/differential/mutate.mjs 01a8a8b --delivery-protocol-before
pnpm exec node bench/differential/mutate.mjs HEAD
```

#### Differential reach boundaries

The reach report counts parsed syntax and constructed fixtures. A
syntax witness does not prove that a validation rule or execution
path ran. The mutant checks and the individual outcome comparisons
provide that evidence. Reach counts describe these generators and
are separate from coverage of the spec or the complete kit.

| Unreached surface | Reason and existing evidence |
|---|---|
| Schema coordinates and the full SDL extension grammar | The differential suite builds, extends, validates and prints generated SDL. The kit's schema, parse-sdl and coordinate profiles derive verdicts for additional features directly from the spec. |
| Rebuilding schemas from introspection responses | The differential suite queries full introspection and rebuilds printed SDL. Reconstructing a schema from introspection has its own kit and consumer gates. |
| Mutation execution and overlapping subscription scheduling | The language generator reaches mutations through validation. The subscription corpus drives the source and consumes events sequentially. Serial mutations, overlapping subscription publication and backpressure use the spec, TLA+ and strict kit as their scheduler oracle. |
| Parser-only limits and source objects, custom validation visitors, batch resolvers and loaders | These surfaces have engine- or adapter-specific contracts. Unit and packed-consumer gates retain their own expectations. |
| Transport extensions and feature-off policies | The HTTP oracle covers ordinary GraphQL over HTTP. SSE and multipart framing, flagged incremental WebSocket delivery, runtime feature profiles and trusted documents have their own gates. |
| Experimental fragment coercion failures | The differential fixtures cover accepted fragment bindings and merge validation. Root and nested fragment coercion failures remain in the pinned feature kit and LLP 0017 gates. |

## Conformance criteria

The table lists the evidence for each spec section. gqqql is fully
spec-compliant when every row passes. SHOULD-level checks pass too unless an
LLP records why not. One such record exists: errors outside the parser have
no `locations` (Q38, LLP 0000), which affects graphql-tla's execution checks
`errorLocationsPresent` and `errorLocationsAccurate` (both SHOULDs). The gate
keeps `--strict` and waives only `errorLocationsPresent` (Q40; LLP 0012).
It accepts an untested accuracy check while there are no applicable
locations. A reported accuracy failure fails the gate. Spec
examples are compared without `locations` on non-parser errors.
The default test run uses only committed fixtures. The published examples
require the hash-checked local fixture, generated as described in the
[fixture instructions](../verification/spec-examples/README.md). Use
`pnpm run test:spec-examples` for conformance-sensitive changes and
milestone verification.

| Spec | Requirement | Evidence |
|---|---|---|
| §2 Language, Appendix C | Accept exactly the executable and type system grammars | Kit `parse` (incl. `parse-sdl`) zero failures |
| §2.14 Schema Coordinates | Parse and resolve coordinates | Kit `coordinate` zero failures |
| §3 Type System, §3.1 Extensions | Accept exactly valid schemas; apply extensions in order | Kit `schema` (with `schema-extensions`) zero failures; gqqql SDL-to-schema spec |
| §3.5, §3.9–§3.12, §6.1.2, §6.4.1 | Input coercion | Kit `coerce` zero failures |
| §4 Introspection | Introspection result for any schema | Kit `introspect` zero failures |
| §5 Validation | Every rule, no over-strictness | Kit `validate` zero failures except vectors marked `unspecified`, each with a recorded reading |
| §6 Execution, §7 Response | Only allowed responses, for every schedule | Kit `execution --strict` zero failures outside `errorLocationsPresent` (Q40 waiver for Q38); breadth model refines `GraphQLResponse.tla` |
| §6.2.2, §6.3.4 | Serial mutations | Kit `RootFieldsAreSerial` |
| §6.2.3 Subscription | Source and response streams, unsubscribe | Kit subscription scenarios; gqqql overlapping-event model |
| §6.4.4, §7.1.4–§7.1.6 | Error placement and propagation | Kit execution checks |
| §7.2 Serialization | Ordered maps, JSON | gqqql unit tests from spec examples |
| Appendix A Conformance | MUST/SHOULD requirements | Spec examples as vitest cases, one file per section; `locations` in non-parser error examples are not compared (Q38) |
| Spec examples | Every example (153) and counter-example (65) in the published HTML, counted 2026-11-27 (`spec-example`, `spec-counter-example` classes; same counts in the working draft) | Extracted into vitest cases tagged with their section; counter-examples must be rejected |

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

The generator validates the inventory against its committed hashes. Update
the inventory only for a deliberate change of the published edition.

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
