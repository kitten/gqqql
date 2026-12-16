import { EMPTY, Kind, type ConstValue, type InputValueDefinition, type TypeRef } from '@gqqql/ast';
import { inputType, unwrapType, type InputObject, type Schema } from './model';

type WithDirectives = { readonly directives: readonly { readonly name: string }[] };

export function hasDirective(node: WithDirectives, name: string): boolean {
  for (const directive of node.directives) if (directive.name === name) return true;
  return false;
}

export function isRequired(field: InputValueDefinition): boolean {
  return field.type.kind === Kind.NonNullType && field.defaultValue === null;
}

export function acceptsConstant(schema: Schema, type: TypeRef, value: ConstValue): boolean {
  const pending: { type: TypeRef; value: ConstValue }[] = [];
  for (;;) {
    while (type.kind !== Kind.NamedType && value.kind !== Kind.Null) {
      if (type.kind === Kind.ListType && value.kind === Kind.List) break;
      type = type.type;
    }

    if (value.kind === Kind.Null) {
      if (type.kind === Kind.NonNullType) return false;
    } else if (type.kind === Kind.ListType && value.kind === Kind.List) {
      for (let i = value.items.length - 1; i >= 0; i--) {
        pending.push({ type: type.type, value: value.items[i] });
      }
    } else if (!acceptsNamed(schema, type, value, pending)) return false;
    const next = pending.pop();
    if (!next) return true;
    if (next.value === undefined) return false;
    type = next.type;
    value = next.value;
  }
}

function acceptsNamed(
  schema: Schema,
  type: TypeRef,
  value: ConstValue,
  pending: { type: TypeRef; value: ConstValue }[],
): boolean {
  const named = inputType(schema, type);
  if (!named) return false;
  if (named.kind === Kind.EnumType) {
    return value.kind === Kind.Enum && named.valueMap.has(value.value);
  }
  if (named.kind === Kind.InputObjectType) {
    if (value.kind !== Kind.Object) return false;
    if (
      named.isOneOf &&
      (value.fields.length !== 1 ||
        value.fields[0]?.value.kind === Kind.Null ||
        value.fields[0] === undefined)
    ) {
      return false;
    }

    const seen = value.fields.length > 1 ? new Set<string>() : undefined;
    for (const entry of value.fields) {
      if (entry === undefined) return false;
      const field = named.fieldMap.get(entry.name);
      if (!field || seen?.has(entry.name)) return false;
      pending.push({ type: field.type, value: entry.value });
      seen?.add(entry.name);
    }

    for (const field of named.fields) {
      if (
        isRequired(field) &&
        !(seen ? seen.has(field.name) : value.fields[0]?.name === field.name)
      ) {
        return false;
      }
    }

    return true;
  }
  switch (named.name) {
    case 'Int':
      return (
        value.kind === Kind.Int &&
        Number.isInteger(+value.value) &&
        +value.value >= -2147483648 &&
        +value.value <= 2147483647
      );
    case 'Float':
      return (
        (value.kind === Kind.Int || value.kind === Kind.Float) && Number.isFinite(+value.value)
      );
    case 'String':
      return value.kind === Kind.String;
    case 'Boolean':
      return value.kind === Kind.Boolean;
    case 'ID':
      return value.kind === Kind.String || value.kind === Kind.Int;
    default:
      return true;
  }
}

export function uninhabitableInputs(schema: Schema, types = schema.types): readonly InputObject[] {
  let pending: Map<InputObject, number> | undefined;
  let dependents: Map<InputObject, InputObject[]> | undefined;
  for (const type of types.values()) {
    if (type.kind !== Kind.InputObjectType) continue;

    const oneOf = type.isOneOf;
    let dependencies = 0;
    let hasLeaf = false;
    for (const field of type.fields) {
      if (!oneOf && field.type.kind !== Kind.NonNullType) continue;
      const nullable = field.type.kind === Kind.NonNullType ? field.type.type : field.type;
      const target = nullable.kind === Kind.NamedType ? types.get(nullable.name) : undefined;
      if (target?.kind === Kind.InputObjectType) {
        dependencies++;
        const users = (dependents ??= new Map()).get(target);
        if (users) users.push(type);
        else dependents.set(target, [type]);
      } else {
        hasLeaf = true;
      }
    }

    const remaining = oneOf ? Number(!hasLeaf) : dependencies;
    if (remaining) (pending ??= new Map()).set(type, remaining);
  }

  if (!pending || !dependents) return EMPTY;

  const ready: InputObject[] = [];
  for (const type of dependents.keys()) if (!pending.has(type)) ready.push(type);
  for (let i = 0; i < ready.length; i++) {
    for (const type of dependents.get(ready[i]) ?? EMPTY) {
      const remaining = pending.get(type);
      if (remaining === 1) {
        pending.delete(type);
        ready.push(type);
      } else if (remaining) pending.set(type, remaining - 1);
    }
  }

  return pending.size ? [...pending.keys()].filter(type => type.fields.length) : EMPTY;
}

function* omittedDefaults(
  schema: Schema,
  type: InputObject,
  value: ConstValue,
): IterableIterator<InputValueDefinition> {
  const pending: ({ type: InputObject; value: ConstValue } | InputValueDefinition)[] = [
    { type, value },
  ];
  while (pending.length) {
    const next = pending.pop()!;
    if ('kind' in next) {
      yield next;
      continue;
    }
    const { type, value } = next;
    if (value.kind === Kind.List) {
      for (let i = value.items.length - 1; i >= 0; i--) {
        pending.push({ type, value: value.items[i] });
      }
    } else if (value.kind === Kind.Object) {
      const supplied = new Map(value.fields.map(field => [field.name, field.value]));
      for (let i = type.fields.length - 1; i >= 0; i--) {
        const field = type.fields[i];
        const target = schema.types.get(unwrapType(field.type));
        if (target?.kind !== Kind.InputObjectType) continue;
        const explicit = supplied.get(field.name);
        if (explicit) pending.push({ type: target, value: explicit });
        else if (field.defaultValue !== null) pending.push(field);
      }
    }
  }
}

export function* cyclicDefaults(schema: Schema, types = schema.types): Iterable<string> {
  const checked = new Map<InputValueDefinition, boolean>();
  const stack: { field: InputValueDefinition; edges: Iterator<InputValueDefinition> }[] = [];
  function enter(field: InputValueDefinition): boolean {
    if (field.defaultValue === null) return false;

    const cached = checked.get(field);
    if (cached !== undefined) return cached;

    const target = schema.types.get(unwrapType(field.type));
    if (target?.kind !== Kind.InputObjectType) return false;
    // NOTE(@kitten): An edge to an unfinished ancestor proves the entire active path cyclic.
    checked.set(field, true);
    stack.push({ field, edges: omittedDefaults(schema, target, field.defaultValue) });
    return false;
  }

  for (const type of types.values()) {
    if (type.kind !== Kind.InputObjectType) continue;
    for (const field of type.fields) {
      enter(field);
      while (stack.length) {
        const top = stack[stack.length - 1];
        const edge = top.edges.next();
        if (edge.done) {
          checked.set(top.field, false);
          stack.pop();
        } else if (enter(edge.value)) {
          stack.length = 0;
        }
      }
      if (checked.get(field)) yield type.name + '.' + field.name;
    }
  }
}
