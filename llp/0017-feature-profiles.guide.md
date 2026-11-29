# LLP 0017: Feature profiles

**Type:** Guide\
**Status:** Active\
**Systems:** Parser, Schema, Validation, Values, Execution, Shim, Runner\
**Related:** LLP 0000, LLP 0006, LLP 0007, LLP 0008, LLP 0009, LLP 0010, LLP 0011, LLP 0013, LLP 0015, LLP 0016

## Intent and status

Centralise feature control, implement fragment arguments, make OneOf input
objects optional, and migrate incremental delivery. Phil approved the public
names in Q42, including `fragmentArguments`. Source inputs are in the [RFC and prior art notes](../docs/support/references/feature-profiles.md).

## Control surface (Q42)

Use `createGraphQL({ features })` from `@gqqql/runtime`, a thin
facade over the existing packages. It resolves settings into an immutable,
canonical profile once and returns bound parser, schema builder,
validation, execution and runner entry points. A host can instantiate
multiple profiles in the same process. No mutable global switches or
per-request overrides. Lower layers receive internal profile information
only at a construction boundary. They do not expose separate feature knobs.

| Key | Default | Disabled behavior |
|---|---|---|
| `fragmentArguments` | Off | The parser rejects fragment declarations and spreads that use the extension. Validation or planning rejects equivalent externally supplied ASTs, including when execution skips ordinary validation. |
| `oneOf` | On | No built-in `@oneOf`, OneOf schema semantics, coercion or introspection field. Reject declarations and applications of the reserved directive name and imports explicitly marked OneOf. |
| `incrementalDelivery` | Off | No `@defer` or `@stream` schema directives or staged execution. An incompatible transport request cannot enable the feature. Ordinary subscription SSE remains available. |

The default profile preserves the September 2026 OneOf contract. Turning
OneOf off deliberately selects a restricted schema profile. SDL directive
syntax remains generic in either state. The profile rejects disabled
OneOf usage when building or extending the schema, including SDL,
programmatic and introspection input. A previously marked input object
never silently becomes an ordinary input object. Omit `__Type.isOneOf`
and the built-in directive from the disabled introspection schema.

## Boundaries and migration

| Boundary | Binding |
|---|---|
| Query parse and imported AST | Bind the grammar entry when constructing the runtime. Cache document feature requirements by identity on first use by validation, planning or delivery selection. |
| Schema build and extension | Select built-in directives and introspection types once. Resolve OneOf markings into type metadata through the schema builder. Preserve the profile across extension. |
| Validation, coercion and planning | Choose rule schedules and compile coercion and execution plans at the document or schema boundary. Existing plan and cache identity must distinguish incompatible profiles, including host caches and trusted-document registration. [LLP 0016](0016-runner.guide.md#shape) defines the profile-scoped parse-cache keys. |
| Execution and transports | Use the prepared operation and the selected ordinary or incremental entry. Preserve resolver signatures. HTTP negotiation still selects encodings and inline delivery on an enabled endpoint. It cannot override the endpoint profile. |
| graphql-js shim | Translate compatibility inputs, such as `fragmentArguments` and explicit incremental execution, at unbound GraphQL.js-compatible entry points. A profile-bound shim respects its host's policy and cannot use those inputs to enable a disabled feature. Preserve public AST, schema and error shapes required by LLP 0011. |

The native parser, validator, Fetch runner and WebSocket runner have no
separate feature options. Phil kept the parser's former `experimental`
option and the validator and runner factories' former `incremental`
options retired. The schema carries the selected profile.
Phil kept the schema profile helpers internal. This includes
`profileSchemaFromSDL`, `profileSchemaFromConfig`,
`profileSchemaFromIntrospection`, `schemaProfile` and
`withoutIncrementalDirectives`. Public profile selection stays on
`createGraphQL({ features })`.
`createGraphQL` accepts schemas built by that profile and imports unbound
schemas once per runtime from their source. It rejects schemas built by a
different profile. Both module formats share the profile metadata key.
The ordinary and staged execution entry points have distinct result
types. The packed shim binds the approved fragment-arguments key and translates
explicit incremental execution at compatibility entry points. Trusted documents validate and plan against the
effective profile.

For an unbound shim schema, ordinary fragment-argument execution uses a
fragment-aware view of the existing schema. It preserves explicit directive
definitions without enabling staged execution. Explicit staged execution uses
a separate profile. The shim does not overlay a profile already bound by the
host. Correctness decides this boundary.

The bound `execute` entry selects the ordinary engine for documents with
no incremental directives. It inlines annotated documents under an
enabled profile. Explicit staging and enabled runner inline delivery
retain the async-list behaviour in LLP 0010.

Runtime schema binding distinguishes an unbound schema from an already
bound schema and checks profile equality across ESM and CommonJS copies.
The copies can have equivalent profile values with distinct identities.
SDL and extension inputs accept either text or schema documents, so the
runtime selects their entry by the input variant.

## Fragment argument semantics

Use graphql-spec #1081 at `dfd847524d25b27c210186e10c58a08977f856eb` and
graphql-tla PR 9 at `0b85aa11c6661816b15dfc36581019f5ea848801`.
Record later spec movement before changing behavior. Correctness against
this reading takes precedence over matching GraphQL.js 17.1.
A spread evaluates inputs in the caller scope. The callee sees its own
declared fragment variables and operation variables, with local
declarations shadowing operation variables. Caller's other locals do not
leak into the callee. Coerce omissions, defaults, nulls and argument
values using the draft's input-position rules. Carry the resulting scope
into field arguments, directives and nested spreads.

Validate argument names, uniqueness, required inputs, types and variable
uses with the relevant scope. Merge keys must account for variable
definition and enclosing spread argument scope. Preserve the draft's
collection behavior for repeated spreads, including compared spreads
with different enclosing scopes. Do not treat a shared AST field node
as a unique argument-cache entry when its bindings differ. Preserve
field order, null propagation and incremental behavior. Argument coercion
failures raised during selection collection use the parent response
position. A query or mutation root collection failure returns null data
and a pathless error before any root resolver runs. A subscription root
collection failure is a request error before its source is opened.

The fragment argument collector is selected for documents that contain
fragment inputs. It keeps bindings on request-local selection scopes and
does not change the public resolver metadata or AST. The merger follows
lexical binding identities in the authored graph as described in
[LLP 0008](0008-validation.guide.md#fragment-argument-scopes). It checks
the spread pair within a response selection set regardless of the spread's
type condition. Across child sets of exclusive field pairs, only response
shapes need to match. Each collected field detail has its
own visited-fragment set because it may carry different bindings.
An operation's variables count only references in that operation and the
fragments it reaches. Directives on fragment variable definitions use
the `VARIABLE_DEFINITION` location. Directives on the fragment definition
do not make its local variables used. A spread argument position may use
its own definition's default for variable compatibility, but nested
input positions use their own defaults.
Correctness decides where the draft makes binding identity observable.

## Performance and completion

Do not read flags in token, rule, resolver, field collection,
value coercion, completion or serialization loops. Select feature-aware
grammar, schedules and plan entry points outside those loops, and store
semantic data in the schema or the compiled plan. Ordinary documents
with none of the feature's constructs use the ordinary execution path
even under an enabled profile. No duplicate walks or allocations on
the default or disabled hot path merely to carry a flag.

- Add end-to-end tests for both states of every flag. Cover isolation
  between coexisting profiles, cross-profile cache reuse, imported or
  hand-built inputs and all eight combinations at the host boundary.
- For fragment arguments, cover lexical scope, same-name shadowing,
  validation, runtime defaults and nulls, repeated and nested spreads,
  merge conflicts, and root and nested coercion error paths. Exercise
  fragment scopes with incremental delivery.
- For OneOf, cover SDL, schema extension, programmatic and introspection
  builders, literal and variable coercion, introspection and a normal
  input object when disabled.
- For incremental, cover directives, ordinary and staged execution,
  SSE and multipart negotiation, WebSocket dispatch, trusted documents,
  and compatibility behavior with both states.
- Compare enabled and disabled profiles against the pre-profile
  baseline on the same applicable workloads using LLP 0013. Measure
  cold construction and warm parsing, validation, execution, coercion
  and full pipelines, with throughput and allocation. Where an enabled
  construct has no baseline counterpart, report it separately. Require
  no hot-path overhead and no confirmed regression from disabling a
  feature. Run the existing conformance, model and packed consumer gates.

### Verification commands

The runtime suite exercises all eight profiles, with dedicated cases for
fragment argument failures during collection, OneOf introspection and
imports, HTTP and WebSocket staging, the trusted registry, and the shim.

Run LLP 0013's built-entry-point harness with `feature-profiles` as the
phase. Set `GQQQL_PROFILE_BASELINE` to a built checkout of the revision
being compared. Use `bench:measure` for throughput and `bench:profile`
for sampled allocated bytes per operation. The common fixture has an
ordinary input object, a fragment spread and a variable directive, and
its pipeline serializes results with 1 and 250 rows. The separate fragment
argument fixture has no pre-profile counterpart.

### Measured profiles

Built ESM packages on Apple M3 Ultra, Node 22.23.5, arm64 Darwin 27.0.0.
The pre-profile build is `cda98df`. The feature build is `5b47d10`.
Three sequential recordings used three interleaved 220 ms laps per case
in each process. Parentheses show the observed minimum and maximum
operations per second. The allocation column comes from a separate
Inspector sampling run.

| Workload | Pre-profile ops/s | All off ops/s | Off change | Default ops/s | All on ops/s | Sampled bytes/op pre-profile → off |
|---|---:|---:|---:|---:|---:|---:|
| single input choice | 3,175,791 (2,952,118–3,314,143) | 3,789,076 (3,332,110–3,938,210) | +19.3% | 3,154,550 | 3,173,951 | 749 → 702 |
| cold schema construction | 6,167 (5,024–6,203) | 6,335 (5,583–6,451) | +2.7% | 6,191 | 5,833 | 319,218 → 307,463 |
| catalog parse | 1,428,369 (1,354,410–1,497,846) | 1,410,198 (1,275,510–1,530,735) | -1.3% | 1,415,971 | 1,371,876 | 2,775 → 2,763 |
| catalog validate | 99,881 (95,024–111,898) | 107,243 (53,864–110,758) | +7.4% | 103,502 | 102,522 | 25,858 → 26,237 |
| catalog variables | 3,196,058 (2,430,963–3,322,155) | 3,201,262 (2,830,749–3,410,513) | +0.2% | 3,198,953 | 3,208,517 | 747 → 745 |
| warm execution 1 | 561,266 (433,977–577,649) | 541,137 (450,762–564,450) | -3.6% | 533,616 | 525,252 | 8,884 → 8,864 |
| pipeline 1 | 47,548 (38,266–49,938) | 49,363 (39,741–50,316) | +3.8% | 47,684 | 48,776 | 49,229 → 49,437 |
| warm execution 250 | 21,022 (20,656–21,375) | 20,878 (20,266–21,333) | -0.7% | 20,931 | 21,069 | 190,938 → 189,808 |
| pipeline 250 | 10,218 (8,478–10,529) | 10,406 (9,402–10,831) | +1.8% | 10,308 | 10,345 | 254,834 → 256,546 |

The single-choice fixture submits the same object to a marked OneOf type
in the baseline and enabled profiles, and an ordinary input type with
OneOf off. Its outputs are identical.

The all-off pipelines gained 3.8% at one row and 1.8% at 250 rows.
The warm one-row median was 3.6% lower in the mixed sweep and 0.2%
lower in a focused comparison. Both ranges overlap the baseline.
The other common-input ranges also overlap. None of the measured
decreases separated from the baseline range. The single-choice gain
separated from the baseline range.

An earlier all-on implementation sent every request through incremental
setup. Even with ordinary documents it achieved 54,227 ops/s at one warm
row and 16,874 ops/s at 250 rows against 607,877 and 23,413 in that
session. The bound execution entry now inspects document requirements once
and uses ordinary execution for documents without the directives.
Performance decided this selection boundary. The scoped validator keeps
fragment-only helper allocation out of ordinary requests.

The fragment-argument pipeline with 250 rows achieved **9,248 ops/s**
(8,732–10,162). The pre-profile build has no executable counterpart.

Staged cases use the existing LLP 0013 fixtures and check each version's
payloads before timing.

| Staged workload | Pre-profile ops/s | Enabled ops/s | Change | Sampled bytes/op pre-profile → enabled |
|---|---:|---:|---:|---:|
| nested defers | 72,741 (69,011–75,169) | 73,612 (73,145–75,086) | +1.2% | 53,681 → 53,558 |
| overlapping defer | 138,232 (123,635–145,175) | 134,371 (131,136–140,201) | -2.8% | 15,769 → 15,957 |
| wide streams | 5,733 (5,458–5,951) | 5,905 (5,645–6,154) | +3.0% | 1,220,961 → 1,226,800 |
| sync stream | 9,241 (8,262–9,751) | 9,021 (8,438–9,439) | -2.4% | 836,727 → 832,036 |
| object stream | 15,799 (14,742–16,457) | 15,765 (14,734–16,345) | -0.2% | 418,589 → 413,056 |
| async stream | 7,930 (7,544–8,127) | 7,987 (7,489–8,195) | +0.7% | 920,623 → 918,981 |

Separate-process staged trials showed baseline drift between the first and
last sessions, so the table uses the interleaved results.

### Small-operation trials

The one-row warm case exposed the cost of adding fragment error handling
to every work-group dispatch. The retained implementation installs the
collection error handler only for a request with fragment bindings.
Performance decided the boundary. A targeted run measured
491,952 → 490,968 ops/s on the one-row case. Its 250-row control measured
18,984 → 18,820 and its one-row full pipeline 45,538 → 44,681 ops/s.
All three observed ranges overlapped.

The following trials were discarded. Each row compares the pre-profile
build with the trial's all-off profile. The figures are medians over four
interleaved recordings per trial.

| Trial | Warm one-row ops/s | Control |
|---|---:|---|
| Inline the catch around ordinary dispatch | 573,720 → 562,667 | Warm 250 rows 21,147 → 20,949 |
| Add a direct per-field argument-plan cache | 583,915 → 562,686 | One-row pipeline 51,305 → 50,190 |
| Move the executable-document check to the cold plan | 581,406 → 567,943 | One-row pipeline 52,584 → 51,118 |

The clean checkout passed the frozen install, package builds, 1,957 tests,
type and repository checks, 222 spec cases, strict kit and trusted runner
verification, full TLA+ models, and the benchmark suite. The packed
baseline and shim consumers passed, including the new wrapped-profile
probe in both module formats, and the Node and WebSocket entry probes.


The later [wide-pipeline profile comparison](0013-benchmark-harness.guide.md#wide-pipeline-feature-controls)
pairs all eight runtime states with the implementation from this milestone.

## Pinned proposal verification and ordinary-input performance

The strict September 2026 kit uses the proposal capability for
6,312 trace runs across the on, off, field-detail and null fixtures.
Their 871 distinct executions match the pinned reference. The sole
proposal finding is the remapping of Q40's field-error location waiver
described in LLP 0012. The 33 parser vectors and 56 rule-specific
validation vectors were verified against the pinned proposal modules.
The breadth bridge checks all 31 installed fixture configurations.

Compare built ESM entry points via LLP 0013 on Apple M3 Ultra, Node
22.23.5. The stripped control starts from `ab13b6d` and removes
the proposal productions, document admission, scoped execution and
validation dispatch, and shim schema selection. It runs the same
September 2026 documents and correctness preflights. Run each phase
in its own process in stripped, enabled-build, enabled-build, stripped
order. Each side has six laps, 210 ms for parser rows and 160 ms for
pipeline rows. The table shows median ops/s with the observed range.

| Ordinary workload | Stripped | With proposal support | Change |
|---|---:|---:|---:|
| kitchen-sink | 304,676 (302,733–311,350) | 303,720 (301,965–307,765) | -0.31% |
| introspection | 260,308 (254,629–262,897) | 259,481 (258,085–260,507) | -0.32% |
| order-dashboard | 104,331 (100,348–106,749) | 104,410 (96,316–105,534) | 0.08% |
| many-small-operations | 119,119 (117,264–121,090) | 119,028 (117,010–121,146) | -0.08% |
| flat 1 | 119,657 (115,099–128,855) | 123,558 (118,568–124,308) | 3.26% |
| flat 1000 | 2,688 (2,586–2,712) | 2,803 (2,758–2,816) | 4.27% |
| deep narrow 18 | 22,103 (18,465–22,506) | 21,405 (19,717–22,201) | -3.16% |
| few resolvers | 30,171 (27,735–31,947) | 28,269 (26,291–30,432) | -6.30% |
| nested arrays | 3,233 (3,142–3,249) | 3,196 (2,973–3,287) | -1.12% |
| catalog 12x24 | 5,727 (5,640–5,793) | 5,747 (5,580–5,873) | 0.36% |
| catalog 72x48 | 640 (627–654) | 630 (619–647) | -1.45% |
| catalog 192x1 | 1,179 (1,140–1,211) | 1,178 (1,156–1,189) | -0.07% |

GraphQL.web's parser control shifted by −2.05% to −0.34%. The
GraphQL.js 17 pipeline control shifted by −3.89% to +2.29%. The
few-resolver medians fell 6.30% and 3.89% respectively, with overlap
for both controls. Deep narrow fell 3.16% in the phase-isolated sweep
and rose 0.13% in the broader sweep. No measured ordinary workload
showed a repeatable loss outside those ranges.

The initial shared parser lost 25.56% to 41.30% on the four parse
workloads when the sweep warmed the profile and pipeline fixtures
first. Moving the flag test behind the parenthesis recovered the
isolated parse but did not stabilize the broader sweep. After
separating the walkers, that broader test still put the stripped
parser in two distinct throughput regimes. For example, kitchen
sink in the two stripped processes ran at 188,654–202,860 and
275,276–283,025 ops/s. The stripped arm could not prime a proposal
document, so this was not an identical-input parser comparison.
Use the phase-isolated ordinary preflight for the flag cost
comparison. The broader sweep still covers execution controls with
the proposal fixtures active in the normal build.

Separate allocation samples showed 9,595 → 9,565 B/op on kitchen
sink, 39,485 → 39,571 on many small operations, 21,616 → 21,912 on
flat one, and 378,416 → 376,696 on catalog 12×24. The ordinary
parse entry uses the release grammar and creates no proposal data.
The proposal retry is only reachable through the opted-in entry.

### Same-process parser follow-up

On pre-audit main `c66596e`, instantiate both runtime profiles in the
same process and feed them the four ordinary parser fixtures. Compare
their ASTs before timing. Use two fresh Node 22.23.5 processes per
traffic pattern, reversing the profile order and measuring four
230 ms laps per profile and fixture. In the mixed pattern, an enabled
proposal parse precedes each batch of 64 ordinary parses for either
profile. Measure the ordinary batches separately from proposal work.

| Ordinary fixture | Opt-in delta, ordinary traffic | Opt-in delta, mixed traffic |
|---|---:|---:|
| Kitchen sink | +0.94% | +0.61% |
| Introspection | +0.69% | −0.44% |
| Order dashboard | −0.05% | −0.19% |
| Many small operations | +0.57% | −1.50% |

The opt-in and opt-out ranges overlap for every pair. The matched
same-process run found no clear slowdown for ordinary parsing with
the opt-in, including when proposal parses share the process.

### Fragment traffic after the scaled parser trials

The [scaled parser trial](0006-query-parser.guide.md#selection-and-fragment-keyword-trials)
keeps the flag-off profile bound to the ordinary parser. The
opted-in parser retries through the proposal grammar only when
an ordinary syntax error points to an opening parenthesis. Both profiles produced
the same ordinary ASTs. An enabled proposal parse preceded each
batch of 24 ordinary parses for either profile. Each revision used
two fresh processes and six 220 ms laps per mode, with profile order
reversed.

| Ordinary mixed-traffic fixture | Final flag-off ops/s | Final flag-on ops/s |
|---|---:|---:|
| Catalog 768×1 | 4,910 | 4,931 |
| Fragment fan-out 1,024 | 3,062 | 3,053 |
| Deep narrow 216 | 41,397 | 40,850 |
| Wide document 8,192 | 1,392 | 1,384 |

The flag-off ordinary parser gained 7.3% on fan-out and 7.1%
on deep narrow from baseline. The four primary documents
gained 1.3–2.9% by median. Wide gained in the ordinary
phase-isolated comparison but its mixed-traffic median initially
fell 3.4% off and 3.7% on. The narrower mixed repeats moved
between −2.6% and −0.3%, with overlapping ranges. A separate
short-list-only allocation trial did not improve mixed wide
throughput and lost 20.8% on fan-out, so the retained parser
uses the common selection loop. The flags introduce no distinct
slowdown in these mixed repeats.

### OneOf and incremental delivery stripped controls

Use identical ordinary documents, variables, results, and disabled
profiles in separate built Node processes. The temporary OneOf
control fixes input-object marking to false, omits the built-in
OneOf directive and introspection field, and removes literal,
variable-position and input-coercion OneOf checks. The incremental
control fixes the ordinary runtime and validation dispatch and
removes the list, partition, cancellation and root-schedule
incremental branches from the engine. These are ordinary-path
controls with authored byte preflights.

On Apple M3 Ultra, Node 22.23.5, run each pair in off, stripped,
stripped, off order with three 230 ms laps per process. For
incremental delivery, off and stripped measured respectively
15,895 (15,688–16,174) and 15,830 (15,379–16,191) ops/s on
250 warm rows with nested input, and 70,518 (69,656–71,070) and
69,647 (68,568–71,645) on the one-row pipeline. All six measured
ranges overlap. Keep the ordinary dispatch and staged engine
boundary. The difference from stripping the measured branches
is below the observed variation.

The first OneOf comparison measured 5,227 (4,960–5,540) ops/s
with the flag off and 5,783 (5,459–5,942) stripped on validation
of 64 inline input objects. That suggested reusing the input
object marker from schema construction instead of searching the
directive array in literal validation. The focused repeat measured
5,628 (5,362–5,699) before, 5,707 (5,647–5,782) with marker reuse,
and 5,709 (5,312–5,822) stripped. The prepared schema and one-row
pipeline ranges also overlap. Report the first screen and the
focused repeat separately because the original gap did not
reproduce on the single-tag fixture.

Use the finalized schema marker in literal validation. The
schema already derives it during construction, and the value is
shared with coercion and introspection. On ordinary input types
with eight repeatable annotations, the 64-literal validation
rate was 4,944 (4,884–4,958) before, 5,772 (5,650–5,922)
with marker reuse, and 5,790 (5,325–5,934) stripped. This
repeat used three 310 ms laps in each of two mirrored processes.
The stripped and marker ranges overlap. Keep the shared fact
so literal validation avoids work proportional to unrelated
annotations. Both flag states still follow the schema profile,
including OneOf validation and coercion when enabled.

The combined retained build repeated the eight-annotation validation
control at 4,946 (4,900–5,009) → 5,665 (5,423–5,777) ops/s. This
check includes the ordinary parser and visitor changes. The default
rule order is unaffected.

### Post-POC review controls

The fragment merge and cache fixes used the same built revisions and
process order as the [pipeline control](0013-benchmark-harness.guide.md#post-poc-review-pipeline-control).
With all features off, the one-row and 250-row medians were
58,098 → 57,099 and 16,981 → 16,914 ops/s, with overlapping ranges.
The one-row all-on median fell 9.9% in the mixed run, with overlapping
ranges. A focused 450 ms repeat put it at 58,411 (57,044–60,707) →
56,822 (54,820–58,442) ops/s. The default 250-row case fell 2.2% with
separated ranges in the mixed run, but the direction reversed in the
focused repeat when baseline throughput varied. The fragment-argument
pipeline measured 15,399 (15,198–15,457) → 15,216 (14,713–15,291)
ops/s. No profile showed a reproducible throughput loss across the
compared runs.
