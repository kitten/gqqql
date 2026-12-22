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
| Bounds | Finite domains, concurrency, queues, history length and stopping condition |
| Environment | Scheduling, fairness, external failures and delivery assumptions |
| Evidence | Configurations, named properties, controls and implementation checks |

## Specify the protocol

Write `Init` and `Next` separately. Give each action a guard and account for
every variable in its successor state. Split operations at points where
another actor can intervene. Distinguish a permitted terminal state from
an accidental deadlock. Check type invariants before relying on other claims.

For example, model two callers closing one resource. Let each caller
request close, wait or finish. Track resource state as open, closing or
closed. A separate counter records cleanup starts and saturates at two.
Allow a second request while cleanup is suspended. Check that the counter
never exceeds one and that a completed caller observed a closed resource.
Check that the overlapping state is reachable.

A safety property can reject a bad prefix. An eventual completion claim
also needs a temporal check and stated progress assumptions. In this
example the environment must eventually complete cleanup. A finite test
that releases a gate cannot establish that assumption.

## Model runner

Pin the translator and checker. Keep generated modules and configurations
reproducible from their sources. If the project commits them, regenerate
and compare before checking. On an upgrade review changes in equality,
termination, operator translation and state representation.

1. Discover scenarios and reject an empty selection. Record the active
   bounds and properties for each.
2. Run the unchanged model. Require a completed check, the expected
   initial states and evidence that relevant actions were enabled.
3. For each property introduce a plausible implementation error in an
   isolated copy. In the close example, delay claiming ownership until
   after cleanup. Require a counterexample to the named property with
   that property selected alone. Check the remaining properties separately
   to demonstrate isolation.
4. Treat compilation errors, resource exhaustion, incomplete exploration
   and unrelated violations as inconclusive. Preserve a failing trace,
   the checker version, configuration and any seed needed for replay.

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

## Review a change

When the protocol changes, update the model, mapping and checks together.
Revisit omitted state and environment assumptions even if all properties
still pass. State the result in terms of the explored configurations.
A successful model run alone establishes neither implementation equivalence
nor correctness beyond those bounds.
