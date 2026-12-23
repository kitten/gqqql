# LLP 0006: Query parser

**Type:** Guide\
**Status:** Active\
**Systems:** QueryParser, AST, Printer, Visitor\
**Related:** LLP 0003, LLP 0004, LLP 0005, LLP 0012


## Scope

The [query parser](../packages/query-parser/src/index.ts) parses executable
documents (`parse`), values (`parseValue`, `parseConstValue`), types
(`parseType`) and coordinates (`parseSchemaCoordinate`) under Spec §2 and
Appendix C.
SDL uses the schema parser (LLP 0007). The fragment-argument entry enables
fragment variables and spread arguments in the ordinary readers for one
parse. Track actual use at those two sites and clear both flags on every
exit (LLP 0017). Documents that use the proposal carry no standard-grammar
admission bounds.
Leave standalone source length, name length and token count unrestricted
by default. Bounded calls that omit the name ceiling leave names unrestricted.
Apply the runner's configurable limits only on bounded entry (LLP 0018).
A limit error is terminal in either grammar.
Give the runner a plain document root even for trusted or unlimited inputs.
Keep the direct-execution sighting slot on standalone parses only,
including both fragment argument grammars and counted parses (LLP 0009).
Preserve packed admission bounds when the runner stamps the first parse
in place (LLP 0016).

## Design notes

The parser uses recursive descent over a module-local cursor. Parsing is
synchronous and invokes no application callbacks. Name scanning
reuses the terminating character when skipping ignored tokens. Compare each name
with its length ceiling after scanning or matching a complete keyword,
before advancing the cursor. Cursor
advance charges significant tokens. Delimiter consumption charges syntax
nesting before grammar descent (LLP 0018). Protect every recursive entry
with the [structural ceiling](../packages/ast/src/internal.ts) of 256 active
constructs, including standalone reads, trusted documents and shim counting.
Reject the first excess opener with `ParserLimitError`. Exercise the boundary,
extreme input, location and next parse in each grammar. Coordinates
use the name scanner without ignored-token skipping. Executable and SDL
lexers independently implement the same ignored-character, name, numeric,
Unicode-escape and block-string rules. The SDL specialization and its omitted
request-only machinery belong to LLP 0007. Neither parser depends on its sibling;
mixed documents are a shim compatibility concern.

AST nodes use numeric kinds, string names and shared empty lists (LLP 0003).
Missing optional subtrees use null. Share only the fixed named literals under LLP 0003. Numbers retain their spelling until
coercion. Syntax errors retain a UTF-16 source offset. Formatting computes
one-based line and Unicode-scalar column, with CRLF as one terminator.
The AST carries no source positions.
Count configured shim tokens and comments in the scanner. Exclude ignored
input and EOF from the public token count. Share the number scanner with
the shim lexer so malformed
numbers identify the offending suffix or missing digit on either side of
a token ceiling. Keep native packed admission bounds conservative by including the
terminal lookahead. Never replay literals to obtain diagnostics. The shim
maps supplied offsets to UTF-16 columns (LLP 0011).

The [visitor](../packages/visitor/src/index.ts) composes enter and leave
callbacks with independent Next, Skip and Break control. Returning void
continues traversal. The reused `info.path` is stable only during the callback.
Either callback may be omitted, including in `visitAll`. Use `visitorsOf`
to observe each member of a composed rule without losing that control. Folder hooks return
the same kind of node. An explicit hook returning `undefined` removes a list
element and retains the transformed node at the root or a singular edge.
Missing hooks always retain their nodes. Traverse and fold caller-supplied trees with explicit stacks.
The [printer](../packages/printer/src/index.ts) renders
both executable and type-system ASTs.

## Verification and completion

The pinned kit covers executable parsing and coordinate syntax. Report a
structural limit as rejection only for a nesting error at an opening delimiter.
Propagate stack overflows and unexpected errors as crashes. Published
examples, source tests, and parse/print round trips exercise the grammar
and error boundary (LLP 0004). The benchmark harness includes parser and
printer workloads (LLP 0013).
