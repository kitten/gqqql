// @ref LLP 0008#design-notes
import {
  EMPTY,
  Kind,
  type Argument,
  type Field,
  type Fragment,
  type FragmentSpread,
  type ObjectField,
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

const enum Comparison {
  ShapeOnly,
  Full,
}

interface Scope {
  readonly id: number;
  readonly enclosing: Scope | undefined;
  readonly selections: number;
  direct?: ResponseGroups;
  readonly spreads: (Scope | FragmentSpread)[];
  readonly home: Fragment | undefined;
  fields?: ResponseGroups;
  shared?: SpreadIndex;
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

type NamedValue = Argument | ObjectField;
type Entries = readonly NamedValue[] | readonly Value[];

function sameNamedValues(
  left: readonly NamedValue[],
  right: readonly NamedValue[],
  spend: (work: number) => void,
  leftLocals?: Locals,
  rightLocals?: Locals,
): boolean {
  if (left === right && leftLocals === rightLocals) return true;
  if (left.length !== right.length) return false;
  if (!left.length) return true;
  spend(left.length);
  type Frame = {
    left: Entries;
    right: Entries;
    index: number;
    byName: Map<string, Value> | undefined;
  };
  const stack: Frame[] = [{ left, right, index: 0, byName: undefined }];
  while (stack.length) {
    const frame = stack[stack.length - 1];
    if (frame.index === frame.left.length) {
      stack.pop();
      continue;
    }
    const index = frame.index++;
    const entry = frame.left[index];
    let a: Value;
    let b: Value | undefined;
    if (entry.kind === Kind.Argument || entry.kind === Kind.ObjectField) {
      const fields = frame.right as readonly NamedValue[];
      a = entry.value;
      if (entry.name === fields[index].name) b = fields[index].value;
      else {
        if (!frame.byName) {
          frame.byName = new Map();
          for (let i = fields.length - 1; i >= 0; i--) {
            frame.byName.set(fields[i].name, fields[i].value);
          }
        }
        b = frame.byName.get(entry.name);
      }
    } else {
      a = entry;
      b = frame.right[index] as Value;
    }
    if (!b || a.kind !== b.kind) return false;
    if (a === b && leftLocals === rightLocals) continue;
    if (a.kind === Kind.Variable && b.kind === Kind.Variable) {
      if ((leftLocals?.get(a.name) ?? a.name) !== (rightLocals?.get(b.name) ?? b.name)) {
        return false;
      }
    } else if (a.kind === Kind.List && b.kind === Kind.List) {
      if (a.items.length !== b.items.length) return false;
      spend(a.items.length);
      stack.push({ left: a.items, right: b.items, index: 0, byName: undefined });
    } else if (a.kind === Kind.Object && b.kind === Kind.Object) {
      if (a.fields === b.fields && leftLocals === rightLocals) continue;
      if (a.fields.length !== b.fields.length) return false;
      if (a.fields.length) spend(a.fields.length);
      stack.push({ left: a.fields, right: b.fields, index: 0, byName: undefined });
    } else if ('value' in a && 'value' in b && a.value !== b.value) return false;
  }

  return true;
}

function compatibleTypes(
  schema: Schema,
  left: TypeRef | undefined,
  right: TypeRef | undefined,
): boolean {
  while (left && right) {
    if (left.kind !== right.kind) return false;
    if (left.kind === Kind.NamedType && right.kind === Kind.NamedType) {
      if (left.name === right.name) return true;
      return (
        isCompositeType(schema.types.get(left.name)) &&
        isCompositeType(schema.types.get(right.name))
      );
    }
    if (left.kind === Kind.NamedType || right.kind === Kind.NamedType) return false;
    left = left.type;
    right = right.type;
  }
  return true;
}

interface SpreadIndex {
  children?: Map<string, SpreadIndex>;
  fields?: ResponseGroups;
  checked?: SpreadIndex;
}

function directFields(scope: Scope): ResponseGroups {
  const direct = (scope.direct ??= new Map());
  const leaves = scope.leaves;
  if (leaves) {
    scope.leaves = undefined;
    const { start, fields, parent, types } = leaves;
    for (let i = 0; i < fields.length; i++) {
      const field = fields[i];
      direct.set(field.alias ?? field.name, {
        id: start + i,
        field,
        parent,
        type: types[i],
        children: undefined,
      });
    }
  }
  return direct;
}

function collectFields(
  scope: Scope,
  fragments: ReadonlyMap<string, Scope>,
  root: SpreadIndex,
  visited: Uint32Array,
  spend: (work: number) => void,
): ResponseGroups {
  if (scope.spreads.length === 0) return directFields(scope);
  if (scope.fields) return scope.fields;
  spend(1 + scope.selections);
  let shared: SpreadIndex | undefined;
  if (!scope.direct?.size) {
    shared = root;
    for (const spread of scope.spreads) {
      if (!('kind' in spread)) {
        shared = undefined;
        break;
      }
      const children: Map<string, SpreadIndex> = (shared.children ??= new Map());
      let entry = children.get(spread.name);
      if (!entry) children.set(spread.name, (entry = {}));
      shared = entry;
    }
    if (shared) {
      scope.shared = shared;
      if (shared.fields) return (scope.fields = shared.fields);
    }
  }
  const groups: ResponseGroups = new Map();
  // @ref LLP 0008#field-merge-scope-visitation
  visited[scope.id >>> 5] = 1 << (scope.id & 31);
  const pending = [scope];
  for (let index = 0; index < pending.length; index++) {
    const current = pending[index];
    if (index) spend(1 + current.selections);
    if (current.direct || current.leaves) {
      for (const [name, fields] of directFields(current)) {
        addGroup(groups, name, fields);
      }
    }
    for (const spread of current.spreads) {
      const target = 'kind' in spread ? fragments.get(spread.name) : spread;
      if (!target) continue;

      const word = target.id >>> 5;
      const mask = 1 << (target.id & 31);
      if (visited[word] & mask) continue;
      visited[word] |= mask;
      pending.push(target);
    }
  }

  for (const member of pending) visited[member.id >>> 5] = 0;
  if (shared) shared.fields = groups;
  return (scope.fields = groups);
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

function mutuallyExclusive(left: Occurrence, right: Occurrence): boolean {
  return (
    left.parent?.kind === Kind.ObjectType &&
    right.parent?.kind === Kind.ObjectType &&
    left.parent !== right.parent
  );
}

function fieldConflict(
  left: Occurrence,
  right: Occurrence,
  spend: (work: number) => void,
  a?: Locals,
  b?: Locals,
): string | undefined {
  if (left.field.name !== right.field.name) {
    return (
      '"' +
      documentName(left.field.name) +
      '" and "' +
      documentName(right.field.name) +
      '" are different fields'
    );
  }
  if (!sameNamedValues(left.field.arguments, right.field.arguments, spend, a, b)) {
    return 'they have different arguments';
  }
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

function compareGroups<T extends object>(
  left: ResponseGroups<T>,
  right: ResponseGroups<T> | undefined,
  exclusive: boolean,
  compare: (name: string, a: T, b: T, exclusive: boolean) => boolean | void,
): boolean {
  for (const [name, group] of left) {
    if (!right) {
      if (!Array.isArray(group)) continue;
      for (let i = 1; i < group.length; i++) {
        for (let j = 0; j < i; j++) {
          if (compare(name, group[j], group[i], false) === false) return false;
        }
      }
    } else {
      const other = right.get(name);
      if (!other) continue;
      const leftCount = Array.isArray(group) ? group.length : 1;
      const rightCount = Array.isArray(other) ? other.length : 1;
      for (let i = 0; i < leftCount; i++) {
        const first = Array.isArray(group) ? group[i] : group;
        for (let j = 0; j < rightCount; j++) {
          const second = Array.isArray(other) ? other[j] : other;
          if (compare(name, first, second, exclusive) === false) return false;
        }
      }
    }
  }
  return true;
}

const mergeWorkLimit = 500_000;

export function createMerging(context: RuleContext, workLimitError: () => ErrorRecord) {
  const compare = comparisonBudget(context.mergeComparisonLimit);
  let remaining = mergeWorkLimit;
  function spend(work: number) {
    if ((remaining -= work) < 0) throw new AdmissionRejection(workLimitError());
  }
  function charge() {
    compare?.();
    spend(2);
  }
  const edges = context.fragmentArguments ? new Map<string, Set<string>>() : undefined;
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
        addGroup((scope.direct ??= new Map()), node.alias ?? node.name, {
          id: nextId++,
          field: node,
          parent,
          type: field?.type,
          children,
        });
      } else if (node.kind === Kind.InlineFragment) {
        scope.spreads.push(addScope(node.selectionSet, scope.home));
      } else if (node.kind === Kind.FragmentSpread) {
        scope.spreads.push(node);
        if (edges && scope.home) {
          let targets = edges.get(scope.home.name);
          if (!targets) edges.set(scope.home.name, (targets = new Set()));
          targets.add(node.name);
        }
      }
      if (
        !edges &&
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
      if (edges) {
        checkScopedFieldMerging(
          context.schema,
          scopes,
          fragments,
          edges,
          context.report,
          charge,
          spend,
        );
      } else compareScopes(context.schema, scopes, fragments, context.report, charge, spend);
    },
  };
}

function compareScopes(
  schema: Schema,
  scopes: readonly Scope[],
  fragments: ReadonlyMap<string, Scope>,
  report: RuleContext['report'],
  charge: () => void,
  spend: (work: number) => void,
) {
  const compared: Map<Occurrence, Comparison>[] = [];
  const spreadIndex: SpreadIndex = {};
  const pending: { left: Scope; right: Scope; exclusive: boolean }[] = [];

  function compare(name: string, left: Occurrence, right: Occurrence, inherited: boolean): void {
    charge();
    if (left === right) return;
    if (left.id > right.id) [left, right] = [right, left];

    const exclusive = inherited || mutuallyExclusive(left, right);
    const pairs = (compared[left.id] ??= new Map());
    const previous = pairs.get(right);
    // NOTE(@kitten): Mark the pair before visiting its children.
    if (previous === Comparison.Full || (previous === Comparison.ShapeOnly && exclusive)) return;
    pairs.set(right, exclusive ? Comparison.ShapeOnly : Comparison.Full);

    const conflict =
      previous === undefined && !compatibleTypes(schema, left.type, right.type)
        ? shapeConflict
        : !exclusive && fieldConflict(left, right, spend);
    if (conflict) {
      if (conflict === shapeConflict) pairs.set(right, Comparison.Full);
      reportConflict(report, name, conflict, left, right);
    } else if (left.children && right.children && left.children !== right.children) {
      pending.push({ left: left.children, right: right.children, exclusive });
    }
  }

  const visited = new Uint32Array(Math.ceil(scopes.length / 32));
  for (const scope of scopes) {
    if (scope.leaves) continue;

    const groups = collectFields(scope, fragments, spreadIndex, visited, spend);
    if (scope.shared) {
      if (scope.shared.checked === spreadIndex) continue;
      scope.shared.checked = spreadIndex;
    }
    compareGroups(groups, undefined, false, compare);
    let pair: (typeof pending)[number] | undefined;
    while ((pair = pending.pop())) {
      const { left, right, exclusive } = pair;
      const leftFields = collectFields(left, fragments, spreadIndex, visited, spend);
      const rightFields = collectFields(right, fragments, spreadIndex, visited, spend);
      spend(leftFields.size);
      compareGroups(leftFields, rightFields, exclusive, compare);
    }
  }
}

type Locals = ReadonlyMap<string, string>;

interface Binding {
  readonly home: Fragment | undefined;
  readonly caller: Binding | undefined;
  readonly invoked: boolean;
  readonly locals: Locals;
  readonly ancestors: ReadonlySet<string>;
  readonly views: Map<Scope, ScopedView>;
}

interface ScopedView {
  readonly site: Scope;
  readonly binding: Binding;
  collected?: ScopedMembers;
}

interface ScopedOccurrence {
  readonly occurrence: Occurrence;
  readonly binding: Binding;
}

interface ScopedMembers {
  readonly fields: ResponseGroups<ScopedOccurrence>;
  readonly spreads: Map<string, string>;
  readonly conflicted: boolean;
}

interface StructuralMembers {
  readonly children: Map<string, Scope[]>;
  readonly spreads: Set<string>;
  readonly fields: Set<string>;
  readonly arguments: Set<string>;
}

interface MatchedSites {
  readonly left: Scope;
  readonly right: Scope;
  readonly parents: MatchedSites[];
}

function spreadArguments(
  args: readonly Argument[],
  locals: Locals,
  spend: (work: number) => void,
): { key: string; usesLocal: boolean } {
  let usesLocal = false;
  type Frame = { items: Entries; fields: readonly NamedValue[] | undefined; parts: string[] };
  const stack: Frame[] = [{ items: args, fields: args, parts: [] }];
  spend(args.length);
  for (;;) {
    const { items, fields, parts } = stack[stack.length - 1];
    const index = parts.length;
    if (index === items.length) {
      stack.pop();
      const ordered = fields
        ? fields
            .map(({ name }, i) => [name, parts[i]] as const)
            .sort(([a], [b]) => (a < b ? -1 : Number(a > b)))
            .map(([name, part]) => '[' + JSON.stringify(name) + ',' + part + ']')
        : parts;
      const key = '[' + ordered.join(',') + ']';
      if (!stack.length) return { key, usesLocal };
      stack[stack.length - 1].parts.push(
        '[' + (fields ? Kind.Object : Kind.List) + ',' + key + ']',
      );
      continue;
    }
    if (fields) spend(fields[index].name.length);
    const value = fields ? fields[index].value : (items[index] as Value);
    switch (value.kind) {
      case Kind.Variable: {
        spend(value.name.length);
        const local = locals.get(value.name);
        if (local !== undefined) usesLocal = true;
        parts.push(JSON.stringify([value.kind, local ?? value.name]));
        break;
      }
      case Kind.Object:
        spend(value.fields.length);
        stack.push({ items: value.fields, fields: value.fields, parts: [] });
        break;
      case Kind.List:
        spend(value.items.length);
        stack.push({ items: value.items, fields: undefined, parts: [] });
        break;
      case Kind.Null:
        parts.push('[' + value.kind + ']');
        break;
      default:
        if (typeof value.value === 'string') spend(value.value.length);
        parts.push(JSON.stringify([value.kind, value.value]));
    }
  }
}

function checkScopedFieldMerging(
  schema: Schema,
  sites: readonly Scope[],
  fragments: ReadonlyMap<string, Scope>,
  edges: ReadonlyMap<string, ReadonlySet<string>>,
  report: (message: string, coordinate?: string) => void,
  charge: () => void,
  spend: (work: number) => void,
): void {
  const roots = new Map<Fragment | undefined, Binding>();
  const bindings = new Map<string, Map<string, Binding>>();
  const reachable = new Map<string, Set<string>>();
  let nextBinding = 0;

  function makeBinding(definition?: Fragment, source?: Binding, caller?: Binding): Binding {
    if (definition) spend(1 + (source?.ancestors.size ?? 0) + definition.variables.length);
    const id = nextBinding++;
    return {
      home: definition,
      caller,
      invoked: source !== undefined,
      locals: new Map(
        definition?.variables.map(variable => [variable.name, '\0' + id + ':' + variable.name]),
      ),
      ancestors:
        definition === undefined
          ? new Set()
          : new Set([...(source?.ancestors ?? []), definition.name]),
      views: new Map(),
    };
  }

  function view(site: Scope, binding: Binding): ScopedView {
    let result = binding.views.get(site);
    if (!result) binding.views.set(site, (result = { site, binding }));
    return result;
  }

  function collect(input: ScopedView): ScopedMembers {
    if (input.collected) return input.collected;

    const fields: ResponseGroups<ScopedOccurrence> = new Map();
    const spreads = new Map<string, string>();
    const pending = [input];
    for (let index = 0; index < pending.length; index++) {
      const { site, binding } = pending[index];
      spend(1 + site.selections);
      for (const [name, group] of site.direct ?? EMPTY) {
        if (Array.isArray(group)) {
          for (const occurrence of group) addGroup(fields, name, { occurrence, binding });
        } else addGroup(fields, name, { occurrence: group, binding });
      }

      for (const node of site.spreads) {
        if (!('kind' in node)) pending.push(view(node, binding));
        else {
          if (binding.ancestors.has(node.name)) continue;

          const { key, usesLocal } = spreadArguments(node.arguments, binding.locals, spend);
          const prior = spreads.get(node.name);
          if (prior !== undefined) {
            if (prior !== key) {
              report(spreadConflict(node.name));
              return (input.collected = { fields, spreads, conflicted: true });
            }
            continue;
          }
          spreads.set(node.name, key);
          const fragment = fragments.get(node.name);
          if (!fragment) continue;

          let variants = bindings.get(node.name);
          if (!variants) bindings.set(node.name, (variants = new Map()));
          let target = variants.get(key);
          if (!target) {
            variants.set(
              key,
              (target = makeBinding(fragment.home, binding, usesLocal ? binding : undefined)),
            );
          }
          pending.push(view(fragment, target));
        }
      }
    }

    return (input.collected = { fields, spreads, conflicted: false });
  }

  const compared = new Map<ScopedView, Set<ScopedView>>();
  const relative = new Map<number, number>();
  const pending: { left: ScopedView; right: ScopedView; exclusive: boolean }[] = [];
  const structural = new Map<Scope, StructuralMembers>();
  const paired = new Map<number, readonly [ReadonlySet<string>, ReadonlySet<string>]>();

  function descendants(home: string): ReadonlySet<string> {
    let result = reachable.get(home);
    if (result) return result;

    const direct = edges.get(home);
    if (direct) spend(direct.size);
    result = new Set(direct);
    for (const name of result) {
      const targets = edges.get(name);
      if (!targets) continue;
      spend(targets.size);
      for (const target of targets) result.add(target);
    }

    reachable.set(home, result);
    return result;
  }

  function mayReachBinding(binding: Binding, from: Binding, targets: ReadonlySet<string>): boolean {
    while (binding !== from) {
      spend(1);
      if (!binding.home || !targets.has(binding.home.name)) return false;
      if (!binding.caller) return binding.invoked;
      binding = binding.caller;
    }
    return true;
  }

  function structuralMembers(site: Scope): StructuralMembers {
    let result = structural.get(site);
    if (result) return result;
    result = { children: new Map(), spreads: new Set(), fields: new Set(), arguments: new Set() };
    const pending = new Set([site]);
    for (const current of pending) {
      spend(1 + current.selections);
      for (const spread of current.spreads) {
        if ('kind' in spread) {
          result.spreads.add(spread.name);
          const target = fragments.get(spread.name);
          if (target) pending.add(target);
        } else pending.add(spread);
      }

      for (const [name, group] of current.direct ?? EMPTY) {
        result.fields.add(name);
        for (const occurrence of Array.isArray(group) ? group : [group]) {
          if (occurrence.field.arguments.length) result.arguments.add(name);
          if (occurrence.children) {
            const children = result.children.get(name);
            if (children) children.push(occurrence.children);
            else result.children.set(name, [occurrence.children]);
          }
        }
      }
    }

    structural.set(site, result);
    return result;
  }

  function matchedTargets(
    left: Scope,
    right: Scope,
  ): readonly [ReadonlySet<string>, ReadonlySet<string>] {
    const root = left.id * sites.length + right.id;
    const saved = paired.get(root);
    if (saved) return saved;

    const leftTargets = new Set<string>();
    const rightTargets = new Set<string>();
    const pair = { left, right, parents: [] };
    const pending: MatchedSites[] = [pair];
    const seen = new Map<number, MatchedSites>([[root, pair]]);
    const observed = new Set<MatchedSites>();
    for (let index = 0; index < pending.length; index++) {
      const current = pending[index];
      const first = structuralMembers(current.left);
      const second = structuralMembers(current.right);
      spend(
        first.spreads.size + first.arguments.size + second.arguments.size + first.children.size,
      );
      for (const target of first.spreads) if (second.spreads.has(target)) observed.add(current);
      for (const name of first.arguments) if (second.fields.has(name)) observed.add(current);
      for (const name of second.arguments) if (first.fields.has(name)) observed.add(current);
      for (const [name, firstChildren] of first.children) {
        const secondChildren = second.children.get(name);
        if (!secondChildren) continue;
        for (const x of firstChildren) {
          for (const y of secondChildren) {
            charge();
            const key = x.id * sites.length + y.id;
            let child = seen.get(key);
            if (!child) {
              seen.set(key, (child = { left: x, right: y, parents: [] }));
              pending.push(child);
            }
            child.parents.push(current);
          }
        }
      }
    }

    for (const current of observed) {
      for (const parent of current.parents) observed.add(parent);
      const first = structuralMembers(current.left).spreads;
      const second = structuralMembers(current.right).spreads;
      spend(first.size + second.size);
      for (const target of first) leftTargets.add(target);
      for (const target of second) rightTargets.add(target);
    }

    const result = [leftTargets, rightTargets] as const;
    paired.set(root, result);
    return result;
  }

  function relativeMode(left: ScopedView, right: ScopedView, exclusive: boolean): number {
    if (exclusive) return 1;

    const a = left.site.home;
    const b = right.site.home;
    if (!a || !b) return 0;

    const fromLeft = descendants(a.name);
    const fromRight = descendants(b.name);
    if (fromLeft.has(a.name) || fromRight.has(b.name)) return 0;
    if (left.binding === right.binding) return 2;

    const leftMayMatch = mayReachBinding(right.binding, left.binding, fromLeft);
    const rightMayMatch = mayReachBinding(left.binding, right.binding, fromRight);
    if (!leftMayMatch && !rightMayMatch) return 4;

    const [leftTargets, rightTargets] = matchedTargets(left.site, right.site);
    return (leftMayMatch && mayReachBinding(right.binding, left.binding, leftTargets)) ||
      (rightMayMatch && mayReachBinding(left.binding, right.binding, rightTargets))
      ? 0
      : 4;
  }

  function compare(
    name: string,
    a: ScopedOccurrence,
    b: ScopedOccurrence,
    inherited: boolean,
  ): boolean {
    charge();
    const left = a.occurrence;
    const right = b.occurrence;
    const exclusive = inherited || mutuallyExclusive(left, right);
    const conflict = !compatibleTypes(schema, left.type, right.type)
      ? shapeConflict
      : !exclusive && fieldConflict(left, right, spend, a.binding.locals, b.binding.locals);
    if (conflict) {
      reportConflict(report, name, conflict, left, right);
      return false;
    }
    if (
      left.children &&
      right.children &&
      (left.children !== right.children || a.binding !== b.binding)
    ) {
      pending.push({
        left: view(left.children, a.binding),
        right: view(right.children, b.binding),
        exclusive,
      });
    }
    return true;
  }

  site: for (const site of sites) {
    pending.length = 0;
    let binding = roots.get(site.home);
    if (!binding) roots.set(site.home, (binding = makeBinding(site.home)));
    const { fields, conflicted } = collect(view(site, binding));
    if (conflicted || !compareGroups(fields, undefined, false, compare)) continue;

    let pair: (typeof pending)[number] | undefined;
    while ((pair = pending.pop())) {
      const { left, right, exclusive } = pair;
      const mode = relativeMode(left, right, exclusive);
      if (mode) {
        const sitePair =
          Math.min(left.site.id, right.site.id) * sites.length +
          Math.max(left.site.id, right.site.id);
        const previous = relative.get(sitePair) ?? 0;
        if (previous & mode) continue;
        relative.set(sitePair, previous | mode);
      } else {
        let partners = compared.get(left);
        if (!partners) compared.set(left, (partners = new Set()));
        if (partners.has(right) || compared.get(right)?.has(left)) continue;
        partners.add(right);
      }
      const leftMembers = collect(left);
      if (leftMembers.conflicted) continue site;

      const rightMembers = collect(right);
      if (rightMembers.conflicted) continue site;
      if (!exclusive) {
        spend(leftMembers.spreads.size);
        for (const [name, key] of leftMembers.spreads) {
          const other = rightMembers.spreads.get(name);
          if (other !== undefined && other !== key) {
            report(spreadConflict(name));
            continue site;
          }
        }
      }
      spend(leftMembers.fields.size);
      if (!compareGroups(leftMembers.fields, rightMembers.fields, exclusive, compare)) {
        continue site;
      }
    }
  }
}
