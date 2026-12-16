import { Kind } from '@gqqql/ast';
import type { Node } from '@gqqql/ast';

/** Control values for continuing, skipping a subtree or stopping a visitor. */
export const VisitFlow = { Next: 0, Skip: 1, Break: 2 } as const;
export type VisitFlow = (typeof VisitFlow)[keyof typeof VisitFlow];
/** Continues traversal with the current visitor. */
export const Next = VisitFlow.Next;
/** Skips the current node's descendants and leave callback for this visitor. */
export const Skip = VisitFlow.Skip;
/** Stops this visitor for the rest of the traversal. */
export const Break = VisitFlow.Break;

/** The path of AST property names and array indices to the current node. */
export interface VisitInfo {
  // @ref LLP 0006#design-notes
  readonly path: readonly (string | number)[];
}

/** Optional enter and leave callbacks that control traversal of an AST. */
export interface Visitor {
  enter?(node: Node, info: VisitInfo): VisitFlow | void;
  leave?(node: Node, info: VisitInfo): VisitFlow | void;
}

/** Maps each numeric node kind to its corresponding AST node type. */
export type NodeByKind = { readonly [K in Kind]: Extract<Node, { kind: K }> };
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
  // NOTE(@kitten): Keep named loads for common edges without duplicating traversal order.
  const fields = node as unknown as Record<string, Node | readonly Node[] | null>;
  switch (key) {
    case 'arguments':
      return fields.arguments;
    case 'directives':
      return fields.directives;
    case 'selectionSet':
      return fields.selectionSet;
    case 'selections':
      return fields.selections;
    case 'type':
      return fields.type;
    case 'value':
      return fields.value;
    case 'items':
      return fields.items;
    case 'fields':
      return fields.fields;
    case 'description':
      return fields.description;
    case 'defaultValue':
      return fields.defaultValue;
    default:
      return fields[key];
  }
}

function isList(child: Node | readonly Node[]): child is readonly Node[] {
  return Array.isArray(child);
}

/** Walks every node depth first with optional enter and leave callbacks. */
export function visitAll(
  node: Node,
  visitor: { enter?(node: Node): void; leave?(node: Node): void },
): void {
  const stack: { node: Node; key: number; list?: readonly Node[]; index: number }[] = [];
  let depth = 0;
  descend: for (;;) {
    visitor.enter?.(node);
    let key = 0;
    for (;;) {
      const keys = children[node.kind];
      while (key < keys.length) {
        const child = childAt(node, keys[key++]);
        if (child === null) continue;

        const list = isList(child) ? child : undefined;
        if (list && !list.length) continue;

        const frame = stack[depth++];
        if (frame) {
          frame.node = node;
          frame.key = key;
          frame.list = list;
          frame.index = 0;
        } else stack.push({ node, key, list, index: 0 });
        node = list ? list[0] : (child as Node);
        continue descend;
      }

      visitor.leave?.(node);
      if (!depth) return;

      const frame = stack[depth - 1];
      if (frame.list && ++frame.index < frame.list.length) {
        node = frame.list[frame.index];
        continue descend;
      }
      depth--;
      node = frame.node;
      key = frame.key;
    }
  }
}

const compositions = new WeakMap<Visitor, readonly Visitor[]>();

/** Returns a flat list of visitors in callback order. */
export function visitorsOf(visitor: Visitor): readonly Visitor[] {
  return compositions.get(visitor) ?? [visitor];
}

/** Combines visitors in one traversal. Each can skip a subtree or stop independently. */
export function compose(...visitors: Visitor[]): Visitor {
  const composed: Visitor = {};
  compositions.set(composed, visitors.flatMap(visitorsOf));
  return composed;
}

interface VisitorLink {
  next: ActiveVisitor | null;
}

interface ActiveVisitor extends VisitorLink {
  readonly visitor: Visitor;
  readonly index: number;
}

/** Walks an AST depth first, passing the current path to the visitor. */
export function visit(root: Node, visitor: Visitor): void {
  const visitors = visitorsOf(visitor);
  const active: VisitorLink = { next: null };
  for (let i = visitors.length - 1; i >= 0; i--) {
    active.next = { visitor: visitors[i], index: i, next: active.next };
  }

  const path: (string | number)[] = [];
  const info: VisitInfo = { path };

  const stack: {
    node: Node;
    key: number;
    list?: readonly Node[];
    index: number;
    skipped: ActiveVisitor | null;
  }[] = [];
  let depth = 0;
  function enter(node: Node) {
    let previous = active;
    let skipped: ActiveVisitor | null = null;
    let lastSkipped: ActiveVisitor | null = null;
    for (let current = active.next; current; current = previous.next) {
      const flow = current.visitor.enter?.(node, info);
      if (flow === Break) {
        previous.next = current.next;
      } else if (flow === Skip) {
        previous.next = current.next;
        current.next = null;
        if (lastSkipped) lastSkipped.next = current;
        else skipped = current;
        lastSkipped = current;
      } else {
        previous = current;
      }
    }

    const frame = stack[depth++];
    if (frame) {
      frame.node = node;
      frame.key = 0;
      frame.skipped = skipped;
    } else stack.push({ node, key: 0, index: 0, list: undefined, skipped });
  }

  if (active.next) enter(root);
  while (depth) {
    const frame = stack[depth - 1];
    const { node } = frame;
    const keys = children[node.kind];
    if (frame.list) {
      path.pop();
      if (active.next && frame.index < frame.list.length) {
        path.push(frame.index);
        enter(frame.list[frame.index++]);
        continue;
      }
      frame.list = undefined;
      path.pop();
    }
    if (active.next && frame.key < keys.length) {
      const key = keys[frame.key++];
      const child = childAt(node, key);
      if (child === null) continue;
      if (isList(child)) {
        if (!child.length) continue;
        frame.list = child;
        frame.index = 1;
        path.push(key, 0);
        enter(child[0]);
      } else {
        path.push(key);
        enter(child);
      }
      continue;
    }

    let skipped = frame.skipped;
    let previous = active;
    for (let current = active.next; current; current = previous.next) {
      if (current.visitor.leave?.(node, info) === Break) {
        previous.next = current.next;
      } else {
        previous = current;
      }
    }

    previous = active;
    while (skipped) {
      while (previous.next && previous.next.index < skipped.index) previous = previous.next;
      const next = skipped.next;
      skipped.next = previous.next;
      previous.next = skipped;
      previous = skipped;
      skipped = next;
    }

    depth--;
    if (depth && !stack[depth - 1].list) path.pop();
  }
}

/** Callbacks by node kind that replace nodes or remove list entries. */
export type Folder = {
  [K in Kind]?: (node: NodeByKind[K]) => NodeByKind[K] | undefined;
};

/** Transforms an AST from the leaves up, sharing unchanged subtrees. */
export function fold<K extends Kind>(
  root: Node & { readonly kind: K },
  folder: Folder,
): NodeByKind[K];
export function fold(root: Node, folder: Folder): Node {
  type Frame = {
    node: Node;
    key: number;
    copy?: Node;
    list?: readonly Node[];
    items?: Node[];
    index: number;
  };
  const stack: Frame[] = [];
  let depth = 0;
  function enter(node: Node) {
    const frame = stack[depth++];
    if (frame) {
      frame.node = node;
      frame.key = 0;
      frame.copy = undefined;
    } else {
      stack.push({ node, key: 0, index: 0, copy: undefined, list: undefined, items: undefined });
    }
  }
  enter(root);
  for (;;) {
    const frame = stack[depth - 1];
    const keys = children[frame.node.kind];
    if (frame.key < keys.length) {
      const child = childAt(frame.node, keys[frame.key++]);
      if (child === null) continue;
      if (isList(child)) {
        if (!child.length) continue;
        frame.list = child;
        frame.index = 0;
        enter(child[0]);
      } else enter(child);
      continue;
    }
    const result = frame.copy ?? frame.node;
    const hook = folder[result.kind] as ((node: Node) => Node | undefined) | undefined;
    const replacement = hook ? hook(result) : result;
    if (!--depth) return replacement ?? result;

    const parent = stack[depth - 1];
    const key = children[parent.node.kind][parent.key - 1];
    if (parent.list) {
      if (!parent.items && replacement !== frame.node) {
        parent.items = parent.list.slice(0, parent.index);
      }
      if (parent.items && replacement !== undefined) parent.items.push(replacement);
      if (++parent.index < parent.list.length) {
        enter(parent.list[parent.index]);
        continue;
      }
      if (parent.items) {
        Object.assign((parent.copy ??= { ...parent.node }), { [key]: parent.items });
      }
      parent.list = parent.items = undefined;
    } else {
      const child = replacement ?? result;
      if (child !== frame.node) {
        Object.assign((parent.copy ??= { ...parent.node }), { [key]: child });
      }
    }
  }
}
