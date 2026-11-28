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
const enum ChildShape { Node, Nullable, List }

type Child<N> = {
  [K in keyof N]-?: N[K] extends readonly Node[] ? readonly [K, ChildShape.List] :
    N[K] extends Node ? readonly [K, ChildShape.Node] :
    N[K] extends Node | null ? readonly [K, ChildShape.Nullable] : never;
}[keyof N];

const children: { [K in Kind]: readonly Child<NodeByKind[K]>[] } = {
  [Kind.Document]: [['definitions', ChildShape.List]],
  [Kind.Operation]: [['description', ChildShape.Nullable], ['variables', ChildShape.List], ['directives', ChildShape.List], ['selectionSet', ChildShape.Node]],
  [Kind.Fragment]: [['description', ChildShape.Nullable], ['variables', ChildShape.List], ['directives', ChildShape.List], ['selectionSet', ChildShape.Node]],
  [Kind.VariableDefinition]: [['description', ChildShape.Nullable], ['type', ChildShape.Node], ['defaultValue', ChildShape.Nullable], ['directives', ChildShape.List]],
  [Kind.SelectionSet]: [['selections', ChildShape.List]],
  [Kind.Field]: [['arguments', ChildShape.List], ['directives', ChildShape.List], ['selectionSet', ChildShape.Nullable]],
  [Kind.FragmentSpread]: [['arguments', ChildShape.List], ['directives', ChildShape.List]],
  [Kind.InlineFragment]: [['directives', ChildShape.List], ['selectionSet', ChildShape.Node]],
  [Kind.Argument]: [['value', ChildShape.Node]],
  [Kind.Directive]: [['arguments', ChildShape.List]],
  [Kind.Variable]: [],
  [Kind.Int]: [],
  [Kind.Float]: [],
  [Kind.String]: [],
  [Kind.Boolean]: [],
  [Kind.Null]: [],
  [Kind.Enum]: [],
  [Kind.List]: [['items', ChildShape.List]],
  [Kind.Object]: [['fields', ChildShape.List]],
  [Kind.ObjectField]: [['value', ChildShape.Node]],
  [Kind.NamedType]: [],
  [Kind.ListType]: [['type', ChildShape.Node]],
  [Kind.NonNullType]: [['type', ChildShape.Node]],
  [Kind.TypeCoordinate]: [],
  [Kind.MemberCoordinate]: [],
  [Kind.ArgumentCoordinate]: [],
  [Kind.DirectiveCoordinate]: [],
  [Kind.DirectiveArgumentCoordinate]: [],
  [Kind.SchemaDocument]: [['definitions', ChildShape.List]],
  [Kind.Schema]: [['description', ChildShape.Nullable], ['directives', ChildShape.List], ['operations', ChildShape.List]],
  [Kind.RootOperation]: [],
  [Kind.ScalarType]: [['description', ChildShape.Nullable], ['directives', ChildShape.List]],
  [Kind.ObjectType]: [['description', ChildShape.Nullable], ['directives', ChildShape.List], ['fields', ChildShape.List]],
  [Kind.InterfaceType]: [['description', ChildShape.Nullable], ['directives', ChildShape.List], ['fields', ChildShape.List]],
  [Kind.UnionType]: [['description', ChildShape.Nullable], ['directives', ChildShape.List]],
  [Kind.EnumType]: [['description', ChildShape.Nullable], ['directives', ChildShape.List], ['values', ChildShape.List]],
  [Kind.InputObjectType]: [['description', ChildShape.Nullable], ['directives', ChildShape.List], ['fields', ChildShape.List]],
  [Kind.FieldDefinition]: [['description', ChildShape.Nullable], ['arguments', ChildShape.List], ['type', ChildShape.Node], ['directives', ChildShape.List]],
  [Kind.InputValueDefinition]: [['description', ChildShape.Nullable], ['type', ChildShape.Node], ['defaultValue', ChildShape.Nullable], ['directives', ChildShape.List]],
  [Kind.EnumValueDefinition]: [['description', ChildShape.Nullable], ['directives', ChildShape.List]],
  [Kind.DirectiveDefinition]: [['description', ChildShape.Nullable], ['arguments', ChildShape.List], ['directives', ChildShape.List]],
};

type ChildValues = {
  [ChildShape.Node]: Node;
  [ChildShape.Nullable]: Node | null;
  [ChildShape.List]: readonly Node[];
};

function childAt<S extends ChildShape>(node: Node, key: string, _shape: S): ChildValues[S] {
  return (node as unknown as Record<string, ChildValues[S]>)[key];
}

export function visitAll(
  node: Node,
  visitor: { enter(node: Node): void; leave(node: Node): void },
): void {
  visitor.enter(node);
  for (const childSpec of children[node.kind]) {
    const key = childSpec[0];
    const shape = childSpec[1];
    if (shape === ChildShape.List) {
      const list = childAt(node, key, shape);
      for (let index = 0; index < list.length; index++) visitAll(list[index], visitor);
    } else if (shape === ChildShape.Node) {
      visitAll(childAt(node, key, shape), visitor);
    } else {
      const child = childAt(node, key, shape);
      if (child !== null) visitAll(child, visitor);
    }
  }
  visitor.leave(node);
}

const compositions = new WeakMap<Visitor, readonly Visitor[]>();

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
      for (const childSpec of children[node.kind]) {
        const key = childSpec[0];
        const shape = childSpec[1];
        if (shape === ChildShape.List) {
          const list = childAt(node, key, shape);
          path.push(key);
          for (let i = 0; i < list.length && remaining; i++) {
            path.push(i);
            walk(list[i], depth + 1);
            path.pop();
          }
        } else {
          const child = childAt(node, key, shape);
          if (child === null) continue;
          path.push(key);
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

export type Folder = {
  [K in Kind]?: (node: NodeByKind[K]) => NodeByKind[K] | undefined;
};

export function fold<K extends Kind>(root: Node & { readonly kind: K }, folder: Folder): NodeByKind[K];
export function fold(root: Node, folder: Folder): Node {
  function transform(node: Node): Node {
    let copy: Node | undefined;
    for (const childSpec of children[node.kind]) {
      const key = childSpec[0];
      const shape = childSpec[1];
      let child: Node | readonly Node[] | null;
      let replacement: typeof child;
      if (shape === ChildShape.List) {
        child = childAt(node, key, shape);
        replacement = transformList(child);
      } else {
        child = childAt(node, key, shape);
        if (child === null) continue;
        replacement = transform(child);
      }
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
