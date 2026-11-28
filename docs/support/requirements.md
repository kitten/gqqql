# gqqql: requirements and guidance

Status: planning snapshot, 2026-11-27. Audience: the agent (or person) that
sets up and implements the gqqql repository. Every reference link is here;
the LLPs in `llp/` hold the durable decisions and point back to this file
for evidence. Original wording: [brief.md](brief.md).

## Final goal

The final goal of gqqql is a fully spec-compliant GraphQL implementation,
written in TypeScript, that can replace graphql-js. "Reference
implementation" describes the correctness goal only. gqqql does not aim to
become the GraphQL Foundation's official reference implementation. This
document describes what a proof of concept builds towards. License: MIT
only. No third-party license notices are needed for now, including for code
copied from graphql.web.

The normative source of truth is the GraphQL specification. gqqql tracks the
working draft, https://spec.graphql.org/draft/, and keeps the September 2026
edition, https://spec.graphql.org/September2026/, as the published-edition
reference.

- Small changes merged into the draft are on by default.
- Large additions such as `@defer`/`@stream` sit behind a flag.
- Proposals that are not in the draft are opt-in and experimental
  ([rfcs.md](rfcs.md#policy)).

Section links are indexed in [spec-sections.md](spec-sections.md). It also
lists how the draft differs from the edition; on 2026-11-27 the section
numbering is identical. LLPs cite sections as `Spec §N.N`. Conformance
criteria trace to spec sections (see [Conformance criteria](#conformance-criteria)).

## Top goals and tie-breakers

The two top goals of gqqql are correctness and high performance, both in
service of the final goal of a fully spec-compliant implementation.

Use them as the tie-breakers for every design decision:

1. Correctness first. A faster design that can produce a response, a
   validation result or a coercion result the spec does not allow is rejected.
2. High performance second. Between designs that are equally correct, choose
   the faster one, measured as described in [Benchmarks](#benchmarks).
3. Everything else after both: ergonomics, bundle size, implementation
   effort. Similarity to graphql-js is not a criterion outside the shim.

When a decision is made with these tie-breakers, record which one decided it
in the governing LLP.

Two decisions by the maintainer depart from tie-breaker 1 on purpose. Each is
limited in scope and recorded in its LLP:

- Q33, inside the opt-in trusted-documents slot only: a wide AST hash is
  used as a cache key without an equality check, and a collision (a wrong
  cache hit) is an accepted risk ([LLP 0015](../../llp/0015-trusted-documents.guide.md),
  "Decisions"). The default path never computes that hash.
- Q38, error positions: outside parser errors, response errors carry no
  `locations`. That is a SHOULD in Spec §7.1.6, so it is a conscious
  departure from full compliance at SHOULD level (see
  [Error positions and schema coordinates](#error-positions-and-schema-coordinates)).

## Avoid unnecessary work

The performance goal means gqqql does no work a request does not need, and
does it cleanly rather than through special cases. Two rules follow:

- **Compute lazily.** Derived data is computed when it is used, not when its
  owner is created. For example, a parser error's line and column are
  computed from its offset only when the error is reported, not when it is
  created; the AST carries no positions at all (Q38).
- **Drop redundant features entirely.** If a feature does not serve
  correctness or the consumers gqqql targets, it is removed, not made
  optional. For example, graphql-js's "did you mean" suggestions are not
  implemented.

Audit of the plans against these rules (LLP 0005, "Unnecessary work"):

| Work | Decision |
|---|---|
| Parser error line/column, message text with printed values | Lazy: only when an error is reported |
| "Did you mean" suggestions in validation errors | Dropped |
| Stack traces on errors | None: error records are plain data. A thrown resolver error is kept as the cause. |
| Response paths | Built only for errors or when a resolver asks |
| `info` objects per field | None natively; the shim builds them lazily |
| AST `Location`/`Token`/`Source` objects and node positions | Dropped; the AST carries no positions (Q38) |
| `locations` on validation and execution errors | Dropped; schema coordinates instead (Q38) |
| Schema validation | Once per schema, not per request |
| Validation, plans | Once per (schema, document), cached by the runner or the host |
| Field plans for abstract types | Lazily per resolved concrete type |
| Errors under already-nulled positions | Dropped, never collected (RFC #1184) |
| Shim conversions to graphql-js shapes | Only where a consumer needs them, as lazy views; the full converter is opt-in |
| graphql-js deprecated positional APIs | Dropped |
| Dev-only diagnostics | Behind `process.env.NODE_ENV !== 'production'` |
| Per-field instrumentation hooks | Dropped; phase-level only |

## Error positions and schema coordinates

Decided 2026-11-27 (Q38). The maintainer's words: "The AST positions are
actually not needed to be carried. They're only relevant for the parsers. If
the parsers fail, they already have state to key up positions. They don't
even have to count lines as they can work out lines later. Errors outside the
parser don't have to reference source, so they can use schema coordinates
(https://github.com/graphql/graphql-wg/blob/main/rfcs/SchemaCoordinates.md)"

What the spec says (Spec §7.1.6, "Error Result Format"; same text in the
working draft and the September 2026 edition, checked 2026-11-27):

- Every error must contain `message`.
- "If an error can be associated to a particular point in the requested
  GraphQL document, it should contain an entry with the key `locations`",
  each a `line` and `column` from 1. This is a SHOULD.
- An error associated with a field in the result must contain `path` (a
  MUST).
- Services should not add entries other than `message`, `locations`, `path`
  and `extensions`; `extensions` is free for implementers.

What gqqql does:

- The AST carries no positions. The parser keeps its cursor offset in its own
  state; a syntax error records that offset, and line and column are
  computed from the source only when the error is reported, without counting
  lines during the parse. Parser errors therefore keep `locations`.
- Validation and execution errors carry no `locations`. They name the schema
  element involved by its schema coordinate (Spec §2.14, for example
  `Human.name` or `Query.search(term:)`). Execution errors keep `path`,
  which is a MUST.
- Some errors have no schema element: document-only validation errors
  (unknown fragment, undefined variable, duplicate operation name) and
  errors at meta-fields such as `__typename`, which §2.14 says are not schema
  elements. Those carry only `message` (and `path` where it applies).
- Schema coordinates are adopted as a feature in their own right, whatever
  the status of related proposals. They are in the spec since September 2025
  (Spec §2.14, grammar in Appendix C.5). In the response the coordinate goes
  in `extensions.coordinate` only, which Spec §7.1.6 leaves free for
  implementers (Q39). There is no top-level coordinate entry, not even as an
  experimental option.
- This is a conscious, limited departure at SHOULD level from Spec §7.1.6,
  approved by the maintainer. It is the one known gap against "fully
  spec-compliant" outside opt-in slots. graphql-tla's execution area checks
  these SHOULDs (`errorLocationsPresent`, `errorLocationsAccurate`), which
  fail under `--strict`. The gate keeps `--strict` and allows exactly those
  two check ids; any other SHOULD failure fails the gate (Q40).
- The shim (LLP 0011) builds `GraphQLError.locations` only for parser
  errors. Views and the opt-in `DocumentNode` converter omit `loc`
  (graphql-js's `noLocation` shape); re-parsing to fill `loc` is added only
  when a tested consumer needs it (Q37).

## graphql-query-rs principles, not graphql-js shapes

It is vital that gqqql takes graphql-query-rs's principles to heart for
performance, rather than graphql-js's abstractions. graphql-js is not an
inspiration source for the GraphQL implementation; it is one only for the
`graphql-js` shim. graphql-js adds utilities and sub-optimal shapes that are
used across the ecosystem, and gqqql does not replicate them outside the shim.
graphql-query-rs generally has better principles, and gqqql's internal shapes
follow them ([references/graphql-query.md](references/graphql-query.md)).

Every internal package designs its data from the spec and graphql-query-rs.
Only `@gqqql/graphql-js` exposes graphql-js shapes, and it converts at its
boundary.

| Concern | Inside gqqql (graphql-query-rs principle) | Only in the shim (graphql-js shape) |
|---|---|---|
| AST | Monomorphic plain nodes with a small numeric kind tag. Names are plain strings. Child lists are always present (shared frozen empty arrays). No positions: only the parser tracks them, in its own state, for its own errors. Derived data lives in per-document caches. | `NameNode` wrappers, string `Kind`, optional child arrays, `Location`/`Token`/`Source` objects |
| Visitor | Enter/leave return control flow only (`Next`/`Skip`/`Break`); composed visitors; a separate folder for transforms | `visit` with replacement return values, `BREAK`, `visitInParallel`, `visitWithTypeInfo` |
| Type information during a walk | Schema pointer (`SchemaReference`) | `TypeInfo` |
| Schema | Immutable, name-keyed type metadata with `TypeRef` chains and separate input and output unions, built once | `GraphQLSchema` and `GraphQLObjectType`-style classes, thunks, `instanceof` guards |
| Errors | Plain error records collected in a context and returned as data (validation, coercion). Field errors are recorded at their path. Errors outside the parser name schema elements by schema coordinate (Spec §2.14), not by source location. Response errors follow Spec §7.1.6 apart from the Q38 departure. | `GraphQLError` class, `locatedError`, `formatError` |
| Values | Spec algorithms (`CoerceVariableValues`, `CoerceArgumentValues`, input and result coercion) returning results, not throwing | `valueFromAST`, `astFromValue`, `coerceInputValue` utilities |
| Execution | Field plans, breadth-first records, batch resolvers as the native API | `GraphQLResolveInfo`, `(source, args, context, info)` resolvers, `ExecutionArgs` |
| Utilities | Only what a phase package needs | `buildClientSchema`, `getOperationAST`, `typeFromAST`, `separateOperations`, `concatAST`, `stripIgnoredCharacters`, `getIntrospectionQuery`, and the rest of [compat-surface.md](compat-surface.md) |

The shim exposes graphql-js shapes only where its consumers need them,
through lazy look-alike views. A full `DocumentNode` converter is a separate,
opt-in export. Whatever conversion remains costs time and allocation; it is a
listed risk and a benchmark workload (see [Risks](#risks), [Benchmarks](#benchmarks)).

## Correctness sources

Correctness comes from the spec, graphql-tla and the other inputs listed in
this document, never from graphql-js. graphql-tla is the shared conformance
oracle. Gaps or disagreements gqqql finds are upstreamed to graphql-tla
rather than worked around locally. Opening issues or pull requests upstream
is an external action and waits for the maintainer's go-ahead.

### graphql-tla

graphql-tla (https://github.com/JoviDeCroock/graphql-tla) is used to verify
correctness of what gqqql implements. gqqql sets up its own TLA+ verification
structure in which code and TLA+ specs are edited in parallel, as graphql-tla
does, except for what graphql-tla already covers for verification: there gqqql
reuses and references graphql-tla and does not duplicate it.

Details, coverage, run commands and limits: [references/graphql-tla.md](references/graphql-tla.md).
Durable decisions: LLP 0004 (strategy) and LLP 0012 (plan).

What graphql-tla already covers (reuse through its kit and an adapter):
lexing and parsing (§2), schema coordinates (§2.14), type system validity and
extensions (§3), introspection (§4), every validation rule (§5), input
coercion, `GetOperation`, request errors and the subscription source stream
(§3.5, §3.9–§3.12, §6.1–§6.2, §7.1), execution responses for 27 fixtures
under every schedule (§6, §7), and scenario models of mutations,
subscriptions, `@defer` and `@stream`.

What gqqql must specify itself (graphql-tla does not model it, or it is
specific to gqqql's algorithms): the breadth-first execution schedule and its
batching and lazy queues, as a model that refines graphql-tla's
`GraphQLResponse.tla`; cancellation and abort; incremental delivery beyond
graphql-tla's single `@defer` and `@stream` operations; overlapping
subscription event executions; building schema data from SDL; and the
equivalence of the composed single-pass validator with independent rule
results.

### graphql-query-rs

graphql-query-rs (https://github.com/StellateHQ/graphql-query) was originally
authored by Phil Pluckthun. It has structures and principles that are much
faster and more ergonomic, for example the schema and validation pointers,
and gqqql follows them. Its general structure, together with envelop's,
informs gqqql's sub-package split, but as TypeScript utility packages.

Notes with file links: [references/graphql-query.md](references/graphql-query.md).

### graphql-js boundary

- The `graphql-js` shim package exists only to work with libraries that
  expect graphql-js (graphql-yoga, apollo-server, graphql-tools, envelop
  plugins and similar).
- Do not consult graphql-js for anything else: not for design, not for
  algorithms, not as a correctness oracle and not as a source of tests.
- graphql-js may be read only to determine the shim's compatibility surface:
  export names, call signatures, TypeScript types, class identity and observable
  object shapes that consumers depend on ([compat-surface.md](compat-surface.md)).
- Do not port graphql-js's test suite. Tests come from the spec text, from
  graphql-tla's vectors and fixtures, and from gqqql's own cases written from
  the spec.
- When graphql-js and the spec disagree, follow the spec. graphql-tla lists
  known disagreements (README "What graphql-js does").
- Caveat to keep in mind: graphql-tla's own references were checked
  differentially against graphql-js only (its `docs/spec-comparison.md#trust`).
  Where gqqql's reading of the spec differs from a graphql-tla verdict, record
  the reading in the governing LLP and prepare an upstream report for
  graphql-tla, sent once the maintainer agrees. Do not quietly match or
  ignore the verdict.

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

## Inputs and what to take from each

The complete list of repositories, with pinned commits and roles, is in
[Repository references](#repository-references). Each row links to a reference note with files, functions and limits. Read
the note before the corresponding plan LLP.

| Input | Link | Take | Note |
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

## Requirements

### R1. Repository and tooling

- R1.1 pnpm monorepo. Use pnpm only: never npm or npx; use `pnpm dlx` for
  one-off tools and `pnpm exec` for installed binaries.
- R1.2 Never set `nodeLinker`/`node-linker=hoisted`. Keep pnpm's default
  isolated linker. Packages must declare every dependency they import.
- R1.3 The root setup mirrors linn: `AGENTS.md`, `llp/`, an LLP map, a
  reference checker, and plain-text rules (LLP 0001).
- R1.4 Per-package setup (build, tsconfig, `exports`) follows gql.tada
  ([references/gql-tada.md](references/gql-tada.md)). The build is Rollup with
  one shared config, as in gql.tada, and emits ESM and CJS. Lint and format
  tooling is added only if needed, and then it is oxlint and oxfmt, not
  eslint or prettier.
- R1.5 vitest is the tool for unit tests, TypeScript type tests
  (`expectTypeOf`, `*.test-d.ts`) and benchmarks (`vitest bench`).
- R1.6 Supporting material that is not suitable for an LLP goes in
  `docs/support/` ([README.md](README.md)).
- R1.7 No secrets in the repository. Publishing, CI and repository process
  are deferred to the [Later phase](#later-phase).
- R1.8 Node 22 or newer for development. Library code uses no Node-only APIs
  (the runner's Node adapters are the exception, LLP 0016).
- R1.9 License: MIT only. No third-party license notices for now.

### R2. Packages

- R2.1 One package per concern, usable alone, informed by both envelop and
  graphql-query-rs (LLP 0003 has the list, graph and justification).
- R2.2 Packages: `ast`, `errors`, `query-parser`, `schema-parser`, `printer`,
  `visitor`, `schema`, `validation`, `values`, `execution`, `response`,
  later `runner` (LLP 0016, before the shim), `graphql-js` (shim, a
  compatibility layer of lower priority), and the optional `jit`. Scope placeholder
  `@gqqql/`.
- R2.3 Lower packages never import higher ones; the graph is acyclic and
  checked by `check:graph`.
- R2.4 No package except `graphql-js` (shim) and private benchmark packages
  depends on `graphql` in any form.

### R3. Query parser (LLP 0006)

- R3.1 Start from graphql.web's parser (copy its techniques; no license notice needed for now), extend to
  the working draft's grammar for executable documents (Spec §2, Appendix C).
- R3.2 Precise syntax errors: the parser records the offset from its own
  state, and line and column (Spec §2.1) are computed only when the error is
  reported. The AST carries no positions (Q38).
- R3.3 Entry points for executable documents, values, types and schema
  coordinates (Spec §2.14). They return
  gqqql's AST ([graphql-query-rs principles](#graphql-query-rs-principles-not-graphql-js-shapes)),
  not graphql-js `DocumentNode`s. The parser keeps graphql.web's techniques
  but builds gqqql's node shapes.
- R3.4 Pass graphql-tla's `parse` area, including lone-surrogate and
  `\u{…}` vectors.

### R4. Schema parser and schema (LLP 0007)

- R4.1 Separate parser for type system documents and type system extension
  documents (Spec §3, §3.1); reuse the query parser's shared productions.
- R4.2 Schema model after graphql-query-rs: name-keyed type map, `TypeRef`
  chains, distinct input/output type unions, possible-type sets precomputed,
  definition order preserved (Spec §3, RFC #1063 room).
- R4.3 A schema pointer (graphql-query-rs `SchemaReference`) used by
  validation and execution planning.
- R4.4 Build from SDL, from programmatic config, and from introspection
  results. Apply extensions in document order (Spec §3.1).
- R4.5 Schema validation rules for Spec §3, as independent rule data.
- R4.6 Introspection types and data (Spec §4); printing a schema as SDL.
- R4.7 Pass graphql-tla's `schema`, `introspect` and `coordinate` areas.

### R5. Validation (LLP 0008)

- R5.1 Every rule in Spec §5, each an independent visitor with its own state.
- R5.2 Rules compose into one traversal with per-rule skip/break
  (graphql-query-rs `ComposedVisitor`, `VisitFlow`).
- R5.3 Rules use the schema pointer, not a shared mutable type-info object
  queried by every rule.
- R5.4 Errors accumulate in a context; a `maxErrors` limit stops early.
  Messages carry no "did you mean" suggestions.
- R5.5 Pass graphql-tla's `validate` area with zero non-`unspecified` failures.
- R5.6 Validation errors carry the schema coordinate of the element involved
  where there is one (Spec §2.14), serialised as `extensions.coordinate`
  (Q39), and no `locations` (Q38).

### R6. Values and execution (LLP 0009)

- R6.1 Input coercion as spec-shaped functions: `CoerceVariableValues` (Spec
  §6.1.2), `CoerceArgumentValues` (Spec §6.4.1), scalars (Spec §3.5), enums
  (§3.9), input objects and OneOf (§3.10, §3.10.1), lists (§3.11), non-null
  (§3.12).
- R6.2 The executor algorithm is graphql-breadth-js's (confirmed): plan once per operation,
  execute breadth-first per selection per level, batch lazy work, build paths
  lazily.
- R6.3 Batch resolvers (breadth-native, per field plan) are the native API.
  gqqql's own per-object resolver form receives the field plan, not a
  graphql-js `GraphQLResolveInfo`. graphql-js-style `(source, args, context,
  info)` resolvers and `info` objects are built only by the shim.
- R6.4 Serial execution of mutation root fields (Spec §6.2.2, §6.3.4).
- R6.5 Subscriptions (Spec §6.2.3), including cancellation (§6.2.3.3).
- R6.6 Error handling and null propagation (Spec §6.4.4, §7.1.4–§7.1.6).
  Errors under an already-nulled position are always dropped (RFC #1184);
  there is no option to report them. Execution errors carry `path` and the
  field's schema coordinate (Spec §2.14) in `extensions.coordinate` (Q39),
  not `locations` (Q38).
- R6.7 Response map ordering (Spec §7.2.2).
- R6.8 Pass graphql-tla's `coerce` and `execution` areas with `--strict`.
- R6.9 A model of the breadth schedule refines graphql-tla's
  `GraphQLResponse.tla` (LLP 0012).
- R6.10 The schema is immutable. Resolver wrapping happens only through the
  shim's graphql-js objects; `execute` has no middleware option.
- R6.11 Instrumentation is phase-level only (parse, validate, plan, execute,
  serialise); there is no per-field hook.

### R7. Incremental delivery (LLP 0010)

- R7.1 `@defer`/`@stream` per RFC #1110, off by default, opt-in per request.
  This large addition stays flagged; with it off, behaviour is exactly the
  tracked working draft.
- R7.2 Payload format: the current draft format only, behind the flag;
  initial result, then `pending`, `incremental`,
  `completed`, `hasNext`, as consumed by urql's `fetchSource.ts` and
  `mergeResultPatch`.
- R7.3 `@gqqql/response` encodes single results as
  `application/graphql-response+json` (HTTP §3.1, §5.1) and offers a helper
  mapping a result to its HTTP status code (HTTP §5.4: 200 without errors,
  294 with `data` and `errors`, 4xx for request errors with 400/422 by cause).
  `multipart/mixed` and `text/event-stream` encoders, framed as urql parses
  them, are experimental: the GraphQL over HTTP draft does not define them
  (HTTP §6.3) and they follow separate RFC documents.
- R7.4 Keep every property graphql-tla's `defer.ts`/`stream.ts` state; add
  gqqql models for the general case.
- R7.5 GET/POST request handling (HTTP §4.3, §4.4), including "no mutations
  over GET", lives in gqqql's runner (LLP 0016). Other hosts do it themselves
  with the same helpers (operation type lookup before execution, `httpStatus`).
- R7.6 `httpStatus` is computed from the initial result; hosts decide the
  rest.

### R8. graphql-js shim (LLP 0011)

- R8.1 Purpose limited to libraries that expect graphql-js ([graphql-js boundary](#graphql-js-boundary)).
  The shim need not be 1:1 with graphql-js. It only needs to slot into
  libraries that use graphql-js today, providing the exports they need. Its
  priority is below the runner (LLP 0016): it is a compatibility layer.
- R8.2 Scope: the exports graphql-yoga, envelop and apollo-server use first;
  other consumers' exports are added as they are tried
  ([compat-surface.md](compat-surface.md)). Target graphql 17.1. Keep
  graphql's directory layout only for deep imports those consumers use
  (graphql-web-lite technique). Unimplemented exports are omitted, so an
  import of one fails at build time. There are no throwing stubs and no
  re-exports from a real `graphql`.
- R8.3 A maintained differences table, like graphql-web-lite's.
- R8.4 Install by override: `overrides: { graphql: 'npm:@gqqql/graphql-js@…' }`
  in `pnpm-workspace.yaml` or the consumer's equivalent.
- R8.5 The packed shim passes the end-to-end consumer server gate in LLP 0011
  and LLP 0013. Consumer unit suites are diagnostic evidence.
- R8.6 The shim exposes graphql-js shapes only where its consumers need them,
  as lazy look-alike views over gqqql data. Examples are schema classes over
  the gqqql schema, `GraphQLError` over error records, `info` over field
  plans, and AST views where a consumer reads documents. Where a consumer
  does not look, there is no view. A full gqqql-AST-to-`DocumentNode`
  converter is a separate, opt-in export. Conversion cost is a benchmark
  workload. No graphql-js shape leaks into another package.

### R9. Optional JIT (LLP 0014)

- R9.1 Separate package, never imported by default; identical results on the
  graphql-tla kit. LLP 0014 records the rejection of the projection and
  completion prototype against the optimised interpreter.

### R10. Verification (LLP 0004, LLP 0012)

- R10.1 graphql-tla's vectors run on every change for every area gqqql
  answers (`pnpm run verify:kit`); reports are committed as the conformance
  record.
- R10.2 gqqql's own TLA+ specs live in per-package `tla/` directories beside
  the code they model, with a private `verification/` package for the
  adapter and runner. A spec and the code it models change together, in the
  same change. Full model checks run on a schedule or on request
  (labelled), not on every change.
- R10.3 Every property is caught by at least one mutant (graphql-tla rule).
- R10.4 Generated TLA+ files are committed and never hand-edited.

### R11. Trusted documents and document identity (LLP 0015)

An optional slot. Nothing in R1–R10 depends on it.

- R11.1 Trusted documents (persisted or allowlisted operations) are an
  opt-in slot, like graphql-jit in envelop/yoga, never on the default path.
- R11.2 Trust uses only the identifier the store or client supplies.
  Internal cache keys may use a hash of at least 64 bits derived directly
  from the AST, skipping printing, if LLP 0013 shows it beats print-then-hash.
  A collision is an accepted wrong-cache-hit risk (LLP 0015). There is no
  normalised printing until a spec or RFC defines one (none exists, verified
  2026-11-27).
- R11.3 Registered documents are parsed, validated and planned once, and
  re-validated when the schema changes; per-request validation is skipped.
  Skipping on trust alone is rejected.
- R11.4 Default caches key on the `Document` object and never compute an
  identity. Identity-keyed caches exist only inside the slot.
- R11.5 The runner exposes the slot through `createRunner({ trustedDocuments })`.
  Configured runners accept only registered `documentId` values and reject
  query text and unknown IDs. Registrations with `sha256:` IDs verify the
  exact UTF-8 source before serving. Omitting the option preserves ordinary
  request handling. Other hosts can implement their own slot. A
  `@gqqql/trusted-documents` package is added only if hosts need shared
  registration logic.

### R12. gqqql runner (LLP 0016)

- R12.1 `@gqqql/runner` (placeholder name) is gqqql's own GraphQL runner and
  middleware, using gqqql's packages directly for maximum performance. It
  starts after execution and the response helpers work, and is prioritised
  over the shim.
- R12.2 Its core is built on Fetch API `Request`/`Response`, with thin
  adapters for Node's `http`.
- R12.3 Scope: GraphQL over HTTP (GET/POST, media types, status codes), parse
  and validation caches, incremental delivery behind its flag, phase-level
  instrumentation, and subscriptions over SSE first (graphql-sse distinct
  connections mode). The separate WebSocket adapter implements
  `graphql-transport-ws`, with its proposed API open for Phil (Q41).
  No plugin system.

## Conformance criteria

gqqql is fully spec-compliant when every row passes. "Kit" means graphql-tla's
conformance kit at the pinned version, run with gqqql's adapter.

| Spec | Requirement | Evidence |
|---|---|---|
| §2 Language, Appendix C | Accept exactly the executable and type system grammars | Kit `parse` (incl. `parse-sdl`) zero failures |
| §2.14 Schema Coordinates | Parse and resolve coordinates | Kit `coordinate` zero failures |
| §3 Type System, §3.1 Extensions | Accept exactly valid schemas; apply extensions in order | Kit `schema` (with `schema-extensions`) zero failures; gqqql SDL-to-schema spec |
| §3.5, §3.9–§3.12, §6.1.2, §6.4.1 | Input coercion | Kit `coerce` zero failures |
| §4 Introspection | Introspection result for any schema | Kit `introspect` zero failures |
| §5 Validation | Every rule, no over-strictness | Kit `validate` zero failures except vectors marked `unspecified`, each with a recorded reading |
| §6 Execution, §7 Response | Only allowed responses, for every schedule | Kit `execution --strict` zero failures outside `errorLocationsPresent` and `errorLocationsAccurate` (Q40 waiver for Q38); breadth model refines `GraphQLResponse.tla` |
| §6.2.2, §6.3.4 | Serial mutations | Kit `RootFieldsAreSerial` |
| §6.2.3 Subscription | Source and response streams, unsubscribe | Kit subscription scenarios; gqqql overlapping-event model |
| §6.4.4, §7.1.4–§7.1.6 | Error placement and propagation | Kit execution checks |
| §7.2 Serialization | Ordered maps, JSON | gqqql unit tests from spec examples |
| Appendix A Conformance | MUST/SHOULD requirements | Spec examples as vitest cases, one file per section; `locations` in non-parser error examples are not compared (Q38) |
| Spec examples | Every example (153) and counter-example (65) in the published HTML, counted 2026-11-27 (`spec-example`, `spec-counter-example` classes; same counts in the working draft) | Extracted into vitest cases tagged with their section; counter-examples must be rejected |

SHOULD-level items (for example `nothingAfterCancel`, §6.2.3.2) are met too
unless an LLP records why not.

## Benchmarks

Durable strategy: LLP 0005. Summary:

- Tool: `vitest bench` (tinybench underneath) in a private `bench` workspace
  package, plus a separate memory/GC runner using `node --expose-gc`.
- Baselines: graphql-js 16 and 17, graphql-jit, graphql-breadth-js, and
  graphql.web for parsing. Baselines are compared for speed only; their output
  is never the expected result.
- Workloads per stage: parse (kitchen sink, introspection query, large
  real-world documents), validate (cold and cached schema), coerce
  (variables), execute (graphql-breadth-js's shapes: flat list, tree in list,
  lazy batched field, deep narrow tree; plus graphql-jit's
  `introspection`/`fewResolvers`/`manyResolvers`/`nestedArrays`), end-to-end
  through gqqql's runner, and through yoga with and without the shim; shim-boundary conversion (gqqql AST
  to `DocumentNode` and back, schema wrapping, error and `info` wrapping),
  cold and cached.
- Honest measurement: fixed Node version and hardware recorded per run;
  warm-up; report distribution (median, p75, p99) and run count; separate cold
  (first call, includes planning) from warm; separate sync and async resolver
  cases; report GC time and allocation alongside speed; check outputs are equal
  between runs before timing; never compare numbers from different machines;
  publish losing cases too (breadth loses on deep narrow trees in its own
  numbers); a performance change merges only with before/after numbers from
  the same machine.
- During the proof of concept, benchmark numbers are recorded when needed,
  not per commit. That holds as long as the correctness gates pass and each
  component is believed to reach high performance. Numbers are recorded when
  claiming a gain or choosing between designs. A dedicated benchmark runner
  comes later.

### Opt-in performance slots

Some performance features are slots the user opts into, never defaults:

- the optional JIT (LLP 0014, R9);
- trusted documents with document identity (LLP 0015, R11). Registered
  documents skip per-request parsing and validation; caches inside the slot
  may key on an AST-derived hash. There is no normalised print.

The setup plan and the plans for the parser, validation and execution
do not depend on either slot. Their benchmarks compare runs with the
slot off and on.

## Non-goals

- Client-side bundle-size minimisation (graphql.web covers clients).
- Routers, web frameworks and a plugin system. gqqql's runner (LLP 0016)
  serves the GraphQL endpoint only, conforming to the GraphQL over HTTP draft
  ([http-spec-sections.md](http-spec-sections.md)).
- Being the GraphQL Foundation's official reference implementation.
- A runtime engine, hooks or orchestration modelled on envelop.
- Federation and schema composition.
- Matching graphql-js behaviour where it differs from the spec.
- Code generation in the default execution path.
- Supporting graphql-js's deprecated positional-argument APIs beyond what the
  shim's targeted version exports.

## Risks

| Risk | Effect | Mitigation |
|---|---|---|
| graphql-tla's references were checked only against graphql-js | A shared misreading passes | Spec examples as tests; gaps recorded and upstreamed to graphql-tla (with the maintainer's go-ahead) |
| Bounded model checking (lists ≤ 2, fixed fixtures) | Proves nothing about all schemas | Property tests on generated schemas/documents; more fixtures upstream |
| Breadth execution slower on deep narrow queries | Regression for some users | Keep the breadth queue after singleton-level trials regressed wide requests (LLP 0009) |
| Per-object resolver adaptation costs breadth's gains | Shim users see little speedup | Measure; document batch resolvers as the fast path |
| Shim-boundary conversion (AST, schema, errors, `info`) costs time and allocation | Shim users lose part of the speedup | Lazy views only where consumers look; full converter opt-in; benchmark separately; gqqql's runner avoids the shim entirely |
| Tracking the working draft | Draft changes alter behaviour between editions | Small changes on by default with a note in `spec-sections.md`; large additions flagged |
| Shim class identity (`instanceof GraphQLError`, `isSchema`) | Mixed real/shim graphql breaks at runtime | Require override so only one `graphql` exists; detect and error on duplicates |
| graphql 16 vs 17 API differences | Consumers on 16 break | Target 17.1 (apollo-server peers `^17.1.0`, Q5); a graphql 16 profile is not planned and would need a new question |
| Incremental delivery RFC changes | Rework | Behind opt-in; isolate payload building |
| GraphQL over HTTP is a working draft without editions | Status-code or media-type rules move | Cite with fetch date; regenerate `http-spec-sections.md`; keep the mapping in one function |
| tla-ts is at 0.0.10 | Tooling churn | Pin version; TLC fallback via `TLA_CHECKER` |
| Module-level parser state | Re-entrancy bugs | No callbacks during parse; test nested parse |
| Benchmark claims from upstream READMEs | Wrong expectations | Reproduce on our machine before citing |

## Open questions

None are open as of 2026-11-27. Decided questions are listed in
[open-questions.md](open-questions.md).

## Plans

The LLP map is `packages/README.md`. Order:

1. LLP 0001, project setup (first).
2. 0006 query parser, 0007 schema, 0008 validation, 0009 execution, 0010
   incremental delivery.
3. 0016 gqqql runner (deferred; starts once 0009's execution and response
   helpers work).
4. 0011 graphql-js shim (compatibility layer, after the runner).
5. 0015 trusted documents and document identity. LLP 0014 records the
   optional JIT decision after the interpreter performance passes.

Alongside: 0012 TLA+ verification runs with each of 0006–0010, and 0013
benchmark harness starts with 0006.

## Later phase

Deferred until the proof of concept stands. Nothing here blocks the plans
above:

- publishing, release tooling (changesets) and provenance (gql.tada's notes
  are the starting point);
- final package and scope names (`@gqqql/*` stays the placeholder);
- CI workflows and gating details (required checks, labels for model checks,
  benchmark runner);
- contribution process, pull request rules and governance.
