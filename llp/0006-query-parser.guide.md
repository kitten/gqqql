# LLP 0006: Query parser

**Type:** Guide\
**Status:** Active\
**Systems:** QueryParser, AST, Printer, Visitor\
**Related:** LLP 0003, LLP 0004, LLP 0005, LLP 0012

## Intent and status

This plan governs `@gqqql/ast`, `@gqqql/errors`, `@gqqql/query-parser`,
`@gqqql/printer` and `@gqqql/visitor` for executable documents, conforming to
Spec §2 and Appendix C, tracking the working draft (LLP 0000). Inputs are
graphql.web's parser, printer and visitor techniques
([graphql.web notes](../docs/support/references/graphql-web.md)) and
graphql-query-rs's visitor control flow
([graphql-query notes](../docs/support/references/graphql-query.md)).

Decided: copy graphql.web's techniques into gqqql rather than depending on
`@0no-co/graphql.web`, and emit gqqql's AST. No third-party license notice is
needed for now; the source commit is recorded in the graphql.web notes.

## Scope

- Source text, ignored tokens, names, punctuators (Spec §2.1); full Unicode
  range, `\u{…}` escapes, no lone surrogates (Spec §2.1, §2.10.4).
- Descriptions on executable definitions (Spec §2.2).
- Documents, operations, selection sets including empty ones, fields,
  arguments, aliases, fragments, values, variables, type references,
  directives (Spec §2.3–§2.13).
- Schema coordinates as a separate entry point (Spec §2.14, Appendix C.5).
- Experimental, off by default: fragment arguments (RFC #1081, LLP 0017).

Use the September 2026 executable grammar unchanged for ordinary input.
The opt-in first uses that same entry and retries with the proposal
grammar when it finds a syntax error at `(`, the token that introduces
fragment variables or spread arguments. The two selection walkers share
the lexer and the existing argument, variable, directive and value
productions. Isolate the walkers because a token-gated branch inside
their shared implementation still inhibited ordinary parsing after
mixed-pipeline warmup. Performance evidence is in LLP 0017.

## Design notes

- Keep graphql.web's techniques: module-level cursor, `charCodeAt` loops,
  sticky regexes, recursive descent per production. No callbacks during a
  parse, so module state cannot be re-entered.
- Performance decided to reuse the character that terminates a name when
  scanning ignored tokens and update the cursor once. Coordinate names use
  the same name scanner with ignored-token skipping disabled.
- Scan the first two ASCII spaces after a line break directly and use a
  sticky regex for longer runs. Other ignored tokens use the character
  scanner. Performance decides.
- Numbers classify their kind during the digit scan and reuse the
  terminating character for ignored-token scanning. Fixed-width Unicode
  escapes decode code units directly. Both retain exact token spelling or
  syntax-error offsets where applicable. Performance decided these changes
  in the [lexer trials](../docs/support/performance-audit.md#dedicated-trials).
- Performance decided to search block strings for triple quotes with
  `indexOf`, then check each match for an escape. Executable and SDL
  strings share this scan and the same indentation normalization.
  Performance also decided to return one nonblank line directly and to join
  fully retained lines without copying the array. The tested comment
  scanners and selection stack were rejected after regressions on the
  [parser workloads](../docs/support/parser-validation-performance.md#parser).
- Do not keep graphql.web's graphql-js-compatible node shapes. The parser
  builds gqqql's AST (LLP 0003, AST shape: numeric kinds, string names,
  always-present lists, no positions). graphql-js shapes come only from the shim's
  converter.
- Nodes carry no positions, and there is no option to add them (decided
  2026-11-27, Q38). There are no `Location` objects.
- A syntax error records the offset the parser's cursor already holds. The
  parser does not count lines; line and column are computed from the source
  only when the error is reported (LLP 0000, "Avoid unnecessary work").
  Syntax errors are the one kind of gqqql error with `locations`
  (Spec §7.1.6).
- Visitor: enter/leave return `Next`, `Skip` or `Break` only (graphql-query-rs
  `VisitFlow`). `compose()` runs visitors in one traversal with per-visitor
  skip and break, after `ComposedVisitor`. Transforms use a `Folder` that
  builds a new tree; the visitor never takes replacement nodes.
- Printer prints executable and type system nodes; block strings per
  Spec §2.10.4. It renders field selections directly, with generic
  rendering for other selection kinds and SDL. Field rendering concatenates
  only the alias, arguments, directives and child selections that are present.
  Block-string rendering
  avoids allocating a line list for a single line and scans the later
  lines in place when checking indentation. The
  [printer trials](../docs/support/performance-audit.md#dedicated-trials)
  measure rendering independently of UTF-8 output consumption.
- The executable parser accepts only executable documents. The SDL parser
  and schema coordinate resolution belong to LLP 0007. Numeric literals
  retain their spelling and are coerced by the values layer, not the parser.
- An absent optional subtree uses `null`; an explicit empty selection set is
  a node with the shared empty selection array. This preserves the grammar
  distinction while keeping node shapes uniform.
- The parser throws a plain syntax record with a zero-based UTF-16 source
  offset. Error formatting computes one-based line and Unicode-scalar
  column numbers. It treats CRLF as a single line terminator.

### Internal shape and grammar checks

Value productions consume the opening punctuator already recognized by the
lexer probe. Source validation still checks token boundaries, mandatory
punctuators, constant values, Unicode and proposal retry eligibility.
The selection suffix path retains its measured token probes.

AST feature scans keep their cache-miss, definition-kind and optional
selection checks. These distinguish uncached documents, mixed documents,
and fields without a subtree. The visitor's child table type-checks keys
against each node kind. Its walks distinguish absent children, individual
nodes, and lists at each selected key. These share one traversal order for
validation, public visitors and folds. Performance decided to keep this
dispatch after the typed cardinality trials in LLP 0008. Fragment printers
call the selection-set renderer directly. Optional syntax, empty lists,
SDL lookbehind for query shorthand and block-string round trips still
determine the output.

## Steps

1. Copy graphql.web's lexing and descent code; adapt it to the package
   template and to gqqql's node shapes.
2. Extend the grammar to the working draft; add coordinate parsing.
3. Precise errors; visitor composition; printer for all node kinds.
4. Claim the kit's `parse` area; add spec examples as tests; benchmarks.

The first parsed selection seeds the result array directly. A singleton
selection set therefore needs no backing-store growth, and additional
selections use the same ordered append path. This is an allocation and speed
decision measured on the built parser. [Interpreted hotspots](../docs/support/interpreted-hotspots.md)

The SDL parser reuses internal executable grammar productions inside one
synchronous parse session. A visitor's path is borrowed for the callback
duration. A caller that retains it copies it. The folder shares unchanged
branches and accepts a replacement from a bottom-up hook.

The name-continuation path keeps ASCII range checks. A byte lookup table
was flat on the main documents and slowed single-line block strings. A
sticky name token matched the same grammar but was slower on all four
primary documents, with losses from 24.8% to 41.4%.
[Name token trial](../docs/support/direct-pipeline-performance.md#sticky-name-token-trial).
[Measurements](../docs/support/performance-continuation.md#ascii-name-continuation-table).

The field suffix trial consumed the recognized `:`, `(`, `@` and `{`
without a second test. Both versions sped up parsing large catalog
documents. The long-comment and whitespace fixtures varied sharply
between trial processes, even after restoring the generic punctuator
function. Reject the change because the parser loses stable throughput
across inputs. Tie-breaker: performance.
[Field suffix measurements](../docs/support/direct-pipeline-performance.md#parser-field-suffixes).

### Generic visitor call sites

| Area | Current traversal |
|---|---|
| [Executable parser](../packages/query-parser/src/index.ts) and [SDL parser](../packages/schema-parser/src/index.ts) | Grammar-specific readers construct AST nodes. |
| [Printer](../packages/printer/src/index.ts) | Rendering dispatches directly on AST kind. |
| [Native execution planner](../packages/execution/src/plan.ts) | Selection collection follows fields, fragments and runtime directives directly. |
| [Default and custom validation](../packages/validation/src/index.ts) | The default uses an ordered walk without paths. Configured rules keep the generic visitor with independent control and paths. |
| [Shim execution](../packages/graphql-js/src/execution.ts) | A selection-only scan detects introspection in an executable document on first use. |
| [Shim language](../packages/graphql-js/src/language/index.ts) | A selection-only collector finds spread names for operation separation. |
| [Shim validation](../packages/graphql-js/src/validation.ts) | A selection-only collector finds spreads. Variable usages and custom rules keep the shim visitor with type information. |
| [Public visitor APIs](../packages/visitor/src/index.ts) and [shim visitor](../packages/graphql-js/src/language/visitor.ts) | The native helper routes arbitrary caller hooks. The shim also supports GraphQL.js-style property edits and visitor keys. |

Default validation, the shim's introspection scan and both shim spread
call sites showed gains individually. On the argument-heavy fixture,
operation separation improved from 4,182 to 157,125 ops/s and direct
spread collection from 4,204 to 236,209 ops/s in the isolated traversal
trial. These scans only need selection edges. Shim variable usages
need input defaults, argument types and ordered value occurrences from
type-context enter and leave hooks. Configured and public callers need
generic visit semantics. Keep those paths. Tie-breakers: correctness,
then performance.
[Specialized walk measures](../docs/support/breadth-trial-measurements.md#specialized-visitor-calls).

### Parser references after pipeline warmup

Measure location-free reference ASTs through the built entry points.
The primary parser phase uses the four dedicated documents. The
pipeline parser controls warm both validators and executors during
byte preflight and add small, deeply nested, and scaled selection
sets. Report these phases separately. Their warmup differs even
when they use the same parser.

Current main before the trials, at `33afa12`, measured the following
medians in two fresh processes with three 320 ms laps per case.
The ranges for gqqql and graphql.web separated on all four primary
documents.

| Primary workload | gqqql ops/s | graphql.web 1.3.4 | GraphQL.js 17 |
|---|---:|---:|---:|
| Kitchen sink | 297,214 | 261,349 | 187,508 |
| Introspection | 260,738 | 175,987 | 155,568 |
| Order dashboard | 104,933 | 73,576 | 59,167 |
| Many small operations | 119,781 | 103,582 | 56,115 |

The extra lexer probes compare canonical parsed values before timing.
graphql.web rejected the braced Unicode fixture and differed on the
block-string fixtures, so their paired lexer controls use GraphQL.js
17. The plan and ordinary parser still carry no source positions. All
trials retain the source-code-point check, lazy line and column
reporting, and the separate fragment-arguments walker.

Keep the lexer lookahead next to the existing module-level source
and offset. Ignored-token scanning already reads the first
significant character. It now publishes that character with the
offset, so grammar lookahead and punctuator tests reuse the read.
Raw coordinate and string scanning still reads at its own offset.
The parser owns these cursor values only during a synchronous
parse, where caller callbacks cannot re-enter it.

The isolated lookahead trial moved deep narrow 18 from 506,288
(500,391–517,860) to 541,806 (522,581–545,102) ops/s.
graphql.web moved from 540,401 to 539,857. Catalog 768×1 rose
from 3,441 (3,304–3,488) to 3,821 (3,628–3,842), against
graphql.web at 4,127. Fragment fan-out 1,024 rose from 2,082
(2,046–2,100) to 2,223 (2,164–2,253), against 2,442.

Keep direct braced Unicode decoding. It eliminates the token
substring and the second digit scan, retaining scalar limits,
leading zeros and UTF-16 offsets. The targeted lexer fixture
rose from 83,309 (80,987–84,534) to 95,527 (93,626–97,348)
ops/s. The single-line block string shortcut increased its
fixture from 152,619 to 177,169, while its added scan moved
multiline from 78,833 (75,775–79,230) to 74,659
(72,946–75,215). Keep the shared line split.

Inline selection descent improved the scaled catalog 768×1
from 3,401 to 3,530 ops/s, but many small operations went from
105,111 (103,259–106,150) to 101,810 (100,392–102,921).
The dedicated document entry removed the generic end check
and seeded the definitions array from the first definition.
Flat one parse improved from 4.35 to 4.49 million ops/s,
while fragment fan-out 1,024 moved from 1,931 to 1,735.
The reference rates varied across the mixed warmup. Reject these
two descent variants because the losses were not balanced by
consistent gains. Performance decides the parser layouts.

The combined lexer repeat ran after the same pipeline preflight
on both builds, with two processes and three 220 ms laps per
process. The ordinary, proposal, coordinate and mixed SDL entry
points matched 9,216 exact AST or syntax-record comparisons.

| Workload | Before ops/s | Updated lexer ops/s | graphql.web after |
|---|---:|---:|---:|
| Many small operations | 90,394 (87,243–94,364) | 105,153 (102,304–106,041) | 105,118 |
| Flat one | 4,012,173 (3,949,102–4,128,521) | 4,367,202 (4,147,561–4,422,789) | 4,706,703 |
| Deep narrow 18 | 470,761 (455,274–481,033) | 534,350 (531,043–539,593) | 542,299 |
| Deep narrow 216 | 27,939 (27,501–28,333) | 33,773 (33,092–33,823) | 29,416 |
| Catalog 768×1 | 3,265 (3,214–3,340) | 3,789 (3,724–3,824) | 4,109 |
| Fragment fan-out 1,024 | 2,008 (1,950–2,018) | 2,024 (1,788–2,251) | 2,449 |
| Wide document 8,192 | 889 (818–897) | 971 (960–979) | 1,107 |

The shorter nested case reaches the reference range and the
larger one exceeds it. The catalog, wide document, and fragment
fan-out still trail. A repeat of inline descent with the cached
lookahead moved fragment fan-out from 1,784 to 1,811 ops/s, with
overlapping ranges, and catalog 768×1 from 3,798 to 3,770. The
combined build retains the existing selection reader.

Replacing the spread prefix check with two direct character
reads after the first dot was known passed the same AST and
error preflight. It moved fragment fan-out 1,024 from 1,824
(1,804–1,856) to 1,832 (1,798–1,862), while the graphql.web
control moved from 2,364 to 2,428. The 128-fragment median
fell from 14,913 to 14,739 ops/s. Keep the existing prefix
check because the direct reads gave no repeatable win.

### V8 evidence for scaled documents

The [V8 probe](0013-benchmark-harness.guide.md#v8-pipeline-diagnostics)
and single-fixture traces used the built parser and graphql.web 1.3.4
with locations disabled on Node 22.23.5 (V8 12.4). There were two
package bailouts in the first half of the 850-iteration mixed parse
and zero in the second half. Per-node shape inventories found fast
properties and one map per field kind on the three target shapes.

| Fixture | Remaining work identified by V8 |
|---|---|
| Catalog 768×1 | Of 1,114 samples, 248 were in selection descent, 148 in spread reading, 128 in argument reading and 114 in name reading. It has no indented line breaks. The name and grammar work remains after the cold EOF exits. |
| Wide document 8,192 | All 8,192 field nodes shared a map. The indentation regex accounted for 197 of 3,891 samples and ran once per two-space indent. The remaining samples were chiefly selection descent and name scanning. |
| Fragment fan-out 1,024 | Of 1,315 samples, 451 were in name scanning, 170 in selection descent, 131 in definition reading and 69 in document construction. Source string length, character reads and the spread prefix reached two string maps (cons and sequential one-byte). Definition pushes also reached two receiver maps. The trace did not show a continuing bailout. |

Graphql.web spent 329 of 1,306 catalog samples in selection sets
and 354 in names. On fragment fan-out its corresponding counts were
363 and 296 of 1,346. These samples describe where each implementation
spends time. The location-free parser measurements still decide the
value of a change, since optimized code moves cost among inline frames.

The shorter indentation scan removed the regex from the wide CPU
profile. Two fresh processes per build in ABBA order, with three
400 ms laps per process, reproduced a 10.4% wide parse gain.
Graphql.web and GraphQL.js use the same location-free settings.

| Wide 8,192 parser | Baseline ops/s (range) | Short indentation ops/s (range) |
|---|---:|---:|
| gqqql | 1,090 (1,051–1,111) | 1,203 (1,188–1,216) |
| graphql.web | 1,250 (1,212–1,260) | 1,225 (1,101–1,273) |
| GraphQL.js 17 | 712 (700–722) | 710 (674–725) |

The gap to graphql.web moved from 12.8% to 1.8% by median.
Catalog and fan-out have no indentation work to remove. In the
mixed repeat, they moved from 3,500 to 3,735 and 2,211 to 2,278
ops/s while graphql.web moved from 3,485 to 4,077 and 2,278 to 2,491.
Treat those as control drift, not gains. Exact ASTs and syntax
records matched on 35,859 inputs across the parser entries.

Reject substituting the existing lookahead for the first read
in the common name scanner. In the mixed repeat, wide moved
from 1,048 to 1,061 ops/s, fan-out from 2,211 to 2,195 and
many small operations from 86,240 to 88,161. Observed ranges
overlapped on all three. The earlier small-operation increase
(113,784 to 124,867) did not repeat, and the reference catalog
changed by more than native across the two builds. Performance
decides.

### Selection and fragment keyword trials

The pinned [graphql.web parser](../docs/support/references/graphql-web.md)
dispatches fields and spreads inside its selection loop. It checks
the inline fragment marker by prefix and advances known punctuation
before parsing arguments. It scans definition keywords as names and
switches on the resulting strings. Its name scanner slices the name
and starts a separate ignored-token scan. gqqql carries the name
terminator into the ignored-token scan and retains a separate first
character check.

Recognizing `fragment` and `on` at full name boundaries avoids
materializing keyword strings. The fallback still distinguishes a
malformed name from an unexpected keyword and preserves the error
offset. A selection-loop variant passed the existing lookahead to
selection dispatch. In its mixed screen, catalog changed from
3,278 to 3,277 ops/s, fan-out from 1,632 to 1,661, and the
8,192-field control from 1,001 to 970. Reject that dispatch variant.
Performance decides.

Seeding the argument array with its first parsed argument avoids
growing an empty array for a single argument. The trial retains
the production's existing rejection of empty argument lists.
Catalog moved from 3,574 (2,837–3,796) to 4,173 (4,059–4,189)
ops/s in the scaled screen. The keyword variant alone improved
fan-out by 9.5% in the mixed screen and by 2.4% in the scaled
repeat. The final combined comparison isolates the primary parser
phase from the scaled pipeline warmup.

After retaining the argument and keyword changes, a second array
trial seeded a two-item selection directly when a second selection
exists. A singleton still gets one slot, and longer lists grow from
the first two nodes. The paired trial used three 290 ms laps in each
of two ABBA processes per revision.

| Scaled workload | Argument and keyword ops/s | Also seed two selections ops/s |
|---|---:|---:|
| Catalog 768×1 | 4,173 (4,017–4,287) | 4,177 (4,131–4,201) |
| Fragment fan-out 1,024 | 2,348 (2,277–2,416) | 2,732 (2,678–2,770) |
| Deep narrow 216 | 25,574 (23,541–26,394) | 29,824 (29,577–30,187) |
| Wide document 8,192 | 1,216 (1,188–1,228) | 1,206 (1,157–1,216) |

The paired graphql.web reference was 2,630 ops/s on fan-out
and 4,228 on catalog. Keep first-argument and first-two-selection
arrays. Performance decides the allocation shape and correctness
preserves node and error order. The combined candidate matched
43,833 exact AST or syntax records across parser entries and 12
scaled ASTs.

A following spread-name trial shared the tail scanner and validated an
optional spread name directly from its existing lookahead. In ABBA
runs with three 380 ms laps, catalog moved from 4,154
(3,914–4,210) to 4,175 (3,974–4,200) ops/s and fan-out from
2,727 (2,680–2,773) to 2,720 (2,682–2,743). Keep the simpler
name reader. Performance decides.

The complete parser, measured in separate primary and scaled
phases with two ABBA processes and six laps per revision, gained
on both target workloads. graphql.web 1.3.4 parsed location-free
documents beside each build.

| Workload | gqqql before ops/s (range) | gqqql after ops/s (range) | graphql.web after ops/s (range) |
|---|---:|---:|---:|
| Catalog 768×1 | 3,669 (3,640–3,742) | 4,137 (4,117–4,166) | 4,333 (4,230–4,376) |
| Fragment fan-out 1,024 | 2,256 (2,241–2,343) | 2,695 (2,587–2,766) | 2,635 (2,508–2,663) |
| Wide document 8,192 | 1,168 (1,054–1,230) | 1,208 (1,205–1,212) | 1,140 (1,124–1,159) |
| Deep narrow 216 | 25,688 (25,075–25,957) | 29,949 (29,419–30,250) | 31,870 (31,640–32,464) |

The four primary parsers gained 1.6–2.5% by median in the
phase-isolated repeat. Fan-out reached the reference. Catalog's
remaining gap varies with warmup. Its final median was 4.5%
behind and it overlapped the reference in two other repeats.
The optional-name and selection-dispatch results above did not
support further changes.

A follow-up seeded two nodes only for an exactly two-item list
and restored one-item growth for longer lists. It moved the
8,192-field standalone median from 1,200 to 1,213 ops/s while its
graphql.web control rose 2.6%. In the mixed proposal follow-up
it lowered fan-out from 3,207 to 2,539 ops/s and wide from 1,450
to 1,442 with the flag off. Keep the shared loop.
[Profile controls](0017-feature-profiles.guide.md#fragment-traffic-after-the-scaled-parser-trials).

### Standalone catalog and wide repeat

The [current parser scoreboard](0013-benchmark-harness.guide.md#parser-scoreboard)
includes both the serial suite and the isolated catalog and wide cases.
The earlier isolated catalog gaps were small and the wide result
crossed parity between process orders.

The 350 ms CPU sample attributed 26.7% to name reads, 10.1% to
selection reads and 9.0% to argument reads on catalog. Name reads
accounted for 44.7% on wide. Garbage collection accounted for 13.6%
and 18.0% respectively. Allocation sampling was approximately 402
and 1,289 kB per gqqql parse, against 747 and 1,933 kB per graphql.web
parse. These profiles identify candidate work within the existing
location-free AST contract. Timing decides whether changing it pays.

The field-opener variant isolates consuming the known `(` from the
earlier all-suffix trial. The name-tail variant replaces the digit
range's two comparisons with one unsigned range test after the input
is already converted to an integer. Numeric literals still use their
existing EOF-sensitive check. Both changes are shared by the ordinary
and proposal parsers. Each initial comparison ran in ABBA order with
three 300 ms laps per process.

| Trial | Catalog ops/s | Wide ops/s | Fan-out 1,024 ops/s | Deep 216 ops/s |
|---|---:|---:|---:|---:|
| Known argument opener | 4,199 → 4,113 | 1,211 → 1,166 | 2,760 → 2,704 | 30,066 → 29,085 |
| Unsigned digit range | 4,177 → 4,182 | 1,197 → 1,227 | 2,721 → 2,779 | 30,401 → 30,537 |

Reject the known argument opener. The catalog medians moved down
2.0% while graphql.web was within 0.4%, and the wide ranges separated
(1,191–1,219 before and 1,103–1,182 after). Catalog pays for the same
argument parsing and AST construction after the opener, so eliminating
its duplicate check had no demonstrated throughput benefit.

The initial unsigned-range wide and fan-out gains came with a
graphql.web control that dropped by 9.2% and 12.8% respectively.
A second ABBA comparison used three 370 ms laps per process and
separate processes for the scaled and primary fixtures.

| Fixture | Current ops/s (range) | Unsigned range ops/s (range) | graphql.web with current build ops/s (range) |
|---|---:|---:|---:|
| Catalog 768×1 | 4,172 (4,136–4,191) | 4,184 (4,166–4,203) | 4,309 (4,196–4,368) |
| Wide document 8,192 | 1,207 (1,184–1,213) | 1,213 (1,209–1,220) | 1,163 (1,152–1,173) |
| Fragment fan-out 1,024 | 2,732 (2,716–2,765) | 2,762 (2,571–2,818) | 2,575 (2,471–2,629) |
| Deep narrow 216 | 29,969 (27,664–30,547) | 29,154 (27,310–30,694) | 32,132 (31,812–32,742) |
| Kitchen sink | 317,821 (305,182–321,282) | 315,086 (300,635–319,527) | 260,959 (257,645–265,174) |
| Introspection | 267,166 (258,960–269,656) | 266,432 (257,211–270,812) | 176,684 (170,126–181,782) |
| Order dashboard | 109,080 (106,496–109,679) | 109,652 (107,250–110,313) | 74,586 (73,688–76,669) |
| Many small operations | 131,194 (116,641–133,367) | 131,269 (128,465–132,051) | 105,584 (93,985–106,467) |

Reject the unsigned range. All eight before and after ranges overlap.
Catalog gained 0.3% on repeat while its reference moved from 4,309
to 4,281 ops/s. The change only affects the digit part of a name tail
and leaves the name slice and ignored-token work in place. The deep
median moved down 2.7%. Performance decides both rejections.

Keep the current parser and feature-off path byte-for-byte. The mixed
repeat put wide 3.8% ahead of graphql.web with disjoint lap ranges.
Given the isolated-process crossover, that lead depends on warmup.
Catalog is still around 3% behind in this session. The selection,
spread, argument and name trials above did not show a stable gain
that closes it without affecting another input.

### Module-local cursor and shared empty lists

The synchronous executable and SDL readers share one lexer cursor
with no callbacks. Grouping the input string, offset and lookahead
in one fixed-shape module-local record was tested against the
three separate mutable bindings. The record is allocated once,
and both layouts clear the input when a parse ends. There is no
extra branch for a feature profile.

The empty-list control substitutes fresh array literals at all 17
executable grammar uses of `EMPTY`, including the proposal reader.
Both arms call the same direct entry point. Serialized ASTs and
syntax records match. The fresh arrays intentionally change freezing
and identity for the allocation control. The shipped arrays remain
shared and frozen, as specified in [LLP 0003](0003-package-architecture.explainer.md#ast-shape).
The host, profiler and ABBA setup are in
[LLP 0005](0005-performance-and-benchmarks.explainer.md#non-kernel-transfer-follow-up).

| Empty-list control | Shared ops/s (range) | Fresh ops/s (range) |
|---|---:|---:|
| Introspection | 151,128 (146,026–152,942) | 132,597 (126,029–133,283) |
| Order dashboard | 64,123 (58,557–67,495) | 59,196 (54,655–59,996) |
| Many small operations | 109,906 (97,944–110,619) | 110,195 (109,827–111,607) |
| Fragment fan-out 1,024 | 1,977 (1,917–2,011) | 1,786 (1,679–1,803) |
| Catalog 768×1 | 3,546 (3,482–3,615) | 3,480 (3,454–3,522) |
| Wide 8,192 | 1,064 (1,049–1,070) | 1,048 (1,034–1,061) |

Keep shared empties. The fresh arrays increase sampled allocation
from 8,594 to 9,867 bytes/op on kitchen sink, from 35,431 to 41,591
on many small operations, and from 403,857 to 504,141 on catalog.
Wide allocation rises from 1,290,974 to 1,813,210 bytes/op. The
introspection p50/p75/p99 are 4.92/5.00/8.21 versus 5.00/5.08/8.98 μs
over 288,362 and 252,685 samples. GC accounts for 17.3% and 17.4% of
wide profiler CPU time. Performance confirms the shared allocation
decision and correctness preserves frozen identity.

The initial mixed-phase cursor screen improved catalog from
3,516 to 3,754 ops/s and many small operations from 107,947 to
114,076. Introspection was mixed at 151,508 to 149,448. The
follow-up isolated the primary and scaled phases with three
380 ms laps per process.

| Cursor repeat | Separate bindings ops/s (range) | One record ops/s (range) |
|---|---:|---:|
| Kitchen sink | 313,924 (313,477–314,984) | 326,896 (325,922–329,512) |
| Introspection | 264,952 (238,084–266,892) | 274,163 (270,441–277,219) |
| Order dashboard | 108,689 (103,062–110,008) | 113,191 (107,681–114,551) |
| Many small operations | 131,631 (129,315–134,181) | 141,504 (139,575–142,975) |
| Catalog 768×1 | 4,144 (4,060–4,205) | 4,188 (3,830–4,260) |
| Wide 8,192 | 1,216 (1,201–1,223) | 1,242 (1,111–1,260) |
| Fragment fan-out 1,024 | 2,748 (2,705–2,777) | 2,750 (2,721–2,759) |
| Deep narrow 216 | 30,110 (29,196–30,478) | 30,358 (29,165–30,639) |

In the follow-up, kitchen sink and many small operations gained in
both process orders, with disjoint ranges and graphql.web controls
within 0.7% by median. Many small operations p50/p75/p99 fell from
7.27/7.38/10.06 to 6.79/6.90/9.40 μs over 300,429 and 322,487
samples. Sampled allocation was 35,347 to 35,296 bytes/op. On the
wide profile GC CPU share was 16.7% and 17.2% and sampled allocation
was 1,291,033 and 1,288,336 bytes/op.

Feature-profile controls overlap for the one-row and 250-row pipelines
in the all-off and all-on settings. The fragment-binding pipeline
measured 15,462 (15,278–15,717) before and 15,199 (14,804–15,627) after.
To isolate cost when fragment arguments are off, a separate build
removes the proposal reader and its retry dispatch while retaining
the same cursor and ordinary entry. In three 310 ms laps per ABBA
process, ordinary catalog measured 3,722 (3,709–3,764) with both
readers compiled and 3,723 (3,648–3,752) stripped. Wide measured
1,099 (1,071–1,108) and 1,095 (1,055–1,108) respectively.
Introspection, many small operations, and fan-out ranges also overlap.

Keep the record. It makes the same synchronous cursor writes on
every grammar, and correct syntax offsets, Unicode failures and
fragment retries are preserved. Performance decides based on the
repeatable primary gains and overlapping profile ranges.

### Punctuator offset trial

Scan ignored tokens from the punctuator or spread end and publish the
cursor after the scan. This removes one intermediate offset write
without changing the ordinary/proposal grammar split.

Built-package ABBA on Node 22.23.5 and Apple M3 Ultra, three
220 ms laps per worker, with the same mixed corpus and graphql.web and
GraphQL.js 17 controls. Fan-out 1,024 measured 2,039 (1,804–2,072) →
2,040 (1,997–2,056) ops/s (−1.3% and +1.0% in mirrored pairs).
Introspection measured 153,451 (152,204–154,045) → 152,080
(133,633–156,284) ops/s, paired −0.7% and −0.8%. Catalog 768×1
measured 3,698 → 3,717, paired −0.5% and +0.8%. Absolute lap
ranges overlapped for these three targets. Reject the trial on
performance grounds.

### Mixed fragment fan-out follow-up

Re-measure runtime `71c896e` on Apple M3 Ultra, Node 22.23.5,
with graphql.web 1.3.4 and GraphQL.js 17.1.0 in the same workers.
Use the location-free parser entries, three 330 ms laps in each
of two fresh processes per history, and the exact primary and
scaled parse sweep from [LLP 0013](0013-benchmark-harness.guide.md#parser-scoreboard).
The isolated history runs one existing scaled fixture per process.

| Workload and history | gqqql ops/s (range) | graphql.web ops/s (range) |
|---|---:|---:|
| Fragment fan-out 1,024, mixed | 1,980 (1,826–2,045) | 2,414 (2,151–2,453) |
| Fragment fan-out 1,024, isolated | 2,698 (2,451–2,734) | 2,419 (2,232–2,656) |
| Catalog 768×1, mixed | 3,713 (3,698–3,738) | 4,105 (3,968–4,142) |
| Catalog 768×1, isolated | 4,183 (4,017–4,232) | 4,230 (3,965–4,336) |
| Wide 8,192, mixed | 1,083 (1,071–1,093) | 1,092 (1,030–1,105) |
| Wide 8,192, isolated | 1,194 (1,031–1,244) | 1,004 (879–1,070) |
| Deep 216, mixed | 35,252 (33,847–36,048) | 29,016 (28,613–29,830) |
| Deep 216, isolated | 30,250 (29,497–32,422) | 34,197 (33,180–34,559) |

The mixed fan-out deficit is 18.0%. In isolation each gqqql
process median exceeds its graphql.web counterpart, with overlap
across all laps. The mixed introspection deficit is 13.9%, and
isolated catalog is within 1.1%. Fan-out remains the largest
reproduced mixed parser deficit.

The profile follows the same warmup and samples the final
fan-out lap. Excluding the inspector startup frame, the native
name frames account for 39.9% of mixed CPU and 37.3% in
isolation. Their sampled time changes from about 206 to 145 µs
per parse, and sampled GC changes from 86 to 47 µs per parse.
In graphql.web, the mixed samples are spread across name reading
and wrapping (34.8%), selection descent (20.9%), ignored-token
scanning (18.5%) and definitions (10.6%). Its sampled GC is about
14 µs per parse in both histories. These are sampled estimates
from a separate run, with 641 mixed and 1,378 isolated native
parses, so the estimates do not sum to a stage-by-stage budget
for the throughput run. Independent isolated heap sampling
reports 579 kB per native parse and 975 kB per graphql.web parse.
The native mixed loss cannot be inferred from isolated bytes
allocated. The mixed trace shows bounds bailouts in `readName`
and `afterIgnored`, followed by TurboFan recompilation. A separate
inlining trace shows `name` inlined into `readFragment` in the isolated
process and into `readSelection` in the mixed process. The warm
fan-out lap has no repeat bailout at these sites. Different code
and GC histories accompany the gap, without isolating the
cost of any one inlining decision.

The first mirrored screen compares two changes with the same
baseline, in base, lookahead, keyword, keyword, lookahead, base
order with three 320 ms laps per worker. The lookahead reader
uses the cursor's known first character for executable and SDL
names. Raw coordinate names still read that character directly.
The keyword reader checks the two characters of `on` directly
instead of calling `startsWith`. It retains the full name-boundary
check for fragment and spread names.

| Mixed fixture | Baseline ops/s | Lookahead ops/s | Keyword ops/s |
|---|---:|---:|---:|
| Fan-out 1,024 | 2,049 (2,024–2,060) | 2,090 (2,061–2,143) | 2,016 (1,980–2,039) |
| Catalog 768×1 | 3,735 (3,686–3,747) | 3,962 (3,881–3,978) | 3,701 (3,611–3,749) |
| Wide 8,192 | 1,090 (1,084–1,101) | 1,158 (1,129–1,164) | 1,092 (1,068–1,102) |
| Deep 216 | 35,486 (34,887–35,643) | 37,619 (37,574–37,921) | 35,172 (34,502–35,553) |

The fan-out process medians were 2,055 → 2,010 and
2,043 → 2,017 for the keyword reader. The graphql.web control
moved 2,458 → 2,429 and 2,433 → 2,443.
Reject direct keyword reads. They remove one prefix call while
leaving name scanning, collection, and mixed warmup costs in place.
The lookahead screen has stronger gains on the scaled controls
than on fan-out itself.

The cleaned-up split gives raw coordinate names a dedicated
loop and keeps the lookahead reader for executable and SDL names.
Repeat in ABBA order with three 330 ms laps per worker and both
mixed and isolated controls.

| Fixture and history | Baseline ops/s (range) | Split scanner ops/s (range) | Process medians by pair, before → trial |
|---|---:|---:|---|
| Fan-out 1,024, mixed | 2,056 (2,038–2,067) | 2,097 (1,833–2,130) | 2,056 → 2,048 / 2,055 → 2,105 |
| Fan-out 1,024, isolated | 2,715 (2,642–2,773) | 2,496 (2,180–2,814) | 2,760 → 2,194 / 2,672 → 2,814 |
| Catalog 768×1, mixed | 3,684 (3,451–3,716) | 3,682 (3,091–3,986) | 3,659 → 3,378 / 3,709 → 3,969 |
| Wide 8,192, mixed | 1,095 (1,026–1,102) | 984 (890–1,149) | 1,100 → 892 / 1,090 → 1,133 |
| Deep 216, isolated | 29,825 (29,363–30,033) | 32,359 (31,424–33,475) | 29,954 → 31,428 / 29,697 → 33,432 |
| Kitchen sink, mixed | 244,308 (237,097–249,445) | 231,146 (223,107–242,931) | 247,499 → 237,019 / 243,897 → 226,904 |

The split's mixed fan-out result changes direction between pairs.
The unchanged reference also varies, with mixed fan-out process
medians of 2,486 → 2,254 and 2,414 → 2,449. The split loses
on kitchen sink in both orders, and the scaled mixed controls
no longer reproduce the first screen's gains. Reject the
split scanner on performance.

Keep the smaller lookahead change in the shared scanner. It
selects the initial code unit from the cursor only for readers
that already skip ignored tokens. Raw coordinates still start
by reading the current offset. Both use the same name-tail loop,
and the ordinary and proposal grammar entries remain separate.
There is no new feature test. Performance decides between these
layouts after the exact AST and syntax comparisons.

| Shared scanner trial | Baseline ops/s (range) | Cached start ops/s (range) | Process medians by pair, before → trial |
|---|---:|---:|---|
| Fan-out 1,024, mixed | 2,032 (1,978–2,068) | 2,094 (2,073–2,113) | 2,064 → 2,085 / 1,997 → 2,107 |
| Fan-out 1,024, isolated | 2,719 (2,697–2,737) | 2,809 (2,767–2,841) | 2,713 → 2,778 / 2,724 → 2,832 |
| Catalog 72×48, mixed | 36,978 (36,022–38,358) | 39,132 (38,767–39,566) | 38,345 → 39,300 / 36,353 → 38,963 |
| Catalog 144×96, mixed | 19,174 (18,401–19,522) | 20,229 (19,968–20,340) | 19,466 → 20,216 / 18,697 → 20,243 |
| Catalog 768×1, mixed | 3,611 (3,529–3,759) | 3,868 (3,818–3,902) | 3,748 → 3,864 / 3,582 → 3,873 |
| Wide 8,192, mixed | 1,091 (1,069–1,096) | 1,132 (1,121–1,140) | 1,094 → 1,128 / 1,085 → 1,136 |
| Deep 216, mixed | 35,217 (34,267–35,560) | 36,821 (33,809–37,642) | 35,468 → 36,318 / 34,975 → 37,045 |

This comparison used three 240 ms laps per worker in ABBA order.
The four primary mixed cases showed no repeatable loss beyond
2%. The native fan-out medians gained 3.0% mixed and 3.3%
isolated, with separated lap ranges. The mixed graphql.web
control gained 0.7%, from 2,422 to 2,438 ops/s. The matched
deficit fell from 16.1% to 14.1%; the isolated native medians
remain ahead. The change removes one character read per name
without addressing the whole mixed-process cost.

The 11,526 exact comparisons cover both document entries,
scaled documents, cut-off syntax, Unicode, ignored-token
boundaries, values, types, and raw coordinates. A separate
stripped build removes the proposal reader and its retry.
Three 230 ms laps per worker in stripped, intact, intact,
stripped order put ordinary fan-out at 2,049 (1,993–2,103)
versus 2,092 (2,023–2,111) ops/s. Catalog, kitchen sink,
introspection and many-small-operations ranges overlap.
The latter loses 5.0% in one order and gains 0.3% in the other,
while its graphql.web control falls in both orders. The
comparison shows no repeatable proposal-off cost.

## Verification and completion

Kit `parse` and `coordinate` (parse half) with zero failures, compared through
the verification adapter, which reads gqqql's AST directly; spec examples
and counter-examples of §2 pass; parse benchmarks recorded against graphql.web
and graphql-js on one machine, when needed (LLP 0005).

The kit checks executable syntax verdicts, while the coordinate syntax gate
also checks the parsed form and names against the pinned coordinate vectors.
The language, parser and coordinate TLA+ references come from graphql-tla
(LLP 0012). The schema grammar and coordinate resolution capabilities remain
unclaimed until LLP 0007. The block-string readability counter-example in
Spec §2.10.4 is syntactically valid and is tested as a standalone value. The
Spec §2.9.2 inline-fragment example uses a nullable variable at a non-null
directive argument. The example suite checks its validation error first, then
adds a non-null default to test field inclusion.
