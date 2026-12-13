import {
  EMPTY, Kind, type DirectiveDefinition, type EnumType, type FieldDefinition,
  type InputObjectType, type InputValueDefinition, type InterfaceType, type ObjectType,
  type OperationKind, type ScalarType, type SchemaDocument, type TypeRef, type TypeSystemDefinition, type UnionType,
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
  readonly source?: SchemaDocument;
  readonly document?: SchemaDocument;
  readonly buildErrors: readonly SchemaError[];
  readonly fieldPolicies?: Readonly<Record<string, FieldPolicy>>;
}

export interface SourceSchema extends Schema {
  readonly source: SchemaDocument;
  readonly document: SchemaDocument;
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

export function nativeIndex<K, V>(map: Map<K, V>): ReadonlyMap<K, V> {
  return map;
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

export function nativeNameIndex<T extends { readonly name: string }>(items: readonly T[]): ReadonlyMap<string, T> {
  if (!items.length) return emptyNameIndex;
  const index = new Map<string, T>();
  for (const item of items) if (!index.has(item.name)) index.set(item.name, item);
  return nativeIndex(index);
}

export function nameIndex<T extends { readonly name: string }>(items: readonly T[]): ReadonlyMap<string, T> {
  if (!items.length) return emptyNameIndex;
  const index = new Map<string, T>();
  for (const item of items) if (!index.has(item.name)) index.set(item.name, item);
  return readonlyIndex(index);
}

/** @internal */
export const definitionViewsKey = Symbol.for('@gqqql/schema/v1/definition-views');
type DefinitionViews = { readonly [definitionViewsKey]?: {
  readonly source: readonly TypeSystemDefinition[]; readonly document: readonly TypeSystemDefinition[];
  readonly types: ReadonlyMap<string, NamedType>; readonly directives: ReadonlyMap<string, Directive>;
} };
const typedSchemaKey = Symbol.for('@gqqql/schema/v1/typed-schema');
type TypedSchema = Schema & { [typedSchemaKey]?: Schema };
export function markTypedSchema(schema: Schema): Schema {
  (schema as TypedSchema)[typedSchemaKey] = schema;
  return schema;
}
export function schemaValidationRequired(schema: Schema): boolean {
  return (schema as TypedSchema)[typedSchemaKey] !== schema;
}
function graphDefinitions(schema: Schema, views: NonNullable<DefinitionViews[typeof definitionViewsKey]>): readonly TypeSystemDefinition[] {
  const explicit = new Set(views.document.filter(node => node.kind !== Kind.Schema && node.kind !== Kind.DirectiveDefinition).map(node => node.name));
  const declarations: TypeSystemDefinition[] = views.document.filter(node => node.kind === Kind.Schema);
  const explicitDirectives = new Set(views.document.filter(node => node.kind === Kind.DirectiveDefinition).map(node => node.name));
  for (const [name, type] of schema.types) {
    if (explicit.has(name) || views.types.get(name) !== type) declarations.push(type);
  }
  for (const [name, directive] of schema.directives) {
    if (explicitDirectives.has(name) || views.directives.get(name) !== directive) declarations.push(directive);
  }
  return declarations;
}
function currentGraph(schema: Schema, views: NonNullable<DefinitionViews[typeof definitionViewsKey]>): boolean {
  return !schemaValidationRequired(schema) || (views.types === schema.types && views.directives === schema.directives);
}
export function sourceDefinitions(schema: Schema): readonly TypeSystemDefinition[] {
  const views = (schema as Schema & DefinitionViews)[definitionViewsKey];
  return views ? currentGraph(schema, views) ? views.source : graphDefinitions(schema, views) : schema.source?.definitions ?? EMPTY;
}
export function schemaDocumentDefinitions(schema: Schema): readonly TypeSystemDefinition[] {
  const views = (schema as Schema & DefinitionViews)[definitionViewsKey];
  return views ? currentGraph(schema, views) ? views.document : graphDefinitions(schema, views) : schema.document?.definitions ?? EMPTY;
}
export function schemaDefinition(schema: Schema): import('@gqqql/ast').SchemaDefinition | undefined {
  const declared = sourceDefinitions(schema).find(node => node.kind === Kind.Schema && !node.extension);
  if (declared?.kind === Kind.Schema) return declared;
  if (!(definitionViewsKey in schema)) return undefined;
  return { kind: Kind.Schema, extension: false, description: schema.description === null ? null : {kind:Kind.String,value:schema.description,block:false},
    directives: EMPTY, operations: (['query','mutation','subscription'] as const).flatMap(operation => {
      const type = schema.roots[operation];
      return type === undefined ? [] : [{kind:Kind.RootOperation,operation,type}];
    }) };
}


// @ref LLP 0007#schema-model
export function nativeFieldRecord(name: string, description: FieldDefinition['description'], type: TypeRef,
  args: readonly InputValueDefinition[], directives: FieldDefinition['directives'], argumentMap = nameIndex(args)): Field {
  return { kind: Kind.FieldDefinition, name, description, type, arguments: args, directives, argumentMap };
}
export function nativeObjectRecord(kind: typeof Kind.ObjectType | typeof Kind.InterfaceType, name: string,
  description: ObjectType['description'], extension: boolean, interfaces: readonly string[], fields: readonly Field[],
  directives: ObjectType['directives'], fieldMap = nameIndex(fields)): Object | Interface {
  return { kind, name, description, extension, interfaces, fields, directives, fieldMap };
}
