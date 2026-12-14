import { Kind } from '@gqqql/ast';
import type { Node } from '@gqqql/ast';

export const VisitFlow = { Next: 0, Skip: 1, Break: 2 } as const;
export type VisitFlow = (typeof VisitFlow)[keyof typeof VisitFlow];
export const { Next, Skip, Break } = VisitFlow;

export interface VisitInfo {
  readonly path: readonly (string | number)[];
}

export interface Visitor {
  enter?(node: Node, info: VisitInfo): VisitFlow;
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

interface FullVisitor {
  enter(node: Node): void;
  leave(node: Node): void;
}

function visitNodes(nodes: readonly Node[], visitor: FullVisitor) {
  for (let i = 0; i < nodes.length; i++) visitAll(nodes[i], visitor);
}

export function visitAll(node: Node, visitor: FullVisitor): void {
  visitor.enter(node);
  switch (node.kind) {
    case Kind.Document:
      visitNodes(node.definitions, visitor);
      break;
    case Kind.Operation:
    case Kind.Fragment:
      if (node.description) visitAll(node.description, visitor);
      visitNodes(node.variables, visitor);
      visitNodes(node.directives, visitor);
      visitAll(node.selectionSet, visitor);
      break;
    case Kind.VariableDefinition:
      if (node.description) visitAll(node.description, visitor);
      visitAll(node.type, visitor);
      if (node.defaultValue) visitAll(node.defaultValue, visitor);
      visitNodes(node.directives, visitor);
      break;
    case Kind.SelectionSet:
      visitNodes(node.selections, visitor);
      break;
    case Kind.Field:
      visitNodes(node.arguments, visitor);
      visitNodes(node.directives, visitor);
      if (node.selectionSet) visitAll(node.selectionSet, visitor);
      break;
    case Kind.InlineFragment:
      visitNodes(node.directives, visitor);
      visitAll(node.selectionSet, visitor);
      break;
    case Kind.FragmentSpread:
      visitNodes(node.arguments, visitor);
      visitNodes(node.directives, visitor);
      break;
    case Kind.Directive:
      visitNodes(node.arguments, visitor);
      break;
    case Kind.Argument:
    case Kind.ObjectField:
      visitAll(node.value, visitor);
      break;
    case Kind.List:
      visitNodes(node.items, visitor);
      break;
    case Kind.Object:
      visitNodes(node.fields, visitor);
      break;
    case Kind.ListType:
    case Kind.NonNullType:
      visitAll(node.type, visitor);
      break;
    case Kind.Variable:
    case Kind.Int:
    case Kind.Float:
    case Kind.String:
    case Kind.Boolean:
    case Kind.Null:
    case Kind.Enum:
    case Kind.NamedType:
      break;
    default:
      for (const key of children[node.kind]) {
        const child = childAt(node, key);
        if (child === null) continue;
        if (isList(child)) visitNodes(child, visitor);
        else visitAll(child, visitor);
      }
  }
  visitor.leave(node);
}

const compositions = new WeakMap<Visitor, readonly Visitor[]>();

export function visitorsOf(visitor: Visitor): readonly Visitor[] {
  return compositions.get(visitor) ?? [visitor];
}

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

function visitSingle(root: Node, visitor: Visitor): void {
  const path: (string | number)[] = [];
  const info: VisitInfo = { path };

  function walk(node: Node): boolean {
    const flow = visitor.enter?.(node, info);
    if (flow === Break) return false;
    if (flow === Skip) return true;

    for (const key of children[node.kind]) {
      const child = childAt(node, key);
      if (child === null) continue;
      path.push(key);
      if (isList(child)) {
        for (let i = 0; i < child.length; i++) {
          path.push(i);
          const more = walk(child[i]);
          path.pop();
          if (!more) {
            path.pop();
            return false;
          }
        }
      } else if (!walk(child)) {
        path.pop();
        return false;
      }
      path.pop();
    }
    return visitor.leave?.(node, info) !== Break;
  }

  walk(root);
}

export function visit(root: Node, visitor: Visitor): void {
  // @ref LLP 0006#design-notes
  const visitors = compositions.get(visitor);
  if (!visitors || visitors.length === 1) {
    visitSingle(root, visitors?.[0] ?? visitor);
    return;
  }
  const active: VisitorLink = { next: null };
  for (let i = visitors.length - 1; i >= 0; i--) {
    active.next = { visitor: visitors[i], index: i, next: active.next };
  }
  const path: (string | number)[] = [];
  const info: VisitInfo = { path };

  function walk(node: Node): void {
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

    if (active.next) {
      for (const key of children[node.kind]) {
        const child = childAt(node, key);
        if (child === null) continue;
        path.push(key);
        if (isList(child)) {
          for (let i = 0; active.next && i < child.length; i++) {
            path.push(i);
            walk(child[i]);
            path.pop();
          }
        } else {
          walk(child);
        }
        path.pop();
        if (!active.next) break;
      }
    }

    previous = active;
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
  }

  if (active.next) walk(root);
}

export type Folder = {
  [K in Kind]?: (node: NodeByKind[K]) => NodeByKind[K] | undefined;
};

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
