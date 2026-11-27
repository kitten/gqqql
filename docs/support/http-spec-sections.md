# GraphQL over HTTP (Current Working Draft): section index

Source: https://http-spec.graphql.org/draft/, fetched 2026-11-27 (HTTP 200 on the first attempt), titled "GraphQL over HTTP — Current Working Draft".
It extends, and defers to, the GraphQL spec; it is not normative for gqqql's core packages but defines what `@gqqql/response`, gqqql's runner (LLP 0016) and other HTTP hosts using gqqql must produce.
LLPs cite it as `HTTP §N.N`. Regenerate rather than hand-edit; the draft changes without edition numbers, so record the fetch date when citing.

| § | Title | Link |
|---|---|---|
| 1 | Overview | [sec-Overview](https://http-spec.graphql.org/draft/#sec-Overview) |
| 2 | URL | [sec-URL](https://http-spec.graphql.org/draft/#sec-URL) |
| 3 | Serialization Format | [sec-Serialization-Format](https://http-spec.graphql.org/draft/#sec-Serialization-Format) |
| 3.1 | &nbsp;&nbsp;Media Types | [sec-Media-Types](https://http-spec.graphql.org/draft/#sec-Media-Types) |
| 4 | Request | [sec-Request](https://http-spec.graphql.org/draft/#sec-Request) |
| 4.1 | &nbsp;&nbsp;GraphQL-over-HTTP Request | [sec-GraphQL-over-HTTP-Request](https://http-spec.graphql.org/draft/#sec-GraphQL-over-HTTP-Request) |
| 4.2 | &nbsp;&nbsp;Accept | [sec-Accept](https://http-spec.graphql.org/draft/#sec-Accept) |
| 4.3 | &nbsp;&nbsp;GET | [sec-GET](https://http-spec.graphql.org/draft/#sec-GET) |
| 4.3.1 | &nbsp;&nbsp;&nbsp;&nbsp;Example | [sec-GET.Example](https://http-spec.graphql.org/draft/#sec-GET.Example) |
| 4.4 | &nbsp;&nbsp;POST | [sec-POST](https://http-spec.graphql.org/draft/#sec-POST) |
| 4.4.1 | &nbsp;&nbsp;&nbsp;&nbsp;JSON Encoding | [sec-JSON-Encoding](https://http-spec.graphql.org/draft/#sec-JSON-Encoding) |
| 4.4.2 | &nbsp;&nbsp;&nbsp;&nbsp;Example | [sec-POST.Example](https://http-spec.graphql.org/draft/#sec-POST.Example) |
| 5 | Response | [sec-Response](https://http-spec.graphql.org/draft/#sec-Response) |
| 5.1 | &nbsp;&nbsp;Body | [sec-Body](https://http-spec.graphql.org/draft/#sec-Body) |
| 5.2 | &nbsp;&nbsp;Validation | [sec-Validation](https://http-spec.graphql.org/draft/#sec-Validation) |
| 5.3 | &nbsp;&nbsp;Execution | [sec-Execution](https://http-spec.graphql.org/draft/#sec-Execution) |
| 5.4 | &nbsp;&nbsp;Status Codes | [sec-Status-Codes](https://http-spec.graphql.org/draft/#sec-Status-Codes) |
| 5.4.1 | &nbsp;&nbsp;&nbsp;&nbsp;Examples | [sec-Examples](https://http-spec.graphql.org/draft/#sec-Examples) |
| 6 | Non-normative notes | [sec-Non-normative-notes](https://http-spec.graphql.org/draft/#sec-Non-normative-notes) |
| 6.1 | &nbsp;&nbsp;Partial success | [sec-Partial-success](https://http-spec.graphql.org/draft/#sec-Partial-success) |
| 6.2 | &nbsp;&nbsp;Security | [sec-Security](https://http-spec.graphql.org/draft/#sec-Security) |
| 6.2.1 | &nbsp;&nbsp;&nbsp;&nbsp;HTTP | [sec-HTTP](https://http-spec.graphql.org/draft/#sec-HTTP) |
| 6.2.2 | &nbsp;&nbsp;&nbsp;&nbsp;GraphQL | [sec-GraphQL](https://http-spec.graphql.org/draft/#sec-GraphQL) |
| 6.2.3 | &nbsp;&nbsp;&nbsp;&nbsp;Exercise caution | [sec-Exercise-caution](https://http-spec.graphql.org/draft/#sec-Exercise-caution) |
| 6.2.4 | &nbsp;&nbsp;&nbsp;&nbsp;Other resources | [sec-Other-resources](https://http-spec.graphql.org/draft/#sec-Other-resources) |
| 6.3 | &nbsp;&nbsp;Future compatibility | [sec-Future-compatibility](https://http-spec.graphql.org/draft/#sec-Future-compatibility) |

## Rules gqqql relies on

Quoted or closely paraphrased from the draft as fetched.

| Topic | Rule | HTTP § |
|---|---|---|
| Serialisation | Servers and clients MUST support JSON and MAY support others. | [3](https://http-spec.graphql.org/draft/#sec-Serialization-Format) |
| Media types | Officially recognised: `application/json` (requests) and `application/graphql-response+json` (responses); UTF-8 MUST be assumed when no encoding is given. | [3.1](https://http-spec.graphql.org/draft/#sec-Media-Types) |
| Methods | Server MUST support POST; MAY support GET and others. | [4](https://http-spec.graphql.org/draft/#sec-Request) |
| Request parameters | `query` (required string), `operationName`, `variables`, `extensions`; empty optional GET parameters and null optional POST parameters equal absence. | [4.1](https://http-spec.graphql.org/draft/#sec-GraphQL-over-HTTP-Request) |
| Accept | Client MUST send `Accept` including `application/graphql-response+json`; if unsure of server support, SHOULD send `application/graphql-response+json, application/json;q=0.9`. A client without it is a "legacy client". | [4.2](https://http-spec.graphql.org/draft/#sec-Accept) |
| GET | Parameters in the URL query component, `application/x-www-form-urlencoded` per WHATWG URLSearchParams; `variables`/`extensions` JSON-encoded strings. GET MUST NOT execute mutations: respond 4xx and halt, 405 RECOMMENDED (with `Allow`). | [4.3](https://http-spec.graphql.org/draft/#sec-GET) |
| POST | Body in a recognised media type; server MUST support UTF-8 JSON `application/json`; no extra top-level properties (MUST NOT add; servers MUST ignore unknown ones). | [4.4](https://http-spec.graphql.org/draft/#sec-POST), [4.4.1](https://http-spec.graphql.org/draft/#sec-JSON-Encoding) |
| Response body | Execution result or request error result encoded in the chosen media type; `Content-Type` MUST be set, encoding SHOULD be; server MUST support `application/graphql-response+json`; MUST respect `Accept` priority; otherwise 406 or disregard `Accept`. A server without `application/graphql-response+json` is a "legacy server". | [5.1](https://http-spec.graphql.org/draft/#sec-Body) |
| Validation | SHOULD apply all GraphQL validation rules; MAY add more (depth, complexity). | [5.2](https://http-spec.graphql.org/draft/#sec-Validation) |
| Execution | Follows the GraphQL spec's `ExecuteRequest()`. | [5.3](https://http-spec.graphql.org/draft/#sec-Execution) |
| Status codes (graphql-response+json) | `data` present and non-null: MUST 2xx; `data` without `errors`: SHOULD 200; `data` (even null) plus `errors`: SHOULD 294; no `data` (request error): MUST 4xx/5xx — 405 mutation via GET or unsupported method, 415 unsupported Content-Type, 406 unacceptable Accept, 400 unparsable JSON body or GraphQL document, 422 malformed request / validation failure / ambiguous operation / variable coercion failure, 413/414/431/408 size and timeouts, 401/403 not permitted, 503 overload. If no well-formed response can be produced, 4xx/5xx and MUST NOT use `application/graphql-response+json`. Clients should ignore the status code for this media type. | [5.4](https://http-spec.graphql.org/draft/#sec-Status-Codes), [6.1](https://http-spec.graphql.org/draft/#sec-Partial-success) |
| Legacy `application/json` responses | If `Accept` lacks the server's preferred types but includes `application/json`, the request SHOULD be performed as if `Accept: application/graphql-response+json` were sent, except that any 2xx response uses `Content-Type: application/json`. If `Accept` includes neither, SHOULD respond 406. | [5.1](https://http-spec.graphql.org/draft/#sec-Body), [5.4.1](https://http-spec.graphql.org/draft/#sec-Examples) |
| Subscriptions | "GraphQL Subscriptions are beyond the scope of this specification at this time." | [1](https://http-spec.graphql.org/draft/#sec-Overview) |
| Other formats | Formats not described may conflict with future versions; adhere to the recognised formats. | [6.3](https://http-spec.graphql.org/draft/#sec-Future-compatibility) |

## Relation to incremental delivery

The draft does not define incremental delivery, `multipart/mixed`, `text/event-stream` or `@defer`/`@stream` (none of those terms appear in it; checked 2026-11-27). Those formats are separate RFC documents in the graphql-over-http repository (Incremental Delivery, GraphQL over SSE; see [rfcs.md](rfcs.md#graphql-over-http-and-related)) and are therefore "formats not described by this specification" under HTTP §6.3. gqqql treats them as experimental, alongside RFC #1110, and keeps `application/graphql-response+json` as the only non-experimental response encoding.
