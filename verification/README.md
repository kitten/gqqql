# GraphQL conformance checks

This private workspace compares [gqqql](../README.md) with the pinned
`graphql-tla` reference and runs the [TLA+ models](../llp/0022-gqqql-verification.guide.md#model-runner).

## Setup

Use a current patch of [Node 22 or 24](../.github/workflows/ci.yml) and the
pnpm version in [package.json](../package.json). Run `pnpm install --frozen-lockfile`
and all commands below from the repository root.

## Reproduce the reports

```sh
pnpm run build
pnpm --filter ./verification run conformance:built
```

The [adapter](adapter.mjs) runs the built packages against reference cases.
The [runner](kit.mjs) replaces the local [reports](reports/) only after all
stages pass.

Ordinary execution errors omit source locations, so a passing run can show
failures for `errorLocationsPresent`. For operations with fragment arguments,
the kit reports the same advisory under the INFO check `fragmentArguments`.
The runner accepts no other fragment argument failures.
The [report guide](../llp/0022-gqqql-verification.guide.md#report-coverage)
explains which checks have no applicable cases.

| To investigate | Open |
| --- | --- |
| Executable documents and schema syntax | [Parsing](reports/parse.json) |
| Schema construction, extensions and introspection | [Schema](reports/schema.json), [introspection](reports/introspect.json) |
| A coordinate such as `Query.stock` | [Syntax](reports/coordinate-parse.json), [resolution](reports/coordinate.json) |
| Whether an operation is valid | [Validation](reports/validate.json) |
| Values passed to resolvers | [Input coercion](reports/coerce.json) |
| Responses, errors and subscriptions | [Execution](reports/execution.json) |

## Other checks

The [published examples](spec-examples/README.md) pair each numbered block
with the rule it illustrates. The models explore different orders of events,
such as which resolver finishes first.

| Model and command | What can go wrong? |
| --- | --- |
| [Schema construction](../packages/schema/tla/README.md) | Splitting extensions into batches changes the resulting schema. |
| [Validation](../packages/validation/tla/README.md) | One rule skips callbacks that another rule still needs. |
| [Request admission](../packages/runtime/tla/README.md) | A cached check belongs to a different schema or policy. |
| [Execution](../packages/execution/tla/README.md) | A cancelled operation publishes a late result. |

The pinned comparison protocol doesn't cover `@defer` or `@stream`.
The [incremental delivery models](../packages/execution/tla/README.md#incremental-delivery)
compare payloads directly with the upstream TLA+ definitions.
