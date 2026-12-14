// @ref LLP 0018#before-execution
import { Kind } from '@gqqql/ast';
import { unwrapType, type NamedType, type Schema } from './model';

type Policies = NonNullable<Schema['fieldPolicies']>;
type FieldPolicy = Policies[string];
const declarationsKey = Symbol.for('@gqqql/schema/v1/field-policy-declarations');

export function fieldPolicyDeclarations(schema: Schema): Schema['fieldPolicies'] {
  const policies = schema.fieldPolicies as (Policies & { readonly [declarationsKey]?: Policies }) | undefined;
  return policies && Object.hasOwn(policies, declarationsKey) ? policies[declarationsKey] : policies;
}

const policyOwner = Symbol.for('@gqqql/schema/v1/field-policy-owner');

export function hasBoundPolicies(schema: Schema): boolean {
  if (!schema.fieldPolicies) return true;
  const owner = (schema as Schema & { readonly [policyOwner]?: Schema })[policyOwner];
  return owner?.types === schema.types && owner.fieldPolicies === schema.fieldPolicies;
}

export function setFieldPolicies(schema: Schema, input: Policies, previous?: Schema): void {
  const reuse = previous && hasBoundPolicies(previous) &&
    (previous.types === schema.types || !input['__Type.isOneOf']);
  const value = reuse ? previous.fieldPolicies : buildFieldPolicies(schema.types, input);
  Object.defineProperty(schema, 'fieldPolicies', { value, enumerable: true });
  Object.defineProperty(schema, policyOwner, { value: schema });
}

function checkLimit(value: number | undefined, name: string): void {
  if (value === undefined) return;
  if (value !== Infinity && (!Number.isSafeInteger(value) || value <= 0)) {
    throw new RangeError(name + ' must be a positive safe integer or Infinity.');
  }
}

function buildFieldPolicies(types: ReadonlyMap<string, NamedType>, input: Policies): Policies {
  const policies: Record<string, FieldPolicy> = Object.create(null);
  for (const [coordinate, value] of Object.entries(input)) {
    const [parent, name, extra] = coordinate.split('.');
    const type = types.get(parent);
    const field = type && (type.kind === Kind.ObjectType || type.kind === Kind.InterfaceType) && type.fieldMap.get(name);
    if (!field || extra !== undefined) throw new TypeError('Unknown field-policy coordinate: ' + coordinate + '.');
    if (value.pagination !== undefined) {
      const { sizeArgument } = value.pagination;
      const definition = field.argumentMap.get(sizeArgument);
      const arg = definition?.type.kind === Kind.NonNullType ? definition.type.type : definition?.type;
      if (arg?.kind !== Kind.NamedType || arg.name !== 'Int') {
        throw new TypeError(coordinate + ' pagination requires an Int size argument.');
      }
      checkLimit(value.pagination.defaultSize, coordinate + ' defaultSize');
      checkLimit(value.pagination.maxSize, coordinate + ' maxSize');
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
      checkLimit(value.bulkIds.maxIds, coordinate + ' maxIds');
    }
    if (value.costWeight !== undefined) {
      checkLimit(value.costWeight, coordinate + ' costWeight');
      if (value.costWeight === Infinity) throw new RangeError(coordinate + ' costWeight must be finite.');
    }
    policies[coordinate] = value;
  }
  inheritPolicies(types, policies);
  Object.defineProperty(policies, declarationsKey, { value: input });
  return policies;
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
