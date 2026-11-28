# Shim and HTTP boundary measurements

Measured 2026-11-28 on Apple M3 Ultra, arm64 Darwin 27.0.0, Node 22.23.5 and pnpm
12.14.0 with low-power mode off. The baseline shim is `e78180c`. The
measurement harness was added at `5eb2bc6`, and the measured shim changes
are in `912c1ef`, `335a727`, and `6f9e32d`. Timings load built package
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

The resolver-info follow-up compared graphql-js, the previous shim
(`c6bcee4`), and the final shim. The measurements covered all six orders
in independent processes for each executor mode. Each process ran three
450 ms windows. Rates are medians of process medians. Changes are medians
and ranges of the six within-round comparisons. Every round is included,
including the unusually slow first default-executor round for the final
shim. [Measurement data](shim-performance-results.json)

| Yoga mode | Workload | graphql-js ops/s | Previous shim ops/s | Final shim ops/s | Paired change vs. graphql-js |
|---|---|---:|---:|---:|---:|
| Default executor | GET | 64,557 | 64,854 | 65,033 | +0.9% (−16.2% to +2.6%) |
| Default executor | POST | 29,788 | 29,349 | 29,322 | −1.0% (−16.0% to −0.2%) |
| Explicit `useEngine` | GET | 41,846 | 48,472 | 51,274 | +21.8% (+19.6% to +28.0%) |
| Explicit `useEngine` | POST | 24,324 | 22,937 | 25,498 | +4.4% (+0.1% to +9.3%) |

Shared resolver-info getters improved the explicit shim in all six rounds.
The median paired change from the previous shim was +5.7% for GET and
+10.8% for POST. The default executor rarely enters this shim code and
moved +0.1% and −0.05% against the previous shim. Across the five ordinary
default-executor rounds the final shim was within 3.1% of graphql-js.

The historical mixed configuration, which compares explicit shim
execution to Yoga's default executor with graphql-js, is still about 21%
behind for GET and 14% for POST. Earlier matched measurements for the
previous shim and the original e78180c build remain in the data alongside
the new matched comparison.

The direct-engine control excludes Yoga and Fetch. The final shim
measured 536k GET and 214k async POST operations/s. The previous shim
measured 525k and 184k. graphql-js measured 242k and 215k. In the packed
explicit profile, sampled allocation for the final shim was 60.5 kB GET
and 110.9 kB POST, compared with 59.0 and 110.5 kB for the previous shim.
Direct samples were 8.4 and 19.4 kB, compared with 8.0 and 19.1 kB.
Throughput improved with roughly similar allocation on these fixtures.

In the previous explicit POST profile, Node accounted for 44.5% of self
time, Yoga and its dependencies for 25.6%, VM and profile overhead for
17.3%, shim code for 4.5%, and the native core for 8.1%. Shim resolver
routing and info creation were about 1.6% and 1.1% individually. Native
field metadata and merged groups were each around 1.3%. The updated
profiles record the remaining work in dispatch, completion, resolver
metadata, and response conversion.

Editable AST conversion, cold schema wrapping and error wrapping
dominate their dedicated profiles. Warm identity reuse measured 16
sampled bytes per AST operation and 72 per schema operation in the
initial pass. The packed happy-path profiles give no reason to change
editable conversion or real errors.

## Shim measurements

| Hot spot | Measurement and decision |
|---|---|
| Eager paths and resolver adaptation | **Retained** a typed-key path index in place of repeated prefix slicing and JSON encoding. Composite ancestors still register before resolver invocation. Leaf paths are built on first read, with a distinct captured scope for each subscription event. Plain property reads skip resolver argument copies and info. The first combined trial moved direct POST from 128,041 to 179,914 ops/s and sampled 19.5 kB per operation versus 24.6 kB. |
| Per-request state and schema routing | **Retained** weakly keyed routing facts from immutable native schema metadata. Per-request callbacks still read the current shim-wrapped resolver and type hooks. Path maps, tracked tasks and async helpers appear when needed. This trial moved direct GET from 441,763 to 494,966 ops/s and sampled 8.2 kB versus 9.0 kB. |
| Callback and result conversion | **Retained** direct callback dispatch, fresh mutable argument objects only where a shim resolver receives them, and passing successful execution records through. The dispatch follow-up reached 514,736 direct GET ops/s against 494,966 in the prior recording. Selected resolver info stays available immediately with lazy fields. Converted errors still preserve the masking and classification contract. |
| Resolver-info getters | **Retained** shared getter descriptors. Resolver info keeps its own enumerable properties, with lazy metadata and a separate state per field. The direct async POST control went from 184k to 214k ops/s. The regression test reads the same accessors through a transparent proxy and by spreading it. |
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
