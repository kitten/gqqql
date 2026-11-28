# Closure completion and singleton scheduling

Measured on 2026-11-28 against the built interpreter at `8f87326` on
Apple M3 Ultra, Node 22.23.5, arm64 Darwin 27.0.0 and Low Power Mode off.
The two trials follow the closure control in
[LLP 0014's experiment](llp-0014-projection-completion.md) and the
singleton-level option in LLP 0009.

## What changed in the trials

- **Completion closures.** Build one completion function for a type
  reference on first use under a schema. The function captures the
  known leaf or object type, or the list item type and item completion
  function. The existing completion entry still checks positions,
  lazy values, thenables, exceptions and null propagation. The field
  resolves its completion function before looping over parents. This
  covers synchronous and asynchronous object and batch resolution in one
  interpreter.
- **Field groups.** Cache concrete field groups by selection scope and
  concrete type when inclusion does not consult request variables.
  Variable-driven scopes and incremental partitions still use existing
  collection. In the original combined trial, the collector checks for
  variable dependencies separately. In the groups-only trial it records
  the dependency while reading the existing inclusion directive.
- **Singleton slot.** While a single object is ready, store its work
  record directly. Two ready objects trigger promotion to the original
  depth, scope and concrete-type maps, seeded with the older record.
  In the first variant the engine can use the slot again when the maps
  become empty. In the adaptive variant it allocates the maps only at
  first promotion and keeps them for the rest of that execution.
  Both variants retain the existing wave boundaries, lazy drain and
  mutation checks. An eager recursive descent could run a child's
  resolver before a ready sibling. The trials drain the singleton at
  the same scheduler boundary as an ordinary one-record wave.

## Measurement

The timing driver uses LLP 0013's existing authored execution fixtures,
output preflight, rotating sample windows and latency statistics. All
entrants use built ES modules. A second independently loaded copy of
the same baseline estimates runtime drift. The first screen ran 12
shapes in six modes, including fresh-plan sync and async per-object
execution. The decomposition repeated six shapes in four modes. The
confirmation split the selected shapes into small process groups to
reduce carry-over from large arrays and promise-heavy cases.

For fresh-plan measurements, the parsed document gets a new top-level
identity on every call. This forces a fresh execution plan and scope
cache under the existing schema. The timing includes grouping, coercion
setup and any new completion handlers. Parsing and schema construction
are excluded so their cost cannot hide a first-execution difference.

## Completion outcome

[Execution design](../../llp/0009-execution.guide.md#field-plans). The combined prototype gained a
median 27.9% on synchronous batch workloads in the 12-shape screen,
while its median fresh-plan asynchronous per-object throughput fell
8.0%. The warm result mixes two effects. The decomposition shows
that static field-group reuse saves request work and accounts for
most of the first-plan cost on very small queries. On flat 1 sync
per-object, group caching alone was 34.2% faster warm and 11.1%
slower with a fresh plan. In the allocation sample it raised the
fresh-plan allocation from 14,836 to 15,245 bytes per request.

Completion closures alone preserved several useful wins in isolated
processes. Flat 1,000 sync per-object gained 13.1% warm and 16.0%
with a fresh plan using already bound output types. Nested arrays
gained 11.9% warm and 12.6% with a fresh plan. In the separate flat
1,000 async batch confirmation, they gained a paired median 24.0%.
The sampled allocation for that workload fell from 1,146,980 bytes
per operation to 753,240. Generic completion was the top CPU frame
in the baseline. With closures the list loop called a captured item
handler and avoided repeated return-type dispatch.

The first-plan result for a known schema does not charge the first
type bindings. A second experiment gives each call a new schema
identity as well as a new document identity. The prepared type data
stays the same, so the timing isolates execution setup from schema
construction. On flat 1, fresh type bindings reduced sync per-object
throughput 17.1% and async throughput 14.0%. The corresponding duplicate
controls were +0.9% and −1.7%. Flat 1 warm sync was already within
0.2% of baseline in the isolated measurements. Introspection and
few-resolver one-offs also lost throughput when the handler cache
started empty. The extra schema and type cache entries and closure
construction are paid before the first result can use them. The
warm large-list gains did not justify that default-path cost.

### Deferred handler construction follow-up

The bounded follow-up used the same host and built interpreter at
`2183ae8`. It tested demand-based construction. A type qualifies
after at least eight live field positions or eight consumed list
items. The first qualifying encounter records the type, and the
second builds a schema-scoped completion closure. The closures cover
named scalar, enum and object results. The interpreter still
handles list iteration, abstract types, errors, lazy values and
cancellation. Narrow requests skip the handler cache. This trial
keeps the existing field-group collection.

No work transfers into schema construction. The baseline and trial
schema ESM builds have identical hashes. LLP 0013's timing driver
measured the schema builder with prepared SDL trees and a duplicate
baseline, in three 250 ms windows.

| Schema build | Baseline median p50 | Trial median p50 |
|---|---:|---:|
| Small execution fixture | 129.71 µs | 130.29 µs |
| Validation fixture | 260.50 µs | 261.33 µs |

The warm flat 1,000 async batch confirmation gained 13.9%. The old
eager-on-first-use code gained 17.6% in the same initial screen,
compared with 13.9% for the deferred trial. On the warm flat 1,000
async batch profile, sampled allocation rose from 1,140,393 to
1,165,970 bytes per operation. The compiled `finish` frame was
present in the sample. The previous trial's allocation reduction
did not carry over.

In the single-item first-request check, each execution gets a fresh
schema and document identity. Three processes per variant ran three
470 ms windows, with only that fixture loaded. Baseline throughput
was 249,449 ops/s and the deferred trial measured 246,340 ops/s
(−1.2%). The individual windows overlapped. The new guard avoids
constructing type handlers on this fixture and removes the large
first-use penalty measured in the previous trial.

The full execution sweep covered all 34 shapes in four resolver
modes with both warm and fresh schema and document identities.
Each engine ran in two independent processes, in baseline, trial,
trial, baseline order. Each case had three 52 ms windows per
process. This retains the mix of plans, resolver modes and output
types from LLP 0013. Runner, subscription, incremental and
remaining phases and the six direct Node workloads ran in the
same process order.

The cold tree in list 1 × 100 sync batch row dropped from 35,265 to
24,447 ops/s (−30.7%) in the full sweep. The two baseline process
medians were 35,503 and 35,252 ops/s. The trial medians were
25,359 and 23,535. A smaller three-shape rerun with longer windows
reduced the batch shortfall to 3.4%. The isolated per-object
version was 1.1% slower and its windows overlapped. The slower
batch result therefore depends on the execution mix. The first
request can still pay for cache enrolment on a wide result, and
all requests pass through the added completion dispatch. The
measurements do not isolate which part of the dispatch change
caused the mixed-workload loss.

Wide Fetch JSON with 1,024 rows improved 8.4%, and ordinary Fetch
GET and POST stayed within 0.5%. The native Node cases returned
the same body digests. The full host sweep showed a 3.6% dip on
scalar SSE. An isolated rerun in three processes per engine gave
5,497 ops/s for the baseline and 5,536 for the trial, with overlapping
windows.

Decision after the retry is to keep the existing completion path.
Deferred construction avoided the large single-item first-use
penalty and left schema construction unchanged. The warm gain
came with a repeatable cold batch loss in the mixed suite. The
[benchmark matrix](interpreter-final-matrix.csv) records the
`retry-` measurements, with tail latency and sample counts. The
bounded prototype is available locally at `032e28f` on
`@kitten/experiment/hot-completion`. The same branch supplies the
execution and schema timing drivers. Set
`GQQQL_INTERP_COLD_SCHEMA=1` for the first-use measurement or pass
`schema` to the driver to repeat the schema-build comparison.

## Singleton outcome

[Breadth scheduler](../../llp/0009-execution.guide.md#executor). The adaptive slot sped up deep narrow 18 by
6.7% warm and 7.6% with a fresh plan in the isolated sync per-object
runs. Its warm flat 1,000 and flat 10,000 results were 11.5% and 11.7%
slower. The narrow workload dropped from 94,985 sampled bytes per
operation to 82,068. Flat 1,000 stayed around 2.03 MB under both
engines. The profile of the wide case still concentrates on
resolver-field construction and completion. It shows no matching
allocation increase, so queue allocation on promotion alone does
not explain the throughput loss.

A third variant moves singleton promotion into a small cold helper
and separates ordinary wave insertion from the promotion logic.
This tests the effect of the extra hot enqueue code while keeping
the same scheduling rules. The paired screen exposed large swings
even between two copies of the interpreter, so the final check
measured each engine in separate processes in base, candidate,
candidate, base order.

| Sync per-object workload | Baseline ops/s | Split promotion ops/s | Change |
|---|---:|---:|---:|
| Deep narrow 18, warm | 47,014 | 50,330 | +7.1% |
| Deep narrow 18, fresh plan | 30,848 | 32,411 | +5.1% |
| Lazy list 1,000, warm | 2,657 | 2,878 | +8.3% |
| Flat 1,000, warm | 2,121 | 2,090 | −1.5% |
| Flat 10,000, warm | 189 | 182 | −3.6% |
| Flat 10,000, fresh plan | 180 | 183 | +1.7% |

The narrower enqueue path recovered most of the wide-case loss.
On the flat 10,000 warm row, the six baseline windows ranged from
187.5 to 191.2 ops/s. The six split-promotion windows ranged from
181.6 to 184.7 ops/s. The performance criterion requires every
workload to stay within noise, so the narrow gains did not clear
the adoption gate. All timed execution fixtures checked their
complete outputs before measurement.

## Host checks

The LLP 0013 phase sweep ran the base, completion-only and adaptive
singleton engines twice each in reverse order. The phase runner used
three 55 ms samples per process. The Node HTTP runner used four 160 ms
samples per process and sampled allocation separately. ESM consumers
load the selected execution entry, so Yoga on graphql-js and other
unchanged reference cases serve as controls. The six Node HTTP
fixtures returned identical body digests across all three engines.

| Workload | Baseline ops/s | Completion closures ops/s | Singleton slot ops/s |
|---|---:|---:|---:|
| Fetch GET | 119,525 | 121,815 | 122,233 |
| Fetch POST | 60,903 | 62,783 | 64,673 |
| Fetch JSON, 1,024 rows | 1,049 | 1,266 | 1,039 |
| 128 subscription events | 5,618 | 5,511 | 6,281 |
| Scalar stream over SSE | 5,329 | 5,256 | 5,271 |
| Direct Node GET | 18,971 | 19,098 | 18,826 |
| Direct Node POST | 17,563 | 16,884 | 17,477 |

The closures gain in wide Fetch JSON matches the large-list engine
measurements. The singleton improvement also appears in subscription event execution. HTTP wrapper gains vary with payload size
and transport. Neither host result offsets costs on the independently
measured first-use and wide execution cases.

## Evidence and reproduction

The [benchmark matrix](interpreter-final-matrix.csv) records throughput,
p50, p75, p99, sample counts and windows for the screens, full adaptive
and completion-only execution sweep, isolation reruns and host phases.
The throughput change is a median of paired ratios for same-process
runs and a ratio of medians for separate-process runs.

The experimental completion and field-group implementations are on
the local branch `@kitten/experiment/interpreter-closures`. Commit
`f033bab` contains completion closures alone and `4f14593` adds the
initial field-group cache. The local singleton branch is
`@kitten/experiment/interpreter-singleton`. It records the slot,
one-time promotion and split-promotion trials at `ff23c9b`,
`a2a8a87` and `42686ba`.

Use frozen installs and build the baseline and trial packages. In the
closure experiment checkout set `GQQQL_INTERP_BASE` to the built
baseline execution entry and `GQQQL_INTERP_CANDIDATES` to comma-separated
`name=path` pairs for the built trial entries. The driver runs via
`pnpm --filter ./bench exec node interp-measure.mjs execution report.json`.
Set `GQQQL_INTERP_MODES` and `GQQQL_INTERP_SHAPES` to select cases,
`GQQQL_INTERP_ONLY` to isolate one engine per process and
`GQQQL_INTERP_COLD_SCHEMA=1` to include first type bindings. The
same fixtures run with the sampling profiler through
`pnpm --filter ./bench exec node --expose-gc interp-profile.mjs execution profile.json`.
