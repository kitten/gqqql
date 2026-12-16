# @gqqql/printer

`@gqqql/printer` turns a native syntax tree into [GraphQL source text](https://spec.graphql.org/September2026/#sec-Language).

## Implementation

You can print a rewritten query for a request or a single type reference
for a diagnostic. The printer walks the nodes in order and indents nested
selections by two spaces. The tree omits comments and original spacing.

For [block strings](https://spec.graphql.org/September2026/#sec-String-Value),
GraphQL strips common indentation and trims leading and trailing blank
lines. The printer can switch to a quoted string with escapes to preserve
the value.
[LLP 0006](https://github.com/kitten/gqqql/blob/main/llp/0006-query-parser.guide.md#design-notes)
describes the trees the printer accepts.

## Quick start

```sh
pnpm add @gqqql/printer @gqqql/query-parser
```

In an ESM project on Node.js 24, save the example as `example.ts` and run
`pnpm exec node example.ts`.

A compact query is easier to inspect with each field on its own line.

```ts
import { print } from '@gqqql/printer';
import { parse } from '@gqqql/query-parser';

const card = parse('query Card{viewer{login avatar:avatarUrl}}');
console.log(print(card));
```

```text
query Card {
  viewer {
    login
    avatar: avatarUrl
  }
}
```

If you're [building from source](https://github.com/kitten/gqqql/blob/main/README.md#building-from-source),
use `verification/example.ts` and run
`pnpm exec node verification/example.ts` from the repository root.

## API Reference

### `print(node: Node): string`

Returns source for any [native node](https://github.com/kitten/gqqql/blob/main/packages/ast/README.md),
including schema definitions and coordinates. In a mixed document, if
`type Book` has no field block, the printer adds `query` before a bare
selection set so its braces don't become the field block. After
`type Book { title: String }`, the shorthand is unambiguous.
