# Validation models

These TLA+ models check how [validation](../README.md) shares a tree walk
between rules and stops work when a request exceeds its budget.

After [installation](../../../README.md#building-from-source), run a model from
the repository root.

```sh
pnpm --filter ./verification run models Composition
pnpm --filter ./verification run models BudgetCutoff
pnpm --filter ./verification run models MergeReuse
pnpm --filter ./verification run models MergeVisit
```

## Can one rule skip a field without hiding it from another?

[Composition](composition.ts) compares a single walk with a separate recursive
walk for each rule. The tree has four nodes. The root has two children in
either order and one child has a leaf. Each rule can return
`Next` throughout or interrupt once with `Skip` or `Break` on entry or exit.

`ruleTracesAgree` compares the node and phase of every callback, including
the one that interrupts the walk. `descentHasActiveRule` checks that at
least one rule still needs to visit a deeper level. The walk can pass
queued siblings on its way back to the ancestor where a rule resumes.

The model excludes schema state, repeated interruptions and the order
of errors across rules. The [validation report](../../../verification/reports/validate.json)
compares actual GraphQL verdicts.

## When does work stop?

[BudgetCutoff](budget-cutoff.ts) counts both spreads of a shared fragment.
Each adds one or two occurrences, so expanding both can exceed the model's
limit of three. The model permits two field comparisons and rejects the
next one before doing the work. Reporting a second error also stops validation.

These small bounds let the checker explore both sides of each cutoff.
The [runner defaults](../../../llp/0018-runner-security.guide.md#public-contract)
give the limits used for real requests.

## What does a second merge visit cost?

[MergeVisit](merge-visit.ts) starts with three units left after reserving
a scope's three selections and its first visit. A second binding needs a
fresh scan of the same scope, costing four units even when no field
signatures match. A summary hit skips the scan. Mutants reset scan history
per binding or charge on a cache hit.

A separate comparison caps diagnostics at one. Two local fields disagree
on arguments and a second root can contribute an incompatible return type.
The model checks that the shape wins for that name and that an earlier
conflict for a different name local to one root still comes first. The
witnesses are fixed. Source tests exercise the actual selection traversal
and the separate cost of sorting direct names.

## Which merge visits can share work?

[MergeReuse](merge-reuse.ts) explores up to three visits to two authored
scopes with identical two-spread lists. Each distinct scope costs three
units against five available, even on a grouping hit. Revisiting that same
scope is free. Each visit chooses one of two substitution identities.
The checker compares actual grouping counts with the distinct identities
requested before cutoff. Mutants repeat a grouping and conflate the two
bindings. A separate three-visit schedule chooses between two orders
of the same merged roots, each with a different first conflict. The model
compares the reported names with the orders visited.

A two-visit schedule compares the same roots in full and shape-only modes.
Their spread arguments disagree across roots but agree within each root.
Full comparison stops at that conflict, including on reuse. Exclusive
comparison checks shapes independently. Mutants share both modes, drop
a cached failure or skip a required shape check.

A one-fragment binding check starts at an operation or a definition.
The definition already consumes the available depth. A previously interned
substitution can be used from either root. A fresh one from the definition
requires an abort. Mutants skip the unbound target or reject a cache hit.

Two forwarding definitions each contain two differing calls to one target.
The first call in the head encounters the tail's mismatch before the
second call in the head. In either definition order the tail is checked
once and its conflict wins. Mutants repeat the check or select the local
mismatch first.

The conflict witnesses are fixed inputs, not a model of GraphQL validity.
The model excludes argument interning, type resolution, traversal cost
and field signature construction. The [merge tests](../src/__tests__/merge.test.ts)
and [binding tests](../src/__tests__/merge.fragment-binding-identity.test.ts)
exercise those details in the validator.
