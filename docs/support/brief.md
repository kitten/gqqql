# Original brief (verbatim)

Received 2026-11-27 from Phil Pluckthun. Kept verbatim; the structured version is
[requirements.md](requirements.md).

## Message

> Make a plan and investigation project that we'll use to kickstart a new repo later.
> We'd like to make a new standard reference implementation for GraphQL. This will be written in TypeScript and replace graphql-js.
>
> - graphql-tla is used to verify correctness of what we implement: https://github.com/JoviDeCroock/graphql-tla
> - graphql-query-rs has structures and principle (I originally authored) that are much faster and more ergonomic, e.g. the schema and validation pointers: https://github.com/StellateHQ/graphql-query
> - envelop indicates our structure: https://github.com/graphql-hive/graphql-yoga/tree/main/packages/envelop
>   - envelop means, we'll split the repo into a pnpm monorepo of sub-packages, query-parser, schema-parser, execution, validation, etc; this can follow the general structure of graphql-query-rs, but as utility packages
>   - a graphql-js sub-package would be the "shim" to make us compatible with libraries expecting graphql-js
> - graphql-jit has some interesting ideas, as long as they're optional, but we shouldn't follow it too closely, since JIT should be optional. Higher performance can be achieved without this anyway, but this is a nice source for more ideas: https://github.com/zalando-incubator/graphql-jit
> - graphql-web-lite has some pointers for the graphql-js shim sub package and how to maintain compatibility: https://github.com/0no-co/graphql-web-lite
> - graphql.web has a much, much faster query parser, which we can use as a basis for our query-parser: https://github.com/0no-co/graphql.web (or copy entirely for now)
> - graphql-breadth-js has a superior execution algorithm and we can use it to inform our executor for much higher performance: https://github.com/gmac/graphql-breadth-js
> - graphql-yoga, apollo-server, and others are references for executing wrappers which we should aim to be somewhat compatible to with our graphql-js shim package
> - graphcache contains some other performance principles: https://github.com/urql-graphql/urql/tree/main/exchanges/graphcache in its coding style
> - a list of ongoing RFCs is found here: https://rfcs.graphql.org/rfcs/
> - we also need to plan for added protocols for incremental delivery, as per: https://github.com/urql-graphql/urql/blob/main/packages/core/src/internal/fetchSource.ts
>
> Make this into a coherent requirement and guidance doc. The executing agent will research this, and needs these instructions, links, and enriched guidance. The project setup should be the first plan.
>
> For this, we'll mirror the LLP structure of github.com/kitten/linn and we should aim to set up a TLA structure for verification (edit code and TLA in parallel as per graphql-tla; except for what graphql-tla already covers for verification)
> This will be a pnpm monorepo.
>
> Codename for the repo name is "gqqql"

## Additions given while the plan was written

1. The normative GraphQL spec is https://spec.graphql.org/September2026/ — cite it (section links) as the source of truth throughout.
2. The sub-package structure must be informed by both envelop and graphql-query-rs; justify the package split against both explicitly.
3. The final goal is a fully spec-compliant GraphQL implementation; state this as the top-level goal and make conformance criteria trace to spec sections.
4. The graphql-js shim package exists only to work with things that expect graphql-js (yoga, apollo-server, etc.).
5. Do not consult graphql-js for anything else (design, algorithms, tests as a correctness oracle). Correctness comes from the spec, graphql-tla and the other listed inputs. graphql-js may only be referenced for the shim's compatibility surface.
6. When a decision, spec detail or reference material isn't suitable for an LLP, the agent may add supporting docs or reference info under `docs/support/`.
7. (Relayed, 2026-11-27) Trusted documents (persisted/allowlisted operations) are also part of the design for performance. Like graphql-jit usage in envelop/graphql-yoga, this is 'slottable' and/or on-demand, opted into by the user, not mandatory. If document identity needs to be determined, there was a spec/RFC for normalised printing; internally there's also the option of 'fast deriving' a kind of hash.
8. (Relayed clarification) 'Fast deriving a hash' means deriving document hashes from ASTs (hashing the AST directly) to skip normalised printing, not hashing during parsing or from the token stream. Trusted documents and document hashing are a later goal, not an immediate concern.
9. (Maintainer, verbatim, 2026-11-27) "Do note again that it's vital that we take the graphql-query-rs principles to heart for performance, rather than the weirder abstractions in graphql-js. As said, graphql-js isn't an inspiration source for the GraphQL implementation and only for the shim. It adds weird utilities and sub-optimal shapes used across the ecosystem, that we're not looking to replicate outside the shim. graphql-query-rs generally has better principles"
10. (Maintainer, verbatim, 2026-11-27) "Also note that the handover doc should have a list of repo references to use (so none of the repos I mentioned get lost to answer questions later on when an agent executes this)"
11. (Maintainer decisions after grilling on the open questions, 2026-11-27, as relayed; recorded in the LLPs and in open-questions.md "Decided"):
    1. "Reference implementation" reflects the correctness goal only; gqqql is not aiming to be the official GraphQL Foundation implementation. License: MIT only. No third-party license notices needed for now (including copied graphql.web code).
    2. Track the GraphQL working draft, not only the September 2026 edition. Flag only large additions like `@defer`/`@stream`; smaller draft changes are on by default. Keep September 2026 as the published-edition reference too.
    3. graphql-tla is the shared conformance oracle; gaps found are upstreamed to it (external actions only with the maintainer's go-ahead later).
    4. Executor algorithm: graphql-breadth-js (confirmed).
    5. Principle (near the top goals): avoid unnecessary work per the performance goals, implemented cleanly. For example, error source references and locations are computed lazily when the error is materialised or reported, not eagerly at creation. Drop redundant features entirely, for example graphql-js "did you mean" suggestions.
    6. Data model: a graphql-query-rs-style monomorphic AST; plain error records, with `GraphQLError` only in the shim; batch-native resolvers plus per-object `(parent, args, context, field)`; `info` only via the shim.
    7. Shim: need not be 1:1; it only needs to slot into libraries using graphql-js today, providing the exports they need. Scope: yoga/envelop/apollo-server exports first, others added as tried; target graphql 17.1. AST exposure: lazy look-alike views only where it matters, no views where it doesn't; a full DocumentNode converter as a separate opt-in export. Omit unimplemented exports so imports fail at build time (no throwing stubs, no re-export). Shim priority lowered.
    8. Envelop is not a runtime concern for gqqql; it was inspiration for package structure only, otherwise relevant only for shim compatibility. No engine package, no hooks/orchestration. Context, result-processing, types and testing questions are shim-only concerns or dropped. Schema immutable; resolver wrapping only via the shim's graphql-js objects; no execute middleware.
    9. Verification: per-package `tla/` plus a private verification package. Gate: spec and code change together (in the same change), graphql-tla vectors run on every change, model checks scheduled/labelled. Always drop errors under already-nulled positions (#1184), no report option.
    10. Docs describe what a POC builds towards. No PR, contribution, other-agent or repo-process considerations yet; defer publishing/provenance, package naming (keep the `@gqqql/*` placeholder), CI gating details and governance to a later phase section.
    11. Tooling: Rollup shared config as gql.tada; ESM + CJS. LLP statuses Draft/Deferred added. Lint/format only if needed, then oxlint + oxfmt (not eslint/prettier). Node 22+ for development; no Node-only APIs in library code.
    12. Performance: during the POC, benchmark numbers are recorded as needed, not per commit, as long as gates look good and there is confidence each component achieves high performance; a dedicated runner later. Phase-level instrumentation only (no per-field hook). Copy graphql.web techniques, emit gqqql AST.
    13. Incremental: current draft format only, behind the defer/stream flag. `httpStatus` helper from the initial result; hosts decide.
    14. New deferred LLP: gqqql's own runner package ("our own version of graphql-yoga"), a middleware/GraphQL runner using gqqql packages directly for maximum performance. It starts after execution and response helpers work and is prioritised over the shim (the shim becomes a compatibility layer, less important). Core on Fetch API Request/Response, thin Node http adapters. Scope: GraphQL over HTTP (GET/POST, media types, status codes), parse/validation caches, incremental delivery behind its flag, phase-level instrumentation, subscriptions transport (SSE first, in graphql-sse's distinct connections mode; WebSocket with `graphql-transport-ws` later, deferred not dropped, per Q36 in item 12); no plugin system.
12. (Maintainer decisions on the remaining open questions, 2026-11-27, as relayed; recorded in the LLPs and in open-questions.md "Decided"):
    1. Q3: keep linn's no-external-URL rule in LLPs; cite `Spec §N` / `HTTP §N` via the `docs/support` indexes.
    2. Q36: runner subscriptions over SSE only first (graphql-sse distinct connections mode); WebSocket (`graphql-transport-ws`) later, not dropped.
    3. Q28: trust uses only a client- or store-provided id (e.g. sha256 of source text per the appendix draft); a fast AST hash only for internal cache keys if LLP 0013 shows it beats print-then-hash; no normalised-print hash.
    4. Q29: default caches key on the `Document` object (`WeakMap`) and never compute identity; identity-keyed caches only inside the opt-in slot.
    5. Q30: no normalised printing until a spec or RFC defines one.
    6. Q31: the slot lives in the runner and other hosts; gqqql exposes pre-parsed, pre-validated entry points; a `@gqqql/trusted-documents` package only if hosts need shared registration logic. The engine option is dropped.
    7. Q32: validate at registration and on schema change, skip per request; skipping on trust alone is rejected.
    8. Q33: a wide (64-bit or more) AST hash with accepted collision risk and no structural-equality confirmation. It is a cache key only, never a trust decision; a collision means a wrong cache hit, a risk the maintainer accepts.
13. (Maintainer approval of the audit fixes, 2026-11-27, as relayed): point from the requirements' tie-breakers to the Q33 exception; drop the option to skip AST positions; the root does not copy gql.tada's `overrides` (gql.tada inspires everything except the root, which follows linn); state the graphql-tla rule outright in LLP 0012 and name a runner test against urql's `fetchSource`; keep this brief current.
14. (Maintainer, verbatim, 2026-11-27, recorded as Q38) "The AST positions are actually not needed to be carried. They're only relevant for the parsers. If the parsers fail, they already have state to key up positions. They don't even have to count lines as they can work out lines later. Errors outside the parser don't have to reference source, so they can use schema coordinates (https://github.com/graphql/graphql-wg/blob/main/rfcs/SchemaCoordinates.md)"
    - (Relayed) Schema coordinates are adopted regardless of their status; status is noted only as a fact. (They are Spec §2.14 in both the working draft and the September 2026 edition.)
15. (Maintainer decisions on the questions Q38 raised, 2026-11-27, as relayed):
    1. Q37: the shim's opt-in `DocumentNode` converter omits `loc` (graphql-js `noLocation` shape); re-parse to fill it only when a tested consumer needs it.
    2. Q39: the schema coordinate goes in `extensions.coordinate` only; RFC #1200 is ignored entirely (no experimental top-level `coordinate`).
    3. Q40: keep `--strict` and allow exactly the two location check ids (`errorLocationsPresent`, `errorLocationsAccurate`); any other SHOULD failure fails the gate.

Standing tooling rules: pnpm only (never npm or npx; use `pnpm dlx` for one-off tools); never set `nodeLinker`/`node-linker=hoisted`, keep pnpm's default isolated linker.
