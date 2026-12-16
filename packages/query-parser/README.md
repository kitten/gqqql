# @gqqql/query-parser

Parse GraphQL operations and fragments into a native syntax tree. You can
also parse a single value, type reference or schema coordinate. For schema
definitions, use `@gqqql/schema-parser`.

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

The parser reads the entire input synchronously. Invalid syntax or trailing
tokens raise a native syntax error record. Nodes carry no source positions,
but the error includes an offset. `formatError` from `@gqqql/errors` converts
it to a line and column.

Nesting more than 256 constructs raises `ParserLimitError`. Standalone calls
impose no source length or token limit. The runner can set tighter limits.

See [LLP 0006](https://github.com/kitten/gqqql/blob/main/llp/0006-query-parser.guide.md), [LLP 0017](https://github.com/kitten/gqqql/blob/main/llp/0017-feature-profiles.guide.md), and [LLP 0018](https://github.com/kitten/gqqql/blob/main/llp/0018-runner-security.guide.md#parser).

## API Reference

[Package entry point](https://github.com/kitten/gqqql/blob/main/packages/query-parser/src/index.ts)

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

The error message names the limit. The `limit` property holds the matching
`ScannerLimits` key and `extensions.code` is `OPERATION_LIMIT_EXCEEDED`.
The offset counts UTF-16 code units from zero. Reading `locations` for the
first time computes the corresponding source location.

### `parse(source: string): Document`

Parses a nonempty document of operations and fragments.

### `parseConstValue(source: string): ConstValue`

Parses one constant. A variable reference anywhere in the value raises a syntax error.

### `parseSchemaCoordinate(source: string): SchemaCoordinate`

Parses a coordinate such as `Query.hello` or `Query.user(id:)`. A coordinate
contains no whitespace or comments, even around punctuation.

### `parseType(source: string): TypeRef`

Parses a type reference such as `String` or `[ID!]!`.

### `parseValue(source: string): Value`

Parses one input value, which can include variable references.

### `type ScannerLimits`

Extends `ParserLimits` with an optional `maxComments` and makes `maxSyntaxNesting` optional.

### `interface ParserLimits`

Limits for bounded parsing in the runner.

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
- `maxSyntaxNesting`: Maximum number of nested constructs.

`Infinity` disables a configured limit. The parser still caps nesting at 256.
