# LLP 0012: TLA+ verification

**Type:** Guide\
**Status:** Active\
**Systems:** Verification, TLA\
**Related:** LLP 0001, LLP 0004, LLP 0007, LLP 0008, LLP 0009, LLP 0010, LLP 0019

## Intent and status

[LLP 0004](0004-conformance-and-verification.explainer.md) owns oracle reuse,
model layout, mutants and conformance gates. This guide owns the adapter,
report acceptance and model-runner mechanics. Commands are in
[the verification entry](../verification/README.md); installed inputs are in
[oracle references](references.md#oracle-references).

## Steps

The verification workspace pins `@0no-co/graphql-tla` and `tla-ts`.
The conformance runner accepts only its optional `--trusted` mode; the model
runner accepts one optional model-name filter. Reject unknown flags and extra
arguments before loading adapters, compiling models or writing reports.
`conformance` builds its dependencies and runs the seven strict adapter areas
and the coordinate syntax check; `conformance:built` runs the same gate after
an existing successful build. The runner stages reports and replaces the
committed report outputs only after every stage passes. `models` checks
generated artifacts, scenarios and isolated mutants across `packages/*/tla/`
and runs the two installed scenario modules configured under `verification/tla/`.
Because `--strict` makes the kit exit non-zero on any SHOULD failure and
the kit cannot waive single checks, the conformance runner decides from each
report, not the exit code. In execution, allow only the SHOULD failure
`errorLocationsPresent` and its verified remapping under the INFO check
`fragmentArguments` described below.
This strict-kit waiver covers the omission of ordinary execution-error
locations (LLP 0000). `errorLocationsAccurate` may be untested when no
locations are supplied. Accuracy failures block the gate. Any other failing check, crash, adapter
problem or failed self-test fails the gate. Check inventory, vector totals,
fixture identities and the lifecycle scenario inventory come from the
pinned kit. Require the pinned negative control counts, conclusive checks
where the kit has evidence, and well-formed observations for all
unspecified validation readings.

The [workspace manifests](references.md#repository-references) record the kit pin.
The September 2026 verdicts remain in their original checks. The kit
groups proposal outcomes under the informational `fragmentArguments` check.
Require the pinned proposal vectors in parse, validate and coerce, the pinned
proposal execution fixtures, and exact coverage of each. Reject every proposal finding except
the exact remapping of the `errorLocationsPresent` advisory. An
informational data, error or resolver trace mismatch fails our gate.

Check breadth refinement against the pinned fixture configurations.
Use the checker’s `huge` Node worker stack for the breadth bridge or select a
compatible checker through `TLA_CHECKER`.

The adapter uses NDJSON over stdio and `hello` capabilities for claimed areas.
Load checker drivers in the report gate; vector-only readers load only kit metadata.
Execution installs one resolver on every field that reports `call` and settles
on `settle`, as graphql-tla's protocol requires. Escape U+2028 and U+2029 in output.

### Model runner

Model bounds and coverage belong to the [execution](../packages/execution/tla/README.md),
[SDL build](../packages/schema/tla/README.md) and
[validation composition](../packages/validation/tla/README.md) descriptions.
[LLP 0018](0018-runner-security.guide.md#model-coverage) maps security models;
[LLP 0015](0015-trusted-documents.guide.md) covers registration. These are
coverage pointers, not a separate hardcoded discovery list.

The spec runner discovers package models and checks committed generated
artifacts against tla-ts output before model checking. Each mutant runs with
only its named property enabled in a temporary copy of its model directory.
A second run with the remaining properties enabled confirms they pass.

Run the AdmissionProof filter for changes to static validation reuse.
The [admission model](../packages/runtime/tla/admission-proof.ts) explores
three successive requests against one retained document and schema environment.
It compares stored passes with an independent history of required identities
and successful outcomes. The probes cover the standard obligations, subsets
of A and B, a fresh B closure, errors, cutoff, eviction, a foreign proof and
changes of source, profile, policy, schema, hooks or selected operation.
Requests for another owner cannot consume or replace the tracked passes.
Separate branches check schema provenance and parser bounds (LLP 0018).

The [loader-scope model](../packages/execution/tla/LoaderScope.tla) is discovered
through the same package scan. Its local scenario definitions in execution's
`oracle.checks.mjs` require no installed oracle imports. Run the LoaderScope filter
for the cache/fan-out/epoch gate; the full gate includes all eight scenarios and
isolates every configured property with its mutation driver. Bounds and exclusions
remain in the execution model guide, with the runtime contract in LLP 0019.
The DeliveryDeadline filter also checks the fast/generic list-admission expiry owner in
[delivery-deadline.ts](../packages/execution/tla/delivery-deadline.ts), including
separate ordinary/loadable, generic-path and list/item-nullability choices,
immediate queued and admitted lazy/promise descendant cutoff before pending
capture, preservation of previously recorded child timeouts and unrelated pending
errors even when a required list bubbles to the root. Iterator reads select
success, synchronous throw or asynchronous rejection before that cutoff; isolated
needles capture pending descendants in each failing-read path. Its generated
artifacts and isolated mutation needles participate in the same full gate.
Run the `AsyncCursor` and `BatchSignals` filters for changes to
[asynchronous list cursor handoff](../packages/execution/tla/AsyncCursor.tla)
and [batch resolver signal lifetimes](../packages/execution/tla/BatchSignals.tla),
and `IncrementalLifecycle` for
[incremental lifecycle and `maxFieldErrors` termination](../packages/execution/tla/IncrementalLifecycle.tla).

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

Run the `SdlBuild` filter for reservation, publication and sequential
extension checks. The [extension companion](../packages/schema/tla/SdlBuildExtensions.tla)
compares every batch boundary with the pinned TypeSystem verdict, ordered
members and operation roots. Check local eligibility and proof recovery
separately. Keep the fixture bounds in the schema model guide.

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
the upstream properties. The breadth and overlapping-event models cover
gqqql's scheduling policies.

The adapter submits intentionally unvalidated coercion vectors directly to
execution. Trusted registration rejects those inputs, so its comparison
uses the unvalidated execution answer for them. Its HTTP bridge retains
original JSON number spellings, including inputs that would otherwise
serialize as `null`. Execution adapter continuations are drained before
the next externally controlled kit action. Each waivable finding is tied
exclusively to the approved check IDs, and subscription scenario totals
include both passes through each fixture.

## Verification and completion

Run `pnpm --filter ./verification run conformance` and
`pnpm --filter ./verification run models`. The model gate checks that a mutant
isolates each configured local property. For registry changes, also run
`pnpm --filter ./verification run conformance:trusted` after ordinary
conformance to compare its introspection, coercion and execution reports.
