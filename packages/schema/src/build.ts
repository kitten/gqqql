// @ref LLP 0007#schema-model
import {
  EMPTY,
  Kind,
  fragmentArgumentsOption,
  resolveFeatures,
  type DirectiveDefinition,
  type FeatureProfile,
  type InputValueDefinition,
  type OperationKind,
  type FieldDefinition,
  type SchemaDocument,
  type TypeSystemDefinition,
} from '@gqqql/ast';
import {
  builtinScalars,
  incrementalDirectiveDefinitions,
  introspectionTypes,
  ordinaryIntrospection,
} from './builtins';
import { fieldPolicyDeclarations, setFieldPolicies } from './field-policies';
import {
  attachDefinitions, declarationSites, definitionFacts, explicitRoot, groupExtension,
  hasDefaultRoots, isImplicit, matches, ordinaryType as ordinaryTypeDefinition, schemaSurface, standardDirectives, standardTypes,
  type DefinitionFacts,
} from './definitions';
import { checkSchema, type SchemaValidationRule } from './validate';
import { assertTypedSchema } from './typed-construction';
import { acceptsConstant } from './validation-values';
import {
  indexPossibleTypes,
  nameIndex,
  nativeFieldRecord,
  nativeObjectRecord,
  markTypedSchema,
  schemaValidationRequired,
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
const profileKey = Symbol.for('gqqql.schema.featureProfile');
type ProfiledSchema = Schema & { readonly [profileKey]?: FeatureProfile };

export function withSchemaProfile(schema: Schema, profile: FeatureProfile): Schema {
  const current = schemaProfile(schema);
  if ((current?.oneOf ?? true) !== profile.oneOf || (current?.incrementalDelivery ?? false) !== profile.incrementalDelivery) {
    throw new TypeError('The schema was built with a different feature profile.');
  }
  schema = schemaForUse(schema);
  const variant = schemaVariant(schema, { [profileKey]: profile });
  const cached = results.get(schema);
  if (cached) results.set(variant, { graph: variant, errors: cached.errors });
  return schemaValidationRequired(schema) ? variant : markTypedSchema(variant);
}

function schemaVariant(schema: Schema, changes: Partial<ProfiledSchema>, facts = definitionFacts(schema)): Schema {
  const { description, roots, types, directives, possibleTypes, interfaceImplementations, buildErrors } = schema;
  const variant = { [profileKey]: schemaProfile(schema), description, roots, types, directives, possibleTypes,
    interfaceImplementations, buildErrors, ...changes };
  if (schema.fieldPolicies) setFieldPolicies(variant, fieldPolicyDeclarations(schema)!, schema);
  attachDefinitions(variant, facts!);
  return variant;
}

export function schemaProfile(schema: Schema): FeatureProfile | undefined {
  return (schema as ProfiledSchema)[profileKey];
}

function enabled(name: string, profile?: FeatureProfile): boolean {
  if (name === 'oneOf') return profile?.oneOf !== false;
  return (name !== 'defer' && name !== 'stream') || profile?.incrementalDelivery === true;
}

function assertProfileDirective(profile: FeatureProfile, name: string): void {
  if (!enabled(name, profile)) throw new TypeError('The @' + name + ' directive is disabled.');
}

function assertProfileDirectives(node: TypeSystemDefinition, profile: FeatureProfile): void {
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

function checkApplications(
  base: Extendable, extension: Extendable, directives: ReadonlyMap<string, DirectiveDefinition>,
  errors: SchemaError[], coordinate?: string,
): void {
  if (base.directives.length && extension.directives.length) {
    const previous = new Set(base.directives.map(directive => directive.name));
    for (const directive of extension.directives) {
      if (previous.has(directive.name) && !directives.get(directive.name)?.repeatable) {
        errors.push({
          code: extension.kind === Kind.DirectiveDefinition ? 'directiveExtensionNotReapplied' : 'extensionDirectivesNotReapplied',
          message: 'An extension repeats @' + directive.name + '.',
          ...(coordinate === undefined ? {} : { coordinate }),
        });
      }
    }
  }
  if (extension.kind === Kind.DirectiveDefinition && extension.directives.some(directive => directive.name === extension.name)) {
    errors.push({ code: 'directiveExtensionUsesPrevious', message: 'The extension applies the directive it extends.', coordinate });
  }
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
  return nativeFieldRecord(field.name, field.description, field.type, field.arguments, field.directives);
}

function finalizeType(type: TypeDefinition): NamedType {
  switch (type.kind) {
    case Kind.ObjectType:
    case Kind.InterfaceType: {
      const fields = type.fields.map(fieldRecord);
      return nativeObjectRecord(type.kind, type.name, type.description, type.extension, type.interfaces, fields, type.directives);
    }
    case Kind.InputObjectType:
      return {
        ...type,
        fieldMap: nameIndex(type.fields),
        isOneOf: type.directives.some((directive) => directive.name === 'oneOf'),
      };
    case Kind.EnumType:
      return { ...type, valueMap: nameIndex(type.values) };
    default:
      return type;
  }
}

function finalizeDirective(node: DirectiveDefinition, builtin: boolean): Directive {
  return { ...node, builtin, argumentMap: nameIndex(node.arguments) };
}

const finalizedIntrospection = new Map<TypeDefinition, NamedType>();
for (const type of [...introspectionTypes, ...ordinaryIntrospection]) {
  if (!finalizedIntrospection.has(type)) finalizedIntrospection.set(type, finalizeType(type));
}
const ordinaryType = finalizedIntrospection.get(ordinaryTypeDefinition) as ObjectType;
const finalizedBuiltinDirectives = new Map<DirectiveDefinition, Directive>(
  [...standardDirectives.values()].map((directive) => [
    directive,
    finalizeDirective(directive, true),
  ]),
);

// NOTE(@kitten): A graph supplies a complete directive list. SDL and authored config declare additions to the defaults.
function fromConfig(config: SchemaConfig | Schema, profile?: FeatureProfile, surface?: ReturnType<typeof schemaSurface>): Schema {
  const { roots, description = null } = config;
  const fixed = surface && roots && !surface.directives.length && description === null;
  function* definitions() {
    if (!fixed && (roots || description !== null)) {
      const names = roots ?? Object.fromEntries(operations
        .filter(key => 'buildErrors' in config ? config.types.has(defaultRoots[key]) : config.types.some(type => type.name === defaultRoots[key]))
        .map(key => [key, defaultRoots[key]]));
      yield { ...explicitRoot({ roots: names, description }), directives: surface?.directives ?? EMPTY };
    }
    yield* config.types.values();
    if (config.directives) yield* config.directives.values();
  }
  const policies = 'buildErrors' in config ? fieldPolicyDeclarations(config) : config.fieldPolicies;
  return buildSchemaFromDefinitions(definitions(), profile, policies, surface ? !!surface.project : true,
    fixed ? { roots, description } : undefined, surface ? 'exact' : undefined);
}

export function importSchemaConfig(config: SchemaConfig, directives: TypeSystemDefinition['directives']): Schema {
  return fromConfig(config, undefined, { project: true, directives });
}

export function schemaFromConfig(config: SchemaConfig): SourceSchema {
  return profileSchemaFromConfig(config);
}

/** @internal */
export function profileSchemaFromConfig(config: SchemaConfig, profile?: FeatureProfile): SourceSchema {
  return fromConfig(config, profile) as SourceSchema;
}

// @ref LLP 0007#schema-model
export function finishBuilderSchema(
  types: Map<string, NamedType>, roots: Schema['roots'], profile: FeatureProfile, description: string | null,
  fieldPolicies: Schema['fieldPolicies'], literalDefaults?: readonly InputValueDefinition[],
): Schema {
  if (description !== null && typeof description !== 'string') throw new TypeError('Description must be a string');
  const directives = new Map<string, Directive>();
  for (const directive of finalizedBuiltinDirectives.values()) {
    if (enabled(directive.name, profile)) directives.set(directive.name, directive);
  }
  const facts: DefinitionFacts = { fixedRoots: true };
  for (const scalar of builtinScalars) types.set(scalar.name, scalar);
  addIntrospection(types, facts, profile);
  const schema = finishSchema(types, directives, facts, profile, roots, description, [], fieldPolicies);
  assertTypedSchema(schema, literalDefaults);
  return markTypedSchema(schema);
}

export function schemaFromSDL(input: SchemaDocument, options?: { readonly fieldPolicies?: Schema['fieldPolicies'] }): SourceSchema {
  return profileSchemaFromSDL(input, undefined, options?.fieldPolicies);
}

/** @internal */
export function profileSchemaFromSDL(input: SchemaDocument, profile?: FeatureProfile, fieldPolicies?: Schema['fieldPolicies']): SourceSchema {
  return buildSchemaFromDefinitions(input.definitions, profile, fieldPolicies, true) as SourceSchema;
}

export function buildSchemaFromDefinitions(definitions: Iterable<TypeSystemDefinition>, profile: FeatureProfile | undefined,
  fieldPolicies: Schema['fieldPolicies'], project: boolean, native?: Pick<Schema, 'description' | 'roots'>,
  base?: Schema | 'exact'): Schema {
  const facts: DefinitionFacts = { project, fixedRoots: native !== undefined };
  let pending: TypeSystemDefinition[] | undefined;
  const typeDefinitions = new Map<string, TypeDefinition>();
  const directiveDefinitions = new Map<string, DirectiveDefinition>();
  const buildErrors: SchemaError[] = [];
  if (base && base !== 'exact') {
    const duplicates = definitionFacts(base)?.importedDuplicates;
    if (duplicates) {
      facts.importedDuplicates = duplicates;
      for (const issue of duplicates) buildErrors.push(issue);
    }
  }
  const report = (code: string, message: string, coordinate?: string) => {
    buildErrors.push({ code, message, ...(coordinate === undefined ? {} : { coordinate }) });
  };

  // NOTE(@kitten): Reserve forward extension targets in the same pass.
  for (const node of definitions) {
    if (profile && (!profile.oneOf || !profile.incrementalDelivery)) assertProfileDirectives(node, profile);
    if (node.extension && base !== 'exact') {
      (pending ??= []).push(node);
      continue;
    }
    if (node.kind === Kind.Schema) {
      if (native) facts.schema ??= explicitRoot(native);
      if (facts.schema) {
        (facts.duplicates ??= []).push(node);
        report('schemaDefinitionUnique', 'A schema can have only one definition.');
      } else facts.schema = node;
      continue;
    }

    const directive = node.kind === Kind.DirectiveDefinition;
    if ((directive ? directiveDefinitions : typeDefinitions).has(node.name)) {
      const issue = directive
        ? { code: 'directiveNamesUnique', message: 'Duplicate directive ' + node.name + '.', coordinate: '@' + node.name }
        : { code: 'typeNamesUnique', message: 'Duplicate type ' + node.name + '.', coordinate: node.name };
      buildErrors.push(issue);
      // NOTE(@kitten): Replaying a discarded graph record could promote it to the declaration of an implicit built-in.
      if (base === 'exact') (facts.importedDuplicates ??= []).push(issue);
      else (facts.duplicates ??= []).push(node);
      continue;
    }
    if (!directive) {
      typeDefinitions.set(node.name, node);
      continue;
    }
    const standard = standardDirectives.get(node.name);
    if (base === 'exact' && standard && matches(standard, node, true)) {
      directiveDefinitions.set(node.name, standard);
      for (const use of node.directives) (pending ??= []).push({
        kind: Kind.DirectiveDefinition, extension: true, description: null, name: node.name, directives: [use],
        repeatable: false, arguments: EMPTY, locations: EMPTY,
      });
    } else {
      if (standard) (facts.overrides ??= new Set()).add('@' + node.name);
      directiveDefinitions.set(node.name, node);
    }
  }

  if (base === 'exact') {
    for (const [name, standard] of standardTypes) {
      const node = typeDefinitions.get(name);
      if (!node) continue;
      if (node.kind === Kind.ScalarType && matches(standard, node, true)) {
        for (const use of node.directives) (pending ??= []).push({ ...node, description: null, extension: true, directives: [use] });
      } else if (!matches(standard, node) && !(name === '__Type' && matches(ordinaryTypeDefinition, node))) continue;
      typeDefinitions.delete(name);
    }
  }
  for (const scalar of builtinScalars) {
    if (typeDefinitions.has(scalar.name)) {
      (facts.overrides ??= new Set()).add(scalar.name);
      report('typeNameNotBuiltin', 'A built-in scalar name is reserved.', scalar.name);
    } else typeDefinitions.set(scalar.name, scalar);
  }
  if (base !== 'exact') {
    for (const [name, node] of standardDirectives) {
      if (!directiveDefinitions.has(name) && (base ? base.directives.has(name) : enabled(name, profile))) {
        directiveDefinitions.set(name, node);
      }
    }
  }
  let mergedSchema = facts.schema;
  for (const extension of pending ?? EMPTY) {
    if (extension.kind === Kind.Schema) {
      if (native) facts.schema ??= explicitRoot(native);
      mergedSchema ??= facts.schema ?? {
        kind: Kind.Schema, extension: false, description: null, directives: EMPTY,
        operations: operations.flatMap(operation => typeDefinitions.has(defaultRoots[operation])
          ? [{ kind: Kind.RootOperation, operation, type: defaultRoots[operation] }] : []),
      };
      groupExtension(facts, '', facts.schema, extension);
      checkApplications(mergedSchema, extension, directiveDefinitions, buildErrors);
      mergedSchema = {
        ...mergeDirectives(mergedSchema, extension),
        operations: [...mergedSchema.operations, ...extension.operations],
      };
    } else if (extension.kind === Kind.DirectiveDefinition) {
      const coordinate = '@' + extension.name;
      const target = directiveDefinitions.get(extension.name);
      const implicit = standardDirectives.has(extension.name) && !facts.overrides?.has(coordinate);
      groupExtension(facts, coordinate, implicit ? undefined : target, extension);
      if (!target) {
        report('directiveExtensionDefined', 'Unknown directive extension target.', coordinate);
        continue;
      }
      checkApplications(target, extension, directiveDefinitions, buildErrors, coordinate);
      directiveDefinitions.set(extension.name, mergeDirectives(target, extension));
    } else {
      const target = typeDefinitions.get(extension.name);
      const implicit = builtinNames.has(extension.name) && !facts.overrides?.has(extension.name);
      groupExtension(facts, extension.name, implicit ? undefined : target, extension);
      const added = itemNames(extension);
      if (new Set(added).size !== added.length) report('extensionItemsUnique', 'Extension members must be unique.', extension.name);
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
      checkApplications(target, extension, directiveDefinitions, buildErrors, extension.name);
      typeDefinitions.set(extension.name, mergeType(target, extension));
    }
  }

  const roots: Partial<Record<OperationKind, string>> = {};
  if (mergedSchema) {
    facts.merged = mergedSchema;
    for (const { operation, type } of mergedSchema.operations) {
      if (roots[operation] !== undefined) report('rootOperationUnique', 'Duplicate ' + operation + ' root.');
      else roots[operation] = type;
    }
  } else if (!native) {
    for (const operation of operations) {
      const name = defaultRoots[operation];
      if (typeDefinitions.has(name)) roots[operation] = name;
    }
  }
  for (const [name, node] of typeDefinitions) typeDefinitions.set(name, finalizeType(node));
  for (const [name, node] of directiveDefinitions) {
    const builtin = standardDirectives.has(name) && enabled(name, profile);
    directiveDefinitions.set(name, finalizedBuiltinDirectives.get(node) ?? finalizeDirective(node, builtin));
  }
  const types = typeDefinitions as Map<string, NamedType>;
  const directives = directiveDefinitions as Map<string, Directive>;
  addIntrospection(types, facts, profile);
  return finishSchema(types, directives, facts, profile, mergedSchema ? roots : native?.roots ?? roots,
    mergedSchema?.description?.value ?? native?.description ?? null, buildErrors, fieldPolicies);
}

function addIntrospection(types: Map<string, NamedType>, facts: DefinitionFacts, profile?: FeatureProfile): void {
  for (const type of profile?.oneOf === false ? ordinaryIntrospection : introspectionTypes) {
    if (types.has(type.name)) (facts.overrides ??= new Set()).add(type.name);
    else types.set(type.name, finalizedIntrospection.get(type)!);
  }
}

function finishSchema(
  types: Schema['types'], directives: Schema['directives'], facts: DefinitionFacts, profile: FeatureProfile | undefined,
  roots: Schema['roots'], description: string | null, buildErrors: SchemaError[], fieldPolicies: Schema['fieldPolicies'],
): Schema {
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
    types,
    directives,
    possibleTypes: possible,
    interfaceImplementations: implementations,
    buildErrors,
  };
  if (fieldPolicies) setFieldPolicies(schema, fieldPolicies);
  if (facts.fixedRoots && facts.project && !facts.schema && !hasDefaultRoots(schema)) {
    facts.schema = facts.merged = explicitRoot(schema);
  }
  attachDefinitions(schema, facts);
  return schema;
}

// @ref LLP 0007#schema-model
const results = new WeakMap<Schema, { graph: Schema; errors: readonly SchemaError[] }>();

function importGraph(schema: Schema) {
  return fromConfig(schema, schemaProfile(schema), schemaSurface(schema));
}

function admission(schema: Schema) {
  const cached = results.get(schema);
  if (cached) return cached;
  const graph = definitionFacts(schema) ? schema : importGraph(schema);
  const result = { graph, errors: checkSchema(graph) };
  results.set(schema, result);
  if (graph !== schema) results.set(graph, result);
  return result;
}

export function schemaForUse(schema: Schema, check = true): Schema {
  if (definitionFacts(schema)) return schema;
  if (check) return admission(schema).graph;
  return results.get(schema)?.graph ?? importGraph(schema);
}

export function validateSchema(schema: Schema, rules?: readonly SchemaValidationRule[]): readonly SchemaError[] {
  if (!schemaValidationRequired(schema)) return EMPTY;
  return rules ? checkSchema(schemaForUse(schema, false), rules) : admission(schema).errors;
}

export function selectDirectives(schema: Schema, names: readonly string[]): Schema {
  schema = schemaForUse(schema);
  const directives = new Map<string, Directive>();
  for (const name of names) {
    const directive = schema.directives.get(name);
    if (directive) directives.set(name, directive);
  }
  return schemaVariant(schema, { directives });
}

// @ref LLP 0017#control-surface
export function bindSchemaProfile(input: Schema, profile: FeatureProfile, check = true): Schema {
  if (schemaProfile(input)) throw new TypeError('Expected an unbound schema.');
  const schema = schemaForUse(input, false);
  const bound = bindProfile(schema, profile);
  if (check && schema !== input) validateSchema(bound);
  return bound;
}

function bindProfile(schema: Schema, profile: FeatureProfile): Schema {
  if (!profile.incrementalDelivery) {
    for (const { name } of incrementalDirectiveDefinitions) {
      if (schema.directives.has(name)) assertProfileDirective(profile, name);
    }
  }
  if (!profile.oneOf || !profile.incrementalDelivery) {
    for (const site of declarationSites(schema)) assertProfileDirectives(site, profile);
  }
  if (profile.oneOf && !profile.incrementalDelivery) return withSchemaProfile(schema, profile);

  const facts = definitionFacts(schema);
  let errors: SchemaError[] | undefined;
  const directives = new Map(schema.directives);
  let types = schema.types;
  let possibleTypes = schema.possibleTypes;
  if (!profile.oneOf) {
    directives.delete('oneOf');
    const type = schema.types.get('__Type');
    if (type && isImplicit(schema, type)) {
      types = new Map(schema.types).set('__Type', ordinaryType);
      possibleTypes = new Map(schema.possibleTypes).set('__Type', [ordinaryType]);
    }
  }
  if (profile.incrementalDelivery) {
    for (const definition of incrementalDirectiveDefinitions) {
      const authored = directives.get(definition.name);
      const key = '@' + definition.name;
      const group = facts?.groups?.get(key);
      let current = authored ? { ...authored, builtin: true } : finalizedBuiltinDirectives.get(definition)!;
      if (group && !authored) {
        // NOTE(@kitten): This profile supplies a previously missing extension target.
        errors = (errors ?? schema.buildErrors).filter(issue =>
          issue.code !== 'directiveExtensionDefined' || issue.coordinate !== key);
        for (const extension of group.extensions) {
          checkApplications(current, extension, directives, errors, key);
          current = mergeDirectives(current, extension);
        }
      }
      directives.set(definition.name, current);
    }
  }
  return schemaVariant(schema, {
    [profileKey]: profile, directives, types, possibleTypes, buildErrors: errors ?? schema.buildErrors,
  });
}

const incrementalSchemas = new WeakMap<Schema, Schema>();

// @ref LLP 0010#scope
export function withIncrementalDirectives(schema: Schema): Schema {
  const profile = schemaProfile(schema);
  if (profile?.incrementalDelivery) return schemaForUse(schema);
  if (profile) throw new TypeError('Incremental delivery is disabled.');
  let variant = incrementalSchemas.get(schema);
  if (!variant) {
    variant = bindSchemaProfile(schema, resolveFeatures({ incrementalDelivery: true }));
    incrementalSchemas.set(schema, variant);
  }
  return variant;
}

const subscriptionSchemas = new WeakMap<Schema, Schema>();

/** @internal */
export function withoutIncrementalDirectives(schema: Schema): Schema {
  const profile = schemaProfile(schema);
  schema = schemaForUse(schema);
  if (!profile?.incrementalDelivery) return schema;
  let variant = subscriptionSchemas.get(schema);
  if (!variant) {
    const directives = new Map(schema.directives);
    directives.delete('defer');
    directives.delete('stream');
    let facts = definitionFacts(schema)!;
    if (facts.groups?.has('@defer') || facts.groups?.has('@stream')) {
      const groups = new Map(facts.groups);
      groups.delete('@defer');
      groups.delete('@stream');
      facts = { ...facts, groups };
    }
    variant = schemaVariant(schema, {
      [profileKey]: resolveFeatures({
        [fragmentArgumentsOption]: profile.fragmentArguments,
        oneOf: profile.oneOf,
      }),
      directives,
    }, facts);
    if (!schemaValidationRequired(schema) && incrementalDirectiveDefinitions.every(({ name }) => {
      const directive = schema.directives.get(name);
      return directive && isImplicit(schema, directive);
    })) markTypedSchema(variant);
    subscriptionSchemas.set(schema, variant);
  }
  return variant;
}

function extendNativeFields(schema: Schema, extension: SchemaDocument): Schema | undefined {
  const facts = definitionFacts(schema);
  const types = new Map(schema.types);
  const groups = new Map(facts?.groups);
  for (const node of extension.definitions) {
    if (node.kind !== Kind.ObjectType || !node.extension || node.interfaces.length || node.directives.length) return;
    const target = types.get(node.name);
    if (target?.kind !== Kind.ObjectType || isImplicit(schema, target) || target.interfaces.length) return;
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
    const group = groups.get(node.name);
    groups.set(node.name, {
      base: group?.base ?? schema.types.get(node.name),
      extensions: [...(group?.extensions ?? EMPTY), node],
    });
  }
  const result = finishSchema(types, schema.directives, { ...facts, groups }, schemaProfile(schema),
    schema.roots, schema.description, [], fieldPolicyDeclarations(schema));
  return markTypedSchema(result);
}

export function extendSchema(schema: SourceSchema, extension: SchemaDocument): SourceSchema;
export function extendSchema(schema: Schema, extension: SchemaDocument): Schema;
export function extendSchema(schema: Schema, extension: SchemaDocument): Schema {
  const proven = !schemaValidationRequired(schema);
  if (proven) {
    const simple = extendNativeFields(schema, extension);
    if (simple) return simple;
  }
  const foreign = !definitionFacts(schema);
  schema = schemaForUse(schema, false);
  const facts = definitionFacts(schema)!;
  function* definitions() {
    yield* declarationSites(schema);
    yield* extension.definitions;
  }
  const result = buildSchemaFromDefinitions(definitions(), schemaProfile(schema), fieldPolicyDeclarations(schema),
    !!facts.project, facts.fixedRoots && !facts.schema ? schema : undefined, schema);
  if (proven || foreign) {
    const errors = validateSchema(result);
    if (proven && !errors.length) return markTypedSchema(result);
  }
  return result;
}
