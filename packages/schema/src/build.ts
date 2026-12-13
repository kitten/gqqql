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
import { buildFieldPolicies } from './field-policies';
import {
  indexPossibleTypes,
  nameIndex,
  readonlyIndex,
  type Directive,
  type Field,
  type Interface,
  type NamedType,
  type Object as ObjectType,
  type Schema,
  type SchemaConfig,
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
  return Object.freeze({ ...schema, [profileKey]: profile });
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

function assertProfileDirective(profile: FeatureProfile, name: string): void {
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

function assertAppliedProfile(directives: readonly { readonly name: string }[], profile: FeatureProfile): void {
  for (const directive of directives) assertProfileDirective(profile, directive.name);
}

function immutableCopy<T>(value: T, mode?: 'reuse' | 'transfer'): T {
  if (value === null || typeof value !== 'object') return value;
  if (mode) {
    if (mode === 'transfer') {
      if (value === EMPTY) return value;
      if (Array.isArray(value)) {
        for (const child of value) immutableCopy(child, mode);
      } else {
        for (const key in value) if (Object.hasOwn(value, key)) immutableCopy((value as Record<string, unknown>)[key], mode);
      }
      return Object.freeze(value);
    }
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
  return Object.freeze({ ...field, argumentMap: nameIndex(field.arguments) });
}

function finalizeType(type: TypeDefinition, profile?: FeatureProfile): NamedType {
  switch (type.kind) {
    case Kind.ObjectType:
    case Kind.InterfaceType: {
      if (profile) for (const field of type.fields) {
        for (const argument of field.arguments)
          if (argument.directives.length) assertAppliedProfile(argument.directives, profile);
        if (field.directives.length) assertAppliedProfile(field.directives, profile);
      }
      const fields = Object.freeze(type.fields.map(fieldRecord));
      return Object.freeze({ ...type, fields, fieldMap: nameIndex(fields) });
    }
    case Kind.InputObjectType:
      if (profile) for (const field of type.fields)
        if (field.directives.length) assertAppliedProfile(field.directives, profile);
      return Object.freeze({
        ...type,
        fieldMap: nameIndex(type.fields),
        isOneOf: type.directives.some((directive) => directive.name === 'oneOf'),
      });
    case Kind.EnumType:
      if (profile) for (const value of type.values)
        if (value.directives.length) assertAppliedProfile(value.directives, profile);
      return Object.freeze({ ...type, valueMap: nameIndex(type.values) });
    default:
      return type;
  }
}

function finalizeDirective(node: DirectiveDefinition, builtin: boolean, profile?: FeatureProfile): Directive {
  if (profile) {
    assertProfileDirective(profile, node.name);
    for (const argument of node.arguments)
      if (argument.directives.length) assertAppliedProfile(argument.directives, profile);
  }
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

export function schemaFromConfig(config: SchemaConfig): Schema {
  return profileSchemaFromConfig(config);
}

/** @internal */
export function profileSchemaFromConfig(config: SchemaConfig, profile?: FeatureProfile): Schema {
  return profileSchemaFromSDL({ kind: Kind.SchemaDocument, definitions: makeDefinitions(config) }, profile, config.fieldPolicies);
}

function normalizeOwnedDocument(source: SchemaDocument): SchemaDocument {
  let schema: SchemaDefinition | undefined;
  const types = new Map<string, TypeDefinition>(), directives = new Map<string, DirectiveDefinition>();
  for (const node of source.definitions) {
    if (node.kind === Kind.Schema) schema ??= node;
    else if (node.kind === Kind.DirectiveDefinition) { if (!directives.has(node.name)) directives.set(node.name, node); }
    else if (!types.has(node.name)) types.set(node.name, node);
  }
  return immutableCopy<SchemaDocument>({ kind: Kind.SchemaDocument, definitions: [...(schema ? [schema] : EMPTY), ...types.values(), ...directives.values()] }, 'transfer');
}

function ownedError(code: string, message: string, coordinate?: string): SchemaError {
  return Object.freeze({ code, message, ...(coordinate === undefined ? {} : { coordinate }) });
}

// @ref LLP 0007#schema-model
export function profileSchemaFromOwnedConfig(
  config: SchemaConfig,
  profile: FeatureProfile,
): Schema {
  const nodes: TypeSystemDefinition[] = [];
  if (config.roots !== undefined || config.description != null) {
    const rootOperations: SchemaDefinition['operations'][number][] = [];
    for (const operation of operations) {
      const name = config.roots === undefined
        ? config.types.some(type => type.name === defaultRoots[operation]) ? defaultRoots[operation] : undefined
        : config.roots[operation];
      if (name !== undefined) rootOperations.push({ kind: Kind.RootOperation, operation, type: name });
    }
    nodes.push({ kind: Kind.Schema, extension: false,
      description: config.description == null ? null : string(config.description),
      directives: EMPTY, operations: rootOperations });
  }
  nodes.push(...config.types);
  if (config.directives) nodes.push(...config.directives);
  const input: SchemaDocument = { kind: Kind.SchemaDocument, definitions: nodes };
  const checkedProfile = profile.oneOf && profile.incrementalDelivery ? undefined : profile;
  const source = immutableCopy(input, 'transfer');
  const definitions = new Map<string, NamedType>();
  const directiveDefinitions = new Map<string, Directive>();
  const errors: SchemaError[] = [];
  let schemaDefinition: SchemaDefinition | undefined;
  for (const node of source.definitions) {
    if (node.extension)
      throw new TypeError('Owned schema configuration requires definitions without extensions.');
    if (node.kind === Kind.Schema) {
      if (schemaDefinition)
        errors.push(ownedError('schemaDefinitionUnique', 'A schema can have only one definition.'));
      else schemaDefinition = node;
    } else if (node.kind === Kind.DirectiveDefinition) {
      const directive = finalizeDirective(node, node.name === 'oneOf' ? profile.oneOf : node.name === 'defer' || node.name === 'stream' ? profile.incrementalDelivery : builtinDirectiveNames.has(node.name), checkedProfile);
      if (directiveDefinitions.has(node.name))
        errors.push(ownedError('directiveNamesUnique', 'Duplicate directive ' + node.name + '.', '@' + node.name));
      else directiveDefinitions.set(node.name, directive);
    } else {
      const type = finalizeType(node, checkedProfile);
      if (definitions.has(node.name))
        errors.push(ownedError('typeNamesUnique', 'Duplicate type ' + node.name + '.', node.name));
      else definitions.set(node.name, type);
      if (builtinNames.has(node.name))
        errors.push(ownedError('typeNameNotBuiltin', 'A built-in scalar name is reserved.', node.name));
    }
    if (checkedProfile && node.directives.length) assertAppliedProfile(node.directives, checkedProfile);
  }
  const roots: Partial<Record<OperationKind, string>> = {};
  if (schemaDefinition) {
    const seen = new Set<OperationKind>();
    for (const { operation, type } of schemaDefinition.operations) {
      if (seen.has(operation))
        errors.push(ownedError('rootOperationUnique', 'Duplicate ' + operation + ' root.'));
      else roots[operation] = type;
      seen.add(operation);
    }
  } else
    for (const operation of operations)
      if (definitions.has(defaultRoots[operation])) roots[operation] = defaultRoots[operation];
  const document = errors.length ? normalizeOwnedDocument(source) : source;
  const baseDirectives = profile.oneOf ? builtinDirectives : ordinaryDirectives;
  const implicitDirectives = profile.incrementalDelivery ? [...baseDirectives, ...incrementalDirectiveDefinitions] : baseDirectives;
  return finishSchema(
    source,
    document,
    profile,
    roots,
    schemaDefinition?.description?.value ?? null,
    errors,
    builtinScalars,
    implicitDirectives,
    config.fieldPolicies,
    definitions,
    directiveDefinitions,
  );
}

export function schemaFromSDL(input: SchemaDocument, options?: { readonly fieldPolicies?: Schema['fieldPolicies'] }): Schema {
  return profileSchemaFromSDL(input, undefined, options?.fieldPolicies);
}

/** @internal */
export function profileSchemaFromSDL(input: SchemaDocument, profile?: FeatureProfile, fieldPolicies?: Schema['fieldPolicies']): Schema {
  if (profile && (!profile.oneOf || !profile.incrementalDelivery)) assertProfileDirectives(input, profile);
  const source = immutableCopy(input);
  const typeDefinitions = new Map<string, TypeDefinition>();
  const directiveDefinitions = new Map<string, DirectiveDefinition>();
  const implicitScalars = new Map<string, TypeDefinition>(builtinScalars.map(type => [type.name, type]));
  const implicitDirectives = new Map((profile?.oneOf === false ? ordinaryDirectives : builtinDirectives)
    .map(directive => [directive.name, directive]));
  if (profile?.incrementalDelivery) {
    for (const directive of incrementalDirectiveDefinitions) implicitDirectives.set(directive.name, directive);
  }
  const buildErrors: SchemaError[] = [];
  const report = (code: string, message: string, coordinate?: string) => {
    buildErrors.push(Object.freeze({ code, message, ...(coordinate === undefined ? {} : { coordinate }) }));
  };

  // NOTE(@kitten): Reserve forward extension targets in the same pass.
  let schemaDefinition: SchemaDefinition | undefined;
  for (const node of source.definitions) {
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
  for (const extension of source.definitions) {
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

  const document = immutableCopy<SchemaDocument>({
    kind: Kind.SchemaDocument,
    definitions: [
      ...(explicitSchema || hasSchemaExtension ? [mergedSchema] : EMPTY),
      ...typeDefinitions.values(),
      ...directiveDefinitions.values(),
    ],
  }, 'reuse');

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
  );
}

function finishSchema(
  source: SchemaDocument,
  document: SchemaDocument,
  profile: FeatureProfile | undefined,
  roots: Partial<Record<OperationKind, string>>,
  description: string | null,
  buildErrors: SchemaError[],
  implicitScalars: Iterable<TypeDefinition>,
  implicitDirectives: Iterable<DirectiveDefinition>,
  fieldPolicies: Schema['fieldPolicies'],
  preparedTypes?: Map<string, NamedType>,
  preparedDirectives?: Map<string, Directive>,
): Schema {
  const types = preparedTypes ?? new Map<string, NamedType>();
  const directives = preparedDirectives ?? new Map<string, Directive>();
  if (!preparedTypes) for (const node of document.definitions) {
    if (node.kind === Kind.DirectiveDefinition) directives.set(node.name, finalizeDirective(node, node.name === 'oneOf' ? profile?.oneOf !== false : node.name === 'defer' || node.name === 'stream' ? profile?.incrementalDelivery === true : builtinDirectiveNames.has(node.name)));
    else if (node.kind !== Kind.Schema) types.set(node.name, finalizeType(node));
  }
  for (const type of [...implicitScalars, ...(profile?.oneOf === false ? ordinaryIntrospection : introspectionTypes)]) {
    if (!types.has(type.name)) types.set(type.name, finalizedBuiltinTypes.get(type) ?? finalizeType(immutableCopy(type)));
  }
  for (const directive of implicitDirectives) {
    if (!directives.has(directive.name)) directives.set(directive.name, finalizedBuiltinDirectives.get(directive) ?? finalizeDirective(immutableCopy(directive), true));
  }

  const implementations = new Map<string, (ObjectType | Interface)[]>();
  const possible = new Map<string, readonly ObjectType[]>();
  for (const type of types.values()) {
    if (type.kind === Kind.ObjectType || type.kind === Kind.InterfaceType) {
      if (type.kind === Kind.ObjectType) possible.set(type.name, Object.freeze([type]));
      for (const name of new Set(type.interfaces)) {
        const implementing = implementations.get(name);
        if (implementing) implementing.push(type);
        else implementations.set(name, [type]);
      }
    } else if (type.kind === Kind.UnionType) {
      const members = type.members.map(name => types.get(name)).filter(
        (type): type is ObjectType => type?.kind === Kind.ObjectType,
      );
      possible.set(type.name, Object.freeze(members));
    }
  }
  for (const [name, children] of implementations) {
    Object.freeze(children);
    possible.set(name, Object.freeze(children.filter((type): type is ObjectType => type.kind === Kind.ObjectType)));
  }

  for (const members of possible.values()) indexPossibleTypes(members);

  return Object.freeze({
    [profileKey]: profile,
    description,
    roots: Object.freeze(roots),
    types: readonlyIndex(types),
    directives: readonlyIndex(directives),
    possibleTypes: readonlyIndex(possible),
    interfaceImplementations: readonlyIndex(implementations),
    source,
    document,
    buildErrors: Object.freeze(buildErrors),
    ...(fieldPolicies && { fieldPolicies: buildFieldPolicies(types, fieldPolicies) }),
  });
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
    variant = Object.freeze({
      ...schema,
      [profileKey]: resolveFeatures({ incrementalDelivery: true }),
      directives: readonlyIndex(directives),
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
    variant = Object.freeze({
      ...schema,
      [profileKey]: resolveFeatures({
        [fragmentArgumentsOption]: profile.fragmentArguments,
        oneOf: profile.oneOf,
      }),
      directives: readonlyIndex(directives),
    });
    subscriptionSchemas.set(schema, variant);
  }
  return variant;
}

export function extendSchema(schema: Schema, extension: SchemaDocument): Schema {
  return profileSchemaFromSDL(
    {
      kind: Kind.SchemaDocument,
      definitions: [...schema.source.definitions, ...extension.definitions],
    },
    schemaProfile(schema),
    schema.fieldPolicies,
  );
}
