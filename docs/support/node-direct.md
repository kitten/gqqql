# Direct Node HTTP runner

The `@gqqql/runner/node` adapter recognizes the exact handler returned by
`createRunner` and passes native request metadata and upload bytes directly
to the shared runner. Request negotiation, validation, caching, execution,
and response encoding use the same code as the Fetch handler. The native
reply supplies text or an iterator of encoded frames to the Node writer.

A runner context gets its Fetch Request when context is invoked. For POST,
the request reflects the consumed state of the original upload. Arbitrary
Fetch handlers and wrappers receive real Fetch requests at their entry point.
Their Fetch response headers and body use the same writer as direct replies.
Headers preserve multiple Set-Cookie values and custom status text. The
adapter retains the public ESM and CommonJS entry points and signatures.

The writer stops pulling when Node applies backpressure. It waits for drain
or a completed write for native bytes, including corked writes that flush
without a drain event. For a Fetch stream it waits for write completion
before pulling again, so a producer can safely reuse a buffer. Closing the
connection aborts the request and closes the source, including while a
subscription or incremental list is waiting for its next item.

The split between a ready byte view and streaming input comes from the
approach in [fetch-nodeshim at 7db19f8](https://github.com/kitten/fetch-nodeshim/tree/7db19f8ebfde916d76eaea6d776ae13e0a0868bc).
The initial direct Node prototype measured +38.9% GET and +25.5% POST for
ordinary JSON. It served as the control design for the production adapter.
[Prototype measurements](shim-performance.md#fetch-and-node-transport-experiment)

## Built loopback measurements

Measured on 2026-11-28 on an Apple M3 Ultra, arm64 Darwin 27.0.0, with Node
22.23.5 and pnpm 12.14.0. Both variants use built package entries. The
control is `5143cf1`, which wraps each runner request and response in Fetch
objects. An HTTP client on loopback reuses one keep-alive connection and
consumes each complete body. Four independent process pairs alternate
order. Each process warms and samples four 300 ms windows per case.
The rate columns use medians of process medians. The change column uses
the median of the paired deltas. Allocation is sampled separately.

| Workload | Old ops/s | Direct ops/s | Paired change | Sampled bytes per request, old → new |
|---|---:|---:|---:|---:|
| GET | 14,791 | 20,088 | +35.7% | 65,047 → 34,038 |
| POST | 13,060 | 18,035 | +37.5% | 83,151 → 43,600 |
| POST with Fetch context | 13,137 | 15,276 | +16.2% | 83,507 → 57,976 |
| Custom Fetch | 15,475 | 17,213 | +11.0% | 64,034 → 51,798 |
| SSE subscription | 11,282 | 13,841 | +22.7% | 107,063 → 71,086 |
| Multipart stream | 9,898 | 11,080 | +12.0% | 125,701 → 86,523 |

Preflights check status, media type, and response bytes against the Fetch
handler. SHA-256 digests of the actual network response bodies match between
the old and new adapter for all six fixtures. The test suite also checks
JSON error envelopes, null propagation, HEAD, media negotiation, mounted
URLs, split UTF-8 uploads, streaming uploads, corked writes, and disconnect
cleanup.

```sh
pnpm run build
pnpm --filter ./bench run bench:node-http node-http.json
```

## Other workloads

The companion runs covered 29 Fetch-facing and reference-control
cases across runner, validation-cache, wide HTTP JSON, incremental,
subscriptions and trusted documents. The native engine and response
encoder artifacts are byte-identical to the baseline. The small overlapping
defer losses in the first screen disappeared in the longer recheck.

Simple Fetch GET was −2.0% in that recheck. Reusing the successful
modern JSON response initializer brought the paired delta to −0.5%.
Fetch POST was 0.0% and the 1,024-row response was +1.1%
with the same change. Each request still owns a separate Fetch Response
and Headers. The final companion runs found no repeatable loss beyond
measurement variation.

[Timing, allocation and response digest data](node-direct-results.json)

## WebSocket isolation

The proposed WebSocket entry (LLP 0016, Q41) adds no imports to the Fetch or
Node HTTP bundles. Comparing `dc92250` and `b2757e4`, both builds produced
byte-identical runner `index` and `node` entry points in ESM and CommonJS.
The runtime dependency entry points for AST, errors, execution, parser,
response, schema, validation, values and visitor also matched byte for byte.
Response hashes matched across every Node benchmark preflight.

Reran the built workloads on the same Apple M3 Ultra (arm64 Darwin, Node
22.23.5), in base/candidate/candidate/base order. Each window was 550 ms.
The table reports median ops/s over six in-process laps or eight loopback
laps. The ranges of measured rates overlap on every row. With identical
production artifacts and dependency entry points, the observed differences
measure run-to-run noise.

| Workload | Base ops/s | Candidate ops/s | Change | Base → candidate sampled bytes/op |
|---|---:|---:|---:|---:|
| Fetch GET | 132,670 | 131,807 | −0.7% | — |
| Fetch POST | 69,970 | 69,325 | −0.9% | — |
| Scalar incremental SSE | 5,517 | 5,503 | −0.3% | — |
| Node GET | 20,066 | 20,313 | +1.2% | 33,982 → 34,022 |
| Node POST | 18,078 | 17,976 | −0.6% | 43,008 → 43,491 |
| Node POST with Fetch context | 15,330 | 15,371 | +0.3% | 57,601 → 57,549 |
| Node custom Fetch handler | 17,236 | 17,175 | −0.4% | 51,450 → 51,773 |
| Node SSE subscription | 14,179 | 14,042 | −1.0% | 71,233 → 71,027 |
| Node multipart stream | 12,474 | 12,389 | −0.7% | 86,664 → 86,597 |

Repeat the following for each built checkout in the same order, writing
separate reports for each run.

```sh
pnpm run build
GQQQL_MEASURE_MS=550 pnpm --filter ./bench run bench:measure runner,incremental fetch.json ' / (gqqql runner|SSE)$'
GQQQL_MEASURE_MS=550 pnpm --filter ./bench run bench:node-http node-http.json
```
