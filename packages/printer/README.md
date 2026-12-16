# @gqqql/printer

Print a native AST as GraphQL source, from a single value or type reference to a complete query or schema.

```sh
pnpm add @gqqql/printer @gqqql/query-parser
```

```ts
import { print } from '@gqqql/printer';
import { parse } from '@gqqql/query-parser';

console.log(print(parse('{ hello }')));
// {
//   hello
// }
```

## Implementation

The printer applies consistent indentation and preserves string values
when escaping characters or formatting block strings. In documents that mix
schema definitions and operations, it prints the `query` keyword wherever
a bare selection set could look like part of a schema definition.

See [LLP 0006](https://github.com/kitten/gqqql/blob/main/llp/0006-query-parser.guide.md#design-notes) and [LLP 0007](https://github.com/kitten/gqqql/blob/main/llp/0007-schema.guide.md#sdl-parsing).

## API Reference

[Package entry point](https://github.com/kitten/gqqql/blob/main/packages/printer/src/index.ts)

### `print(node: Node): string`

Returns GraphQL source for any native node, including a schema coordinate.
The AST omits the original whitespace and comments.
