# LLP 0012: TLA+ verification

**Type:** Guide\
**Status:** Draft\
**Systems:** Verification, TLA\
**Related:** LLP 0001, LLP 0004, LLP 0007, LLP 0008, LLP 0009, LLP 0010

## Intent and status

Draft. Set up the `verification/` package and gqqql's own specs under the
rules of LLP 0004.

The rule: write TLA+ alongside the code, in the same change, except for what
graphql-tla already covers. Where graphql-tla already covers something,
gqqql writes no TLA+ of its own for it: it answers the kit, and any gqqql
spec that touches the area extends or refines graphql-tla's modules (for
example `GraphQLResponse.tla`, `TypeSystem.tla`) and reuses its fixtures
rather than restating them. Starts with LLP 0001 (skeleton) and grows with each
package plan. Run commands and pitfalls:
[graphql-tla notes](../docs/support/references/graphql-tla.md#how-to-run-translated-to-pnpm).

## Steps

1. Pin `@0no-co/graphql-tla` and `tla-ts` in `verification/`. Scripts:
   `kit` runs `pnpm exec graphql-tla run <area> --adapter "node adapter.mjs" --strict --report reports/<area>.json`
   for each claimed area; `specs` runs a port of graphql-tla's
   `scripts/check.mjs` over every `packages/*/tla/` directory (compile,
   model-check, mutants, mutant coverage).
   Because `--strict` makes the kit exit non-zero on any SHOULD failure and
   the kit cannot waive single checks, `kit` decides from each report, not
   the exit code. It passes only if the only checks with `status: "fail"`
   are `errorLocationsPresent` and `errorLocationsAccurate` in the
   `execution` area (Q38, Q40). Any other failing check, crash, adapter
   problem or failed self-test fails the gate.
2. Adapter: NDJSON over stdio, `hello` with capabilities for claimed areas;
   execution installs one resolver on every field that reports `call` and
   settles on `settle`, as graphql-tla's protocol requires; escape U+2028 and
   U+2029 in output.
3. Specs, in this order, each with mutants:
   - `execution/tla/breadth.ts`: breadth schedule over graphql-tla's
     fixtures; `BreadthConformance.tla` extends graphql-tla's
     `GraphQLResponse.tla` and proves refinement, as `ExecutionConformance.tla`
     does for graphql-tla's executor.
   - `execution/tla/cancel.ts`: abort and iterator `return()`.
   - `execution/tla/subscription-overlap.ts`: overlapping events, unsubscribe.
   - `execution/tla/incremental.ts`: nested and multiple deferred fragments and
     streams.
   - `schema/tla/sdl-build.ts`: SDL to schema data agrees with
     graphql-tla's `TypeSystem.tla` data model.
   - `validation/tla/composition.ts`: composed traversal equals per-rule
     results.
4. Gate (LLP 0004): `verify:kit` and the specs of changed packages on every
   change; a script warns when files listed in a spec header change without
   the spec changing. Full model checks run on a schedule or on request.

The LLP 0001 skeleton probes the adapter handshake even with no claimed
areas. The spec runner discovers package models and checks committed generated
artifacts against tla-ts output before model checking. Each mutant runs with
only its named property enabled in a temporary copy of its model directory.
A second run with the remaining properties enabled confirms they pass.

LLP 0006 reuses graphql-tla's executable parse and coordinate vectors. The
adapter claims `parse` in strict runs. The coordinate syntax stage reuses the
pinned vectors and records a separate report until LLP 0007 adds resolution.
No project-specific models duplicate the upstream language references.

LLP 0008 runs the pinned validation kit for Spec §5 rule verdicts. The
[composition model](../packages/validation/tla/README.md) checks independent
rule control during a shared traversal.

LLP 0010 runs `Incremental.tla` and its mutants through the regular spec
gate. The pinned kit has no incremental protocol. Run
`pnpm exec node packages/execution/tla/check-incremental.mjs` to project
the same scheduler into the pinned `Defer` and `Stream` property operators.
See the [execution models](../packages/execution/tla/README.md#incremental-delivery).

## Verification and completion

All specs pass with every property caught by a mutant; committed kit reports
show no regression; the gate's scripts run locally.
