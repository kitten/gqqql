# LLP 0002: Using LLP in gqqql

**Type:** Guide\
**Status:** Active\
**Systems:** LLP, Workflow\
**Related:** LLP 0000, LLP 0001, LLP 0003, LLP 0004

## Workflow

Read the governing LLP before changing a package; update durable intent in the
same change. Active LLPs specify the implemented system. Past experiment logs
are not part of the public tree. Add a numbered LLP only for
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

Numbered LLPs cite only in-repository artifacts and other LLPs. Normative
source pointers live in `llp/references.md`; implemented contracts stay in
the governing LLP. Never put external
URLs in numbered LLPs or machine-local paths in repository documentation.
Resolve `Spec §N.N` through [the section index](references.md#graphql-section-index)
and `HTTP §N.N` through [the HTTP index](references.md#http-section-index).
Date snapshots, mark unverified claims and refresh before relying on a newer
revision. Generate published examples locally under LLP 0004.

`pnpm run check` includes reference validation and indexes numbered files
directly under `llp/`. For focused documentation checks, use
`pnpm exec node scripts/check-llp-refs.mjs`.

## Documentation authority

GraphQL specifications define external behaviour; LLPs define project rules,
justifications and exceptions; models define behaviour over their inputs and
schedules. Keep decisions and reasons in the governing LLP, and assumptions
that affect a proof with its model.

READMEs hold usage and API documentation; `llp/references.md` routes normative
sources and maintained checks. Attribute summaries of external normative
text. Historical experiment logs stay outside the public tree.

Bundled declarations retain public TSDoc. Other comments in production,
tests and scripts are sparse `// @ref` references,
required tool annotations or `NOTE(@kitten):` for non-obvious local intent;
no rationale, policy or exceptions. A file may follow its leading `// @ref`
with contiguous plain `//` lines that describe how that file differs from the
specification. A blank line or an instruction to contributors ends that
block. Keep formatter and lint suppressions
out of source. Use `pnpm run fix` and review wrapping and paragraph breaks
before running `pnpm run check`. Model sources may state assumptions.

The documentation checker included in `check` checks references,
documentation/comment boundaries and singular LLP directory naming. It rejects
rule/exception headings and common repository rules outside governing Markdown,
and common rationale/exception markers in notes. Keep measurements in
the handoff or temporary reports outside the repository. Record workload
definitions, settings, budgets and reproduction steps here. The Markdown
check flags explicit throughput, per-operation rates and relative results.
Review tables and prose for measurements that lack those units.
