# September 2026 specification examples

`manifest.json` inventories the numbered blocks in the published edition. It
records the source page hash, section and block anchors, source ranges, and
SHA-256 of the decoded code text. The GraphQL specification is licensed under
OWFa 1.0. Its text stays in a locally generated fixture file so the repository
remains MIT-only. Run this gate for conformance-sensitive changes and
milestone verification. It is separate from the default test run.

```sh
curl --fail --silent --show-error --location https://spec.graphql.org/September2026/ -o /tmp/gqqql-september-2026.html
pnpm exec node verification/spec-examples/generate.mjs /tmp/gqqql-september-2026.html
pnpm run test:spec-examples
```

Generation verifies the HTML hash, both block totals, unique anchors, and
contiguous numbering. It compares the extracted inventory with the committed
manifest. Use `--write-manifest` only when intentionally recording the inventory
for a pinned source. Vitest verifies the local inventory and each fixture hash.

Each numbered section has its own test file. Call
`specCases(section, assertions)` with assertions keyed by the
printed example number. Each callback receives the manifest entry plus
`code`. The helper requires exactly one assertion per block in that section. Use enclosing context for
excerpts. Expected results and rejection reasons come from the surrounding
spec text. Appendix A blocks 217 and 218 demonstrate the publication's
non-normative prose markup. Those cases check their classification and the
separate Appendix A runtime case checks that the experimental `@defer`
directive requires opt-in.

The full run checks that every section in the manifest has a test file. To run
an individual section while editing it, pass its filename, for example
`pnpm run test:spec-examples spec-examples/3.test.mjs`.
