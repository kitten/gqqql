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

The synchronous recursive-descent parser shares a module-local lexical cursor and invokes no application callbacks. Nodes carry no positions; syntax failures throw native syntax-error records, whose source offset can be formatted through `@gqqql/errors`. Standalone entry points are unbounded; the runner uses the bounded internal entry. See [LLP 0006](../../llp/0006-query-parser.guide.md), [LLP 0017](../../llp/0017-feature-profiles.guide.md), and [LLP 0018](../../llp/0018-runner-security.guide.md#parser).

## API Reference

All exports below are available from the package root. Entries marked internal
are exported for workspace integration and described here to show the complete surface.

### `class ParserLimitError extends Error`

```ts
declare class ParserLimitError extends Error {
    readonly extensions: {
        code: string;
    };
    readonly locations: SourceLocation[];
    constructor(limit: keyof ParserLimits, source: string, offset: number);
}
```

- `limit`: The exceeded `ParserLimits` key.
- `source`: Original GraphQL source.
- `offset`: Zero-based UTF-16 code-unit diagnostic position.
- `extensions.code`: `OPERATION_LIMIT_EXCEEDED`.
- `locations`: One derived source location.

Constructs an `Error` whose message names the exceeded limit.

### `literalLocations(source: string, document: Document<ExecutableDefinition | TypeSystemDefinition>, fragmentArguments?: boolean): (literal: Value) => SourceLocation | undefined`

Internal export.

```ts
declare function literalLocations(source: string, document: Document<ExecutableDefinition | TypeSystemDefinition>, fragmentArguments?: boolean): (literal: Value) => SourceLocation | undefined;
```

- `source`: Original GraphQL source.
- `document`: The native document parsed from that source.
- `fragmentArguments`: Proposal-grammar switch; defaults to `false`.

Internal helper returning an identity-based literal locator. Source is replayed lazily; unmatched literals return `undefined`. Locations use one-based line and UTF-16 column offsets.

### `literalSpans(source: string, document: Document<ExecutableDefinition | TypeSystemDefinition>, fragmentArguments: boolean): (literal: Value) => LiteralSpan | undefined`

Internal export.

```ts
type LiteralSpan = readonly [start: number, next: number];
declare function literalSpans(source: string, document: Document<ExecutableDefinition | TypeSystemDefinition>, fragmentArguments: boolean): (literal: Value) => LiteralSpan | undefined;
```

- `source`: Original GraphQL source.
- `document`: The native document parsed from that source.
- `fragmentArguments`: Proposal-grammar switch used to replay the source.

Internal helper returning a lazy identity-based span lookup. A span is `[start, next]` in UTF-16 offsets, with `next` at the parser cursor after the literal; unmatched literals return `undefined`.

### `parse(source: string): Document`

```ts
declare function parse(source: string): Document;
```

- `source`: A nonempty executable GraphQL document.

Returns a native executable `Document`; consumes the complete input and throws a native syntax-error record on invalid syntax.

### `parseBounded(source: string, limits: ParserLimits, fragmentArguments: boolean, trackBounds?: boolean): Document`

Internal export.

```ts
declare function parseBounded(source: string, limits: ParserLimits, fragmentArguments: boolean, trackBounds?: boolean): Document;
```

- `source`: Executable GraphQL source.
- `limits`: Source-length, token-count and syntax-nesting ceilings.
- `fragmentArguments`: Whether proposal fallback is enabled.
- `trackBounds`: Whether to attach conservative admission bounds when eligible; defaults to `false`.

Internal bounded entry returning a document. Throws `ParserLimitError` when a ceiling is crossed; limit errors do not trigger proposal retry.

### `parseConstValue(source: string): ConstValue`

```ts
declare function parseConstValue(source: string): ConstValue;
```

- `source`: A complete GraphQL constant value.

Returns a variable-free `ConstValue`; invalid, variable-containing, or trailing input throws a syntax-error record.

### `parseSchemaCoordinate(source: string): SchemaCoordinate`

```ts
declare function parseSchemaCoordinate(source: string): SchemaCoordinate;
```

- `source`: A complete schema coordinate such as `Query.hello`.

Returns a discriminated coordinate record. Coordinate names are parsed without ignored-token skipping; invalid input throws a syntax-error record.

### `parseType(source: string): TypeRef`

```ts
declare function parseType(source: string): TypeRef;
```

- `source`: A complete named, list, or non-null type reference.

Returns a native `TypeRef`; invalid or trailing input throws a syntax-error record.

### `parseValue(source: string): Value`

```ts
declare function parseValue(source: string): Value;
```

- `source`: A complete GraphQL value, including variable references.

Returns a native `Value`; invalid or trailing input throws a syntax-error record.

### `parseWithFragmentArguments(source: string): Document`

Internal export.

```ts
declare function parseWithFragmentArguments(source: string): Document;
```

- `source`: Executable source that may use fragment arguments.

Internal entry returning a native document. It first tries ordinary syntax and retries the proposal grammar for the relevant opening-parenthesis syntax failure.

### `schemaGrammar`

Internal export.

```ts
declare const schemaGrammar: { parse<T>(source: string, read: () => T): T;
  parseWithFragmentArguments: <T>(source: string, read: () => T, readExperimental: () => T, limits?: ParserLimits, trackBounds?: boolean) => T;
  proposalGrammar: { readDocument: () => Document;
  readExecutableDefinition: (keyword: string, description: StringValue | null, startKeyword: number) => ExecutableDefinition;
  readShorthandOperation: () => Operation;
  };
  atEnd: () => boolean;
  consumePunctuator: () => void;
  eat: (code: number) => boolean;
  expect: (code: number) => void;
  fail: (expected: string, at?: number) => never;
  name: () => string;
  peek: () => number;
  position: () => number;
  readDescription: () => StringValue | null;
  readConstValue: () => ConstValue;
  readDirectives: { (constant: true): readonly Directive<ConstValue>[];
  (constant: boolean): readonly Directive[];
  };
  readType: () => TypeRef;
  readExecutableDefinition: (keyword: string, description: StringValue | null, startKeyword: number) => ExecutableDefinition;
  readShorthandOperation: () => Operation;
  };
```

- `parse`, `parseWithFragmentArguments`: Execute read callbacks in a shared parse session; the proposal form accepts a fallback reader and optional limits/bounds tracking.
- `proposalGrammar`: Proposal document/definition readers.
- `atEnd`, `peek`, `position`: Inspect the active lexical cursor.
- `eat`, `expect`, `consumePunctuator`, `name`, `fail`: Consume tokens or report syntax failures.
- `readDescription`, `readConstValue`, `readDirectives`, `readType`, `readExecutableDefinition`, `readShorthandOperation`: Shared grammar productions.

This internal object supplies the SDL parser; cursor operations refer to the active synchronous parse session.

### `interface ParserLimits`

Required ceilings for the bounded parser. `Infinity` disables an individual ceiling.

```ts
interface ParserLimits {
    readonly maxSourceCodeUnits: number;
    readonly maxTokens: number;
    readonly maxSyntaxNesting: number;
}
```

- `maxSourceCodeUnits`: Maximum source length in UTF-16 code units.
- `maxTokens`: Maximum significant token count.
- `maxSyntaxNesting`: Maximum simultaneously active syntax nesting.
