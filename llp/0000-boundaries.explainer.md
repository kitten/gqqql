# LLP 0000: gqqql boundaries

**Type:** Explainer\
**Status:** Active\
**Systems:** Project\
**Related:** LLP 0001, LLP 0002, LLP 0003, LLP 0004, LLP 0005, LLP 0016

## Final goal

gqqql implements GraphQL in TypeScript, aiming for full spec compliance and
replacement of graphql-js. "Reference implementation" describes correctness,
not GraphQL Foundation status. License: MIT only.

## Spec tracking

gqqql tracks the GraphQL working draft, not only the September 2026 edition.
The September 2026 edition stays the published-edition reference. `Spec §N.N`
citations resolve through [the section index](references.md#graphql-section-index),
using the edition’s section numbering. Changes merged into
the draft are on by default when they are small (editorial changes,
clarifications, validation and coercion fixes). Large additions, such as
`@defer`/`@stream`, sit behind a flag. Proposals not yet in the draft are
opt-in and experimental. The [proposal index](references.md#implemented-proposals) routes implemented semantics.
Conformance criteria trace to spec sections (LLP 0004).

## Top goals

Resolve design decisions by correctness first, performance second, then
other concerns. Name the deciding tie-breaker in the LLP. Similarity to
graphql-js matters only in the shim.

## Avoid unnecessary work

Start from the runnable result. Name the specification rule or supported
consumer that needs each intermediate form, traversal and fallback.
An existing pipeline imposes no requirement. Pass selected operations,
checked inputs and built records straight to their consumers. Verify that
suspected work actually runs before adding a shortcut.

Derive inspection, printing, debugging and diagnostic output on demand.
Keep positions off native nodes. Format parser offsets lazily, preserve
explicit locations and use schema coordinates (Spec §2.14) for ordinary
validation and execution errors. Never replay input for a nicer error or
add a core pass for an inspection view. Omit suggestions.

Known departures from full compliance, each approved by the maintainer and
limited in scope:

- Ordinary validation and execution errors omit `locations`. Spec §7.1.6
  makes `locations` a SHOULD, so this is a conscious SHOULD-level departure.
  LLP 0004 records the conformance gate, and LLP 0003 defines the error record.

## Guard rails

- Check [release inputs](0001-project-setup.guide.md#packed-package-boundary)
  against their authority. Verify action tags upstream, rebuild without
  artifact reads and audit against the final manifests.
- Bound [diagnostic text](0018-runner-security.guide.md#admission-pipeline)
  even for inputs outside the parser. Reserve work before expanding
  [field comparisons](0011-graphql-js-shim.guide.md#field-merge-budget).
- Treat schema depth independently of syntax depth. Test omitted and
  supplied inputs on repeated aliases. Exercise fast paths and adapters
  with the same errors, early exits and [discarded values](0009-execution.guide.md#discarded-resolver-values)
  as general completion. Recheck liveness after callbacks before admitting work.

- Check [ownership](0003-package-architecture.explainer.md#ast-shape),
  [retention](0005-performance-and-benchmarks.explainer.md#reuse-and-retention)
  and [diagnostics](0003-package-architecture.explainer.md#error-records).
- Trace [schema proof](0007-schema.guide.md#builder-owned-configuration),
  [extensions](0007-schema.guide.md#extension-validation) and
  [inspection views](0007-schema.guide.md#schema-model).
- Test [parser limits](0006-query-parser.guide.md#design-notes),
  [completed checks](0008-validation.guide.md#design-notes),
  [FIFO bounds](0016-runner.guide.md#decisions) and
  [shim consumers](0011-graphql-js-shim.guide.md#unsupported-usage).
- Verify [packages](0001-project-setup.guide.md#package-template),
  [oracle coverage](0004-conformance-and-verification.explainer.md#reuse-what-graphql-tla-covers),
  [parity](0013-benchmark-harness.guide.md#shim-performance-parity-gate)
  and [documentation](0001-project-setup.guide.md#documentation-checks).

## Sources of correctness

Correctness comes from the spec and graphql-tla. graphql-tla is the shared
conformance oracle: it verifies what gqqql implements. Gaps or disagreements
gqqql finds stay local in the governing LLP and its supporting evidence
(LLP 0004). Do not send findings upstream to graphql-tla. Change local
models alongside the code they cover. Reuse the installed oracle where it covers the behavior
(LLP 0004, [local model runner](0022-gqqql-verification.guide.md#model-runner)).

Do not copy or consult graphql-js source, design, algorithms or tests for
native implementation or expected results. Read its source only to define the
compatibility surface of the `graphql-js` shim (LLP 0011). Black-box differential
comparisons are allowed with independently authored expectations; the spec and
oracle decide differences, never the reference output (LLP 0004).
The [consumer checks](references.md#shim-compatibility-evidence) record
compatibility evidence.

## Internal shapes

Internal packages use these performance-oriented shapes:

- plain monomorphic AST nodes;
- the schema pointer instead of a type-info object;
- control-flow visitors with a separate folder;
- errors collected as data;
- immutable name-keyed schema metadata.

Only `@gqqql/graphql-js` exposes graphql-js shapes, and only where its
consumers need them (LLP 0003, LLP 0011).

## Structure

Small utility packages form a pnpm monorepo (LLP 0003). There is no engine
package or hook orchestration.

gqqql's own runner, `@gqqql/runtime/runner` (LLP 0016), serves GraphQL over
HTTP with gqqql's packages directly. Use it for native integration.

## Non-goals

- Routers and web frameworks; a plugin system.
- Federation and composition.
- Client bundle-size minimisation.
- Matching graphql-js where it differs from the spec.
- Runtime code generation and integration with third-party JITs (LLP 0005,
  LLP 0011).

## Documentation layout

LLPs in `llp/` are the specification of gqqql. `packages/README.md` is the LLP
map; `AGENTS.md` is the enforcement layer for whoever implements the plans.
Material that does not belong in an LLP (external references, research,
and specification readings) lives in the [reference appendix](references.md)
under the [documentation workflow](0001-project-setup.guide.md#documentation-workflow).
