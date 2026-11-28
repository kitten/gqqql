# Continuous performance trials

Baseline `22d3183`, built ESM on Apple M3 Ultra with Node 22.23.5. CPU and
heap profiles use warm workloads from LLP 0013. Candidate decisions use
paired runs in baseline/candidate/candidate/baseline order. Changes to
request guarantees or observable results are excluded from comparisons.

## SHA-256 registration barrier

The candidate cleared the registration promise only after every
digest succeeded. A rejection kept the barrier in place, and all seven
trusted-document tests passed. The digest and the first request still had
to finish before timing the warmed requests.

Each workload verified both status and response bytes. Rates are medians
and observed ranges in operations per second, with ten 300 ms samples per
variant after warmup and workload-order rotation.

| Warm Fetch GET | Baseline | Candidate | Median change |
|---|---:|---:|---:|
| SHA-256 ID | 134,531 (120,619–137,810) | 134,770 (127,701–138,643) | +0.2% |
| Host ID in a registry with digests | 142,172 (139,492–144,372) | 140,696 (135,724–144,831) | −1.0% |
| Host ID without digests | 144,033 (127,555–145,029) | 141,386 (136,829–144,631) | −1.8% |
| Ordinary query control | 136,972 (118,283–139,604) | 136,033 (129,344–140,647) | −0.7% |

The SHA-256 case and both untouched controls overlap substantially. That
does not establish a win for maintaining a mutable registration barrier.

## Pathless default validation walk

The candidate added an opt-in visitor mode without path tracking
and used it only for built-in validation rules. Custom rules continued to
receive the full path. The edit targeted the shared walk, which sampled
48.0% of CPU time on wide validation.

Six 230 ms samples per variant showed wide validation at 17,396 baseline
and 17,325 candidate ops/s (−0.4%). Deep validation changed from 10,019
to 10,176 (+1.6%), overlapping fragments from 4,664 to 4,736 (+1.5%), and
cross-fragment variables from 3,592 to 3,567 (−0.7%). Invalid selections
changed −0.4% and the directive/input fixture changed −0.2%. The
standalone field-merging control, whose code was identical, moved +2.4%.
Warm Fetch POST moved +5.7%, even though warm requests reuse the validation
result and bypass the edited path. Neither the mixed results nor the control
support adding an opt-out API.

## ASCII name continuation table

A 128-byte lookup table replaced the ASCII range checks after
the first byte of a name. Name starts, grammar and AST shapes stayed
unchanged. All parser and SDL parser tests passed. Name scanning had
accounted for 13.8% of sampled kitchen-sink CPU time.

Six 220 ms samples per variant put kitchen-sink parsing at 234,309 to
233,283 ops/s (−0.4%), introspection at 182,886 to 180,958 (−1.1%),
order-dashboard at 74,263 to 73,706 (−0.8%), and many small operations
at 91,880 to 92,137 (+0.3%). Single-line block strings fell from
109,232 to 105,234 (−3.7%), with non-overlapping ranges
(108,749–109,975 versus 98,218–106,915). Long comments changed −1.3%,
Unicode escapes −0.8%, numeric literals −0.6%, malformed input −1.9%,
and warmed Fetch GET and POST changed +0.8% and −1.5% respectively.
There was no representative parse win to carry into an allocation run.

## Prepared operation entry point

The experimental `prepareExecution` factory bound a validated
operation and scalar-coercion cache and returned a callable taking variables,
root and resolver options. It bypassed document, operation and coercion-cache
lookups on subsequent executions. Its ordinary execution entry shared the
same refactored preparation code.

The mixed trial rotated the baseline, candidate ordinary and candidate
prepared entries over six 120 ms samples. Every case verified payloads and
synchronous or asynchronous settlement before timing. The preparation cost
was excluded, giving the prepared path its best case. Rates below compare
the two entries from the same candidate build.

| Warm workload | Ordinary ops/s | Prepared ops/s | Change |
|---|---:|---:|---:|
| Flat 1, sync per-object | 612,408 | 617,344 | +0.8% |
| Flat 1, async batch | 299,248 | 298,145 | −0.4% |
| Flat 1, async per-object | 411,125 | 415,347 | +1.0% |
| Flat 1,000, async batch | 2,956 | 2,937 | −0.6% |
| Lazy list 1,000, sync per-object | 2,926 | 2,902 | −0.8% |
| Deep narrow 18, sync batch | 28,982 | 29,501 | +1.8% |
| Nested arrays, sync batch | 3,200 | 3,190 | −0.3% |

The apparently larger flat 1,000 per-object medians (+11.7% sync,
+19.8% async) came from overlapping ranges. The async ranges were
925–1,468 and 933–1,471 ops/s, consistent with the two modes visiting
the same completion bottleneck. The small requests had the most to
gain from eliminating the lookups and showed no separated ranges,
even with preparation free. No API was added.

## Node request-origin memo

The trial retained the most recent successfully parsed Host
and scheme on each Node handler. It kept the request-target checks
and constructed a Fetch Request only at the existing boundary. All
Node adapter tests passed. The loopback harness verified matching
response hashes for direct, custom Fetch and streaming paths.

| Loopback workload | Baseline ops/s | Candidate ops/s | Change |
|---|---:|---:|---:|
| GET | 19,480 | 19,759 | +1.4% |
| POST | 17,723 | 17,911 | +1.1% |
| POST with Fetch context | 15,198 | 15,288 | +0.6% |
| Custom Fetch | 17,056 | 17,301 | +1.4% |
| SSE subscription | 14,047 | 13,968 | −0.6% |
| Multipart stream | 11,412 | 11,489 | +0.7% |

Eight 190 ms timing windows per variant. GET ranges were 16,292–20,480
and 16,070–20,732 ops/s. Its sampled allocation changed from 34.4 to 34.0
kB/request. For POST with Fetch context, sampled allocation changed from
59.2 to 58.5 kB/request. The stable Host workload favors the cache and
still shows no throughput win outside noise.

## WebSocket result writes

The candidate returned synchronously on a host send returning `void`
and awaited a promise-backed send. [LLP 0016](../../llp/0016-runner.guide.md#websocket-adapter).

| WebSocket workload | Baseline ops/s | Candidate ops/s | Change |
|---|---:|---:|---:|
| In-process, synchronous sends, 1 query per connection | 302,372 | 325,048 | +7.5% |
| In-process, synchronous sends, 16 queries per connection | 390,979 | 418,640 | +7.1% |
| In-process, promise-backed sends, 1 query per connection | 301,317 | 309,210 | +2.6% |
| In-process, promise-backed sends, 16 queries per connection | 392,660 | 398,778 | +1.6% |
| Loopback, synchronous sends, query | 30,129 | 30,742 | +2.0% |
| Loopback, synchronous sends, 16-event subscription | 8,238 | 9,007 | +9.3% |
| Loopback, promise-backed sends, query | 28,464 | 31,111 | +9.3% |
| Loopback, promise-backed sends, 16-event subscription | 8,294 | 8,279 | −0.2% |

In-process results use eight 300 ms windows per variant. The 16-query
synchronous ranges were 367,744–395,930 and 405,180–421,517 ops/s.
Loopback results use six 350 ms windows per variant. The loopback client
asserts each acknowledgement, result payload and completion frame.
Loopback subscription throughput counts complete subscriptions, not
individual frames. The promise-backed subscription ranges of
8,114–8,312 and 7,819–8,434 ops/s overlap, and that result is within
noise. Run the loopback cases against built packages with
`pnpm --filter ./bench run bench:websocket /tmp/websocket.json`.

## Named return type on the field plan

The two builds differ in whether concrete field planning resolves the
named return type once or completion looks it up for every result. The
initial six-sample mixed sweep covered 158 cases and had a median
change of +5.2%. Fifteen cases measured more than 3% below the original
median, all with overlapping sample ranges. The focused rerun used six
620 ms timings per variant in candidate/baseline/baseline/candidate order.

| Workload | Baseline ops/s | Candidate ops/s | Change |
|---|---:|---:|---:|
| Flat 1,000 sync batch | 2,754 | 3,133 | +13.8% |
| Flat 1,000 async batch | 2,720 | 3,146 | +15.7% |
| Flat 1 sync batch | 335,195 | 336,027 | +0.2% |
| Flat 1 async batch | 290,641 | 294,836 | +1.4% |
| Fresh conditional abstract document, including plan construction | 17,175 | 17,619 | +2.6% |
| Object stream, all stages | 13,568 | 14,054 | +3.6% |
| Async stream, all stages | 7,795 | 8,250 | +5.8% |
| Native Fetch GET | 122,484 | 125,814 | +2.7% |
| Native Fetch POST | 65,448 | 66,424 | +1.5% |

The async batch 1,000 ranges were 2,617–2,838 and 2,980–3,162 ops/s.
Deep narrow batch at depths 2–6 ranged from −1.6% to +1.4%, with
overlapping samples. The unchanged-transport Node controls measured
GET +0.8%, POST +5.2%, SSE +1.0% and multipart +2.8%, with overlapping
ranges and matching response hashes.

Separate 350 ms CPU and heap profiles sampled 1.14 → 0.75 MB per sync
batch 1,000 and 1.14 → 0.76 MB per async batch 1,000. Sampled allocation
for the fresh abstract-plan fixture was 179.6 → 180.2 kB/request.
[LLP 0009](../../llp/0009-execution.guide.md#field-plans) records the plan
shape.

## Cursor settlement on incremental lists

The candidate moved the accept closure to a method called directly on
synchronous iterator steps. Asynchronous steps kept a continuation.
Six 300 ms windows per variant covered 14 incremental cases, three
subscription controls and Fetch GET and POST. Synchronous stream
consumption measured 9,301 → 9,372 ops/s (+0.8%), scalar SSE 5,575 →
5,590 (+0.3%), object streams 14,651 → 14,687 (+0.2%), and async
streams 8,034 → 7,976 (−0.7%). Nested defers measured 64,720 →
62,316 (−3.7%) with overlapping ranges. All 132 focused tests passed.
[LLP 0010](../../llp/0010-incremental-delivery.guide.md).

## Editable shim conversion

The candidate reused projection callbacks for editable lists and indexed
the layout tuples instead of destructuring a layout iterator. Six
300 ms windows measured native-to-editable conversion at 568,418 →
583,570 ops/s (+2.7%), with overlapping ranges (485,819–587,885 and
565,044–593,072). Reverse conversion moved −0.4%, warm resolver-info
reads moved −0.5%, and the unchanged error-construction control
moved −2.4%. [LLP 0011](../../llp/0011-graphql-js-shim.guide.md).

## Indexed coercion slots

The candidate indexed each ordered input slot directly. The first six
430 ms windows per variant included a drifting baseline:
compiled plans improved 17.6%, compile and run 13.5%, and the warm GET
that submits no nested variables moved +16.8%. The reversed-order
rerun used six 570 ms windows per variant.

| Workload | Baseline ops/s | Candidate ops/s | Rerun change |
|---|---:|---:|---:|
| Compiled nested input plan | 26,283 | 25,767 | −2.0% |
| Compile and coerce nested input | 25,302 | 25,402 | +0.4% |
| Warm Fetch GET control | 130,846 | 132,663 | +1.4% |
| Warm Fetch POST | 71,469 | 70,794 | −0.9% |
| Fresh conditional abstract document | 18,057 | 17,954 | −0.6% |

The reference coercer controls moved +0.1% and +0.3%. Warm compiled
ranges overlapped at 25,821–26,436 and 24,458–26,372 ops/s.
[LLP 0009](../../llp/0009-execution.guide.md#field-plans).

## Combined core and transport measurements

The built baseline was `22d3183`. The candidate contained the named-type
and WebSocket changes. Six 160 ms samples per variant covered 40 built cases
spanning parsing, printing, validation, coercion, execution, introspection,
subscriptions, incremental delivery, Fetch, and shim-boundary controls.
Median change across those cases was +3.2%. None had a lower,
non-overlapping range. The Node loopback used eight 250 ms timings and
matched response hashes in all six cases.

| Workload | Baseline ops/s | Candidate ops/s | Change |
|---|---:|---:|---:|
| Flat 1,000 sync per-object execution | 1,858 | 2,282 | +22.8% |
| Flat 1,000 async batch execution | 2,750 | 3,119 | +13.4% |
| Fetch GET | 122,892 | 122,408 | −0.4% |
| Fetch POST with variables | 62,813 | 67,613 | +7.6% |
| Fetch wide JSON, 32 rows | 24,136 | 28,113 | +16.5% |
| Fetch wide JSON, 1,024 rows | 1,006 | 1,192 | +18.5% |
| Node GET | 20,055 | 19,937 | −0.6% |
| Node POST | 18,042 | 17,988 | −0.3% |
| Node SSE subscription | 13,601 | 13,801 | +1.5% |
| Node multipart stream | 11,485 | 11,503 | +0.2% |

## Profiles after the core and WebSocket changes

The LLP 0013 profiler took 120 built-case CPU and heap profiles, plus
four packed-shim profiles. The Node and WebSocket commands covered loopback
transport separately. Shares are sampled self time. Allocation figures are
sampled estimates, including allocations collected during the window.

| Workload | CPU samples | Allocation samples |
|---|---|---|
| Kitchen-sink parser | Name scanning 12.2%, value reading 9.8% | 9.6 kB per parse, mainly selections and values |
| Multiline block strings | Value normalization 46.5%, delimiter scanning 13.2% | 45.0 kB per parse, led by line splitting and argument parsing |
| Kitchen-sink printer | Rendering 32.4%, joins 12.1%, quoting 11.6% | 7.3 kB per print, led by selection rendering |
| SDL definitions printer | Rendering 59.5%, string rendering and joins each 13% | 71.9 kB per print |
| Wide validation | Visitor walk 49.2% | 65.3 kB per validation, field merging 29.8% |
| Nested variable coercion | Input coercion loop 52.8% | 108.9 kB per operation, led by the same loop |
| Flat 1,000 native execution | Completion 39.2%, dispatch 20.1% | 739 kB per operation, led by completion and dispatch |
| Conditional abstract execution, reused document | Resolver metadata 26.1%, dispatch 12.9% | 107.1 kB per operation |
| Introspection | Field merging 20.5%, dispatch 13.8% | 25.7 kB per operation, led by maps and dispatch |
| Nested defers | Completion 25.0%, platform abort reason 15.2% | 56.0 kB through all stages |
| Native subscription, 128 events | Runtime work 23.2%, GC 8.7%, field dispatch 7.0% | 1.25 MB per subscription, with pull bookkeeping 16.8% |
| Fetch POST | Parameter reading 4.6%, serialization 3.3% | 39.4 kB per request |
| Fetch wide JSON, 1,024 rows | Completion 26.1%, serialization 24.7% | 1.86 MB per request, led by result completion |
| Trusted ID warm Fetch request | Parameter reading 5.2%, serialization 3.2% | 35.5 kB per request |
| Trusted SHA-256 registration and first response | Validation walk 13.2%, digest verification 2.6% | 91.0 kB through the first response |
| Node loopback | Network write 9.1%, runtime task scheduling 3.8% | Approximately 34–44 kB per GET or POST in the paired runs |
| WebSocket loopback | Network writes 29.6%, adapter send 7.6% | Platform stream and socket frames lead sampled application allocation |
| Shim AST conversion | Editable conversion 63.6% | 6.5 kB per conversion |
| Packed shim direct GET, before accessor trial | Resolver info 44.9%, field merging 9.0% | 8.4 kB per operation |
| Packed Yoga GET, before accessor trial | Yoga cache lookup 8.9%, resolver info 4.6% | 60.7 kB per request |

The [prior printer results](core-shape-trials.md) cover the existing recursive
and string-building approaches. That report also records a plan-ordered
HTTP JSON candidate at −9.2% and −15.5% on the 32- and 1,024-row cases,
respectively. [Subscription worklist measurements](performance-audit.md)
include the single-promise-hop trial and its serial and overlapping controls.
The [projection study](llp-0014-projection-completion.md) separates
completion specialization from generated projection and includes compile
cost.

## Packed shim versus GraphQL.js

Six 330 ms samples used built packages installed in separately packed
consumer fixtures. Both Yoga modes used the same explicit Envelop engine
configuration. The two core improvements were present in the shim build.

| Workload | GraphQL.js ops/s | Packed shim ops/s |
|---|---:|---:|
| Direct prepared GET execution | 242,453 | 516,927 |
| Direct prepared async POST execution | 217,682 | 216,961 |
| End-to-end Yoga GET | 39,081 | 48,631 |
| End-to-end Yoga POST | 24,337 | 25,461 |

The direct cases time an already parsed request. The end-to-end cases
consume the response body. The native Fetch measurements in the combined
table also consume the body but were taken in a different paired recording.

## Resolver-info object-literal getters

The trial constructed five lazy own accessors directly on each info object.
It kept the same public keys, enumeration order and configurable accessors
and retained separate response path state per event. All 28 shim tests and
packed consumer probes passed.

| Packed workload | Shared descriptors ops/s | Object-literal getters ops/s | Change |
|---|---:|---:|---:|
| Direct GET | 523,361 | 493,854 | −5.6% |
| Direct async POST | 215,169 | 179,365 | −16.6% |
| Yoga GET | 50,301 | 47,080 | −6.4% |
| Yoga POST | 25,378 | 23,570 | −7.1% |

Six 450 ms timings per variant. Direct async POST ranges were
207,241–217,118 and 176,717–181,919 ops/s. From the separate six-window
shim-boundary sweep, warm default property resolution changed −1.1%,
warm execution with explicit resolver-info reads changed −0.6%, and the
unchanged native Fetch controls moved +2.5% GET and −2.0% POST.
[LLP 0011](../../llp/0011-graphql-js-shim.guide.md#shapes-at-the-boundary-decided).
