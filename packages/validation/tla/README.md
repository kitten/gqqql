# Validation composition model

[LLP 0008](../../../llp/0008-validation.guide.md) and
[LLP 0012](../../../llp/0012-tla-verification.guide.md) use this model to
check per-rule control in a shared traversal. The walk starts from a
four-node tree. The root has two children in either order, and one of
those children has a leaf. Each of two rules independently chooses
`Next` everywhere or returns one `Skip` or `Break` on a selected enter
or leave. This covers both rules interrupting at the same callback or at
different callbacks, including a break while the other rule is skipped.

The composed walk keeps one stack of pending frames and tracks each
rule's suspension depth and callback trace. An independent recursive
walk prunes skipped subtrees and propagates breaks through ancestors.
The two walks share the input tree and abstract rule decisions.

- `ruleTracesAgree` compares each rule's complete ordered sequence of
  node identities and enter/leave phases. Recording the callback that
  returned `Skip` or `Break` lets the comparison check both its delivery
  and its effect on later callbacks.
- `descentHasActiveRule` requires an active rule when the pending walk
  moves deeper. The walk can still pass through queued siblings to
  reach the leave that clears an ancestor's suspension.

The bounds cover traversal control and abstract rule results. They
exclude larger trees, more rules, repeated interruptions by one rule,
schema-pointer state, error formatting, cross-rule error order and
`maxErrors`. The model checks the design independently of the runtime.
The pinned graphql-tla `validate` kit and its `Validation.tla` reference
supply Spec §5 rule verdicts for the validation adapter.

Run `pnpm --filter ./verification run models composition` to check the generated model and
its mutants. The runner checks that each mutant violates its named
invariant in isolation and passes the other invariant.
