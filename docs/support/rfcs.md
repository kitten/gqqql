# GraphQL RFC snapshot

Taken 2026-11-27 from https://rfcs.graphql.org/rfcs/ (stages and last activity
as listed there). Normative baseline is the
[September 2026 edition](https://spec.graphql.org/September2026/); accepted
(RFC 3) changes up to that edition are already in it. graphql-tla's
`docs/spec-comparison.md` lists which accepted changes its references follow
(empty selection sets #1227, OneOf #825/#1211, directives on directive
definitions #1206, schema coordinates, default value coercion #793, full
Unicode #849, Operation Type Existence #955, #860, response positions #1183,
strict error paths #1073 and others).

PR links are `https://github.com/graphql/graphql-spec/pull/<n>`; named
documents are under `https://github.com/graphql/graphql-wg/tree/main/rfcs`.

## Schema coordinates (adopted)

gqqql adopts schema coordinates (decided 2026-11-27, Q38); their status is
recorded here as a fact, not as a condition. The RFC document
https://github.com/graphql/graphql-wg/blob/main/rfcs/SchemaCoordinates.md
(graphql-wg `2d4750a`) says it "has been merged
(https://github.com/graphql/graphql-spec/pull/794) and is now part of the
specification". It is Spec §2.14 "Schema Coordinates" (grammar in
Appendix C.5) in both the September 2026 edition and the working draft,
first released in September 2025 (per graphql-tla's `docs/kit/coordinate.md`).
gqqql uses coordinates in place of `locations` on validation and execution
errors, serialised as `extensions.coordinate` (Q39).

## Policy

- Decided 2026-11-27: gqqql tracks the working draft
  (https://spec.graphql.org/draft/). The September 2026 edition remains the
  published-edition reference.
- Changes merged into the draft are on by default when they are small
  (editorial changes, clarifications, validation and coercion fixes). Large
  additions, such as `@defer`/`@stream`, sit behind a flag even once merged.
- An RFC not yet merged into the draft (stage 2 or earlier) is implemented
  only behind an explicit, per-call option that defaults to off, and is
  labelled experimental in the API and docs. Turning it off must give exactly
  the tracked draft's behaviour.
- Design for the RFCs below so that adopting one later is additive: no AST,
  schema or executor shape should have to be broken to accept them.
- Track a stage change by updating this file and the governing LLP.

## Relevant RFCs and how the design accommodates them

| RFC | Stage | Affects | Design accommodation |
|---|---|---|---|
| [#1110](https://github.com/graphql/graphql-spec/pull/1110) Incremental Delivery (`@defer`/`@stream`) | 2 Draft | parser (directives only), validation, execution, response | Executor plans deferred/streamed work as first-class units; payload format `pending`/`incremental`/`completed`/`hasNext` (urql `mergeResultPatch` also reads the older `path`/`data`/`items` form). graphql-tla `Defer.tla`/`stream.ts` follow #1110 + graphql-js 17.1.0. See LLP 0010. |
| [#1184](https://github.com/graphql/graphql-spec/pull/1184) Sibling errors should not be added after propagation | 2 Draft (next stage) | execution errors | Error collector keyed by response position, with a "position already nulled" check, switchable. graphql-tla's executor has variants for reporting vs dropping such errors and accepts both today. |
| [#1163](https://github.com/graphql/graphql-spec/pull/1163) Error behaviours (`onError: "NULL"` etc.) | 1 Proposal | execution, request | Error propagation as a strategy value in the execution plan, not hard-coded. graphql-tla has a `noPropagation` fixture and `errorPropagation` in its protocol. |
| [#1081](https://github.com/graphql/graphql-spec/pull/1081) Fragment arguments / variables (also #1224, FragmentArguments) | 2 Draft | parser, AST, validation, execution | Parser option for fragment variable definitions and spread arguments; AST slots reserved; validation rules scoped per fragment. envelop has a `fragment-arguments` plugin that subclasses graphql-js's `Parser`, which is why the shim exposes a parser class. |
| [#1058](https://github.com/graphql/graphql-spec/pull/1058) List coercion algorithm | 2 Draft | coercion | Coercion written as spec-shaped algorithms in one module so a rewrite of the algorithm maps 1:1. |
| [#1179](https://github.com/graphql/graphql-spec/pull/1179) `CoerceInputValue()` | 1 Proposal | coercion | Same as above. |
| [#1063](https://github.com/graphql/graphql-spec/pull/1063) Type system ordering | 2 Draft | schema, introspection | Preserve definition order everywhere (arrays plus name index), never re-sort. |
| [#1177](https://github.com/graphql/graphql-spec/pull/1177) Meta-fields in ExecuteCollectedFields | 1 Proposal (next stage) | execution | `__typename`/`__schema`/`__type` resolved through the same field-plan path, not special-cased outside it. |
| [#1228](https://github.com/graphql/graphql-spec/pull/1228), [#1229](https://github.com/graphql/graphql-spec/pull/1229) Empty object/interface/union types | 1 Proposal | schema validation | Schema validation rules are individually toggleable data, so a relaxed rule set is a one-line change. |
| [#1059](https://github.com/graphql/graphql-spec/pull/1059) Strict and Legacy All Variable Usages Are Allowed | 1 Proposal | validation | Rule variants as separate rule implementations. |
| [#1231](https://github.com/graphql/graphql-spec/pull/1231) Schema valid with deprecated elements removed | 1 Proposal | schema validation | As #1228. |
| [#1208](https://github.com/graphql/graphql-spec/pull/1208) Service capabilities | 1 Proposal | introspection | Introspection built from a table of meta-types so new meta-fields are additive. |
| [#1127](https://github.com/graphql/graphql-spec/pull/1127) `sourceStream` errors yield `{ errors }` | 1 Proposal | subscriptions | Subscription stream mapping in one place. |
| [#509](https://github.com/graphql/graphql-spec/pull/509) Singular variables in list locations | 1 Proposal | validation | Rule variant. |
| [#950](https://github.com/graphql/graphql-spec/pull/950), [#939](https://github.com/graphql/graphql-spec/pull/939) Unions of interfaces/unions | 1 Proposal | schema, possible-types | Possible-type sets computed once at schema build, not per query; changing the relation is local. |
| [#997](https://github.com/graphql/graphql-spec/pull/997) `@deprecated` on objects | 1 Proposal | schema, introspection | Directive locations as data. |
| [#1230](https://github.com/graphql/graphql-spec/pull/1230) `__schema(includeDeprecated:)` | 0 Strawman (next stage) | introspection | As #1208. |
| [#1200](https://github.com/graphql/graphql-spec/pull/1200) Schema coordinate on errors | 0 Strawman (next stage); open, head `04e2431`, last updated 2025-11-14 | errors | Not adopted (Q39): gqqql puts coordinates in `extensions.coordinate` only and has no top-level `coordinate` entry, experimental or otherwise. |
| [#1065](https://github.com/graphql/graphql-spec/pull/1065) SemanticNonNull, [#1165](https://github.com/graphql/graphql-spec/pull/1165) `@noPropagate`, SemanticNullability, wg#1410, wg#1700, wg#1394 | 0 Strawman | type system, execution | Null propagation boundary decided by a function of the field plan, not by `isNonNullType` checks scattered through the executor. |
| [#1082](https://github.com/graphql/graphql-spec/pull/1082) String literal aliases | 0 Strawman | parser | Lexer token table kept small and explicit. |
| OptInFeatures, FeatureDiscovery | 0 Strawman | everything | Same experimental-option mechanism as above. |
| CompositeSchemas, [#1049](https://github.com/graphql/graphql-spec/pull/1049) SourceSchemaDocument/FullSchemaDocument, FullSchemas | 0 Strawman | schema-parser | Schema parser keeps directives and extensions as written, so composition layers can work on them. |
| Struct, AnnotationStructs, MetadataStructs | 0 Strawman | type system | No action; note only. |

Rejected and not to be implemented: Client Controlled Nullability (#895),
inputUnion (#395), and others listed as RFC X on the site.

## GraphQL over HTTP and related

Not in the core spec, but they define the wire formats the response package
serialises to (LLP 0010):

- GraphQL over HTTP, Current Working Draft: https://http-spec.graphql.org/draft/ (fetched 2026-11-27, HTTP 200). Section index and the rules gqqql relies on: [http-spec-sections.md](http-spec-sections.md). urql's `fetchSource.ts` cites the older address `graphql.github.io/graphql-over-http/draft/`. The draft covers media types (HTTP §3.1), GET/POST (HTTP §4.3, §4.4) and status codes (HTTP §5.4); it does not cover incremental delivery or subscriptions, so the two RFC documents below are separate, not part of the draft.
- Incremental Delivery over HTTP (multipart/mixed): https://github.com/graphql/graphql-over-http/blob/main/rfcs/IncrementalDelivery.md
- GraphQL over SSE: https://github.com/graphql/graphql-over-http/blob/main/rfcs/GraphQLOverSSE.md
- Defer/Stream payload format: https://github.com/graphql/graphql-wg/blob/main/rfcs/DeferStream.md
- Accepted HTTP RFCs on the site: http-215 (media type `application/graphql-response+json`, now HTTP §3.1), http-385 (`operationName=null` in GET), http-410 (405 for mutations over GET, now HTTP §4.3/§5.4), http-416 (RECOMMENDED to SHOULD).
