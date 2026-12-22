# LLP 0012: TLA+ verification

**Type:** Guide\
**Status:** Active\
**Systems:** Formal verification, TLA+\
**Related:** Independent

Use this guide to check a protocol over a finite state space. It applies
to hand-written TLA+ and generated modules. An adopting project supplies
the contract, model sources, checker and version, configurations, runner
commands and implementation tests.

## Choose the boundary

Start with an observable obligation. Reuse an independent reference model
when it already states that obligation. For an implementation-specific
algorithm, map its states and actions onto the reference and compare the
observable behaviour. Record any steps that leave the reference unchanged.

Keep a short record beside each model.

| Record | What to supply |
| --- | --- |
| Contract | Owner, affected source entry points and forbidden observations |
| State | Variables, initial states and values omitted by the abstraction |
| Actions | Who acts, when an action is enabled and what remains unchanged |
| Bounds | Contract limits, finite domains, concurrency, queues and history length |
| Environment | Scheduling, fairness, external failures and delivery assumptions |
| Evidence | Configurations, named properties, controls and implementation checks |

## Pair rules and properties

For each rule, name the module, property and configuration that check it.
From each configured invariant or temporal property, trace back to the
rule it supports. Put the association in the editable source or a shared
index. Check both directions when adding, renaming or retiring a property.
Identify parts covered only by implementation tests or prose.

A conditional property passes vacuously if its premise never holds.
Witness the premise in the unchanged model under the configuration being
credited. For a state or action, show a reachable state or transition.
For example, add a temporary invariant that forbids a triggering state
and inspect the expected counterexample.

For a temporal premise, exhibit a behaviour that satisfies both the
premise and the model's fairness assumptions. A finite prefix may have
no fair continuation. For a repeating behaviour, inspect the prefix and
the cycle and check each fairness obligation over the infinite repetition.

## Specify the protocol

Write `Init` and `Next` separately. Give each action a guard and account for
every variable in its successor state. Split operations at points where
another actor can intervene. Distinguish a permitted terminal state from
an accidental deadlock. Check type invariants before relying on other claims.

For example, two callers can each request close once. The first request
claims cleanup. Either caller can arrive while cleanup is suspended.
The resource never reopens. Both callers finishing is a legal terminal state.

```tla
---- MODULE Close ----
EXTENDS Naturals
VARIABLES requested, finished, closed, starts
Callers == {1, 2}
Init == /\ requested = {} /\ finished = {}
        /\ closed = FALSE /\ starts = 0
Request(i) ==
    /\ i \notin requested
    /\ requested' = requested \cup {i}
    /\ starts' = IF requested = {} THEN starts + 1 ELSE starts
    /\ UNCHANGED <<finished, closed>>
Release ==
    /\ requested # {} /\ ~closed
    /\ closed' = TRUE
    /\ UNCHANGED <<requested, finished, starts>>
Finish(i) ==
    /\ closed /\ i \in requested \ finished
    /\ finished' = finished \cup {i}
    /\ UNCHANGED <<requested, closed, starts>>
Next == \/ \E i \in Callers : Request(i) \/ Finish(i)
        \/ Release
        \/ /\ finished = Callers
           /\ UNCHANGED <<requested, finished, closed, starts>>
OneStart == starts <= 1
AfterCleanup == finished # {} => closed
====
```

Use `Init` and `Next` and check both invariants, `OneStart` and
`AfterCleanup`. Then add `NoOverlap == requested = Callers => closed` as
a temporary invariant. Two requests before release should contradict it
with `starts = 1`. Remove the probe. To model a caller checking only for
completed cleanup, change the condition in `Request` to `IF ~closed`.
The same overlap now violates `OneStart` with two starts. Check that
`AfterCleanup` still holds on its own. In a fresh copy remove the
`closed` guard from `Finish`. A caller can now finish immediately after
requesting close. This violates `AfterCleanup` and preserves `OneStart`.

A safety property can reject a bad prefix. An eventual completion claim
also needs a temporal check and stated progress assumptions. In this
example the environment must eventually complete cleanup and waiting
callers must get a chance to resume. Identify which actions need fairness
and whether they stay enabled or become enabled repeatedly.

## Choose bounds

Separate three limits. A contract may cap concurrent callers. A model
may explore just two callers even when the contract permits more. A
checker may stop after a time or state budget. Only the first limits what
the implementation must accept.

Record each configuration's constants, constraints and enabled properties.
For a configurable limit, exercise an alternate value and a case where
the two values require different outcomes. A control that hard-codes the
original value should fail there. Review changes to the configuration
inventory, including removed cases and smaller domains. Compare any
reduced search with the original obligations.

## Compose models

When claiming that two protocols work together, describe the shared
state, who can update it and the relation that must hold between the
components. Show that the initial state satisfies both specifications
and that relation.

For each joint step, establish the acting components' guards from the
prior state and independently supplied inputs. Show that each component
makes a legal transition or a permitted stutter. Check that shared writes
agree and the relation still holds. If each side needs the other's new
result, check the joint action directly. Two conditional guarantees can
otherwise leave both premises unproved.

Check progress separately. Two individually safe components can wait for
each other forever. If only the components were checked, identify the
interaction that remains an assumption or an integration test.

## Model runner

Pin the translator and checker. Keep generated modules and configurations
reproducible from their sources. If the project commits them, regenerate
and compare before checking. On an upgrade review changes in equality,
termination, operator translation and state representation.

1. Compare the selected scenarios and properties with the intended
   inventory. Reject an empty selection. Report filtered runs as partial.
2. Run the unchanged model. Check the loaded module, configuration,
   initial states and completion status. For an exhaustive claim require
   evidence of a nonempty search with no pending work and completion of
   the requested temporal checks.
3. For each property introduce a plausible error in an isolated copy.
   In the close example, delay claiming ownership until after cleanup.
   Before isolating the property, verify that the mutation preserves the
   configured property names, kinds and scenario settings.
4. Enable only the target property. Require the expected checker status,
   a diagnostic attributable to that property and a counterexample showing
   the intended fault. Inspect the violating step or temporal cycle.
   Check the remaining properties together on the same mutant and
   configuration. They must still pass to demonstrate isolation.

## Connect the implementation

An abstract action can hide the very race under investigation. Choose how
to test the connection for each obligation.

- **Public driver.** Read a checked graph, including edges to previously
  visited states. Project the actions the test can control. Map them to
  public calls, gates and observations. Record excluded edges. Exercise
  competing requests before releasing cleanup and count real starts.
- **Direct program check.** For a supported language subset, take the
  actual transition body from source and supply bounded inputs. For a
  concurrent service, check whether observed calls admit a legal serial
  order that respects completed calls. Retain integration tests for
  omitted host behaviour and wiring.

For graph replay, determine eligible edges and legal adjacent pairs from
the graph independently of path enumeration. Compare them with paths
completed by passing drivers. Enumerate bounded acyclic paths or use
shortest prefixes to exercise consecutive transitions in a cycle.
Report uncovered transitions and longer histories outside the projection.

## Check trace conformance

Define what each recorded action or state field means and how the checker
handles unobserved steps. Preserve occurrence order, including repeated
operations that leave the same value. Start a continuation from the state
reached by its preceding history.

Replay a known legal trace. Verify that each observation still constrains
an action or state after serialization and that the checker consumed the
expected observations. Change one observation to a forbidden value or
order and require a mismatch inside that trace. A rejected file or a
failure in a different trace cannot satisfy this control.

## Grade the evidence

| Evidence | Supported conclusion |
| --- | --- |
| Completed exhaustive search | The selected properties hold in the explored model under the stated bounds and assumptions. |
| Passing replay or sample | The observed histories agree with the checked contract at the recorded points. |
| Expected counterexample | A reachability probe exercised its premise or a control detected its intended fault. |
| Unexpected counterexample | The checked claim fails in this configuration. Inspect the model, mapping and implementation before assigning the cause. |
| Interrupted search, invalid input or unrelated diagnostic | The requested check is inconclusive. |

Preserve the model revision, checker version, configuration, command,
relevant traces and any seed needed to reproduce the finding. Keep
accepted exceptions explicit and separate from passing evidence.

## Review a change

When the protocol changes, update the model, mapping and checks together.
Revisit omitted state and environment assumptions even if all properties
still pass. State the result in terms of the explored configurations.
A successful model run alone establishes neither implementation equivalence
nor correctness beyond those bounds.
