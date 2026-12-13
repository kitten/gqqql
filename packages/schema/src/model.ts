import {
  EMPTY, Kind, type DirectiveDefinition, type EnumType, type FieldDefinition,
  type InputObjectType, type InputValueDefinition, type InterfaceType, type ObjectType,
  type OperationKind, type ScalarType, type SchemaDocument, type TypeRef, type UnionType,
} from '@gqqql/ast';
import type { ErrorRecord } from '@gqqql/errors';

export type TypeDefinition = ScalarType | ObjectType | InterfaceType | UnionType | EnumType | InputObjectType;

export interface Field extends FieldDefinition {
  readonly argumentMap: ReadonlyMap<string, InputValueDefinition>;
}

export type Object = Omit<ObjectType, 'fields'> & {
  readonly fields: readonly Field[];
  readonly fieldMap: ReadonlyMap<string, Field>;
};
export type Interface = Omit<InterfaceType, 'fields'> & {
  readonly fields: readonly Field[];
  readonly fieldMap: ReadonlyMap<string, Field>;
};
export type InputObject = InputObjectType & {
  readonly fieldMap: ReadonlyMap<string, InputValueDefinition>;
  readonly isOneOf: boolean;
};
export type Enum = EnumType & {
  readonly valueMap: ReadonlyMap<string, EnumType['values'][number]>;
};
export type Directive = DirectiveDefinition & {
  readonly argumentMap: ReadonlyMap<string, InputValueDefinition>;
  readonly builtin: boolean;
};

export type InputType = ScalarType | Enum | InputObject;
export type OutputType = ScalarType | Enum | Object | Interface | UnionType;
export type NamedType = InputType | OutputType;
export type CompositeType = Object | Interface | UnionType;

export interface SchemaError extends ErrorRecord {
  readonly code: string;
}

interface FieldPolicy {
  readonly pagination?: {
    readonly sizeArgument: string;
    readonly defaultSize?: number;
    readonly maxSize?: number;
  };
  readonly bulkIds?: {
    readonly argument: string;
    readonly maxIds?: number;
  };
  readonly costWeight?: number;
}

export interface Schema {
  readonly description: string | null;
  readonly roots: Readonly<Partial<Record<OperationKind, string>>>;
  readonly types: ReadonlyMap<string, NamedType>;
  readonly directives: ReadonlyMap<string, Directive>;
  readonly possibleTypes: ReadonlyMap<string, readonly Object[]>;
  readonly interfaceImplementations: ReadonlyMap<string, readonly (Object | Interface)[]>;
  readonly source: SchemaDocument;
  readonly document: SchemaDocument;
  readonly buildErrors: readonly SchemaError[];
  readonly fieldPolicies?: Readonly<Record<string, FieldPolicy>>;
}

export interface SchemaConfig {
  readonly types: readonly TypeDefinition[];
  readonly directives?: readonly DirectiveDefinition[];
  readonly roots?: Readonly<Partial<Record<OperationKind, string>>>;
  readonly description?: string | null;
  readonly fieldPolicies?: Schema['fieldPolicies'];
}

export function unwrapType(type: TypeRef): string {
  while (type.kind !== Kind.NamedType) type = type.type;
  return type.name;
}

export function isInputType(type: NamedType | undefined): type is InputType {
  return type?.kind === Kind.ScalarType || type?.kind === Kind.EnumType || type?.kind === Kind.InputObjectType;
}

export function isOutputType(type: NamedType | undefined): type is OutputType {
  return type !== undefined && type.kind !== Kind.InputObjectType;
}

export function isCompositeType(type: NamedType | undefined): type is CompositeType {
  return type?.kind === Kind.ObjectType || type?.kind === Kind.InterfaceType || type?.kind === Kind.UnionType;
}

export function outputType(schema: Schema, type: TypeRef): OutputType | undefined {
  const resolved = schema.types.get(unwrapType(type));
  return isOutputType(resolved) ? resolved : undefined;
}

export function inputType(schema: Schema, type: TypeRef): InputType | undefined {
  const resolved = schema.types.get(unwrapType(type));
  return isInputType(resolved) ? resolved : undefined;
}

export function rootType(schema: Schema, operation: OperationKind): Object | undefined {
  const name = schema.roots[operation];
  const type = name === undefined ? undefined : schema.types.get(name);
  return type?.kind === Kind.ObjectType ? type : undefined;
}

export function possibleTypes(schema: Schema, name: string): readonly Object[] {
  return schema.possibleTypes.get(name) ?? EMPTY;
}

const minimumMembershipSize = 32;
const membershipSets = new WeakMap<readonly Object[], ReadonlySet<Object>>();

export function indexPossibleTypes(types: readonly Object[]): void {
  if (types.length >= minimumMembershipSize) membershipSets.set(types, new Set(types));
}

export function typesOverlap(schema: Schema, first: CompositeType, second: CompositeType): boolean {
  if (first === second) return true;
  const left = possibleTypes(schema, first.name);
  const right = possibleTypes(schema, second.name);
  if (right.length >= minimumMembershipSize && right.length >= left.length) {
    const members = membershipSets.get(right);
    if (members) return left.some(type => members.has(type));
  }
  if (left.length >= minimumMembershipSize) {
    const members = membershipSets.get(left);
    if (members) return right.some(type => members.has(type));
  }
  return left.some(type => right.includes(type));
}

export function readonlyIndex<K, V>(map: Map<K, V>): ReadonlyMap<K, V> {
  const index: ReadonlyMap<K, V> = {
    get size() { return map.size; },
    get: key => map.get(key),
    has: key => map.has(key),
    entries: () => map.entries(),
    keys: () => map.keys(),
    values: () => map.values(),
    forEach(callback, thisArg) {
      map.forEach((value, key) => callback.call(thisArg, value, key, index));
    },
    [Symbol.iterator]: () => map.entries(),
  };
  return Object.freeze(index);
}

const emptyNameIndex = readonlyIndex(new Map<string, never>());

export function nameIndex<T extends { readonly name: string }>(items: readonly T[]): ReadonlyMap<string, T> {
  if (!items.length) return emptyNameIndex;
  const index = new Map<string, T>();
  for (const item of items) if (!index.has(item.name)) index.set(item.name, item);
  return readonlyIndex(index);
}
