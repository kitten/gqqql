# @gqqql/schema-parser

Parse GraphQL SDL definitions, extensions, or mixed executable/type-system documents into the native AST. Parsing does not build or validate a schema; `@gqqql/schema` provides those steps.

```sh
pnpm add @gqqql/schema-parser
```

```ts
import { parseSchema, parseSchemaExtension } from '@gqqql/schema-parser';

const schema = parseSchema('type Query { hello: String }');
const extension = parseSchemaExtension('extend type Query { goodbye: String }');
console.log(schema.definitions.length, extension.definitions.length); // 1 1
```

## Implementation

SDL parsing reuses the query parser’s lexical, value, directive, and type productions. Input is nonempty and consumed completely. ASTs retain definition order and contain no source positions. Syntax errors use native error records. See [LLP 0007](../../llp/0007-schema.guide.md#sdl-parsing).

## API Reference

All exports below are available from the package root. Entries marked internal
are exported for workspace integration and described here to show the complete surface.

### `parseDocument(source: string): Document<ExecutableDefinition | TypeSystemDefinition>`

```ts
declare function parseDocument(source: string): Document<ExecutableDefinition | TypeSystemDefinition>;
```

- `source`: A nonempty combined executable/type-system document.

Returns definitions and extensions in source order in a native `Document`.

### `parseDocumentWithFragmentArguments(source: string): Document<ExecutableDefinition | TypeSystemDefinition>`

Internal export.

```ts
declare function parseDocumentWithFragmentArguments(source: string): Document<ExecutableDefinition | TypeSystemDefinition>;
```

- `source`: A combined document that may contain fragment-argument syntax.

Internal counterpart of `parseDocument` with proposal fallback enabled.

### `parseSchema(source: string): SchemaDocument`

```ts
declare function parseSchema(source: string): SchemaDocument;
```

- `source`: A nonempty type-system definition document.

Returns `SchemaDocument`; extensions or invalid syntax throw native syntax-error records. It does not perform schema validation.

### `parseSchemaExtension(source: string): SchemaDocument`

```ts
declare function parseSchemaExtension(source: string): SchemaDocument;
```

- `source`: A nonempty type-system extension document, which may also contain definitions.

Returns `SchemaDocument` with extension flags and source order preserved; invalid syntax throws native syntax-error records.
