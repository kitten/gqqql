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
- Performance decided to scan consecutive ASCII spaces after a line break
  with a sticky regex. Other ignored tokens use the character scanner.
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
