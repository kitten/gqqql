# Core performance lessons audit

This closes the interpreted-core audit against the [original brief](brief.md),
[pinned reference corpus](requirements.md#repository-references), and current
built packages. The earlier inventory is in the history of this file. The
[profile data](performance-audit-profiles.json) gives the current CPU and sampled
allocation frames, durations and operation counts. [Trial results](#dedicated-trials)
give the new comparisons. Older comparisons retain their own revisions and controls.

**Applied** identifies the retained technique and the measurement that shows its
benefit. **Rejected** identifies the alternative actually measured. **Not applicable**
identifies a correctness or scope constraint, or a reference technique with no
equivalent in this runtime. Results are workload-specific.

## Data, traversal and diagnostics

| Reference lesson | Disposition and evidence |
|---|---|
| graphql-query-rs arena, uniform nodes, always-present child lists, and one owning tree | **Applied** in the [AST](../../packages/ast/src/index.ts) and [parser](../../packages/query-parser/src/index.ts) through plain tagged records and shared empties. Seeding a nonempty selection array with its first node improved deep parsing by 13.2% with 38.4% less sampled heap. Validation state and execution plans remain external to syntax nodes. **Not applicable** to copy the Rust allocator or borrow source slices with arena lifetimes in TypeScript. [Source](references/graphql-query.md) · [Paired test](interpreted-hotspots.md#parser-selection-construction) |
| graphql-query-rs name-keyed schema data, possible-type indexes, definition order, and schema pointer | **Applied** in the [schema builder](../../packages/schema/src/build.ts), [pointer](../../packages/schema/src/reference.ts), [validation context](../../packages/validation/src/context.ts), and [planner](../../packages/execution/src/plan.ts). The architecture is common to the native comparisons rather than isolated in an A/B. Cold wide validation reached 16,009 ops/s against 8,249 on graphql-js 17. Indexed fragment groups within this architecture cut full overlapping-fragment validation allocation by 42.7%. Definition order is an observable property of schema and execution output. [Source](references/graphql-query.md#principles-to-carry-into-typescript) · [Measurement](interpreted-hotspots.md) |
| graphql-query-rs and graphql.web composed visitors, per-rule flow and separate folding | **Applied** in the [visitor](../../packages/visitor/src/index.ts) and [validation entry](../../packages/validation/src/index.ts). Traversal remains optional for the parser and printer and execution performs its own grouped selection walk. **Rejected** a heap stack around the composed visitor: deep validation lost 2.2–6.6% and sampled allocation increased 7.1%. Folder rewriting is **not applicable** to read-only validation, printing, or execution. [Source](references/graphql-query.md) · [Measurement](parser-validation-performance.md#validation) |
| graphql.web and graphcache module-local cursor, code-unit scans, sticky regex and lookahead | **Applied** in the [lexer](../../packages/query-parser/src/lexer.ts) and shared SDL grammar. Field lookahead and indentation scanning are kept with the original parser measurements. **Rejected** an unconditional sticky comment scan: +134–136% long-comment throughput cost 8–16% on short comments and 29–32% on whitespace. Module-local mutation is **not applicable** to validation callbacks, coercion hooks, async execution, delivery, subscriptions and hosts that can overlap. [Sources](references/graphql-web.md) · [Comment measurements](parser-validation-performance.md#parser) · [Built lexer measurements](llp-0006-benchmarks.md) |
| Graphcache explicit stack, indexed loops, and flat map/set lookups | **Applied** to execution collection, validation fragment reachability and merge pairs, and delivery work tracking. Singleton merge groups and reuse of identical ordered spread-only groups improved isolated merging 26.8% and reduced sampled heap 56.0%. **Rejected** generic parser selection and visitor stack variants: depth-128 parsing lost 3–10% and sampled heap rose 48%. A reusable per-operation variable-usage cache moved between −1.7% and +3.7%. [Source](references/graphcache.md) · [Parser and validation trials](parser-validation-performance.md) · [Merge](interpreted-hotspots.md#validation-field-merging) |
| Graphcache precompute lookups once, small accessors, on-demand diagnostics | **Applied** to concrete plans, error paths, position-backed lexer errors, and shape-specific field metadata. Building directive indexes eagerly lowered kitchen-sink throughput from 242,743 to 76,992 ops/s. Eager line-start indexing lowered it to 196,631. **Rejected** per-frame lazy-coordinate getters, which lost 15.1–16.2% on wide validation and allocated more. Debug stacks and suggestions are **not applicable** to core plain error records. Required malformed-input diagnostics remain. [Sources](references/graphcache.md) · [Measurements](parser-validation-performance.md) · [Errors](../../packages/errors/src/index.ts) |
| graphql.web and graphql-query-rs printer loops, size hints and small shapes | **Not applicable** to reserve capacity on JavaScript strings as with a Rust writer. The [printer](../../packages/printer/src/index.ts) can specialize how it emits known selections without altering syntax, output text or the AST. Profiles and trials cover deep nesting, strings, executable and SDL documents. [Source](references/graphql-query.md) · [Printer trial](#dedicated-trials) |

## Planning, execution and delivery

| Reference lesson | Disposition and evidence |
|---|---|
| Breadth and Cardinal group ready work by field and concrete type, measuring narrow trees separately | **Applied** in the [engine](../../packages/execution/src/engine.ts). In the final interpreted pass, direct response slots improved the median of 28 cases by 21.9% and saved 24.3% sampled heap on the async batch 10,000-item list. **Rejected** the measured singleton-depth queue despite a narrow gain: the path-and-signal workload lost all three pairs. A traversal that changes ready-depth dispatch is **not applicable** to the existing breadth contract. [Breadth notes](references/graphql-breadth.md) · [Queue trial](execution-incremental-performance.md#queue-representation) · [Slots](interpreted-hotspots.md#warm-per-object-execution) |
| Breadth prepare concrete selections on first use, optional child-first user annotations | **Applied** to lazy concrete and incremental stage plans. The stage partition win measured 33% on the object-stream case with nested deferred work. **Not applicable** to invoke a user planning hook: native execution has no planning middleware or storage-specific resolver annotations. [Planner](../../packages/execution/src/plan.ts) · [Delivery data](core-performance-second-pass.md#isolated-sse-encoder) |
| Breadth and graphcache keep ready values synchronous, queue work, and batch lazy lookups | **Applied** to native completion and lazy loading. The measured shared metadata and direct completion path improved async lazy batch throughput and cut allocation about 18%. **Not applicable** to use a synchronous execution primitive for pending async-iterator pulls, result publication or externally observable thenables. Those operations preserve their order and cancellation. [Engine](../../packages/execution/src/engine.ts) · [Measurement](interpreted-hotspots.md#warm-per-object-execution) |
| Breadth and graphql-jit lazy paths and resolver info | **Applied**. Plain properties and built-in fields skip resolver metadata. Metadata for callbacks uses a shared own signal getter and lazy path construction. The shared-accessor trial measured +124.9% throughput and −53.0% sampled heap on 1,000 synchronous per-object results. Protocol paths for announcing pending work are **not applicable** to elimination. [Engine](../../packages/execution/src/engine.ts) · [Delivery](../../packages/execution/src/incremental.ts) · [Measurement](interpreted-hotspots.md#warm-per-object-execution) |
| graphql-jit precompute variable and constant argument coercion, compile conditions, specialize leaf handling | **Applied** to [compiled coercion](../../packages/values/src/index.ts), cached per operation and scalar-hook table; static arguments reuse constant outcomes. The dedicated coercion fixture times warm and compile-plus-run separately. **Rejected** precompiled conditions: cold throughput lost 2.3–5.8%. **Rejected** the primitive leaf fast path with a schema-level type table: about 4% regressions on large async and lazy batch cases. **Rejected** blanket introspection context retention and cross-request collected-group caches: lazy modes lost 5.8–9.8% and three large flat modes 7.2–8.5% in the longer narrowed-cache trial. [Source](references/graphql-jit.md) · [Condition and context trials](execution-incremental-performance.md) · [Collection trials](core-performance-second-pass.md#rejected-incremental-selection-and-listener-trial) · [Leaf trial](interpreted-hotspots.md#warm-per-object-execution) |
| Breadth and JIT nullable boundaries and post-pass trimming | **Applied** to explicit position linkage and immediate invalidation. **Not applicable** to substitute post-pass trimming: work below a newly nulled parent must be pruned or cancelled before it can publish. Changing when that occurs changes what resolvers and clients observe. The [models](../../packages/execution/tla/README.md) and strict kit guard the schedule, while the response-slot trial measures a compatible reduction in completion allocations. |
| Schema-aware JSON and incremental encoders | **Applied** to one complete frame per pull. The SSE encoder trial retained the form that improved scalar SSE by 5.4% over the previous build, leaving other median deltas between −0.8% and +1.0%. **Rejected** pre-encoding the frame pieces and copying them into a new buffer. Generated JSON encoders are **not applicable** in this pass, and serializing less data would change the workload. [Response](../../packages/runner/src/encode-incremental.ts) · [Encoding trial](execution-incremental-performance.md#encoding-and-protocol-boundaries) · [SSE measurements](core-performance-second-pass.md#isolated-sse-encoder) |
| urql, multipart, SSE, and the incremental draft require complete ordered frames and responsive cancellation | **Applied** through request-owned sessions, initial/pending/completed frames, and cancellation of abandoned work. The object-stream partition win is guarded by the scalar SSE and initial-cancel cases. **Rejected** the promise-slot trial that recovered 8.8–9.8% on scalar SSE but lost 6–21% on initial delivery and cancellation. The uploads RFC is **not applicable** to response encoding. [Protocol notes](references/incremental-delivery.md) · [Measurements](core-performance-second-pass.md#scalar-sse-and-incremental-scheduling) · [Interop](../../packages/runner/test/urql-fetch-source.test.ts) |
| graphql-sse distinct connections and graphql-ws transport lifetime | **Applied** to per-response SSE cancellation and pull-based publication. Subscription CPU and allocation measurements cover serial consumption, overlap and a pending pull cancelled before settlement. **Not applicable** to multiplex SSE or introduce WebSocket state in this target. LLP 0016 defers those transport variants. [Protocols](references/subscription-transports.md) · [Stream](../../packages/execution/src/stream.ts) · [Runner stream](../../packages/runner/src/stream.ts) |
| Spec, HTTP draft, RFCs and graphql-tla as constraints and independent checks | **Applied** as verification. These are **not applicable** as removable timed work. Ordering, null propagation, mutation seriality, cancellation, and negotiation still hold. Kit, models, and spec examples run separately from timings. [Spec](spec-sections.md) · [HTTP](http-spec-sections.md) · [RFCs](rfcs.md) · [Oracle coverage](references/graphql-tla.md) |

## Hosts, identity and tools

| Reference lesson | Disposition and evidence |
|---|---|
| Envelop and Yoga package seams, phase accounting, and separate end-to-end timings | **Applied** to host-owned bounded parsing, weak validation and full-body Fetch fixtures. The simpler exact Accept fast path and one header construction improved native GET 9.4% and async POST 8.4% in the median pair. Node Fetch headers, body consumption and UTF-8 encoding are **not applicable** to elimination from a Fetch benchmark. The Envelop hook engine is outside the native runtime. [Envelop](references/envelop.md) · [Runner](../../packages/runner/src/index.ts) · [Fetch evidence](core-performance-second-pass.md#fetch-runner) |
| urql print/hash, trusted identifiers, operation preparation, and collision policy | **Applied** to opt-in registration, verification of exact SHA-256 source, and plan and validation reuse against the active schema. Registered requests were about 3.8× as fast as uncached requests and within 8% of the ordinary warm-cache control. **Rejected** the tested AST walker: slower and higher-allocation than print-and-hash on all four workloads. Canonical printing and hashing the ordinary parse cache are **not applicable** under LLP 0015. Changing the active immutable schema creates a runner with its own registration; revalidation and digest checks are required work. [Source](references/trusted-documents.md) · [Measurements](llp-0015-identity-benchmarks.md) · [Registration](../../packages/runner/src/trusted-documents.ts) |
| graphql-js, graphql-web-lite, Yoga, Apollo, GraphQL Tools, Mercurius, graphql-http and graphql-ws consumer surfaces | **Not applicable** to core algorithm design. The references provide timed baselines, compatibility contracts and transport protocols. The [499-case reference matrix](interpreted-hotspots-head-to-head.json) separates warm versus compile-plus-execute JIT and the [HTTP gate](../../bench/compat) probes the packed shim separately. No shim change is needed to close these core lessons. [Surface](compat-surface.md) · [Override](references/graphql-web-lite.md) |
| gql.tada and linn package builds and named checks | **Applied** as measurement infrastructure. The A/Bs load built ESM, rotate the case or process order, keep correctness preflights independent, and record the timed control and sampled allocation. This is **not applicable** as a runtime optimization. [Build](references/gql-tada.md) · [LLPs](references/linn-llp-structure.md) · [Harness](../../llp/0013-benchmark-harness.guide.md) |

## Dedicated trials

The baseline is `e7d5f4f`. Both versions loaded built ESM on Apple M3 Ultra,
arm64 Darwin 27.0.0, Node 22.23.5, with low-power mode off. Each focused run
rotated independently loaded baseline, candidate and duplicate baseline
artifacts over six paired windows. Windows were 235–300 ms after warmup.
The allocation columns use separate V8 samples at 4,096-byte intervals
and count JavaScript allocation traffic, including collected objects.
Values below are the medians of within-pair throughput changes, with the
sampled heap delta from the same comparison.

| Trial and workload | Throughput | Sampled heap | Decision |
|---|---:|---:|---|
| Lex numeric literals in one classified scan | +96.7% | +0.4% | **Applied**. Keeps the raw token text. |
| Decode fixed-width Unicode escapes from code units | +37.1% | −11.8% | **Applied**. The braced-width path keeps its own scanner; the fixed scanner preserves surrogate checks. |
| Print typed field selections directly, introspection | +38.3% | −0.1% | **Applied**. Avoids generic rendering for each field and selection set. |
| Same printer, depth 128 | +71.9% | −1.2% | **Applied**. The independent print-plus-UTF-8 run gained 6.3%, so the deep gain is smaller once the complete text is consumed. |
| Ordered compiled input slots, warm nested variables | +8.4% | −16.9% | **Applied**. A separate rotation measured +2.9% and −17.7%; the cold compile-and-run comparison measured +1.8% and −15.4%. |
| Subscription field groups reused only within one stream, draining 128 events | +37.6% | −18.8% | **Applied**. Variables stay fixed, and each event keeps its own response positions, pending work and abort lifetime. |
| Same subscription cache, four-sibling pulls with verified overlap | +25.0% | −14.7% | **Applied**. The pending-pull cancellation result was −1.8% with a duplicate-control range of −1.8% to +3.7%. |
| Remove one subscription promise hop without group reuse | +1.7% serial, −2.1% overlap | −4.5% serial, −2.3% overlap | **Rejected**. The follow-up gained on both rates; the win was inconsistent across sessions and touched publication and cancellation timing. The retained cache leaves the scheduler as it was. |
| Synchronous GET decoding and array-free trusted registration | −1.0% GET, −4.4% validation-cache hit | −1.5% GET, +0.2% cache hit | **Rejected**. A validation-cache follow-up was flat. Host ID registration moved +0.8%, and SHA-256 registration through the first response moved +0.3%, both with mixed pair directions. |
| Build singleton coercion results directly, after ordered slots | +0.5% warm, +1.0% compile and run | −9.7% warm, −9.8% compile and run | **Applied** for allocation. The combined warm coercer sampled 25.5% less heap than the original. |
| Single-line block printing and in-place indent scan, after typed selections | +5.8% string fixture, +13.7% SDL | −7.7% string fixture, −5.5% SDL | **Applied**. With UTF-8 consumption the same changes improved the string fixture 7.7% and SDL 11.1%. |

The lexer matched the exact baseline AST or syntax record on 30,144
differential inputs covering valid and malformed numbers and fixed-width
escapes. Correctness comes from the kit and spec cases. Printer preflights
check round-trip ASTs for executable and SDL workloads. Coercion preflights
check authored nested inputs, defaults, OneOf, and single-to-list
promotion. The subscription fixture asserts response contents and order,
and the overlap fixture checks a later event starts before an earlier
one completes.

## Current profiles and remaining cost

Profile the built packages with LLP 0013. The separate CPU and V8 heap
windows are 350 ms after warmup. Inspector setup and native time can appear
in CPU self samples, especially on short host workloads. Sampled bytes
cover JavaScript allocations. Dominant frames listed below exclude
profiler overhead.

| Subsystem | Hot spots and disposition |
|---|---|
| Lexer | Ignored-token scans, name slicing and token decoding. Number classification and fixed Unicode decoding now do one code-unit pass. Long-comment and generic ignored-scanner alternatives lost on other token mixes. Required token text and syntax records remain. |
| Parser | Field construction, selection-array creation and binding names to nodes. Read-first arrays reduce growth on deep and small documents. Explicit heap-stack traversal lost on the depth and introspection fixtures. Node creation is the returned AST. |
| Printer | Kind dispatch, recursive string assembly, and block and quoted string rendering. Fields take the direct path and block indentation avoids temporary copies. UTF-8 materialization accounts for 79.8% of the deep print-and-consume CPU profile. Quoted C1 escaping and SDL formatting are required by the output contract. |
| Validation | Walking, schema-pointer entry, merging and rule-local lookup state. Shared spread groups and singleton occurrences reduce merge work. A traversal stack and permanent variable-use cache did not improve the tested rule mixes. |
| Coercion | Object slots, own-property checks, key snapshots and list results. Ordered compiled slots remove iterator traffic and singleton output avoids an intermediate source list. Unknown input fields, defaults and OneOf checks still read the supplied keys. Those checks are required, including malformed inputs. |
| Execution | Field dispatch, resolver metadata, collection, result completion, and async tickets. The interpreted hotspot pass removes unused wrappers, duplicative settlement work and per-position setters. Primitive completion, broad collection caches and narrower queue layouts did not clear the regression gate. Resolve-time position and signal work remains observable. |
| Incremental delivery | Stage publication, per-branch field dispatch, payload bytes and cancellation. Earlier partition reuse helps nested stages, with a separate scalar SSE path and encoder win. The substitute cancellation listener, promise slot and mixed framing trials lost other native modes. Pending identities, terminal errors and ordered chunks are observable. |
| Subscriptions | Ordered promise settlement, event result generation and cancellation. Fixed-variable field groups are reused per subscription, separating them from event-owned completion. Keeping the original publication scheduler preserves overlap and iterator termination. Cancellation still materializes the abort reason. |
| Runner | Response headers and body handling, JSON and native execution. Exact Accept selection and header reduction already measured wins. Skipping the GET microtask and removing registration intermediates did not establish a further gain. End-to-end samples consume the full Fetch body. |
| Trusted documents | Cold registration mostly traverses validation rules and compiles plans. SHA-256 adds a digest and first-response wait. Validation and exact-source verification are required at registration. Warm entry uses the host ID and bypasses ordinary parse and validation; transport and execution dominate after that. |

Reproduce the focused profile selection from the repository root after a
frozen install and build. This includes direct CPU and allocation work for
each core subsystem. The complete workload selector also includes timed
references and experimental identity comparisons.

```sh
pnpm run build
GQQQL_PROFILE_MS=350 pnpm --filter ./bench run bench:profile all /tmp/gqqql-profile.json '^(parse|print|parser-hot-path|printer-hot-path) / .* / gqqql( UTF-8)?$|^validate / .* / (all rules|field merging)$|^coerce / .* / (compiled plan|compile and run)$|^execution / (flat 1000|deep narrow 18|introspection|lazy list 1000|nested arrays) / gqqql|^incremental /|^subscription /|^runner / .* / gqqql runner$|^trusted /|^execution-(hot-path|planning) /|^introspection /'
```

## Regression checks

The [paired runs](performance-audit-runs.json) compare the retained built
artifacts with `e7d5f4f`. The integrated sweep covered 217 native and
identity cases, with six rotated 90 ms windows per variant and an
independently loaded unchanged build. It includes all 136 native execution
modes, scalar SSE and multipart consumption, Fetch, and trusted
registration with and without SHA-256 verification.

Many apparent per-object losses tracked almost identical shifts in the
unchanged duplicate. On the synchronous 1,000-item list the final build
moved −42.8% versus the first baseline instance, while the second instance
of that same baseline moved −42.3%. The six rounds also exposed smaller
batch outliers outside that control. The follow-up ran 19 selected cases
through the standard measurement harness in three alternating, independent
process pairs, with three 180 ms windows each. This removed the
shared-process effect from the comparison. The retained build’s
final-versus-baseline medians for the selected cases follow.

| Follow-up case | Integrated change | Independent-process median change |
|---|---:|---:|
| Flat 10 synchronous batch | −14.7% | +0.1% |
| Flat 1,000 synchronous per-object | −42.8% | −0.6% |
| Flat 1,000 async per-object | −35.9% | −1.8% |
| Deep narrow 4 async batch | −8.6% | −1.4% |
| Many resolvers async batch | −9.3% | +0.7% |
| Conditional abstract selection, reused document | −34.7% | −1.5% |
| Conditional abstract selection, fresh document | −18.7% | +5.2% |
| Short comments | −5.2% | −1.4% |
| Scalar SSE | +1.9% | −1.2% |
| Unchanged validation control | +2.8% | −0.2% |

Follow-up per-case medians ranged from −1.8% to +5.2%; individual pairs
were noisier. The short-comment isolated trial ranged from +3.0% to +11.4%,
while one independent pair moved −28.2% and the other two stayed within
1.4%. No workload showed a regression that repeated beyond observed
variation. The integrated trial still gained 34.1% for serial
subscriptions and 11.7% for verified overlap, with cancellation at −0.1%.

The nine shim-boundary cases and packed Yoga GET and POST also ran
against both builds in three alternating 500 ms Vitest pairs. Packed
Yoga medians moved −2.1% on GET and −0.0% on POST. A follow-up used the
same boundary fixtures with six rotated 350 ms windows and a duplicate
baseline. Editable-document conversion moved from −3.2% to +0.1%, cached
schema access from −5.5% to +0.4%, and resolver-info execution from
−3.7% to −0.9%. The duplicate moved −0.9% on resolver-info execution.
Cached error formatting fell 28.7% under the focused shared-process
setup, while the duplicate fell 31.3%. Cached formatting was +2.0%
in the independent Vitest pairs. Shim source was identical across
these comparisons.
