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
Separate 260 ms CPU and allocation profiles sampled 1.79 → 0.86 MB
per flat 1,000 operation and 1.52 → 0.87 MB per nested-array operation.
Standard field-view construction accounted for 28.7% and 24.6% of
sampled self time respectively. The catalog 72×48 property-read
control sampled 7.61 → 7.62 MB per operation.
[LLP 0009](../../llp/0009-execution.guide.md#metadata-free-per-object-resolvers).

## Direct stage timings

Three instrumented and three probe-disabled 190 ms windows per build.
Values are medians of the per-window mean in microseconds per operation.
The probe-disabled total still includes the loaded wrapper. Completion
timing runs once per outermost call, including recursive child work.
Other execution includes plan lookup and construction, argument coercion,
resolver dispatch, and queue work. Totals are independently sampled
medians and include harness overhead. Separate uninstrumented timings
appear in the throughput comparisons.

### Baseline

| Fixture | Parse | Validate | Variables | Other execution | Completion | Serialize | Total with probes | Total with probes off |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| flat 1 | 0.35 | 11.62 | 0.05 | 3.78 | 0.69 | 0.54 | 17.13 | 16.16 |
| flat 1000 | 0.57 | 11.91 | 0.11 | 347.19 | 235.33 | 116.61 | 708.41 | 597.27 |
| deep narrow 18 | 3.22 | 48.68 | 0.07 | 32.30 | 5.39 | 2.67 | 92.21 | 91.02 |
| few resolvers | 2.65 | 36.75 | 0.43 | 14.06 | 4.35 | 2.38 | 61.26 | 59.43 |
| nested arrays | 3.05 | 43.76 | 0.53 | 295.48 | 183.11 | 89.15 | 616.27 | 540.28 |
| catalog 12x24 | 5.81 | 71.11 | 1.98 | 133.50 | 168.13 | 64.85 | 444.53 | 384.25 |
| catalog 72x48 | 26.17 | 303.78 | 4.11 | 1,275.46 | 2,023.21 | 761.35 | 4,384.05 | 3,808.54 |
| catalog 192x1 | 62.82 | 804.20 | 2.48 | 648.94 | 198.15 | 76.14 | 1,793.36 | 1,693.50 |

### Candidate, standard resolvers

| Fixture | Parse | Validate | Variables | Other execution | Completion | Serialize | Total with probes | Total with probes off |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| flat 1 | 0.34 | 5.74 | 0.05 | 3.49 | 0.51 | 0.52 | 10.86 | 10.37 |
| flat 1000 | 0.52 | 6.08 | 0.07 | 371.55 | 208.24 | 113.95 | 700.23 | 593.81 |
| deep narrow 18 | 3.17 | 20.75 | 0.07 | 35.88 | 5.55 | 2.95 | 70.18 | 62.51 |
| few resolvers | 2.61 | 16.41 | 0.43 | 13.65 | 4.44 | 2.18 | 40.07 | 38.09 |
| nested arrays | 3.05 | 17.76 | 0.52 | 284.33 | 189.94 | 83.41 | 579.19 | 500.31 |
| catalog 12x24 | 5.79 | 27.86 | 1.44 | 141.41 | 157.89 | 67.58 | 399.92 | 348.99 |
| catalog 72x48 | 27.53 | 127.65 | 3.20 | 1,464.43 | 1,958.42 | 765.52 | 4,366.65 | 3,528.54 |
| catalog 192x1 | 63.18 | 249.98 | 1.15 | 663.32 | 197.59 | 78.66 | 1,253.00 | 1,184.40 |

The completion probe has a visible cost on large trees. The baseline
flat 1,000 total was 708 µs with probes and 597 µs with probes off.

### Largest measured stages by fixture

Shares below divide each stage median by the corresponding instrumented
total median. They describe the stage probe output.

| Fixture | Largest | Second | Third |
|---|---|---|---|
| Flat 1 after rule dispatch | Validation 52.9% | Other execution 32.1% | Serialization 4.8% |
| Catalog 192×1 after rule dispatch | Other execution 52.9% | Validation 20.0% | Completion 15.8% |
| Catalog 72×48 after rule dispatch | Completion 44.8% | Other execution 33.5% | Serialization 17.5% |

## Input key-shape trial

The candidate remembered the most recent accepted key sequence for each
compiled input-object coercer. A hit compared the current own keys in
order and still coerced every value and default. OneOf inputs used the
existing value-dependent branch. Six 320 ms timings per variant.

| Workload | Baseline ops/s (range) | Shape cache ops/s (range) | Median change |
|---|---:|---:|---:|
| Warm nested variable plan | 26,063 (23,580–26,237) | 25,605 (25,186–26,176) | −1.8% |
| Compile and coerce nested variables | 24,112 (23,857–24,171) | 24,116 (23,911–24,301) | +0.0% |
| Catalog 12×24 pipeline | 2,822 (2,766–2,851) | 2,827 (2,807–2,856) | +0.2% |
| Catalog 192×1 pipeline | 609 (574–612) | 602 (567–615) | −1.2% |

[LLP 0009](../../llp/0009-execution.guide.md#field-plans).

## Direct head-to-head

The candidate and both reference libraries shared the six 210 ms
windows reported in the validation comparison. The native column uses
the ordinary resolver contract. All pipeline figures include result
serialization.

| Workload | gqqql pipeline ops/s | GraphQL.js 17 pipeline ops/s | gqqql parse ops/s | graphql.web parse ops/s |
|---|---:|---:|---:|---:|
| flat 1 | 91,921 | 16,951 | 3,085,778 | 5,086,866 |
| flat 1000 | 1,825 | 2,436 | 3,107,903 | 5,149,356 |
| deep narrow 18 | 15,657 | 7,524 | 276,924 | 401,641 |
| few resolvers | 25,069 | 8,867 | 369,812 | 414,209 |
| nested arrays | 2,043 | 2,568 | 317,532 | 353,049 |
| catalog 12x24 | 3,139 | 2,313 | 158,515 | 191,919 |
| catalog 72x48 | 318 | 273 | 34,408 | 40,948 |
| catalog 192x1 | 818 | 527 | 13,271 | 15,551 |

## Transparent lazy resolver metadata

The trial passed a proxy through the standard per-object resolver
signature. The proxy built the normal field view on first use and
covered property lookup, enumeration, property descriptors, and
mutation. The view stayed unbuilt when a callback ignored its fourth
argument. The 161 focused execution, runner, and shim tests passed.

Six 230 ms timings per variant used alternating build order. The
path-and-signal fixture reads both values from the field view. The
shim fixtures invoke the ordinary metadata-bearing native resolver.

| Workload | Ordinary field view ops/s (range) | Lazy proxy ops/s (range) | Median change |
|---|---:|---:|---:|
| Flat 1,000 pipeline, metadata ignored | 1,531 (1,330–1,727) | 1,267 (1,182–1,294) | −17.2% |
| Nested arrays pipeline, metadata ignored | 1,641 (1,539–1,865) | 1,455 (1,414–1,482) | −11.3% |
| Flat 1,000, path and signal read | 1,878 (1,586–2,177) | 203 (189–209) | −89.2% |
| Shim, resolver info read | 148,256 (141,107–149,831) | 49,524 (49,059–50,548) | −66.6% |

[LLP 0009](../../llp/0009-execution.guide.md#metadata-free-per-object-resolvers).

## Resolver view construction

The accessor-literal trial built the normal resolver view as one object
literal, with an own `signal` accessor. The baseline used a shared getter
descriptor and assigned the per-position methods separately. Both builds
derived paths and abort signals on demand. Each variant ran six 210 ms
windows in baseline/trial/trial/baseline order.

| Workload | Baseline ops/s (range) | Accessor literal ops/s (range) | Median change |
|---|---:|---:|---:|
| Flat 1,000 pipeline, metadata ignored | 1,760 (1,747–1,777) | 823 (788–846) | −53.3% |
| Flat 1,000, method resolver | 2,870 (2,826–2,907) | 1,414 (1,186–1,455) | −50.7% |
| Flat 1,000, path and signal read | 2,222 (2,197–2,243) | 988 (832–1,059) | −55.5% |
| Flat 1,000, async resolver | 2,227 (2,084–2,252) | 1,113 (997–1,237) | −50.0% |
| Flat 1,000, property access | 4,186 (4,029–4,265) | 4,245 (3,769–4,320) | +1.4% |
| Shim, resolver info read | 146,609 (143,345–150,260) | 121,126 (105,872–123,762) | −17.4% |

The shared-descriptor trial put a placeholder for `signal` into the
initial view and replaced it with the baseline getter descriptor.
It included the per-position methods in the initial object. It used
the same six-window schedule in a separate session.

| Workload | Baseline ops/s (range) | Shared descriptor ops/s (range) | Median change |
|---|---:|---:|---:|
| Flat 1,000 pipeline, metadata ignored | 1,766 (1,737–1,771) | 1,004 (986–1,017) | −43.2% |
| Flat 1,000, method resolver | 2,898 (2,789–2,918) | 1,778 (1,711–1,793) | −38.7% |
| Flat 1,000, path and signal read | 2,194 (2,004–2,222) | 1,460 (1,402–1,475) | −33.5% |
| Flat 1,000, async resolver | 2,239 (2,222–2,261) | 1,355 (1,336–1,379) | −39.5% |
| Flat 1,000, property access | 4,209 (4,046–4,285) | 4,234 (4,208–4,317) | +0.6% |
| Shim, resolver info read | 145,803 (134,976–150,882) | 145,941 (141,376–149,032) | +0.1% |

The fork trial allocated one frozen prototype per field group on its
first resolver call. The prototype held the plan, arguments and
variables. Each callback received a distinct object with its own
position-bound path and cancellation methods. Plan and request data
were inherited, so an object spread omitted them. Six 230 ms windows
per variant ran in trial/baseline/baseline/trial order.

| Workload | Baseline ops/s (range) | Forked view ops/s (range) | Median change |
|---|---:|---:|---:|
| Flat 1 pipeline | 87,453 (81,523–93,478) | 76,236 (75,837–77,855) | −12.8% |
| Flat 1,000 pipeline, metadata ignored | 1,729 (1,722–1,737) | 1,803 (1,744–1,843) | +4.3% |
| Deep narrow 18 pipeline | 15,940 (15,607–16,227) | 10,456 (10,379–10,555) | −34.4% |
| Nested arrays pipeline | 2,040 (2,020–2,061) | 1,865 (1,783–1,985) | −8.6% |
| Flat 1,000, path and signal read | 2,193 (2,144–2,221) | 2,182 (2,166–2,218) | −0.5% |
| Flat 1,000, property access | 4,217 (4,162–4,342) | 4,196 (4,092–4,229) | −0.5% |
| Shim, resolver info read | 147,840 (146,683–150,424) | 80,813 (79,848–83,970) | −45.3% |

[LLP 0009](../../llp/0009-execution.guide.md#metadata-free-per-object-resolvers).

## Isolated subsystem trials

The trials started from `a7fffca`. Each used built ESM and six 230 ms
windows per variant, ordered baseline/trial/trial/baseline. Final
timings ran serially on the Apple M3 Ultra with Node 22.23.5.

### Parser field suffixes

The first trial consumed an already recognized field suffix punctuator
and shared the rest of the grammar production. The initial 41-case run
also saw unchanged graphql.web parsing move by −35.2% on nested arrays.
The following rerun used six 320 ms windows per build in reversed order.
All graphql.web control ranges overlapped.

| Workload | Baseline ops/s (range) | Trial ops/s (range) | Median change |
|---|---:|---:|---:|
| Introspection | 178,345 (170,457–182,339) | 185,186 (183,200–188,633) | +3.8% |
| Order dashboard | 73,548 (72,174–74,658) | 77,235 (76,316–78,150) | +5.0% |
| Catalog 72×48 parse | 33,401 (32,426–33,506) | 36,284 (35,724–36,550) | +8.6% |
| Long comments | 18,963 (18,909–19,052) | 14,506 (9,638–19,254) | −23.5% |
| Whitespace | 89,094 (87,752–89,866) | 73,949 (53,710–91,668) | −17.0% |

The long-comment trial processes produced two distinct ranges
(9,638–9,786 and 19,225–19,254 ops/s). A follow-up restored the
original body of the generic lexer punctuator function and kept
the field suffix changes. Six 290 ms windows per build used the
same reversed order.

| Workload | Baseline ops/s (range) | Follow-up ops/s (range) | Median change |
|---|---:|---:|---:|
| Introspection | 184,790 (173,788–186,641) | 169,369 (147,276–207,520) | −8.3% |
| Long comments | 18,944 (18,569–18,968) | 17,062 (14,419–19,327) | −9.9% |
| Whitespace | 90,367 (88,833–90,879) | 79,779 (68,072–91,969) | −11.7% |
| Deep selections | 165,577 (161,720–168,023) | 190,477 (186,381–191,764) | +15.0% |
| Catalog 192×1 parse | 12,602 (11,692–12,968) | 13,995 (13,930–14,193) | +11.1% |

[LLP 0006](../../llp/0006-query-parser.guide.md#design-notes).

### Default field merging eligibility

The trial omitted the usual field-merge walk if selection sets seen by
the default validator had distinct local response keys and no spreads.
The standalone merge case used the existing rule implementation.

| Workload | Baseline ops/s (range) | Trial ops/s (range) | Median change |
|---|---:|---:|---:|
| Wide validation | 39,120 (37,979–39,367) | 42,660 (41,750–43,355) | +9.1% |
| Deep validation | 29,005 (27,671–29,927) | 33,512 (32,960–34,378) | +15.5% |
| Invalid selections validation | 36,293 (32,316–36,891) | 38,811 (37,970–40,074) | +6.9% |
| Overlapping fragments validation | 11,820 (11,454–11,928) | 11,385 (10,995–11,961) | −3.7% |
| Overlapping fragments, standalone merging | 21,560 (20,351–22,191) | 21,476 (21,183–21,811) | −0.4% |
| Catalog 192×1 pipeline | 814 (800–832) | 817 (785–834) | +0.5% |
| Catalog 72×48 pipeline | 325 (310–331) | 324 (308–333) | −0.3% |

Overlapping fragments measured −4.0% in the combined rerun and −5.8%
when both variants used the same checkout. A refined schedule kept
the existing merger dispatch on documents with named fragments.
Six 260 ms windows per build used reversed order.

| Workload | Baseline ops/s (range) | Refined ops/s (range) | Median change |
|---|---:|---:|---:|
| Wide validation | 36,920 (33,686–38,985) | 42,955 (42,319–44,384) | +16.3% |
| Deep validation | 29,315 (26,857–29,726) | 34,632 (34,017–35,182) | +18.1% |
| Overlapping fragments validation | 11,820 (11,111–11,997) | 11,966 (11,683–12,105) | +1.2% |
| Deep narrow 18 pipeline | 15,689 (14,833–16,159) | 16,869 (15,022–17,159) | +7.5% |

[LLP 0008](../../llp/0008-validation.guide.md#field-merging-eligibility-in-the-default-walk).

### Breadth queue group reuse

The trial appended consecutive object completions to the most recent
pending group when the depth, scope and concrete type all matched.

| Workload | Baseline ops/s (range) | Trial ops/s (range) | Median change |
|---|---:|---:|---:|
| Flat 1,000 native execution | 4,241 (4,197–4,267) | 4,443 (4,282–4,484) | +4.8% |
| Flat 1,000 batch execution | 3,280 (3,167–3,312) | 3,385 (3,351–3,467) | +3.2% |
| Lazy list 1,000 native execution | 2,817 (2,714–2,846) | 2,924 (2,908–2,936) | +3.8% |
| Flat 1,000 pipeline | 1,736 (1,712–1,767) | 1,758 (1,702–1,769) | +1.3% |
| Catalog 72×48 pipeline | 299 (290–308) | 301 (290–307) | +0.6% |
| Object stream, consume stages | 14,478 (14,103–14,698) | 14,105 (13,729–14,189) | −2.6% |
| Subscription, 128 events | 5,778 (5,688–5,902) | 5,690 (5,588–5,782) | −1.5% |

[LLP 0009](../../llp/0009-execution.guide.md#executor).

## Mixed sweep

The [523-case matrix](direct-pipeline-matrix.csv) extends the earlier
[413-case screen](core-performance-second-pass.md#head-to-head-reference-results).
Each build recorded three 65 ms windows per workload through
`bench:measure all`. It includes the 34 execution shapes, their resolver
modes, parser and validation references, coercion, subscriptions,
incremental delivery, and cached Fetch controls.

Forty rows in the first sweep had non-overlapping ranges and median drops
above 4%, including unchanged reference implementations. The native
query-parser ESM artifacts compared byte for byte. A focused rerun
changed build order to candidate/baseline/baseline/candidate and used
six 230 ms samples per variant across the native flagged rows and
controls. Every rerun range overlapped. Selected rerun rows follow.

| Workload | Baseline ops/s (range) | Candidate ops/s (range) |
|---|---:|---:|
| Long comments | 14,037 (9,420–18,729) | 13,836 (9,572–18,614) |
| Flat 1,000 sync per-object | 2,238 (2,209–2,259) | 2,225 (2,145–2,255) |
| Flat 1,000 async per-object | 1,493 (1,482–1,504) | 1,459 (1,450–1,484) |
| Tree in list 1×10 sync per-object | 267,003 (260,810–269,721) | 262,057 (242,816–270,202) |
| Nested arrays async batch | 3,422 (3,243–3,454) | 3,431 (3,388–3,461) |
| Unchanged graphql.web kitchen-sink control | 258,841 (253,841–259,208) | 257,924 (249,580–261,853) |

## Combined subsystem screen

The [combined matrix](subsystem-trials-matrix.csv) compares the
`a7fffca` baseline with the refined validation schedule and breadth-queue
reuse at `85c06d5`. The initial screen ran 566 cases from
`bench:measure all,pipeline,shim-engine,shim-boundary`, with three 65 ms
windows per build. The confirmation ran 68 cases with six 230 ms windows,
in candidate/baseline/baseline/candidate order. Both recordings used a
single checkout with the validation and execution ESM bundles swapped.

| Confirmed case | Baseline ops/s (range) | Combined ops/s (range) | Median change |
|---|---:|---:|---:|
| Wide validation | 37,233 (35,869–38,295) | 42,175 (40,620–43,698) | +13.3% |
| Deep validation | 29,055 (28,672–29,325) | 32,660 (29,958–34,571) | +12.4% |
| Overlapping fragments validation | 11,806 (11,506–11,976) | 11,346 (10,658–11,412) | −3.9% |
| Flat 1,000 batch execution | 3,247 (3,049–3,333) | 3,511 (3,364–3,587) | +8.1% |
| Lazy list 1,000 native execution | 2,830 (2,729–2,841) | 2,926 (2,898–2,975) | +3.4% |
| Flat 1,000 direct pipeline | 1,732 (1,701–1,741) | 1,758 (1,749–1,779) | +1.5% |
| Catalog 72×48 direct pipeline | 294 (282–303) | 303 (296–309) | +3.1% |

In separate 210 ms heap profiles, the refined wide validator sampled
52,022 → 31,225 bytes per operation and the deep validator
92,363 → 39,496. Overlapping-fragment validation sampled
136,002 → 136,177. The flat 1,000 native execution profile sampled
738,764 → 737,168 bytes per operation with the breadth-queue change.
