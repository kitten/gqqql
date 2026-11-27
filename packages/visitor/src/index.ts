import { Kind } from '@gqqql/ast';
import type { Node } from '@gqqql/ast';

export const VisitFlow = { Next: 0, Skip: 1, Break: 2 } as const;
export type VisitFlow = (typeof VisitFlow)[keyof typeof VisitFlow];
export const { Next, Skip, Break } = VisitFlow;

export interface VisitInfo {
  /** Property names and list indices from the root. Copy this path to retain it. */
  readonly path: readonly (string | number)[];
}

export interface Visitor {
  /** Skip bypasses descendants and leave. Break ends this visitor's walk. */
  enter?(node: Node, info: VisitInfo): VisitFlow;
  /** Break ends this visitor's walk. Skip has no effect on leave. */
  leave?(node: Node, info: VisitInfo): VisitFlow;
}

type NodeByKind = { [K in Kind]: Extract<Node, { kind: K }> };
type ChildKey<N> = {
  [K in keyof N]-?: N[K] extends Node | readonly Node[] | null ? K : never;
}[keyof N];

const children: { [K in Kind]: readonly ChildKey<NodeByKind[K]>[] } = {
  [Kind.Document]: ['definitions'],
  [Kind.Operation]: ['description', 'variables', 'directives', 'selectionSet'],
  [Kind.Fragment]: ['description', 'variables', 'directives', 'selectionSet'],
  [Kind.VariableDefinition]: ['description', 'type', 'defaultValue', 'directives'],
  [Kind.SelectionSet]: ['selections'],
  [Kind.Field]: ['arguments', 'directives', 'selectionSet'],
  [Kind.FragmentSpread]: ['arguments', 'directives'],
  [Kind.InlineFragment]: ['directives', 'selectionSet'],
  [Kind.Argument]: ['value'],
  [Kind.Directive]: ['arguments'],
  [Kind.Variable]: [],
  [Kind.Int]: [],
  [Kind.Float]: [],
  [Kind.String]: [],
  [Kind.Boolean]: [],
  [Kind.Null]: [],
  [Kind.Enum]: [],
  [Kind.List]: ['items'],
  [Kind.Object]: ['fields'],
  [Kind.ObjectField]: ['value'],
  [Kind.NamedType]: [],
  [Kind.ListType]: ['type'],
  [Kind.NonNullType]: ['type'],
  [Kind.TypeCoordinate]: [],
  [Kind.MemberCoordinate]: [],
  [Kind.ArgumentCoordinate]: [],
  [Kind.DirectiveCoordinate]: [],
  [Kind.DirectiveArgumentCoordinate]: [],
  [Kind.SchemaDocument]: ['definitions'],
  [Kind.Schema]: ['description', 'directives', 'operations'],
  [Kind.RootOperation]: [],
  [Kind.ScalarType]: ['description', 'directives'],
  [Kind.ObjectType]: ['description', 'directives', 'fields'],
  [Kind.InterfaceType]: ['description', 'directives', 'fields'],
  [Kind.UnionType]: ['description', 'directives'],
  [Kind.EnumType]: ['description', 'directives', 'values'],
  [Kind.InputObjectType]: ['description', 'directives', 'fields'],
  [Kind.FieldDefinition]: ['description', 'arguments', 'type', 'directives'],
  [Kind.InputValueDefinition]: ['description', 'type', 'defaultValue', 'directives'],
  [Kind.EnumValueDefinition]: ['description', 'directives'],
  [Kind.DirectiveDefinition]: ['description', 'arguments', 'directives'],
};

function childAt(node: Node, key: string): Node | readonly Node[] | null {
  return (node as unknown as Record<string, Node | readonly Node[] | null>)[key];
}

function isList(child: Node | readonly Node[]): child is readonly Node[] {
  return Array.isArray(child);
}

const compositions = new WeakMap<Visitor, readonly Visitor[]>();

/** Run the visitors in order on each node of a shared traversal. */
export function compose(...visitors: Visitor[]): Visitor {
  const composed: Visitor = {};
  compositions.set(composed, visitors.flatMap(visitor => compositions.get(visitor) ?? [visitor]));
  return composed;
}

export function visit(root: Node, visitor: Visitor): void {
  // @ref LLP 0006#design-notes
  const visitors = compositions.get(visitor) ?? [visitor];
  const suspended = visitors.map(() => 0);
  let remaining = visitors.length;
  const path: (string | number)[] = [];
  const info: VisitInfo = { path };

  function walk(node: Node, depth: number): void {
    let descend = false;
    for (let i = 0; i < visitors.length; i++) {
      if (suspended[i] !== 0) continue;
      const flow = visitors[i].enter?.(node, info);
      if (flow === Break) {
        suspended[i] = -1;
        remaining--;
      } else if (flow === Skip) {
        suspended[i] = depth;
      } else {
        descend = true;
      }
    }

    if (descend) {
      for (const key of children[node.kind]) {
        const child = childAt(node, key);
        if (child === null) continue;
        path.push(key);
        if (isList(child)) {
          for (let i = 0; i < child.length && remaining; i++) {
            path.push(i);
            walk(child[i], depth + 1);
            path.pop();
          }
        } else {
          walk(child, depth + 1);
        }
        path.pop();
        if (!remaining) return;
      }
    }

    for (let i = 0; i < visitors.length; i++) {
      if (suspended[i] === depth) {
        suspended[i] = 0;
      } else if (suspended[i] === 0 && visitors[i].leave?.(node, info) === Break) {
        suspended[i] = -1;
        remaining--;
      }
    }
  }

  if (remaining) walk(root, 1);
}

/** Bottom-up hooks. Returning undefined keeps the node with its folded children. */
export type Folder = {
  [K in Kind]?: (node: NodeByKind[K]) => NodeByKind[K] | undefined;
};

/** Rebuild the changed branches and share the rest of the tree. */
export function fold<K extends Kind>(root: Node & { readonly kind: K }, folder: Folder): NodeByKind[K];
export function fold(root: Node, folder: Folder): Node {
  function transform(node: Node): Node {
    let copy: Node | undefined;
    for (const key of children[node.kind]) {
      const child = childAt(node, key);
      if (child === null) continue;
      const replacement = isList(child) ? transformList(child) : transform(child);
      if (replacement !== child) {
        copy ??= { ...node };
        Object.assign(copy, { [key]: replacement });
      }
    }

    const result = copy ?? node;
    // Dispatch by the same kind used to index the hook.
    const hook = folder[result.kind] as ((node: Node) => Node | undefined) | undefined;
    return hook?.(result) ?? result;
  }

  function transformList(list: readonly Node[]): readonly Node[] {
    let copy: Node[] | undefined;
    for (let i = 0; i < list.length; i++) {
      const replacement = transform(list[i]);
      if (replacement !== list[i]) copy ??= list.slice();
      if (copy) copy[i] = replacement;
    }
    return copy ?? list;
  }

  return transform(root);
}
