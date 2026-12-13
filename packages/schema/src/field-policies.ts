// @ref LLP 0018#before-execution
import { Kind } from '@gqqql/ast';
import { unwrapType, type NamedType, type Schema } from './model';

type Policies = NonNullable<Schema['fieldPolicies']>;
type FieldPolicy = Policies[string];

function limit(value: number | undefined, fallback: number, name: string): number {
  if (value === undefined) return fallback;
  if (value !== Infinity && (!Number.isSafeInteger(value) || value <= 0)) {
    throw new RangeError(name + ' must be a positive safe integer or Infinity.');
  }
  return value;
}

export function buildFieldPolicies(types: ReadonlyMap<string, NamedType>, input: Policies, typed = false): Policies {
  const policies: Record<string, FieldPolicy> = typed ? input as Record<string, FieldPolicy> : Object.create(null);
  for (const [coordinate, value] of Object.entries(input)) {
    const [parent, name, extra] = coordinate.split('.');
    const type = types.get(parent);
    const field = type && (type.kind === Kind.ObjectType || type.kind === Kind.InterfaceType) && type.fieldMap.get(name);
    if (!field || extra !== undefined) throw new TypeError('Unknown field-policy coordinate: ' + coordinate + '.');
    const policy: { -readonly [Key in keyof FieldPolicy]: FieldPolicy[Key] } | undefined = typed ? undefined : {};
    if (value.pagination !== undefined) {
      const { sizeArgument } = value.pagination;
      const definition = field.argumentMap.get(sizeArgument);
      const arg = definition?.type.kind === Kind.NonNullType ? definition.type.type : definition?.type;
      if (arg?.kind !== Kind.NamedType || arg.name !== 'Int') {
        throw new TypeError(coordinate + ' pagination requires an Int size argument.');
      }
      const defaultSize = limit(value.pagination.defaultSize, 20, coordinate + ' defaultSize');
      const maxSize = limit(value.pagination.maxSize, 100, coordinate + ' maxSize');
      if (policy) policy.pagination = Object.freeze({ sizeArgument, defaultSize, maxSize });
    }
    if (value.bulkIds !== undefined) {
      const { argument } = value.bulkIds;
      const definition = field.argumentMap.get(argument);
      const arg = definition?.type.kind === Kind.NonNullType ? definition.type.type : definition?.type;
      const item = arg?.kind === Kind.ListType ? arg.type : undefined;
      if (!item || item.kind === Kind.ListType || (item.kind === Kind.NonNullType && item.type.kind === Kind.ListType) ||
          unwrapType(item) !== 'ID') {
        throw new TypeError(coordinate + ' bulkIds requires an ID list argument.');
      }
      const maxIds = limit(value.bulkIds.maxIds, 50, coordinate + ' maxIds');
      if (policy) policy.bulkIds = Object.freeze({ argument, maxIds });
    }
    if (value.costWeight !== undefined) {
      const weight = limit(value.costWeight, 1, coordinate + ' costWeight');
      if (policy) policy.costWeight = weight;
      if (weight === Infinity) throw new RangeError(coordinate + ' costWeight must be finite.');
    }
    if (policy) policies[coordinate] = Object.freeze(policy);
  }
  inheritPolicies(types, policies);
  return typed ? policies : Object.freeze(policies);
}

function inheritPolicies(types: ReadonlyMap<string, NamedType>, policies: Record<string, FieldPolicy>): void {
  for (const type of types.values()) {
    if (type.kind !== Kind.ObjectType) continue;
    for (const field of type.fields) {
      const coordinate = type.name + '.' + field.name;
      if (policies[coordinate]) continue;
      let selected: FieldPolicy | undefined;
      for (const name of type.interfaces) {
        const policy = policies[name + '.' + field.name];
        if (!policy) continue;
        if (selected && selected !== policy) throw new TypeError('Multiple interface field policies apply to ' + coordinate + '.');
        selected = policy;
      }
      if (selected) policies[coordinate] = selected;
    }
  }
}
