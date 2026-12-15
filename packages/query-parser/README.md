# @gqqql/query-parser

Parse executable GraphQL documents, standalone values, type references, and schema coordinates into the native AST. SDL parsing lives in `@gqqql/schema-parser`.

```sh
pnpm add @gqqql/query-parser
```

```ts
import { parse, parseSchemaCoordinate } from '@gqqql/query-parser';

const document = parse('query Greeting { hello }');
const coordinate = parseSchemaCoordinate('Query.hello');
console.log(document.definitions.length, coordinate);
```

## Implementation

The synchronous recursive-descent parser shares a module-local lexical cursor and invokes no application callbacks. Nodes carry no positions; syntax failures throw native syntax-error records, whose source offset can be formatted through `@gqqql/errors`. All entries throw `ParserLimitError` above 256 active grammar constructs. Standalone calls have no default source or token budget. The runner may set tighter limits. See [LLP 0006](https://github.com/kitten/gqqql/blob/main/llp/0006-query-parser.guide.md), [LLP 0017](https://github.com/kitten/gqqql/blob/main/llp/0017-feature-profiles.guide.md), and [LLP 0018](https://github.com/kitten/gqqql/blob/main/llp/0018-runner-security.guide.md#parser).

## API Reference

Exports come from the [package entrypoint](https://github.com/kitten/gqqql/blob/main/packages/query-parser/src/index.ts); integration helpers are imported from `@gqqql/query-parser/internal`, separately from public phase functions.

### `class ParserLimitError extends Error`

```ts
declare class ParserLimitError extends Error {
    readonly extensions: {
        code: string;
    };
    readonly locations: SourceLocation[];
    readonly limit: keyof ScannerLimits;
    readonly offset: number;
    constructor(limit: keyof ScannerLimits, source: string, offset: number);
}
```

- `limit`: The exceeded `ParserLimits` key or the shim comment limit.
- `offset`: Zero-based UTF-16 code-unit diagnostic position.
- `extensions.code`: `OPERATION_LIMIT_EXCEEDED`.
- `locations`: One source location derived on first read.

Constructs an `Error` whose message names the exceeded limit.

### Shim scanner integration

Use `parseCounted` for a shim document with token or comment limits.
Use `parseStandalone` for a shim value, constant or type. Both internal
helpers enforce configured limits during parsing. A counted document
returns the significant token count alongside the native root. Use
`scanNumber(source, start)` for a single numeric token at an absolute offset.

### `parse(source: string): Document`

- `source`: A nonempty executable GraphQL document.

Returns a native executable `Document`; consumes the complete input and throws a native syntax-error record on invalid syntax.

### `parseBounded(source: string, limits: ParserLimits, fragmentArguments: boolean, trackBounds?: boolean): Document`

- `source`: Executable GraphQL source.
- `limits`: Source-length, token-count, name-length and syntax-nesting ceilings.
- `fragmentArguments`: Whether the parser accepts fragment variables and spread arguments.
- `trackBounds`: Whether to attach conservative admission bounds when eligible; defaults to `false`.

Internal bounded entry returning a document. Throws `ParserLimitError` when a ceiling is crossed.

### `parseConstValue(source: string): ConstValue`

- `source`: A complete GraphQL constant value.

Returns a variable-free `ConstValue`; invalid, variable-containing, or trailing input throws a syntax-error record.

### `parseSchemaCoordinate(source: string): SchemaCoordinate`

- `source`: A complete schema coordinate such as `Query.hello`.

Returns a discriminated coordinate record. Coordinate names are parsed without ignored-token skipping; invalid input throws a syntax-error record.

### `parseType(source: string): TypeRef`

- `source`: A complete named, list, or non-null type reference.

Returns a native `TypeRef`; invalid or trailing input throws a syntax-error record.

### `parseValue(source: string): Value`

- `source`: A complete GraphQL value, including variable references.

Returns a native `Value`; invalid or trailing input throws a syntax-error record.

### `parseWithFragmentArguments(source: string): Document`

- `source`: Executable source that may use fragment arguments.

Internal entry returning a native document. It accepts ordinary syntax, fragment variables and spread arguments in one pass.

### `type ScannerLimits`

The limit keys accepted by `ParserLimitError` include the parser limits and
`maxComments`. The scanner makes `maxSyntaxNesting` optional.

### `interface ParserLimits`

Ceilings for the bounded parser. `Infinity` disables an individual ceiling.

```ts
interface ParserLimits {
    readonly maxSourceCodeUnits: number;
    readonly maxTokens: number;
    readonly maxNameCodeUnits?: number;
    readonly maxSyntaxNesting: number;
}
```

- `maxSourceCodeUnits`: Maximum source length in UTF-16 code units.
- `maxTokens`: Maximum significant token count.
- `maxNameCodeUnits`: Maximum length of one Name token in UTF-16 code units. Omit for no limit.
- `maxSyntaxNesting`: Maximum simultaneously active syntax nesting. The bounded parser enforces a ceiling of 256 even for `Infinity`.
