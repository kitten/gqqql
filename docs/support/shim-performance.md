# Shim and HTTP boundary measurements

Measured 2026-11-28 on Apple M3 Ultra, arm64 Darwin 27.0.0, Node 22.23.5 and pnpm
12.14.0 with low-power mode off. The baseline shim is `e78180c`. The
measurement harness was added at `5eb2bc6`, and the measured shim changes
are in `912c1ef` and `335a727`. Timings load built package
entries. Packed comparisons use Yoga 6.1.1 and a real pnpm override
fixture. Each GET and POST workload checks the authored response and
consumes its full Fetch body.

Yoga's default executor is GraphQL Tools' normalized executor, which calls
the installed package for its schema, AST, coercion and resolver helpers.
`useEngine` instead selects that package's own `execute`. Measure the
two configurations separately. The historical comparison measured the
shim with `useEngine` and graphql-js with the default executor. The
comparison is retained to show that deployment's cost, alongside both
like-for-like comparisons.

The direct-engine comparison prepares the same schema and operations and
executes them without Yoga, Request construction or body consumption.
The Fetch profile includes both client-facing bodies, Yoga caches, hooks
and content negotiation. The inspector CPU samples are self time. The
heap samples cover JavaScript allocation traffic at 4,096-byte intervals,
including objects collected during sampling.

## Packed Yoga results

Six paired processes per configuration alternated the order of the two
published-style installations. Each process ran three sampling windows.
The rates are medians of process medians. The change column uses the
median of the six within-pair changes. The JSON includes each window's
throughput, latency percentiles and sample count, plus the independent
CPU and allocation profiles. [Measurement data](shim-performance-results.json)

| Yoga mode | Workload | graphql-js ops/s | Shim ops/s | Paired change | Range |
|---|---|---:|---:|---:|---:|
| Default executor | GET | 64,000 | 64,505 | +1.1% | −6.6% to +5.0% |
| Default executor | POST | 29,490 | 29,069 | −1.5% | −3.8% to +1.1% |
| Explicit `useEngine` | GET | 41,431 | 48,665 | +17.4% | +13.8% to +21.5% |
| Explicit `useEngine` | POST | 24,608 | 23,397 | −5.0% | −8.2% to +3.2% |

The default-executor results match within the variation of these runs.
Explicit `useEngine` still costs about 5% on POST in the like-for-like
comparison. With the historical mixed configurations, the shim remains
roughly 24% behind on GET and 21% on POST. The paired follow-up against
the original shim measured +3.6% GET and +5.7% POST in explicit mode
before the final operation-lookup change.

Packed heap samples for the final shim were 50.2 kB GET and 93.8 kB POST
with the default executor, and 59.5 kB and 110.4 kB with `useEngine`.
The original explicit shim allocated 62.5 kB and 115.8 kB on the same
workloads. Allocation profiles are sampled independently of timing. The dedicated
resolver-info profile moved from 17.2 to 13.3 kB per operation for default
property reads and from 22.8 to 19.8 kB when resolvers read info. Editable
AST conversion, cold schema wrapping and error wrapping dominated their
dedicated profiles. The warm native AST and schema identity paths
remained at 16 and 72 sampled bytes per operation. The packed happy-path
profiles give no reason to change editable conversion or real errors.

With the Fetch host removed, the graphql-js reference measured 253k GET
and 216k async POST operations/s in the direct-engine control. The shim
reached 518k direct GET and 180k direct async POST operations/s, from
416k and 128k at the start of the pass. Its direct async POST still
trails the reference. In the packed explicit POST profile before the
last lookup change, Node accounted for 44.5% of self time, Yoga and its
dependencies for 25.6%, VM and profile overhead for 17.3%, shim code for
4.5%, and the native core for 8.1%. Shim resolver routing and resolver-info
creation were about 1.6% and 1.1% individually. Native field metadata and
merged selection groups were each around 1.3%. Resolver-dependent field
data and error adaptation are the remaining shim costs under this contract.
The measured shim hot spots are too small individually to account for the
historical mixed-configuration gap. Further work to reach explicit POST
parity would need a different route through Yoga or changes to native
execution. Neither follows from these measurements alone.

## Shim decisions

| Hot spot | Measurement and decision |
|---|---|
| Eager paths and resolver adaptation | **Retained** a typed-key path index in place of repeated prefix slicing and JSON encoding. Composite ancestors still register before resolver invocation. Leaf paths are built on first read, with a distinct captured scope for each subscription event. Plain property reads skip resolver argument copies and info. The first combined trial moved direct POST from 128,041 to 179,914 ops/s and sampled 19.5 kB per operation versus 24.6 kB. |
| Per-request state and schema routing | **Retained** weakly keyed routing facts from immutable native schema metadata. Per-request callbacks still read the current shim-wrapped resolver and type hooks. Path maps, tracked tasks and async helpers appear when needed. This trial moved direct GET from 441,763 to 494,966 ops/s and sampled 8.2 kB versus 9.0 kB. |
| Callback and result conversion | **Retained** direct callback dispatch, fresh mutable argument objects only where a shim resolver receives them, and passing successful execution records through. The dispatch follow-up reached 514,736 direct GET ops/s against 494,966 in the prior recording. Selected resolver info stays available immediately with lazy fields. Converted errors still preserve the masking and classification contract. |
| Variable and argument coercion | **Retained** weak identity reuse of compiled variable plans for immutable shim-owned lists of specified scalar definitions. Editable ASTs and custom scalar input hooks continue through fresh compilation. No-variable execution skips compilation. Single arguments skip the temporary lookup map, and successful schema assertion skips constructing an empty error view. Profiled separately through Yoga's default executor. |
| Lazy variable sources | **Rejected** the separate lazy-source accessor trial. Cached scalar values fell from 2.27–2.78 million to 2.08–2.12 million ops/s. Reading values and sources fell from 2.36–2.77 million to 1.37–1.40 million ops/s. Each call still returns request-specific metadata. |
| Request class and deferred composite indexing | **Rejected**. The request-adapter class moved direct POST from 185,187 to 178,036 ops/s. Buffering ancestor records until the first path read produced roughly flat direct POST and a losing Fetch GET pair. The retained path index avoids eagerly computing leaf response paths without retaining a queue of ancestor observations. |
| Cached output wrapper classification | **Rejected**. It gained 4.7% and 0.6% in two direct GET pairs, while full Fetch changes mixed across cases and directions. Resolver outcome checks still read live shim `isTypeOf` and enum hooks. |
| Operation lookup | **Retained** a weak native AST index for parsed shim documents. Two alternating trials measured about 12.0 → 42.8 million unnamed lookups/s, 11.7 → 39.5 million named lookups/s and 6.0 → 30.1 million multi-operation lookups/s. Editable documents still scan the current definitions. |
| String and ID output | **Retained** the platform well-formed string check when available. Two built trials increased short string coercion from 20.2–20.5 to 35.8–36.8 million ops/s and long strings with Unicode from 0.42 to 4.46–4.48 million ops/s. Non-string and ill-formed input use the existing coercion. |
| AST and schema conversion | Parser-owned views already return the native document by identity. Native schemas already use a weak wrapper cache. The conversion profiles distinguish cached access from materializing a genuinely fresh view. Editable AST output stays editable and the shim never round-trips through a printer to recover already-known native input. A blanket identity cache for mutable external ASTs could return stale nodes. |
| Remaining resolver and error metadata | Resolver code can read all compatibility keys even when its declared arity is short. The shim keeps the real field info shape and the reader pays for field nodes, response paths, variable sources and abort signals when accessed. The error-construction profile includes `Error` and stack setup, kept for real Error handling and masking. Success bypasses this work. |

## Fetch and Node transport experiment

Phil's reference was [fetch-nodeshim at `7db19f8`](https://github.com/kitten/fetch-nodeshim/tree/7db19f8ebfde916d76eaea6d776ae13e0a0868bc).
Its body code preserves ready byte views and prepares transport headers
before crossing representations. Its client-side redirect, decompression,
multipart and custom Fetch behaviour do not transfer to this server's
request lifecycle. Yoga's comparison keeps a coherent Fetch constructor
family, with native Request, Response, Headers and stream types. At the
shim boundary the equivalent avoided conversion is reusing the native
plan behind immutable parsed views.

A custom stream reader trial improved warm Fetch POST throughput by
1.5–3.2% in the initial pairs. It retained a chunk across a pull, during
which an arbitrary stream producer can reuse that buffer. A standards-based
`Request.bytes()` trial preserved stream ownership and strict UTF-8
semantics. In three alternating pairs, warm POST rose from 70,447 to
70,949 ops/s with a paired median of +0.8% (range +0.7% to +1.2%). The
Yoga control varied from −1.5% to +5.0% and the runner cache controls moved
in both directions. That was too small to justify retaining it. An
inbound Node header-tuple trial also lost 2–3% on GET in both pairs and
was withdrawn. Both production runner paths remain at their original
implementation.

The Node experiment uses a keep-alive Node HTTP client on loopback with
one socket. It first sends a fixed verified payload with and without the
Fetch conversion, then runs the actual GraphQL runner. Each scenario
checks status and bytes. Rates below describe this setup and do not
include connection establishment in steady state.

| Configuration | GET ops/s | POST ops/s |
|---|---:|---:|
| Direct Node transport, fixed body | 25,224 | 22,744 |
| Existing Node adapter, fixed Fetch response and consumed POST request | 15,073 | 13,179 |
| Existing Node adapter and GraphQL runner | 14,067 | 11,867 |
| In-process Fetch runner, same GraphQL fixture | 135,488 | 76,543 |

The fixed-response difference put the Node/Fetch path at about 26 µs of
incremental GET time and 32 µs on POST, relative to the direct loopback
control. The conversion profile includes Fetch Request construction,
stream state, body consumption and write scheduling. This was large
enough to justify a direct Node prototype.

The scratch prototype kept the compiled runner's GraphQL and HTTP
dispatch logic. It replaced just the Fetch transport boundary with an
IncomingMessage-backed header and byte reader and a small status/header/
body reply written to ServerResponse. It exercised ordinary GET and POST
JSON through the same schema and required matching response bytes. In
that session the existing adapter measured 14,325 GET and 12,112 POST
ops/s. The direct prototype reached 19,899 and 15,196, gains of 38.9%
and 25.5%, with approximately half the sampled JavaScript allocation
(32.3 versus 63.5 kB for GET and 41.6 versus 80.4 kB for POST).

The prototype establishes a potential win for a JSON-only transport.
The production `createNodeHandler` accepts any Fetch handler and provides
a real Request, including to a runner context factory. A direct path also
needs parity on mounted URLs, HTTP negotiation, disconnects, streaming,
backpressure, and cookie handling. Those paths are absent in the prototype, so it stays out of the shipped
adapter. A general direct path would
need a shared transport-neutral request/result layer with a Fetch path
for handlers that use the Request contract.
