# September 2026 specification examples

The extractor pins the published HTML and a canonical inventory SHA-256.
The inventory covers every numbered block, section/anchor, source range and
decoded code hash. The expanded inventory is derived locally rather than committed.
The GraphQL specification is licensed under
OWFa 1.0. Its text stays in a locally generated fixture file so the repository
remains MIT-only. Run this gate for conformance-sensitive changes and
milestone verification. It is separate from the default test run.

```sh
spec_file=$(mktemp)
curl --fail --silent --show-error --location https://spec.graphql.org/September2026/ -o "$spec_file"
pnpm exec node verification/spec-examples/generate.mjs "$spec_file"
rm "$spec_file"
pnpm --filter ./verification run spec-examples
```

Generation verifies the HTML hash, both block totals, unique anchors, contiguous
numbering and the independently pinned inventory digest. Vitest verifies that
same digest before using fixtures, then checks each decoded code hash.
[LLP 0004](../../llp/0004-conformance-and-verification.explainer.md#published-example-readings) describes updating the inventory.

Sections 6 and 7 share `runtime-examples.test.mjs`; every other section uses
`<section>.test.mjs`. Call
`specCases(section, assertions)` with assertions keyed by the
printed example number. Each callback receives the inventory entry plus
`code`. The helper requires exactly one assertion per block in that section. Use enclosing context for
excerpts. Expected results and rejection reasons come from the surrounding
spec text. Appendix A blocks 217 and 218 demonstrate the publication's
non-normative prose markup. Those cases check their classification and the
separate Appendix A runtime case checks that the experimental `@defer`
directive requires opt-in.

The full run compares suite filenames against that section-to-file mapping. To run
an individual section while editing it, pass its filename, for example
`pnpm --filter ./verification run spec-examples spec-examples/3.test.mjs`.

For an edition update, `generate.mjs <HTML> --print-inventory` prints the
expanded inventory to stdout and its canonical digest to stderr without writing
fixtures. This preserves local metadata review while keeping derived records
out of the repository. The pinned digest is independent of local fixture data.
