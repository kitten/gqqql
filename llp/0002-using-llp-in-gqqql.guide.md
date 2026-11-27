# LLP 0002: Using LLP in gqqql

**Type:** Guide\
**Status:** Active\
**Systems:** LLP, Workflow\
**Related:** LLP 0000, LLP 0001, LLP 0003, LLP 0004

## Workflow

The LLPs are the specification. Read the governing LLP before implementing or
changing a package. When durable intent changes, update its governing LLP in
the same change. Add a numbered document only for independently useful
cross-package intent. Numbers are never reused.

Use filenames `NNNN-slug.explainer.md` (what is true and why) or
`NNNN-slug.guide.md` (how to do it, including plans), and the metadata block:
title line `# LLP NNNN: Title`, then `**Type:**`, `**Status:**`,
`**Systems:**`, `**Related:**`, each ending with a backslash line break except
the last.

Status values: `Active` (governs current work), `Draft` (a planned change not
yet started; its content is a stub to be completed when it becomes `Active`),
`Deferred` (deliberately postponed). `Draft` and `Deferred` are additions to
linn's single `Active` status, decided for gqqql's plan stubs. Plans use `## Intent and status` first
and `## Verification and completion` last, as linn's plan guides do.

`packages/README.md` is the LLP map; `AGENTS.md` is the enforcement layer.

## References

Use sparse module references or narrow invariant references in code, for
example `@ref LLP 0009#field-plans`, in a module header comment or next to the
invariant. Do not annotate obvious code. Anchors are heading slugs and are
stable interfaces: renaming a heading means updating every reference. In tla-ts
spec files write the reference inside a `/* */` comment, because tla-ts reads
`/** */` JSDoc tags.

LLPs may cite only other LLPs and artifacts present in this repository, never
external URLs or machine-local paths. Cite the spec as `Spec §N.N`; the
[section index](../docs/support/spec-sections.md) maps sections to links. Cite
the GraphQL over HTTP draft as `HTTP §N.N`, resolved by
[its index](../docs/support/http-spec-sections.md).
External evidence lives in `docs/support/` and an LLP links to it. This
keeps linn's rule (decided 2026-11-27, formerly Q3); spec text is not
vendored into the repository.

Run `pnpm run check:llp` to validate references.

## Supporting material

When a decision, spec detail or reference material is not suitable for an
LLP, add it under `docs/support/` ([README](../docs/support/README.md)): reference
notes, measurements, RFC snapshots, spec-gap readings and open questions. Date
each note and mark unverified claims `UNVERIFIED`. When supporting material
turns into a decision, write the decision into the governing LLP and keep the
evidence in `docs/support/`.
