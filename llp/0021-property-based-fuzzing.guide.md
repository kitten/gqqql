# LLP 0021: Property-based fuzzing

**Type:** Guide\
**Status:** Active\
**Systems:** Verification, Vitest, fast-check\
**Related:** Independent

A property states what a caller must be able to observe across a domain.
Use mandatory examples to protect known boundaries and seeded draws to
search nearby combinations. A seed can vary only what the generator
describes. An assertion can detect only what the test observes.

## Set up a suite

Pin Vitest and fast-check in the workspace that imports them. Keep a
normal Vitest project for properties and use its existing test command
with a fixed seed. Add a command that prints a fresh signed 32-bit seed
before running the same suite. Keep expensive analysis in separate suites.

An adopting project supplies the public entry points, governing contracts,
fixtures, finite domains, expected observations and time budgets. Keep
registration, combination planning, shrinking and replay independent of
the application. Put application imports, environment variables, source
paths and command defaults in the consuming suite.

## Choose a property

Start with a rule the caller can observe. Give the property a stable
name and link it back to the rule. From the rule, identify which property
checks each effect. List the entry points and the decisions that select
different implementations.

| Question | Example for a resource that can be closed once |
| --- | --- |
| Which inputs matter? | One caller, two callers, repeated calls after completion |
| What can happen between calls? | Cleanup starts, remains pending, resolves or rejects |
| What can the caller observe? | Starts, results and settlement before and after release |
| What decides correctness? | The ownership contract requires one cleanup start |
| How can the test be fooled? | Serial calls never exercise concurrent ownership |

Use a direct expectation, an independent reference or a relation between
executions that the contract guarantees. Compare cold and warm calls,
single and grouped calls or equivalent representations where applicable.
Shared code can make both sides agree on a wrong answer. Keep an independent
assertion on the critical effect.

## Generate the domain

1. Derive finite alternatives from public declarations or checked model
   inputs. Fail collection on unclassified alternatives. Keep an omitted
   argument, an omitted field, explicit `undefined`, `null` and concrete
   values distinct wherever the interface permits them.
2. Supply representatives for open domains. Test limits immediately below,
   at and above a boundary. Derive acceptance from the contract. A numeric
   type, a model's finite domain and a generator's work budget each leave
   that question open. Use stable labels and fresh factories for live objects.
3. Vary how values arrive. Consider a getter, a rejected promise, a pending
   iterator or a listener that changes event propagation. Cross applicable
   host behaviour with the entry points that accept it.
4. Enumerate small products. For larger products cover each reachable
   choice and compatible pair, counting only fields in the selected
   alternative. Add mandatory higher-order cases for obligations that need
   them. Set a work budget and fail visibly on overflow.
5. Use fast-check to vary the remaining combinations. Generate valid inputs
   by construction. For invalid inputs, isolate the intended violation so an
   earlier rejection cannot satisfy the property. When discrete axes combine
   into a large product, bias candidate selection toward unseen axis values,
   pairs, triples, distinct combinations and rare observed outcomes while
   reserving a fixed lane for unbiased draws. For recursive or open-ended
   grammars such as ASTs and schemas, mutate live corpus inputs with a
   deterministic power schedule steered by new outcomes or runtime coverage
   deltas, keeping a fixed reserve lane of fresh draws and shrinking failures
   while preserving failure class and checkpoint. Record the chosen draw
   indices or mutated inputs so replay, coverage reporting and mutation
   analysis reuse the exact inputs without conflicting inspector sessions.

## Exercise the real boundary

This fast-check helper expects a factory that takes a cleanup callback and
returns a resource with an asynchronous `close()` method. The example
contract requires cleanup to start by the next host turn. All callers
must wait for release and succeed by the following turn. Supply a factory
that calls the implementation under test.

```js
import assert from 'node:assert/strict';
import { setImmediate as turn } from 'node:timers/promises';
import fc from 'fast-check';

export function checkClose(open, seed) {
  const callers = fc.integer({ min: 1, max: 8 });
  return fc.assert(fc.asyncProperty(callers, async count => {
    const gate = Promise.withResolvers();
    let starts = 0;
    let settled = 0;
    const resource = open(() => {
      starts++;
      return gate.promise;
    });
    const calls = Array.from({ length: count }, async () => {
      try {
        await resource.close();
      } finally {
        settled++;
      }
    });
    const results = Promise.allSettled(calls);
    try {
      await turn();
      assert.equal(starts, 1, 'cleanup starts before release');
      assert.equal(settled, 0, 'pending until release');
      gate.resolve();
      await turn();
      assert.equal(settled, count);
      assert.ok((await results).every(r => r.status === 'fulfilled'));
      assert.equal(starts, 1);
    } finally {
      gate.resolve();
    }
  }), { seed, examples: [[1], [2]], numRuns: 66 });
}
```

Use Node with `Promise.withResolvers` and fast-check. In Vitest register
`test('concurrent close shares cleanup', () => checkClose(open, 20604))`.
Return the promise so Vitest waits for every case. The two-caller
example exercises overlap even if every random draw selects one caller.
A control that starts cleanup on every call should fail the first count
before release. The check covers successful cleanup under these host turns.
Give rejection, cancellation and calls after completion their own checks.
Release blocked work in teardown, bound cleanup and preserve the original
failure if cleanup also fails.

## Replay and shrink

Record the property name, seed, fast-check path and printable input.
Keep the revision and dependency pins with the report. Use `fc.sample`
with the original arbitrary, examples, saved `seed`, `path` and `numRuns: 1`.
Require exactly one input and check its identity before running the predicate.
For a single-argument property, pass it to `fc.check` as `examples: [[input]]`
with one run, no skips, `endOnFailure: true` and no path. Supplying a shrink
path directly to `fc.check` can run sibling candidates after the selected
input passes. Test the invocation count on both failing and passing replays.

Preserve the failing checkpoint and distinguish an assertion from a crash
when shrinking. Give independent observations separate checkpoints.
For mapped arbitraries provide an inverse for mandatory examples. Trace a
single history without shrinking so the trace and verdict use the same
input. Keep the original seed and index when removing duplicate histories.

## Measure what the tests can detect

- **Execution.** Verify that mandatory inputs reached the intended call,
  suspended state or branch. Compare Vitest branch outcomes using identical
  file sets and branch maps. Investigate outcomes reached only by ordinary
  tests and outcomes missed by both.
- **Histories.** An optional TanStack Oracles suite can reuse each property
  with one history per distinct input. Declare owned sources, record
  checkpoints and require the expected states. For a guarded assertion,
  verify the trigger and the effect in the same history. Aggregate counts
  can combine unrelated runs. Check determinism on clean code before
  interpreting mutations.
- **Schedules.** If a model is available, generate legal action sequences
  from its graph. A driver maps each action to calls and observable effects.
  Derive coverage obligations independently of the generated paths.
- **Sensitivity.** Inject a plausible fault in a temporary copy. Inspect
  the failing input and checkpoint to confirm the intended assertion
  rejected it. Keep unreached mutations, survivors, crashes, timeouts and
  unrelated failures separate. Investigate equivalent mutations before
  adding assertions.

## Run discovery

Run mandatory cases and fresh draws on changes. Carry the same seed through
history analysis and mutation replay. Rotate the mutation sample across
owned sources, including unchanged files. Publish reproduction commands
and preserve counterexamples even when the job fails.

Fail on broken properties, missing mandatory coverage, invalid baselines
and missed calibration faults. Treat exploratory mutations as leads.
For an unreached site, extend a domain or driver. For a reached survivor,
identify the missing public observation. Rerun the original seed and
mutation, then check clean code. Evaluate improvements on a separate
sample. A mutation score cannot predict the percentage of real defects
the suite will find.
