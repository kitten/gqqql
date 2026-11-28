// @ref LLP 0008#design-notes
import { Kind, type Document, type Field, type SelectionSet, type TypeRef, type Value } from '@gqqql/ast';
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

function coordinate({ field, parent, type }: Occurrence): string | undefined {
  if (parent && type && !field.name.startsWith('__')) return parent.name + '.' + field.name;
}

export function checkFieldMerging(
  schema: Schema,
  document: Document,
  report: (message: string, coordinate?: string) => void,
): void {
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
          const childType = type && selection.selectionSet ? outputType(schema, type) : undefined;
          const children = selection.selectionSet
            ? addScope(selection.selectionSet, isCompositeType(childType) ? childType : undefined)
            : undefined;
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
