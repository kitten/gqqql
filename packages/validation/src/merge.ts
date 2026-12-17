// @ref LLP 0008#field-merge-scope-visitation
// Spec §5.3.2 unfolds every fragment spread path and compares every pair of fields that share a response name.
// This walk enters each fragment scope once per binding and groups one response name by signature.
// One signature unions the child selections. Two signatures in one overlap class report one conflict and stop that name.
// Different concrete object parents are separate buckets. A non-object parent joins each bucket and does not merge those objects' children together.
// Known return shapes are compared before field names and arguments. A missing type matches every type.
// A fragment variable's identity belongs to one complete invocation. Equal values in different fragments stay distinct.
// A parent reuses each child's response-name set. Names shared only by those children are grouped once.
import {
  Kind,
  type Argument,
  type Field,
  type Fragment,
  type FragmentSpread,
  type Selection,
  type SelectionSet,
  type TypeRef,
  type Value,
} from '@gqqql/ast';
import type { ErrorRecord } from '@gqqql/errors';
import { isCompositeType, type CompositeType, type Schema } from '@gqqql/schema/internal';
import { AdmissionRejection, comparisonBudget } from './admission';
import { documentName, type RuleContext } from './context';

type Group<T = Occurrence> = T | T[];
type ResponseGroups<T = Occurrence> = Map<string, Group<T>>;

export function mayMergeFields({ selections }: SelectionSet): boolean {
  const keys = selections.length > 8 ? new Set<string>() : undefined;
  for (let i = 0; i < selections.length; i++) {
    const selection = selections[i];
    if (selection.kind !== Kind.Field) return true;
    const key = selection.alias ?? selection.name;
    if (keys) {
      if (keys.has(key)) return true;
      keys.add(key);
    } else {
      for (let j = 0; j < i; j++) {
        const previous = selections[j] as Field;
        if ((previous.alias ?? previous.name) === key) return true;
      }
    }
  }
  return false;
}

function addGroup<T extends object>(
  groups: ResponseGroups<T>,
  name: string,
  incoming: Group<T>,
): void {
  const current = groups.get(name);
  if (current === undefined) {
    groups.set(name, Array.isArray(incoming) ? incoming.slice() : incoming);
  } else if (Array.isArray(current)) {
    if (Array.isArray(incoming)) for (const field of incoming) current.push(field);
    else current.push(incoming);
  } else {
    groups.set(name, Array.isArray(incoming) ? [current, ...incoming] : [current, incoming]);
  }
}

interface Scope {
  readonly id: number;
  readonly enclosing: Scope | undefined;
  readonly selections: number;
  direct?: ResponseGroups;
  readonly spreads: (Scope | FragmentSpread)[];
  readonly order?: (Occurrence | number)[];
  readonly home: Fragment | undefined;
  collision?: boolean;
  collected?: boolean;
  forwarding?: boolean;
  forwardingResult?: string | null | false;
  leafIndex?: Map<string, number>;
  leafCache?: Occurrence[];
  leaves?: {
    start: number;
    fields: readonly Field[];
    parent?: CompositeType;
    types: (TypeRef | undefined)[];
  };
}

interface Occurrence {
  readonly id: number;
  readonly field: Field;
  readonly parent: CompositeType | undefined;
  readonly type: TypeRef | undefined;
  readonly children: Scope | undefined;
}

function groupable(scope: Scope): boolean {
  return !scope.leaves && (scope.spreads.length > 0 || scope.collision === true);
}

function leafIndex(scope: Scope): Map<string, number> {
  let index = scope.leafIndex;
  if (index) return index;
  index = new Map();
  const fields = scope.leaves!.fields;
  for (let i = 0; i < fields.length; i++) index.set(fields[i].alias ?? fields[i].name, i);
  scope.leafIndex = index;
  return index;
}

function leafOccurrence(scope: Scope, index: number): Occurrence {
  const cache = (scope.leafCache ??= []);
  const found = cache[index];
  if (found) return found;

  const leaves = scope.leaves!;
  const field = leaves.fields[index];
  const occurrence: Occurrence = {
    id: leaves.start + index,
    field,
    parent: leaves.parent,
    type: leaves.types[index],
    children: undefined,
  };
  cache[index] = occurrence;
  return occurrence;
}

function orderNamed<T extends { name: string }>(fields: T[]): T[] {
  let ordered = true;
  for (let index = 1; index < fields.length; index++) {
    if (fields[index].name < fields[index - 1].name) {
      ordered = false;
      break;
    }
  }

  if (ordered) return fields;

  const names = new Set<string>();
  for (const field of fields) {
    if (names.has(field.name)) return fields;
    names.add(field.name);
  }

  if (fields.length < 32) {
    return fields.sort((left, right) =>
      left.name < right.name ? -1 : left.name > right.name ? 1 : 0,
    );
  }

  const done: T[] = [];
  const pending = [{ fields, depth: 0 }];
  while (pending.length) {
    const { fields, depth } = pending.pop()!;
    if (fields.length < 32) {
      fields.sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0));
      for (const field of fields) done.push(field);
      continue;
    }

    const buckets = new Map<number, T[]>();
    for (const field of fields) {
      if (depth >= field.name.length) {
        done.push(field);
        continue;
      }
      const unit = field.name.charCodeAt(depth);
      const bucket = buckets.get(unit);
      if (bucket) bucket.push(field);
      else buckets.set(unit, [field]);
    }

    const units = [...buckets.keys()].sort((left, right) => right - left);
    for (const unit of units) pending.push({ fields: buckets.get(unit)!, depth: depth + 1 });
  }

  return done;
}

function spreadConflict(name: string): string {
  return (
    'Spreads of fragment ' + documentName(name) + ' conflict because they have different arguments.'
  );
}

function coordinate({
  field,
  parent,
  type,
}: Pick<Occurrence, 'field' | 'parent' | 'type'>): string | undefined {
  if (parent && type && !field.name.startsWith('__')) return parent.name + '.' + field.name;
}

const shapeConflict = 'they have incompatible return types';

function differentFields(left: string, right: string): string {
  return '"' + documentName(left) + '" and "' + documentName(right) + '" are different fields';
}

function reportConflict(
  report: (message: string, coordinate?: string) => void,
  name: string,
  reason: string,
  left: Occurrence,
  right: Occurrence,
): void {
  report(
    'Fields with response name "' + documentName(name) + '" conflict because ' + reason + '.',
    coordinate(left) ?? coordinate(right),
  );
}

const mergeWorkLimit = 500_000;

type Intern = object;
type Locals = ReadonlyMap<string, Intern>;

interface SpreadRead {
  readonly intern: Intern;
  readonly binding?: Binding;
}

interface Binding {
  readonly id: number;
  readonly depth: number;
  readonly locals: Locals;
  standalone?: Map<Scope, string | null>;
  spreads?: Map<Scope, SpreadRead[]>;
}

interface Item {
  readonly occurrence: Occurrence;
  readonly binding: Binding;
}

interface Root {
  readonly scope: Scope;
  readonly binding: Binding;
}

interface Pair {
  readonly left: Item;
  readonly right: Item;
  readonly reason: string;
}

export function createMerging(context: RuleContext, workLimitError: () => ErrorRecord) {
  const compare = comparisonBudget(context.mergeComparisonLimit);
  let remaining = mergeWorkLimit;
  function abort(): never {
    throw new AdmissionRejection(workLimitError());
  }
  function spend(work: number) {
    if ((remaining -= work) < 0) abort();
  }
  function charge() {
    compare?.();
    spend(2);
  }
  const useArguments = context.fragmentArguments;
  const fragments = new Map<string, Scope>();
  const scopes: Scope[] = [];
  let active: Scope | undefined;
  let nextId = 0;

  function addScope(set: SelectionSet, home?: Fragment): Scope {
    const scope: Scope = {
      id: scopes.length,
      enclosing: active,
      home,
      selections: set.selections.length,
      direct: undefined,
      spreads: [],
      order:
        set.selections.some(item => item.kind !== Kind.Field) &&
        set.selections.some(item => item.kind === Kind.Field)
          ? []
          : undefined,
    };
    scopes.push(scope);
    return (active = scope);
  }

  return {
    enter(node: SelectionSet | Selection) {
      const scope = active;
      if (!scope) {
        if (
          node.kind !== Kind.SelectionSet ||
          (scopes.length && !context.fragments.size && !mayMergeFields(node))
        ) {
          return;
        }
        const home = context.definition?.kind === Kind.Fragment ? context.definition : undefined;
        const root = addScope(node, home);
        if (home && !fragments.has(home.name)) fragments.set(home.name, root);
      } else if (node.kind === Kind.Field) {
        const { field, parentType } = context.frame;
        const parent = isCompositeType(parentType) ? parentType : undefined;
        if (scope.leaves) {
          scope.leaves.parent = parent;
          scope.leaves.types.push(field?.type);
          return;
        }
        const children = node.selectionSet ? addScope(node.selectionSet, scope.home) : undefined;
        const key = node.alias ?? node.name;
        const groups = (scope.direct ??= new Map());
        const existing = groups.get(key);
        if (existing !== undefined) scope.collision = true;
        const occurrence = {
          id: nextId++,
          field: node,
          parent,
          type: field?.type,
          children,
        };
        addGroup(groups, key, occurrence);
        scope.order?.push(occurrence);
      } else if (node.kind === Kind.InlineFragment) {
        scope.order?.push(scope.spreads.length);
        scope.spreads.push(addScope(node.selectionSet, scope.home));
      } else if (node.kind === Kind.FragmentSpread) {
        scope.order?.push(scope.spreads.length);
        scope.spreads.push(node);
      }
      if (
        node.kind === Kind.SelectionSet &&
        active &&
        node.selections.every(
          (item): item is Field => item.kind === Kind.Field && !item.selectionSet,
        ) &&
        !mayMergeFields(node)
      ) {
        active.leaves = { start: nextId, fields: node.selections, types: [] };
        nextId += node.selections.length;
      }
    },
    leave() {
      active = active?.enclosing;
    },
    finish() {
      // @ref LLP 0008#field-merge-scope-visitation
      mergeSelections(
        context.schema,
        scopes,
        fragments,
        context.report,
        charge,
        spend,
        abort,
        useArguments,
      );
    },
  };
}

const ARGUMENT_END = {};
const OBJECT_END = {};
const LIST_END = {};

function mergeSelections(
  schema: Schema,
  scopes: readonly Scope[],
  fragments: ReadonlyMap<string, Scope>,
  report: RuleContext['report'],
  charge: () => void,
  spend: (work: number) => void,
  abort: () => never,
  useArguments: boolean,
) {
  let pending = false;
  const argumentTargets = new Set<string>();
  for (const scope of scopes) {
    if (!groupable(scope)) continue;
    pending = true;
    if (!useArguments) break;
    for (const spread of scope.spreads) {
      if ('kind' in spread && spread.arguments.length) argumentTargets.add(spread.name);
    }
  }

  if (!pending) return;

  const argumentRoot = new Map<unknown, unknown>();
  const objectRoot = new Map<unknown, unknown>();
  const listRoot = new Map<unknown, unknown>();
  const leaves = new Map<number, Map<string | boolean, Intern>>();
  const wideRecords = new Map<
    number,
    { readonly key: readonly (string | Intern)[]; readonly id: Intern }
  >();
  const internIds = new WeakMap<Intern, number>();
  let nextInternId = 1;
  const nullValue: Intern = {};
  const operations = new Map<string, Intern>();
  const emptyArguments = sequence(argumentRoot, [], ARGUMENT_END);

  function identity(value: Intern): number {
    let id = internIds.get(value);
    if (id === undefined) internIds.set(value, (id = nextInternId++));
    return id;
  }

  function hashName(name: string): number {
    let hash = 0;
    for (let index = 0; index < name.length; index++) {
      hash = Math.imul(hash, 33) ^ name.charCodeAt(index);
    }

    return hash;
  }

  function internWide(
    kind: typeof Kind.List | typeof Kind.Object,
    entries: readonly (string | Intern)[],
  ): Intern {
    let hash: number = kind;
    for (let index = 0; index < entries.length; index++) {
      const entry = entries[index];
      hash =
        Math.imul(hash, 0x9e3779b1) ^
        (typeof entry === 'string' ? hashName(entry) : identity(entry));
    }

    const found = wideRecords.get(hash);
    if (!found) {
      const id: Intern = {};
      wideRecords.set(hash, { key: entries, id });
      return id;
    }

    // NOTE(@kitten): Compare one candidate at most. A collision uses the exact structural trie.
    if (
      found.key.length === entries.length &&
      found.key.every((entry, i) => entry === entries[i])
    ) {
      return found.id;
    }

    return kind === Kind.List
      ? sequence(listRoot, entries, LIST_END)
      : sequence(objectRoot, entries, OBJECT_END);
  }

  function sequence(root: Map<unknown, unknown>, steps: readonly unknown[], end: object): Intern {
    let node = root;
    for (const step of steps) {
      let next = node.get(step) as Map<unknown, unknown> | undefined;
      if (!next) node.set(step, (next = new Map()));
      node = next;
    }
    let leaf = node.get(end) as Intern | undefined;
    if (!leaf) node.set(end, (leaf = {}));
    return leaf;
  }

  function leaf(kind: number, value: string | boolean): Intern {
    let byValue = leaves.get(kind);
    if (!byValue) leaves.set(kind, (byValue = new Map()));
    let found = byValue.get(value);
    if (!found) byValue.set(value, (found = {}));
    return found;
  }

  function operationVariable(name: string): Intern {
    let slot = operations.get(name);
    if (!slot) operations.set(name, (slot = {}));
    return slot;
  }

  function internValue(root: Value, locals: Locals): Intern {
    interface Frame {
      readonly value: Value;
      parts: Intern[] | undefined;
      index: number;
    }
    const stack: Frame[] = [{ value: root, parts: undefined, index: 0 }];
    let result = nullValue;
    while (stack.length) {
      const frame = stack[stack.length - 1];
      const { value } = frame;
      if (value.kind === Kind.List || value.kind === Kind.Object) {
        const entries = value.kind === Kind.List ? value.items : value.fields;
        if (!frame.parts) {
          frame.parts = [];
          spend(entries.length);
        }
        if (frame.index === entries.length) {
          const parts = frame.parts;
          if (value.kind === Kind.List) {
            result =
              parts.length < 32
                ? sequence(listRoot, parts, LIST_END)
                : internWide(Kind.List, parts);
          } else {
            const paired = orderNamed(
              value.fields.map((field, index) => ({
                name: field.name,
                value: parts[index],
              })),
            );
            if (paired.length < 32) {
              const steps: unknown[] = [];
              for (const field of paired) steps.push(field.name, field.value);
              result = sequence(objectRoot, steps, OBJECT_END);
            } else {
              const entries: (string | Intern)[] = [];
              for (const field of paired) entries.push(field.name, field.value);
              result = internWide(Kind.Object, entries);
            }
          }
          stack.pop();
          if (stack.length) stack[stack.length - 1].parts!.push(result);
          continue;
        }
        const index = frame.index++;
        const child = value.kind === Kind.List ? value.items[index] : value.fields[index].value;
        if (value.kind === Kind.Object) spend(value.fields[index].name.length);
        stack.push({ value: child, parts: undefined, index: 0 });
        continue;
      }
      if (value.kind === Kind.Variable) {
        spend(value.name.length);
        result = locals.get(value.name) ?? operationVariable(value.name);
      } else if (value.kind === Kind.Null) result = nullValue;
      else {
        if (typeof value.value === 'string') spend(value.value.length);
        result = leaf(value.kind, value.value);
      }
      stack.pop();
      if (stack.length) stack[stack.length - 1].parts!.push(result);
    }
    return result;
  }

  function internArguments(args: readonly Argument[], locals: Locals): Intern {
    if (!args.length) return emptyArguments;
    spend(args.length);

    const fields: { name: string; value: Intern }[] = [];
    for (const arg of args) {
      spend(arg.name.length);
      const value = internValue(arg.value, locals);
      fields.push({ name: arg.name, value });
    }

    const ordered = orderNamed(fields);
    const steps: unknown[] = [];
    for (const field of ordered) steps.push(field.name, field.value);
    return sequence(argumentRoot, steps, ARGUMENT_END);
  }

  const shapeRoot = new Map<unknown, unknown>();
  const shapes = new Map<TypeRef, Intern>();
  const compositeShape = {};
  const shapeEnd = {};

  function wrappedShape(type: TypeRef): Intern {
    const cached = shapes.get(type);
    if (cached) return cached;

    const steps: unknown[] = [];
    let inner = type;
    while (inner.kind !== Kind.NamedType) {
      spend(1);
      steps.push(inner.kind);
      inner = inner.type;
    }

    steps.push(isCompositeType(schema.types.get(inner.name)) ? compositeShape : inner.name);
    const shape = sequence(shapeRoot, steps, shapeEnd);
    shapes.set(type, shape);
    return shape;
  }

  function shapesDiffer(left: TypeRef, right: TypeRef): boolean {
    if (left === right) return false;
    if (left.kind !== right.kind) return true;
    if (left.kind !== Kind.NamedType || right.kind !== Kind.NamedType) {
      return wrappedShape(left) !== wrappedShape(right);
    }

    return (
      left.name !== right.name &&
      !(
        isCompositeType(schema.types.get(left.name)) &&
        isCompositeType(schema.types.get(right.name))
      )
    );
  }

  const plain: Binding = { id: 0, depth: 0, locals: new Map() };
  const roots = new Map<Fragment, Binding>();
  const substitutions = new Map<string, Map<Intern, Binding>>();
  const knownArgs = new Map<Binding, Map<number, Intern>>();
  const charged = new Map<Binding, Set<number>>();
  const accounted = new Set<Scope>();
  const scanned = new Set<Scope>();
  const memo = new Map<string, boolean>();
  const reported = new Map<number, Set<number>>();
  const spreadReported = new Set<string>();
  let nextBinding = 1;

  // @ref LLP 0008#fragment-argument-scopes
  function createBinding(home: Fragment, depth: number): Binding {
    spend(home.variables.length);
    const locals = new Map<string, Intern>();
    for (const variable of home.variables) locals.set(variable.name, {});
    return { id: nextBinding++, depth, locals };
  }

  function rootBinding(home: Fragment | undefined): Binding {
    if (!useArguments || !home) return plain;

    let binding = roots.get(home);
    if (!binding) roots.set(home, (binding = createBinding(home, 1)));
    return binding;
  }

  function chargeOccurrence(binding: Binding, id: number): void {
    let ids = charged.get(binding);
    if (!ids) charged.set(binding, (ids = new Set()));
    if (ids.has(id)) return;
    ids.add(id);
    charge();
  }

  function chargeOnce(item: Item): void {
    chargeOccurrence(item.binding, item.occurrence.id);
  }

  function fieldArguments(item: Item): Intern {
    let byOccurrence = knownArgs.get(item.binding);
    if (!byOccurrence) knownArgs.set(item.binding, (byOccurrence = new Map()));
    const found = byOccurrence.get(item.occurrence.id);
    if (found) return found;
    chargeOnce(item);
    const intern = internArguments(item.occurrence.field.arguments, item.binding.locals);
    byOccurrence.set(item.occurrence.id, intern);
    return intern;
  }

  function readSpread(
    scope: Scope,
    index: number,
    spread: FragmentSpread,
    caller: Binding,
  ): SpreadRead {
    const cache = (caller.spreads ??= new Map());
    let reads = cache.get(scope);
    if (!reads) cache.set(scope, (reads = []));
    const hit = reads[index];
    if (hit) return hit;

    const intern = internArguments(spread.arguments, caller.locals);
    const target = fragments.get(spread.name);
    let binding: Binding | undefined;
    if (target?.home && !target.home.variables.length && intern === emptyArguments) {
      binding = rootBinding(target.home);
    } else if (target?.home) {
      let byValue = substitutions.get(spread.name);
      if (!byValue) substitutions.set(spread.name, (byValue = new Map()));
      binding = byValue.get(intern);
      // NOTE(@kitten): A longer chain of new substitutions revisits a fragment.
      if (!binding) {
        if (caller.depth >= fragments.size) abort();
        binding = createBinding(target.home, caller.depth + 1);
        byValue.set(intern, binding);
      }
    }
    const result = { intern, binding };
    reads[index] = result;
    return result;
  }

  function emit(name: string, pair: Pair): void {
    const left = pair.left.occurrence.id;
    const right = pair.right.occurrence.id;
    const lo = Math.min(left, right);
    const hi = Math.max(left, right);
    let seen = reported.get(lo);
    if (!seen) reported.set(lo, (seen = new Set()));
    if (seen.has(hi)) return;
    seen.add(hi);
    reportConflict(report, name, pair.reason, pair.left.occurrence, pair.right.occurrence);
  }

  function emitSpread(name: string): void {
    if (spreadReported.has(name)) return;
    spreadReported.add(name);
    report(spreadConflict(name));
  }

  function childRoots(items: readonly Item[]): Root[] {
    const list: Root[] = [];
    for (const item of items) {
      const child = item.occurrence.children;
      if (!child) continue;
      list.push({ scope: child, binding: item.binding });
    }
    return list;
  }

  function fullConflict(items: readonly Item[], first = items[0]): Pair | undefined {
    const firstName = first.occurrence.field.name;
    let firstArgs: Intern | undefined;
    let before = true;
    for (const item of items) {
      if (item === first) {
        before = false;
        continue;
      }
      const sameName = item.occurrence.field.name === firstName;
      const noArgs =
        sameName &&
        item.occurrence.field.arguments.length === 0 &&
        first.occurrence.field.arguments.length === 0;
      if (noArgs || (sameName && (firstArgs ??= fieldArguments(first)) === fieldArguments(item))) {
        continue;
      }

      const left = before ? item : first;
      const right = before ? first : item;
      const reason = sameName
        ? 'they have different arguments'
        : differentFields(left.occurrence.field.name, right.occurrence.field.name);
      return { left, right, reason };
    }
  }

  function shapeConflictOf(items: readonly Item[]): Pair | undefined {
    let concrete: TypeRef | undefined;
    let concreteItem: Item | undefined;
    for (const item of items) {
      const shape = item.occurrence.type;
      if (!shape) continue;
      if (!concrete || !concreteItem) {
        concrete = shape;
        concreteItem = item;
      } else if (shapesDiffer(concrete, shape)) {
        return { left: concreteItem, right: item, reason: shapeConflict };
      }
    }
  }

  interface Visit {
    readonly roots: Root[];
    blocked?: boolean;
    readonly shapeOnly: boolean;
  }

  function comparePair(
    name: string,
    left: Item,
    right: Item,
    shapeOnly: boolean,
  ): Visit | false | undefined {
    chargeOnce(left);
    chargeOnce(right);
    const leftType = left.occurrence.type;
    const rightType = right.occurrence.type;
    if (leftType && rightType && shapesDiffer(leftType, rightType)) {
      emit(name, { left, right, reason: shapeConflict });
      return false;
    }
    if (shapeOnly) {
      const roots = childRoots([left, right]);
      if (roots.length > 1) return { roots, shapeOnly: true };
      return;
    }

    const leftParent = left.occurrence.parent;
    const rightParent = right.occurrence.parent;
    const exclusive =
      leftParent?.kind === Kind.ObjectType &&
      rightParent?.kind === Kind.ObjectType &&
      leftParent !== rightParent;
    if (!exclusive) {
      if (left.occurrence.field.name !== right.occurrence.field.name) {
        emit(name, {
          left,
          right,
          reason: differentFields(left.occurrence.field.name, right.occurrence.field.name),
        });
        return false;
      }
      if (
        (left.occurrence.field.arguments.length || right.occurrence.field.arguments.length) &&
        fieldArguments(left) !== fieldArguments(right)
      ) {
        emit(name, { left, right, reason: 'they have different arguments' });
        return false;
      }
    }
    const roots = childRoots([left, right]);
    if (roots.length > 1) return { roots, shapeOnly: exclusive };
  }

  const paths = new Map<Scope, Intern | null>();
  const pathRoot = new Map<unknown, unknown>();
  const pathEnd = {};

  function singleField(scope: Scope): Occurrence | undefined {
    if (scope.leaves) return leafOccurrence(scope, 0);
    const field = scope.direct?.values().next().value;
    return Array.isArray(field) ? undefined : field;
  }

  // NOTE(@kitten): Equal argument-free paths impose the same constraints on shared children.
  function pathIdentity(start: Scope): Intern | null {
    const prior = paths.get(start);
    if (prior !== undefined) return prior;

    const pending: { scope: Scope; field?: Occurrence }[] = [];
    let scope: Scope | undefined = start;
    let tail: Intern | null = pathEnd;
    while (scope) {
      const cached = paths.get(scope);
      if (cached !== undefined || scope.selections !== 1) {
        tail = cached ?? null;
        break;
      }

      spend(1);
      paths.set(scope, null);
      const spread: Scope | FragmentSpread | undefined = scope.spreads[0];
      if (spread) {
        pending.push({ scope });
        scope = 'kind' in spread ? fragments.get(spread.name) : spread;
        if (!scope) tail = null;
      } else {
        const field = singleField(scope);
        if (!field || field.field.arguments.length) return null;
        pending.push({ scope, field });
        scope = field.children;
      }
    }

    if (!tail) return null;
    while (pending.length) {
      const { scope, field } = pending.pop()!;
      if (field) {
        const { name, alias } = field.field;
        tail = sequence(pathRoot, [field.parent, field.type, name, alias ?? name, tail], pathEnd);
      }
      paths.set(scope, tail);
    }

    return tail;
  }

  function* classify(name: string, items: Item[], shapeOnly: boolean): Generator<Visit> {
    for (const item of items) chargeOnce(item);
    const shapeConflict = shapeConflictOf(items);
    if (shapeConflict) {
      emit(name, shapeConflict);
      return;
    }
    if (shapeOnly) {
      const roots = childRoots(items);
      if (roots.length > 1) yield { roots, shapeOnly: true };
      return;
    }

    let concrete: CompositeType | undefined;
    let exclusive = false;
    let shared: Item | undefined;
    let hasChildren = false;
    for (const item of items) {
      const { parent, children } = item.occurrence;
      if (children) hasChildren = true;
      if (parent?.kind !== Kind.ObjectType) shared ??= item;
      else if (concrete && concrete !== parent) exclusive = true;
      else concrete = parent;
    }

    if (!exclusive) {
      const conflict = fullConflict(items);
      if (conflict) {
        emit(name, conflict);
        return;
      }
      if (hasChildren) yield { roots: childRoots(items), shapeOnly: false };
      return;
    }

    // NOTE(@kitten): An interface constrains each object but does not make their children overlap.
    if (shared) {
      const conflict = fullConflict(items, shared);
      if (conflict) {
        emit(name, conflict);
        return;
      }
    } else {
      const buckets = new Map<CompositeType, Item[]>();
      for (const item of items) {
        const parent = item.occurrence.parent!;
        const bucket = buckets.get(parent);
        if (bucket) bucket.push(item);
        else buckets.set(parent, [item]);
      }

      for (const bucket of buckets.values()) {
        if (bucket.length === 1) continue;
        const conflict = fullConflict(bucket);
        if (conflict) {
          emit(name, conflict);
          return;
        }
      }
    }

    if (!hasChildren) return;

    // NOTE(@kitten): Merge only child roots. Shared selections keep their original positions.
    const common: (Root & { index: number })[] = [];
    const concreteRoots: Root[] = [];
    const byParent = new Map<CompositeType, (Root & { index: number })[]>();
    for (let index = 0; index < items.length; index++) {
      const { occurrence, binding } = items[index];
      const { children, parent } = occurrence;
      if (!children) continue;

      const root = { scope: children, binding, index };
      if (parent?.kind !== Kind.ObjectType) common.push(root);
      else {
        concreteRoots.push(root);
        const own = byParent.get(parent);
        if (own) own.push(root);
        else byParent.set(parent, [root]);
      }
    }

    if (!byParent.size && common.length) yield { roots: common, shapeOnly: false };
    const comparedPaths =
      !useArguments && common.length && byParent.size > 1 ? new Set<Intern>() : undefined;
    for (const own of byParent.values()) {
      if (comparedPaths && own.length === 1) {
        const path = pathIdentity(own[0].scope);
        if (path) {
          if (comparedPaths.has(path)) continue;
          comparedPaths.add(path);
        }
      }

      let roots: Root[] = own;
      if (common.length) {
        roots = [];
        let index = 0;
        for (const root of own) {
          while (index < common.length && common[index].index < root.index) {
            roots.push(common[index++]);
          }
          roots.push(root);
        }

        while (index < common.length) roots.push(common[index++]);
      }

      const visit: Visit = { roots, shapeOnly: false };
      yield visit;
      if (visit.blocked) return;
    }

    if (concreteRoots.length > 1) yield { roots: concreteRoots, shapeOnly: true };
  }

  interface Summary {
    readonly binding: Binding;
    readonly scope: Scope;
    readonly children: Summary[];
    positions?: Summary[];
    directItems?: Map<string, readonly Item[]>;
    leafProto?: Map<string, Occurrence>;
    full?: boolean;
    shape?: boolean;
  }

  const groupedChildNames = new Map<string, Set<string>>();

  const summaries = new Map<Binding, Map<number, Summary>>();

  function account(scope: Scope): void {
    if (scope.leaves || accounted.has(scope)) return;
    spend(1 + scope.selections);
    accounted.add(scope);
  }

  function chargeScan(scope: Scope): void {
    if (scope.collected) spend(1 + scope.selections);
    scope.collected = true;
  }

  function summaryFor(scope: Scope, binding: Binding, pending: Summary[]): Summary {
    let byScope = summaries.get(binding);
    if (!byScope) summaries.set(binding, (byScope = new Map()));
    const cached = byScope.get(scope.id);
    if (cached) return cached;

    account(scope);
    const summary: Summary = { binding, scope, children: [] };
    byScope.set(scope.id, summary);
    if (scope.spreads.length) pending.push(summary);
    return summary;
  }

  function buildSummary(root: Root): Summary {
    const pending: Summary[] = [];
    const summary = summaryFor(root.scope, root.binding, pending);
    while (pending.length) {
      const current = pending.pop()!;
      const { scope, binding, children } = current;
      const seen = new Set<Summary>();
      const positions: Summary[] | undefined = scope.order ? [] : undefined;
      for (let index = 0; index < scope.spreads.length; index++) {
        const spread = scope.spreads[index];
        let child: Summary;
        if ('kind' in spread) {
          const target = fragments.get(spread.name);
          if (!target) continue;

          const next = useArguments ? binding.spreads!.get(scope)![index].binding : binding;
          if (!next) continue;
          child = summaryFor(target, next, pending);
        } else {
          child = summaryFor(spread, binding, pending);
        }
        if (seen.has(child)) continue;
        seen.add(child);
        children.push(child);
        if (positions) positions[index] = child;
      }

      current.positions = positions;
    }
    return summary;
  }

  function directHas(scope: Scope, name: string): boolean {
    if (scope.leaves) return leafIndex(scope).has(name);
    return scope.direct?.has(name) ?? false;
  }

  function namesOf(scope: Scope): Iterable<string> {
    if (scope.leaves) return leafIndex(scope).keys();
    return scope.direct?.keys() ?? [];
  }

  let repeatedNames: Set<string> | undefined;
  function mayShareName(scope: Scope): boolean {
    if (
      scope.collision ||
      (useArguments &&
        scope.home &&
        (scope.home.variables.length || argumentTargets.has(scope.home.name)))
    ) {
      return true;
    }

    if (!repeatedNames) {
      const seen = new Set<string>();
      repeatedNames = new Set();
      for (const site of scopes) {
        for (const name of namesOf(site)) {
          if (seen.has(name)) repeatedNames.add(name);
          else seen.add(name);
        }
      }
    }

    for (const name of namesOf(scope)) if (repeatedNames.has(name)) return true;
    return false;
  }

  function pushDirect(scope: Scope, binding: Binding, name: string, into: Item[]): void {
    if (scope.leaves) {
      const index = leafIndex(scope).get(name);
      if (index !== undefined) into.push({ occurrence: leafOccurrence(scope, index), binding });
      return;
    }
    const group = scope.direct?.get(name);
    if (!group) return;
    if (Array.isArray(group)) for (const occurrence of group) into.push({ occurrence, binding });
    else into.push({ occurrence: group, binding });
  }

  function cachedDirect(summary: Summary, name: string): readonly Item[] {
    let cache = summary.directItems;
    if (!cache) summary.directItems = cache = new Map();
    const hit = cache.get(name);
    if (hit) return hit;

    const items: Item[] = [];
    pushDirect(summary.scope, summary.binding, name, items);
    cache.set(name, items);
    return items;
  }

  function* groupSources(
    starts: readonly Summary[],
    shapeOnly: boolean,
    parent?: Summary,
  ): Generator<Visit> {
    let deferred: Set<string> | undefined;
    let reuse = false;
    if (parent && starts.length > 1) {
      let key = shapeOnly ? 's' : 'f';
      for (const child of starts) key += '/' + child.scope.id + '.' + child.binding.id;
      deferred = groupedChildNames.get(key);
      if (deferred) {
        if (!deferred.size && !parent.scope.direct) return;
        reuse = true;
      } else groupedChildNames.set(key, (deferred = new Set()));
    }

    type Source = Summary | Item;
    interface Contributors {
      first: Source;
      branch?: Summary;
      others?: Source[];
      shared?: boolean;
    }
    const groups = new Map<string, Contributors>();
    const seen = new Set<Summary>();
    if (parent) seen.add(parent);

    function add(name: string, source: Source, branch: Source) {
      if (
        parent &&
        (reuse || starts.length === 1) &&
        !directHas(parent.scope, name) &&
        !deferred?.has(name)
      ) {
        return;
      }

      const child = 'occurrence' in branch ? undefined : branch;
      const group = groups.get(name);
      if (!group) groups.set(name, { first: source, branch: child });
      else {
        if (child) {
          group.branch ??= child;
          if (group.branch !== child) group.shared = true;
        }
        (group.others ??= []).push(source);
      }
    }

    function probeLeaves(current: Summary, branch: Source): boolean {
      const direct = parent?.scope.direct;
      const count = (direct?.size ?? 0) + deferred!.size;
      const work = count * Math.ceil(Math.log2(count + 1));
      if (work >= current.scope.selections) return false;

      spend(1 + work);
      const index = leafIndex(current.scope);
      const matches: number[] = [];
      for (const name of direct?.keys() ?? []) {
        const slot = index.get(name);
        if (slot !== undefined) matches.push(slot);
      }

      for (const name of deferred!) {
        if (direct?.has(name)) continue;
        const slot = index.get(name);
        if (slot !== undefined) matches.push(slot);
      }

      matches.sort((a, b) => a - b);
      for (const slot of matches) {
        const field = current.scope.leaves!.fields[slot];
        add(field.alias ?? field.name, current, branch);
      }

      return true;
    }

    function pushMixed(summary: Summary, into: Source[]) {
      const order = summary.scope.order!;
      for (let i = order.length - 1; i >= 0; i--) {
        const entry = order[i];
        if (typeof entry === 'number') {
          const child = summary.positions![entry];
          if (child) into.push(child);
        } else into.push({ occurrence: entry, binding: summary.binding });
      }
    }

    const pending: Source[] = [];
    const branches: Source[] = [];
    if (parent?.positions) pushMixed(parent, branches);
    for (const branch of branches.length ? branches.reverse() : starts) {
      pending.push(branch);
      while (pending.length) {
        const current = pending.pop()!;
        if ('occurrence' in current) {
          const { field } = current.occurrence;
          add(field.alias ?? field.name, current, branch);
          continue;
        }

        if (seen.has(current)) continue;
        seen.add(current);
        if (reuse && current.scope.leaves && probeLeaves(current, branch)) continue;
        chargeScan(current.scope);
        if (current.positions) {
          pushMixed(current, pending);
          continue;
        }

        for (const name of namesOf(current.scope)) add(name, current, branch);
        const members = current.children;
        for (let i = members.length - 1; i >= 0; i--) pending.push(members[i]);
      }
    }

    for (const [name, group] of groups) {
      if (parent) {
        if (!group.others) continue;
        if (directHas(parent.scope, name)) {
          if (!reuse && group.shared) deferred?.add(name);
        } else if (!group.shared || (reuse && !deferred?.delete(name))) continue;
      } else if (!group.others) {
        // NOTE(@kitten): A repeated name within one root keeps its position in the union.
        const source = group.first;
        if ('occurrence' in source || !Array.isArray(source.scope.direct?.get(name))) continue;
      }

      const items: Item[] = [];
      const append = (source: Source) => {
        if ('occurrence' in source) items.push(source);
        else for (const item of cachedDirect(source, name)) items.push(item);
      };
      append(group.first);
      if (group.others) for (const source of group.others) append(source);
      if (items.length === 2) {
        const visit = comparePair(name, items[0], items[1], shapeOnly);
        if (visit) yield visit;
      } else yield* classify(name, items, shapeOnly);
    }

    // NOTE(@kitten): A successful union also checks each single-child suffix for those names.
    if (parent && starts.length === 1 && !shapeOnly && !reported.size && !spreadReported.size) {
      for (const child of seen) {
        if (child.children.length === 1 && coversNames(parent.scope, child.scope)) {
          child.full = true;
        }
      }
    }
  }

  function coversNames(parent: Scope, child: Scope): boolean {
    if (!parent.direct || !child.direct || child.direct.size > parent.direct.size) return false;
    for (const name of child.direct.keys()) if (!parent.direct.has(name)) return false;
    return true;
  }

  function forwardsOneTarget(scope: Scope): boolean {
    const first = scope.spreads[0];
    if (!first) return false;
    if (!('kind' in first)) return scope.spreads.length === 1;
    if (argumentTargets.has(first.name)) return false;
    return (scope.forwarding ??= scope.spreads.every(
      spread => 'kind' in spread && spread.name === first.name,
    ));
  }

  function findSpreadConflict(roots: readonly Root[]): string | undefined {
    if (!useArguments) return;
    if (roots.length === 1) {
      const cached = roots[0].binding.standalone?.get(roots[0].scope);
      if (cached !== undefined) return cached ?? undefined;
    }

    const values = new Map<string, Intern>();
    const seen = new Map<Binding, Set<Scope>>();
    const pending: (Root & { index: number })[] = [];
    const prefix: Root[] = [];
    let standalone = roots.length === 1;

    function failed(name: string): string {
      for (const { scope, binding } of prefix) {
        (binding.standalone ??= new Map()).set(scope, name);
      }

      return name;
    }

    for (const root of roots) {
      pending.push({ ...root, index: 0 });
      while (pending.length) {
        const frame = pending[pending.length - 1];
        const { scope, binding } = frame;
        if (!frame.index) {
          let visited = seen.get(binding);
          if (!visited) seen.set(binding, (visited = new Set()));
          if (visited.has(scope)) {
            pending.pop();
            continue;
          }

          if (standalone) {
            const cached = binding.standalone?.get(scope);
            if (cached) return failed(cached);
            if (cached === null) {
              pending.pop();
              continue;
            }

            prefix.push(frame);
            standalone = forwardsOneTarget(scope);
          }

          visited.add(scope);
          if (scanned.has(scope)) spend(1 + scope.spreads.length);
          else scanned.add(scope);
          account(scope);
        }

        if (frame.index === scope.spreads.length) {
          pending.pop();
          continue;
        }

        const slot = frame.index++;
        const spread = scope.spreads[slot];
        if (!('kind' in spread)) {
          pending.push({ scope: spread, binding, index: 0 });
          continue;
        }

        const read = readSpread(scope, slot, spread, binding);
        const prior = values.get(spread.name);
        if (prior && prior !== read.intern) return failed(spread.name);
        if (!prior) values.set(spread.name, read.intern);
        const target = fragments.get(spread.name);
        if (target && read.binding) {
          pending.push({ scope: target, binding: read.binding, index: 0 });
        }
      }
    }

    // NOTE(@kitten): Every reachable subset of a conflict-free closure is conflict-free alone.
    for (const [binding, scopes] of seen) {
      const checked = (binding.standalone ??= new Map());
      for (const scope of scopes) checked.set(scope, null);
    }
  }

  // NOTE(@kitten): Rank only the parent's names, even when a wide fragment comes first.
  function orderAcrossChild(groups: ResponseGroups, child: Scope, before: number) {
    spend(groups.size * Math.ceil(Math.log2(groups.size + 1)));
    const ranked = [];
    for (const entry of groups) {
      const [name, group] = entry;
      const first = Array.isArray(group) ? group[0] : group;
      let rank = -1;
      if (first.id > before) {
        const fields = child.direct?.get(name);
        const field = Array.isArray(fields) ? fields[0] : fields;
        rank = (child.leaves ? leafIndex(child).get(name) : field?.id) ?? Number.MAX_SAFE_INTEGER;
      }
      ranked.push({ entry, rank });
    }

    ranked.sort((left, right) => left.rank - right.rank);
    return ranked.map(item => item.entry);
  }

  function* classifySummary(summary: Summary, shapeOnly: boolean): Generator<Visit> {
    if (shapeOnly ? summary.shape : summary.full) return;
    if (shapeOnly) summary.shape = true;
    else summary.full = true;

    const { children } = summary;
    if (!children.length) {
      const groups = summary.scope.direct;
      if (!summary.scope.collision || !groups) return;
      chargeScan(summary.scope);
      for (const [name, group] of groups) {
        if (!Array.isArray(group)) continue;
        if (group.length === 2) {
          const visit = comparePair(
            name,
            { occurrence: group[0], binding: summary.binding },
            { occurrence: group[1], binding: summary.binding },
            shapeOnly,
          );
          if (visit) yield visit;
          continue;
        }
        const all: Item[] = [];
        for (const occurrence of group) all.push({ occurrence, binding: summary.binding });
        if (all.length > 1) yield* classify(name, all, shapeOnly);
      }
      return;
    }

    if (children.length === 1 && !summary.scope.direct) return;
    chargeScan(summary.scope);
    if (children.length === 1 && !children[0].children.length && summary.scope.direct) {
      const child = children[0];
      let beforeChild = -1;
      let reached = false;
      let groups: Iterable<[string, Group]> = summary.scope.direct;
      for (const entry of summary.scope.order!) {
        if (typeof entry === 'number') {
          if (summary.positions![entry]) reached = true;
        } else if (!reached) beforeChild = entry.id;
        else {
          if (summary.scope.direct.size > 1) {
            groups = orderAcrossChild(summary.scope.direct, child.scope, beforeChild);
          }
          break;
        }
      }

      for (const [name, group] of groups) {
        const proto = child.leafProto?.get(name);
        if (
          proto &&
          !Array.isArray(group) &&
          group.field.name === proto.field.name &&
          group.type === proto.type &&
          group.parent === proto.parent &&
          !group.children &&
          !group.field.arguments.length
        ) {
          chargeOnce({ occurrence: group, binding: summary.binding });
          continue;
        }
        const theirs = directHas(child.scope, name) ? cachedDirect(child, name) : undefined;
        if (!theirs && !Array.isArray(group)) continue;
        if (!Array.isArray(group) && theirs?.length === 1) {
          const ours = { occurrence: group, binding: summary.binding };
          const directFirst = group.id <= beforeChild;
          const visit = comparePair(
            name,
            directFirst ? ours : theirs[0],
            directFirst ? theirs[0] : ours,
            shapeOnly,
          );
          if (visit) yield visit;
          else if (
            visit !== false &&
            !shapeOnly &&
            !group.children &&
            !group.field.arguments.length &&
            !theirs[0].occurrence.children &&
            !theirs[0].occurrence.field.arguments.length
          ) {
            (child.leafProto ??= new Map()).set(name, theirs[0].occurrence);
          }
          continue;
        }
        const all: Item[] = [];
        const ours = cachedDirect(summary, name);
        for (const item of ours) if (item.occurrence.id <= beforeChild) all.push(item);
        if (theirs) for (const item of theirs) all.push(item);
        for (const item of ours) if (item.occurrence.id > beforeChild) all.push(item);
        if (all.length > 1) yield* classify(name, all, shapeOnly);
      }

      return;
    }

    if (children.length === 1 && !mayShareName(summary.scope)) return;
    yield* groupSources(children, shapeOnly, summary);
  }

  function* inspect(visit: Visit): Generator<Visit> {
    const { roots: rootsToVisit, shapeOnly } = visit;
    if (!rootsToVisit.length) return;
    if (rootsToVisit.length === 1 && rootsToVisit[0].scope.leaves) return;

    const unique: Root[] = [];
    const seenRoots = new Map<number, Set<Binding>>();
    let key = shapeOnly ? 's' : 'f';
    for (const root of rootsToVisit) {
      let bindings = seenRoots.get(root.scope.id);
      if (!bindings) seenRoots.set(root.scope.id, (bindings = new Set()));
      if (bindings.has(root.binding)) continue;
      bindings.add(root.binding);
      unique.push(root);
      key += '/' + root.scope.id + '.' + root.binding.id;
    }

    const cached = memo.get(key);
    if (cached !== undefined) {
      visit.blocked = cached;
      return;
    }

    // NOTE(@kitten): Every descent on an acyclic path consumes a distinct authored scope.
    if (stack.length > scopes.length) abort();
    if (unique.length > 1) spend(unique.length);
    memo.set(key, false);

    if (useArguments) {
      let conflict: string | undefined;
      if (shapeOnly) {
        for (const root of unique) {
          conflict = findSpreadConflict([root]);
          if (conflict) break;
        }
      } else conflict = findSpreadConflict(unique);

      if (conflict) {
        visit.blocked = true;
        memo.set(key, true);
        emitSpread(conflict);
        return;
      }
    }

    const built = unique.map(buildSummary);
    if (built.length > 1) yield* groupSources(built, shapeOnly);
    for (const summary of built) yield* classifySummary(summary, shapeOnly);
  }

  const seenSpreadLists = new Set<string>();
  function pureSpreadKey(scope: Scope): string | undefined {
    if (useArguments || scope.direct?.size || scope.leaves || !scope.spreads.length) return;
    let key = '';
    for (const spread of scope.spreads) {
      if (!('kind' in spread)) return;
      key += spread.name + ';';
    }
    return key;
  }

  function reuseLeafParent(scope: Scope): boolean {
    if (scope.spreads.length !== 1 || !scope.direct?.size) return false;

    const spread = scope.spreads[0];
    if (!('kind' in spread)) return false;

    const target = fragments.get(spread.name);
    if (!target || target.spreads.length) return false;

    const binding = rootBinding(scope.home);
    const next = useArguments ? readSpread(scope, 0, spread, binding).binding : binding;
    const summary = next ? summaries.get(next)?.get(target.id) : undefined;
    const proto = summary?.leafProto;
    if (!proto?.size) return false;
    for (const [name, group] of scope.direct) {
      const known = proto.get(name);
      if (
        Array.isArray(group) ||
        !known ||
        group.field.name !== known.field.name ||
        group.type !== known.type ||
        group.parent !== known.parent ||
        group.children ||
        known.children ||
        group.field.arguments.length ||
        known.field.arguments.length
      ) {
        return false;
      }
    }

    for (const group of scope.direct.values()) chargeOccurrence(binding, (group as Occurrence).id);
    return true;
  }

  // NOTE(@kitten): An acyclic chain has distinct targets. Only sibling calls can disagree.
  function checkForwardingChain(scope: Scope): boolean {
    const pending: Scope[] = [];
    let current = scope;
    while (current.spreads.length && current.forwardingResult === undefined) {
      // NOTE(@kitten): A revisit during descent or after an ineligible tail uses the general walk.
      current.forwardingResult = false;
      const first = current.spreads[0];
      if (current.direct || !current.home?.variables.length || !('kind' in first)) return false;

      const target = fragments.get(first.name);
      if (!target || fragments.get(current.home.name) !== current) return false;
      for (const spread of current.spreads) {
        if (!('kind' in spread) || spread.name !== first.name) return false;
      }

      account(current);
      pending.push(current);
      current = target;
    }

    if (current.forwardingResult === false) return false;

    let conflict = current.forwardingResult ?? null;
    while (pending.length) {
      const caller = pending.pop()!;
      const locals = rootBinding(caller.home).locals;
      const spreads = caller.spreads as readonly FragmentSpread[];
      const first = internArguments(spreads[0].arguments, locals);
      for (let i = 1; !conflict && i < spreads.length; i++) {
        if (internArguments(spreads[i].arguments, locals) !== first) conflict = spreads[i].name;
      }

      caller.forwardingResult = conflict;
    }

    if (conflict) emitSpread(conflict);
    return true;
  }

  function* standaloneScopes(): Generator<Scope> {
    const suffixes = new Set<Scope>();
    for (const scope of scopes) {
      if (scope.enclosing || !scope.home || !scope.direct || !forwardsOneTarget(scope)) continue;

      const spread = scope.spreads[0];
      const target = 'kind' in spread ? fragments.get(spread.name) : undefined;
      if (
        target?.spreads.length &&
        forwardsOneTarget(target) &&
        !target.home?.variables.length &&
        coversNames(scope, target)
      ) {
        suffixes.add(target);
      }
    }

    for (const scope of scopes) if (!suffixes.has(scope)) yield scope;
    yield* suffixes;
  }

  const stack: Generator<Visit>[] = [];
  for (const scope of standaloneScopes()) {
    if (!groupable(scope)) continue;
    account(scope);
    if (
      useArguments &&
      !scope.enclosing &&
      !scope.direct &&
      scope.home?.variables.length &&
      checkForwardingChain(scope)
    ) {
      continue;
    }

    const spreadKey = pureSpreadKey(scope);
    if (spreadKey) {
      if (seenSpreadLists.has(spreadKey)) continue;
      seenSpreadLists.add(spreadKey);
    } else if (reuseLeafParent(scope)) continue;
    stack.push(inspect({ roots: [{ scope, binding: rootBinding(scope.home) }], shapeOnly: false }));
    while (stack.length) {
      const next = stack[stack.length - 1].next();
      if (next.done) stack.pop();
      else stack.push(inspect(next.value));
    }
  }
}
