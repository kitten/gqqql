# LLP 0002: Using LLP in gqqql

**Type:** Guide\
**Status:** Active\
**Systems:** LLP, Workflow\
**Related:** LLP 0000, LLP 0001, LLP 0003, LLP 0004

## Workflow

Read the governing LLP before changing a package; update durable intent in the
same change. Active LLPs specify the implemented system. Put rejected trials
and evidence in [the archive](rejected/README.md). Add a numbered LLP only for
independently useful cross-package intent; never reuse a number.

Name files `NNNN-slug.explainer.md` (what and why) or `NNNN-slug.guide.md`
(how to use/maintain). Start with `# LLP NNNN: Title`, then `**Type:**`,
`**Status:**`, `**Systems:**`, `**Related:**`; use backslash line breaks
between metadata entries.

Comparison/status requests authorize findings only; edit, commit or push when
requested. Before handoff, carry accepted patches into the working tree and
remove obsolete support documents, data, temporary tools and scratch checkouts.
Give delegated investigation groups independent worktrees; coordinate shared
dependencies and time final comparisons serially (LLP 0013).

`packages/README.md` indexes LLPs; `AGENTS.md` enforces them.

## References

Use sparse module or invariant references such as `@ref LLP 0009#field-plans`;
do not annotate obvious code. Heading slugs are stable interfaces: update every
reference when renaming one. Use `/* */` in tla-ts sources; JSDoc tags break its
parser.

LLPs cite only in-repository artifacts and other LLPs. External evidence lives
in `docs/support/`; never put external URLs or machine-local paths in LLPs.
Resolve `Spec §N.N` through [the section index](../docs/support/spec-sections.md)
and `HTTP §N.N` through [the HTTP index](../docs/support/http-spec-sections.md).
Date snapshots, mark unverified claims and refresh before relying on a newer
revision. Generate published examples locally under LLP 0004.

`pnpm run check:llp` validates references and indexes numbered files directly
under `llp/`.

## Documentation authority

GraphQL specifications define external behaviour; LLPs define project rules,
justifications and exceptions; models define behaviour over their inputs and
schedules. Keep decisions and reasons in the governing LLP, and assumptions
that affect a proof with its model.

READMEs hold navigation, examples and commands. Support documents hold
maintained references and attributed spec readings. The rejected archive is
historical, not governing. Attribute summaries of external normative text.

In production, tests and scripts, comments are sparse `@ref` references,
required tool annotations or `NOTE(@kitten):` for non-obvious local intent;
no rationale, policy or exceptions. Model sources may state assumptions.

`check:llp` checks references, documentation/comment boundaries and singular
LLP directory naming. It rejects rule/exception headings and common repository
rules outside governing Markdown, and common rationale/exception markers in
notes. Semantic review still distinguishes measurements from decisions.
