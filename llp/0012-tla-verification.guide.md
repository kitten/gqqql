# LLP 0012: TLA+ verification

**Type:** Guide\
**Status:** Active\
**Systems:** Verification, TLA\
**Related:** LLP 0001, LLP 0004, LLP 0007, LLP 0008, LLP 0009, LLP 0010

## Intent and status

The rule: write TLA+ alongside the code, in the same change, except for what
graphql-tla already covers. Where graphql-tla already covers something,
gqqql writes no TLA+ of its own for it: it answers the kit, and any gqqql
spec that touches the area extends or refines graphql-tla's modules (for
example `GraphQLResponse.tla`, `TypeSystem.tla`) and reuses its fixtures
rather than restating them.  Commands are in [the verification entry](../verification/README.md);
[oracle references](../docs/support/requirements.md#oracle-references) record source provenance.

## Steps

1. The verification workspace pins `@0no-co/graphql-tla` and `tla-ts`. Scripts:
   `kit` runs the seven strict adapter areas and the coordinate syntax
   check. It stages reports and replaces the committed report outputs only
   after every stage passes. `specs` checks generated artifacts, scenarios,
   and isolated mutants across `packages/*/tla/` and runs the two installed
   scenario modules configured under `verification/tla/`.
   Because `--strict` makes the kit exit non-zero on any SHOULD failure and
   the kit cannot waive single checks, `kit` decides from each report, not
   the exit code. It passes only if the only checks with `status: "fail"`
   are instances of `errorLocationsPresent` in the `execution` area.
   This strict-kit waiver covers the omission of ordinary execution-error
   locations (LLP 0000). `errorLocationsAccurate` may be untested when no
   locations are supplied. Accuracy failures block the gate. Any other failing check, crash, adapter
   problem or failed self-test fails the gate. Check inventory, vector totals,
   fixture identities and the lifecycle scenario inventory come from the
   pinned kit. Require the pinned negative control counts, conclusive checks
   where the kit has evidence, and well-formed observations for all
   unspecified validation readings.

The workspace pins the kit to
`638d3f9cd6455aaa3a9981ea465a3b062fb95302`.
The September 2026 verdicts remain in their original checks. The kit
groups proposal outcomes under the informational `fragmentArguments` check.
Require the pinned proposal vectors in parse, validate and coerce, the pinned
proposal execution fixtures, and exact coverage of each. Reject every proposal finding except
the exact remapping of the `errorLocationsPresent` advisory. An
informational data, error or resolver trace mismatch fails our gate.

The breadth refinement checks the pinned fixture configurations.
The original Node checker stack overflows on the abstract configuration
at this pin. The checker supports a larger Node stack for the breadth
bridge and a `TLA_CHECKER` command for running that bridge with
Java TLC. When selecting Java TLC in a full run, delegate other modules
to the installed tla-ts CLI. Java TLC's parser rejects the pinned
TypeSystem operator precedence at a site accepted by tla-ts.
2. Adapter: NDJSON over stdio, `hello` with capabilities for claimed areas;
   execution installs one resolver on every field that reports `call` and
   settles on `settle`, as graphql-tla's protocol requires; escape U+2028 and
   U+2029 in output.
3. Maintained specs, each with mutants:
   - [Execution models](../packages/execution/tla/README.md):
     `Breadth.tla`, `BreadthDefault.tla`, and `BreadthConformance.tla`
     check breadth scheduling, default-property work, and refinement of
     the installed `GraphQLResponse.tla` contract.
   - `execution/tla/cancel.ts`: abort and iterator `return()`.
   - `execution/tla/subscription-overlap.ts`: overlapping events, unsubscribe.
   - `execution/tla/Incremental.tla`, `IncrementalDefer.tla` and
     `IncrementalStream.tla`: mixed delivery and upstream projections.
   - [Registration](../packages/runner/tla/registration.ts): trusted hashes,
     readiness, and document admission.
   - [SDL build models](../packages/schema/tla/README.md): `SdlBuild.tla`
     checks SDL projection and `SdlBuildTypeSystem.tla` compares that
     projection with the installed `TypeSystem.tla`.
   - `validation/tla/composition.ts`: composed traversal equals per-rule
     results.
4. Gate (LLP 0004): `verify:kit` and the specs of changed packages on every
   change. Run the full model gate without a filter on a schedule or
   on request.

The spec runner discovers package models and checks committed generated
artifacts against tla-ts output before model checking. Each mutant runs with
only its named property enabled in a temporary copy of its model directory.
A second run with the remaining properties enabled confirms they pass.

LLP 0006 reuses graphql-tla's executable parse and coordinate vectors. The
adapter claims `parse` in strict runs. The coordinate syntax stage reuses the
pinned vectors and records a separate report for its syntax subset.
No project-specific models duplicate the upstream language references.

The report leaves `inputObjectFieldNames` and `inputObjectRequiredFields`
subsumed by `valuesOfCorrectType`. The SDL schema report cannot isolate a
directive with no locations because the grammar disallows writing one, and
its schema-extension definition check has only unspecified counter-vectors.
The introspection report leaves two older-profile checks untested. Coercion
checks that require an integrated validation step have no cases in the
unvalidated coercion profile. Execution has no extension payload cases,
and the propagation-off fixture requires a capability outside LLP 0009.
Error location shape and accuracy have no cases because ordinary execution
errors omit locations (LLP 0000).

LLP 0008 runs the pinned validation kit for Spec §5 rule verdicts. The
[composition model](../packages/validation/tla/README.md) checks independent
rule control during a shared traversal.

The full spec gate stages installed oracle modules beside the breadth,
incremental and SDL bridge models. It runs all declared scenarios, checks
each local mutant against its named property in the scenario that exposes
it, then checks the remaining properties in that scenario. The pinned kit
has no incremental protocol. The separate Defer and Stream projections
exercise the upstream operators through safety and temporal conjunctions
(LLP 0010). Correctness decides this setup: the shared gate must exercise
the direct comparisons and reject a filter that selects no models.

The gate also checks all configured properties of the installed Mutation
and Subscription scenario modules. The package publishes their TLA+
modules but omits source mutants and configs. The checked-in configs select
the upstream properties. To run the native upstream mutants, use the
pinned source tree's `scripts/check.mjs` with its checker dependencies and
the filters `Mutation` and `Subscription`. Those runs test the oracle's
scenario models. The breadth and overlapping-event models cover gqqql's
scheduling policies.

The adapter submits intentionally unvalidated coercion vectors directly to
execution. Trusted registration rejects those inputs, so its comparison
uses the unvalidated execution answer for them. Its HTTP bridge retains
original JSON number spellings, including inputs that would otherwise
serialize as `null`. Execution adapter continuations are drained before
the next externally controlled kit action. Each waivable finding is tied
exclusively to the approved check IDs, and subscription scenario totals
include both passes through each fixture.

## Verification and completion

Run `pnpm run verify:kit` and `pnpm run verify:specs`. The model gate
checks that a mutant isolates each configured local property. For registry
changes, also run `pnpm run verify:trusted` after the ordinary kit to compare
its introspection, coercion and execution reports.
