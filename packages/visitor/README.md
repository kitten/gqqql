# @gqqql/visitor

Use `visit` to inspect a native GraphQL syntax tree and `fold` to transform it.
This visitor collects the field names in a query.

```sh
pnpm add @gqqql/visitor @gqqql/query-parser @gqqql/ast
```

```ts
import { Kind } from '@gqqql/ast';
import { parse } from '@gqqql/query-parser';
import { Next, visit } from '@gqqql/visitor';

const names: string[] = [];
visit(parse('{ hello }'), {
  enter(node) {
    if (node.kind === Kind.Field) names.push(node.name);
    return Next;
  },
});
console.log(names); // ['hello']
```

## Implementation

Visitors follow child properties and list indices in order. Several visitors
can share one traversal. A folder visits children before their parent and
copies only the branches that change.

See [LLP 0006](https://github.com/kitten/gqqql/blob/main/llp/0006-query-parser.guide.md#design-notes) and [LLP 0008](https://github.com/kitten/gqqql/blob/main/llp/0008-validation.guide.md#design-notes).

## API Reference

[Package entry point](https://github.com/kitten/gqqql/blob/main/packages/visitor/src/index.ts)

### `Break`

Stop the current visitor for the rest of the walk.

```ts
declare const Break: 2;
```

### `Next`

Continue to this node’s children and leave hook.

```ts
declare const Next: 0;
```

### `Skip`

Skip this node’s children and leave hook for the current visitor.

```ts
declare const Skip: 1;
```

### `VisitFlow`

The `VisitFlow` object holds the three control values. The type of the same name is their union.

```ts
declare const VisitFlow: {
    readonly Next: 0;
    readonly Skip: 1;
    readonly Break: 2;
};
type VisitFlow = (typeof VisitFlow)[keyof typeof VisitFlow];
```

### `compose(...visitors: Visitor[]): Visitor`

Combines visitors in callback order, flattening nested compositions.
A visitor can skip a subtree or stop without affecting the others.

### `visitorsOf(visitor: Visitor): readonly Visitor[]`

Returns the visitors in callback order. For a single visitor, the result is
a readonly list containing just that visitor.

### `fold<K extends Kind>(root: Node & { readonly kind: K; }, folder: Folder): NodeByKind[K]`

Runs the matching callback after visiting each node’s children. The returned
tree shares unchanged nodes and lists with the original.

### `visit(root: Node, visitor: Visitor): void`

Walks the tree depth first. Each callback receives the node and its path.

### `visitAll(node: Node, visitor: { enter?(node: Node): void; leave?(node: Node): void; }): void`

Visits every node depth first. The optional `enter` and `leave` callbacks
receive only the node. Their return values have no effect on traversal.

### `type Folder`

Each callback can return a replacement of the same kind. Returning `undefined`
removes a list element. At the root or a child outside a list, it keeps the
node with any changes to its children. Nodes without a callback also keep
those changes.

```ts
export type NodeByKind = { readonly [K in Kind]: Extract<Node, { kind: K }> };
type Folder = {
    [K in Kind]?: (node: NodeByKind[K]) => NodeByKind[K] | undefined;
};
```

### `interface VisitInfo`

The path from the root to the current node, in AST property names and array indices.

```ts
interface VisitInfo {
    readonly path: readonly (string | number)[];
}
```

`visit` reuses the path array. To save a path for later, copy it during the callback with `info.path.slice()`.

### `interface Visitor`

Both callbacks are optional. `enter` runs before the children and `leave` runs afterward.

```ts
interface Visitor {
    enter?(node: Node, info: VisitInfo): VisitFlow | void;
    leave?(node: Node, info: VisitInfo): VisitFlow | void;
}
```

Returning nothing continues the walk like `Next`. In `leave`, only `Break`
affects traversal.
