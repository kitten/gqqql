import {
  EMPTY,
  Kind,
  type DirectiveDefinition,
  type EnumType,
  type FieldDefinition,
  type InputObjectType,
  type InputValueDefinition,
  type InterfaceType,
  type ObjectType,
  type OperationKind,
  type ScalarType,
  type SchemaDocument,
  type TypeRef,
  type UnionType,
} from '@gqqql/ast';
import type { ErrorRecord } from '@gqqql/errors';

/** An AST definition of a named type for schema construction. */
export type TypeDefinition =
  | ScalarType
  | ObjectType
  | InterfaceType
  | UnionType
  | EnumType
  | InputObjectType;

/** A schema field with its arguments indexed by name. */
export interface Field extends FieldDefinition {
  readonly argumentMap: ReadonlyMap<string, InputValueDefinition>;
}

/** An object type with ordered fields and a name index. */
export type Object = Omit<ObjectType, 'fields'> & {
  readonly fields: readonly Field[];
  readonly fieldMap: ReadonlyMap<string, Field>;
};
/** An interface with ordered fields and a name index. */
export type Interface = Omit<InterfaceType, 'fields'> & {
  readonly fields: readonly Field[];
  readonly fieldMap: ReadonlyMap<string, Field>;
};
/** An input object with a field index and its OneOf status. */
export type InputObject = InputObjectType & {
  readonly fieldMap: ReadonlyMap<string, InputValueDefinition>;
  readonly isOneOf: boolean;
};
/** An enum with its values indexed by name. */
export type Enum = EnumType & {
  readonly valueMap: ReadonlyMap<string, EnumType['values'][number]>;
};
/** A directive with arguments indexed by name and a `builtin` flag. */
export type Directive = DirectiveDefinition & {
  readonly argumentMap: ReadonlyMap<string, InputValueDefinition>;
  readonly builtin: boolean;
};

/** A named type for arguments, variables and input fields. */
export type InputType = ScalarType | Enum | InputObject;
/** A named type that a field can return. */
export type OutputType = ScalarType | Enum | Object | Interface | UnionType;
/** A schema type without list or non-null wrappers. */
export type NamedType = InputType | OutputType;
/** An object, interface or union that supports nested field selections. */
export type CompositeType = Object | Interface | UnionType;

/** A schema construction or validation error with a diagnostic code. */
export interface SchemaError extends ErrorRecord {
  readonly code: string;
}

/** Pagination, bulk ID and operation cost settings for a field. */
export interface FieldPolicy {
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
  readonly costMultiplier?:
    | number
    | {
        readonly sizeArguments: readonly string[];
        readonly defaultSize?: number;
      };
}

/** A schema with operation roots, type and directive indexes, and build errors. */
export interface Schema {
  readonly description: string | null;
  readonly roots: Readonly<Partial<Record<OperationKind, string>>>;
  readonly types: ReadonlyMap<string, NamedType>;
  readonly directives: ReadonlyMap<string, Directive>;
  readonly possibleTypes: ReadonlyMap<string, readonly Object[]>;
  readonly interfaceImplementations: ReadonlyMap<string, readonly (Object | Interface)[]>;
  readonly source?: SchemaDocument;
  readonly document?: SchemaDocument;
  readonly buildErrors: readonly SchemaError[];
  readonly fieldPolicies?: Readonly<Record<string, FieldPolicy>>;
}

/** A schema with separate views of its declarations and merged definitions. */
export interface SourceSchema extends Schema {
  readonly source: SchemaDocument;
  readonly document: SchemaDocument;
}

/** Programmatic schema declarations, optional operation roots and field settings. */
export interface SchemaConfig {
  readonly types: readonly TypeDefinition[];
  readonly directives?: readonly DirectiveDefinition[];
  readonly roots?: Readonly<Partial<Record<OperationKind, string>>>;
  readonly description?: string | null;
  readonly fieldPolicies?: Schema['fieldPolicies'];
}

/** Returns the type name beneath list and non-null wrappers. */
export function unwrapType(type: TypeRef): string {
  while (type.kind !== Kind.NamedType) type = type.type;
  return type.name;
}

/** Checks whether a type is a scalar, enum or input object. */
export function isInputType(type: NamedType | undefined): type is InputType {
  return (
    type?.kind === Kind.ScalarType ||
    type?.kind === Kind.EnumType ||
    type?.kind === Kind.InputObjectType
  );
}

/** Checks whether a type can appear as a field result. */
export function isOutputType(type: NamedType | undefined): type is OutputType {
  return type !== undefined && type.kind !== Kind.InputObjectType;
}

/** Checks whether a type is an object, interface or union. */
export function isCompositeType(type: NamedType | undefined): type is CompositeType {
  return (
    type?.kind === Kind.ObjectType ||
    type?.kind === Kind.InterfaceType ||
    type?.kind === Kind.UnionType
  );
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

export function hasPossibleType(types: readonly Object[] | undefined, type: Object): boolean {
  if (!types) return false;
  if (types[0] === type) return true;
  if (types.length >= minimumMembershipSize) {
    const members = membershipSets.get(types);
    if (members) return members.has(type);
  }
  return types.includes(type, 1);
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
  if (left.length >= minimumMembershipSize && right.length >= minimumMembershipSize) {
    if (right.includes(left[0])) return true;
    const members = new Set(right);
    for (let i = 1; i < left.length; i++) if (members.has(left[i])) return true;
    return false;
  }
  return left.some(type => right.includes(type));
}

const emptyNameIndex = new Map<string, never>();

export function nameIndex<T extends { readonly name: string }>(
  items: readonly T[],
): ReadonlyMap<string, T> {
  if (!items.length) return emptyNameIndex;
  const index = new Map<string, T>();
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (!i || !index.has(item.name)) index.set(item.name, item);
  }
  return index;
}

const typedSchemaKey = Symbol.for('@gqqql/schema/v1/typed-schema');
type TypedSchema = Schema & { [typedSchemaKey]?: Schema };
export function markTypedSchema(schema: Schema): Schema {
  Object.defineProperty(schema, typedSchemaKey, { value: schema });
  return schema;
}

export function schemaValidationRequired(schema: Schema): boolean {
  return (schema as TypedSchema)[typedSchemaKey] !== schema;
}

// @ref LLP 0007#schema-model
export function nativeFieldRecord(
  name: string,
  description: FieldDefinition['description'],
  type: TypeRef,
  args: readonly InputValueDefinition[],
  directives: FieldDefinition['directives'],
  argumentMap = nameIndex(args),
): Field {
  return {
    kind: Kind.FieldDefinition,
    name,
    description,
    type,
    arguments: args,
    directives,
    argumentMap,
  };
}

export function nativeObjectRecord(
  kind: typeof Kind.ObjectType | typeof Kind.InterfaceType,
  name: string,
  description: ObjectType['description'],
  extension: boolean,
  interfaces: readonly string[],
  fields: readonly Field[],
  directives: ObjectType['directives'],
  fieldMap = nameIndex(fields),
): Object | Interface {
  return { kind, name, description, extension, interfaces, fields, directives, fieldMap };
}
