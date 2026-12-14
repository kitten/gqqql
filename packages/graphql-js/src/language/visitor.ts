import type { ASTNode } from './ast';
import { isNode, QueryDocumentKeys } from './conversion';
import type { Kind } from './kinds';

type Key = string | number;
type Parent = ASTNode | readonly ASTNode[];

export type ASTVisitFn<N extends ASTNode> = (
  node: N, key: Key | undefined, parent: Parent | undefined,
  path: readonly Key[], ancestors: readonly Parent[],
) => any;

interface EnterLeaveVisitor<N extends ASTNode> {
  readonly enter?: ASTVisitFn<N> | undefined;
  readonly leave?: ASTVisitFn<N> | undefined;
}

type KindVisitor = {
  readonly [N in ASTNode as N['kind']]?: ASTVisitFn<N> | EnterLeaveVisitor<N>;
};

export type ASTVisitor = (EnterLeaveVisitor<ASTNode> | KindVisitor) & {
  /** @internal */
  readonly [interrupted]?: boolean;
};

type ReducedField<T, R> = T extends ASTNode ? R : T extends readonly ASTNode[] ? readonly R[] : T;
export type ASTReducer<R> = {
  readonly [N in ASTNode as N['kind']]?: {
    readonly enter?: ASTVisitFn<N>;
    readonly leave: (
      node: { [K in keyof N]: ReducedField<N[K], R> }, key: Key | undefined,
      parent: Parent | undefined, path: readonly Key[], ancestors: readonly Parent[],
    ) => R;
  };
};

export type ASTVisitorKeyMap = {
  [N in ASTNode as N['kind']]?: ReadonlyArray<keyof N>;
};

export const BREAK = Object.freeze({});

export function getEnterLeaveForKind(visitor: ASTVisitor, kind: Kind): EnterLeaveVisitor<ASTNode> {
  const specific = (visitor as Record<string, ASTVisitFn<ASTNode> | EnterLeaveVisitor<ASTNode>>)[kind];
  if (typeof specific === 'function') return { enter: specific };
  return specific ?? (visitor as EnterLeaveVisitor<ASTNode>);
}

export function visit<N extends ASTNode>(root: N, visitor: ASTVisitor, visitorKeys?: ASTVisitorKeyMap): N;
export function visit<R>(root: ASTNode, visitor: ASTReducer<R>, visitorKeys?: ASTVisitorKeyMap): R;
export function visit(root: ASTNode, visitor: ASTVisitor, visitorKeys: ASTVisitorKeyMap = QueryDocumentKeys): unknown {
  const path: Key[] = [];
  const ancestors: Parent[] = [];
  let stopped = false;
  return walk(root);

  function walk(value: ASTNode | readonly ASTNode[], key?: Key, parent?: Parent): unknown {
    if (key !== undefined) path.push(key);
    try {
      if (!isNode(value)) return walkArray(value, parent);
      const enter = getEnterLeaveForKind(visitor, value.kind).enter;
      const entered = enter?.call(visitor, value, key, parent, path, ancestors);
      if (entered === BREAK) {
        stopped = true;
        return value;
      }
      if (entered === false) return value;
      const node = entered === undefined ? value : entered;
      if (!isNode(node)) return node;
      const edited = walkChildren(node, parent);
      if (stopped) return edited;
      const leave = getEnterLeaveForKind(visitor, node.kind).leave;
      const left = leave?.call(visitor, edited, key, parent, path, ancestors);
      if (left === BREAK) stopped = true;
      return left === undefined || left === false || left === BREAK ? edited : left;
    } finally {
      if (key !== undefined) path.pop();
    }
  }

  function walkArray(nodes: readonly ASTNode[], parent?: Parent): readonly unknown[] {
    let changed: unknown[] | undefined;
    if (parent) ancestors.push(parent);
    try {
      for (let index = 0; index < nodes.length; index++) {
        const item = nodes[index];
        const updated = stopped ? item : walk(item, index, nodes);
        if (updated !== item && !changed) changed = nodes.slice(0, index);
        if (updated !== null) changed?.push(updated);
        if (stopped && !changed) return nodes;
      }
      return changed ?? nodes;
    } finally {
      if (parent) ancestors.pop();
    }
  }

  function walkChildren(node: ASTNode, parent?: Parent): ASTNode {
    const fields = visitorKeys[node.kind] as readonly string[] | undefined;
    if (!fields) return node;
    if (parent) ancestors.push(parent);
    try {
      let changed: Record<string, unknown> | undefined;
      const record = node as unknown as Record<string, unknown>;
      for (const field of fields) {
        const child = record[field];
        if (child == null) continue;
        if (!isNode(child) && !Array.isArray(child)) throw new TypeError('Invalid AST child at ' + field);
        const updated = walk(child, field, node);
        if (updated !== child) (changed ??= { ...node })[field] = updated;
        if (stopped) break;
      }
      return changed ? (changed as unknown as ASTNode) : node;
    } finally {
      if (parent) ancestors.pop();
    }
  }
}

export const interrupted = Symbol();

export function visitInParallel(visitors: readonly ASTVisitor[]): ASTVisitor {
  return parallel(visitors);
}

export function parallel(
  visitors: readonly ASTVisitor[], track?: { current: number; interrupt(): void; edited: boolean },
): ASTVisitor {
  const skipDepth = visitors.map(() => Infinity);
  let partial = false;
  function run(phase: 'enter' | 'leave'): ASTVisitFn<ASTNode> {
    return (...args) => {
      const [node, , , path] = args;
      if (!path.length && phase === 'enter') {
        skipDepth.fill(Infinity);
        partial = false;
      }
      for (let index = 0; index < visitors.length; index++) {
        const depth = skipDepth[index];
        if (depth < path.length) continue;
        skipDepth[index] = Infinity;
        if (phase === 'leave' && depth === path.length) continue;
        if (track) track.current = index;
        const visitor = visitors[index];
        const result = getEnterLeaveForKind(visitor, node.kind)[phase]?.apply(visitor, args);
        const stopped = result === BREAK || (phase === 'enter' && result === false);
        if (stopped || visitor[interrupted]) {
          partial = true;
          track?.interrupt();
        }
        if (stopped) skipDepth[index] = result === BREAK ? -1 : path.length;
        else if (result !== undefined && result !== false) {
          if (track) track.edited = true;
          return result;
        }
      }
    };
  }
  return { enter: run('enter'), leave: run('leave'), get [interrupted]() { return partial; } };
}
