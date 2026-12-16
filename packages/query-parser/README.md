# @gqqql/query-parser

`@gqqql/query-parser` parses [GraphQL operations and fragments](https://spec.graphql.org/September2026/#sec-Document), input values, type references and schema coordinates into native syntax trees.

## Implementation

You can list the operations in a file without loading a schema. The parser
uses recursive descent and reads the entire string synchronously. Stray
tokens after the last definition are a syntax error. For schema
definitions, use [`@gqqql/schema-parser`](https://github.com/kitten/gqqql/blob/main/packages/schema-parser/README.md).

Nodes omit source positions. If parsing fails, the error carries the offset
where the parser stopped. [LLP 0006](https://github.com/kitten/gqqql/blob/main/llp/0006-query-parser.guide.md)
describes the grammar and error handling.

## Quick start

```sh
pnpm add @gqqql/query-parser @gqqql/ast
```

In an ESM project on Node.js 24, save the example as `example.ts` and run
`pnpm exec node example.ts`.

The file contains two queries and a fragment. Only the queries have
operation names.

```ts
import { Kind } from '@gqqql/ast';
import { parse } from '@gqqql/query-parser';

const document = parse(`
  query Card { viewer { ...Profile } }
  fragment Profile on User { login avatarUrl }
  query Account { viewer { id } }
`);

for (const definition of document.definitions) {
  if (definition.kind === Kind.Operation) {
    console.log(definition.name ?? '(anonymous)');
  }
}
```

```text
Card
Account
```

If you're [building from source](https://github.com/kitten/gqqql/blob/main/README.md#building-from-source),
use `verification/example.ts` and run
`pnpm exec node verification/example.ts` from the repository root.

## Behavior

### Syntax and validation

Malformed input throws a syntax error record. Use `isSyntaxError` and
`formatError` from [`@gqqql/errors`](https://github.com/kitten/gqqql/blob/main/packages/errors/README.md)
to get a line and column. [Validation](https://github.com/kitten/gqqql/blob/main/packages/validation/README.md)
checks whether `viewer` exists on your schema.

### Nesting and request limits

The parser stops at the first opening delimiter beyond 256 nested constructs.
Standalone calls have no source length, name length or token limit. For
client requests, the [runner](https://github.com/kitten/gqqql/blob/main/llp/0018-runner-security.guide.md#parser)
can bound all three and set a lower nesting limit.

## API Reference

### `parse(source: string): Document`

Returns operations and fragments in source order. The document must contain
at least one definition. For fragment parameters and spread arguments, use
the parser from [`createGraphQL`](https://github.com/kitten/gqqql/blob/main/llp/0017-feature-profiles.guide.md#control-surface)
with `features.fragmentArguments` enabled.

### `parseValue(source: string): Value`

Reads one input expression, including references such as `{ id: $id }`.
The tree stores the variable name. Coercion looks up its value later.

### `parseConstValue(source: string): ConstValue`

Use this for a default value. A variable reference at any depth raises a
syntax error.

### `parseType(source: string): TypeRef`

Reads a reference such as `[ID!]!`. The outer node wraps the list, and the
inner non-null node wraps `ID`.

### `parseSchemaCoordinate(source: string): SchemaCoordinate`

Splits [coordinates](https://spec.graphql.org/September2026/#sec-Schema-Coordinates)
such as `Query.user(id:)` into their parts. Here `type` is `Query`, `member` is
`user` and `argument` is `id`. Whitespace and comments are syntax errors
even between tokens.

### `class ParserLimitError extends Error`

The constructor takes `(limit: keyof ScannerLimits, source: string, offset: number)`.
The error has the limit name in `limit`, a zero-based UTF-16 `offset` and
`extensions.code` set to `OPERATION_LIMIT_EXCEEDED`. The first read of
`locations` computes the line and column.

### `interface ParserLimits`

The runner uses these bounds when parsing a request. The standalone
functions above take only the source string.

| Setting | Purpose | Default |
| --- | --- | --- |
| `maxSourceCodeUnits: number` | Limit the whole source in UTF-16 code units | Required |
| `maxTokens: number` | Bound the number of significant tokens | Required |
| `maxNameCodeUnits?: number` | Limit each name in UTF-16 code units | Unlimited |
| `maxSyntaxNesting: number` | Bound simultaneously open constructs | Required, capped at 256 |

### `type ScannerLimits`

The scanner can also limit comments with `maxComments`. The default is
unlimited. Omitting `maxSyntaxNesting` leaves the structural ceiling in place.

```ts
import type { ParserLimits } from '@gqqql/query-parser';

type ScannerLimits = Omit<ParserLimits, 'maxSyntaxNesting'> & {
  readonly maxSyntaxNesting?: number;
  readonly maxComments?: number;
};
```
