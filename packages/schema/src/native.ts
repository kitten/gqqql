// @ref LLP 0007#builder-owned-configuration
import {
  EMPTY, Kind, type ConstValue, type FeatureProfile, type FieldDefinition,
  type InputValueDefinition, type OperationKind, type StringValue, type TypeRef,
} from '@gqqql/ast';
import { assertProfileDirective, buildSchemaFromDefinitions, finishNativeSchema } from './build';
import { scalarNames } from './builtins';
import { nameIndex, nativeFieldRecord, nativeObjectRecord, unwrapType, type Field, type NamedType, type Schema, type SchemaError, type TypeDefinition } from './model';

type NamedKind = 'scalar' | 'enum' | 'input' | 'object' | 'interface' | 'union';
export interface NativeTypeRef {
  readonly nativeType: TypeRef;
  readonly nativeKind: NamedKind;
}

export function createNativeTypeRef<T extends object>(seed: T, kind: typeof Kind.NamedType, name: string, namedKind: NamedKind, ownerAnchor?: symbol): T & NativeTypeRef;
export function createNativeTypeRef<T extends object>(seed: T, kind: typeof Kind.ListType | typeof Kind.NonNullType, child: NativeTypeRef, ownerAnchor?: symbol): T & NativeTypeRef;
export function createNativeTypeRef<T extends object>(
  seed: T, kind: TypeRef['kind'], child: string | NativeTypeRef, namedKindOrAnchor?: NamedKind | symbol, ownerAnchor?: symbol,
): T & NativeTypeRef {
  let namedKind: NamedKind;
  let nativeType: TypeRef;
  if (kind === Kind.NamedType) {
    namedKind = namedKindOrAnchor as NamedKind;
    nativeType = { kind, name: child as string };
  } else {
    const ref = child as NativeTypeRef;
    if (kind === Kind.NonNullType && ref.nativeType.kind === Kind.NonNullType)
      throw new TypeError('Type is already non-null');
    nativeType = { kind, type: ref.nativeType } as TypeRef;
    namedKind = ref.nativeKind;
    ownerAnchor = namedKindOrAnchor as symbol | undefined;
  }
  const owner = seed as T & NativeTypeRef & {nativeType: TypeRef; nativeKind: NamedKind};
  owner.nativeType = nativeType;
  owner.nativeKind = namedKind;
  return anchorOwner(owner, ownerAnchor);
}


function text(value: string, block: boolean): StringValue {
  if (typeof value !== 'string') throw new TypeError('Description must be a string');
  return { kind: Kind.String, value, block };
}

function constant(value: unknown, type: TypeRef, kind: NamedKind): ConstValue {
  if (type.kind === Kind.NonNullType) {
    if (value === null) throw new TypeError(unwrapType(type) + ': Non-null default cannot be null');
    return constant(value, type.type, kind);
  }
  if (value === null) return { kind: Kind.Null };
  if (type.kind === Kind.ListType) {
    if (!Array.isArray(value)) throw new TypeError('Expected a list constant');
    const items: ConstValue[] = [];
    for (let i = 0; i < value.length; i++) {
      if (!Object.hasOwn(value, i)) throw new TypeError('List defaults cannot contain missing items');
      items.push(constant(value[i], type.type, kind));
    }
    return { kind: Kind.List, items };
  }
  if (kind === 'enum') {
    if (typeof value !== 'string') throw new TypeError('Expected enum name');
    return { kind: Kind.Enum, value };
  }
  if (kind !== 'scalar' || !(scalarNames as readonly string[]).includes(type.name))
    throw new TypeError('Named inputs and custom scalars require defaultLiteral');
  if (type.name === 'Boolean') {
    if (typeof value !== 'boolean') throw new TypeError('Expected Boolean constant');
    return { kind: Kind.Boolean, value };
  }
  if (type.name === 'Int' || type.name === 'Float') {
    if (typeof value !== 'number' || !Number.isFinite(value) ||
        (type.name === 'Int' && (!Number.isInteger(value) || value < -2_147_483_648 || value > 2_147_483_647)))
      throw new TypeError(type.name + ': Expected numeric constant (' + (type.name === 'Int' ? 'signed 32-bit integer' : 'finite number') + ').');
    return { kind: type.name === 'Int' ? Kind.Int : Kind.Float, value: String(value) };
  }
  if (typeof value !== 'string') throw new TypeError('Expected string constant');
  return { kind: Kind.String, value, block: false };
}

export interface NativeInputTemplate {
  readonly nativeType: TypeRef;
  readonly nativeDescription: StringValue | null;
  readonly nativeDefaultValue: ConstValue | null;
}
export interface NativeFieldTemplate {
  readonly nativeType: TypeRef;
  readonly nativeDescription: StringValue | null;
  readonly nativeArguments: readonly InputValueDefinition[];
  readonly argumentMap: ReadonlyMap<string, InputValueDefinition>;
  readonly nativeDirectives: FieldDefinition['directives'];
}

function anchorOwner<T extends object>(owner: T, anchor?: symbol): T {
  if (anchor !== undefined) (owner as Record<symbol, unknown>)[anchor] = owner;
  return owner;
}
export function createNativeInputTemplate<T extends object>(
  seed: T, type: NativeTypeRef, value?: unknown, literal?: ConstValue, description?: string, ownerAnchor?: symbol,
): T & NativeInputTemplate {
  const ref = type;
  if (value !== undefined && literal !== undefined) throw new TypeError('Choose default or defaultLiteral');
  const nativeDefaultValue = literal !== undefined ? literal : value !== undefined ? constant(value, ref.nativeType, ref.nativeKind) : null;
  if (ref.nativeType.kind === Kind.NonNullType && nativeDefaultValue?.kind === Kind.Null)
    throw new TypeError(unwrapType(ref.nativeType) + ': Non-null default cannot be null');
  const owner = seed as T & NativeInputTemplate & {nativeType: TypeRef; nativeDescription: StringValue | null; nativeDefaultValue: ConstValue | null};
  owner.nativeType = ref.nativeType;
  owner.nativeDescription = description === undefined ? null : text(description, true);
  owner.nativeDefaultValue = nativeDefaultValue;
  return anchorOwner(owner, ownerAnchor);
}

export function bindNativeInput(name: string, template: NativeInputTemplate): InputValueDefinition {
  return { kind: Kind.InputValueDefinition, name, type: template.nativeType,
    description: template.nativeDescription, defaultValue: template.nativeDefaultValue, directives: EMPTY };
}
export function createNativeFieldTemplate<T extends object>(
  seed: T, type: NativeTypeRef, nativeArguments: readonly InputValueDefinition[] = EMPTY,
  argumentMap?: Map<string, InputValueDefinition>, description?: string, deprecationReason?: string, ownerAnchor?: symbol,
): T & NativeFieldTemplate {
  const nativeDirectives = deprecationReason === undefined ? EMPTY : [{
    kind: Kind.Directive, name: 'deprecated', arguments: [{
      kind: Kind.Argument, name: 'reason', value: text(deprecationReason, false),
    }],
  }];
  const owner = seed as T & {nativeType: TypeRef; nativeDescription: StringValue | null;
    nativeArguments: readonly InputValueDefinition[]; argumentMap: ReadonlyMap<string, InputValueDefinition>;
    nativeDirectives: FieldDefinition['directives']};
  owner.nativeType = type.nativeType;
  owner.nativeDescription = description === undefined ? null : text(description, true);
  owner.nativeArguments = nativeArguments;
  owner.argumentMap = argumentMap ?? nameIndex(nativeArguments);
  owner.nativeDirectives = nativeDirectives;
  return anchorOwner(owner, ownerAnchor);
}
export function bindNativeField(name: string, template: NativeFieldTemplate): Field {
  return nativeFieldRecord(name, template.nativeDescription, template.nativeType, template.nativeArguments,
    template.nativeDirectives, template.argumentMap);
}
export function mergeNativeTypes(types: readonly NamedType[]): NamedType {
  if (!types.length) throw new TypeError('Native type merging requires definitions.');
  const native = types;
  if (native.length === 1) return types[0];
  const first = native[0];
  if (native.some(type => type.name !== first.name || type.kind !== first.kind)) throw new TypeError('Conflicting native type definitions.');
  const description = native.find(type => type.description !== null)?.description ?? null;
  const items = new Set<string>();
  if (first.kind === Kind.ObjectType || first.kind === Kind.InterfaceType || first.kind === Kind.InputObjectType) {
    const fields: (Field | InputValueDefinition)[] = [];
    const interfaces = new Set<string>();
    for (const type of native) {
      if (type.kind !== Kind.ObjectType && type.kind !== Kind.InterfaceType && type.kind !== Kind.InputObjectType) continue;
      if (type.kind === Kind.InputObjectType && first.kind === Kind.InputObjectType && type.isOneOf !== first.isOneOf)
        throw new TypeError('Conflicting OneOf definitions');
      for (const field of type.fields) {
        if (items.has(field.name)) throw new TypeError('Duplicate field ' + first.name + '.' + field.name);
        items.add(field.name); fields.push(field);
      }
      if (type.kind !== Kind.InputObjectType) for (const name of type.interfaces) interfaces.add(name);
    }
    const fieldMap = nameIndex(fields);
    return (first.kind === Kind.InputObjectType
      ? { ...first, description, fields: fields as readonly InputValueDefinition[], fieldMap: fieldMap as ReadonlyMap<string, InputValueDefinition> }
      : { ...first, description, fields: fields as readonly Field[], fieldMap: fieldMap as ReadonlyMap<string, Field>, interfaces: [...interfaces] });
  }
  if (first.kind === Kind.UnionType) {
    for (const type of native) if (type.kind === Kind.UnionType) for (const member of type.members) items.add(member);
    return { ...first, description, members: [...items] };
  }
  if (first.kind === Kind.EnumType) {
    const values: typeof first.values[number][] = [];
    for (const type of native) if (type.kind === Kind.EnumType) for (const value of type.values) {
      if (items.has(value.name)) throw new TypeError('Duplicate enum ' + first.name);
      items.add(value.name); values.push(value);
    }
    return { ...first, description, values, valueMap: nameIndex(values) };
  }
  throw new TypeError('Duplicate scalar ' + first.name);
}
export function createNativeType(kind: TypeDefinition['kind'], name: string, description?: string,
  names: readonly string[] = EMPTY, fields: readonly (Field | InputValueDefinition)[] = EMPTY, oneOf = false,
  fieldMap?: Map<string, Field | InputValueDefinition>): NamedType {
  const nativeDescription = description === undefined ? null : text(description, true);
  const directives = oneOf && kind === Kind.InputObjectType
    ? [{ kind: Kind.Directive, name: 'oneOf', arguments: EMPTY }] : EMPTY;
  if (kind === Kind.ObjectType || kind === Kind.InterfaceType)
    return nativeObjectRecord(kind, name, nativeDescription, false, names, fields as readonly Field[], directives,
      fieldMap ? fieldMap as Map<string, Field> : nameIndex(fields as readonly Field[]));
  let native: NamedType;
  if (kind === Kind.InputObjectType)
    native = { kind, name, description: nativeDescription, extension: false, fields: fields as readonly InputValueDefinition[], directives,
      fieldMap: fieldMap ? fieldMap as Map<string, InputValueDefinition> : nameIndex(fields as readonly InputValueDefinition[]),
      isOneOf: oneOf };
  else if (kind === Kind.EnumType) {
    const values = names.map(name => ({ kind: Kind.EnumValueDefinition, name, description: null, directives: EMPTY }));
    native = { kind, name, description: nativeDescription, extension: false, values, directives, valueMap: nameIndex(values) };
  } else if (kind === Kind.UnionType)
    native = { kind, name, description: nativeDescription, extension: false, members: names, directives };
  else native = { kind: Kind.ScalarType, name, description: nativeDescription, extension: false, directives };
  return native;
}

interface NativeConfig {
  readonly types: readonly NamedType[];
  readonly roots: Readonly<Partial<Record<OperationKind, string>>>;
  readonly description?: string | null;
  readonly fieldPolicies?: Schema['fieldPolicies'];
}

function checkConfig(config: NativeConfig): void {
  if (config.roots === undefined) throw new TypeError('Produced schemas require explicit roots.');
  if (config.description != null && typeof config.description !== 'string') throw new TypeError('Description must be a string');
}

export function profileSchemaFromNativeTypes(config: NativeConfig, profile: FeatureProfile): Schema {
  checkConfig(config);
  return buildSchemaFromDefinitions(config.types, profile, config.fieldPolicies, false,
    { roots: config.roots, description: config.description ?? null });
}

export function finishBuilderSchema(config: NativeConfig, profile: FeatureProfile): Schema {
  checkConfig(config);
  let duplicates: NamedType[] | undefined;
  const definitions = new Map<string, NamedType>();
  const errors: SchemaError[] = [];
  for (const native of config.types) {
    for (const directive of native.directives) assertProfileDirective(profile, directive.name);
    if (definitions.has(native.name)) {
      (duplicates ??= []).push(native);
      errors.push({ code: 'typeNamesUnique', message: 'Duplicate type ' + native.name + '.', coordinate: native.name });
    } else definitions.set(native.name, native);
    if ((scalarNames as readonly string[]).includes(native.name))
      errors.push({ code: 'typeNameNotBuiltin', message: 'A built-in scalar name is reserved.', coordinate: native.name });
  }
  const roots = config.roots;
  const description = config.description ?? null;
  return finishNativeSchema(definitions, roots, profile, description, errors, config.fieldPolicies,
    { duplicates, fixedRoots: true });
}
