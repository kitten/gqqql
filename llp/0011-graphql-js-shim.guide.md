# LLP 0011: graphql-js shim

**Type:** Guide\
**Status:** Active\
**Systems:** Shim, Compatibility\
**Related:** LLP 0000, LLP 0003, LLP 0009, LLP 0016

## Intent and status

Implemented after gqqql's runner (LLP 0016). `@gqqql/graphql-js` is a
compatibility layer. It exists only so that libraries using graphql-js today
can run on gqqql, including graphql-yoga, Apollo Server and Mercurius. It is the only package in which graphql-js is
read, and only for its compatibility surface: export names, signatures,
TypeScript types, class identity and observable object shapes
([compat surface](../docs/support/compat-surface.md)). gqqql's behaviour
inside the shim is gqqql's, not graphql-js's.

## Scope (decided)

- It covers the exports and execution contracts used by the target
  consumers. Packed requests verify plain server configurations.
- It targets the graphql 17.1 API.
- Unimplemented exports are omitted, so an import of one fails at build
  time. There are no throwing stubs and no re-exports from a real `graphql`.
- graphql's directory layout is kept only for deep imports the target
  consumers use (envelop's fragment-arguments plugin imports
  `graphql/language/parser`). The export map follows graphql-web-lite's
  technique ([graphql-web-lite notes](../docs/support/references/graphql-web-lite.md)).
  Apollo's `graphql-tag` dependency reads `DocumentNode` through
  `graphql/language/ast`. The Envelop integration with Apollo Server 3 uses
  `execute` and `defaultFieldResolver` through `graphql/execution`.
- The [differences table](../packages/graphql-js/README.md#differences-from-graphqljs-171)
  is updated with changes to observable shim behaviour. Add a packed consumer
  probe when a change affects an end-to-end contract.
- The unbound shim translates GraphQL.js's fragment parser and incremental
  execution options. When wrapping a profile-bound schema, both module
  formats enforce its native policy (LLP 0017).
- It is installed by override (`graphql: npm:@gqqql/graphql-js@…`), so one
  `graphql` exists per process and `instanceof` checks hold.

## Shapes at the boundary (decided)

Everything below the shim uses gqqql's graphql-query-rs-derived shapes
(LLP 0000, LLP 0003). The shim exposes graphql-js shapes only where its
consumers need them, as lazy look-alike views over gqqql data. Where a
consumer does not look, there is no view.

- Schema: `GraphQLSchema` and type classes are views over the immutable
  gqqql schema. Public field objects remain writable for Apollo's
  pre-execution instrumentation and Mercurius's `defineResolvers`.
  GraphQL Tools uses the constructor and config round trip to assemble
  schemas. The shim copies existing hooks through `extendSchema` for
  Mercurius and shares public introspection type identities for Yoga's
  Tools executor.
- Errors: `GraphQLError` views over error records. `locations` is set only
  for parser errors (from the recorded offset, computed when read) and is
  `undefined` otherwise, which `GraphQLError` already allows; yoga's and
  apollo-server's tracing plugins read it as `locations || []`. `nodes`,
  `source` and `positions` follow the same rule (Q38). The shim's `execute` and
  `subscribe` return results carrying `GraphQLError`s, which is the contract
  envelop's result-processing plugins (`useMaskedErrors`,
  `usePayloadFormatter`) rely on. Field failures with primitive causes
  carry an ordinary `Error` as `originalError` so Envelop can mask them.
  Request coercion errors identified by an input path carry
  `BAD_USER_INPUT` when no error code is set. This lets Apollo classify
  malformed input without source positions.
- Execution: `ExecutionArgs` map to a gqqql request. `contextValue` passes
  through untouched. graphql-js resolvers are adapted onto gqqql's per-object
  form, with `info` built from the field plan. The shim records concrete
  parent types alongside native response keys so `info.path` includes
  ancestors across deferred work and streamed list items. The shim processes
  subscription pulls in source order with a fresh path table for each
  event.
- AST: lazy look-alike views of gqqql documents only where a consumer reads
  them. A full gqqql-AST-to-`DocumentNode` converter (and back) is a
  separate, opt-in export for consumers that need real `DocumentNode`s.
  gqqql's AST has no positions, so views and the converter omit `loc`
  (graphql-js's `noLocation` shape). Re-parsing the source to fill `loc` is
  added only when a tested consumer needs it (decided 2026-11-27, Q37).
- Utilities in the consumers' surface (`buildClientSchema`, `getOperationAST`,
  `TypeInfo`, `valueFromAST` and others) are implemented here on top of
  gqqql, not in lower packages. GraphQL Tools' HTTP executor uses the shim's
  `stripIgnoredCharacters` to compact request documents before forwarding them.
  Apollo uses `separateOperations` for operation reporting and
  `isTypeDefinitionNode` to identify SDL type definitions.
  The shim's `validate` appends a truncation error when an additional
  validation issue would exceed `maxErrors`.

### Dispatch for specified validation rules

For the frozen shim `specifiedRules` array, group the adapted native
visitors by enter and leave within one visitor. Use the existing factory
order and create fresh rule state for each validation. The adapted
visitors only return `Next` (LLP 0008), so phase dispatch can call each
hook in order without checking per-rule traversal flow. The native
schema context and reference recorder still surround the rule hooks,
and the same visit info reaches every hook. This preserves the error
prefix at every cap in a single validation pass.

Keep the native configured-rule path to preserve the shim's authored
ordering and feature behavior. The native default schedule places some
diagnostics differently and installs an incremental-delivery rule for
enabled profiles. Other rule arrays retain independent dispatch.
Correctness decides the identity boundary and traversal contract.
Performance decides to keep the grouped dispatch. The composed walk
accounted for 49.8–51.3% of valid wide CPU samples in the baseline.
Grouping removes most of the per-node visitor-link traversal while
leaving the original hook evaluations.

Two mirrored built-package pairs from runtime baseline `53d799b`,
three 220 ms laps per process, on Apple M3 Ultra and Node 22.23.5.
The two percentage columns compare process medians in each pair.
Ranges and p99s use the six laps per build.

| Fixture and API boundary | Before ops/s (range) | After ops/s (range) | Paired changes | p99 µs before → after |
| --- | ---: | ---: | ---: | ---: |
| Wide, parser-owned | 18,553 (17,941–18,994) | 23,925 (23,508–24,791) | +31.4% / +27.4% | 83.9 → 58.0 |
| Wide, editable | 17,741 (17,177–18,128) | 23,168 (22,546–23,622) | +31.1% / +30.1% | 74.2 → 57.3 |
| Deep, parser-owned | 10,648 (10,328–10,771) | 14,343 (14,059–14,635) | +35.1% / +35.6% | 212.1 → 93.2 |
| Input and directives, parser-owned | 2,874 (2,830–2,922) | 3,928 (3,822–3,991) | +37.5% / +34.8% | 517.6 → 424.0 |
| Overlapping fragments, parser-owned | 5,140 (4,955–5,223) | 6,731 (6,669–6,875) | +28.4% / +34.4% | 297.3 → 232.1 |
| Shared fragments, parser-owned | 571.7 (553.0–585.1) | 638.7 (616.1–642.8) | +10.7% / +12.0% | 2,180 → 1,951 |
| Invalid selections, parser-owned | 2,668 (2,445–2,754) | 2,750 (2,688–2,877) | +1.7% / +2.5% | 971.2 → 983.6 |
| Cold hello pipeline | 70,290 (66,075–73,845) | 82,845 (79,570–84,589) | +16.8% / +18.4% | 19.3 → 16.4 |
| Cold wide with variables | 6,583 (6,034–7,181) | 7,234 (7,151–7,397) | +19.2% / +5.1% | 1,105 → 991.5 |
| Cold multi-root pipeline | 22,312 (20,889–24,972) | 27,155 (25,416–27,795) | +29.8% / +12.1% | 64.1 → 50.9 |

The native validation control retains its original rule dispatcher.
Both the valid and invalid comparisons use the same diagnostics contract.
The invalid throughput ranges overlap because constructing compatibility
errors remains the dominant cost. The cold pipelines also include parsing,
validation, execution and common JSON serialization.

#### Rule lists at consumer entry points

Use the configured validator for the rule lists below. Identify
the exact frozen array separately from an ordered copy of its
factories. The former gets the grouped enter/leave visitor. Copies
and other lists resolve the factories individually. The shim runs
its configured native rules before its custom visitors, with both
phases sharing the error cap.

| Consumer | Rules passed to `validate` when validation runs |
| --- | --- |
| Direct GraphQL.js 17.1 API | Omitted or `undefined` selects the module's `specifiedRules` array by identity. An explicit `specifiedRules` argument passes that same array. The shim has the same default argument. |
| Mercurius 16.13.0 | A new `[...specifiedRules, ...validationRules]` on each document miss, even with no extras. Configured extras come from an array or a function. A hot document cache hit skips this call. |
| Yoga 6.1.1 with Envelop 6.0.1 | Yoga calls `enveloped.validate(schema, document)`. Its engine hook appends each specified factory to Envelop's request-local list. Later validation hooks can append extras or replace the validator or result. A validation-cache hit can supply the result directly. |
| graphql-http 1.23.1 | The built-in request path spreads `[...specifiedRules, ...validationRules]` for an array, including the default empty array. A callback receives `specifiedRules` and supplies the complete list, which can be the original array, a copy, or any other sequence. A supplied `validate` or `onSubscribe` can take over the step. |

Reject substituting native default validation for the exact shim
array, an ordered copy, or that prefix followed by custom rules.
The trial passed these lists through native validation with omitted
`rules` and left the separate custom phase in place. Replay all 3,370
kit validation vectors against the shipped shim at the default cap
and caps one and two. The omitted argument, ordered copy, altered
sequence and specified prefix with an extra first-field reporter
all produce identical serialized diagnostics to the shipped shim
on this corpus, including locations and positions. Use focused
cases alongside the vectors:

- In the authored-order test, a literal with duplicate unknown
  input fields puts the duplicate before the unknown-field
  diagnostics in the configured list. Native default puts the
  unknown fields first. At cap two, the trial replaces the
  second diagnostic with the first unknown field. The omitted
  argument, exact array and ordered copy all show the change in
  both ESM and CommonJS.
- On a bound incremental profile, native default includes the
  staged-delivery rule. It rejects `{ value @stream }` on a
  scalar field. The shim's specified list accepts that document.
  Factory or array identity alone cannot preserve that verdict.
- GraphQL.js 17.1 initializes the supplied rules in list order
  and runs them together at each node. On `{ value missing }`,
  an extra rule reporting on `value` precedes the specified
  missing-field diagnostic, even when the extra is last in the
  rule list. At cap one, the extra survives with its line 1,
  column 3 location. The current shim and the trial report the
  specified error first. This order differs from GraphQL.js
  independently of Q38 and wording. When the extra reports at
  `missing` itself, both engines put the specified diagnostic first.
  Pin the existing
  shim order, cap and explicit custom-error metadata in
  [the shim tests](../packages/graphql-js/src/shim.test.ts).

Correctness decides this rejection before throughput or packed
cold `hello` p99 timing. A completed native-default error list
has already chosen its capped prefix. Its diagnostics cannot be
interleaved by source position with a later custom pass. Keep the
existing configured path and custom-error behavior.


#### Field diagnostics in non-composite scopes

Report unresolved fields through the shim's `FieldsOnCorrectTypeRule`
only in composite parent scopes. GraphQL.js 17.1 and the shim's
public `TypeInfo` clear the parent type on entry to a selection set
under a scalar or enum. Apply that boundary in the shim's rule adapter.
Keep the shared native schema cursor and native diagnostics.

Keep `ScalarLeafsRule` on the field that declares the invalid selection.
For `{ count { name } }` where `count: Int`, report one leaf-selection
error, including at `maxErrors: 1`. Apply the same parent check to
wrapped leaves and to aliases and meta-fields selected inside them.
Continue traversing the selection, so directives, conflicting aliases
and fields under a new composite fragment condition are still checked.

Report directive errors during the walk and field-merge errors at
document exit. On `{ count { x: one @unknown x: two } }`, this puts
the directive error before the alias conflict. At `maxErrors: 2`,
the shim keeps the leaf and directive errors before truncation.
GraphQL.js keeps the leaf and alias-conflict errors before
truncation. Keep the order in the
[differences table](../packages/graphql-js/README.md#differences-from-graphqljs-171)
and pin it for default and copied rule lists in
[the shim tests](../packages/graphql-js/src/shim.test.ts).

Check the boundary against the pinned validation kit and GraphQL.js
17.1. Against `81efe9d`, all 3,370 kit verdicts and all native
diagnostics remain identical. GraphQL.js agrees with 3,333 verdicts.
Its 37 existing disagreements cover 23 field-merge, six input-value,
four possible-spread and four variable-usage vectors. Shim diagnostic
counts at the default cap and at caps one and two agree on 3,289
vectors, up from 3,268, with default or copied rules. Isolated
field-rule counts agree on all 3,370, up from 3,349. The 21 changes
are `LeafFieldSelections` 8–18, 20, 30–32, 34–35, 37–39 and
`LeafFieldSelections-spec-2`. Exact formatted output agrees on 1,101
vectors in both revisions. Preserve shim wording, coordinate
extensions and location policy.

#### Fresh validation cost of the composite-parent check

Measure fresh direct requests against `81efe9d` in separate processes
on Node 22.23.5 (Apple M3 Ultra). Use four mirrored pairs through the
[direct replay](../bench/cold-pipeline.mjs) with 1.1 s warm-up and three
550 ms laps per process. Require matching authored response hashes.
Latencies below are median milliseconds per operation with observed
ranges and changes between paired process medians.

| Fresh shim fixture | Rules | Base ms (range) | Composite check ms (range) | Paired latency |
| --- | --- | ---: | ---: | ---: |
| 8,192 fields | default | 8.161 (8.063–9.160) | 8.156 (8.032–8.594) | +2.1%, +2.2%, -0.6%, -8.2% |
| 8,192 fields | copy | 9.346 (9.162–9.554) | 9.343 (9.219–9.713) | -0.9%, +0.6%, +1.7%, -2.9% |
| Fan-out 1,024 | default | 4.994 (4.946–5.771) | 4.982 (4.925–5.591) | -13.2%, +11.6%, -0.4%, +0.2% |
| Fan-out 1,024 | copy | 5.777 (5.649–5.936) | 5.740 (5.640–6.325) | -0.9%, -0.2%, -1.3%, -0.1% |

Measure cold packed hello with a fresh operation name per request,
64 connections, and four mirrored pairs of 5 s warm-up and 12 s
measured through the [HTTP replay](../bench/scoreboard-http.mjs).
Use Mercurius 16.13.0 and Fastify 5.12.8. Response hashes match and
the cache probe records four misses per arm. Throughput is 27,019
req/s (26,911–27,124) at baseline and 27,148 req/s (27,065–27,376)
with the check. Paired changes are +1.1%, 0.0%, −0.2% and +1.6%.
Median p99 is 5.219 ms (5.191–5.423) and 5.163 ms (5.111–5.199),
respectively. Paired p99 changes are −1.4%, +0.2%, −4.6% and −1.9%.
The direct and packed ranges overlap. Compatibility decides the
parent check, with no reproduced latency regression.

### Error descriptors without source metadata

Error instances without source, path or cause reuse the same descriptor
definitions. Each instance still owns its name and metadata properties,
gets its own native `Error` stack, and holds an independent mutable
extensions object. Writing locations replaces the accessor on that
instance. Errors with a source or positions retain the lazy location
lookup. Correctness sets the metadata boundary. Performance decides to
share the descriptor definitions on that boundary.

On the 64-invalid-selection fixture, constructing `GraphQLError`
accounted for 77.3–77.5% of baseline shim CPU samples and 62.2–63.6%
of sampled allocated bytes. The first isolated descriptor trial moved
parser-owned throughput 2,709 → 2,766 ops/s (paired +2.8% / +1.4%),
with median p99 946.5 → 572.8 µs. Editable throughput was
2,712 → 2,756 ops/s and p99 947.2 → 532.4 µs.

The final confirmation uses grouped dispatch on both arms and includes
the descriptor changes only in the candidate. Two mirrored built-package
pairs, three 350 ms laps per process on the same M3 Ultra and Node 22.23.5.

| Invalid selections | Before ops/s (range) | After ops/s (range) | Paired changes | Before p99 µs (range) | After p99 µs (range) |
| --- | ---: | ---: | ---: | ---: | ---: |
| Parser-owned | 2,772 (2,729–2,851) | 2,858 (2,811–2,954) | +6.6% / +0.7% | 969.7 (961.0–989.4) | 547.4 (452.8–727.3) |
| Editable | 2,793 (2,513–2,812) | 2,891 (2,796–2,951) | +10.2% / +1.2% | 991.1 (968.6–1,265) | 470.8 (420.1–599.1) |

The throughput ranges overlap and the second pair is within 2%.
The lower p99 ranges repeat from the isolated trial. Keep the change
for that tail reduction. Valid deep and overlapping-fragment parser-owned
throughput medians moved by +0.2% and −0.1%, with overlapping p99
ranges. The new regression checks property attributes, stack,
location writes and independent extensions.

#### Remaining invalid-selection cost

Two serial 330 ms replays after the descriptor change put the
64-invalid-selection fixture at 43,257 native ops/s,
3,071 shim parser-owned, 3,067
shim editable and 1,056 GraphQL.js 17. The parser-owned
CPU profile attributes 78.9% of samples to constructing `GraphQLError`
and 2.8% to the composed walk. The constructor represented 42% of
sampled allocated bytes.

Returning native records would change the public Error instances,
stack and metadata properties. Preserve those diagnostics together with
error order and independent mutable extensions. A separate trial could
measure building compatible errors directly from validation records
to omit the intermediate `ResponseError` and extension copy. There
is no measured further win on that path in this round.

#### Direct conversion of native diagnostic records

Construct the shim error from the native record's message, path, and
cause. Allocate its public extension record once and write the schema
coordinate over any supplied extension of the same name. Preserve the
original error or synthesize it for a non-Error cause or a field path,
as in the response adapter. The existing syntax-source handling and
formatted execution response path retain their location behavior.

Validation adapts the retained diagnostic prefix in one pass. It
appends the same limit diagnostic when needed. Each result owns its
error instances and copied record extensions. The constructor still
provides a native Error stack, the same own property descriptors,
and individually writable locations. Correctness rules out returning
plain records, suppressing stacks, or caching mutable errors and
extensions across invocations.

Baseline `f2d5f6d`, Node 22.23.5, Apple M3 Ultra. The built-package
validation benchmark ran serially, two processes per arm and three
390 ms laps per process. The baseline bracketing both candidate arms
gives mirrored order for each. Throughput and p99 report pooled medians
and observed ranges. Pair changes compare individual process medians.

| Validation fixture | AST ownership | Baseline ops/s (range) | Direct conversion and prefix loop ops/s (range) | Paired change | Baseline p99 µs | After p99 µs |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| invalid selections | parser-owned | 2,854 (2,836–2,941) | 3,203 (3,079–3,296) | +12.4% / +12.0% | 525.5 (456.7–558.4) | 476.2 (406.1–508.9) |
| invalid selections | editable | 2,842 (2,775–2,862) | 3,237 (3,216–3,261) | +14.3% / +13.7% | 488.2 (466.8–579.2) | 422.8 (401.8–528.5) |
| wide | parser-owned | 24,237 (24,081–25,105) | 24,296 (23,911–25,020) | +0.2% / +0.2% | 67.5 (51.9–73.8) | 65.3 (52.1–69.7) |
| wide | editable | 23,300 (22,608–23,669) | 23,223 (22,846–23,806) | +0.4% / +1.0% | 57.4 (56.0–77.9) | 57.1 (56.2–70.8) |
| deep | parser-owned | 14,540 (13,665–14,788) | 14,465 (14,252–14,623) | -1.2% / -0.1% | 157.5 (90.6–167.7) | 154.9 (91.5–165.4) |
| deep | editable | 13,356 (12,583–13,512) | 13,320 (12,910–13,481) | -2.4% / -0.2% | 108.9 (102.0–187.6) | 113.6 (99.0–168.1) |
| overlapping fragments | parser-owned | 6,839 (6,636–6,953) | 6,933 (6,920–6,986) | +0.7% / +4.1% | 343.4 (216.0–387.5) | 272.6 (194.5–371.1) |
| overlapping fragments | editable | 6,060 (5,595–6,140) | 6,088 (5,828–6,130) | +0.1% / +0.4% | 596.0 (563.5–617.6) | 589.0 (556.5–624.1) |

Performance decides to keep direct conversion and the prefix loop.
The valid fixture ranges overlap and the few slower individual pairs
do not show a repeatable slowdown. This also removes the truncated
record array and avoids a per-error map callback.

Direct conversion alone kept the original validation map. The spread
trial used a null-prototype literal with object spread instead of
assigning extension fields to a null-prototype record. Spread kept
the prefix loop and used its own mirrored comparison against the
selected copy method. Its invalid throughput did not improve and
its p99 was higher at the median. Reject spread on performance grounds.

| Trial | Fixture and ownership | Control ops/s (range) | Trial ops/s (range) | Paired change | Control p99 µs | Trial p99 µs |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Direct conversion only | invalid selections, parser-owned | 2,854 (2,836–2,941) | 3,010 (2,936–3,142) | +2.4% / +10.1% | 525.5 (456.7–558.4) | 508.1 (420.7–567.2) |
| Direct conversion only | invalid selections, editable | 2,842 (2,775–2,862) | 3,025 (2,895–3,152) | +4.1% / +8.2% | 488.2 (466.8–579.2) | 440.3 (427.9–566.9) |
| Direct conversion only | wide, parser-owned | 24,237 (24,081–25,105) | 24,584 (23,164–24,754) | +1.5% / +1.3% | 67.5 (51.9–73.8) | 68.0 (53.6–71.3) |
| Direct conversion only | deep, editable | 13,356 (12,583–13,512) | 13,405 (13,224–13,595) | +0.3% / +1.3% | 108.9 (102.0–187.6) | 103.5 (99.7–173.2) |
| Null-prototype spread | invalid selections, parser-owned | 3,300 (3,209–3,364) | 3,117 (3,077–3,273) | -7.5% / +0.7% | 446.0 (391.8–498.1) | 493.0 (397.6–524.7) |
| Null-prototype spread | invalid selections, editable | 3,257 (3,140–3,372) | 3,138 (3,061–3,190) | -7.7% / -0.2% | 433.9 (400.0–480.4) | 440.3 (427.7–555.6) |
| Null-prototype spread | wide, parser-owned | 24,637 (24,365–24,992) | 24,569 (24,396–24,739) | -0.3% / +0.0% | 66.1 (52.6–70.2) | 66.4 (53.0–72.1) |
| Null-prototype spread | deep, editable | 13,336 (13,134–13,528) | 13,215 (13,156–13,488) | -0.1% / +0.6% | 106.9 (101.9–175.6) | 103.0 (98.8–180.2) |

The 650 ms allocation profiles sampled the same invalid-selection
workload. Values are medians of two processes for each build.

| AST ownership | Baseline sampled bytes/op | After sampled bytes/op | Change | After constructor CPU share |
| --- | ---: | ---: | ---: | ---: |
| parser-owned | 151,023 | 131,645 | -12.8% | 79.7–79.8% |
| editable | 159,038 | 139,113 | -12.5% | 79.4–80.2% |

The same paired replay put native at 44,170 ops/s and
GraphQL.js 17 at 983 ops/s. The remaining shim cost
is dominated by constructing the compatible objects. Keep the
stack and public diagnostic metadata. This round leaves that
constructor cost in place.

### Concrete result list allocation

The shim publishes native result arrays directly. The executor uses one
empty array literal for concrete object lists. It has no shim allocator
option or lookup.

The constructor factory removed repeated promotion in a tight in-process
replay, where V8 allocated the array literal in old space. The packed
Mercurius worker did not reproduce that promotion. In six mirrored
packed pairs, the factory reduced throughput in five pairs, with a
median paired change of −1.45%, and raised p99 by 1–8 ms in every pair.
Performance on the packed consumer decides the outcome. Remove the
factory and its executor hook. Keep the regression for nested response
lists and opaque scalar values.

An earlier publication-time copy reduced promotion but slowed packed
Mercurius from 8,046 to 7,630 requests/s and raised p99 from 13–15 to
16 ms. Reject that traversal as well.
[LLP 0013](0013-benchmark-harness.guide.md#shim-wide-result-list-promotion)
records the retainers, V8 feedback and paired runs.

### Resolver routing by coordinate

Compile the set of routing coordinates once per schema and native document.
For a single operation with concrete, unambiguous selections, also compile
a response-key tree with one parent typename per concrete selection scope.
Each response key selects a child scope or a terminal entry. Numeric list
indices keep their own typeless path nodes. Build a request-local linked path when a callback needs a
resolver-info object. An incremental operation can use the same recipe
across field directives and inline fragments on the current concrete type.
Cache that recipe separately for immutable documents. Keep the path
scope across all of the operation's payloads. For named fragments,
abstract types and merged selections, record concrete ancestors during
execution. Those documents still use the plain resolver table.

Select field and subscription hooks at execution entry. Reuse a plain
coordinate table from the document plan when the field entries, hooks
and execution mode match. Build a new table when Mercurius or Apollo
changes hooks between requests. The table binds definitions and callback
identities. Request data and context stay with that execution, so overlapping
requests can use different hook snapshots. Request-specific fallback
callbacks are bound for their invocation. A subscription binds its field
hooks when the stream opens.

For fragment arguments, resolver tables still bind only coordinate and
callback identities. The native operation plan carries the fragment
structure, and its request-local scopes carry distinct bindings for each
collected field detail. Aliases sharing a resolver can read different
fragment inputs in the same request, including on plan reuse.

Unadorned scalar properties and statically typed composite properties
use native property resolution directly when output adaptation is unnecessary.
Custom field resolvers, enum internals and object `isTypeOf` checks use
the shim adapter. If a property read produces a function, the method
adapter passes shim arguments and info with the original receiver.
Correctness sets these boundaries. Performance decides what belongs in
the table and when to construct it. Resolver callbacks can read all four
arguments through a rest parameter, a defaulted parameter, or
`arguments`. Binding preserves their fourth argument regardless of
declared arity. Native callers can choose the explicit metadata-free
registry in LLP 0009.

Native projection checks selected coordinates independently of who
supplied the table. The shim uses the same admission and needs no
private resolver-table marker. The default abstract resolver still
checks typename presence and preserves its `isTypeOf` fallback.
It uses the name from a single property read.

#### Synchronous request and result trial

The trial returned the native request directly from the adapter and ran
the synchronous result conversion without constructing a continuation
closure. It kept the existing asynchronous mapping and hook semantics.
In serial ABBA with three 220 ms laps per process, parser-owned hello
result throughput was 4,999,308 (4,845,465–5,114,106) → 4,921,181
(4,844,660–4,976,629) ops/s. The paired changes were −0.3% and −4.4%,
and median p99 was 0.250 µs in both builds. With common JSON, the
median was 2,553,981 → 2,541,845 ops/s (paired +0.5% and −2.1%),
with median p99 at 0.500 µs in both. Reject the change. The measured
request and result path did not close the open in-process hello gap.

#### Schema-scoped binding trial

The coordinated trial reused field bindings between document plans when
the schema coordinate, field definition, resolver and output check
matched. Each plan retained the resolver table and response-key tree.
In two serial packed runs per build, unique documents measured 5,072
(5,062–5,083) with plan-local bindings and 5,053 (5,045–5,061) req/s
with sharing. The cached hello control measured 53,427
(52,391–54,463) and 54,860 (54,585–55,135) req/s. Cached wide with
variables measured 5,958 (5,930–5,987) and 5,911 (5,910–5,911) req/s.
The warm cache checks remain the same in this variant. The change did
not improve the document-miss case it was designed to accelerate.

A second variant cached whole-schema tables per execution mode and
revalidated every field's hook snapshot at request entry. The response
key tree remained document-local. On the packed Mercurius fixtures,
unique documents measured 5,057 req/s in both builds. Cached hello
measured 53,869 (53,808–53,930) with the document table and 53,136
(52,726–53,546) with the schema table. A packed direct test of a reused
hello document on a schema with 128 additional fields measured
709,074 (681,984–725,334) and 303,464 (288,549–317,904) ops/s across
eight 400 ms laps. Both variants were around 702,000 ops/s on the
one-field schema. Verify the hook snapshot only for coordinates used
by the document. That preserves between-request replacements and
keeps unrelated schema fields out of the cached request path.

#### Resolver-info construction trial

An earlier version kept the captured path reader with the shared getter descriptors.
Storing the parent, path and path scope directly in the sidecar removed
one closure but reduced packed hello from 54,506 (54,320–54,691)
to 53,942 (53,936–53,949) req/s. The wide control measured 5,966
(5,948–5,985) and 5,994 (5,981–6,006) req/s across the same two
short runs per build.

The receiver-based literal-accessor trial cut standalone construction
from about 1.04 to 0.54 microseconds. Packed hello moved from 54,256
to 54,810 req/s and cached wide with variables moved from 5,916 to
5,867 req/s. Those measurements kept the shared own-property accessors
at the time.

Use one request-local adapter with shared methods for resolver
dispatch, path construction and metadata reads. Each info object
retains its own field and path scope. The async helpers remain one
detachable callback per request. Arguments remain fresh mutable
objects for user callbacks. Input conversion still translates enum
members and recursively adapts list and input object values. These
runtime values and writable containers belong to the resolver call.
The short packed screen changed hello
from 53,744 (53,610–53,878) to 55,040 (55,037–55,043) req/s and
wide with variables from 5,910 to 5,960 req/s. Unchanged wide
ranges overlapped at 6,004 and 5,982 req/s. The final adapter
also calls finish and path reset as shared methods.

#### Lazy resolver info

Every shim resolver invocation receives a distinct info object on the same
shared accessor prototype. Read metadata on the actual view. Own-key
enumeration and object spread omit inherited metadata. The resolver
signature, argument order and original context remain the same.

Materialise each field-node array and linked path on its first read.
Retain their identities for that invocation. Preserve the indexed ancestor
nodes that identify a concrete parent, including when a child asks for its
path before its parent reads info. A retained subscription info view keeps
the path scope of its own event. The request allocates the path index on
first use. Keep operation, fragments and variable metadata shared within the
request. Materialise variable metadata maps on first read of either map.

Signals and async helpers remain detachable functions. Create them on demand
and leave cancellation with native execution. The scalar-root shortcut uses
the same prototype and materialises its path and idle signal locally.
[Native resolver views](0009-execution.guide.md#per-object-resolver-info).

#### Resolver-info cost after the POC review

The [resolver-view workload](../bench/resolver-view-workloads.mjs) runs
the built shim through the same callbacks and results as the
[native comparison](0009-execution.guide.md#resolver-view-cost-after-the-poc-review).
A diagnostic shim build bypassed the eager path record and passed
undefined where the callback would normally receive its public info
object. It still ran the native resolver-view construction and shim
argument adaptation. The callbacks in this control ignore info.
`GQQQL_BENCH_SHIM_VIEW_CONTROL=1` selects its name and preflights in
the benchmark driver. This setup isolates the shim layer's own
construction cost.

| Warm workload | Normal shim ops/s (range) | Shim without public info construction |
|---|---:|---:|
| Flat 50,000 | 16.0 (15.7–16.2) | 25.7 (25.0–26.1) |
| Tree in list 24×512 | 39.9 (38.0–41.1) | 105.4 (104.4–106.2) |
| Nested arrays | 1,119 (1,059–1,159) | 1,752 (1,739–1,786) |
| Wide with field callbacks | 1,057 (1,014–1,085) | 1,584 (1,507–1,631) |
| Mercurius wide | 10,108 (9,147–11,107) | 9,050 (8,050–9,264) |

Each arm ran three 255 ms laps in each of two processes in baseline,
diagnostic, diagnostic, baseline order on the native comparison host
and revision. Path recording accounted for 14% of sampled CPU on
the flat list and 52% on the tree. Native field views still occupied
16.5% and 10.5%, respectively. The wide case with only its root callback
does not isolate a public-info saving from startup and timing variation.

The first compact-path trial reorganized the general traversal so
it could omit the terminal entry when its path recipe proved the
leaf was unique. Flat 50,000 advanced from 15.1 to 18.6 ops/s,
but nested arrays fell from 1,132 to 1,090 and Mercurius wide fell
from 11,037 to 9,014 in that screen. Both controls had separated
ranges. Reject changing the general traversal.

Keep the narrower terminal path change. In ordinary execution with a
concrete recipe, a terminal field constructs its linked path from the
indexed parent and native parent type. Omit the terminal entry from the
index because it has no descendants and the concrete plan gives it one
response position. Retain the indexed ancestor objects for both sibling
resolvers and the resolver that produced the parent. The regression in
[shim tests](../packages/graphql-js/src/shim.test.ts) checks these
identities, aliases, list indices and the own `path` data property.
Abstract, staged and subscription paths continue through the indexed
path for every position. Correctness decides this eligibility boundary.

In the independent narrow trial, flat 50,000 went 15.2 → 18.6 ops/s,
the tree 39.1 → 44.0 and wide with callbacks 1,055 → 1,163, with
separated ranges. The nested-array and root-only controls had
overlapping ranges and lower medians. The table repeats the comparison
with the [native depth-sized path array](0009-execution.guide.md#resolver-view-cost-after-the-poc-review)
in six 255 ms laps per arm. Performance decides to keep the reduction.

| Warm workload | Baseline shim ops/s (range) | Combined ops/s (range) |
|---|---:|---:|
| Flat 50,000 | 16.0 (15.4–16.4) | 19.2 (18.5–19.5) |
| Tree in list 24×512 | 40.2 (39.5–41.3) | 43.0 (42.1–44.4) |
| Nested arrays | 1,104 (1,060–1,116) | 1,113 (1,047–1,132) |
| Wide with field callbacks | 1,034 (1,010–1,044) | 1,156 (1,125–1,184) |
| Mercurius wide | 8,932 (8,875–9,052) | 9,110 (8,827–9,187) |

Packed Mercurius 16.13.0 wide through HTTP served identical response
bytes in baseline, candidate, candidate, baseline order, with 64
connections, 5 s warmup and 10 s measurement per process. Median
throughput was 6,775 (6,754–6,795) → 6,756 (6,722–6,790) req/s.
p99 was 18 ms in all four runs.
The longer 1,250 ms Inspector sampling repeat estimated 178.5 →
159.2 MB allocated per flat 50,000 execution, with 10 and 12
operations sampled.

#### Isolated scalar root dispatch

For a parser-owned query with one unconditional scalar root field and
no variable or argument definitions, the shim binds the selected hook
at the scalar entry. Without a request signal it uses the existing
native plain-resolver entry. The plan supplies the known public
operation and field view.
The shared info constructor receives a fresh response path, field-node
array, fragment map and empty variable metadata maps. Core execution
still owns completion, error mapping and
serialization inputs. The shim reads the public field definition and
resolver at entry so a replacement between requests takes effect.

With a single scalar position and no request signal, the resolver's
signal has no sibling, descendant or external cancellation source.
Create it on first use and retain it for that invocation. The signalled
scalar entry forwards the request signal and uses a compact native
field position behind the lazy info prototype. A pending resolver sees
the cancellation, including a first read of its signal after the
request has aborted. A signal a resolver retained from successfully
completed work remains live if the external controller aborts later.
Default source methods still receive ordinary shim metadata and their
original receiver. Preserve request-local async helpers, context and
error paths. Correctness decides eligibility. Performance decides to
keep this dispatch path. It makes the existing native scalar entry
available without constructing a native resolver view. See
[the generalized resolver-info trials](0013-benchmark-harness.guide.md#generalizing-resolver-info).

### Variable and argument adaptation

Mercurius checks the result of `validateExecutionArgs` for errors and
passes raw variables to `execute`. Its `preExecution` hook runs between
the calls and can replace the schema, document or variables. Standalone
validation and native execution each coerce their inputs. Correctness
requires both reads because raw containers can change, property access
can have effects, and custom scalar hooks can return fresh values or
fail on either call. The validation result exposes shim enum values
and writable containers, so it also cannot stand in for native variables.

Capture successfully coerced variables from the native preparation
step when the async completion hook is installed. Build that hook's
validated-argument envelope from the execution snapshot and share its
variable metadata with resolver info. The hook still waits for tracked
work. Operations without variables use the empty snapshot directly.

Share the variable metadata layout between validation and lazy
resolver-info construction for parser-owned definition lists. Cache
names, type syntax and default presence from the native definitions.
Read the public AST when a default literal needs its public view.
Resolve current public schema types and create fresh list and non-null
wrappers for each metadata map. With the standard schema lookup, reuse
the last resolved named type within the same metadata build. Non-list
scalar variables pass through as coerced. Preserve explicit raw input
presence independently of coerced presence. Read editable definitions
from their current AST each time. Scalar resolver arguments pass
through as coerced.

When native and public definitions for multiple arguments agree in
name and order, write adapted values straight into the callback's fresh
argument map. Remember which entries are ordinary scalar definitions
for the most recent matching layout within the execution. Classify
those entries from data descriptors so inspecting the layout does not
read the type of an omitted argument through an accessor. Use the
copy-and-adapt path for a lone argument or differing layouts to preserve
native key order and public conversion order.

Share adapted input objects and lists across callbacks in one execution
when parser-owned operation variable definitions establish native
ownership. Key reuse by native value identity and equivalent input type.
The argument map remains fresh, and the eligible variable metadata view
reuses the same adapted containers. Resolvers treat inputs as read-only
under the [execution purity contract](0009-execution.guide.md#default-property-scheduling-contract).
Keep enum-bearing containers on live conversion and reread their public
enum values. Containers reached through opaque scalar values, editable
documents, or fragment-local bindings without operation-variable
provenance retain ordinary adaptation.

Expose typed resolver arguments through recursively readonly properties and
lists. Keep the compatibility default for untyped GraphQL.js callbacks.
Pass a readonly variable map to scalar literal parsers. Raw scalar values
enter hooks as `unknown`, and context and schema construction keep their
existing types. TypeScript checks writes through these typed arguments.
It cannot enforce purity through an explicit cast, an opaque object's
methods, or JavaScript callers.

The native plan can reuse frozen argument literals and schema defaults
across executions. Their occurrence in a resolver argument alone gives
the shim no ownership proof for a writable projection. Keep that
boundary and keep the live check on opaque scalar results. The separate
Mercurius preflight coercion above belongs to a public call boundary.

The packed wide-argument screen improved from 3,155 (3,143–3,167)
to 3,322 (3,314–3,330) req/s with the shared metadata layout and
scalar pass-through. The simple variables control moved from 5,936
to 5,942 req/s with overlapping ranges. Replacing scalar-list item
mapping with a shallow slice retained fresh writable arrays but
reduced wide-argument throughput from 3,200 (3,182–3,219) to
3,022 (3,000–3,045) req/s. Literal arguments fell from 4,208 to
3,887 req/s. Keep the existing list copy.

An empty shim scalar-hook registry uses the shared structural
compiler from LLP 0009. Native coercion and public metadata adaptation
keep their separate representations.

Keep the existing admission rule for caching the full shim variable
plan. Extending it to parser-owned nested definitions with no custom
scalar hooks reduced packed mixed-argument throughput from 3,420
(3,418–3,422) to 3,319 (3,225–3,414) req/s in the paired screen.
The simple variables control moved from 5,954 to 5,938 req/s with
overlapping ranges. The native diagnostic stayed near 6,745 req/s on
mixed arguments. The wider cache offered no measured reason to keep it.

### Retired Envelop-specific paths

- Remove the resolver Proxy and its per-column lookup of newly installed
  hooks. Remove per-position rereads of adapted field callbacks. The native
  registry contains plain entries from the execution's hook selection.
  This retires the earlier next-column and next-item visibility rules.
- Remove the document scan and native resolver interception for introspection
  fields. Native execution introspects the schema directly. The public
  introspection views still serve plain Yoga and GraphQL Tools.
- Remove split source and selected-event execution for plugins that rebuild
  subscription context per event. This removes the shim's
  `createSourceEventStream` and `validateSubscriptionArgs` exports and
  the associated native compatibility entry points. Subscription results
  remain available through `subscribe`.

Phil kept the retired entry points removed. This includes native
`openSubscription`, shim `createSourceEventStream` and
`validateSubscriptionArgs`, and the `ValidatedSubscriptionArgs` type.

The removed Proxy was the only production Proxy in the shim or resolver
boundary. The shim passes source objects directly. See [lazy resolver info](#lazy-resolver-info)
for the current view.

Apollo installs its user-field wrappers before calling the executor.
Mercurius can define resolvers and extend an already-served schema
between requests. These paths and GraphQL Tools schema construction
remain in the packed tests. The Envelop probe exercises common execution,
masking and formatting through `useEngine`.

[Serial results and interpreter control](0013-benchmark-harness.guide.md#cached-mercurius-routing-and-the-interpreter-floor).

Mercurius uses its interpreter mode with the shim. Stock Mercurius with
GraphQL.js and JIT compilation enabled is a benchmark reference in LLP 0013.
The shim does not delegate execution to graphql-jit.

Conversion cost is benchmarked on its own (LLP 0013).

Compatibility adaptations stay in the shim. The core's design and
performance concessions, including Q37–Q39, govern the implementation.
The shim can reuse derived data by identity for immutable parser-owned
documents and native schemas. Plans that capture input coercion defaults
are reused only for specified scalars. Response paths retain concrete
parent types and use a separate scope per subscription event.
The earlier [shared-getter trial](../docs/support/performance-continuation.md#resolver-info-object-literal-getters)
measured packed direct execution and Yoga before the move to
[resolver info with data properties](#resolver-info-with-data-properties).

The built shim uses a shared CommonJS implementation behind the CommonJS
and ESM entries, including deep imports. This preserves class and rule
identity when a consumer process uses both loading modes. The declarations
share their class definitions across both formats and entry points as well.

The parser's token-driven entry handles mixed documents with experimental
fragment arguments and remains available to parser subclasses. Native SDL
parsing checks the contents of each token-delimited SDL production.
Conversion layouts preserve the public visitor property order, with
wrappers for names stored as strings on native nodes.

Editable conversion reads the current AST on each call. Selection sets,
fields, inline fragments and directives construct native objects directly
in the layout's property order. Other nodes use the common shape
traversal. Indexed layout iteration and reused list callbacks showed
overlapping conversion results.
[Measurements](../docs/support/performance-continuation.md#editable-shim-conversion).

### Editable execution snapshots

An execution of a caller-owned document reads its current executable AST
properties in conversion order. On the first call, use the normal
conversion. On subsequent calls, compare the new native projection with the
last immutable execution snapshot for that document. Reuse the snapshot only
when all projected keys, array slots and scalar values match, including the
order of definitions, selections and arguments. Source locations are absent
from native nodes under Q38. Document identity alone proves nothing about
the current AST.

The weak cache holds one snapshot per live source document. An edit creates
a separate snapshot and plan, so a deferred payload already in flight can
finish using its prior selection. The ordinary and staged routing tables
retain their separate cache entries. Resolver hook snapshots are still
checked at execution entry. The public conversion helper still returns a
fresh result for editable documents. An executable snapshot owns its graph
and freezes its nodes and lists before publishing any resolver views. An AST
that embeds an existing native view or uses an application-defined list
projection takes the uncached route. Resolver metadata that came from the
caller document, such as `info.operation`, still uses that document.

Correctness decides what can be reused. Root identity, a mutation counter
for edits the shim observes, and hashing without an exact check cannot
account for all in-place writes. Freezing the graph does not make getters
constant. Performance decides when to adopt the exact check. Per-node reuse
still walked the whole AST and assembled another parent on a mismatch. A
document-level check gets the warm routing and plan reuse with fewer
allocations on each hit.

[The retention probe](../bench/shim-editable-retention.mjs) drives 128
one-use documents, 128 warmed documents and 128 consecutive edits to one
live document through the built shim. With `--expose-gc`, all 512 dropped
document and field references and all 127 superseded snapshot field
references were collectible. The live document retained and reused its
latest snapshot. This checks both weak document ownership and eviction
of old snapshots on an edit.

#### Measurements

Node 22.23.5 on Apple M3 Ultra, baseline `4e4899e`. The synchronous
fixtures use the existing Mercurius documents, schema, resolvers and
authored response bytes in the `shim-editable` phase. The editable input
is a GraphQL.js 17.1 AST. The parser-owned input and a fresh clone on each
execution are controls. The staged runs consume the existing nested-defer
and wide-stream fixtures. Both builds emit the same 3 and 121 payloads
respectively, with identical data, pending and completed counts.

The baseline CPU profile samples below are inclusive for each named stack
group. Groups can overlap. Conversion also ran on its own in the same
fixture. Dividing execute throughput by conversion throughput estimates
the conversion-only share. It omits the allocation, routing and planning
that follow a fresh conversion.

| Existing workload | AST conversion CPU | Shim routing CPU | Native plan lookup/build CPU | Public AST view CPU |
| --- | ---: | ---: | ---: | ---: |
| Hello | 4.2% | 6.0% | 5.0% | 15.4% |
| Wide | 0.7% | 2.0% | 0.6% | 1.7% |
| Wide with variables | 1.3% | 2.2% | 0.6% | 1.3% |
| Multi-root | 5.8% | 7.5% | 1.8% | 15.3% |
| Mixed-192 | 14.5% | 2.5% | <0.1% | 12.4% |
| Nested defer | 4.1% | 5.1% | 2.2% | 0.0% |
| Wide streams | 0.5% | 0.3% | 0.6% | 0.0% |

Conversion alone costs roughly 0.27 µs on hello, 0.51 µs on wide,
0.87 µs with variables, 0.81 µs on multi-root and 159 µs on mixed-192.
That is about 6%, 1%, 1%, 5% and 14% of baseline execution time.
Reusing an exact projection also keeps the routing and native plan warm
and lets resolver views reuse their native field nodes. Wide streams spend
most of the time in delivery after conversion.

**Trial screen.** Serial baseline, two processes per trial, mirrored
baseline. Each process used three 300 ms samples on editable clones of
the same parser-owned ASTs. Cells show median ops/s and median p99 in µs.
The freeze trial uses frozen inputs and the other columns use mutable inputs.

| Workload | Baseline | Whole-document exact check | Per-node reconstruction | Frozen identity | Direct construction cases |
| --- | ---: | ---: | ---: | ---: | ---: |
| Hello | 226,838 / 4.71 | 618,899 / 2.12 | 548,245 / 2.38 | 1,631,042 / 0.81 | 192,445 / 4.85 |
| Wide | 16,853 / 383.98 | 18,804 / 125.71 | 18,479 / 127.23 | 20,511 / 141.06 | 16,693 / 461.04 |
| Wide with variables | 16,424 / 417.96 | 17,983 / 200.04 | 17,642 / 190.56 | 20,022 / 210.40 | 15,813 / 500.98 |
| Multi-root | 60,241 / 19.46 | 117,481 / 10.90 | 109,116 / 11.83 | 249,111 / 4.98 | 52,799 / 20.65 |
| Mixed-192 | 837 / 2910.69 | 1,310 / 975.12 | 1,203 / 1034.85 | 3,053 / 519.06 | 855 / 2737.27 |

A shallow-frozen identity cache gave unchanged mutable throughput and
the frozen hits above. Even deeply frozen documents can expose names or
values that change through accessor state. The accessor regression
exercises that case. A partial mutation check can miss any rewritten
deep argument, directive, selection, variable definition or fragment
spread tested here. Reject both as freshness proofs. Reconstructing
from shared subtrees was slower than reusing one checked immutable
projection for each document. The direct-construction trial regressed
hello and multi-root without a reproducible gain on mixed-192. Sharing
cache-specific conversion branches with the public bridge also lost
7–26% in standalone conversion on the first matched pair, so the public
bridge keeps its original implementation.

**Final mirrored check.** ABBA order, independent serial processes, three
350 ms laps per process. Each throughput and p99 cell has its median and
observed range. Pair changes compare process medians. About 2% is the
throughput noise floor.

| Reused editable workload | Baseline ops/s | Snapshot ops/s | Pair changes | Baseline p99 µs | Snapshot p99 µs |
| --- | ---: | ---: | ---: | ---: | ---: |
| Hello | 208,120 [183,685–243,936] | 672,872 [657,043–679,898] | +238.1% / +206.8% | 5.27 [4.88–6.25] | 1.92 [1.92–2.04] |
| Wide | 16,421 [16,162–16,985] | 18,862 [18,325–18,899] | +16.1% / +14.7% | 413.06 [377.42–425.12] | 140.40 [124.50–142.13] |
| Wide with variables | 16,091 [15,706–16,437] | 17,812 [17,148–17,948] | +12.0% / +10.0% | 449.48 [430.71–459.67] | 215.44 [206.58–236.42] |
| Multi-root | 57,927 [56,145–59,050] | 125,283 [122,479–127,593] | +126.2% / +113.7% | 19.77 [19.29–20.92] | 10.27 [10.00–10.58] |
| Mixed-192 | 850 [822–873] | 1,384 [1,296–1,472] | +65.8% / +60.1% | 2,711.38 [2,377.96–3,165.00] | 961.37 [852.67–1,124.79] |
| Nested defers | 72,794 [69,854–74,848] | 77,693 [76,199–78,703] | +6.9% / +4.8% | 21.27 [20.25–22.04] | 17.19 [16.83–17.42] |
| Wide streams | 6,581 [6,074–6,621] | 6,773 [6,619–6,922] | +2.1% / +5.2% | 278.31 [273.00–345.17] | 215.27 [210.13–227.25] |

The mixed sweep's fresh-wide pair changes were −3.1% and −1.3%
with overlapping sample ranges. A fresh-only ABBA repeat at 450 ms put
them at −0.1% and +1.5%, with 14,246 → 14,486 median ops/s and
419 → 405 µs p99. Fresh mixed-192 was 320 → 345 ops/s and
5,201 → 4,892 µs p99 in the repeat, with overlapping ranges.
On an isolated conversion-only repeat the hello, wide and mixed-192
ranges overlapped. The medians were 4.28M → 4.27M, 1.99M → 2.04M
and 6,483 → 6,528 ops/s respectively. Parser-owned wide and variables
were within 1% in both mixed pairs. Parser-owned multi-root and
mixed-192 moved in opposite directions across pairs.

Reproduce the synchronous rows with
`GQQQL_MEASURE_MS=350 pnpm --filter ./bench run bench:measure shim-editable <report>`
after building each revision. The conversion-only and fresh-clone rows
measure the public bridge and the first-use execution boundary in the
same harness. Comparisons use the same execute-only boundary, with
serialization for byte checks outside timing.

#### Direct projection construction trial

Build selection sets, fields, inline fragments and directives directly
inside the private exact projection, using the same value checks and
property order. Built-package ABBA at 220 ms per lap moved the editable
nested-defer drain from 75,432 (73,712–75,866) to 79,786
(78,552–81,519) ops/s, paired +4.7% and +8.7%. Median p99 moved
17.7 → 16.7 µs. Wide streams moved 6,084 → 6,165 ops/s, paired
+3.0% and −0.2%. The parser-owned controls for variables and
multi-root regressed in both pairs (−5.6% and −2.3%, −2.6% and
−4.1% respectively), despite retaining parser-owned document routing.
The isolated staged win did not justify the synchronous control losses.
Keep the common layout traversal.

#### Key order stored with the immutable snapshot

Record each frozen container's own enumerable keys in traversal order
when creating the snapshot. A warm comparison reads keys from the new
projection and uses the saved sequence for the old side. It compares the
entire sequence, array lengths and recursively projected values. Scalar
comparison still distinguishes signed zero. The shared empty array has no
stored key group, so an equivalent empty array does not advance the
cursor. First executions and parser-owned documents create no key groups.

Correctness decides that ordered key and value equality remains the
admission test. Performance decides to keep the saved key order. This
uses storage proportional to one frozen projection per live document and
removes the second key enumeration on warm comparisons. The projection's
AST reads and fallback for application-supplied list mapping stay intact.
Mutation tests cover reordered selections, empty lists and custom list
mapping, as well as an edit while an earlier deferred result is in flight.

On Apple M3 Ultra and Node 22.23.5, runtime baseline `58d60a3`, the
550 ms editable nested-defer profiles sampled 44,986 → 43,451
and 44,948 → 43,487 bytes/op in mirrored order.
Median sampled allocation fell 3.3%,
from 44,967 to 43,469 bytes/op. Equality-frame CPU
shares in the two samples were 12.1, 11.6% before and 11.4, 10.2% after.

Built-package ABBA in separate serial processes. The mixed replay uses
`shim-staged,shim-editable` with three 230 ms laps per case. The
separate control replay uses `shim-editable` with only the parser-owned
and fresh-clone arms, three 260 ms laps per case. p99 is in µs.

| Mixed replay | Baseline ops/s (range) | Indexed ops/s (range) | Pair changes | Baseline p99 | Indexed p99 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Editable nested defer | 74,776 (71,287–75,455) | 76,745 (76,328–78,768) | +2.2% / +3.9% | 17.88 (17.13–18.25) | 17.40 (16.79–17.67) |
| Parser-owned nested defer | 102,031 (97,416–104,371) | 103,242 (101,785–104,129) | -1.7% / +5.5% | 13.19 (12.83–13.63) | 13.06 (12.96–13.21) |
| Editable wide streams | 6,082 (6,050–6,137) | 6,096 (6,016–6,168) | +1.0% / -0.5% | 311.69 (300.83–316.00) | 306.79 (289.08–315.46) |
| Editable hello | 663,436 (622,927–674,722) | 704,141 (692,003–716,332) | +5.1% / +6.3% | 1.96 (1.92–2.21) | 1.83 (1.83–1.87) |
| Editable multi-root | 119,327 (116,111–120,824) | 121,972 (121,456–124,707) | +1.2% / +2.8% | 10.73 (10.54–11.54) | 10.73 (10.25–11.38) |
| Editable mixed-192 | 1,407 (1,384–1,433) | 1,476 (1,302–1,505) | +6.3% / +5.4% | 937.40 (870.92–1,118.67) | 910.35 (876.33–1,043.67) |

| Separate control | Baseline ops/s (range) | Indexed ops/s (range) | Pair changes | Baseline p99 | Indexed p99 |
| --- | ---: | ---: | ---: | ---: | ---: |
| hello, parser-owned | 4,451,407 (4,220,912–4,751,438) | 4,711,454 (4,537,803–4,767,125) | +0.2% / +2.1% | 0.29 (0.29–0.33) | 0.29 (0.29–0.29) |
| hello, first use | 134,671 (120,057–142,884) | 133,148 (111,734–136,367) | +1.7% / -3.8% | 8.77 (7.75–9.46) | 8.92 (8.00–10.54) |
| wide, parser-owned | 20,011 (18,566–20,333) | 20,203 (19,776–20,506) | +1.0% / +1.6% | 105.04 (71.83–143.71) | 132.83 (119.17–195.08) |
| wide, first use | 14,220 (13,941–14,697) | 14,544 (13,398–14,783) | +5.9% / +0.1% | 364.10 (356.29–390.29) | 378.77 (371.67–431.00) |
| variables, parser-owned | 19,461 (19,039–19,663) | 19,320 (19,179–19,702) | +1.6% / -1.3% | 207.21 (66.92–217.42) | 227.60 (193.92–300.25) |
| variables, first use | 13,066 (12,810–13,235) | 13,038 (11,892–13,299) | -0.6% / -0.2% | 489.33 (465.29–513.08) | 511.50 (486.00–525.63) |
| multi-root, parser-owned | 246,146 (234,481–250,297) | 245,789 (241,247–251,976) | +1.1% / -2.9% | 5.08 (4.96–5.83) | 5.04 (4.92–5.33) |
| multi-root, first use | 32,563 (31,688–32,896) | 32,257 (30,213–32,786) | +0.0% / -3.2% | 37.00 (35.42–37.54) | 37.35 (36.79–38.50) |
| mixed-192, parser-owned | 3,036 (2,852–3,071) | 3,040 (2,998–3,095) | +0.2% / -0.1% | 525.38 (511.58–591.50) | 535.40 (499.88–591.96) |
| mixed-192, first use | 343 (336–351) | 346 (330–352) | -0.3% / +2.2% | 4,704.46 (4,282.83–7,536.92) | 4,414.48 (4,118.42–4,858.54) |

In the first indexed trial, mixed wide parser-owned throughput swung
−13.3% and +18.1% across the mirrored pairs, with p99 moving between
below 170 µs and above 800 µs while p50 stayed near 67 µs. Both builds
showed the two regimes. Isolated wide first-use pairs were −1.6% and
−1.7%. In dedicated 450 ms process repeats, parser-owned multi-root
was +0.1% and +0.2%. Parser-owned mixed-192 was −3.2% and +0.7%,
with overlapping ranges. Those repeats used the same warm comparison
with key groups taken from source entries on a miss. The kept build
records the actual frozen copy's keys and separates the warmed
comparison from the first-use entry. Before that split, the inline
candidate gained +3.2% and +3.1% on editable nested defer but four
dedicated 800 ms hello first-use pairs were −1.8%, −10.3%, +1.8% and
−2.2%. The −10.3% arm also lost 12.3% on the parser-owned control.
The inline form was not selected for that first-use variation.

The first-use hello arm also had a dedicated repeat of the kept build,
two mirrored 700 ms pairs. Its pair deltas were +0.4% and −4.8%,
with the two builds' six-lap medians at 128,164 and 126,093 ops/s.
The mixed replay's first-use hello pairs were −6.7% and −0.5%.
The companion parser-owned arm also moved by −4.0% in the slower
dedicated candidate process. The repeated first-use and parser-owned
results have overlapping ranges and no consistent loss beyond the
2% noise floor across run boundaries.

The rejected enumeration arms use three 220 ms laps per process, two
serial processes per build with the baseline bracketing them. Indexed
enumeration uses a saved old sequence. Two-sided enumeration enumerates
both containers and counts matching own keys. The own-property checks
and enumeration work offset the allocations saved.

| Trial | Editable workload | Baseline ops/s (range) | Trial ops/s (range) | Pair changes | Baseline p99 | Trial p99 |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Indexed enumeration | nested defers | 74,779 (73,557–76,090) | 73,837 (72,154–75,009) | -2.1% / +0.6% | 17.81 (17.25–18.42) | 17.42 (15.67–18.46) |
| Indexed enumeration | hello | 680,720 (674,648–685,113) | 631,118 (591,440–640,020) | -9.6% / -6.7% | 1.92 (1.67–1.96) | 2.04 (1.79–2.08) |
| Indexed enumeration | mixed-192 | 1,419 (1,381–1,442) | 1,332 (1,308–1,341) | -6.8% / -5.6% | 921.71 (885.21–999.50) | 991.81 (974.75–1,030.25) |
| Two-sided enumeration | nested defers | 74,779 (73,557–76,090) | 63,364 (58,853–64,846) | -15.8% / -13.8% | 17.81 (17.25–18.42) | 21.40 (17.54–21.50) |
| Two-sided enumeration | hello | 680,720 (674,648–685,113) | 458,280 (448,430–468,592) | -31.0% / -34.1% | 1.92 (1.67–1.96) | 2.92 (2.38–2.96) |
| Two-sided enumeration | mixed-192 | 1,419 (1,381–1,442) | 1,016 (993–1,030) | -28.5% / -28.2% | 921.71 (885.21–999.50) | 1,183.29 (1,154.63–1,289.62) |

#### Editable projection and scalar comparison replay

At `71cfdd4`, Node 22.23.5 on an M3 Ultra profiled the built
shim with 500 ms CPU and allocation windows after warm-up.
Shares below are self samples as a percentage of the full operation.
The editable path projects the caller's current executable values
before attempting an exact hit. Freshness lookup selects the prior
weak entry. A match retains the immutable snapshot, routing table and
native plan.

| Warm editable operation | Conversion module CPU | Exact comparison | Node projection | List projection and callback | Editable / parser-owned sampled bytes per op |
| --- | ---: | ---: | ---: | ---: | ---: |
| Hello | 57.5% | 26.7% | 13.8% | 9.0% | 5,827 / 1,557 |
| 100-user wide | 5.0% | 2.2% | 1.9% | 0.8% | 172,730 / 168,080 |
| Mixed-192 | 49.0% | 25.2% | 13.3% | 6.4% | 1,447,951 / 962,405 |
| Nested defer | 20.1% | 9.2% | 6.0% | 3.8% | 46,471 / 41,879 |

Parser-owned documents spent at most 0.4% of sampled CPU in the same
module. In editable hello, request-entry and cache-check frames
`executionDocument` and `compareExecutionDocument` together took 5.1%.
On nested defer those entry frames together took less than 1%.
Nested-defer throughput at the comparison baseline was 75,652 ops/s
editable, 100,465 parser-owned and 113,455 native. The native drain
sampled 37,881 allocated bytes/op.

One trial shares an invocation-local callback and argument tuple across
every built-in AST list map. The other moves exact scalar comparisons
into the parent loop and recurses only into containers. Both still use
built-in map for sparse arrays and array species, read the same AST
properties in the same order, and keep ordered own-key comparison for
the new projection. A layout alone cannot prove the exact own-key set
of records exposed to inherited setters or custom array species.

The timed replay runs each build in a distinct process in baseline,
candidate, candidate, baseline order. Each process warms all cases and
uses three 320 ms laps for callback reuse or three 340 ms laps for
scalar comparison. The table gives six-lap medians and observed
ranges. Pair changes compare process medians. A positive throughput
change and a negative p99 change favor the candidate.

| Trial and workload | Baseline ops/s with range | Trial ops/s with range | Pair throughput changes | Baseline → trial p99 µs | Pair p99 changes |
| --- | ---: | ---: | ---: | ---: | ---: |
| Reused callback, editable hello | 712,572 (694,662–719,934) | 720,082 (630,499–738,306) | +0.4% / +2.5% | 1.83 → 1.79 | +0.1% / −4.4% |
| Reused callback, first-use hello | 134,995 (132,439–138,444) | 131,292 (127,971–139,728) | −4.6% / −0.5% | 9.00 → 9.69 | +6.0% / +9.9% |
| Reused callback, editable mixed-192 | 1,445 (1,419–1,466) | 1,477 (1,431–1,495) | +2.8% / +0.9% | 959.02 → 913.63 | −10.9% / −3.2% |
| Reused callback, editable nested defer | 75,896 (75,234–76,299) | 75,421 (71,084–76,558) | −0.8% / −0.2% | 17.48 → 17.46 | −1.0% / +1.0% |
| Direct scalars, editable hello | 696,948 (683,689–713,600) | 729,527 (686,510–745,441) | +5.5% / +2.9% | 1.83 → 1.77 | −2.3% / −4.5% |
| Direct scalars, editable wide | 13,743 (13,406–14,170) | 14,059 (13,329–14,335) | −0.9% / +3.3% | 176.23 → 163.38 | −14.9% / +1.4% |
| Direct scalars, first-use wide | 11,407 (11,225–11,679) | 11,205 (11,103–11,433) | −0.8% / −3.7% | 350.38 → 335.58 | −16.9% / +2.6% |
| Direct scalars, editable variables | 13,237 (12,479–13,647) | 13,609 (13,234–13,865) | +2.2% / +1.3% | 267.06 → 230.31 | −18.0% / −6.4% |
| Direct scalars, editable multi-root | 126,185 (120,104–128,412) | 126,449 (122,156–129,405) | +0.6% / −0.2% | 10.13 → 10.48 | +3.2% / +5.5% |
| Direct scalars, editable mixed-192 | 1,490 (1,428–1,510) | 1,527 (1,478–1,545) | +4.2% / +2.2% | 914.71 → 868.56 | −13.5% / −1.9% |
| Direct scalars, parser-owned mixed-192 | 3,124 (3,068–3,164) | 3,036 (2,932–3,122) | −3.7% / −2.6% | 523.29 → 523.52 | +3.8% / −1.7% |
| Direct scalars, editable nested defer | 75,652 (70,937–77,468) | 76,977 (75,198–78,145) | +4.6% / −2.0% | 17.56 → 17.35 | −4.2% / +1.2% |
| Direct scalars, parser-owned nested defer | 100,465 (97,443–103,700) | 104,236 (100,394–105,236) | +4.2% / −0.4% | 13.33 → 12.88 | −6.8% / +1.9% |
| Direct scalars, native nested defer | 113,455 (112,181–114,109) | 112,692 (107,371–114,459) | +0.1% / −1.3% | 11.83 → 11.85 | +0.0% / +0.4% |

Performance rejects callback reuse. It offers no repeatable gain on
nested defer and increases first-use p99 in both pairs. Both builds
passed all 58 focused shim tests, including deep edits and in-flight
defer on the prior snapshot.

The packed Mercurius 16.13.0 / Fastify 5.12.8 replay used 64
connections, 5 seconds of warm-up and 10 seconds of measurement per
process, with one in eight successful responses sampled for
microsecond p99. The editable arm supplies one cloned AST per cached
Mercurius document through `preExecution`. The parser-owned arm
uses the route's cached parser result. Each arm has the same hooks
and response bytes on both builds.

| Packed wide arm | Throughput process pairs, req/s | p99 process pairs, µs |
| --- | ---: | ---: |
| Editable | 7,749.64 → 7,745.28 / 7,734.73 → 7,758.00 | 16,255 → 16,271 / 16,295 → 16,247 |
| Parser-owned | 7,990.73 → 8,014.55 / 7,924.19 → 8,034.00 | 14,759 → 9,183 / 8,711 → 8,543 |

Both editable throughput and p99 stayed within 0.3% in each pair.
The parser-owned p99 had a 6.0 ms spread between the two baseline runs.

The second 340 ms replay reversed process order. It confirmed an
editable hello win of +3.9% and +4.6%, with six-lap medians of
690,590 → 718,811 ops/s. Editable nested defer reached 75,655 →
77,576 ops/s (+4.2% / +2.4%) with p99 17.25 → 17.17 µs. The more
isolated 420 ms controls cleared the initial parser-owned mixed-192
throughput loss (+2.3% / −0.2%, 3,060 → 3,097 ops/s). First-use wide
throughput in that control moved +5.0% / −4.2% with overlapping
ranges. Native wide-stream throughput changed −0.4% / +1.7%.
The direct scalar comparison spent 22.9% of sampled mixed-192 CPU
in the comparator, down from 25.2%. For nested defer that share
moved from 9.2% to 9.8%. Allocation is still dominated by the
projection and the work beyond it.

Performance rejects direct scalar comparison on the full matrix.
Parser-owned wide in the second mixed replay moved from 162.29
(135.62–190.17) to 190.85 (135.54–214.67) µs p99, with pair changes
of +34.1% and +14.1% and essentially flat throughput (14,768 → 14,713
ops/s). Its p99 changes in the first mixed sweep were −22.2% and
+10.5%. The isolated parser-owned wide control also split (−5.3% /
+13.5%, 133.81 → 142.69 µs). The observed ranges overlap, so these
runs do not establish a stable causal regression. Together they
fail to demonstrate a hold on that tail, and the packed editable
arm only breaks even. The shipped code keeps the full projection
and exact comparison.

### Incremental payload adaptation

Native success payloads already have the shim's public shape. Deliver
them without rebuilding their records, patch arrays or completion arrays.
Convert errors to `GraphQLError` on initial payloads, patches and
completion entries. Copy only the containers that carry converted errors.
Use the native iterator for pull ordering and cancellation, and map each
result in one continuation. A delivered final payload still signals async
work completion through the adapter.

Correctness preserves payload grouping, path identity and error
publication. Performance decides when to allocate a compatibility
object. [Combined timings and profiles](0013-benchmark-harness.guide.md#shim-incremental-delivery)
separate the editable-document conversion from reusable parser-owned
plans and from payload adaptation.

### Runtime checks

Reuse the routing and path discriminants, the selected resolver or method,
and the narrowed native error list. Resolver argument adaptation already has
a field definition. In AST views, handle an absent native field before
choosing eager or lazy conversion.

Correctness governs checks on public source, AST and schema shapes, writable
field definitions and hooks, and user values such as source properties,
thenables, iterables, thrown causes and scalar results. Keep checks that
distinguish missing input from explicit null, validate coercion and OneOf
values, preserve ownership of argument keys, or apply enum and `isTypeOf`
adaptation. Operation and path planning still checks eligibility for concrete
routing, and cached bindings still compare current hook and field identities.
Keep profile and feature selection, iterator completion, error classification,
and validation limits as execution decisions.

### Schema view construction

The shim builds type and directive AST metadata lazily. Install the two
accessor descriptors directly on the view config. Both continue to
capture the same source definitions, return the same cached AST views,
and leave the other config properties in place. This removes
`Object.getOwnPropertyDescriptors` and preserves the config's getters,
including directive arguments. The change is confined to the shim.

The separate lazy-map trial left the possible-type and implementation
maps unallocated until the corresponding abstract-type accessor ran.
It reduced sampled concrete wrapper allocation from 14,029 to 13,618
bytes/op, but every cached lookup then checked for initialization.
The descriptor trial retains eager maps and removes the reflection
from config construction. Both use the host and ABBA setup in
[LLP 0005](0005-performance-and-benchmarks.explainer.md#non-kernel-transfer-follow-up).
The concrete descriptor comparison uses three 370 ms laps per process.
The abstract fixture wraps a schema with an interface, a subinterface
and two implementing object types. The warm case repeats both cached
lookups. It checks their order and the cached identities before timing.

| Trial and workload | Baseline ops/s (range) | Trial ops/s (range) |
|---|---:|---:|
| Lazy maps, new wrapper and concrete field | 144,933 (142,203–148,213) | 152,397 (141,951–156,230) |
| Lazy maps, first abstract lookups on a new wrapper | 131,068 (126,943–135,078) | 133,035 (129,095–136,597) |
| Lazy maps, cached abstract lookups | 17.07M (16.86–17.12M) | 16.37M (15.25–16.76M) |
| Direct descriptors, new wrapper and concrete field | 148,753 (142,079–153,390) | 191,703 (183,893–194,932) |
| Direct descriptors, first abstract lookups on a new wrapper | 131,923 (118,171–137,040) | 208,293 (205,561–211,173) |
| Direct descriptors, cached abstract lookups | 17.08M (16.71–17.13M) | 17.06M (16.60–17.19M) |
| Direct descriptors, warm execution reading resolver info | 430,255 (427,309–439,571) | 429,342 (406,874–440,237) |

Reject lazy maps. The new-wrapper medians moved in opposite directions
in the two concrete pairs and cached abstract lookups lost 4.1%, with
disjoint ranges. Keep direct descriptors. Both process orders gained
27.6–30.3% on concrete wrappers and 56.9–60.7% on new wrappers with
abstract lookups. Concrete wrapper p50/p75/p99 moved from
4.50/4.58/7.60 to 3.08/3.17/5.48 μs across 330,460 and 423,002
operations. Sampled allocation fell from 13,887 to 12,103 bytes/op.
GC CPU share rose from 26.4% to 32.5% in the time-limited profile,
which executes more operations in the same window. Cached schema
view and default property controls have overlapping throughput ranges.
Performance decides. Correctness preserves source metadata,
extension ordering and resolver behavior.

## Verification and completion

Type tests show the shim's declarations accept code written against graphql's
types for the exports in scope. From a clean checkout, build and run the
packed compatibility gate in LLP 0013. Real Yoga, Envelop hosted in Yoga,
and Apollo HTTP requests verify queries, mutations, errors and masking,
introspection round trips, and subscriptions and incremental delivery on
transports that support them. The Envelop run uses `useEngine`,
`useMaskedErrors`, and `usePayloadFormatter`. The same gate verifies
GraphQL Tools schema assembly, graphql-http and Mercurius requests, and
completed graphql-ws and Mercurius subscriptions.

The consumer unit suites supply diagnostic evidence. Completion is based on
server behaviour, including the behaviours those suites surface, and the
recorded conversion benchmarks. Assertions about source locations, exact
diagnostic wording, and internal shapes can differ within Q37–Q39 and the
compatibility scope.

[Consumer suite results](../docs/support/llp-0013-compatibility.md) track the
remaining compatibility gaps. [The recorded Fetch and conversion
measurements](../docs/support/llp-0011-benchmarks.md) cover the built shim.

### Fresh parser-owned request costs at `160fd6e`

Use the [cold pipeline probe](../bench/cold-pipeline.mjs) with
`shim-detail` to isolate shim adaptation from native work. Use the
same fresh named operation, schema and result bytes on native and
shim. Run separate processes in mirrored order with a 720 ms warmup
and three 360 ms laps on Node 22.23.5, Apple M3 Ultra. Report the
raw latencies independently of the instrumented stage totals.

Separate the shim's core validation call from the public wrapper,
and execution routing from the native plan and its resolver views.
Attribute each nested timer to its own stage. Allocate samples in
a separate HeapProfiler run with inlining disabled to retain the
marker frames. When interpreting small-stage results, include the
instrumentation cost and use raw latency for performance decisions.

```sh
pnpm --filter ./bench exec node cold-pipeline.mjs shim direct wide8192 time shim-detail
pnpm --filter ./bench exec node --no-turbo-inlining --no-maglev-inlining cold-pipeline.mjs shim direct wide8192 alloc shim-detail
```

| Fresh fixture | Native raw µs [range] | Shim raw µs [range] | Validation difference µs | Routing µs | Extra sampled KiB |
| --- | ---: | ---: | ---: | ---: | ---: |
| 8,192 fields | 5,399.73 [5,359.44–5,474.50] | 8,269.90 [8,226.84–8,468.36] | 2,346.93 | 822.50 | 3,999.0 |
| Fan-out 1,024 | 3,460.40 [3,435.77–3,469.68] | 4,961.60 [4,869.21–5,004.16] | 1,423.86 | 26.75 | 465.5 |
| 10-row tree | 8.36 [8.32–8.45] | 12.97 [12.74–13.19] | 3.29 | 0.87 | 14.8 |

Each cell below gives **µs (% of instrumented time) / sampled KiB
(% of allocation)**. Sum stage medians to obtain the share
denominator. The separate raw timings omit the stage probes.

| Stage | 8,192 fields native | 8,192 fields shim | Fan-out 1,024 native | Fan-out 1,024 shim | 10-row tree native | 10-row tree shim |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Parse | 725.73 (13.3%) / 1,402.6 (14.8%) | 739.60 (8.7%) / 1,420.1 (10.5%) | 335.01 (9.5%) / 629.0 (6.8%) | 348.43 (7.0%) / 655.7 (6.7%) | 0.48 (5.2%) / 0.9 (3.5%) | 0.65 (3.9%) / 1.1 (2.8%) |
| AST views / conversion | 0 | 3.88 (0.0%) / 1.9 (0.0%) | 0 | 3.74 (0.1%) / 1.2 (0.0%) | 0 | 0.83 (5.0%) / 0.9 (2.3%) |
| Native validation work | 1,921.45 (35.2%) / 2,168.6 (22.8%) | 4,268.38 (50.3%) / 4,889.1 (36.2%) | 2,394.38 (68.1%) / 6,924.4 (74.5%) | 3,818.24 (76.3%) / 7,313.3 (74.9%) | 3.29 (35.3%) / 10.2 (40.4%) | 6.59 (39.8%) / 15.0 (37.5%) |
| Shim validation wrapper | 0 | 15.55 (0.2%) / 0.5 (0.0%) | 0 | 17.72 (0.4%) / 28.3 (0.3%) | 0 | 0.34 (2.0%) / 0.5 (1.3%) |
| GraphQLError adaptation | 0 | 0 | 0 | 0 | 0 | 0 |
| Shim execution routing | 0 | 822.50 (9.7%) / 1,244.8 (9.2%) | 0 | 26.75 (0.5%) / 32.1 (0.3%) | 0 | 0.87 (5.3%) / 2.3 (5.7%) |
| Native planning | 1,116.19 (20.4%) / 3,948.7 (41.6%) | 1,070.81 (12.6%) / 3,954.4 (29.3%) | 527.54 (15.0%) / 1,462.2 (15.7%) | 484.20 (9.7%) / 1,432.4 (14.7%) | 1.37 (14.7%) / 3.9 (15.4%) | 1.32 (7.9%) / 3.9 (9.6%) |
| Execution remainder | 1,064.47 (19.5%) / 1,727.5 (18.2%) | 906.68 (10.7%) / 1,734.2 (12.9%) | 198.23 (5.6%) / 246.4 (2.7%) | 240.04 (4.8%) / 258.7 (2.7%) | 2.72 (29.2%) / 7.5 (30.0%) | 3.97 (24.0%) / 11.3 (28.4%) |
| Native resolver views | 0 | 0 | 0 | 0.78 (0.0%) / 3.4 (0.0%) | 0.49 (5.3%) / 1.9 (7.4%) | 0.47 (2.8%) / 2.2 (5.5%) |
| Shim resolver info | 0 | 0 | 0 | 0 | 0 | 0.36 (2.2%) / 1.9 (4.7%) |
| Shim result adaptation | 0 | 0.21 (0.0%) / 0.1 (0.0%) | 0 | 0.23 (0.0%) / 0.0 (0.0%) | 0 | 0.05 (0.3%) / 0.1 (0.3%) |
| JSON | 632.50 (11.6%) / 247.2 (2.6%) | 658.68 (7.8%) / 247.0 (1.8%) | 57.06 (1.6%) / 29.0 (0.3%) | 59.99 (1.2%) / 30.8 (0.3%) | 0.65 (7.0%) / 0.3 (1.0%) | 0.73 (4.4%) / 0.2 (0.6%) |
| Other | 2.01 (0.0%) / 2.1 (0.0%) | 2.54 (0.0%) / 3.6 (0.0%) | 2.84 (0.1%) / 1.4 (0.0%) | 2.91 (0.1%) / 2.1 (0.0%) | 0.31 (3.3%) / 0.6 (2.3%) | 0.38 (2.3%) / 0.5 (1.3%) |

Prioritize configured rule dispatch. The native field-cursor change
leaves a fresh wide shim gap of about 2.87 ms, compared with about
2.60 ms in the earlier scoreboard. The configured validation call
adds about 2.35 ms and 2.66 MiB in the phase split. Routing adds
about 0.82 ms and 1.22 MiB. Core validation explains about 1.42 ms
of the fan-out difference and 3.29 µs on the small tree. The prior
[per-rule profile](0013-benchmark-harness.guide.md#fresh-document-stage-attribution-at-3aeb22f)
and [validation breakdown](0008-validation.guide.md#per-rule-cost-on-fresh-documents)
show both full merge collection and broad dispatch on this path.

In the instrumented wide gap, core validation accounts for about
78% of excess time and 68% of excess allocation. Routing accounts
for 27% and 31%. The native plan and execution differences offset
part of those time contributions. On fan-out, core validation
accounts for about 96% of excess time and 84% of excess allocation.
On the small tree the stage probes put validation at 46% of excess
time and 33% of excess allocation, routing at 12% and 15%, and
AST views at 12% and 6%. Use these shares for attribution. Use raw
latency to account for total request time.

Use parser-owned identity to separate AST lookup from editable
conversion. These documents already have a native backing document.
Their AST adapter time is about 4 µs on the large cases. Successful
result adaptation returns the native object. The valid fixtures
create no GraphQLError objects. Native resolver views are absent on
wide, and the shim creates 16 on fan-out without creating shim info.
The small callback tree creates ten native views in each arm and
ten shim info objects. Shim info takes about 0.36 µs and 1.9 KiB
on that fixture under these probes.

#### Rejected kind-indexed dispatch in shim order

The trial builds a dispatch layout by native node kind in shim rule
order and uses it for the frozen built-ins and exact ordered copies.
Mercurius passes such a copy on a cache miss. The configured
traversal, context, error cap and profile remain the same, with fresh
state for each validation. Other sequences and custom rules use the
existing configured walk. The module-level layout stores only rule
and kind indexes.

Compare diagnostics before timing. All 3,370 validation vectors
match byte for byte with the default list, an ordered copy and a
changed sequence, at the default limit and caps of one and two.
Compare locations and positions alongside formatted errors.
The 351 shim and differential tests pass on the trial.

Use three 430 ms laps and an 860 ms warmup per process, mirrored.
The `copy` arm spreads `specifiedRules` before each validation.
Each pair matches its response bytes.

| Fresh pipeline | Rules | Base µs (range) | Kind dispatch µs (range) | Paired latency |
| --- | --- | ---: | ---: | ---: |
| 8,192 fields | default | 8,303.17 (8,246.23–8,762.85) | 7,352.08 (7,206.35–7,741.71) | -14.3%, -10.6% |
| 8,192 fields | copy | 9,564.85 (9,419.48–10,116.91) | 7,302.04 (7,169.34–7,545.53) | -25.8%, -21.8% |
| Fan-out 1,024 | default | 5,020.42 (4,839.29–5,099.95) | 3,956.00 (3,904.90–3,965.68) | -21.6%, -21.4% |
| Fan-out 1,024 | copy | 5,763.59 (5,642.96–5,977.23) | 3,959.10 (3,893.29–3,989.02) | -30.3%, -32.2% |
| 10-row tree | default | 12.95 (12.84–13.09) | 12.02 (11.91–12.40) | -6.9%, -7.5% |
| 10-row tree | copy | 15.37 (15.12–15.72) | 12.54 (12.30–12.88) | -16.9%, -19.2% |
| hello | default | 11.48 (11.33–11.65) | 10.68 (10.60–10.84) | -6.2%, -8.3% |
| variables | default | 98.45 (97.25–101.03) | 94.16 (93.49–100.62) | -4.9%, -2.3% |
| Mixed 192 | copy | 2,299.93 (2,286.02–2,327.09) | 1,373.89 (1,357.97–1,473.11) | -40.6%, -39.7% |

The kind-indexed trial retains one main walk. Hook calls per
validation fall from 245,850 to 40,973 on 8,192 fields, from
154,740 to 20,583 on fan-out, and from 180 to 23 on the
10-row tree. In the repeated stage probe, shim core validation
moves from 4.27 to 3.13 ms on wide and from 3.82 to 2.76 ms on
fan-out. Sampled core validation allocation moves from
4,889 to 4,374 KiB and from 7,313 to 6,730 KiB, respectively.
The small tree moves from 6.59 to 5.25 µs and from 15.0 to
14.5 sampled KiB in that stage.

Isolate validation with four 500 ms laps after 720 ms of warmup,
in both process orders. The valid 64-field document rises from
28,961 ops/s (28,512–29,632) to 39,352 (37,075–39,795), or
+37.6% and +33.0%. The 64-invalid-selection document moves
from 3,476 ops/s (3,419–3,574) to 3,518 (3,330–3,585), or
+2.8% and −2.4%, with overlapping ranges. Diagnostics match.

Check the native controls with the same native runtime artifacts.
All 78 hot and 78 fresh fixture hashes match in both process orders
at three 180 ms laps per process. Five 375 ms laps per process
resolve the initially flagged controls.

| Native repeat | Before ops/s (range) | After ops/s (range) | Paired throughput |
| --- | ---: | ---: | ---: |
| Hot tree in list 18×100 | 6,782.8 (6,567.3–7,032.5) | 6,916.6 (6,835.4–6,971.7) | −0.2%, +3.7% |
| Fresh lazy list 1,000 | 7,925.1 (7,551.0–8,009.1) | 7,873.8 (7,315.2–8,041.2) | −0.8%, +1.1% |
| Fresh flat one default row | 144,502.9 (133,828.5–148,475.9) | 143,904.1 (138,030.4–147,998.6) | +1.0%, −0.9% |
| Fresh wide host fixture | 22,644.5 (20,819.1–23,513.6) | 22,924.4 (21,786.3–23,565.2) | +0.8%, −2.0% |

Require both process orders to clear the 30-row GraphQL.js 17.1 parity
gate with equal response hashes. The lowest in-process ratio is 1.629×,
on the fresh 24×512 tree. The packed floor is still hot Mercurius
`hello` at 1.360× and 1.387×. Its medians are 59,888 shim req/s
(59,728–60,048) and 43,612 stock req/s (43,304–43,920), with p99
2,065–2,067 µs and 2,645–2,885 µs, respectively. The
[long hot hello recheck](0013-benchmark-harness.guide.md#hot-mercurius-hello-parity-recheck-at-160fd6e)
separates the earlier single-pair floor from validation cost.

Use the packed tails to decide whether to keep the trial. Compare
22 rows in both process orders, with two seconds each of warmup and
measurement. Repeat flagged rows with three seconds of warmup and
nine seconds of measurement per arm. Use the same packed installation,
swap only the shim artifact and verify equal response hashes.
The two flagged native p99 rows hold or improve on repeat.

| Packed row | Window | Base req/s (range) | Trial req/s (range) | Base p99 µs (range) | Trial p99 µs (range) | Paired p99 |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Shim fresh wide | 2 s | 7,372 (7,362–7,382) | 7,613 (7,602–7,624) | 17,887 (17,583–18,191) | 16,495 (16,479–16,511) | −9.2%, −6.3% |
| Shim fresh wide with variables | 2 s | 6,279 (6,218–6,340) | 6,725 (6,716–6,734) | 31,903 (29,343–34,463) | 26,911 (26,111–27,711) | −5.6%, −24.2% |
| Native hot 50,000 callbacks | 9 s repeat | 110.2 (108.9–111.5) | 110.7 (110.1–111.2) | 76,607 (75,903–77,311) | 74,239 (74,111–74,367) | −2.0%, −4.1% |
| Native fresh nested defer | 9 s repeat | 12,753 (12,719–12,788) | 12,740 (12,731–12,749) | 780 (776–783) | 764 (755–773) | −3.6%, −0.4% |
| Shim fresh hello | 2 s | 26,576 (26,496–26,656) | 28,880 (28,808–28,952) | 5,193 (5,079–5,307) | 8,485 (6,051–10,919) | +115.0%, +14.0% |
| Shim fresh hello | 9 s repeat | 26,993 (26,936–27,050) | 28,877 (28,735–29,020) | 5,135 (5,115–5,155) | 5,529 (5,487–5,571) | +8.9%, +6.4% |

Reject kind dispatch on the packed cold `hello` tail. Its longer
pairs gain 6.7% and 7.3% in throughput, with p99 increasing in both
orders at 64 connections. The normalized response hashes and the
diagnostics agree. Keep the existing enter/leave grouping and the
current shim compatibility surface.

### Routing and validation allocation at `55c85aa`

Split shim adaptation into document routing, resolver binding and the
remaining request work in [the fresh pipeline probe](../bench/cold-pipeline.mjs).
Run time with ordinary optimization and use separate no-inlining
allocation samples. The allocation report groups samples by the
nearest function frame with a script URL. Frame attribution includes
allocations from callees without a script frame. Read those numbers
as attributed bytes per request.

```sh
pnpm --filter ./bench exec node cold-pipeline.mjs shim direct wide8192 time shim-detail
pnpm --filter ./bench exec node --no-turbo-inlining --no-maglev-inlining cold-pipeline.mjs shim direct wide8192 alloc shim-detail
```

| Fresh document | Compile route, µs / KiB | Bind resolvers, µs / KiB | Remaining routing, µs / KiB | Validation, native / shim KiB |
| --- | ---: | ---: | ---: | ---: |
| 8,192 fields | 842.42 / 1,258.96 | 0.99 / 0.79 | 3.49 / 0.99 | 2,152.86 / 4,865.05 |
| Fan-out 1,024 | 21.91 / 28.58 | 1.42 / 0.89 | 3.30 / 0.67 | 6,912.06 / 7,321.34 |
| 10-row tree | 0.48 / 1.19 | 0.18 / 0.83 | 0.40 / 0.67 | 10.16 / 15.03 |

The 8,192-field fixture aliases one schema coordinate repeatedly.
Its concrete-path walk accounts for 805.5 KiB in response-key
recipe entries and the maps holding them. The coordinate scan
accounts for another 452.8 KiB from repeatedly forming and probing
the same coordinate key. The per-request binding and construction
of the adapter contribute about 2 KiB together. On fan-out, the
conservative route first collects selected field names, then checks
those names against concrete objects. Its 28.6 KiB allocation is
almost entirely in that document walk.

In configured wide validation, merge collection accounts for about
2,067 KiB in `checkFieldMerging` and 447 KiB in `addGroup`.
The default validator uses about 318 KiB for its merge eligibility
set. Both paths allocate about 1,093 KiB at context entry and about
710 KiB under required-argument checks. The configured walk's
remaining samples leave about 0.46 MiB under broad leave dispatch.
On fan-out, most of the merge work is shared by both validators.
The two runs spend about 1.6 MiB in `collectFields`, 1.1–1.3 MiB
in the rest of the merger, and about 0.90 MiB in schema pointers.

#### Uniqueness check at configured merge exit

Reuse the existing local response-key eligibility test to skip
merge collection when no pair could conflict. Run it at the configured
rule's existing document-exit hook, after earlier configured hooks
have run. The check needs only selection sets. Keep full merge
collection for documents with named fragments or when a selection
set contains a spread, inline fragment or repeated response key.
The trial keeps the rule factories, visit schedule, error cap and
profile selection. It creates no document cache.

Across all 3,370 kit vectors, formatted fields, order, locations
and positions match the baseline, including caps one and two and
the reordered configured list. On 8,192 fields, sampled core
validation allocation falls from 4,865 to 2,636 KiB/request
(−45.8%). The instrumented validation phase falls from 4.34
to 4.00 ms. The ordinary fresh pipeline is the performance
control for interpreting that isolated stage.

| Fresh shim document | Rules | Base µs (range) | Trial µs (range) | Paired latency |
| --- | --- | ---: | ---: | ---: |
| 8,192 fields | default | 8,349.50 (8,259.70–8,521.25) | 8,361.24 (8,232.55–8,710.75) | −1.7%, +0.4% |
| 8,192 fields | copy | 9,426.55 (9,349.36–9,788.78) | 9,510.21 (9,206.58–10,002.93) | +1.7%, −2.1% |
| Fan-out 1,024 | default | 5,010.99 (4,912.56–5,159.36) | 5,031.85 (4,841.12–5,258.04) | +3.3%, −0.5% |
| Fan-out 1,024 | copy | 5,753.69 (5,672.99–5,875.11) | 5,715.64 (5,634.55–5,801.16) | −0.3%, −0.6% |
| 10-row tree | copy | 15.06 (14.91–15.79) | 14.87 (14.67–15.68) | −0.9%, −0.5% |
| hello | copy | 13.62 (13.35–13.77) | 13.33 (12.99–13.45) | −2.4%, −2.9% |
| Wide with variables | copy | 102.25 (100.92–105.06) | 101.08 (100.53–101.60) | −0.2%, −3.1% |

These mirrored fresh process pairs use an 860 ms warmup and
three 430 ms laps on Node 22.23.5, Apple M3 Ultra. The copy arm
spreads the shim's specified list, matching the packed cache-miss
call. All response hashes agree.

Check packed Mercurius on cold documents with 64 connections and a
fresh process per arm. In two mirrored pairs, use three seconds of
warmup and nine measured seconds. These controls compare only the
validator artifact in the same packed installation.

| Fresh packed shim fixture | Base req/s (range) | Trial req/s (range) | Base p99 µs (range) | Trial p99 µs (range) | Paired p99 |
| --- | ---: | ---: | ---: | ---: | ---: |
| hello | 26,936 (26,890–26,982) | 27,222 (27,109–27,336) | 5,143 (5,123–5,163) | 5,123 (5,103–5,143) | +0.4%, −1.2% |
| Wide | 7,101 (6,797–7,405) | 7,443 (7,415–7,471) | 18,223 (17,151–19,295) | 17,239 (17,103–17,375) | −11.4%, +1.3% |
| Wide with variables | 6,382 (6,380–6,384) | 6,405 (6,401–6,409) | 28,935 (28,703–29,167) | 28,007 (26,927–29,087) | −0.3%, −6.2% |

Check all 78 native fixtures hot and fresh at three 180 ms laps
per arm in both process orders. All 624 hashes match. Repeat the
six flagged throughput rows at five 375 ms laps. Five hold.
Hot 50,000-row metadata-free execution shows −12.1% and −12.3%
in the initial pairs and −5.0% and −2.6% in the first repeat.
It validates only before timing.

Check that row at a longer 1,060 ms warmup and seven 530 ms laps,
bracketing two mirrored baseline/trial pairs with two pairs of
identical baseline processes.

| Hot 50,000-row control | Before ops/s (lap range) | After ops/s (lap range) | Paired throughput |
| --- | ---: | ---: | ---: |
| Base, trial | 182.7 (171.7–184.9) | 183.8 (182.2–185.2) | +0.6% |
| Base, base | 184.3 (180.2–186.8) | 180.4 (172.7–183.6) | −2.1% |
| Base, base | 170.4 (169.0–171.0) | 180.1 (178.9–181.1) | +5.7% |
| Base, trial, reverse process order | 190.0 (188.2–191.6) | 188.4 (187.6–188.7) | −0.8% |

Repeat the same schedule with `--trace-gc-nvp` for attribution.
The paired trial medians are 181.2 and 158.3 ops/s against
183.6 and 164.6 base. Identical base pairs move +3.6% and −0.9%.
GC pause per 1,000 requests is 844 and 968 ms in the trial and
900 and 1,046 ms in its counterpart. Promotion is 3.07–3.11 MiB
per trial request against 3.13–3.17 MiB for those base runs.
The trace does not associate the slower processes with additional
trial GC. Longer untraced pairs reproduce the baseline rate
inside the observed same-build spread.

The 30-row shim scoreboard clears GraphQL.js 17.1 in both orders.
The floor remains packed hot `hello` at 1.352× and 1.354×.
The shim measures 59,272–59,336 req/s against 43,808–43,832
for stock, and its p99 is 2,091–2,099 µs.

Check 22 packed throughput and p99 rows in two mirrored pairs with
two seconds each of warmup and measurement. Retest the two flags with
three seconds of warmup and nine measured seconds per arm.

| Packed repeat | Base req/s (range) | Trial req/s (range) | Base p99 µs (range) | Trial p99 µs (range) | Paired throughput | Paired p99 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Native hot 50,000 callbacks | 110.2 (109.1–111.2) | 107.4 (103.1–111.7) | 75,007 (74,047–75,967) | 77,567 (72,319–82,815) | −7.3%, +2.3% | +11.8%, −4.8% |
| Shim cold hello | 26,739 (26,517–26,961) | 27,066 (27,043–27,089) | 5,187 (5,147–5,227) | 5,197 (5,179–5,215) | +2.0%, +0.5% | −0.9%, +1.3% |

Keep the configured exit check. The wide allocation reduction
holds without a reproducible latency or throughput loss across
the repeat controls. Keep routing and resolver binding separate
from this change.

### Fresh routing at `cefc043`

Separate response keys from schema coordinates. The wide document
has 8,192 distinct aliases of `Query.value`. The duplicate-key
guard needs each of those keys, even though each key in that scope
has the same parent typename and a terminal recipe. Within a
scope, an identical key instead selects the conservative merge
route. An identical alias in another scope has its own entry.

The baseline builds 8,192 leaf recipe objects and forms the same
coordinate 8,192 times. It checks the native field map and unwraps
and resolves the native return type for each one. It builds one
schema field route and one binding. The document's one-element
route array is a minor part of the cost. Validation already visits
the selected fields, but its cursor is local to validation.
Execution can receive unvalidated or edited inputs and has its own
feature and hook binding boundary. Use the immutable schema field
metadata during routing.

#### Scope-level path recipes and schema field routes

In the trial, keep one parent typename per concrete scope. Its
response-key map stores a child scope or a terminal sentinel.
Keep the duplicate check before adding a key. List indices still
form typeless path nodes, and the request-local path is materialized
when a resolver reads it. Key schema routing by parent type and
field name. Resolve the native return type and form the coordinate
when a schema field is first routed. Use a set to select route
identities in document order, then bind existing hooks as before.
Keep the existing weak document lookup and cache lifetime.
Schema route storage only grows with fields referenced in that schema.

Measure document routing separately from resolver binding in
`cold-pipeline.mjs`. Use Node 22.23.5 on Apple M3 Ultra. Use
ordinary optimization for timing and separate no-inlining heap
sampling for allocation attribution. Times below are medians of
three 500 ms laps after a one-second warmup.

| Fresh shim fixture | Route µs, base → trial | Route KiB, base → trial |
| --- | ---: | ---: |
| 8,192 fields | 822.45 → 623.24 | 1,268.04 → 472.81 |
| Fan-out 1,024 | 22.72 → 21.14 | 26.73 → 28.31 |
| 10-row tree | 0.53 → 0.41 | 1.17 → 0.96 |

On 8,192 fields, the concrete path attribution moves from 808.5
to 472.4 KiB. The 458.4 KiB attributed to the coordinate helper
disappears. The response-key map accounts for nearly all of the
remaining routing allocation. Binding remains below 1 µs.
The conservative fan-out scan keeps its stacks and selected-name
set, with only a few coordinates to look up.

Compare uninstrumented fresh pipeline latency in two mirrored
orders, with an 860 ms warmup and three 430 ms laps per arm.
Include the exact specified list and the copies consumers pass.
All result hashes and all 3,370 serialized validation vectors
match the baseline.

| Fixture | Rules | Base µs (range) | Trial µs (range) | Paired latency |
| --- | --- | ---: | ---: | ---: |
| 8,192 fields | default | 8,232.82 (8,153.69–8,308.75) | 7,852.78 (7,725.77–7,986.91) | −4.8%, −4.5% |
| 8,192 fields | copy | 9,317.17 (9,280.18–9,795.82) | 9,011.50 (8,858.02–9,167.86) | −4.5%, −2.5% |
| Fan-out 1,024 | default | 5,009.35 (4,889.32–5,152.44) | 5,064.86 (5,016.29–5,195.76) | +2.0%, +0.3% |
| Fan-out 1,024 | copy | 5,792.45 (5,786.84–6,108.91) | 5,752.02 (5,698.48–5,942.51) | +0.7%, −1.4% |
| 10-row tree | copy | 14.68 (14.46–14.87) | 14.76 (14.46–15.18) | +2.0%, −1.0% |
| hello | copy | 12.96 (12.73–13.05) | 13.21 (12.72–13.64) | +3.6%, −0.3% |
| Wide with variables | copy | 101.21 (100.58–106.19) | 101.06 (99.96–103.71) | −2.1%, +1.2% |

Screen the three packed cold controls at 64 connections in two
mirrored pairs, with three seconds of warmup and nine measured
seconds per arm. Swap only the shim build in one installation.

| Fresh packed shim fixture | Base req/s (range) | Trial req/s (range) | Base p99 µs (range) | Trial p99 µs (range) | Paired p99 |
| --- | ---: | ---: | ---: | ---: | ---: |
| hello | 26,955 (26,815–27,094) | 27,218 (27,061–27,375) | 5,295 (5,163–5,427) | 5,333 (5,255–5,411) | +4.8%, −3.2% |
| Wide | 7,422 (7,416–7,429) | 7,478 (7,446–7,510) | 17,143 (17,119–17,167) | 16,975 (16,895–17,055) | −1.6%, −0.4% |
| Wide with variables | 6,422 (6,405–6,440) | 6,448 (6,419–6,476) | 27,647 (27,599–27,695) | 28,887 (27,583–30,191) | +9.0%, −0.1% |

Compare all 78 native fixtures hot and fresh using the same native
artifacts. All 624 workers match their response hashes. Repeat
the six flagged rows at five 375 ms laps per process.

| Native repeat | Base ops/s (range) | Trial ops/s (range) | Paired throughput |
| --- | ---: | ---: | ---: |
| Hot tree 6×100 | 21,205.6 (20,285.6–21,578.9) | 21,045.8 (20,615.4–21,369.2) | −0.5%, −0.7% |
| Hot catalog 72×48 | 1,598.6 (1,370.4–1,857.0) | 1,462.6 (1,452.5–1,477.0) | −20.3%, +0.5% |
| Hot tree 24×512 | 1,047.8 (974.5–1,057.6) | 1,046.6 (1,038.3–1,049.2) | −0.2%, −0.0% |
| Fresh introspection | 31,938.9 (27,730.0–32,362.0) | 31,954.5 (31,293.1–32,759.8) | −0.3%, +0.2% |
| Fresh flat one default row | 143,967.6 (136,996.6–149,141.1) | 125,843.8 (76,314.3–149,522.3) | −26.6%, +4.0% |
| Fresh batch flat 50,000 | 84.7 (83.2–87.2) | 85.7 (81.1–87.8) | +0.4%, +0.0% |

The large single-order swings in the native hot catalog and
fresh one-row controls reverse in the other order. Their ranges
overlap with the same native packages in both arms.

The combined trial clears all 30 shim parity rows in both orders.
Packed hot `hello` sets the floor at 1.347×. The packed comparison
checks throughput and p99 across 22 baseline/trial rows at two
seconds each of warmup and measurement. Retest four flagged rows
at three seconds of warmup and nine seconds of measurement.

| Nine-second repeat | Base req/s (range) | Trial req/s (range) | Base p99 µs (range) | Trial p99 µs (range) | Paired throughput | Paired p99 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Native hot 50,000 callbacks | 110.9 (110.7–111.1) | 111.3 (110.8–111.9) | 75,615 (74,559–76,671) | 74,911 (73,919–75,903) | −0.3%, +1.1% | +1.8%, −3.6% |
| Shim fresh 50,000 defaults | 176.5 (170.0–183.0) | 181.1 (180.8–181.3) | 45,919 (45,503–46,335) | 46,335 (46,303–46,367) | −0.9%, +6.3% | +1.8%, +0.1% |
| Shim fresh deep tree | 354.4 (352.8–356.0) | 352.8 (351.6–354.0) | 22,239 (22,111–22,367) | 24,287 (22,767–25,807) | +0.3%, −1.2% | +1.8%, +16.7% |
| Native fresh 50,000 callbacks | 103.6 (96.6–110.6) | 98.5 (97.9–99.1) | 81,471 (73,983–88,959) | 87,007 (86,207–87,807) | −10.3%, +1.4% | +18.7%, −3.1% |

Reject the combined change on packed cold tails. At five seconds
of warmup and twelve seconds of measurement per process, the deep
tree repeats the p99 loss despite holding throughput. Cold `hello`
also loses at that longer window.

| Twelve-second repeat | Base req/s (range) | Trial req/s (range) | Base p99 µs (range) | Trial p99 µs (range) | Paired p99 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Shim fresh deep tree | 344.0 (343.8–344.2) | 343.2 (342.0–344.3) | 23,623 (23,215–24,031) | 26,975 (26,719–27,231) | +17.3%, +11.2% |
| Shim fresh hello | 27,557 (27,545–27,569) | 27,437 (26,781–28,093) | 5,165 (5,163–5,167) | 5,849 (5,779–5,919) | +11.8%, +14.6% |

#### Measure each change separately

Compare a coordinate-only build with the existing path recipe and
a recipe-only build with the existing coordinate lookup. Keep the
same packed installation and measure both orders after five seconds
of warmup and for twelve seconds per process.

| Trial and packed fixture | Base req/s (range) | Trial req/s (range) | Base p99 µs (range) | Trial p99 µs (range) | Paired p99 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Coordinates only, fresh hello | 27,213 (27,099–27,327) | 27,414 (27,409–27,419) | 5,133 (5,067–5,199) | 5,325 (5,315–5,335) | +2.6%, +4.9% |
| Coordinates only, fresh deep tree | 344.0 (343.9–344.2) | 332.9 (318.8–346.9) | 25,271 (24,031–26,511) | 26,735 (25,839–27,631) | +7.5%, +4.2% |
| Recipes only, fresh hello | 27,253 (27,153–27,353) | 27,127 (27,020–27,235) | 5,123 (5,119–5,127) | 5,149 (5,123–5,175) | +0.9%, +0.1% |
| Recipes only, fresh deep tree | 342.9 (340.8–344.9) | 342.8 (342.4–343.2) | 25,711 (24,591–26,831) | 26,431 (26,367–26,495) | −1.7%, +7.7% |

On the copied-rule 8,192-field pipeline, use three 550 ms laps
after 1.1 seconds of warmup. Coordinates alone move 9,467 to
9,191 µs (paired −1.5%, −4.0%). Routing measures 656 µs and
802 sampled KiB in the phase probe. Reject that change on both
packed cold tails.

Recipes alone move the pipeline from 9,583 µs (9,431–10,173)
to 9,450 µs (9,382–9,703), with paired −0.6% and −5.0%.
The routing phase measures 811 µs and 912 sampled KiB against
the baseline 822 µs and 1,268 KiB in the attribution run.
Measure the recipe-only change through the full performance gate.

On the recipe-only build, rerun the 78 native fixtures hot
and fresh. All 624 response hashes agree. Nine of ten flagged
rows hold on the first longer repeat. For fresh flat 10,000,
that repeat is −3.6% and −3.1%. Compare with an identical-build
control at seven 530 ms laps and 1.06 seconds of warmup.

| Native fresh flat 10,000 | Base ops/s (range) | Comparison ops/s (range) | Paired throughput |
| --- | ---: | ---: | ---: |
| Recipe trial | 1,353.9 (1,329.7–1,363.7) | 1,336.9 (1,306.3–1,350.2) | −2.1%, −0.5% |
| Baseline twice | 1,344.7 (1,332.3–1,366.3) | 1,341.2 (1,320.3–1,377.1) | +1.9%, −1.2% |

The native binaries stay the same. The longer repeats overlap,
and the smaller loss does not reproduce in both orders.

Check all 30 shim rows in both orders. The recipe-only floor is
1.357× on packed hot `hello`, with 59,600–59,688 req/s against
43,760–43,976 stock and shim p99 of 2,089–2,093 µs. The separate
22-row packed baseline comparison uses two seconds of warmup and
two measured seconds per arm. In the two-second comparison,
cold `hello` p99 is 5,395 → 5,341 µs, or −1.2% and −0.8% in the two orders.
Use the twelve-second pairs above for the primary cold control.

Repeat three flags at three seconds of warmup and nine measured
seconds in both orders.

| Recipe-only repeat | Base req/s (range) | Trial req/s (range) | Base p99 µs (range) | Trial p99 µs (range) | Paired throughput | Paired p99 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Native hot 50,000 callbacks | 111.0 (110.7–111.3) | 109.1 (107.8–110.3) | 74,015 (73,791–74,239) | 75,359 (74,495–76,223) | −0.3%, −3.2% | +3.3%, +0.3% |
| Shim fresh wide | 7,434 (7,403–7,464) | 7,442 (7,418–7,465) | 17,079 (17,039–17,119) | 17,063 (16,943–17,183) | +0.2%, +0.0% | +0.4%, −0.6% |
| Shim fresh wide with variables | 6,422 (6,383–6,461) | 6,431 (6,430–6,432) | 28,183 (27,311–29,055) | 27,375 (26,975–27,775) | +0.7%, −0.4% | −4.4%, −1.2% |

Keep scope-level path recipes. Performance decides on the
28% sampled routing allocation reduction without a reproduced
throughput or tail loss. Preserve the existing schema coordinate
lookup and binding.
