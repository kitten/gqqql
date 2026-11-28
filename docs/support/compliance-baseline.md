# GraphQL conformance baseline

Verified 2026-11-28 from a clean checkout of `e301934`, using Node 22.23.5,
pnpm 12.14.0, graphql-tla 0.1.0 and tla-ts 0.0.10. The GraphQL September
2026 edition supplies the examples. The [conformance criteria](requirements.md#conformance-criteria)
describe what the gates cover.

## Strict kit

The adapter returned NDJSON hello protocol 1 and advertised all seven areas,
including `parse-sdl` and `schema-extensions`. The introspection adapter
runs native execution. `pnpm run verify:kit` reused the installed oracle and
reproduced the committed reports. [Reports](../../verification/reports/)

| Area | Submitted | Outcome |
|---|---:|---|
| Parse | 2,847 | All pass, including 713 SDL and mixed-document vectors. |
| Coordinates | 210 | All pass. A separate syntax projection checks the same 210 vectors. |
| Schema | 501 | All graded vectors pass. Four unspecified readings are recorded in LLP 0007. |
| Introspection | 71 | All pass under the September 2026 profile. |
| Validation | 3,357 | All graded vectors pass. Tests answer all 13 unspecified vectors using the readings in LLP 0008. |
| Coercion | 2,244 | All pass. |
| Execution | 42,300 | All 6,479 distinct cases satisfy the reference. The one failing check is the Q40 waiver for `errorLocationsPresent`. |

All 40,032 checker negative controls passed, with zero adapter problems,
crashes or malformed cases. `calledSerially` and `serialErrorsKept` each
passed on 195 distinct mutation traces. The kit ran 36 subscription
lifecycle scenarios, including 12 cancellations that all passed
`nothingAfterCancel`. `errorLocationsAccurate`, also allowed by Q40, had
zero applicable cases. Q38 and Q39 continue to use coordinates for
non-parser errors. [Execution report](../../verification/reports/execution.json)
· [Waiver](../../llp/0004-conformance-and-verification.explainer.md#conformance-criteria)

The pinned oracle lists some checks as untested, including the integrated
validation mode during coercion, response extension payloads, two schema
rules and two introspection properties. Two validation checks are subsumed
by the kit's complete value-coercibility rule. The experimental
propagation-off fixture is outside the claimed profile. These are recorded
coverage limits of the reports. [Kit gate](../../verification/report-gate.mjs)

## Model checks

`pnpm run verify:specs` passed all 39 configurations. It isolated 42
local mutants across 34 configured properties for the six local models
and their direct oracle comparisons. The breadth refinement checked all
27 fixtures, including serial mutation publication. The staged Defer
and Stream comparisons combine the pinned properties into safety and
temporal checks. The SDL bridge uses the pinned TypeSystem operators.
The installed Mutation and Subscription models also passed. The pinned
source runner separately passed 51 upstream mutants for Mutation,
Subscription, Defer and Stream. [Execution models](../../packages/execution/tla/README.md)
· [SDL model](../../packages/schema/tla/README.md)
· [Upstream mutant inputs](references/graphql-tla.md)

The kit evaluates runtime traces and the models explore bounded scenario
states. For incremental delivery the pinned kit has no protocol. The
direct oracle comparisons and native incremental and transport tests supply
that evidence. [Incremental delivery](../../llp/0010-incremental-delivery.guide.md)

## Published examples

`pnpm run test:spec-examples` passed 222 tests. All 153 examples and 65
counterexamples have section-tagged cases. Two of those blocks demonstrate
Appendix A's non-normative prose markup. The suite also checks the Appendix
A experimental opt-in boundary, §7.2 JSON value mapping, §7.2 textual field
order, and coverage of the numbered sections. Non-parser error comparisons
omit `locations` under Q38. [Reproduction and fixture inventory](../../verification/spec-examples/README.md)

`pnpm install --frozen-lockfile`, `pnpm run build`, `pnpm run check`,
`pnpm run test` (1,741 tests), `pnpm run check:llp`, and
`pnpm run check:graph` also passed.
