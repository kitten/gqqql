# Validation models

These TLA+ models check how [validation](../README.md) shares a tree walk
between rules and stops work when a request exceeds its budget.

After [installation](../../../README.md#building-from-source), run either model from
the repository root.

```sh
pnpm --filter ./verification run models Composition
pnpm --filter ./verification run models BudgetCutoff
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
