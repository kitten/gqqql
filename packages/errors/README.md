# @gqqql/errors

`@gqqql/errors` formats native parse, validation and execution errors for the [`errors` array in a GraphQL response](https://spec.graphql.org/September2026/#sec-Errors).

## Implementation

On a syntax error, the parser records the source and offset. `syntaxLocation`
scans the source up to that offset when you request a line and column. Validation and
execution errors can carry a response path even when no location is available.

A resolver might throw a database error you need for debugging. The formatted
error keeps a private link to the cause so you can log it without including
the cause in the JSON response.
[LLP 0003](https://github.com/kitten/gqqql/blob/main/llp/0003-package-architecture.explainer.md#error-records)
describes the two record shapes.

## Quick start

```sh
pnpm add @gqqql/errors @gqqql/query-parser
```

In an ESM project on Node.js 24, save the example as `example.ts` and run
`pnpm exec node example.ts`.

The outer selection set in this query is missing a closing brace.

```ts
import { formatError, isSyntaxError } from '@gqqql/errors';
import { parse } from '@gqqql/query-parser';

try {
  parse('query Card {\n  viewer { id }\n');
} catch (error) {
  if (!isSyntaxError(error)) throw error;
  console.log(JSON.stringify({ errors: [formatError(error)] }));
}
```

```text
{"errors":[{"message":"Expected a name.","locations":[{"line":3,"column":1}]}]}
```

If you're [building from source](https://github.com/kitten/gqqql/blob/main/README.md#building-from-source),
use `verification/example.ts` and run
`pnpm exec node verification/example.ts` from the repository root.

## Behavior

### What reaches the client

`formatError` passes the message and extensions through. They can leak
private details even when the cause stays local. The [native runner](https://github.com/kitten/gqqql/blob/main/llp/0018-runner-security.guide.md#rejection-and-delivery)
masks unexpected errors by default. When you mark a resolver error safe,
its message and any authorized extensions can reach the client.

## API Reference

### `isSyntaxError(error: unknown): error is SyntaxErrorRecord`

Checks for `kind: 'syntax'`, a numeric offset and strings for the source
and message. A parser limit error won't pass this check.

### `syntaxError(source: string, offset: number, message: string): SyntaxErrorRecord`

Creates a record with the full source and a zero-based offset in UTF-16
code units. You can pass a JavaScript string index directly.

### `syntaxLocation({ source, offset }: Pick<SyntaxErrorRecord, 'source' | 'offset'>): SourceLocation`

Clamps the offset to the source bounds. Columns count Unicode code points,
so an emoji such as `🐈` occupies one column and two UTF-16 code units.
A CRLF pair counts as one line break.

### `formatError(error: ErrorRecord): ResponseError`

Returns a new response error. Explicit locations take precedence over
computed ones. A schema coordinate overrides any existing
`extensions.coordinate`.

### `responseErrorCause(error: ResponseError): unknown`

Returns the original cause or `undefined` if none was recorded. Use the
object returned by `formatError`. Copies and JSON round trips lose the link.

### `markSafeError<ErrorValue extends { readonly message: string; }>(error: ErrorValue, extensions?: ResponseError['extensions']): ErrorValue`

Returns the same object, even if it's frozen. In a resolver,
`throw markSafeError(new Error('Sign in.'), { code: 'SIGN_IN' })` exposes
the message and code through the runner. Supplied extensions replace the
error's own extensions. Omitting the argument authorizes its existing
extensions. The input must be an object with a string message or the
function throws `TypeError`.

### `interface ErrorRecord`

The path identifies a place in the response by field name or alias and
list index. A coordinate identifies the schema element. For a failed
`author: user` field on `Query`, the path can be `['author']` and the
coordinate `Query.user`.

```ts
import type { SourceLocation } from '@gqqql/errors';

interface ErrorRecord {
  readonly message: string;
  readonly locations?: readonly SourceLocation[];
  readonly path?: readonly (string | number)[];
  readonly coordinate?: string;
  readonly extensions?: Readonly<Record<string, unknown>>;
  readonly cause?: unknown;
}
```

### `interface SyntaxErrorRecord extends ErrorRecord`

In addition to the diagnostic, a syntax error stores `readonly kind: 'syntax'`,
`readonly source: string` and `readonly offset: number`.

### `interface SourceLocation`

Both `readonly line: number` and `readonly column: number` start at one.

### `interface ResponseError`

The shape of a single entry in the response's `errors` array.

```ts
import type { SourceLocation } from '@gqqql/errors';

interface ResponseError {
  readonly message: string;
  readonly locations?: readonly SourceLocation[];
  readonly path?: readonly (string | number)[];
  readonly extensions?: Readonly<Record<string, unknown>>;
}
```
