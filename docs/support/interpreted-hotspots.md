# Interpreted core hotspots

Measured against gqqql `d76bd63` on Apple M3 Ultra, arm64 Darwin 27.0.0,
Node v22.23.5, low-power mode off. The trials loaded built ESM artifacts
on the same machine and rotated their order. A duplicate control ran the
same fixture to estimate noise. Allocation samples come from separate
warm runs with V8 sampling every 4,096 bytes. The heap figures measure
sampled JavaScript allocation traffic.

All compared variants ran the same preflights against each fixture.
The parser still returns the same AST and syntax-error records.
Validation still compares all required field pairs, their argument
values, and response shapes. Execution still uses the same interpreter
semantics for position tracking, abort, errors, resolver metadata and
completion.

## Parser selection construction

Seeding the array from its first parsed selection keeps singleton arrays
packed without growth. The helper used for subsequent selections also
handles the first one. The parser still short-circuits an empty selection
set and uses the shared empty array. The trial compared read-first arrays
with direct indexed insertion and an inline first-element branch. Indexed
insertion left allocation unchanged. The inline branch produced similar
allocation savings and mixed throughput on malformed input and Unicode
escapes. The read-first helper is simpler and improved the measured
variant of every fixture.

| Parser workload | Duplicate control | Read-first throughput | Read-first sampled bytes/op |
|---|---:|---:|---:|
| kitchen-sink | -0.3% | +0.2% | 9,970 → 9,615 |
| introspection | +0.0% | +5.5% | 12,154 → 11,178 |
| order-dashboard | -0.2% | +4.6% | 32,972 → 32,021 |
| many-small-operations | -1.0% | +5.5% | 47,296 → 39,434 |
| comments short | +0.3% | +9.1% | 6,205 → 6,224 |
| comments long | +0.6% | +0.9% | 6,210 → 6,251 |
| whitespace | -0.3% | +1.5% | 6,213 → 6,253 |
| unicode escapes | -0.3% | +1.5% | 31,494 → 31,418 |
| single-line block strings | -0.1% | +5.3% | 36,747 → 37,066 |
| multiline block strings | -0.7% | +1.4% | 44,922 → 45,238 |
| deep selections | -0.3% | +13.2% | 40,629 → 25,017 |
| malformed | +0.1% | +7.2% | 532 → 391 |

## Validation field merging

Singleton keys store the field occurrence directly. A collision promotes
the group to an ordered array. A validation-pass-local index also shares
collected groups for scopes with identical ordered named fragment spreads
and no direct fields. Reusing those groups skips an identical outer pair
scan. Cross-scope comparisons still carry enclosing exclusivity and use
the existing pair memo. Inline or mixed scopes keep the ordinary collection
path. This work stays within a single validation call.

The singleton trial alone reduced allocation on every fixture and moved
throughput very little. A first fragment-index trial improved merging
throughput on overlapping fragments by 24.5%, and a global set of checked
groups added overhead to scopes outside the optimization. The retained
variant tracks completion on eligible shared entries and uses singleton
groups. That combination kept the fragment win and reduced allocation on
the other fixtures.

| Validation workload | Duplicate control | Retained throughput | Retained sampled bytes/op |
|---|---:|---:|---:|
| wide | -0.5% | +1.6% | 72,866 → 59,241 |
| deep | +0.7% | +0.7% | 116,858 → 107,813 |
| invalid selections | +0.1% | -0.2% | 77,797 → 66,227 |
| directives and input objects | -0.7% | -1.0% | 260,196 → 249,221 |
| overlapping fragments | -0.0% | +6.0% | 313,661 → 179,633 |
| overlapping fragments / merging only | +0.7% | +26.8% | 236,986 → 104,293 |
| variables across fragments | -1.1% | +0.0% | 268,380 → 251,276 |

## Warm per-object execution

The first literal-metadata and synchronous-settlement trials moved time and
allocation out of some workloads, but repeatably slowed lazy loading. Their
combination was also rejected. Splitting per-object dispatch and replacing
the per-parent position array with direct capture cut allocation. It still
left overhead in the metadata's own signal accessor.

The retained execution path shares the accessor descriptor across metadata
objects. Each resolver receives its own metadata, and the signal remains an
enumerable own accessor that dispatches through that object's `signalAt`.
Indexed paths and signal ownership preserve the existing behavior. Ordinary
per-object calls avoid the singleton positions array, and synchronous
results proceed to completion before the executor creates settlement
callbacks. Batch and abstract resolver metadata keep their usual paths.

Generic completion writes to a known response slot instead of calling a
fresh setter closure. The result slot is independent of the required,
ordered response path, including streamed items. Null propagation, list
iteration, hooks for scalar and abstract types, and the pending-work
schedule still use the same checks. Isolated trials showed the following
medians across four paired laps, with heap sampling in separate windows.

| Execution workload | Position slots throughput | Position slots heap | Shared-accessor trial throughput | Shared-accessor trial heap |
|---|---:|---:|---:|---:|
| flat 1000 / sync per-object | +14.8% | -7.6% | +124.9% | -53.0% |
| flat 10000 / async batch | +49.1% | -24.3% | +0.2% | -0.6% |
| lazy list 1000 / async batch | +30.0% | -17.7% | +1.8% | -0.4% |
| deep narrow 18 / sync per-object | +14.1% | -3.1% | +68.2% | -30.9% |
| introspection / sync per-object | +29.2% | -9.5% | +73.4% | -26.1% |
| many resolvers / sync per-object | +15.4% | -5.8% | +88.5% | -41.9% |

A separate completion trial cached the unwrapped type and resolved named
type for each schema and type reference. It took a direct scalar or enum
path for primitive outputs. The prototype's median gain was 4.2% across
28 targeted rows, while a large async per-object list and two lazy batch
modes lost about 4%. Those measurements did not meet the whole-matrix
gate. The type checks remain in generic completion and wrapper state
changes only at the measured response-position boundary.

The combined execution result was positive across all 136 cases in the
three-lap check, with a median paired gain of 52.1% and a smallest case
median of 4.2%. The duplicate controls moved by a median absolute 7.0%
across that broad sweep, so small gains near the control range carry less
weight than the per-object and wide-list results.

The follow-up allocation sample on the combined build measured 57.9%
fewer sampled bytes per operation for the synchronous 1,000-item
per-object list, with a 131.6% throughput gain. The async version gained
95.3% and allocated 39.0% less. Both lazy batch cases gained throughput
and allocated about 18% less.

## End-to-end regression check

Three alternating process pairs covered the 56 remaining print, coercion,
execution planning and metadata, introspection, Fetch, trusted-document,
subscription and incremental cases. Native Fetch improved by 18.0% on
GET, 15.4% on async POST and 8.8% on validation cache hits. Scalar SSE
gained 5.3%, with all three pairs positive, and multipart gained 1.7%.
The path-and-signal fixture gained 127.6%.

The first sweep showed nominal declines on single-document registration
and uncached execution, with substantial variation in the unchanged Yoga
and coercion controls. A follow-up repeated the affected fixtures with
independently loaded base, duplicate and final ESM builds, rotating
order over six paired 350 ms windows after warmup.

| Workload | Duplicate control | Retained throughput |
|---|---:|---:|
| Ordinary warm caches | -0.2% | -0.6% |
| Ordinary uncached | -1.3% | -0.7% |
| Registered identifier | +3.4% | +2.7% |
| Register one document | -0.9% | -1.1% |
| Coercion, compiled plan | +0.0% | +0.4% |
| Coercion, compile and run | -0.3% | -0.6% |

The follow-up differences stayed within the observed control variation.
The paired parser, validation, execution and boundary runs found no
repeatable regression beyond that variation.

The nine shim-boundary cases and both packed Yoga cases were also run
on the before and after builds. Three alternating pairs used the LLP 0013
500 ms Vitest configuration. Native-to-editable, editable-to-native and
cached AST conversion moved by -0.3%, -2.1% and -1.3% in median paired
throughput, with mixed directions across the laps. The schema and error
case medians moved between +1.7% and +4.8%. Warm shim execution with
property access improved by 57.8%, and the resolver-info workload by
16.9%. Packed Yoga GET and async POST improved by 2.3% and 1.6%. The
shim source was identical in both builds.

## Refreshed reference matrix

The [499-case matrix](interpreted-hotspots-head-to-head.json) records all
three laps per case with throughput, latency percentiles and sample count.
Run the following from the repository root. The harness rotates case order
and checks expected results before timing. It measures the native ESM
build and the pinned dependencies from LLP 0013.

```sh
pnpm run build
GQQQL_MEASURE_MS=100 pnpm --filter ./bench run bench:measure all /tmp/gqqql-head-to-head.json
```

| Parser workload, median ops/s | gqqql | graphql.web 1.3.4 | graphql-js 16 | graphql-js 17 |
|---|---:|---:|---:|---:|
| Kitchen sink | 258,145 | 262,319 | 188,823 | 183,990 |
| Introspection | 239,423 | 176,298 | 156,067 | 155,644 |
| Order dashboard | 90,956 | 72,442 | 58,993 | 59,244 |
| Many small operations | 102,164 | 103,401 | 55,959 | 56,240 |

Kitchen sink and many small operations were within 2% of graphql.web
in this run. These two margins are too small to assign to a single
technique. The parser still spends work on gqqql's grammar and AST
contract. On overlapping fragments, full validation measured 4,417 ops/s
against 2,784 for graphql-js 16 and 2,606 for graphql-js 17. The six full
validation workloads were faster than both versions. The native Fetch
runner reached 123,539 GET and 66,749 async POST ops/s. Yoga 6.1.1 with
graphql-js 17 measured 53,515 and 26,419 respectively on the same inputs.

The execution comparison starts with prepared schemas and parsed
operations. Native warm runs reuse the field plan. Warm graphql-jit
0.10.1 runs reuse the compiled operation. The compilation-inclusive case
calls `compileQuery` and runs the new operation once per sample in the
same process. It excludes source parsing, schema construction and process
startup.

| Per-object execution, median ops/s | gqqql warm | graphql-js 17 | JIT warm | JIT compile and execute |
|---|---:|---:|---:|---:|
| Flat 1, sync | 523,297 | 193,307 | 4,953,174 | 36,103 |
| Flat 1, async | 435,646 | 209,807 | 2,529,598 | 34,818 |
| Flat 1,000, sync | 1,986 | 4,205 | 9,558 | 7,238 |
| Flat 1,000, async | 1,331 | 1,001 | 4,786 | 3,946 |
| Deep narrow 18, sync | 44,089 | 81,829 | 487,663 | 4,346 |
| Introspection, sync | 48,792 | 59,945 | 224,695 | 7,320 |
| Few resolvers, sync | 106,934 | 90,665 | 1,491,796 | 14,170 |
| Many resolvers, sync | 75,421 | 95,264 | 669,168 | 12,013 |
| Nested arrays, sync | 2,354 | 5,195 | 12,818 | 3,996 |

Across 33 comparable shapes per mode, the median gqqql throughput ratio
to graphql-js 17 was 0.67 for synchronous per-object execution and 1.11
for async. Warm graphql-jit led all 66 rows. Including compilation,
the interpreter led 27 of 33 synchronous rows and 26 of 33 async rows.
At 10,000 items the compilation-inclusive JIT samples were faster
than its warm samples in this run. Those large cases had fewer samples,
so the measured difference between those two JIT modes is insufficient
for a compilation-cost estimate. The large lists and nested arrays
still led the interpreter even with the compilation cost included.

## Interpreter and generated execution

The interpreter captured the savings from a shared metadata accessor,
direct response-slot writes and a synchronous completion path that
skips settlement callback allocation. These apply across operations
using the existing field-plan representation. The type-dispatch
experiment shows the trade-off for going further with a per-schema
lookup and a primitive leaf shortcut. Its gains on some rows did not
cover its cost on large async lists and lazy batch work.

The previous [profiles](core-performance-second-pass.md#head-to-head-reference-results)
show graphql-jit spending time in a generated list handler, with lower
allocation on the per-object fixtures. Generated operation bodies can
embed response keys, object projection and nested completion steps as
straight-line JavaScript and known-type loops. This removes generic
dispatch at those positions and gives V8 concrete call sites to inline.
An interpreter can precompute the same type choices as plan data, while
still loading and dispatching those choices at runtime. Resolver
dispatch and other runtime contract differences also contribute to the
comparison. These measurements cannot attribute the whole gap to
generation.

Compilation is most justified by these measurements on large per-object
lists and nested arrays. Small and deep operations need reuse for the
warm advantage to amortize compilation. For example, the median
latencies imply about 16 executions for a flat single-item sync query
and 10 for a deep narrow sync query before JIT compilation pays back.
Those are fixture-specific estimates using warm interpreted latency as
the baseline. Batch resolution, lazy loading, cancellation and
incremental delivery already have separate interpreter paths. A future
LLP 0014 experiment can target warmed per-object projection and
completion with these results as its baseline.
