# Open questions for the maintainer

A new question gets the next free number (Q42 onwards), a proposed default
and the LLP it affects. When one is decided, record the decision in the named
LLP and move the entry to the table below.

| # | Open question and recommendation | LLP |
|---|---|---|
| Q41 | Confirm the proposed `@gqqql/runner/websocket` and `createWebSocketHandler(options)` API. Keep the protocol adapter in a separate entry with upgrade handling owned by the host. Reviewer alternative for the factory: `createWebSocketRunner`, because it builds a runner and returns a socket attach function. | LLP 0016 |

## Decided on 2026-11-27

Recorded in the governing documents; listed here only so that old references
to these numbers resolve.

| # | Decision | Recorded in |
|---|---|---|
| Q1 | Keep the `@gqqql/*` placeholder; naming is a later-phase item | LLP 0003, requirements "Later phase" |
| Q2 | LLP statuses `Draft` and `Deferred` added | LLP 0002 |
| Q3 | Keep linn's no-external-URL rule in LLPs; cite `Spec §N` / `HTTP §N` via the `docs/support` indexes | LLP 0002 |
| Q4 | graphql-query-rs-style monomorphic AST | LLP 0003 "AST shape" |
| Q5 | Shim targets graphql 17.1 | LLP 0011 |
| Q6 | Unimplemented shim exports are omitted (build-time failure) | LLP 0011 |
| Q7, Q10 | Rollup with a shared config as in gql.tada; ESM + CJS | LLP 0001 |
| Q8 | Lint/format only if needed, then oxlint + oxfmt | LLP 0001 |
| Q9 | Node 22+ for development; no Node-only APIs in library code | LLP 0001 |
| Q11 | Publishing and provenance deferred to the later phase | requirements "Later phase" |
| Q12 | Copy graphql.web's techniques, emit gqqql AST, no license notice for now | LLP 0006 |
| Q13 | Batch-native resolvers plus per-object `(parent, args, context, field)`; `info` only via the shim | LLP 0009 |
| Q14 | Always drop errors under already-nulled positions (#1184), no option | LLP 0009 |
| Q15 | Current draft incremental format only, behind the flag | LLP 0010 |
| Q16, Q22 | No engine package, no hooks or orchestration | LLP 0003 |
| Q17 | Per-package `tla/` plus private `verification/` | LLP 0004 |
| Q18 | Benchmark numbers recorded as needed during the POC; dedicated runner later | LLP 0005 |
| Q19 | MIT only | LLP 0000, LLP 0001 |
| Q20 | `httpStatus` from the initial result; hosts decide | LLP 0010 |
| Q21 | No context package; runner option or host | LLP 0003, LLP 0016 |
| Q23 | Schema immutable; resolver wrapping only via the shim's graphql-js objects; no `execute` middleware | LLP 0007, LLP 0011 |
| Q24 | Envelop result contract met by the shim (`GraphQLError` in shim results) | LLP 0011 |
| Q25 | Phase-level instrumentation only | LLP 0005 |
| Q26 | No separate types package | LLP 0003 |
| Q27 | No public testing package; private helpers only | LLP 0003 |
| Q34 | Lazy look-alike views where needed; full converter opt-in | LLP 0011 |
| Q28 | Trust uses only a client- or store-provided id (e.g. `sha256:` of source text); fast AST hash only for internal cache keys if LLP 0013 shows it beats print-then-hash; no normalised-print hash | LLP 0015 |
| Q29 | Default caches key on the `Document` object (`WeakMap`) and never compute identity; identity-keyed caches only inside the opt-in slot | LLP 0015, LLP 0016 |
| Q30 | No normalised printing until a spec or RFC defines one | LLP 0015 |
| Q31 | Slot lives in the runner and other hosts; gqqql exposes pre-parsed, pre-validated entry points; `@gqqql/trusted-documents` only if hosts need shared registration logic; engine option dropped | LLP 0015 |
| Q32 | Validate at registration and on schema change, skip per request; skip on trust alone rejected | LLP 0015 |
| Q33 | AST hash of 64 bits or more, no structural-equality check; cache key only, a collision is an accepted wrong-cache-hit risk | LLP 0015 |
| Q35 | Plain error records; `GraphQLError` only in the shim | LLP 0003 "Error records" |
| Q36 | Runner subscriptions: SSE first (graphql-sse distinct connections mode); WebSocket (`graphql-transport-ws`) later, not dropped | LLP 0016, [transport notes](references/subscription-transports.md) |
| Q37 | The shim's views and opt-in `DocumentNode` converter omit `loc` (graphql-js's `noLocation` shape); re-parse to fill `loc` only when a tested consumer needs it | LLP 0011 |
| Q38 | The AST carries no positions; parser errors record the offset from parser state and compute line/column only when reported; validation and execution errors use schema coordinates (Spec §2.14), not `locations`. A conscious, SHOULD-level departure from Spec §7.1.6, approved by the maintainer | LLP 0000, LLP 0003, LLP 0006, LLP 0008, LLP 0009, LLP 0011, requirements "Error positions and schema coordinates" |
| Q39 | Schema coordinates are serialised in `extensions.coordinate` only; RFC #1200's top-level `coordinate` is not adopted, not even as an experimental option | LLP 0003, LLP 0008, LLP 0009, [rfcs.md](rfcs.md) |
| Q40 | Kit gate keeps `--strict` and allows exactly `errorLocationsPresent` and `errorLocationsAccurate` (the Q38 departure), decided from the report's `checks`; any other SHOULD failure fails the gate | LLP 0004, LLP 0012 |
