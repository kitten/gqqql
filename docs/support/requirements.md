# Project reference index

The historical planning input is indexed in [brief.md](brief.md).

## Repository references

Every repository and URL the maintainer named, plus the ones this plan
relies on, so none is lost during execution. "Read at" is the commit the
notes were taken from; re-read at a newer commit and update the note before
relying on changed code. The executing agent uses these to answer questions
during implementation.

| Repository / URL | Read at | Role: use for | Not for | Note |
|---|---|---|---|---|
| GraphQL spec, working draft: https://spec.graphql.org/draft/ | `graphql/graphql-spec@bfcc722` (fetched 2026-11-27) | Tracked normative target; cite as `Spec §N.N` | — | [spec-sections.md](spec-sections.md) |
| GraphQL spec, September 2026: https://spec.graphql.org/September2026/ | Edition (fetched 2026-11-27) | Published-edition reference; section numbering | — | [spec-sections.md](spec-sections.md) |
| GraphQL over HTTP, Current Working Draft: https://http-spec.graphql.org/draft/ | Draft (fetched 2026-11-27) | Media types, GET/POST, status codes for `@gqqql/response` and the runner (LLP 0016); cite as `HTTP §N.N` | Subscriptions (out of its scope) | [http-spec-sections.md](http-spec-sections.md) |
| GraphQL over HTTP persisted documents appendix, PR: https://github.com/graphql/graphql-over-http/pull/264 | `b47d9b3` (PR head; open, not merged) | Document identifier format for the later trusted-documents slot (LLP 0015) | Anything before LLP 0015 starts | [references/trusted-documents.md](references/trusted-documents.md) |
| GraphQL RFCs: https://rfcs.graphql.org/rfcs/ | Snapshot 2026-11-27 | What to leave design room for; opt-in experimental features | Default behaviour (September 2026 decides) | [rfcs.md](rfcs.md) |
| linn: https://github.com/kitten/linn | `da88e09` | LLP structure, AGENTS.md, reference checker, root repository setup | Package setup (gql.tada) | [references/linn-llp-structure.md](references/linn-llp-structure.md) |
| graphql-tla: https://github.com/JoviDeCroock/graphql-tla | `b74c41c` | Shared conformance oracle: kit, vectors, references, TLA+ layout; reuse, do not duplicate; gaps upstreamed with the maintainer's go-ahead | Local workarounds for its gaps | [references/graphql-tla.md](references/graphql-tla.md) |
| graphql-query-rs (StellateHQ graphql-query): https://github.com/StellateHQ/graphql-query | `842f47a` | **Primary design source for internal shapes and performance principles**: AST, schema model, schema pointer, visitor flow, composed rules, folder, module structure. Originally authored by the maintainer. | — (it does not execute; execution comes from graphql-breadth-js) | [references/graphql-query.md](references/graphql-query.md) |
| envelop (in graphql-yoga): https://github.com/graphql-hive/graphql-yoga/tree/main/packages/envelop | `graphql-hive/graphql-yoga@d450b6e` | Inspiration for package structure only (contracts, small core, single-purpose packages); otherwise relevant only for shim compatibility, since yoga runs on it | Runtime design: no engine package, hooks or orchestration in gqqql | [references/envelop.md](references/envelop.md) |
| graphql-yoga: https://github.com/graphql-hive/graphql-yoga | `d450b6e` | First shim compatibility target (with envelop and apollo-server); end-to-end benchmark baseline; the model for gqqql's own runner (LLP 0016) in scope, not in design | Design of gqqql internals | [compat-surface.md](compat-surface.md), [references/envelop.md](references/envelop.md) |
| apollo-server: https://github.com/apollographql/apollo-server | `89486b2` | First shim compatibility target (peers `graphql ^17.1.0`) | Design of gqqql internals | [compat-surface.md](compat-surface.md) |
| graphql.web: https://github.com/0no-co/graphql.web | `b0376b3` | Parser techniques (copy for now, no license notice needed), printer, visitor speed; benchmark baseline for parsing | Its graphql-js-compatible AST shape (gqqql builds its own nodes) | [references/graphql-web.md](references/graphql-web.md) |
| graphql-web-lite: https://github.com/0no-co/graphql-web-lite | `e8b88d7` | How the shim stands in for `graphql`: alias/override, export map, differences table | Internal design | [references/graphql-web-lite.md](references/graphql-web-lite.md) |
| graphql-breadth-js: https://github.com/gmac/graphql-breadth-js | `5e6dd02` | The executor algorithm (confirmed), field plans, batch resolvers; benchmark shapes | Its graphql-js schema/AST dependency (gqqql uses its own) | [references/graphql-breadth.md](references/graphql-breadth.md) |
| graphql-jit: https://github.com/zalando-incubator/graphql-jit | `87963a6` | Optional JIT ideas (LLP 0014); benchmark baseline and workloads | The default execution path | [references/graphql-jit.md](references/graphql-jit.md) |
| graphcache (urql): https://github.com/urql-graphql/urql/tree/main/exchanges/graphcache | `urql-graphql/urql@70626db` | Hot-path coding style | Data shapes (client cache) | [references/graphcache.md](references/graphcache.md) |
| urql `fetchSource.ts`: https://github.com/urql-graphql/urql/blob/main/packages/core/src/internal/fetchSource.ts | `70626db` | Incremental delivery wire formats a client consumes | — | [references/incremental-delivery.md](references/incremental-delivery.md) |
| urql core document keys (`keyDocument`, `stringifyDocument`, `phash`): https://github.com/urql-graphql/urql/blob/main/packages/core/src/utils/request.ts | `70626db` | Prior art for document keys (LLP 0015, later) | — | [references/trusted-documents.md](references/trusted-documents.md) |
| gql.tada: https://github.com/0no-co/gql.tada | `074ae3f` | Per-package setup: build, tsconfig, exports, vitest (changesets and CI notes kept for the later phase) | Root setup (linn plus pnpm) | [references/gql-tada.md](references/gql-tada.md) |
| graphql-tools, graphql-ws, graphql-http, mercurius: https://github.com/ardatan/graphql-tools, https://github.com/enisdenjo/graphql-ws, https://github.com/graphql/graphql-http, https://github.com/mercurius-js/mercurius | `feb5c4b`, `98b3e23`, `2c70d95`, `757b24d` | Shim compatibility consumers, added as they are tried; graphql-ws's protocol for the runner's separate WebSocket transport | Design of gqqql internals | [compat-surface.md](compat-surface.md), [references/subscription-transports.md](references/subscription-transports.md) |
| graphql-sse: https://github.com/enisdenjo/graphql-sse | `c798fa5` | SSE subscription protocol for the runner (LLP 0016), distinct connections mode first | — | [references/subscription-transports.md](references/subscription-transports.md) |
| graphql-js: https://github.com/graphql/graphql-js | `32e9bf1` (17.1.0 surface) | **Shim compatibility surface only**: export names, signatures, types, class identity, observable shapes; speed baseline in benchmarks | Design, algorithms, data shapes, utilities, tests, expected results | [compat-surface.md](compat-surface.md) |

## Input references

The complete list of repositories, with pinned commits and roles, is in
[Repository references](#repository-references). Each row links to a reference note with files, functions and limits.

| Input | Link | Subject | Note |
|---|---|---|---|
| GraphQL spec, working draft (tracked) and September 2026 (published edition) | https://spec.graphql.org/draft/, https://spec.graphql.org/September2026/ | Normative behaviour | [spec-sections.md](spec-sections.md) |
| graphql-tla | https://github.com/JoviDeCroock/graphql-tla | Verification: kit, references, spec/mutant layout | [references/graphql-tla.md](references/graphql-tla.md) |
| graphql-query-rs | https://github.com/StellateHQ/graphql-query | Schema model, schema pointer, visitor flow, composed validation rules, module structure | [references/graphql-query.md](references/graphql-query.md) |
| envelop | https://github.com/graphql-hive/graphql-yoga/tree/main/packages/envelop | Package-structure inspiration only (contract package, small core, single-purpose packages); otherwise shim compatibility | [references/envelop.md](references/envelop.md) |
| graphql.web | https://github.com/0no-co/graphql.web | Query parser basis (copy for now), printer, visitor | [references/graphql-web.md](references/graphql-web.md) |
| graphql-breadth-js | https://github.com/gmac/graphql-breadth-js | The executor algorithm (confirmed) | [references/graphql-breadth.md](references/graphql-breadth.md) |
| graphql-jit | https://github.com/zalando-incubator/graphql-jit | Optional ideas only; JIT stays optional | [references/graphql-jit.md](references/graphql-jit.md) |
| graphql-web-lite | https://github.com/0no-co/graphql-web-lite | How to stand in for `graphql` and stay compatible | [references/graphql-web-lite.md](references/graphql-web-lite.md) |
| graphql-yoga, apollo-server, graphql-tools, graphql-ws, graphql-http, mercurius | see [compat-surface.md](compat-surface.md) | The shim's compatibility surface | [compat-surface.md](compat-surface.md) |
| graphcache | https://github.com/urql-graphql/urql/tree/main/exchanges/graphcache | Performance coding style | [references/graphcache.md](references/graphcache.md) |
| urql fetchSource | https://github.com/urql-graphql/urql/blob/main/packages/core/src/internal/fetchSource.ts | Incremental delivery wire formats a client consumes | [references/incremental-delivery.md](references/incremental-delivery.md) |
| GraphQL over HTTP (Current Working Draft) | https://http-spec.graphql.org/draft/ | Media types, GET/POST rules, status codes for response encoders | [http-spec-sections.md](http-spec-sections.md) |
| GraphQL RFCs | https://rfcs.graphql.org/rfcs/ | What to design room for | [rfcs.md](rfcs.md) |
| Trusted documents guidance (graphql.org) | https://graphql.org/learn/security/#trusted-documents | Later opt-in slot: allowlisted operations | [references/trusted-documents.md](references/trusted-documents.md) |
| GraphQL over HTTP persisted documents appendix (open RFC PR) | https://github.com/graphql/graphql-over-http/pull/264 | Document identifier format (`sha256:` over source text), `documentId` | [references/trusted-documents.md](references/trusted-documents.md) |
| urql `keyDocument` / `stringifyDocument` / `phash` | https://github.com/urql-graphql/urql/blob/main/packages/core/src/utils/request.ts | Existing document-key derivation (print, then hash) | [references/trusted-documents.md](references/trusted-documents.md) |
| linn | https://github.com/kitten/linn | LLP structure, AGENTS.md, reference checker; root setup | [references/linn-llp-structure.md](references/linn-llp-structure.md) |
| gql.tada | https://github.com/0no-co/gql.tada | Per-package setup: build, tsconfig, exports, vitest (changesets and CI notes kept for the later phase) | [references/gql-tada.md](references/gql-tada.md) |

## Plans

- [Roadmap and boundaries](../../llp/0000-boundaries.explainer.md#roadmap)
- [Project setup and later phase](../../llp/0001-project-setup.guide.md#later-phase)
- [Package architecture and internal shapes](../../llp/0003-package-architecture.explainer.md)
- [Conformance criteria](../../llp/0004-conformance-and-verification.explainer.md#conformance-criteria)
- [Benchmark measurements](performance-audit.md)
- [LLP index](../../packages/README.md)
