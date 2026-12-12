# @gqqql/printer

Print executable documents, SDL, values, type references, and schema coordinates from native AST nodes. Use it for readable GraphQL source rather than preserving original whitespace or comments.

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

The printer renders native numeric-kind records with deterministic indentation. String escaping and block-string printing preserve represented values. Original comments and formatting are not stored in the AST. Combined SDL/executable documents keep explicit operation syntax where shorthand would be ambiguous. See [LLP 0006](../../llp/0006-query-parser.guide.md#design-notes) and [LLP 0007](../../llp/0007-schema.guide.md#sdl-parsing).

## API Reference

All exports below are available from the package root. Entries marked internal
are exported for workspace integration and described here to show the complete surface.

### `print(node: Node): string`

```ts
declare function print(node: Node): string;
```

- `node`: Any native AST node.

Returns readable GraphQL source. It does not reproduce discarded whitespace or comments.
