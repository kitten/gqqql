# Breadth and traversal trial measurements

The baseline is native code from `4dda51c`, built in the shared
benchmark checkout at `9f26c1d`. The studies ran serially on an
Apple M3 Ultra with Node 22.23.5. On each comparison the fixtures
and dependencies came from the same checkout. The runner swapped
the candidate packages' ESM and CommonJS files before starting a
fresh Node process.

## Dispatch and completion

The five execution candidates each ran 561 cases in three 50 ms
windows per build. The focused reruns used six 190 ms windows per
build and candidate/baseline/baseline/candidate order.

| Candidate and workload | Baseline ops/s (range) | Candidate ops/s (range) | Median change |
|---|---:|---:|---:|
| Argumentless dispatch, deep narrow 18 pipeline | 16,078 (15,683–16,209) | 18,488 (18,229–18,752) | +15.0% |
| Argumentless dispatch, stream items with arguments | 6,243 (6,045–6,598) | 6,073 (5,944–6,152) | −2.7% |
| Grouped settlement, flat 10,000 async per-object | 94 (89–95) | 118 (112–120) | +25.9% |
| Grouped settlement, deep narrow 18 async per-object | 38,242 (37,634–39,155) | 35,812 (34,903–36,510) | −6.4% |
| Grouped settlement, catalog 72×48 pipeline | 303 (297–311) | 276 (270–279) | −8.8% |
| Primitive leaf completion, flat 10,000 sync per-object | 198 (191–206) | 216 (210–219) | +8.9% |
| Primitive leaf completion, implicit abstract result 1,000 | 3,317 (3,303–3,363) | 3,610 (3,572–3,630) | +8.8% |
| Single-group wave, deep narrow 18 sync per-object | 45,375 (44,105–47,622) | 48,932 (48,303–49,184) | +7.8% |
| Single-group wave, catalog 72×48 pipeline | 294 (291–308) | 302 (294–313) | +2.8% |

## Pending cancellation index

The synthetic workload creates nullable list items and starts a
pending resolver before a sibling fails. The preflight checks that
every item becomes null and that one error is produced per item.
Each build ran six 230 ms windows, in baseline/candidate/candidate/baseline
order.

| Workload | Baseline ops/s (range) | Indexed ops/s (range) | Median ratio |
|---|---:|---:|---:|
| 1,000 null items with pending siblings | 83.13 (79.06–84.16) | 957.22 (936.43–976.80) | 11.5× |
| 10,000 null items with pending siblings | 1.16 (1.07–1.41) | 66.05 (63.64–68.01) | 56.8× |

The focused rerun on 128 rows with pending siblings and abort
listeners measured 1,485 (1,451–1,492) → 1,727 (1,709–1,738) ops/s,
a 16.3% median increase.

[LLP 0009](../../llp/0009-execution.guide.md#extent-of-breadth-in-execution).

## Shim introspection scan

Each process prepared distinct document identities. It timed first
execution and a second pass over the same documents separately. The
four fixtures checked result bytes before timing. The table shows
twelve laps per build after warmup, each executing 1,000 documents
serially. The larger documents include another operation with a
128-item literal argument.

| Workload | Baseline ops/s (range) | Specialized ops/s (range) | Median change |
|---|---:|---:|---:|
| Cold plain non-introspection document | 241,205 (103,305–336,648) | 240,265 (128,175–426,129) | −0.4% |
| Cold argument-heavy non-introspection document | 165,950 (60,805–198,138) | 291,992 (70,461–442,862) | +75.9% |
| Cold introspection in first operation | 147,888 (55,487–172,026) | 143,694 (67,642–178,830) | −2.8% |
| Cold introspection after argument-heavy operation | 107,443 (84,141–119,618) | 157,091 (133,760–181,150) | +46.2% |
| Warm introspection after argument-heavy operation | 232,431 (172,587–245,056) | 226,078 (69,691–251,122) | −2.7% |

[Generic visitor inventory](../../llp/0006-query-parser.guide.md#generic-visitor-call-sites).

## Field merge visitation

Four recurring spreads reach 9 or 69 scopes in the two fixtures.
The cases measure the isolated merge rule and the default rule set.
Each representation ran six 230 ms windows in two opposite orders.
The number mask was exercised only on the 9-scope fixture.

| Fixture and rule set | Set ops/s (range) | Uint32Array ops/s (range) | bigint ops/s (range) | Number ops/s (range) |
|---|---:|---:|---:|---:|
| 9 scopes, merge only | 104,984 (104,108–106,056) | 109,896 (109,471–111,412) | 107,018 (106,546–107,707) | 109,531 (103,726–111,416) |
| 9 scopes, all rules | 59,025 (57,468–59,950) | 60,261 (57,468–61,484) | 59,407 (58,460–59,614) | 59,951 (59,401–61,229) |
| 69 scopes, merge only | 5,826 (5,711–5,881) | 7,202 (6,530–7,280) | 5,860 (5,715–5,907) | — |
| 69 scopes, all rules | 4,377 (4,315–4,452) | 5,210 (5,040–5,228) | 4,439 (4,392–4,462) | — |

Separate 200 ms Inspector runs sampled JavaScript heap allocations
at 1 KiB intervals, including objects collected during each run.

| Fixture and rule set | Set bytes/op | Uint32Array bytes/op | bigint bytes/op | Number bytes/op |
|---|---:|---:|---:|---:|
| 9 scopes, merge only | 32,458 | 30,898 | 33,298 | 30,652 |
| 9 scopes, all rules | 50,347 | 49,006 | 51,188 | 48,811 |
| 69 scopes, merge only | 727,038 | 650,734 | 799,589 | — |
| 69 scopes, all rules | 854,527 | 775,280 | 922,660 | — |

[Traversal state inventory](../../llp/0008-validation.guide.md#traversal-state-inventory).

## Validation reference scheduling

The validator trial ran 51 initial cases and 14 focused cases.
The focused measurements used six 190 ms windows per build in
candidate/baseline/baseline/candidate order.

| Workload | Baseline ops/s (range) | Trial ops/s (range) | Median change |
|---|---:|---:|---:|
| Wide validation | 42,610 (40,872–43,826) | 44,552 (44,067–46,249) | +4.6% |
| Deep validation | 34,380 (32,966–34,812) | 35,634 (35,020–36,243) | +3.6% |
| Directives and input objects | 8,572 (8,475–8,606) | 8,981 (8,713–9,102) | +4.8% |
| Invalid selections | 39,920 (39,045–40,246) | 42,641 (41,480–42,751) | +6.8% |
| Overlapping fragments | 11,803 (11,440–12,201) | 11,855 (11,495–12,212) | +0.4% |
| Flat 1 direct pipeline | 95,488 (90,503–96,609) | 100,772 (80,924–108,824) | +5.5% |
| Catalog 72×48 direct pipeline | 327 (319–334) | 334 (315–335) | +2.0% |

[LLP 0008](../../llp/0008-validation.guide.md#traversal-and-scheduling-inventory).

## Specialized visitor calls

Each row compares one replacement against the generic walk. Default
validation ran six 220 ms windows. The shim spread tests each ran six
230 ms windows, and preflight checked discovered fragment names
and their order. The argument-heavy fixture contained 12 selection
branches, each with a 128-item literal list.

| Call site and workload | Generic ops/s (range) | Specialized ops/s (range) |
|---|---:|---:|
| Default validation, wide | 43,349 (42,133–43,874) | 45,688 (44,161–47,448) |
| Default validation, deep | 33,960 (33,278–34,457) | 37,495 (36,802–37,895) |
| Default validation, overlapping fragments | 11,357 (10,658–11,610) | 12,573 (12,309–12,678) |
| Shim operation separation, small | 95,959 (94,472–97,004) | 394,307 (389,398–398,651) |
| Shim operation separation, argument-heavy | 4,182 (3,730–4,261) | 157,125 (152,810–158,419) |
| Shim spread collection, small | 211,655 (205,004–214,237) | 1,407,773 (1,363,033–1,434,135) |
| Shim spread collection, argument-heavy | 4,204 (4,077–4,362) | 236,209 (222,573–242,627) |
