// @ref LLP 0008#design-notes
import { Kind, type Argument, type Document, type Field, type Fragment, type InlineFragment, type SelectionSet, type TypeRef, type Value } from '@gqqql/ast';
import { getField, isCompositeType, outputType, rootType, type CompositeType, type Schema } from '@gqqql/schema/internal';

type Group<T = Occurrence> = T | T[];
type ResponseGroups<T = Occurrence> = Map<string, Group<T>>;

export function mayMergeFields({ selections }: SelectionSet): boolean {
  if (selections.length === 0) return false;
  const first = selections[0];
  if (first.kind !== Kind.Field) return true;
  if (selections.length === 1) return false;
  const second = selections[1];
  if (second.kind !== Kind.Field) return true;
  const firstKey = first.alias ?? first.name;
  const secondKey = second.alias ?? second.name;
  if (firstKey === secondKey) return true;
  if (selections.length === 2) return false;

  const keys = new Set([firstKey, secondKey]);
  for (let index = 2; index < selections.length; index++) {
    const selection = selections[index];
    if (selection.kind !== Kind.Field) return true;
    const key = selection.alias ?? selection.name;
    if (keys.has(key)) return true;
    keys.add(key);
  }
  return false;
}

function addGroup<T extends { readonly field: Field }>(groups: ResponseGroups<T>, name: string, incoming: Group<T>): void {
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
  readonly direct: ResponseGroups;
  readonly spreads: (Scope | string)[];
  fields?: ResponseGroups;
  shared?: SpreadIndex;
}

interface Occurrence {
  readonly id: number;
  readonly field: Field;
  readonly parent: CompositeType | undefined;
  readonly type: TypeRef | undefined;
  readonly children: Scope | undefined;
  compared?: Map<number, Comparison>;
}

function sameNamedValues(
  left: readonly { readonly name: string; readonly value: Value }[],
  right: readonly { readonly name: string; readonly value: Value }[],
): boolean {
  if (left === right) return true;
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index++) {
    const item = left[index];
    const other = right[index].name === item.name
      ? right[index]
      : right.find(candidate => candidate.name === item.name);
    if (!other || !sameValue(item.value, other.value)) return false;
  }
  return true;
}

function sameValue(left: Value, right: Value): boolean {
  if (left === right) return true;
  switch (left.kind) {
    case Kind.Null:
      return right.kind === Kind.Null;
    case Kind.Variable:
      return right.kind === Kind.Variable && left.name === right.name;
    case Kind.List:
      return right.kind === Kind.List && left.items.length === right.items.length &&
        left.items.every((value, index) => sameValue(value, right.items[index]));
    case Kind.Object:
      return right.kind === Kind.Object && sameNamedValues(left.fields, right.fields);
    default:
      return right.kind === left.kind && left.value === right.value;
  }
}

function compatibleTypes(schema: Schema, left: TypeRef | undefined, right: TypeRef | undefined): boolean {
  while (left && right) {
    if (left.kind !== right.kind) return false;
    if (left.kind === Kind.NamedType && right.kind === Kind.NamedType) {
      if (left.name === right.name) return true;
      return isCompositeType(schema.types.get(left.name)) && isCompositeType(schema.types.get(right.name));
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
  checked?: boolean;
}

function collectFields(
  scope: Scope, fragments: ReadonlyMap<string, Scope>, root: SpreadIndex, visited: Uint32Array,
): ResponseGroups {
  if (scope.spreads.length === 0) return scope.direct;
  if (scope.fields) return scope.fields;
  let shared: SpreadIndex | undefined;
  if (scope.direct.size === 0) {
    shared = root;
    for (const spread of scope.spreads) {
      if (typeof spread !== 'string') { shared = undefined; break; }
      const children: Map<string, SpreadIndex> = shared.children ??= new Map();
      let entry = children.get(spread);
      if (!entry) children.set(spread, entry = {});
      shared = entry;
    }
    if (shared) {
      scope.shared = shared;
      if (shared.fields) return scope.fields = shared.fields;
    }
  }
  const groups: ResponseGroups = new Map();
  // @ref LLP 0008#field-merge-scope-visitation
  visited[scope.id >>> 5] = 1 << (scope.id & 31);
  const pending = [scope];
  for (let index = 0; index < pending.length; index++) {
    const current = pending[index];
    for (const [name, fields] of current.direct) {
      addGroup(groups, name, fields);
    }
    for (const spread of current.spreads) {
      const target = typeof spread === 'string' ? fragments.get(spread) : spread;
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
  return scope.fields = groups;
}

function spreadConflict(name: string): string {
  return 'Spreads of fragment ' + name + ' conflict because they have different arguments.';
}

function coordinate({ field, parent, type }: Pick<Occurrence, 'field' | 'parent' | 'type'>): string | undefined {
  if (parent && type && !field.name.startsWith('__')) return parent.name + '.' + field.name;
}

export function checkFieldMerging(
  schema: Schema,
  document: Document,
  report: (message: string, coordinate?: string) => void,
  fragmentArguments = false,
  charge?: () => void,
): void {
  if (fragmentArguments) {
    checkScopedFieldMerging(schema, document, report, charge);
    return;
  }
  let nextId = 0;
  const fragments = new Map<string, Scope>();
  const spreadIndex: SpreadIndex = {};
  const scopes: { set: SelectionSet; parent: CompositeType | undefined; scope: Scope }[] = [];

  function addScope(set: SelectionSet, parent: CompositeType | undefined): Scope {
    const scope: Scope = { id: scopes.length, direct: new Map(), spreads: [] };
    scopes.push({ set, parent, scope });
    return scope;
  }

  function condition(name: string): CompositeType | undefined {
    const type = schema.types.get(name);
    return isCompositeType(type) ? type : undefined;
  }

  for (const definition of document.definitions) {
    if (definition.kind === Kind.Operation) {
      addScope(definition.selectionSet, rootType(schema, definition.operation));
    } else if (definition.kind === Kind.Fragment) {
      const scope = addScope(definition.selectionSet, condition(definition.typeCondition));
      if (!fragments.has(definition.name)) fragments.set(definition.name, scope);
    }
  }

  for (let index = 0; index < scopes.length; index++) {
    const { set, parent, scope } = scopes[index];
    for (const selection of set.selections) {
      switch (selection.kind) {
        case Kind.Field: {
          const type = getField(schema, parent, selection.name)?.type;
          let children: Scope | undefined;
          if (selection.selectionSet) {
            const childType = type && outputType(schema, type);
            children = addScope(selection.selectionSet, isCompositeType(childType) ? childType : undefined);
          }
          const name = selection.alias ?? selection.name;
          addGroup(scope.direct, name, { id: nextId++, field: selection, parent, type, children });
          break;
        }
        case Kind.FragmentSpread:
          scope.spreads.push(selection.name);
          break;
        case Kind.InlineFragment:
          scope.spreads.push(addScope(
            selection.selectionSet,
            selection.typeCondition === null ? parent : condition(selection.typeCondition),
          ));
          break;
      }
    }
  }

  const pending: { left: Scope; right: Scope; exclusive: boolean }[] = [];

  function compare(name: string, left: Occurrence, right: Occurrence, inherited: boolean): void {
    charge?.();
    if (left === right) return;
    if (left.id > right.id) [left, right] = [right, left];

    const exclusive = inherited || (
      left.parent?.kind === Kind.ObjectType && right.parent?.kind === Kind.ObjectType && left.parent !== right.parent
    );
    const compared = left.compared ??= new Map();
    const previous = compared.get(right.id);
    // NOTE(@kitten): Mark the pair before visiting its children.
    if (previous === Comparison.Full || (previous === Comparison.ShapeOnly && exclusive)) return;
    compared.set(right.id, exclusive ? Comparison.ShapeOnly : Comparison.Full);

    let conflict: string | undefined;
    if (previous === undefined && !compatibleTypes(schema, left.type, right.type)) {
      conflict = 'they have incompatible return types';
      compared.set(right.id, Comparison.Full);
    } else if (!exclusive) {
      if (left.field.name !== right.field.name) {
        conflict = '"' + left.field.name + '" and "' + right.field.name + '" are different fields';
      } else if (!sameNamedValues(left.field.arguments, right.field.arguments)) {
        conflict = 'they have different arguments';
      }
    }

    if (conflict) {
      report('Fields with response name "' + name + '" conflict because ' + conflict + '.',
        coordinate(left) ?? coordinate(right));
    } else if (left.children && right.children && left.children !== right.children) {
      pending.push({ left: left.children, right: right.children, exclusive });
    }
  }

  const visited = new Uint32Array(Math.ceil(scopes.length / 32));
  for (const { scope } of scopes) {
    const groups = collectFields(scope, fragments, spreadIndex, visited);
    if (scope.shared) {
      if (scope.shared.checked) continue;
      scope.shared.checked = true;
    }
    for (const [name, group] of groups) {
      if (!Array.isArray(group)) continue;
      for (let index = 1; index < group.length; index++) {
        for (let other = 0; other < index; other++) compare(name, group[other], group[index], false);
      }
    }
    let pair: (typeof pending)[number] | undefined;
    while ((pair = pending.pop())) {
      const { left, right, exclusive } = pair;
      const leftFields = collectFields(left, fragments, spreadIndex, visited);
      const rightFields = collectFields(right, fragments, spreadIndex, visited);
      for (const [name, group] of leftFields) {
        const otherGroup = rightFields.get(name);
        if (!otherGroup) continue;
        if (Array.isArray(group)) {
          if (Array.isArray(otherGroup)) {
            for (const field of group) for (const other of otherGroup) compare(name, field, other, exclusive);
          } else {
            for (const field of group) compare(name, field, otherGroup, exclusive);
          }
        } else if (Array.isArray(otherGroup)) {
          for (const other of otherGroup) compare(name, group, other, exclusive);
        } else {
          compare(name, group, otherGroup, exclusive);
        }
      }
    }
  }
}


type Locals = ReadonlyMap<string, string>;

function rewriteValue(value: Value, locals: Locals): Value {
  switch (value.kind) {
    case Kind.Variable: {
      const name = locals.get(value.name);
      return name === undefined ? value : { ...value, name };
    }
    case Kind.List: return { ...value, items: value.items.map(item => rewriteValue(item, locals)) };
    case Kind.Object: return {
      ...value, fields: value.fields.map(field => ({ ...field, value: rewriteValue(field.value, locals) })),
    };
    default: return value;
  }
}

interface ScopedSite {
  readonly id: number;
  readonly home: Fragment | undefined;
  readonly parent: CompositeType | undefined;
  readonly set: SelectionSet;
  readonly children: Map<Field | InlineFragment, ScopedSite>;
}

interface Binding {
  readonly home: Fragment | undefined;
  readonly caller: Binding | undefined;
  readonly invoked: boolean;
  readonly locals: Locals;
  readonly ancestors: ReadonlySet<string>;
  readonly views: Map<ScopedSite, ScopedView>;
}

interface ScopedView {
  readonly site: ScopedSite;
  readonly binding: Binding;
  collected?: ScopedMembers;
}

interface ScopedOccurrence {
  readonly field: Field;
  readonly parent: CompositeType | undefined;
  readonly type: TypeRef | undefined;
  readonly args: readonly Argument[];
  readonly children: ScopedView | undefined;
}

interface ScopedMembers {
  readonly fields: ResponseGroups<ScopedOccurrence>;
  readonly spreads: Map<string, string>;
  readonly conflicted: boolean;
}

interface StructuralMembers {
  readonly children: Map<string, ScopedSite[]>;
  readonly spreads: Set<string>;
  readonly fields: Set<string>;
  readonly arguments: Set<string>;
}

interface MatchedSites {
  readonly left: ScopedSite;
  readonly right: ScopedSite;
  readonly parents: MatchedSites[];
}

function spreadArguments(args: readonly Argument[], locals: Locals): { key: string; usesLocal: boolean } {
  let usesLocal = false;
  function valueKey(value: Value): unknown {
    switch (value.kind) {
      case Kind.Variable: {
        const local = locals.get(value.name);
        if (local !== undefined) usesLocal = true;
        return [value.kind, local ?? value.name];
      }
      case Kind.Object: return [value.kind, keyed(value.fields)];
      case Kind.List: return [value.kind, value.items.map(valueKey)];
      case Kind.Null: return [value.kind];
      default: return [value.kind, value.value];
    }
  }
  function keyed(items: readonly { name: string; value: Value }[]) {
    return items.map(({ name, value }) => [name, valueKey(value)] as const)
      .sort(([left], [right]) => left < right ? -1 : Number(left > right));
  }
  return { key: JSON.stringify(keyed(args)), usesLocal };
}

function checkScopedFieldMerging(
  schema: Schema,
  document: Document,
  report: (message: string, coordinate?: string) => void,
  charge?: () => void,
): void {
  const sites: ScopedSite[] = [];
  const fragments = new Map<string, { definition: Fragment; site: ScopedSite }>();
  const roots = new Map<Fragment | undefined, Binding>();
  const bindings = new Map<string, Map<string, Binding>>();
  const edges = new Map<string, Set<string>>();
  const reachable = new Map<string, Set<string>>();
  let nextBinding = 0;

  function condition(name: string): CompositeType | undefined {
    const result = schema.types.get(name);
    return isCompositeType(result) ? result : undefined;
  }

  function addSite(set: SelectionSet, parent: CompositeType | undefined, home: Fragment | undefined): ScopedSite {
    const site = { id: sites.length, home, parent, set, children: new Map() };
    sites.push(site);
    return site;
  }

  function makeBinding(definition?: Fragment, source?: Binding, caller?: Binding): Binding {
    const id = nextBinding++;
    return {
      home: definition,
      caller,
      invoked: source !== undefined,
      locals: new Map(definition?.variables.map(variable => [variable.name, '\0' + id + ':' + variable.name])),
      ancestors: definition === undefined ? new Set() : new Set([...(source?.ancestors ?? []), definition.name]),
      views: new Map(),
    };
  }

  function view(site: ScopedSite, binding: Binding): ScopedView {
    let result = binding.views.get(site);
    if (!result) binding.views.set(site, result = { site, binding });
    return result;
  }

  for (const definition of document.definitions) {
    if (definition.kind === Kind.Operation) {
      addSite(definition.selectionSet, rootType(schema, definition.operation), undefined);
    } else if (definition.kind === Kind.Fragment) {
      const site = addSite(definition.selectionSet, condition(definition.typeCondition), definition);
      if (!fragments.has(definition.name)) fragments.set(definition.name, { definition, site });
    }
  }

  for (let index = 0; index < sites.length; index++) {
    const { parent, set, children, home } = sites[index];
    for (const node of set.selections) {
      if (node.kind === Kind.InlineFragment) {
        children.set(node, addSite(node.selectionSet, node.typeCondition === null ? parent : condition(node.typeCondition), home));
      } else if (node.kind === Kind.Field && node.selectionSet) {
        const type = getField(schema, parent, node.name)?.type;
        const named = type && outputType(schema, type);
        children.set(node, addSite(node.selectionSet, isCompositeType(named) ? named : undefined, home));
      } else if (node.kind === Kind.FragmentSpread && home) {
        let targets = edges.get(home.name);
        if (!targets) edges.set(home.name, targets = new Set());
        targets.add(node.name);
      }
    }
  }

  function collect(input: ScopedView): ScopedMembers {
    if (input.collected) return input.collected;
    const fields: ResponseGroups<ScopedOccurrence> = new Map();
    const spreads = new Map<string, string>();
    const pending = [input];
    for (let index = 0; index < pending.length; index++) {
      const { site, binding } = pending[index];
      for (const node of site.set.selections) {
        if (node.kind === Kind.Field) {
          const type = getField(schema, site.parent, node.name)?.type;
          const child = site.children.get(node);
          const args = binding.locals.size && node.arguments.length
            ? node.arguments.map(arg => ({ ...arg, value: rewriteValue(arg.value, binding.locals) }))
            : node.arguments;
          addGroup(fields, node.alias ?? node.name, {
            field: node, parent: site.parent, type, args, children: child && view(child, binding),
          });
        } else if (node.kind === Kind.InlineFragment) {
          const child = site.children.get(node);
          if (child) pending.push(view(child, binding));
        } else {
          if (binding.ancestors.has(node.name)) continue;
          const { key, usesLocal } = spreadArguments(node.arguments, binding.locals);
          const prior = spreads.get(node.name);
          if (prior !== undefined) {
            if (prior !== key) {
              report(spreadConflict(node.name));
              return input.collected = { fields, spreads, conflicted: true };
            }
            continue;
          }
          spreads.set(node.name, key);
          const fragment = fragments.get(node.name);
          if (!fragment) continue;
          let variants = bindings.get(node.name);
          if (!variants) bindings.set(node.name, variants = new Map());
          let target = variants.get(key);
          if (!target) variants.set(key, target = makeBinding(fragment.definition, binding, usesLocal ? binding : undefined));
          pending.push(view(fragment.site, target));
        }
      }
    }
    return input.collected = { fields, spreads, conflicted: false };
  }

  const compared = new Map<ScopedView, Set<ScopedView>>();
  const relative = new Map<number, number>();
  const pending: { left: ScopedView; right: ScopedView; exclusive: boolean }[] = [];
  const structural = new Map<ScopedSite, StructuralMembers>();
  const paired = new Map<number, readonly [ReadonlySet<string>, ReadonlySet<string>]>();

  function descendants(home: string): ReadonlySet<string> {
    let result = reachable.get(home);
    if (result) return result;
    result = new Set(edges.get(home));
    for (const name of result) for (const target of edges.get(name) ?? []) result.add(target);
    reachable.set(home, result);
    return result;
  }

  function mayReachBinding(binding: Binding, from: Binding, targets: ReadonlySet<string>): boolean {
    while (binding !== from) {
      if (!binding.home || !targets.has(binding.home.name)) return false;
      if (!binding.caller) return binding.invoked;
      binding = binding.caller;
    }
    return true;
  }

  function structuralMembers(site: ScopedSite): StructuralMembers {
    let result = structural.get(site);
    if (result) return result;
    result = { children: new Map(), spreads: new Set(), fields: new Set(), arguments: new Set() };
    const pending = new Set([site]);
    for (const current of pending) {
      for (const node of current.set.selections) {
        if (node.kind === Kind.FragmentSpread) {
          result.spreads.add(node.name);
          const target = fragments.get(node.name);
          if (target) pending.add(target.site);
        } else if (node.kind === Kind.InlineFragment) {
          const child = current.children.get(node);
          if (child) pending.add(child);
        } else {
          const name = node.alias ?? node.name;
          result.fields.add(name);
          if (node.arguments.length) result.arguments.add(name);
          const child = current.children.get(node);
          if (child) {
            const children = result.children.get(name);
            if (children) children.push(child);
            else result.children.set(name, [child]);
          }
        }
      }
    }
    structural.set(site, result);
    return result;
  }

  function matchedTargets(left: ScopedSite, right: ScopedSite): readonly [ReadonlySet<string>, ReadonlySet<string>] {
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
      for (const target of first.spreads) if (second.spreads.has(target)) observed.add(current);
      for (const name of first.arguments) if (second.fields.has(name)) observed.add(current);
      for (const name of second.arguments) if (first.fields.has(name)) observed.add(current);
      for (const [name, firstChildren] of first.children) {
        const secondChildren = second.children.get(name);
        if (!secondChildren) continue;
        for (const x of firstChildren) for (const y of secondChildren) {
          charge?.();
          const key = x.id * sites.length + y.id;
          let child = seen.get(key);
          if (!child) {
            seen.set(key, child = { left: x, right: y, parents: [] });
            pending.push(child);
          }
          child.parents.push(current);
        }
      }
    }
    for (const current of observed) {
      for (const parent of current.parents) observed.add(parent);
      for (const target of structuralMembers(current.left).spreads) leftTargets.add(target);
      for (const target of structuralMembers(current.right).spreads) rightTargets.add(target);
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
      (rightMayMatch && mayReachBinding(left.binding, right.binding, rightTargets)) ? 0 : 4;
  }

  function compare(name: string, left: ScopedOccurrence, right: ScopedOccurrence, inherited: boolean): boolean {
    charge?.();
    const exclusive = inherited || (
      left.parent?.kind === Kind.ObjectType && right.parent?.kind === Kind.ObjectType && left.parent !== right.parent
    );
    const conflict = !compatibleTypes(schema, left.type, right.type) ? 'they have incompatible return types'
      : !exclusive && left.field.name !== right.field.name ? '"' + left.field.name + '" and "' + right.field.name + '" are different fields'
      : !exclusive && !sameNamedValues(left.args, right.args) ? 'they have different arguments'
      : undefined;
    if (conflict) {
      report('Fields with response name "' + name + '" conflict because ' + conflict + '.',
        coordinate(left) ?? coordinate(right));
      return false;
    }
    if (left.children && right.children && left.children !== right.children) {
      pending.push({ left: left.children, right: right.children, exclusive });
    }
    return true;
  }

  site: for (const site of sites) {
    pending.length = 0;
    let binding = roots.get(site.home);
    if (!binding) roots.set(site.home, binding = makeBinding(site.home));
    const { fields, conflicted } = collect(view(site, binding));
    if (conflicted) continue;
    for (const [name, group] of fields) {
      if (!Array.isArray(group)) continue;
      for (let index = 1; index < group.length; index++) {
        for (let other = 0; other < index; other++) {
          if (!compare(name, group[other], group[index], false)) continue site;
        }
      }
    }
    let pair: (typeof pending)[number] | undefined;
    while ((pair = pending.pop())) {
      const { left, right, exclusive } = pair;
      const mode = relativeMode(left, right, exclusive);
      if (mode) {
        const sitePair = Math.min(left.site.id, right.site.id) * sites.length + Math.max(left.site.id, right.site.id);
        const previous = relative.get(sitePair) ?? 0;
        if (previous & mode) continue;
        relative.set(sitePair, previous | mode);
      } else {
        let partners = compared.get(left);
        if (!partners) compared.set(left, partners = new Set());
        if (partners.has(right) || compared.get(right)?.has(left)) continue;
        partners.add(right);
      }
      const leftMembers = collect(left);
      if (leftMembers.conflicted) continue site;
      const rightMembers = collect(right);
      if (rightMembers.conflicted) continue site;
      if (!exclusive) {
        for (const [name, key] of leftMembers.spreads) {
          const other = rightMembers.spreads.get(name);
          if (other !== undefined && other !== key) {
            report(spreadConflict(name));
            continue site;
          }
        }
      }
      for (const [name, group] of leftMembers.fields) {
        const other = rightMembers.fields.get(name);
        if (!other) continue;
        for (const a of Array.isArray(group) ? group : [group]) {
          for (const b of Array.isArray(other) ? other : [other]) {
            if (!compare(name, a, b, exclusive)) continue site;
          }
        }
      }
    }
  }
}
