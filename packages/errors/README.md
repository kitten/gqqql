# @gqqql/errors

Plain GraphQL diagnostic records and conversion to response errors. Use this package to format native parser, validation, and execution diagnostics.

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

[LLP 0003](https://github.com/kitten/gqqql/blob/main/llp/0003-package-architecture.explainer.md#error-records) defines error records. Syntax locations are derived when formatting; ordinary validation/execution diagnostics use coordinates when available. Formatting moves `coordinate` into `extensions.coordinate` and retains causes outside the wire object. [LLP 0018](https://github.com/kitten/gqqql/blob/main/llp/0018-runner-security.guide.md) describes runner masking and safe errors.

## API Reference

Exports come from the [package entrypoint](https://github.com/kitten/gqqql/blob/main/packages/errors/src/index.ts); internal helpers are marked below.

### `formatError(error: ErrorRecord): ResponseError`

- `error`: Native diagnostic record.

Returns a new response error. Explicit locations take precedence over derived syntax locations. Coordinates merge into `extensions.coordinate`; an own `cause` is retained in a private identity map rather than serialized.

### `hasResponseErrorCause(error: ResponseError): boolean`

- `error`: A response error produced by `formatError`.

Internal predicate distinguishing an absent cause from a stored `undefined` cause.

### `safeError(error: unknown): ResponseError | undefined`

Internal lookup for the message and extensions authorized for disclosure.

### `isSyntaxError(error: unknown): error is SyntaxErrorRecord`

Returns whether the value has syntax-error location fields and a string message.

### `markSafeError<ErrorValue extends { readonly message: string; }>(error: ErrorValue, extensions?: Readonly<Record<string, unknown>>): ErrorValue`

- `error`: An object with a string `message`.
- `extensions`: Optional metadata to expose in place of the error’s own extensions.

Returns the same object and marks its identity safe for runner error disclosure. Throws `TypeError` for an invalid error. For example, `throw markSafeError(new Error('Sign in.'), { code: 'SIGN_IN' })` exposes a message and a code without changing the error.

### `responseErrorCause(error: ResponseError): unknown`

- `error`: A response error produced by `formatError`.

Returns its retained cause, or `undefined` when no cause is stored.

### `syntaxError(source: string, offset: number, message: string): SyntaxErrorRecord`

- `offset`: Zero-based UTF-16 code-unit offset.
- `message`: Diagnostic text.

Returns a syntax-error record without computing line and column.

### `syntaxLocation({ source, offset }: SyntaxErrorRecord): SourceLocation`

- `source`, `offset`: Fields destructured from a syntax-error record.

Returns a one-based line and Unicode-scalar column; CRLF counts as one line terminator.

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

- `locations`: Explicit one-based source positions, when available.
- `coordinate`: Schema coordinate associated with the diagnostic.
- `extensions`: Additional structured error metadata.
- `cause`: Original thrown value, retained outside response serialization.

### `interface ResponseError`

The serializable GraphQL error shape. The original cause is accessible separately.

```ts
interface ResponseError {
    readonly message: string;
    readonly locations?: readonly SourceLocation[];
    readonly path?: readonly (string | number)[];
    readonly extensions?: Readonly<Record<string, unknown>>;
}
```

- `locations`: Explicit one-based source positions, when available.
- `extensions`: Additional structured error metadata.

### `interface SourceLocation`

A one-based line and column pair.

```ts
interface SourceLocation {
    readonly line: number;
    readonly column: number;
}
```

- `line`: One-based line number.
- `column`: One-based column number.

### `interface SyntaxErrorRecord`

A native error record with the source and a zero-based UTF-16 offset.

```ts
interface SyntaxErrorRecord extends ErrorRecord {
    readonly kind: 'syntax';
    readonly source: string;
    readonly offset: number;
}
```

- `kind`: The literal string `syntax`, identifying a parser syntax error.
- `offset`: Zero-based UTF-16 code-unit offset.
