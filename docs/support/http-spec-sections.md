# GraphQL over HTTP (Current Working Draft): section index

Source: https://http-spec.graphql.org/draft/, fetched 2026-11-27 (HTTP 200 on the first attempt), titled "GraphQL over HTTP — Current Working Draft".
The draft extends the GraphQL spec for HTTP transport. LLP citations use `HTTP §N.N`.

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

## Draft requirement excerpts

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

The draft does not define incremental delivery, `multipart/mixed`, `text/event-stream` or `@defer`/`@stream` (none of those terms appear in it; checked 2026-11-27). Those formats are separate RFC documents in the graphql-over-http repository (Incremental Delivery, GraphQL over SSE; see [rfcs.md](rfcs.md#graphql-over-http-and-related)) and are therefore "formats not described by this specification" under HTTP §6.3. [LLP 0010](../../llp/0010-incremental-delivery.guide.md) specifies gqqql’s encoders.

## Body framing

HTTP/1.1 uses a valid Content-Length as the body boundary when
Transfer-Encoding is absent. A Fetch Request constructor accepts headers
and an independent body stream. See [RFC 9112 §6.3](https://www.rfc-editor.org/rfc/rfc9112.html#section-6.3)
and the [Fetch Request constructor](https://fetch.spec.whatwg.org/#dom-request).

## Endpoint conformance checklist

[Fetch tests](../../packages/runner/test/http.test.ts) exercise the complete
runner with Fetch requests. [Wire tests](../../packages/runner/test/http-wire.test.ts)
exercise the mounted Node endpoint over loopback. [HTTP validation tests](../../verification/http-validation.test.mjs)
exercise rule families through the runner using pinned negative vectors. The
status-code reading is recorded in [LLP 0016](../../llp/0016-runner.guide.md).

| HTTP § | Requirement | Test or scope |
|---|---|---|
| 2 | Serve a schema at a URL | Wire: mounts a schema and round-trips UTF-8 JSON. |
| 2 | Use an appropriate status for request rejection and base server admission on HTTP information | Wire: host authorization checks the headers and returns 401 for both valid and malformed GraphQL bodies. Application authorization remains the host's responsibility. |
| 3 | Support JSON serialization on both sides | Wire: a Fetch client sends JSON and consumes JSON responses on both methods. Client implementation guarantees are outside the runner's scope. |
| 3.1 | Assume UTF-8 for recognized media types when no encoding is given | Wire: non-ASCII JSON with no declared charset. Fetch: absent charset with other parameters and distinction between malformed UTF-8 and an unsupported encoding. |
| 4 | Support POST | Wire: POST executes a mutation. |
| 4.1 | Require a query string and accept optional operation name, variables and extensions in their declared shapes | Fetch: named GET, optional GET parameters, POST with optional nulls, and malformed parameter cases. The opt-in persisted-document policy is covered separately by LLP 0015. |
| 4.2 | Client sends Accept and includes the modern response type | Wire: requests send Accept and read the negotiated media type. A server cannot enforce the recommendation that a client advertise this type when interoperating with legacy clients. |
| 4.2 | Client offers modern JSON ahead of legacy JSON when the server's support is unknown | Wire: the two-type Accept header selects modern JSON. Fetch: quality weights, wildcard matching and exclusions. |
| 4.3 | Encode GET parameters as URL form data, including JSON variable and extension values | Fetch: named operation, decoded variables and extensions, malformed JSON options and empty optional values. |
| 4.3 | Halt a GET mutation with a 4xx response, preferably 405 | Fetch and Wire: 405, Allow and no resolver call. |
| 4.4 | Client encodes POST in a recognized media type and declares Content-Type | Wire: JSON POST sets Content-Type and receives a result. Producing other client request formats is outside the runner's scope. |
| 4.4 | Accept UTF-8 JSON POST and assume UTF-8 when the encoding is omitted | Fetch and Wire: UTF-8 JSON, including absent charset and other parameters. |
| 4.4 | Reject POST without Content-Type with a 4xx response | Fetch: missing Content-Type returns 415. |
| 4.4 | Client uses JSON when server support for other request media types is unknown | Wire uses JSON. Choosing a request media type is the client's responsibility. |
| 4.4.1 | Clients reserve extra top-level members and servers ignore unknown members | Fetch: deliberate unknown members are ignored. The wire client sends only standard request members. |
| 5 | Follow HTTP semantics and produce a well-formed GraphQL response when the request permits it | Wire exercises complete JSON responses and a non-GraphQL failure. Fetch also checks HEAD and Allow. The remaining generic HTTP semantics belong to the host and HTTP stack under RFC 9110. |
| 5.1 | Encode the GraphQL result in the response body and declare its Content-Type, preferably with an encoding | Wire: decoded success, partial success and request errors have the expected media type and UTF-8 header. |
| 5.1 | Support the modern media type and respect Accept priorities | Fetch: quality, specificity and exclusions. Wire: modern and legacy media negotiation. |
| 5.1 | Handle unacceptable Accept according to HTTP negotiation and prefer 406 over silently disregarding it | Fetch and Wire: 406 and no GraphQL execution. |
| 5.1 | Handle legacy JSON Accept as modern GraphQL semantics and use legacy JSON for 2xx | Wire: legacy partial success uses legacy JSON, and a legacy request error uses the modern error media type. |
| 5.2 | Apply GraphQL validation rules | HTTP validation tests cover negative rule families. Mixed executable and SDL requests currently fail executable parsing with 400, before the executable-definitions validation rule can return 422. Subscription-only rule fixtures take the experimental SSE route because HTTP §1 excludes subscriptions. |
| 5.3 | Execute according to the GraphQL specification | Wire checks query execution, variable coercion, mutation side effects and field errors. The strict graphql-tla gate checks executor behavior exhaustively over its fixture schedules. |
| 5.4 | Clients handling modern responses use the body regardless of status | Wire reads a GraphQL request error from a 422 response. Client behavior outside this probe is outside the server's scope. |
| 5.4 | If a well-formed GraphQL response cannot be produced, use a suitable 4xx or 5xx and avoid the modern GraphQL media type | Wire and Fetch: a failed context produces a plain 500 with no GraphQL result. |
| 5.4 | Non-null data requires 2xx. Data without errors should use 200 | Fetch and Wire: successful GET and POST use 200. |
| 5.4 | Data and field errors should use 294, including when data is null | Fetch checks partial and null data. Wire checks partial data under both media types. |
| 5.4 | A GraphQL request error without data requires 4xx or 5xx | Fetch and Wire: errors omit data and produce 4xx under both media negotiation paths. |
| 5.4 | Prefer 405 for GET mutations and for unsupported methods | Fetch: both cases include Allow. Wire: a rejected GET mutation does not execute. |
| 5.4 | Prefer 415 for unsupported request media and 406 for unacceptable response media | Fetch covers both statuses. Wire also verifies that a 406 does not execute. |
| 5.4 | Prefer 408 for request timeouts, 414 for oversized request targets, 431 for oversized headers and 413 for oversized bodies | The runner checks request-target and upload bytes and bounds operation time. See LLP 0018. Headers remain part of host HTTP admission. |
| 5.4 | Prefer 400 for malformed JSON or GraphQL syntax and 422 for invalid parameter shapes | Fetch covers each case. |
| 5.4 | Prefer 422 for failed validation, operation selection and variable coercion | Fetch covers each stage. The mixed-document classification caveat is recorded under §5.2. |
| 5.4 | Prefer 401 or 403 for denied requests | Wire: the host sends 401 before GraphQL parsing. Credential and authorization decisions belong to the host. |
| 5.4 | Prefer 503 when instances cannot accept work | Host availability and load shedding are outside the runner. |
| 5.4 | Use the draft's suggested 418 for a ceramic vessel | Inapplicable to the HTTP adapter. |
