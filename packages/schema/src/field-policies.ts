// @ref LLP 0018#before-execution
import { Kind } from '@gqqql/ast';
import { unwrapType, type Field, type NamedType, type Schema } from './model';

type Policies = NonNullable<Schema['fieldPolicies']>;
type FieldPolicy = Policies[string];
const declarationsKey = Symbol.for('@gqqql/schema/v1/field-policy-declarations');

export function fieldPolicyDeclarations(schema: Schema): Schema['fieldPolicies'] {
  const policies = schema.fieldPolicies as
    | (Policies & { readonly [declarationsKey]?: Policies })
    | undefined;
  return policies && Object.hasOwn(policies, declarationsKey)
    ? policies[declarationsKey]
    : policies;
}

export function setFieldPolicies(schema: Schema, input: Policies, previous?: Schema): void {
  const reuse = previous && (previous.types === schema.types || !input['__Type.isOneOf']);
  const value = reuse ? previous.fieldPolicies : buildFieldPolicies(schema.types, input);
  Object.defineProperty(schema, 'fieldPolicies', { value, enumerable: true });
}

function checkKeys(value: object, path: string, allowed: readonly string[]): void {
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) {
      throw new TypeError('Unknown field-policy option: ' + path + '.' + key + '.');
    }
  }
}

function checkLimit(value: number | undefined, coordinate: string, name: string): void {
  if (value === undefined) return;
  if (value !== Infinity && (!Number.isSafeInteger(value) || value <= 0)) {
    throw new RangeError(coordinate + ' ' + name + ' must be a positive safe integer or Infinity.');
  }
}

function checkSizeArgument(field: Field, name: string, path: string): void {
  const definition = field.argumentMap.get(name);
  const arg = definition?.type.kind === Kind.NonNullType ? definition.type.type : definition?.type;
  if (arg?.kind !== Kind.NamedType || arg.name !== 'Int') {
    throw new TypeError(path + ' requires an Int size argument.');
  }
}

function checkCost(value: number, path: string): void {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new RangeError(path + ' must be a positive safe integer.');
  }
}

function buildFieldPolicies(types: ReadonlyMap<string, NamedType>, input: Policies): Policies {
  const policies: Record<string, FieldPolicy> = Object.create(null);
  let hasInterfacePolicies = false;
  for (const [coordinate, value] of Object.entries(input)) {
    const [parent, name, extra] = coordinate.split('.');
    const type = types.get(parent);
    const field =
      type &&
      (type.kind === Kind.ObjectType || type.kind === Kind.InterfaceType) &&
      type.fieldMap.get(name);
    if (!field || extra !== undefined) {
      throw new TypeError('Unknown field-policy coordinate: ' + coordinate + '.');
    }
    checkKeys(value, coordinate, ['pagination', 'bulkIds', 'costWeight', 'costMultiplier']);
    if (value.pagination !== undefined) {
      checkKeys(value.pagination, coordinate + '.pagination', [
        'sizeArgument',
        'defaultSize',
        'maxSize',
      ]);
      checkSizeArgument(field, value.pagination.sizeArgument, coordinate + ' pagination');
      checkLimit(value.pagination.defaultSize, coordinate, 'defaultSize');
      checkLimit(value.pagination.maxSize, coordinate, 'maxSize');
    }
    if (value.bulkIds !== undefined) {
      checkKeys(value.bulkIds, coordinate + '.bulkIds', ['argument', 'maxIds']);
      const { argument } = value.bulkIds;
      const definition = field.argumentMap.get(argument);
      const arg =
        definition?.type.kind === Kind.NonNullType ? definition.type.type : definition?.type;
      const item = arg?.kind === Kind.ListType ? arg.type : undefined;
      if (
        !item ||
        item.kind === Kind.ListType ||
        (item.kind === Kind.NonNullType && item.type.kind === Kind.ListType) ||
        unwrapType(item) !== 'ID'
      ) {
        throw new TypeError(coordinate + ' bulkIds requires an ID list argument.');
      }
      checkLimit(value.bulkIds.maxIds, coordinate, 'maxIds');
    }
    if (value.costWeight !== undefined) checkCost(value.costWeight, coordinate + ' costWeight');
    const multiplier = value.costMultiplier;
    if (multiplier !== undefined) {
      const path = coordinate + '.costMultiplier';
      if (value.pagination) throw new TypeError(path + ' cannot be combined with pagination.');
      if (typeof multiplier === 'number') {
        checkCost(multiplier, path);
      } else {
        if (
          !multiplier ||
          !Array.isArray(multiplier.sizeArguments) ||
          !multiplier.sizeArguments.length
        ) {
          throw new TypeError(path + ' requires a nonempty sizeArguments array.');
        }
        checkKeys(multiplier, path, ['sizeArguments', 'defaultSize']);
        for (const argument of multiplier.sizeArguments) checkSizeArgument(field, argument, path);
        if (multiplier.defaultSize !== undefined) {
          checkCost(multiplier.defaultSize, path + '.defaultSize');
        }
      }
    }
    if (type.kind === Kind.InterfaceType) hasInterfacePolicies = true;
    policies[coordinate] = value;
  }

  if (hasInterfacePolicies) inheritPolicies(types, policies);
  Object.defineProperty(policies, declarationsKey, { value: input });
  return policies;
}

function inheritPolicies(
  types: ReadonlyMap<string, NamedType>,
  policies: Record<string, FieldPolicy>,
): void {
  for (const type of types.values()) {
    if (type.kind !== Kind.ObjectType || !type.interfaces.length) continue;
    for (const field of type.fields) {
      const coordinate = type.name + '.' + field.name;
      if (policies[coordinate]) continue;
      let selected: FieldPolicy | undefined;
      for (const name of type.interfaces) {
        const policy = policies[name + '.' + field.name];
        if (!policy) continue;
        if (selected && selected !== policy) {
          throw new TypeError('Multiple interface field policies apply to ' + coordinate + '.');
        }
        selected = policy;
      }
      if (selected) policies[coordinate] = selected;
    }
  }
}
