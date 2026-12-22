# LLP 0022: Verifying gqqql models and GraphQL conformance

**Type:** Guide\
**Status:** Active\
**Systems:** Verification, TLA\
**Related:** LLP 0001, LLP 0004, LLP 0007, LLP 0008, LLP 0009, LLP 0010, LLP 0012, LLP 0019, LLP 0021

## Scope

Apply the [TLA+ method](0012-tla-verification.guide.md) under the
[conformance policy](0004-conformance-and-verification.explainer.md).
This guide owns the local adapter, report acceptance, model runner and
direct program checks. See the [verification workspace](../verification/README.md)
for commands and the [oracle references](references.md#oracle-references)
for installed inputs.

## Checker versions

The [verification workspace](../verification/package.json) pins `tla-ts` 0.0.24
for state graphs and direct TypeScript checks. Its `tla-ts-artifacts` alias
pins the compiler that produces the committed TLA+ modules. These models use
`@terminating` and structural sequence equality. The newer JavaScript compiler
changes both semantics and module layout. Keep artifact generation reproducible
until the translated models pass their existing checks and isolated mutants.
Both the model runner and the schedule reader [check generated artifacts](../verification/model-artifacts.mjs)
against the source before using them.
The conformance kit retains its own checker and `TLA_CHECKER` override.

## Conformance runner

Use `conformance` to build dependencies and check the seven strict adapter
areas plus coordinate syntax. Use `conformance:built` after a successful
build. The runner accepts only the optional `--trusted` flag. Reject extra
arguments before loading the adapter or writing reports. Stage all reports
and replace the committed copies only when every stage passes.

The kit exits nonzero for any SHOULD failure under `--strict`. Inspect each
report to apply the one waiver for ordinary execution errors that omit
locations (LLP 0000). Accept only `errorLocationsPresent` and its verified
remapping under `fragmentArguments`. When no locations are supplied,
`errorLocationsAccurate` may be untested. An accuracy failure blocks the gate.

Reject any other failed check, crash, adapter problem or failed self-test.
Match the pinned inventory of checks, vectors, fixtures and lifecycle
scenarios. Require the expected negative control counts, conclusive checks
where the kit has evidence and well-formed observations for all unspecified
validation readings.

The [workspace manifests](references.md#repository-references) record the kit pin.
The September 2026 verdicts remain in their original checks. The kit
groups proposal outcomes under the informational `fragmentArguments` check.
Require the pinned proposal vectors in parse, validate and coerce, the pinned
proposal execution fixtures, and exact coverage of each. Reject every proposal finding except
the exact remapping of the `errorLocationsPresent` advisory. An
informational data, error or resolver trace mismatch fails our gate.

The adapter uses NDJSON over stdio and `hello` capabilities for claimed areas.
Load checker drivers in the report gate. Vector readers need only kit metadata.
Execution installs one resolver on every field that reports `call` and settles
on `settle`, as graphql-tla's protocol requires. Escape U+2028 and U+2029 in output.

### Report coverage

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

The adapter submits intentionally unvalidated coercion vectors directly to
execution. Trusted registration rejects those inputs, so its comparison
uses the unvalidated execution answer for them. Its HTTP bridge retains
original JSON number spellings, including inputs that would otherwise
serialize as `null`. Execution adapter continuations are drained before
the next externally controlled kit action. Each waivable finding is tied
exclusively to the approved check IDs, and subscription scenario totals
include both passes through each fixture.

## Model runner

Run `pnpm --filter ./verification run models` with an optional model-name
filter. Reject unknown flags and extra arguments before compiling. Check
package scenarios under `packages/*/tla/` and the two installed scenario
modules configured under `verification/tla/`. Reject an empty selection.

Check breadth refinement against the pinned fixture configurations.
Use the checker’s `huge` Node worker stack for the breadth bridge or select a
compatible checker through `TLA_CHECKER`.

Model bounds and coverage belong to the [execution](../packages/execution/tla/README.md),
[SDL build](../packages/schema/tla/README.md) and
[validation composition](../packages/validation/tla/README.md) descriptions.
[LLP 0018](0018-runner-security.guide.md#model-coverage) maps security models.
[LLP 0015](0015-trusted-documents.guide.md) covers registration. Discover models from the package tree.

The spec runner discovers package models and checks committed generated
artifacts against tla-ts output before model checking. Each mutant runs with
only its named property enabled in a temporary copy of its model directory.
A second run with the remaining properties enabled confirms they pass.

### Choosing scenarios

Run the `AdmissionProof` filter for changes to static validation reuse.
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
`oracle.checks.mjs` require no installed oracle imports. Run `LoaderScope` to check
caching, fan-out and epochs. The full gate includes all eight scenarios and
isolates every configured property with its mutation driver. Bounds and exclusions
remain in the execution model guide, with the runtime contract in LLP 0019.

The `DeliveryDeadline` filter also checks the fast/generic list-admission expiry owner in
[delivery-deadline.ts](../packages/execution/tla/delivery-deadline.ts), including
separate ordinary/loadable, generic-path and list/item-nullability choices,
immediate queued and admitted lazy/promise descendant cutoff before pending
capture, preservation of previously recorded child timeouts and unrelated pending
errors even when a required list bubbles to the root. Iterator reads select
success, synchronous throw or asynchronous rejection before that cutoff. Isolated
needles capture pending descendants in each failing-read path. Its generated
artifacts and isolated mutation needles participate in the same full gate.
Run the `AsyncCursor` and `BatchSignals` filters for changes to
[asynchronous list cursor handoff](../packages/execution/tla/AsyncCursor.tla)
and [batch resolver signal lifetimes](../packages/execution/tla/BatchSignals.tla),
and `IncrementalLifecycle` for
[incremental lifecycle and `maxFieldErrors` termination](../packages/execution/tla/IncrementalLifecycle.tla).

LLP 0008 runs the pinned validation kit for Spec §5 rule verdicts. The
[composition model](../packages/validation/tla/README.md) checks independent
rule control during a shared traversal.

Run the `SdlBuild` filter for reservation, publication and sequential
extension checks. The [extension companion](../packages/schema/tla/SdlBuildExtensions.tla)
compares every batch boundary with the pinned TypeSystem verdict, ordered
members and operation roots. Check local eligibility and proof recovery
separately. Keep the fixture bounds in the schema model guide.

### Installed models

The full spec gate stages installed oracle modules beside the breadth,
incremental and SDL bridge models. It runs all declared scenarios, checks
each local mutant against its named property in the scenario that exposes
it, then checks the remaining properties in that scenario. The pinned kit
has no incremental protocol. The separate Defer and Stream projections
exercise the upstream operators through safety and temporal conjunctions
(LLP 0010). Include the direct comparisons in the shared model gate.

The gate also checks all configured properties of the installed Mutation
and Subscription scenario modules. The package publishes their TLA+
modules but omits source mutants and configs. The checked-in configs select
the upstream properties. The breadth and overlapping-event models cover
gqqql's scheduling policies.

## Checking runtime helpers

`pnpm bounds models` and `pnpm bounds discover` run two
[program checks](../verification/bounds/programs.mjs) after the
[API schedules](0004-conformance-and-verification.explainer.md#model-derived-schedules).
They take declarations from the runtime source with the TypeScript parser.
Keep function bodies intact and export only the model actions and invariants.
Each control changes one site in memory or in a temporary service directory.
A compilation error, timeout or unrelated failure cannot satisfy a control.

- Compile `resolveBatching` with an action for each of −1, 0, 1 and 2.
  Observe the returned limit and default concurrency or a range error.
  Allowing zero must violate the invariant on the zero action.
- The service checker compares overlapping calls to `prepend`'s iterator
  return method with possible serial orders. Suspend the source cleanup and
  count its starts, saturating at two. Moving the closed flag past the await
  must produce a non-linearizable history with two starts.

These checks cover the extracted functions in bounded environments. Keep the
Vitest tests for real host behavior, wiring and observable results.

## Verification and completion

Run `pnpm --filter ./verification run conformance` and
`pnpm --filter ./verification run models`. The model gate checks that a mutant
isolates each configured local property. For registry changes, also run
`pnpm --filter ./verification run conformance:trusted` after ordinary
conformance to compare its introspection, coercion and execution reports.
