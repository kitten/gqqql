# @gqqql/errors

Format errors from parsing, validation and execution for a GraphQL response.

```sh
pnpm add @gqqql/errors
```

```ts
import { formatError, syntaxError } from '@gqqql/errors';

const error = syntaxError('{', 1, 'Expected a field.');
console.log(formatError(error));
// { message: 'Expected a field.', locations: [{ line: 1, column: 2 }] }
```

## Implementation

A syntax error stores the source text and an offset. `formatError` computes
the line and column when you prepare the response. For validation and
execution errors, it includes any source locations supplied by the caller.

See [LLP 0003](https://github.com/kitten/gqqql/blob/main/llp/0003-package-architecture.explainer.md#error-records) for error records and
[LLP 0018](https://github.com/kitten/gqqql/blob/main/llp/0018-runner-security.guide.md) for error masking in the runner.

## API Reference

[Package entry point](https://github.com/kitten/gqqql/blob/main/packages/errors/src/index.ts)

### `formatError(error: ErrorRecord): ResponseError`

Returns a new response error. Explicit locations take precedence over computed
ones. A schema coordinate appears in `extensions.coordinate`. The original
`cause` stays out of the response and is available through `responseErrorCause`.

### `isSyntaxError(error: unknown): error is SyntaxErrorRecord`

Checks for `kind: 'syntax'`, a numeric offset, and strings for the source and message.

### `markSafeError<ErrorValue extends { readonly message: string; }>(error: ErrorValue, extensions?: Readonly<Record<string, unknown>>): ErrorValue`

Marks the error’s message as safe to show to the client and returns the same
object. The optional `extensions` replace the error’s own extensions in the
response. For example, `throw markSafeError(new Error('Sign in.'), { code: 'SIGN_IN' })`
exposes a message and a code. The function throws `TypeError` if the input
isn’t an object or its `message` isn’t a string.

### `responseErrorCause(error: ResponseError): unknown`

Returns the cause saved by `formatError`, or `undefined` if none was recorded.

### `syntaxError(source: string, offset: number, message: string): SyntaxErrorRecord`

Stores the source text, message and zero-based offset in UTF-16 code units.

### `syntaxLocation({ source, offset }: { readonly source: string; readonly offset: number }): SourceLocation`

Clamps the offset to the source bounds and returns a one-based line and column.
Columns count Unicode code points. A CRLF pair counts as one line break.

### `interface ErrorRecord`

Native diagnostic data before response formatting.

```ts
interface ErrorRecord {
    readonly message: string;
    readonly locations?: readonly SourceLocation[];
    readonly path?: readonly (string | number)[];
    readonly coordinate?: string;
    readonly extensions?: Readonly<Record<string, unknown>>;
    readonly cause?: unknown;
}
```

The `path` locates the error in the response using field aliases or names and
list indices. The `coordinate` identifies the affected schema element.

### `interface ResponseError`

An entry in the GraphQL response’s `errors` array.

```ts
interface ResponseError {
    readonly message: string;
    readonly locations?: readonly SourceLocation[];
    readonly path?: readonly (string | number)[];
    readonly extensions?: Readonly<Record<string, unknown>>;
}
```

### `interface SourceLocation`

A one-based line and column pair.

```ts
interface SourceLocation {
    readonly line: number;
    readonly column: number;
}
```

### `interface SyntaxErrorRecord`

A native error record with the source and a zero-based UTF-16 offset.

```ts
interface SyntaxErrorRecord extends ErrorRecord {
    readonly kind: 'syntax';
    readonly source: string;
    readonly offset: number;
}
```
