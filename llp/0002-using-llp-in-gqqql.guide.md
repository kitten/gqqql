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
`NNNN-slug.guide.md` (how to use or maintain it), and the metadata block:
title line `# LLP NNNN: Title`, then `**Type:**`, `**Status:**`,
`**Systems:**`, `**Related:**`, each ending with a backslash line break except
the last.

Active LLPs describe the implemented system and the rules governing it.
Keep proposal and rejected-trial material outside the active LLPs. Put
rejected trials and their evidence in [the archive](rejected/README.md).

For a comparison or status request, report the findings. Edit documentation,
commit or push only when the request authorizes that work. Before handing
back implementation work, account for local patches and scratch checkouts.
Carry accepted improvements into the working tree and remove obsolete
support documents, performance data and temporary tools.

When an investigation calls for delegated work, give distinct task groups
independent worktrees. Coordinate their shared dependencies at the handoff
and run final timing serially (LLP 0013).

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
keeps external source material out of the active LLPs. Generate the published
examples locally under LLP 0004. Date source snapshots, mark unverified claims,
and refresh the note before relying on a newer revision.

Run `pnpm run check:llp` to validate references. The checker indexes only
the numbered files directly under `llp/`.

## Documentation authority

The GraphQL specifications define external behaviour. LLPs record project
rules, design justifications and exceptions. TLA+ models specify behaviour
over their modelled inputs and schedules. Models, specifications and LLPs
are the sources of truth. Keep decisions and their reasons together in the
governing LLP. Record model assumptions with the model when they affect
what it proves.

Use READMEs for navigation, API examples and commands. Use support documents
for maintained references and attributed specification readings. Record
rejected proposals in [the archive](rejected/README.md). The
archive is historical and does not govern current behavior. Summarise external normative text only with clear attribution
to its source.

Source comments are sparse `@ref LLP NNNN#anchor` references, required
tool annotations, or `NOTE(@kitten):` descriptions of local intent that
is hard to see from the code. Do not put rationale, policy or exceptions in
comments. This applies to production code, tests and scripts. TLA+ model
sources may record model assumptions.

`pnpm run check:llp` checks LLP references, documentation boundaries and
the singular LLP directory name in repository paths and references.
It rejects rule and exception headings and common repository-voice
normative statements outside governing Markdown. It checks comment syntax
and rejects common rationale and exception markers in notes. Semantic
review still owns distinctions that a lexical check cannot make, such as
a measurement versus a decision phrased as an observation.
