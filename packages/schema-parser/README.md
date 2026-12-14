# @gqqql/schema-parser

Parse GraphQL SDL definitions, extensions and constant values into the native AST. Parsing does not build or validate a schema; `@gqqql/schema` provides those steps.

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

SDL parsing has its own lexical, constant-value, directive and type readers and depends only on AST and error records. Input is nonempty and consumed completely. ASTs retain definition order and contain no source positions. Syntax errors use native error records. Constant values may nest lists and objects up to 256 levels deep. See [LLP 0007](https://github.com/kitten/gqqql/blob/main/llp/0007-schema.guide.md#sdl-parsing).

## API Reference

Exports come from the [package entrypoint](https://github.com/kitten/gqqql/blob/main/packages/schema-parser/src/index.ts); internal helpers are marked below.

### `parseConstValue(source: string): ConstValue`

Reads a complete constant value, including introspection defaults. Variable
references, malformed literals and trailing input throw native syntax errors.

### `parseSchema(source: string): SchemaDocument`

- `source`: A nonempty type-system definition document.

Returns `SchemaDocument`; extensions or invalid syntax throw native syntax-error records. It does not perform schema validation.

### `parseSchemaExtension(source: string): SchemaDocument`

- `source`: A nonempty type-system extension document, which may also contain definitions.

Returns `SchemaDocument` with extension flags and source order preserved; invalid syntax throws native syntax-error records.
