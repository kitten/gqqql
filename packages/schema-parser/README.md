# @gqqql/schema-parser

Parse GraphQL schema definition language (SDL) into a native syntax tree.
Pass that tree to `@gqqql/schema` to build and validate a schema.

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

Each function reads the entire input and throws a native syntax error record
for empty or malformed input. The tree preserves definition order and omits
source positions. Constant values can nest lists and objects up to 256 levels
deep. See [LLP 0007](https://github.com/kitten/gqqql/blob/main/llp/0007-schema.guide.md#sdl-parsing).

## API Reference

[Package entry point](https://github.com/kitten/gqqql/blob/main/packages/schema-parser/src/index.ts)

### `parseConstValue(source: string): ConstValue`

Parses one constant, such as a default value from an introspection result.
A variable reference anywhere in the value raises a syntax error.

### `parseSchema(source: string): SchemaDocument`

Parses SDL definitions. An `extend` declaration raises a syntax error.

### `parseSchemaExtension(source: string): SchemaDocument`

Parses extensions and new definitions together. Each extension has `extension: true`.
