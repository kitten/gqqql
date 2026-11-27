# Incremental delivery and transports

Sources: [packages/core/src/internal/fetchSource.ts](https://github.com/urql-graphql/urql/blob/70626db68cd9bb04e7b3eced1fe7686b7df1f779/packages/core/src/internal/fetchSource.ts)
and [packages/core/src/utils/result.ts](https://github.com/urql-graphql/urql/blob/70626db68cd9bb04e7b3eced1fe7686b7df1f779/packages/core/src/utils/result.ts) at
`urql-graphql/urql@70626db`; graphql-tla `specs/defer.ts`, `specs/stream.ts`;
RFC links in [../rfcs.md](../rfcs.md). Role for gqqql: the response formats the
server side must produce so that clients like urql consume them.

The response integration test pins `@urql/core@6.0.3`. Its [build provenance](https://registry.npmjs.org/-/npm/v1/attestations/@urql%2fcore@6.0.3)
identifies commit `d510a9a110a39ac2c25cbaf6639c2278ced2f6de`.
`fetchSource.ts` and `result.ts` are byte-identical between that build's
source commit and `70626db`.

## What the client accepts (fetchSource.ts)

Content-type dispatch in `fetchOperation`:

| Content-Type | Parser | Framing |
|---|---|---|
| `multipart/mixed` | `parseMultipartMixed` | boundary from `boundary="…"` (default `-`), parts split on `\r\n--boundary`, preamble skipped, JSON body after `\r\n\r\n`; stops on `hasNext: false` |
| `text/event-stream` | `parseEventStream` | events split on `\n\n`, payload from `data: …`; stops on `hasNext: false`; synthesises `{ hasNext: false }` if the stream ends without it |
| other non-`text/*` | `parseJSON` | single JSON result |
| `text/*` | `parseMaybeJSON` | tries JSON, warns in dev |

Payload merging: `mergeResultPatch` accepts the current format
(`pending: [{id, path, …}]`, `incremental: [{id, subPath?, data | items, errors?, extensions?}]`,
`hasNext`) and the older one (`path` + `data`/`items` on the payload itself).
It does not read `completed`; errors in `completed[].errors` are therefore not
surfaced by this merge (read from the code, `UNVERIFIED` whether urql handles
them elsewhere). `fetchOperation` accumulates `pending` across
payloads. Multipart file uploads (jaydenseric spec) and GET for persisted
queries are request-side; batching is explicitly unsupported.

Referenced protocols (all returned HTTP 200 on 2026-11-27):

- GraphQL over HTTP, Current Working Draft: https://http-spec.graphql.org/draft/ (urql's comment cites the older `graphql.github.io/graphql-over-http/draft/` address). Index: [../http-spec-sections.md](../http-spec-sections.md)
- Incremental Delivery over HTTP: https://github.com/graphql/graphql-over-http/blob/main/rfcs/IncrementalDelivery.md
- GraphQL over SSE: https://github.com/graphql/graphql-over-http/blob/main/rfcs/GraphQLOverSSE.md (reference impl https://github.com/enisdenjo/graphql-sse)
- Defer/Stream payloads: https://github.com/graphql/graphql-wg/blob/main/rfcs/DeferStream.md, spec PR https://github.com/graphql/graphql-spec/pull/1110
- Multipart parsing reference: https://github.com/maraisr/meros
- Multipart request (uploads): https://github.com/jaydenseric/graphql-multipart-request-spec
- WebSocket subscriptions (not in fetchSource; used by yoga/apollo): https://github.com/enisdenjo/graphql-ws

## What the GraphQL over HTTP draft says

From https://http-spec.graphql.org/draft/ (fetched 2026-11-27):

- Response media type `application/graphql-response+json` (servers MUST support it), requests as `application/json`; UTF-8 assumed ([HTTP §3.1](https://http-spec.graphql.org/draft/#sec-Media-Types), [§5.1](https://http-spec.graphql.org/draft/#sec-Body)).
- POST required, GET optional, no mutations over GET (405 recommended) ([HTTP §4.3](https://http-spec.graphql.org/draft/#sec-GET), [§4.4](https://http-spec.graphql.org/draft/#sec-POST)).
- Status codes: 200 for `data` without `errors`, 294 for `data` plus `errors`, 4xx/5xx for request errors (400 parse, 422 validation/variables/operation selection, 405/406/415) ([HTTP §5.4](https://http-spec.graphql.org/draft/#sec-Status-Codes)).
- It does not define incremental delivery, `multipart/mixed` or `text/event-stream`, and states subscriptions are out of scope ([HTTP §1](https://http-spec.graphql.org/draft/#sec-Overview)). Formats it does not describe "may have potential conflicts with future versions" ([HTTP §6.3](https://http-spec.graphql.org/draft/#sec-Future-compatibility)).

So the multipart and SSE framings urql parses come from the separate Incremental
Delivery and GraphQL over SSE RFC documents, not from the draft. For gqqql,
`application/graphql-response+json` is the only stable response encoding;
`multipart/mixed` and `text/event-stream` encoders are experimental, like
`@defer`/`@stream` themselves. The draft's status codes apply to the initial
response of any stream: HTTP hosts pick the status before the first payload,
so they can only reflect the initial result. Decided 2026-11-27: `httpStatus`
uses the initial result and hosts decide the rest (LLP 0010).

## Status in the spec

September 2026 has no `@defer`/`@stream` (§3.13 lists `@skip`, `@include`,
`@deprecated`, `@specifiedBy`, `@oneOf`). Incremental delivery is RFC 2
(#1110). gqqql implements it behind an opt-in option (see [../rfcs.md](../rfcs.md#policy)).
graphql-tla models one operation each for `@defer` and `@stream` and lists
properties (`dataIsNeverRetracted`, `fieldsArriveOnce`, `completedWereAnnounced`,
`hasNextIsHonest`, `abandonedIteratorIsClosed`, …) that gqqql's executor must keep.

## What gqqql needs

- Executor output as an async iterable of `{ data?, errors?, pending?, incremental?, completed?, hasNext, extensions? }`
  payloads, with an initial result first.
- A transport-neutral serialiser package (`@gqqql/response`) with an encoder for
  `application/graphql-response+json` (HTTP §3.1, §5.1) and a helper that maps
  a result to the HTTP §5.4 status code; experimental encoders for
  `multipart/mixed` and `text/event-stream`, framed exactly as above. HTTP
  hosting, including GET/POST handling (HTTP §4), is done by gqqql's runner
  (LLP 0016) or by other servers (yoga etc.).
- A legacy-format option only if a target consumer needs it (open question).
- Cancellation: client disconnect must call `return()` on source iterators and
  abort pending resolvers (graphql-tla `abandonedIteratorIsClosed`; graphql-js#5003
  shows the failure mode).

## July 2026 draft reading

[RFC #1110's head](https://github.com/robrichard/graphql-spec/tree/045e19363c2b55f127960bd3b5e8072a15b29aec/spec)
uses non-null `if` and `initialCount` arguments with defaults of `true` and
`0`. It requires labels to be string literals unique within the document.
The validation text for subscriptions describes allowing a nested directive
that can be disabled. Its formal step says the supplied condition must not
be false, which conflicts with the explanation. gqqql accepts literal false
and variable conditions and rejects unconditional nested directives.

The RFC describes placing stream items by appending to the announced list.
For the pinned urql merger an update without an explicit numeric suffix
would start merging at index zero. gqqql includes the item index in the
draft payload's `subPath` so separate updates merge at the correct offset.
The pinned graphql-tla kit's `deferred-items` capability controls resolver
settlement for ordinary list items. Incremental delivery is modeled by the
oracle's separate `Defer` and `Stream` specifications.
