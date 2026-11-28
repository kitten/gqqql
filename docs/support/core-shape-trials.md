# Schema cursor, printer and ordered HTTP JSON trials

Measured on 2026-11-28 on Apple M3 Ultra, arm64 Darwin 27.0.0, with Node
22.23.5 and pnpm 12.14.0. Control `b5e0a7c`. Both sides load Rollup-built
entry points. Throughput deltas are medians of within-pair changes over
four process pairs, alternating which build runs first. Each process
warms the workloads and records three windows with throughput, latency
percentiles and sample counts. JSON windows were 450 ms and the focused
cursor and printer windows were 140 ms.

## Schema cursor

The pinned Rust `SchemaReference` keeps a current output type and a stack
of previous types. Field selection resolves one field and advances the
cursor. Fragment selection changes the type condition. gqqql already
uses that traversal model for validation. Its cursor must also keep
the stack balanced for unknown fields so validation can continue.
[Reference notes](references/graphql-query.md#principles-to-carry-into-typescript)

The retained implementation reuses a schema's field-to-output transitions
while leaving cursor state local to a traversal. Ordinary field names
skip the query-root lookup reserved for `__schema` and `__type`. Wide
validation and invalid selections improved by 3.5% and 4.4% in the focused
pairs. Deep validation was −0.5% with substantial variation across pairs.
Field-merging alone improved by 6.4% in the same trials.

Execution already compiles field definitions into concrete selection
groups. It carries resolved metadata rather than traversal state across
async completion. Two faster focused variants regressed elsewhere:

- Passing one resolved type into each group's completions improved the
  focused flat 1,000 native workload by 29.0%. The initial full-matrix
  screen found a 4.1% loss on synchronous per-object depth two and a 5.2%
  loss on the warm HTTP validation-cache workload in two complete pairs.
- Putting the resolved type in a non-enumerable field-plan slot recovered
  the HTTP cache workload. Synchronous batch execution at depth six lost
  4.0% across four pairs. The trial was rejected.

The third trial indexed the resolved type by compiled field identity in
a WeakMap, preserving the field-plan object shape. It improved flat
1,000-row synchronous and asynchronous batches by 9.4% and 10.0% in
four focused pairs. Narrow synchronous batches improved by 2.8–4.3%
at depths two, six, and sixteen. The wider run still lost 8.8% on
simple runner GET (paired changes −8.8%, −9.9%, and +3.9%) and 4.4% on
overlapping deferred delivery (−4.4%, −10.3%, and −1.8%). That trial
was also rejected. Execution keeps the name-keyed lookup during
completion. The rebuilt execution JavaScript matches the baseline
byte for byte.

## Recursive printer

The pinned graphql.web printer recursively dispatches by node kind and
concatenates text in indexed loops. Its field printer appends optional
syntax only when present. gqqql already had recursion, string
concatenation, and direct field dispatch. The retained trial applies
the conditional append to gqqql's field printer while keeping its
formatting, escaping and indentation rules. Local indentation remains
compatible with reentrant calls. The trial reproduced exact output for
seven fixtures spanning the four ordinary documents, deep selections,
quoted and block strings, and SDL.
[Reference notes](references/graphql-web.md)

| Print case | Baseline ops/s | Trial ops/s | Paired change |
|---|---:|---:|---:|
| Kitchen sink | 484,270 | 507,088 | +4.6% |
| Introspection | 534,731 | 615,084 | +16.0% |
| Order dashboard | 193,542 | 215,462 | +11.2% |
| Many small operations | 124,936 | 129,784 | +3.1% |
| Deep selections | 243,672 | 268,662 | +10.3% |
| Deep selections, consumed as UTF-8 | 27,255 | 27,364 | +0.7% |

Quoted and block strings and SDL were within 1% of baseline, both when
returning a string and when consuming UTF-8. The largest improvement in
deep printing occurs before materializing the final string as bytes.

## Plan-ordered JSON

The two scratch variants replaced assembled response objects with value
slots for ordinary JSON HTTP requests. Both reused escaped key fragments
derived from the collected field plan. The first kept the key order per
object. The second shared one key layout across a field group and used
native array serialization for scalar lists. Both used normal completion
and null propagation before emitting JSON. Streams and requests with
custom scalar hooks used the existing serializer. This preserves
incremental frame formatting and custom `toJSON` behavior, including
the property key passed to a scalar's serializer.

Both variants reproduced status, content type, and exact response bytes
on nine cases including reordered aliases, conditional abstract results,
validation and coercion errors, null propagation with error extensions,
a custom scalar, multipart patches and an SSE deferred failure.
The full HTTP timings construct a Fetch request and consume every
response byte. Wide fixtures exercise escaped strings, numeric lists
and ordered keys at 32 and 1,024 rows.

| HTTP case | Per-object slot change | Shared-layout change |
|---|---:|---:|
| GET simple query | +2.2% | +2.5% |
| POST with variables and async list | +0.4% | +1.6% |
| Wide JSON, 32 rows | −9.2% | −4.5% |
| Wide JSON, 1,024 rows | −15.5% | −6.2% |

Both planned encoders were rejected. The shared layout recovered some of
the per-object assembly cost. Its modest changes on small responses did
not carry over to the responses on which serialization accounts for
more of the request cost. The runner keeps `JSON.stringify`.

For 32 and 1,024 rows, the shared-layout variant allocated 121 kB and
3.15 MB per request in the sampling profiles, up from 109 kB and 2.77 MB.
The baseline serializer took 15% and 23% of sampled self time. The
candidate's JavaScript emitter took 18% and 24%. UTF-8 preparation in
Node also remained visible in the candidate profile.

## Regression checks on the retained build

The full matrix screened 210 native cases in three alternating
process pairs with 65 ms windows. It included all 34 execution shapes
in all four resolver modes, plus validation, parse/print, coercion,
runner, incremental delivery, subscriptions, introspection and trusted
documents. Wide and deep validation improved by 4.8% and 5.4%. Introspection
printing improved by 16.4% and the order dashboard by 8.8%.
The retained build and baseline differed in JavaScript artifacts only
for the schema and printer packages, across 56 compared artifacts.

Twenty-five cases had a median below −3% in the short screen. The
longer same-process check alternated both builds per workload and
used four 270 ms windows. This eliminated most apparent losses but
produced large differences on some unchanged execution paths.
Comparing two separately loaded copies of the same baseline reproduced
this behavior, including −23.4% on synchronous per-object depth
15 and +45.6% on the lazy-list control. Those within-process scores
are unsuitable for deciding the execution result.

The remaining cases and the GET control were timed in four new
isolated-process pairs with 440 ms windows. The median paired changes
were +0.6% for async tree-in-list, approximately 0% for depth-nine
batch, −1.8% for depth-15 per-object, −0.9% for nested async arrays, +1.0%
for the lazy list, and −1.8% for GET. The samples overlapped and the
checks found no reproducible regression beyond this variation.

The final allocation profiles measured 65.2 → 65.3 kB on wide validation,
115.9 → 113.6 kB on deep validation, and 9.3 → 9.3 kB on introspection
printing. Deep print followed by UTF-8 encoding remained at 70.8 kB.

Run the built workload harness with `pnpm --filter ./bench run
bench:measure runner,http-json report.json` for HTTP or with
`validate,execution,print,printer-hot-path` for the focused trials.
[Timing and allocation data](core-shape-trials-results.json)
