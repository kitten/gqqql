# Breadth and traversal trial measurements

The baseline is native code from `4dda51c`, built in the shared
benchmark checkout at `9f26c1d`. The studies ran serially on an
Apple M3 Ultra with Node 22.23.5. On each comparison the fixtures
and dependencies came from the same checkout. The runner swapped
the candidate packages' ESM and CommonJS files before starting a
fresh Node process.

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
