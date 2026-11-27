# linn LLP structure (what gqqql mirrors)

Source: https://github.com/kitten/linn, read at `da88e09` (2026-11-25).

| linn | Content | gqqql equivalent |
|---|---|---|
| [llp/](https://github.com/kitten/linn/blob/da88e09317d2fa2491f9cd047f7f5b7bbdaa4343/llp) | Numbered docs `NNNN-slug.explainer.md` / `NNNN-slug.guide.md`, 0000–0009 (0006 absent: numbers are not reused). | `llp/`, same naming. |
| Metadata block | `# LLP NNNN: Title`, then `**Type:** Explainer\` / `Guide`, `**Status:** Active`, `**Systems:** …`, `**Related:** LLP …` (backslash line breaks). All linn LLPs are `Active`. | Same block. gqqql adds `Draft` (planned, not started) and `Deferred`; see open question. |
| [llp/0000-memory-store.explainer.md](https://github.com/kitten/linn/blob/da88e09317d2fa2491f9cd047f7f5b7bbdaa4343/llp/0000-memory-store.explainer.md) | Boundaries and implementation layout. | LLP 0000 boundaries. |
| [llp/0003-using-llp-in-linn.guide.md](https://github.com/kitten/linn/blob/da88e09317d2fa2491f9cd047f7f5b7bbdaa4343/llp/0003-using-llp-in-linn.guide.md) | Workflow and reference rules. | LLP 0002. |
| Plan-style guides, e.g. [llp/0007-background-runtime.guide.md](https://github.com/kitten/linn/blob/da88e09317d2fa2491f9cd047f7f5b7bbdaa4343/llp/0007-background-runtime.guide.md) | `## Intent and status`, design sections, `## Verification and completion`. | Plan LLPs use the same two framing sections. |
| [src/README.md](https://github.com/kitten/linn/blob/da88e09317d2fa2491f9cd047f7f5b7bbdaa4343/src/README.md) | "Architecture map": the LLP list. | `packages/README.md`. |
| [AGENTS.md](https://github.com/kitten/linn/blob/da88e09317d2fa2491f9cd047f7f5b7bbdaa4343/AGENTS.md) | Contributor enforcement layer: terse rules, "The LLP corpus is the specification", "Read the governing LLP before changing a subsystem. Update durable decisions in its LLP in the same change; use sparse `@ref LLP NNNN#anchor` comments.", "LLPs cite only files in this repository and other LLPs." | Root `AGENTS.md`. |
| [scripts/check_llp_refs.py](https://github.com/kitten/linn/blob/da88e09317d2fa2491f9cd047f7f5b7bbdaa4343/scripts/check_llp_refs.py) | Validates `@ref LLP NNNN#anchor` in source (anchors = GitHub-style heading slugs, duplicates suffixed `-1`), rejects external URLs and machine-local paths (`/Users/`, `/home/`, `~/git/`) in LLP prose (inline code exempt), requires Markdown link targets in LLPs to exist in-repo, rejects duplicate LLP numbers. Run in CI. | `scripts/check-llp-refs.mjs` (Node port, same rules, scans `.ts/.mts/.cts/.js/.mjs/.cjs/.tla/.cfg/.json/.yaml`). |
| Source refs | Module header `//! @ref LLP 0007#application-boundary`, inline `// @ref LLP 0001#embedding-publication` (76 in `src`). | `/** @ref LLP 0009#field-plans */` style, sparse. In tla-ts spec files use `/* */` comments (tla-ts rejects JSDoc tags). |

Consequence for gqqql: LLPs cannot contain spec URLs. They cite the spec as
`Spec §N.N`, resolved by [../spec-sections.md](../spec-sections.md), and link to
`docs/support/` for external evidence.
