# @gqqql/schema-parser

`@gqqql/schema-parser` turns [GraphQL schema definition language (SDL)](https://spec.graphql.org/September2026/#sec-Type-System) into a native syntax tree.

## Implementation

When a schema spans several files, one file can extend a type declared in
another. You can parse each file independently and inspect the declarations
in source order. The parser marks extensions and leaves the work of resolving
names, merging fields and validating the result to
[`@gqqql/schema`](https://github.com/kitten/gqqql/blob/main/packages/schema/README.md).

The SDL parser handles constants and type references itself. Parsing a file
doesn't load the operation parser. See
[LLP 0007](https://github.com/kitten/gqqql/blob/main/llp/0007-schema.guide.md#sdl-parsing).

## Quick start

```sh
pnpm add @gqqql/schema-parser
```

In an ESM project on Node.js 24, save the example as `example.ts` and run
`pnpm exec node example.ts`.

Which types does the catalog module extend?

```ts
import { parseSchemaExtension } from '@gqqql/schema-parser';

const catalog = parseSchemaExtension(`
  type Book { title: String! }
  extend type Query { book(isbn: String!): Book }
`);

for (const definition of catalog.definitions) {
  if (definition.extension && 'name' in definition) {
    console.log(definition.name); // Query
  }
}
```

If you're [building from source](https://github.com/kitten/gqqql/blob/main/README.md#building-from-source),
use `verification/example.ts` and run
`pnpm exec node verification/example.ts` from the repository root.

## Behavior

### Syntax errors

Each function reads the entire string. Invalid input, including an empty string
or trailing tokens, throws a [syntax error record](https://github.com/kitten/gqqql/blob/main/packages/errors/README.md)
with the source and offset. Parsed nodes omit source positions.
Lists and objects in a constant can nest up to 256 levels. The next opening
bracket or brace raises a syntax error.

## API Reference

### `parseSchema(source: string): SchemaDocument`

Reads a string of SDL definitions. Use this entry point if an `extend` declaration
should count as a syntax error.

### `parseSchemaExtension(source: string): SchemaDocument`

Accepts both new definitions and extensions, even when the base type is
absent from the file. Each `extend` declaration has `extension: true`.

### `parseConstValue(source: string): ConstValue`

Reads one constant, such as the default value string in an introspection
result. A variable reference at any depth raises a syntax error.
