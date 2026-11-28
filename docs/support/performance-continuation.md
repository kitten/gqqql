# Continuous performance trials

Baseline `22d3183`, built ESM on Apple M3 Ultra with Node 22.23.5. CPU and
heap profiles use warm workloads from LLP 0013. Candidate decisions use
paired runs in baseline/candidate/candidate/baseline order. Changes to
request guarantees or observable results are excluded from comparisons.

## SHA-256 registration barrier

Rejected. The candidate cleared the registration promise only after every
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

Rejected. The candidate added an opt-in visitor mode without path tracking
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

Rejected. A 128-byte lookup table replaced the ASCII range checks after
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

Rejected. The experimental `prepareExecution` factory bound a validated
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

Rejected. The trial retained the most recent successfully parsed Host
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
