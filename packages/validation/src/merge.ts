// @ref LLP 0008#design-notes
import { Kind, type Argument, type Document, type Field, type Fragment, type Selection, type SelectionSet, type TypeRef, type Value } from '@gqqql/ast';
import { getField, isCompositeType, outputType, rootType, type CompositeType, type Schema } from '@gqqql/schema';

type Group = Occurrence | Occurrence[];
type ResponseGroups = Map<string, Group>;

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

function addGroup(groups: ResponseGroups, name: string, incoming: Group): void {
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
  calls?: Map<string, string>;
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

function collectCalls(
  scope: Scope, fragments: ReadonlyMap<string, Scope>, names: ReadonlyMap<string, string>,
  visited: Uint32Array, report: (message: string) => void,
): Map<string, string> {
  if (scope.calls) return scope.calls;
  const calls = new Map<string, string>();
  const pending = [scope];
  visited[scope.id >>> 5] |= 1 << (scope.id & 31);
  for (let index = 0; index < pending.length; index++) {
    for (const spread of pending[index].spreads) {
      let target: Scope | undefined;
      if (typeof spread === 'string') {
        const name = names.get(spread)!;
        const previous = calls.get(name);
        if (!previous) calls.set(name, spread);
        else if (previous !== spread) report(spreadConflict(name));
        target = fragments.get(spread);
      } else {
        target = spread;
      }
      if (!target) continue;
      const word = target.id >>> 5;
      const mask = 1 << (target.id & 31);
      if (visited[word] & mask) continue;
      visited[word] |= mask;
      pending.push(target);
    }
  }
  for (const member of pending) visited[member.id >>> 5] = 0;
  return scope.calls = calls;
}


function coordinate({ field, parent, type }: Occurrence): string | undefined {
  if (parent && type && !field.name.startsWith('__')) return parent.name + '.' + field.name;
}

export function checkFieldMerging(
  schema: Schema,
  document: Document,
  report: (message: string, coordinate?: string) => void,
  fragmentArguments = false,
): void {
  const scoped = fragmentArguments ? scopeFragmentArguments(document) : undefined;
  if (scoped) document = scoped.document;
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
    if (scoped && scope.spreads.length) collectCalls(scope, fragments, scoped.names, visited, report);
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
      if (scoped && !exclusive && left.spreads.length && right.spreads.length) {
        const leftCalls = collectCalls(left, fragments, scoped.names, visited, report);
        const rightCalls = collectCalls(right, fragments, scoped.names, visited, report);
        for (const [name, target] of leftCalls) {
          const other = rightCalls.get(name);
          if (other && other !== target) report(spreadConflict(name));
        }
      }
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

function scopeFragmentArguments(document: Document): { document: Document; names: ReadonlyMap<string, string> } {
  const definitions: Document['definitions'][number][] = [];
  const original = new Map<string, Fragment>();
  const variants = new Map<string, { name: string; arguments: readonly Argument[] }[]>();
  const names = new Map<string, string>();
  const pending: { definition: Fragment; name: string; ancestry: ReadonlySet<string> }[] = [];
  let index = 0;

  for (const definition of document.definitions) {
    if (definition.kind === Kind.Fragment && !original.has(definition.name)) original.set(definition.name, definition);
  }

  function args(current: readonly Argument[], locals: Locals): readonly Argument[] {
    return locals.size ? current.map(arg => ({ ...arg, value: rewriteValue(arg.value, locals) })) : current;
  }

  function set(current: SelectionSet, locals: Locals, ancestry: ReadonlySet<string>): SelectionSet {
    const selections: Selection[] = [];
    for (const selection of current.selections) {
      if (selection.kind === Kind.Field) {
        selections.push({ ...selection, arguments: args(selection.arguments, locals),
          selectionSet: selection.selectionSet && set(selection.selectionSet, locals, ancestry) });
      } else if (selection.kind === Kind.InlineFragment) {
        selections.push({ ...selection, selectionSet: set(selection.selectionSet, locals, ancestry) });
      } else {
        const fragment = original.get(selection.name);
        if (ancestry.has(selection.name)) continue;
        const arguments_ = args(selection.arguments, locals);
        let candidates = variants.get(selection.name);
        if (!candidates) variants.set(selection.name, candidates = []);
        let instance = candidates.find(candidate => sameNamedValues(candidate.arguments, arguments_));
        if (!instance) {
          const name = '\0' + index++;
          instance = { name, arguments: arguments_ };
          candidates.push(instance);
          names.set(name, selection.name);
          if (fragment) pending.push({ definition: fragment, name, ancestry: new Set([...ancestry, fragment.name]) });
        }
        selections.push({ ...selection, name: instance.name });
      }
    }
    return { kind: Kind.SelectionSet, selections };
  }

  const noLocals = new Map<string, string>();
  const noAncestry = new Set<string>();
  for (const definition of document.definitions) {
    if (definition.kind === Kind.Operation) {
      definitions.push({ ...definition, selectionSet: set(definition.selectionSet, noLocals, noAncestry) });
    } else {
      pending.push({ definition, name: '\0' + index++, ancestry: new Set([definition.name]) });
    }
  }
  for (let i = 0; i < pending.length; i++) {
    const { definition, name, ancestry } = pending[i];
    const locals = new Map(definition.variables.map(variable => [variable.name, name + ':' + variable.name]));
    definitions.push({ ...definition, name, selectionSet: set(definition.selectionSet, locals, ancestry) });
  }
  return { document: { kind: Kind.Document, definitions }, names };
}
