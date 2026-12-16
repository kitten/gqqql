# GraphQL specification examples

These tests cover the 153 examples and 65 counterexamples in the
[September 2026 GraphQL specification](https://spec.graphql.org/September2026/).

## Run the examples

The specification has its own licence (OWFa 1.0), so the tests read a
locally generated copy. After [installation](../../README.md#building-from-source),
run this from the repository root with `curl` available.

```sh
spec_file=$(mktemp)
curl --fail --silent --show-error --location https://spec.graphql.org/September2026/ -o "$spec_file"
pnpm exec node verification/spec-examples/generate.mjs "$spec_file"
rm "$spec_file"
pnpm --filter ./verification run spec-examples
```

The [extractor](extract.mjs) checks the downloaded HTML against a pinned
SHA-256 digest. It also checks a second digest for the list of numbered
blocks. Each entry includes the section, anchor, source range and a hash
of the decoded code. The [generator](generate.mjs) writes `fixtures.local.json`
only after those checks pass.

## Find a case

The printed example number identifies the assertion in its section's test
file. Sections 6 and 7 share [runtime-examples.test.mjs](runtime-examples.test.mjs).
You can rerun just the type system cases with the same fixture.

```sh
pnpm --filter ./verification run spec-examples spec-examples/3.test.mjs
```

[Counterexample 28](https://spec.graphql.org/September2026/#example-b874e)
is valid GraphQL. It illustrates how omitting blank lines at the edges of a
block string can make it harder to read.
The [readings for individual examples](../../llp/0004-conformance-and-verification.explainer.md#published-example-readings)
explain where the surrounding text supplies context missing from the code.
