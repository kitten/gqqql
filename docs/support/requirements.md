# Source reference index

## Repository references

Pinned inputs and their roles. Project boundaries are in [LLP 0000](../../llp/0000-boundaries.explainer.md);
implementation contracts and design choices are in the [LLP index](../../packages/README.md).

| Source | Read at | Role |
|---|---|---|
| GraphQL spec, working draft: https://spec.graphql.org/draft/ | `graphql/graphql-spec@bfcc722` (fetched 2026-11-27) | Tracked normative target; cite as `Spec §N.N` |
| GraphQL spec, September 2026: https://spec.graphql.org/September2026/ | Edition (fetched 2026-11-27) | Published-edition reference; section numbering |
| GraphQL over HTTP, Current Working Draft: https://http-spec.graphql.org/draft/ | Draft (fetched 2026-11-27) | Media types, GET/POST, status codes for the runner (LLP 0016); cite as `HTTP §N.N` |
| GraphQL over HTTP persisted documents appendix, PR: https://github.com/graphql/graphql-over-http/pull/264 | `b47d9b3` (PR head; open, not merged) | Document identifier format for the runner allowlist (LLP 0015) |
| GraphQL RFCs: https://rfcs.graphql.org/rfcs/ | Snapshot 2026-11-27 | Proposal status snapshot |
| graphql-tla: https://github.com/JoviDeCroock/graphql-tla | `638d3f9cd6455aaa3a9981ea465a3b062fb95302` | Shared conformance oracle: kit, vectors, references, TLA+ layout; kit comparison and known gaps |
| graphql-query-rs (StellateHQ graphql-query): https://github.com/StellateHQ/graphql-query | `842f47a` | Primary internal design source: AST, schema pointer, visitors and validation; no executor. |
| envelop (in graphql-yoga): https://github.com/graphql-hive/graphql-yoga/tree/main/packages/envelop | `graphql-hive/graphql-yoga@d450b6e` | Inspiration for package structure only (contracts, small core, single-purpose packages); otherwise relevant only for shim compatibility, since yoga runs on it |
| graphql-yoga: https://github.com/graphql-hive/graphql-yoga | `d450b6e` | Shim consumer and end-to-end baseline; runner scope, not implementation design |
| apollo-server: https://github.com/apollographql/apollo-server | `89486b2` | First shim compatibility target (peers `graphql ^17.1.0`) |
| graphql.web: https://github.com/0no-co/graphql.web | `b0376b3` | Parser material, printer and visitor techniques, and the parser benchmark baseline |
| graphql-web-lite: https://github.com/0no-co/graphql-web-lite | `e8b88d7` | How the shim stands in for `graphql`: alias/override, export map, differences table |
| graphql-breadth-js: https://github.com/gmac/graphql-breadth-js | `5e6dd02` | The executor algorithm (confirmed), field plans, batch resolvers; benchmark shapes |
| graphql-jit: https://github.com/zalando-incubator/graphql-jit | `87963a6` | Benchmark baseline and workloads; [archived JIT proposal](../../llp/rejected/0014-optional-jit.md) |
| graphcache (urql): https://github.com/urql-graphql/urql/tree/main/exchanges/graphcache | `urql-graphql/urql@70626db` | Hot-path coding style |
| urql `fetchSource.ts`: https://github.com/urql-graphql/urql/blob/main/packages/core/src/internal/fetchSource.ts | `70626db` | Incremental delivery wire formats a client consumes |
| urql core document keys (`keyDocument`, `stringifyDocument`, `phash`): https://github.com/urql-graphql/urql/blob/main/packages/core/src/utils/request.ts | `70626db` | Prior art for document keys (LLP 0015) |
| gql.tada: https://github.com/0no-co/gql.tada | `074ae3f` | Per-package setup: build, tsconfig, exports, vitest |
| graphql-tools, graphql-ws, graphql-http, mercurius: https://github.com/ardatan/graphql-tools, https://github.com/enisdenjo/graphql-ws, https://github.com/graphql/graphql-http, https://github.com/mercurius-js/mercurius | `feb5c4b`, `98b3e23`, `2c70d95`, `757b24d` | Shim compatibility consumers, added as they are tried; graphql-ws's protocol for the runner's separate WebSocket transport |
| graphql-sse: https://github.com/enisdenjo/graphql-sse | `c798fa5` | SSE subscription protocol for the runner (LLP 0016), distinct connections mode first |
| graphql-js: https://github.com/graphql/graphql-js | `32e9bf1` (17.1.0 surface) | Shim compatibility surface and benchmark baseline only; never internal design, algorithms or expected results |

The initial source readings were taken in November 2026. This table records
provenance, not a claim that an upstream default branch or proposal status is
current. Package versions and the installed oracle are pinned in workspace
manifests. Spec citations resolve through [the core index](spec-sections.md)
and [the HTTP index](http-spec-sections.md).

## Oracle references

The oracle uses NDJSON adapter messages, generated vectors and bounded scenario
models. Original protocol reading: [conformance](https://github.com/JoviDeCroock/graphql-tla/blob/b74c41c1682486f4eef8ff142c8e6a8c1f491618/docs/conformance.md),
[protocol schema](https://github.com/JoviDeCroock/graphql-tla/blob/b74c41c1682486f4eef8ff142c8e6a8c1f491618/kit/protocol.schema.json),
and [model authoring](https://github.com/JoviDeCroock/graphql-tla/blob/b74c41c1682486f4eef8ff142c8e6a8c1f491618/docs/writing-specs.md).
The oracle's own differential checks against GraphQL.js are not independent
spec evidence. The current pin, local gaps, strict location-presence waiver,
scenario/mutant contract and checker limitations are recorded in
[LLP 0012](../../llp/0012-tla-verification.guide.md). Commands are in
[verification/README.md](../../verification/README.md).

## Document identifiers

The [persisted-documents appendix at b47d9b3](https://github.com/graphql/graphql-over-http/blob/b47d9b32c1b1d90734a0a775bc6b620550864b7e/spec/Appendix%20A%20--%20Persisted%20Documents.md)
was an unmerged proposal in the November 2026 reading. It defines `documentId`
and `sha256:` over exact UTF-8 source text, including whitespace; it does not
define canonical printing. urql's document-key implementation at the pin above
hashes sanitized/printed text rather than the AST. gqqql's implemented registry
and identity contract is in [LLP 0015](../../llp/0015-trusted-documents.guide.md).

## Publishing tooling

- [pnpm manifest overrides](https://pnpm.io/package_json#publishconfig): publish-time export maps.
- [pnpm publish](https://pnpm.io/cli/publish): recursive pnpm publication and provenance options.
- [pnpm 12.12.1 OIDC support](https://github.com/pnpm/pnpm/releases/tag/v12.12.1): native trusted publishing in the pinned pnpm major.
- [npm trusted publishing](https://docs.npmjs.com/trusted-publishers/): per-package OIDC publisher configuration and provenance requirements.
- [Changesets](https://github.com/changesets/changesets): release plans and snapshot versioning.
- [Changesets Action inputs](https://github.com/changesets/action/blob/v2/action.yml): version-pull-request and release orchestration.
- [GitHub Actions repository settings](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/enabling-features-for-your-repository/managing-github-actions-settings-for-a-repository): enabling workflow-created version pull requests.
