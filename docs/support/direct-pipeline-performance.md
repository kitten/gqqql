# Direct GraphQL pipeline measurements

The fixtures, stage boundaries, and commands are described in
[LLP 0013](../../llp/0013-benchmark-harness.guide.md#direct-graphql-pipeline).

Apple M3 Ultra, Node 22.23.5, built ESM. The unmodified build was
`5841a46`. Timed cases built schemas outside the loops and checked the
exact result bytes before timing.

## Sticky name token trial

The candidate scanned names with a sticky ASCII token expression and
returned the matched string. Each pair contributed three 160 ms windows
per process, with baseline/candidate/candidate/baseline order.

| Parser workload | Code-unit loop ops/s (range) | Sticky token ops/s (range) | Median change |
|---|---:|---:|---:|
| Kitchen sink | 240,350 (194,759–286,789) | 169,499 (156,221–172,445) | −29.5% |
| Introspection | 210,758 (168,809–251,854) | 158,535 (153,539–163,833) | −24.8% |
| Order dashboard | 81,817 (66,278–100,200) | 57,124 (54,389–57,880) | −30.2% |
| Many small operations | 89,692 (64,019–114,844) | 52,555 (52,036–55,975) | −41.4% |
| Deep selections | 151,664 (136,184–164,612) | 93,879 (90,391–107,387) | −38.1% |

The parser and SDL parser suites passed on the candidate.
[LLP 0006](../../llp/0006-query-parser.guide.md#design-notes).

## JSON fragments at completion

The experimental `executeJSON` entry point stored already-escaped
scalar fragments when completion wrote a result slot. It assembled
the container punctuation after settlement, with null propagation able
to replace a slot before the final join. The earlier plan-ordered trial
stored raw leaf values until the final encoder. This trial covered
ordinary GraphQL results on the direct pipeline; streamed responses
were outside its entry point. Registered scalar hooks used native
object completion and serialization. Six 260 ms timings per variant
used authored byte preflights and baseline/candidate/candidate/baseline
order.

| Direct workload | Object and stringify ops/s (range) | Completion fragments ops/s (range) | Median change |
|---|---:|---:|---:|
| Flat 1 | 60,890 (54,947–62,650) | 62,319 (62,056–62,964) | +2.3% |
| Flat 1,000 | 1,802 (1,774–1,823) | 1,629 (1,605–1,669) | −9.6% |
| Nested arrays | 1,991 (1,976–2,000) | 1,938 (1,720–1,986) | −2.7% |
| Catalog 72×48 | 301 (298–310) | 277 (268–281) | −8.2% |
| Catalog 192×1 | 598 (591–605) | 604 (602–608) | +1.1% |

[LLP 0009](../../llp/0009-execution.guide.md#executor).

## Routed default validation

Six 210 ms samples per built variant, in baseline/candidate/candidate/baseline
order. The candidate used the shipped rule-registration table. The standard
resolver contract was in use in both variants.

| Workload | Baseline ops/s (range) | Candidate ops/s (range) | Median change |
|---|---:|---:|---:|
| Validate wide | 17,526 (17,120–17,713) | 38,255 (36,577–39,101) | +118.3% |
| Validate deep | 10,046 (8,974–10,220) | 29,030 (28,055–29,740) | +189.0% |
| Validate invalid selections | 16,790 (16,283–17,171) | 34,573 (34,107–36,855) | +105.9% |
| Validate directives and input objects | 2,677 (2,630–2,684) | 8,062 (7,777–8,395) | +201.1% |
| Validate overlapping fragments | 4,645 (4,537–4,715) | 11,918 (10,920–12,072) | +156.6% |
| Pipeline flat 1 | 59,561 (58,454–61,247) | 91,921 (90,240–95,923) | +54.3% |
| Pipeline deep narrow 18 | 10,797 (10,659–11,124) | 15,657 (14,794–15,966) | +45.0% |
| Pipeline catalog 192×1 | 574 (569–583) | 818 (813–828) | +42.4% |
| Pipeline catalog 72×48 | 294 (287–301) | 318 (314–322) | +8.1% |

The warm Fetch controls used the existing caches. GET measured 127,982 →
127,218 ops/s and async POST 68,238 → 68,802. Their sample ranges overlapped.
[LLP 0008](../../llp/0008-validation.guide.md#dispatch-for-default-rules).

## Metadata-free resolver trial

Regular and metadata-free registries were measured on the same final
build with scheduled validation enabled. Six 260 ms samples per variant
used the same ABBA process order. Both variants used identical resolver
functions, source inputs and serialized preflights.

| Pipeline workload | Standard ops/s (range) | Plain ops/s (range) | Median change |
|---|---:|---:|---:|
| Flat 1 | 95,176 (87,618–96,199) | 99,610 (98,666–101,614) | +4.7% |
| Flat 1,000 | 1,848 (1,818–1,857) | 3,003 (2,990–3,029) | +62.4% |
| Deep narrow 18 | 16,589 (16,311–16,719) | 17,672 (17,312–17,829) | +6.5% |
| Few resolvers | 26,568 (25,284–26,943) | 26,666 (25,726–27,108) | +0.4% |
| Nested arrays | 2,128 (2,105–2,143) | 3,122 (3,096–3,141) | +46.7% |
| Catalog 72×48, property-read control | 325 (323–330) | 320 (305–328) | −1.7% |

The separate prototype before scheduled validation measured 1,831 →
2,960 ops/s on flat 1,000 and 1,991 → 2,928 on nested arrays.
[LLP 0009](../../llp/0009-execution.guide.md#metadata-free-per-object-resolvers).
