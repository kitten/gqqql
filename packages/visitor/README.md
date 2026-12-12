# @gqqql/visitor

Traverse and transform native GraphQL AST nodes. Use visitors for inspection with independent traversal control, and folders for immutable structural edits.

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

Traversal follows AST child properties and array indices in order. `compose` shares a walk while preserving each visitor’s independent skip/break state. Folders run after children and copy only changed branches. See [LLP 0006](../../llp/0006-query-parser.guide.md#design-notes) and [LLP 0008](../../llp/0008-validation.guide.md#design-notes).

## API Reference

All exports below are available from the package root. Entries marked internal
are exported for workspace integration and described here to show the complete surface.

### `Break`

End the current visitor’s walk without visiting further nodes.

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

Traversal-control constants and their value union.

```ts
declare const VisitFlow: {
    readonly Next: 0;
    readonly Skip: 1;
    readonly Break: 2;
};
type VisitFlow = (typeof VisitFlow)[keyof typeof VisitFlow];
```

- `Next`: Continue traversal (`0`).
- `Skip`: Skip children and the current leave hook (`1`).
- `Break`: Stop the current visitor (`2`).

### `compose(...visitors: Visitor[]): Visitor`

```ts
declare function compose(...visitors: Visitor[]): Visitor;
```

- `visitors`: Visitors in callback order.

Returns a visitor recognized by `visit`. Nested compositions flatten, and each input visitor retains independent Skip/Break control.

### `fold<K extends Kind>(root: Node & { readonly kind: K; }, folder: Folder): NodeByKind[K]`

```ts
type NodeByKind = { [K in Kind]: Extract<Node, { kind: K }> };
declare function fold<K extends Kind>(root: Node & {
    readonly kind: K;
}, folder: Folder): NodeByKind[K];
```

- `root`: Native root node.
- `folder`: Optional postorder callback for each numeric node kind.

Returns the postorder-transformed root, retaining unchanged nodes and lists by identity. Replacement kinds match the input kind in the type signature.

### `visit(root: Node, visitor: Visitor): void`

```ts
declare function visit(root: Node, visitor: Visitor): void;
```

- `root`: Native root node.
- `visitor`: Ordinary or composed traversal callbacks.

Walks depth-first with enter/leave hooks and path information. `Skip` suppresses that visitor’s children and leave hook; `Break` ends only that visitor in a composition. Copy `info.path` if retaining it after a callback.

### `visitAll(node: Node, visitor: { enter(node: Node): void; leave(node: Node): void; }): void`

```ts
declare function visitAll(node: Node, visitor: {
    enter(node: Node): void;
    leave(node: Node): void;
}): void;
```

- `node`: Native root node.
- `visitor`: Required `enter` and `leave` callbacks; their return values do not control traversal.

Visits every node depth-first, calling enter before children and leave afterward. Callbacks return no traversal control and receive no path.

### `type Folder`

Optional per-kind postorder transforms. A callback returns the same-kind replacement or `undefined` to keep the node.

```ts
type NodeByKind = { [K in Kind]: Extract<Node, { kind: K }> };
type Folder = {
    [K in Kind]?: (node: NodeByKind[K]) => NodeByKind[K] | undefined;
};
```


### `interface VisitInfo`

A callback-local view of the path from the traversal root.

```ts
interface VisitInfo {
    readonly path: readonly (string | number)[];
}
```

- `path`: Response or traversal path of property names and indices.

`path` is reused as traversal advances; retain a copied array for later use.

### `interface Visitor`

Optional enter and leave callbacks returning traversal control.

```ts
interface Visitor {
    enter?(node: Node, info: VisitInfo): VisitFlow;
    leave?(node: Node, info: VisitInfo): VisitFlow;
}
```


- `enter(node, info)`: Invoked before children.
- `leave(node, info)`: Invoked after children unless skipped or broken.

Both callbacks return `Next`, `Skip`, or `Break`; only `Break` affects traversal from a leave hook.
