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
modules configured under `verification/tla/`. The runner labels filtered
runs as partial and rejects an empty selection.

Check breadth refinement against the pinned fixture configurations.
Use the checker’s `huge` Node worker stack for the breadth bridge or select a
compatible checker through `TLA_CHECKER`. Set `TLA_PROGRESS=1` to print the
scenario or mutant before each package check and its elapsed time on exit.
An interrupted run is inconclusive.

The first breadth fixture can spend minutes in the pinned JavaScript checker.
To use Java TLC for that bridge alone, set `TLA_BREADTH_CHECKER` to a checker
command, with an absolute jar path. This overrides `TLA_CHECKER` for all
breadth fixtures, isolated mutants and complements. Keep the kit checker for
the other modules, including the schema bridge. The following command was
verified with Java 17 and TLA+ Tools revision `40a7882`.

```sh
TLA_PROGRESS=1 TLA_BREADTH_CHECKER='java -XX:+UseParallelGC -Xmx3g -cp "/absolute/path/to/tla2tools.jar" tlc2.TLC' \
  pnpm --filter ./verification run models
```

Model bounds and coverage belong to the [execution](../packages/execution/tla/README.md),
[SDL build](../packages/schema/tla/README.md) and
[validation composition](../packages/validation/tla/README.md) descriptions.
[LLP 0018](0018-runner-security.guide.md#model-coverage) maps security models.
[LLP 0015](0015-trusted-documents.guide.md) covers registration. Discover models from the package tree.

The [spec runner](../verification/specs.mjs) compares generated artifacts
with compiler output and checks each selected scenario. For each configured
local property it requires a mutant in a named or unambiguous scenario.
It runs the mutant in a temporary copy with only that property enabled,
then requires the remaining properties to pass on the same mutant.
Recompiling a TypeScript mutant must preserve the original source's module
name and generated configuration, even when a bridge checks that source.

The [evidence checks](../verification/model-evidence.mjs) require a successful
exit, a success message and final totals with at least one distinct state
and an empty queue. For temporal checks the checker must report completion
after starting the check over the complete state space. It can check action
properties during exploration. Only `Incremental.PreservesPublishedData`
and the installed Mutation module's `effectsInDocumentOrder` and
`nothingBeginsAfterDataNulled` currently use this exception. Revisit the
list if their definitions change. An alternate checker must provide the
same evidence.

The isolated mutant run requires a nonzero exit and a violation diagnostic.
The runner accepts an unnamed temporal violation when checking a single
property and recognizes an imported `GraphQLResponse` action for `Refines`.
It uses the original configuration to select properties for both runs.

### Reviewing model evidence

Use [the evidence grades](0012-tla-verification.guide.md#grade-the-evidence)
when describing a result. The following checks require review beyond the
runner's verdict.

- Trace a changed rule to the model definition, configured property and
  scenario. Follow the model's source references back to the rule. Check
  that the [premise holds](0012-tla-verification.guide.md#pair-rules-and-properties)
  in that clean scenario under its fairness assumptions.
- `pnpm run check` compares the [rule index](0023-model-pairing.guide.md)
  with definitions, configurations, scenarios and mutants. Classify new
  predicates, including those in bridges. An unindexed predicate without a
  backlink may still need to become a configured property.
- Compare the scenario inventory, bounds and assumptions with the claim.
  Verify that the intended model and properties were loaded.
- For hand-written models check that mutations preserve the declared
  property names and kinds. For every mutant inspect the counterexample
  for the intended failure, especially when the diagnostic omits the
  property name. The runner matches diagnostic text without validating
  the trace.
- For a claim spanning models, identify the refinement or joint check.
  Keep effects observed only by the adapter or an API test within the
  scope of that observation.

### Inspecting a StreamBatch trace

Follow [the stream item boundary](0010-incremental-delivery.guide.md#verification-and-completion)
to [`LoaderNullEnforcesBoundary`](../packages/execution/tla/StreamBatch.tla),
its [configuration](../packages/execution/tla/StreamBatch.cfg) and the
[`nonNull` scenario](../packages/execution/tla/oracle.checks.mjs).
Run `pnpm --filter ./verification run models StreamBatch` for the scenario
and mutant counts. The runner discards the traces on success. Only the
`nonNull` scenario sets `Required = TRUE`, so use it to check how a required
item handles a null loader result.

From the repository root, run the kit checker directly to retain the
model, configuration and `output.txt` in each printed directory. This
uses the [existing mutant](../packages/execution/tla/stream-batch.mutants.mjs)
and adds a separate reachability probe without changing any actions.

```sh
node --input-type=module <<'JS'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { runChecker } from '@0no-co/graphql-tla/checker';
import mutants from './packages/execution/tla/stream-batch.mutants.mjs';

const base = 'packages/execution/tla/StreamBatch';
const model = readFileSync(base + '.tla', 'utf8');
const config = readFileSync(base + '.cfg', 'utf8');
const scenario = 'CONSTANT Required = TRUE\n';
mkdirSync('.scratch', { recursive: true });
const root = mkdtempSync('.scratch/stream-batch-');
async function check(label, source, settings) {
  const cwd = root + '/' + label;
  mkdirSync(cwd);
  writeFileSync(cwd + '/StreamBatch.tla', source);
  writeFileSync(cwd + '/StreamBatch.cfg', scenario + settings);
  const { status, output } = await runChecker(['-workers', '1', 'StreamBatch.tla'], { cwd });
  writeFileSync(cwd + '/output.txt', output);
  console.log(cwd, status);
}

await check('clean', model, config);
const probe = model.replace('====', 'NoNullAtTwo == ~loaderNullAt[2]\n====');
await check('probe', probe, config + '\nINVARIANT NoNullAtTwo\n');
const fault = mutants.find(m => m.property === 'LoaderNullEnforcesBoundary');
const isolated = config.replace(/^(INVARIANT|PROPERTY) .+$/gm, '');
await check('mutant', model.replace(fault.find, fault.replace),
  isolated + '\nINVARIANT ' + fault.property + '\n');
JS
```

Inspect all three outputs. The two expected violations stop the search
early. A nonzero status alone proves nothing.

- **Clean.** Require successful completion, a nonempty search, an empty
  queue and completed temporal checks.
- **Probe.** Expect `NoNullAtTwo` to fail. Follow `StartLoader(2)` and
  `FailNonNull(2, TRUE)` to `loaderNullAt[2] = TRUE` with
  `itemState[2] = "nonNullFail"`. This witnesses the trigger.
- **Mutant.** Expect `LoaderNullEnforcesBoundary` to fail. Find the index
  where `loaderNullAt` is true but the item state is `"ok"`. The checker
  may reach a different item first.

Compare the [two API projections](0004-conformance-and-verification.explainer.md#model-derived-schedules)
with `pnpm bounds -t 'model Stream'`. For a batch of three with only the
second loader result null, the required case emits the first item and
terminates at the second. The nullable case emits all three positions.
These observations check the visible prefix and termination. The model's
separate suffix cancellation invariant covers internal item state.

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
incremental and SDL bridge models. The pinned kit has no incremental
protocol. The separate Defer and Stream projections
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
