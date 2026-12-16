# @gqqql/visitor

`@gqqql/visitor` walks and transforms native syntax trees for [GraphQL documents](https://spec.graphql.org/September2026/#sec-Document).

## Implementation

If several checks need to inspect each field in a query, you can compose
their visitors and walk the tree once. Each check can skip a subtree or
finish early while the others continue. For edits, `fold` works from the
leaves up so a parent callback sees the changes to its children.

Each walk uses an explicit stack. The JavaScript call stack stays the
same depth as you descend through a nested query.
See [LLP 0006](https://github.com/kitten/gqqql/blob/main/llp/0006-query-parser.guide.md#design-notes).

## Quick start

```sh
pnpm add @gqqql/visitor @gqqql/ast @gqqql/printer @gqqql/query-parser
```

In an ESM project on Node.js 24, save the example as `example.ts` and run
`pnpm exec node example.ts`.

The query includes a local field that the server doesn't expose. Remove
it before sending the request.

```ts
import { Kind } from '@gqqql/ast';
import { print } from '@gqqql/printer';
import { parse } from '@gqqql/query-parser';
import { fold } from '@gqqql/visitor';

const card = parse('query Card { viewer { login isExpanded @client } }');
const serverQuery = fold(card, {
  [Kind.Field](field) {
    if (field.directives.some(directive => directive.name === 'client')) {
      return undefined;
    }
    return field;
  },
});

console.log(print(serverQuery));
```

```text
query Card {
  viewer {
    login
  }
}
```

If you're [building from source](https://github.com/kitten/gqqql/blob/main/README.md#building-from-source),
save this program as `packages/validation/visitor-example.ts`. The validation
workspace already depends on all four packages, and the filename keeps it
separate from the validation example. From the repository root, run
`pnpm exec node packages/validation/visitor-example.ts`.

## Behavior

### Removing a node

Returning `undefined` from a folder callback removes a list entry. At the
root or on a child outside a list, it keeps the node with its updated
children. A missing callback also keeps the node. If you remove the last
selection inside a field, the result contains an empty selection set.
Handle that case in the parent callback before printing the query.

### Saving a path

`visit` reuses one path array throughout the walk. If a diagnostic needs
the path later, copy it inside the callback with `info.path.slice()`.

## API Reference

### `visit(root: Node, visitor: Visitor): void`

Walks the tree depth first, in child property and list order. Each callback
receives the node and its current path.

### `interface Visitor`

The optional `enter` callback runs before the children and `leave` runs
afterward. Only `Break` affects traversal in `leave`.

```ts
import type { Node } from '@gqqql/ast';
import type { VisitFlow, VisitInfo } from '@gqqql/visitor';

interface Visitor {
  enter?(node: Node, info: VisitInfo): VisitFlow | void;
  leave?(node: Node, info: VisitInfo): VisitFlow | void;
}
```

### `interface VisitInfo`

`readonly path: readonly (string | number)[]` starts empty at the root.
For the first definition it contains `['definitions', 0]`.

### `const VisitFlow: { readonly Next: 0; readonly Skip: 1; readonly Break: 2; }`

The type `VisitFlow = (typeof VisitFlow)[keyof typeof VisitFlow]` is the
union of the three control values. You can also import each one directly.

### `const Next: 0`

Continue to this node's children and leave callback. Returning nothing has
the same effect.

### `const Skip: 1`

Skip the children and leave callback for this visitor on the current node.

### `const Break: 2`

Stop this visitor for the rest of the walk, including pending leave callbacks.

### `compose(...visitors: Visitor[]): Visitor`

Pass the result to `visit`. Callbacks run in argument order, with nested
compositions flattened. Each visitor keeps its own traversal state.

### `visitorsOf(visitor: Visitor): readonly Visitor[]`

Returns the flattened members in callback order. A single visitor gives
you a list containing just that visitor.

### `visitAll(node: Node, visitor: { enter?(node: Node): void; leave?(node: Node): void; }): void`

Use this for a complete depth-first walk without paths. Both callbacks
receive only the node. Their return values have no effect.

### `fold<K extends Kind>(root: Node & { readonly kind: K; }, folder: Folder): NodeByKind[K]`

Runs the matching callback after folding each node's children. The result
shares unchanged nodes and lists with the input.

### `type Folder`

Each numeric kind selects an optional callback. A replacement must have
the same kind as its input.

```ts
import type { Kind } from '@gqqql/ast';
import type { NodeByKind } from '@gqqql/visitor';

type Folder = {
  [K in Kind]?: (node: NodeByKind[K]) => NodeByKind[K] | undefined;
};
```

### `type NodeByKind = { readonly [K in Kind]: Extract<Node, { kind: K; }>; }`

Index the mapping with a tag to get the matching node type. For example,
`NodeByKind[typeof Kind.Field]` is `Field`.
