import type { ASTNode } from './ast';
import { isNode, QueryDocumentKeys } from './conversion';
import type { Kind } from './kinds';

type Key = string | number;
type Parent = ASTNode | readonly ASTNode[];

/** A visitor callback that receives a node and its position in the tree. */
export type ASTVisitFn<N extends ASTNode> = (
  node: N,
  key: Key | undefined,
  parent: Parent | undefined,
  path: readonly Key[],
  ancestors: readonly Parent[],
) => any;

interface EnterLeaveVisitor<N extends ASTNode> {
  readonly enter?: ASTVisitFn<N> | undefined;
  readonly leave?: ASTVisitFn<N> | undefined;
}

type KindVisitor = {
  readonly [N in ASTNode as N['kind']]?: ASTVisitFn<N> | EnterLeaveVisitor<N>;
};

type VisitPhase =
  | ASTVisitFn<ASTNode>
  | {
      readonly [N in ASTNode as N['kind']]?: ASTVisitFn<N>;
    };

/** Callbacks for entering and leaving nodes, optionally grouped by kind. */
export type ASTVisitor = KindVisitor & {
  readonly enter?: VisitPhase | undefined;
  readonly leave?: VisitPhase | undefined;
  /** @internal */
  readonly [composite]?: boolean;
};

type ReducedField<T, R> = T extends ASTNode ? R : T extends readonly ASTNode[] ? readonly R[] : T;
/** Visitor callbacks that compute each node’s value from its children. */
export type ASTReducer<R> = {
  readonly [N in ASTNode as N['kind']]?: {
    readonly enter?: ASTVisitFn<N>;
    readonly leave: (
      node: { [K in keyof N]: ReducedField<N[K], R> },
      key: Key | undefined,
      parent: Parent | undefined,
      path: readonly Key[],
      ancestors: readonly Parent[],
    ) => R;
  };
};

/** The child properties to traverse for each node kind. */
export type ASTVisitorKeyMap = {
  [N in ASTNode as N['kind']]?: ReadonlyArray<keyof N>;
};

/** A visitor return value that stops traversal. */
export const BREAK = {};

function specificVisitor(visitor: ASTVisitor, kind: Kind) {
  return visitor[kind] as ASTVisitFn<ASTNode> | EnterLeaveVisitor<ASTNode> | undefined;
}

function phaseHandler(handler: VisitPhase | undefined, kind: Kind) {
  return typeof handler === 'function'
    ? handler
    : (handler?.[kind] as ASTVisitFn<ASTNode> | undefined);
}

export function getVisitFn(visitor: ASTVisitor, kind: Kind, leaving: boolean) {
  const specific = specificVisitor(visitor, kind);
  if (typeof specific === 'function') return leaving ? undefined : specific;
  if (specific) return leaving ? specific.leave : specific.enter;
  return phaseHandler(leaving ? visitor.leave : visitor.enter, kind);
}

/** Resolves the visitor callbacks for a particular node kind. */
export function getEnterLeaveForKind(visitor: ASTVisitor, kind: Kind): EnterLeaveVisitor<ASTNode> {
  const specific = specificVisitor(visitor, kind);
  if (typeof specific === 'function') return { enter: specific };
  if (specific) return specific;

  const { enter, leave } = visitor;
  if (typeof enter !== 'object' && typeof leave !== 'object') {
    return visitor as EnterLeaveVisitor<ASTNode>;
  }
  return { enter: phaseHandler(enter, kind), leave: phaseHandler(leave, kind) };
}

/** Traverses a syntax tree depth-first, returning the edited tree or reduced value. */
export function visit<N extends ASTNode>(
  root: N,
  visitor: ASTVisitor,
  visitorKeys?: ASTVisitorKeyMap,
): N;
export function visit<R>(root: ASTNode, visitor: ASTReducer<R>, visitorKeys?: ASTVisitorKeyMap): R;
export function visit(
  root: ASTNode,
  visitor: ASTVisitor,
  visitorKeys: ASTVisitorKeyMap = QueryDocumentKeys,
): unknown {
  const path: Key[] = [];
  const ancestors: Parent[] = [];
  type Frame = {
    source: Parent;
    key?: Key;
    index: number;
    fields?: readonly string[];
    record?: Record<string, unknown>;
    items?: unknown[];
    child?: Parent;
  };
  const stack: Frame[] = [];
  let depth = 0;
  let stopped = false;
  let result: unknown;

  function enter(source: Parent, key?: Key, parent?: Parent) {
    if (key !== undefined) path.push(key);
    let fields: readonly string[] | undefined;
    if (isNode(source)) {
      const enter = getVisitFn(visitor, source.kind, false);
      const entered = enter?.call(visitor, source, key, parent, path, ancestors);
      if (entered === BREAK) stopped = true;
      if (stopped || entered === false) return source;
      if (entered !== undefined) {
        if (!isNode(entered)) return entered;
        source = entered;
      }
      const keys = visitorKeys[source.kind] as readonly string[] | undefined;
      fields = keys ?? [];
    } else if (!Array.isArray(source)) throw new TypeError('Invalid AST child at ' + key);
    const frame = stack[depth++];
    if (frame) {
      frame.source = source;
      frame.key = key;
      frame.index = 0;
      frame.fields = fields;
      frame.record = frame.items = frame.child = undefined;
    } else {
      stack.push({
        source,
        key,
        index: 0,
        fields,
        record: undefined,
        items: undefined,
        child: undefined,
      });
    }
    if (parent) ancestors.push(parent);
  }

  try {
    result = enter(root);
    while (depth) {
      const frame = stack[depth - 1];
      const { source, fields, key } = frame;
      const length = fields ? fields.length : (source as readonly ASTNode[]).length;
      if (!stopped && frame.index < length) {
        const childKey = fields ? fields[frame.index++] : frame.index++;
        const child = (source as unknown as Record<Key, Parent>)[childKey];
        if (fields && child == null) continue;
        frame.child = child;
        result = enter(child, childKey, source);
        if (result === undefined) continue;
      } else {
        depth--;
        const parent = stack[depth - 1]?.source;
        if (parent) ancestors.pop();
        if (fields) {
          const node = source as ASTNode;
          const edited = (frame.record ?? node) as ASTNode;
          result = edited;
          if (!stopped) {
            const leave = getVisitFn(visitor, node.kind, true);
            const left = leave?.call(visitor, edited, key, parent, path, ancestors);
            if (left === BREAK) stopped = true;
            else if (left !== undefined && left !== false) result = left;
          }
        } else {
          const nodes = source as readonly ASTNode[];
          if (frame.items && stopped) {
            for (let i = frame.index; i < nodes.length; i++) frame.items.push(nodes[i]);
          }
          result = frame.items ?? nodes;
        }
        if (!parent) break;
      }

      const container = stack[depth - 1];
      const childKey = path.pop()!;
      const original = container.child;
      if (typeof childKey === 'number') {
        if (result !== original) {
          container.items ??= (container.source as readonly ASTNode[]).slice(0, childKey);
        }
        if (result !== null) container.items?.push(result);
      } else if (result !== original) {
        (container.record ??= { ...container.source })[childKey] = result;
      }
    }
    return result;
  } finally {
    path.length = ancestors.length = 0;
  }
}

export const composite = Symbol();

/** Combines several visitors into a single traversal. */
export function visitInParallel(visitors: readonly ASTVisitor[]): ASTVisitor {
  return parallel(visitors);
}

export function parallel(
  visitors: readonly ASTVisitor[],
  track?: { current: number; interrupt(): void; edited: boolean },
): ASTVisitor {
  const skipDepth = visitors.map(() => Infinity);
  function run(phase: 'enter' | 'leave'): ASTVisitFn<ASTNode> {
    return (node, key, parent, path, ancestors) => {
      if (!path.length && phase === 'enter') skipDepth.fill(Infinity);
      for (let index = 0; index < visitors.length; index++) {
        const depth = skipDepth[index];
        if (depth < path.length) continue;
        skipDepth[index] = Infinity;
        if (phase === 'leave' && depth === path.length) continue;
        if (track) track.current = index;
        const visitor = visitors[index];
        const result = getVisitFn(visitor, node.kind, phase === 'leave')?.call(
          visitor,
          node,
          key,
          parent,
          path,
          ancestors,
        );
        const stopped = result === BREAK || (phase === 'enter' && result === false);
        if (stopped) track?.interrupt();
        if (stopped) skipDepth[index] = result === BREAK ? -1 : path.length;
        else if (result !== undefined && result !== false) {
          if (track) track.edited = true;
          return result;
        }
      }
    };
  }
  return { enter: run('enter'), leave: run('leave'), [composite]: true };
}
