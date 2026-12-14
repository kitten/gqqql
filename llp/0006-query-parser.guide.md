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
SDL uses the schema parser (LLP 0007). The fragment-argument entry shares the
ordinary readers and retries them with fragment definitions and spreads
accepting arguments when the ordinary parser reports a syntax error at an
opening parenthesis (LLP 0017). Reset the retry mode on every exit; proposal
retries carry no standard-grammar admission bounds.
Standalone parser entry points are unbounded. The runner uses the same
grammar with source-length, token and syntax-nesting ceilings. A limit
error is terminal and cannot trigger the proposal retry (LLP 0018).
Give the runner a plain document root even for trusted or unlimited inputs.
Keep the direct-execution sighting slot on standalone parses only (LLP 0009).
Preserve packed admission bounds when the runner stamps the first parse
in place (LLP 0016).

## Design notes

The parser uses recursive descent over a module-local cursor. Parsing is
synchronous and invokes no application callbacks. Name and numeric scanning
reuse the terminating character when skipping ignored tokens. Cursor
advance charges significant tokens. Delimiter consumption charges syntax
nesting before grammar descent (LLP 0018). Coordinates
use the name scanner without ignored-token skipping. Executable and SDL
lexers independently implement the same ignored-character, name, numeric,
Unicode-escape and block-string rules. The SDL specialization and its omitted
request-only machinery belong to LLP 0007. Neither parser depends on its sibling;
mixed documents are a shim compatibility concern.

AST nodes use numeric kinds, string names and shared empty lists (LLP 0003).
Missing optional subtrees use null. Numbers retain their spelling until
coercion. Syntax errors retain a UTF-16 source offset. Formatting computes
one-based line and Unicode-scalar column, with CRLF as one terminator.
The AST carries no source positions.
Count configured shim tokens and comments in the scanner. Exclude ignored
input and EOF from the public token count. Reset counters on a grammar
retry. Share the number scanner with the shim lexer so malformed
numbers identify the offending suffix or missing digit on either side of
a token ceiling. Keep native packed admission bounds conservative by including the
terminal lookahead. Never replay literals to obtain diagnostics. The shim
maps supplied offsets to UTF-16 columns (LLP 0011).

The [visitor](../packages/visitor/src/index.ts) composes enter and leave
callbacks with independent Next, Skip and Break control. Use `visitorsOf`
to observe each member of a composed rule without losing that control. The folder handles
replacement nodes. The [printer](../packages/printer/src/index.ts) renders
both executable and type-system ASTs.

## Verification and completion

The pinned kit covers executable parsing and coordinate syntax. Published
examples, source tests, and parse/print round trips exercise the grammar
and error boundary (LLP 0004). The benchmark harness includes parser and
printer workloads (LLP 0013).
