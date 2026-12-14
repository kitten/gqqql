// @ref LLP 0007#schema-model
import {
  EMPTY,
  Kind,
  fragmentArgumentsOption,
  resolveFeatures,
  type DirectiveDefinition,
  type FeatureProfile,
  type OperationKind,
  type FieldDefinition,
  type SchemaDefinition,
  type SchemaDocument,
  type TypeSystemDefinition,
} from '@gqqql/ast';
import {
  builtinDirectives,
  builtinScalars,
  incrementalDirectiveDefinitions,
  introspectionTypes,
  string,
} from './builtins';
import { buildFieldPolicies, fieldPolicyDeclarations } from './field-policies';
import { validateSchema } from './validate';
import { acceptsConstant } from './validation-values';
import {
  indexPossibleTypes,
  nameIndex,
  nativeFieldRecord,
  nativeObjectRecord,
  readonlyIndex,
  definitionViewsKey,
  markTypedSchema,
  schemaValidationRequired,
  schemaDocumentDefinitions,
  sourceDefinitions,
  isInputType,
  unwrapType,
  type Directive,
  type Field,
  type Interface,
  type NamedType,
  type Object as ObjectType,
  type Schema,
  type SchemaConfig,
  type SourceSchema,
  type SchemaError,
  type TypeDefinition,
} from './model';

const defaultRoots = {
  query: 'Query',
  mutation: 'Mutation',
  subscription: 'Subscription',
} as const;
const operations = Object.keys(defaultRoots) as OperationKind[];
const builtinNames = new Set<string>(builtinScalars.map((type) => type.name));
const builtinDirectiveNames = new Set<string>(builtinDirectives.map(directive => directive.name));
const profileKey = Symbol.for('gqqql.schema.featureProfile');
type ProfiledSchema = Schema & { readonly [profileKey]?: FeatureProfile };

export function withSchemaProfile(schema: Schema, profile: FeatureProfile): Schema {
  return schemaVariant(schema, { [profileKey]: profile });
}

function schemaVariant(schema: Schema, changes: object): Schema {
  const descriptors = Object.getOwnPropertyDescriptors(schema);
  for (const key of Reflect.ownKeys(changes)) {
    const descriptor = Object.getOwnPropertyDescriptor(changes, key)!;
    Object.defineProperty(descriptors, key, { value: descriptor, enumerable: true, configurable: true, writable: true });
  }
  const variant = Object.defineProperties({}, descriptors) as Schema;
  if (!schemaValidationRequired(schema)) markTypedSchema(variant);
  return definitionViewsKey in schema ? variant : Object.freeze(variant);
}

export function schemaProfile(schema: Schema): FeatureProfile | undefined {
  return (schema as ProfiledSchema)[profileKey];
}

const ordinaryDirectives = builtinDirectives.filter((directive) => directive.name !== 'oneOf');
const ordinaryIntrospection = introspectionTypes.map((type) =>
  type.kind === Kind.ObjectType && type.name === '__Type'
    ? { ...type, fields: type.fields.filter((field) => field.name !== 'isOneOf') }
    : type,
);

export function assertProfileDirective(profile: FeatureProfile, name: string): void {
  if ((!profile.oneOf && name === 'oneOf') ||
      (!profile.incrementalDelivery && (name === 'defer' || name === 'stream'))) {
    throw new TypeError('The @' + name + ' directive is disabled.');
  }
}

function assertProfileDirectives(input: SchemaDocument, profile: FeatureProfile): void {
  for (const node of input.definitions) {
    if (node.kind === Kind.DirectiveDefinition) assertProfileDirective(profile, node.name);
    if (node.kind === Kind.ObjectType || node.kind === Kind.InterfaceType) {
      for (const field of node.fields) {
        for (const argument of field.arguments) for (const directive of argument.directives) assertProfileDirective(profile, directive.name);
        for (const directive of field.directives) assertProfileDirective(profile, directive.name);
      }
    } else if (node.kind === Kind.InputObjectType || node.kind === Kind.DirectiveDefinition) {
      for (const field of node.kind === Kind.InputObjectType ? node.fields : node.arguments)
        for (const directive of field.directives) assertProfileDirective(profile, directive.name);
    } else if (node.kind === Kind.EnumType) {
      for (const value of node.values) for (const directive of value.directives) assertProfileDirective(profile, directive.name);
    }
    for (const directive of node.directives) assertProfileDirective(profile, directive.name);
  }
}

function immutableCopy<T>(value: T, mode?: 'reuse'): T {
  if (value === null || typeof value !== 'object') return value;
  if (mode) {
    if (Object.isFrozen(value)) return value;
  }
  if (Array.isArray(value))
    return (
      value.length ? Object.freeze(value.map((child) => immutableCopy(child, mode))) : EMPTY
    ) as T;
  return Object.freeze(
    Object.fromEntries(
      Object.entries(value).map(([key, child]) => [key, immutableCopy(child, mode)]),
    ),
  ) as T;
}

function itemNames(type: TypeDefinition): readonly string[] {
  switch (type.kind) {
    case Kind.ObjectType:
    case Kind.InterfaceType:
    case Kind.InputObjectType:
      return type.fields.map((field) => field.name);
    case Kind.UnionType:
      return type.members;
    case Kind.EnumType:
      return type.values.map((value) => value.name);
    default:
      return EMPTY;
  }
}

type Extendable = TypeSystemDefinition;

function mergeDirectives<T extends Extendable>(base: T, extension: Extendable): T {
  return { ...base, directives: [...base.directives, ...extension.directives] };
}

function mergeType(base: TypeDefinition, extension: TypeDefinition): TypeDefinition {
  const merged = mergeDirectives(base, extension);
  switch (merged.kind) {
    case Kind.ObjectType:
    case Kind.InterfaceType:
      if (extension.kind === merged.kind) {
        return {
          ...merged,
          interfaces: [...merged.interfaces, ...extension.interfaces],
          fields: [...merged.fields, ...extension.fields],
        };
      }
      break;
    case Kind.InputObjectType:
      if (extension.kind === merged.kind) return { ...merged, fields: [...merged.fields, ...extension.fields] };
      break;
    case Kind.EnumType:
      if (extension.kind === merged.kind) return { ...merged, values: [...merged.values, ...extension.values] };
      break;
    case Kind.UnionType:
      if (extension.kind === merged.kind) return { ...merged, members: [...merged.members, ...extension.members] };
      break;
  }
  return merged;
}

function fieldRecord(field: FieldDefinition): Field {
  return Object.freeze(nativeFieldRecord(field.name, field.description, field.type, field.arguments, field.directives));
}

function finalizeType(type: TypeDefinition): NamedType {
  switch (type.kind) {
    case Kind.ObjectType:
    case Kind.InterfaceType: {
      const fields = Object.freeze(type.fields.map(fieldRecord));
      return Object.freeze(nativeObjectRecord(type.kind, type.name, type.description, type.extension, type.interfaces, fields, type.directives));
    }
    case Kind.InputObjectType:
      return Object.freeze({
        ...type,
        fieldMap: nameIndex(type.fields),
        isOneOf: type.directives.some((directive) => directive.name === 'oneOf'),
      });
    case Kind.EnumType:
      return Object.freeze({ ...type, valueMap: nameIndex(type.values) });
    default:
      return type;
  }
}

function finalizeDirective(node: DirectiveDefinition, builtin: boolean): Directive {
  return Object.freeze({ ...node, builtin, argumentMap: nameIndex(node.arguments) });
}

const finalizedBuiltinTypes = new Map<TypeDefinition, NamedType>(
  [...new Set([...builtinScalars, ...introspectionTypes, ...ordinaryIntrospection])].map((type) => [
    type,
    finalizeType(immutableCopy(type)),
  ]),
);
const finalizedBuiltinDirectives = new Map<DirectiveDefinition, Directive>(
  [...builtinDirectives, ...incrementalDirectiveDefinitions].map((directive) => [
    directive,
    finalizeDirective(immutableCopy(directive), true),
  ]),
);

function makeDefinitions(config: SchemaConfig): readonly TypeSystemDefinition[] {
  const definitions: TypeSystemDefinition[] = [...config.types, ...(config.directives ?? EMPTY)];
  if (config.roots !== undefined || config.description != null) {
    const roots =
      config.roots ??
      Object.fromEntries(
        operations
          .filter((operation) => config.types.some((type) => type.name === defaultRoots[operation]))
          .map((operation) => [operation, defaultRoots[operation]]),
      );
    definitions.unshift({
      kind: Kind.Schema,
      extension: false,
      description: config.description == null ? null : string(config.description),
      directives: EMPTY,
      operations: operations.flatMap((operation) => {
        const type = roots[operation];
        return type === undefined ? [] : [{ kind: Kind.RootOperation, operation, type }];
      }),
    });
  }
  return definitions;
}

export function schemaFromConfig(config: SchemaConfig): SourceSchema {
  return profileSchemaFromConfig(config);
}

/** @internal */
export function profileSchemaFromConfig(config: SchemaConfig, profile?: FeatureProfile): SourceSchema {
  return profileSchemaFromSDL({ kind: Kind.SchemaDocument, definitions: makeDefinitions(config) }, profile, config.fieldPolicies);
}

// @ref LLP 0007#schema-model
export function finishNativeSchema(
  types: Map<string, NamedType>, roots: Partial<Record<OperationKind, string>>, profile: FeatureProfile,
  description: string | null, errors: SchemaError[], fieldPolicies: Schema['fieldPolicies'],
  views: { readonly source: readonly TypeSystemDefinition[]; readonly document: readonly TypeSystemDefinition[]; },
  currentDirectives?: Map<string, Directive>,
): Schema {
  const base = profile.oneOf ? builtinDirectives : ordinaryDirectives;
  const directives = profile.incrementalDelivery ? [...base, ...incrementalDirectiveDefinitions] : base;
  return finishSchema(undefined, undefined, profile, roots, description, errors, builtinScalars, directives,
    fieldPolicies, types, views, currentDirectives);
}

export function schemaFromSDL(input: SchemaDocument, options?: { readonly fieldPolicies?: Schema['fieldPolicies'] }): SourceSchema {
  return profileSchemaFromSDL(input, undefined, options?.fieldPolicies);
}

/** @internal */
export function profileSchemaFromSDL(input: SchemaDocument, profile?: FeatureProfile, fieldPolicies?: Schema['fieldPolicies']): SourceSchema {
  return buildSchemaFromDefinitions(input.definitions, profile, fieldPolicies, input) as SourceSchema;
}

function buildSchemaFromDefinitions(definitions: readonly TypeSystemDefinition[], profile?: FeatureProfile,
  fieldPolicies?: Schema['fieldPolicies'], sourceInput?: SchemaDocument, sourceFacts?: readonly TypeSystemDefinition[], previous?: Schema): Schema {
  if (profile && (!profile.oneOf || !profile.incrementalDelivery)) assertProfileDirectives({kind:Kind.SchemaDocument,definitions}, profile);
  const source = sourceInput ? immutableCopy(sourceInput) : undefined;
  const sourceNodes = source?.definitions ?? definitions;
  const typeDefinitions = new Map<string, TypeDefinition>();
  const directiveDefinitions = new Map<string, DirectiveDefinition>();
  const implicitScalars = new Map<string, TypeDefinition>(builtinScalars.map(type => [type.name, previous?.types.get(type.name) ?? type]));
  const implicitDirectives = previous ? new Map<string, DirectiveDefinition>(previous.directives)
    : new Map((profile?.oneOf === false ? ordinaryDirectives : builtinDirectives).map(directive => [directive.name, directive]));
  if (!previous && profile?.incrementalDelivery) {
    for (const directive of incrementalDirectiveDefinitions) implicitDirectives.set(directive.name, directive);
  }
  const buildErrors: SchemaError[] = [];
  const report = (code: string, message: string, coordinate?: string) => {
    buildErrors.push(Object.freeze({ code, message, ...(coordinate === undefined ? {} : { coordinate }) }));
  };

  // NOTE(@kitten): Reserve forward extension targets in the same pass.
  let schemaDefinition: SchemaDefinition | undefined;
  for (const node of sourceNodes) {
    if (node.extension) continue;
    switch (node.kind) {
      case Kind.Schema:
        if (schemaDefinition) report('schemaDefinitionUnique', 'A schema can have only one definition.');
        else schemaDefinition = node;
        break;
      case Kind.DirectiveDefinition:
        if (directiveDefinitions.has(node.name)) report('directiveNamesUnique', 'Duplicate directive ' + node.name + '.', '@' + node.name);
        else directiveDefinitions.set(node.name, node);
        break;
      default:
        if (typeDefinitions.has(node.name)) report('typeNamesUnique', 'Duplicate type ' + node.name + '.', node.name);
        else typeDefinitions.set(node.name, node);
        if (builtinNames.has(node.name)) report('typeNameNotBuiltin', 'A built-in scalar name is reserved.', node.name);
        break;
    }
  }

  function duplicateDirectives(base: Extendable, extension: Extendable, code: string, coordinate?: string): void {
    const previous = new Set(base.directives.map(directive => directive.name));
    for (const directive of extension.directives) {
      const definition = directiveDefinitions.get(directive.name) ?? implicitDirectives.get(directive.name);
      if (previous.has(directive.name) && !definition?.repeatable) {
        report(code, 'An extension repeats @' + directive.name + '.', coordinate);
      }
    }
  }

  const explicitSchema = schemaDefinition !== undefined;
  let mergedSchema: SchemaDefinition = schemaDefinition ?? {
    kind: Kind.Schema, extension: false, description: null, directives: EMPTY,
    operations: operations.flatMap(operation => typeDefinitions.has(defaultRoots[operation])
      ? [{ kind: Kind.RootOperation, operation, type: defaultRoots[operation] }] : []),
  };
  let hasSchemaExtension = false;
  for (const extension of sourceNodes) {
    if (!extension.extension) continue;
    if (extension.kind === Kind.Schema) {
      hasSchemaExtension = true;
      duplicateDirectives(mergedSchema, extension, 'extensionDirectivesNotReapplied');
      mergedSchema = {
        ...mergeDirectives(mergedSchema, extension),
        operations: [...mergedSchema.operations, ...extension.operations],
      };
    } else if (extension.kind === Kind.DirectiveDefinition) {
      const coordinate = '@' + extension.name;
      const target = directiveDefinitions.get(extension.name) ?? implicitDirectives.get(extension.name);
      if (!target) {
        report('directiveExtensionDefined', 'Unknown directive extension target.', coordinate);
        continue;
      }
      duplicateDirectives(target, extension, 'directiveExtensionNotReapplied', coordinate);
      if (extension.directives.some(directive => directive.name === extension.name)) {
        report('directiveExtensionUsesPrevious', 'The extension applies the directive it extends.', coordinate);
      }
      const definitions = directiveDefinitions.has(extension.name) ? directiveDefinitions : implicitDirectives;
      definitions.set(extension.name, mergeDirectives(target, extension));
    } else {
      const added = itemNames(extension);
      if (new Set(added).size !== added.length) report('extensionItemsUnique', 'Extension members must be unique.', extension.name);
      const target = typeDefinitions.get(extension.name) ?? implicitScalars.get(extension.name);
      if (!target) {
        report('extensionTargetDefined', 'Unknown type extension target.', extension.name);
        continue;
      }
      if (target.kind !== extension.kind) {
        report('extensionTargetKind', 'The extension kind does not match the target.', extension.name);
        continue;
      }
      const previous = new Set(itemNames(target));
      if (added.some(name => previous.has(name))) report('extensionItemsNew', 'The extension redeclares a member.', extension.name);
      if (target.kind === Kind.ObjectType && extension.kind === Kind.ObjectType &&
          extension.interfaces.some(name => target.interfaces.includes(name))) {
        report('extensionInterfacesNew', 'The extension repeats an implemented interface.', extension.name);
      }
      if (extension.kind === Kind.InputObjectType && extension.directives.some(directive => directive.name === 'oneOf')) {
        report('extensionOneOf', 'An extension cannot add @oneOf.', extension.name);
      }
      if (builtinNames.has(extension.name) && extension.directives.some(directive => directive.name === 'specifiedBy')) {
        report('specifiedByNotBuiltin', 'A built-in scalar cannot use @specifiedBy.', extension.name);
      }
      duplicateDirectives(target, extension, 'extensionDirectivesNotReapplied', extension.name);
      const definitions = typeDefinitions.has(extension.name) ? typeDefinitions : implicitScalars;
      definitions.set(extension.name, mergeType(target, extension));
    }
  }

  const roots: Partial<Record<OperationKind, string>> = {};
  const seenRoots = new Set<OperationKind>();
  for (const { operation, type } of mergedSchema.operations) {
    if (seenRoots.has(operation)) report('rootOperationUnique', 'Duplicate ' + operation + ' root.');
    else roots[operation] = type;
    seenRoots.add(operation);
  }

  const normalized: readonly TypeSystemDefinition[] = [
      ...(explicitSchema || hasSchemaExtension ? [mergedSchema] : EMPTY),
      ...typeDefinitions.values(),
      ...directiveDefinitions.values(),
    ];
  const document = sourceInput ? immutableCopy<SchemaDocument>({kind:Kind.SchemaDocument,definitions:normalized}, 'reuse') : undefined;

  return finishSchema(
    source,
    document,
    profile,
    roots,
    mergedSchema.description?.value ?? null,
    buildErrors,
    implicitScalars.values(),
    implicitDirectives.values(),
    fieldPolicies,
    undefined,
    sourceInput ? undefined : {source:sourceFacts ?? sourceNodes,document:normalized},
  );
}

function finishSchema(
  source: SchemaDocument | undefined,
  document: SchemaDocument | undefined,
  profile: FeatureProfile | undefined,
  roots: Partial<Record<OperationKind, string>>,
  description: string | null,
  buildErrors: SchemaError[],
  implicitScalars: Iterable<TypeDefinition>,
  implicitDirectives: Iterable<DirectiveDefinition>,
  fieldPolicies: Schema['fieldPolicies'],
  preparedTypes?: Map<string, NamedType>,
  nativeDefinitions?: { readonly source: readonly TypeSystemDefinition[]; readonly document: readonly TypeSystemDefinition[] },
  currentDirectives?: Map<string, Directive>,
): Schema {
  const types = preparedTypes ?? new Map<string, NamedType>();
  const directives = currentDirectives ?? new Map<string, Directive>();
  if (!preparedTypes) for (const node of document?.definitions ?? nativeDefinitions!.document) {
    if (node.kind === Kind.DirectiveDefinition) directives.set(node.name, finalizeDirective(node, node.name === 'oneOf' ? profile?.oneOf !== false : node.name === 'defer' || node.name === 'stream' ? profile?.incrementalDelivery === true : builtinDirectiveNames.has(node.name)));
    else if (node.kind !== Kind.Schema) types.set(node.name, finalizeType(node));
  }
  for (const type of [...implicitScalars, ...(profile?.oneOf === false ? ordinaryIntrospection : introspectionTypes)]) {
    if (!types.has(type.name)) types.set(type.name, finalizedBuiltinTypes.get(type) ?? finalizeType(nativeDefinitions ? type : immutableCopy(type)));
  }
  for (const directive of implicitDirectives) {
    if (!directives.has(directive.name)) directives.set(directive.name, finalizedBuiltinDirectives.get(directive) ??
      (nativeDefinitions && 'argumentMap' in directive ? directive as Directive : finalizeDirective(nativeDefinitions ? directive : immutableCopy(directive), true)));
  }

  const implementations = new Map<string, (ObjectType | Interface)[]>();
  const possible = new Map<string, readonly ObjectType[]>();
  for (const type of types.values()) {
    if (type.kind === Kind.ObjectType || type.kind === Kind.InterfaceType) {
      if (type.kind === Kind.ObjectType) possible.set(type.name, [type]);
      for (const name of new Set(type.interfaces)) {
        const implementing = implementations.get(name);
        if (implementing) implementing.push(type);
        else implementations.set(name, [type]);
      }
    } else if (type.kind === Kind.UnionType) {
      const members = type.members.map(name => types.get(name)).filter(
        (type): type is ObjectType => type?.kind === Kind.ObjectType,
      );
      possible.set(type.name, members);
    }
  }
  for (const [name, children] of implementations) {
    possible.set(name, children.filter((type): type is ObjectType => type.kind === Kind.ObjectType));
  }

  for (const members of possible.values()) indexPossibleTypes(members);

  const schema = {
    [profileKey]: profile,
    description,
    roots,
    types: types as Schema['types'],
    directives: directives as Schema['directives'],
    possibleTypes: possible as Schema['possibleTypes'],
    interfaceImplementations: implementations as Schema['interfaceImplementations'],
    buildErrors,
    ...(fieldPolicies && { fieldPolicies: buildFieldPolicies(types, fieldPolicies) }),
  };
  if (nativeDefinitions) {
    Object.assign(nativeDefinitions, {types:schema.types,directives:schema.directives});
    Object.defineProperty(schema, definitionViewsKey, {value:nativeDefinitions,enumerable:true});
    return schema;
  }
  Object.assign(schema, {source:source!,document:document!});
  Object.freeze(roots); Object.freeze(buildErrors);
  schema.types = readonlyIndex(types); schema.directives = readonlyIndex(directives);
  schema.possibleTypes = readonlyIndex(possible); schema.interfaceImplementations = readonlyIndex(implementations);
  for (const members of possible.values()) Object.freeze(members);
  for (const children of implementations.values()) Object.freeze(children);
  return Object.freeze(schema);
}

const incrementalSchemas = new WeakMap<Schema, Schema>();

// @ref LLP 0010#scope
export function withIncrementalDirectives(schema: Schema): Schema {
  const profile = schemaProfile(schema);
  if (profile?.incrementalDelivery) return schema;
  if (profile) throw new TypeError('Incremental delivery is disabled.');
  let variant = incrementalSchemas.get(schema);
  if (!variant) {
    const directives = new Map(schema.directives);
    for (const definition of incrementalDirectiveDefinitions) {
      directives.set(definition.name, finalizedBuiltinDirectives.get(definition)!);
    }
    variant = schemaVariant(schema, {
      [profileKey]: resolveFeatures({ incrementalDelivery: true }),
      directives: definitionViewsKey in schema ? directives : readonlyIndex(directives),
    });
    incrementalSchemas.set(schema, variant);
    incrementalSchemas.set(variant, variant);
  }
  return variant;
}

const subscriptionSchemas = new WeakMap<Schema, Schema>();

/** @internal */
export function withoutIncrementalDirectives(schema: Schema): Schema {
  const profile = schemaProfile(schema);
  if (!profile?.incrementalDelivery) return schema;
  let variant = subscriptionSchemas.get(schema);
  if (!variant) {
    const directives = new Map(schema.directives);
    directives.delete('defer');
    directives.delete('stream');
    variant = schemaVariant(schema, {
      [profileKey]: resolveFeatures({
        [fragmentArgumentsOption]: profile.fragmentArguments,
        oneOf: profile.oneOf,
      }),
      directives: definitionViewsKey in schema ? directives : readonlyIndex(directives),
    });
    subscriptionSchemas.set(schema, variant);
  }
  return variant;
}

function rootDefinition(schema: Schema): SchemaDefinition {
  return { kind: Kind.Schema, extension: false, description: schema.description === null ? null : string(schema.description),
    directives: EMPTY, operations: operations.flatMap(operation => {
      const type = schema.roots[operation];
      return type === undefined ? [] : [{ kind: Kind.RootOperation, operation, type }];
    }) };
}

function extendNativeFields(schema: Schema, extension: SchemaDocument): Schema | undefined {
  const declared = schemaDocumentDefinitions(schema);
  const explicit = new Set(declared.filter(node => node.kind === Kind.ObjectType).map(node => node.name));
  const types = new Map(schema.types);
  for (const node of extension.definitions) {
    if (node.kind !== Kind.ObjectType || !node.extension || node.interfaces.length || node.directives.length || !explicit.has(node.name)) return;
    const target = types.get(node.name);
    if (target?.kind !== Kind.ObjectType || target.interfaces.length) return;
    const fields = [...target.fields], index = new Map(target.fieldMap);
    for (const field of node.fields) {
      if (index.has(field.name) || field.name.startsWith('__') || field.directives.length) return;
      const output = types.get(unwrapType(field.type));
      if (output?.kind !== Kind.ScalarType && output?.kind !== Kind.EnumType) return;
      const argumentsByName = new Map<string, FieldDefinition['arguments'][number]>();
      for (const argument of field.arguments) {
        if (argument.name.startsWith('__') || argumentsByName.has(argument.name) || argument.directives.length ||
            !isInputType(types.get(unwrapType(argument.type))) ||
            (argument.defaultValue !== null && !acceptsConstant(schema, argument.type, argument.defaultValue))) return;
        argumentsByName.set(argument.name, argument);
      }
      const native = nativeFieldRecord(field.name, field.description, field.type, field.arguments, field.directives, argumentsByName);
      fields.push(native); index.set(field.name, native);
    }
    types.set(node.name, nativeObjectRecord(target.kind, target.name, target.description, target.extension,
      target.interfaces, fields, target.directives, index));
  }
  const documentDefinitions = declared.map(node => node.kind === Kind.ObjectType ? types.get(node.name)! : node);
  const source = [...sourceDefinitions(schema), ...extension.definitions];
  const result = finishNativeSchema(types, schema.roots, schemaProfile(schema)!, schema.description, [], fieldPolicyDeclarations(schema),
    { source, document: documentDefinitions }, new Map(schema.directives));
  return markTypedSchema(result);
}

export function extendSchema(schema: SourceSchema, extension: SchemaDocument): SourceSchema;
export function extendSchema(schema: Schema, extension: SchemaDocument): Schema;
export function extendSchema(schema: Schema, extension: SchemaDocument): Schema {
  if (!schemaValidationRequired(schema)) {
    const simple = extendNativeFields(schema, extension);
    if (simple) return simple;
    const declared = schemaDocumentDefinitions(schema);
    const existingSource = sourceDefinitions(schema);
    const root = declared.some(node => node.kind === Kind.Schema) ? EMPTY : [rootDefinition(schema)];
    const definitions = [...root, ...declared, ...extension.definitions];
    const sourceFacts = [...(existingSource.some(node => node.kind === Kind.Schema && !node.extension) ? EMPTY : root), ...existingSource, ...extension.definitions];
    const result = buildSchemaFromDefinitions(definitions, schemaProfile(schema), fieldPolicyDeclarations(schema), undefined, sourceFacts, schema);
    return validateSchema(result).length ? result : markTypedSchema(result);
  }
  if (definitionViewsKey in schema) {
    const declared = schemaDocumentDefinitions(schema);
    const definitions = [...(declared.some(node => node.kind === Kind.Schema) ? EMPTY : [rootDefinition(schema)]), ...declared, ...extension.definitions];
    return buildSchemaFromDefinitions(definitions, schemaProfile(schema), fieldPolicyDeclarations(schema), undefined, undefined, schema);
  }
  return profileSchemaFromSDL(
    { kind: Kind.SchemaDocument, definitions: [...sourceDefinitions(schema), ...extension.definitions] },
    schemaProfile(schema), fieldPolicyDeclarations(schema),
  );
}
