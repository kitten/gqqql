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
