// @ref LLP 0007#schema-model
import {
  EMPTY,
  Kind,
  type DirectiveDefinition,
  type InputValueDefinition,
  type OperationKind,
  type FieldDefinition,
  type SchemaDocument,
  type TypeSystemDefinition,
} from '@gqqql/ast';
import { fragmentArgumentsOption, resolveFeatures, type FeatureProfile } from '@gqqql/ast/internal';
import {
  builtinScalars,
  incrementalDirectiveDefinitions,
  introspectionTypes,
  ordinaryIntrospection,
  scalarNames,
} from './builtins';
import { fieldPolicyDeclarations, setFieldPolicies } from './field-policies';
import {
  attachDefinitions,
  declarationSites,
  definitionFacts,
  explicitRoot,
  hasDefaultRoots,
  isImplicit,
  matches,
  ordinaryType as ordinaryTypeDefinition,
  projectDefinition,
  schemaProfile,
  schemaSurface,
  standardDirectives,
  standardTypes,
  type DefinitionFacts,
} from './definitions';
import { checkSchema, type SchemaValidationRule } from './validate';
import { assertTypedSchema } from './typed-construction';
import { visitDirectives } from './validation-directives';
import {
  indexPossibleTypes,
  nameIndex,
  nativeFieldRecord,
  nativeObjectRecord,
  markTypedSchema,
  schemaValidationRequired,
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

export { schemaProfile };

export function withSchemaProfile(schema: Schema, profile: FeatureProfile): Schema {
  if (!definitionFacts(schema)) return bindSchemaProfile(schema, profile);
  const current = schemaProfile(schema);
  if (
    (current?.oneOf ?? true) !== profile.oneOf ||
    (current?.incrementalDelivery ?? false) !== profile.incrementalDelivery
  ) {
    throw new TypeError('The schema was built with a different feature profile.');
  }
  return preserveValidation(schema, schemaVariant(schema, profile));
}

function preserveValidation(schema: Schema, variant: Schema): Schema {
  const cached = results.get(schema);
  if (cached) results.set(variant, cached);
  return schemaValidationRequired(schema) ? variant : markTypedSchema(variant);
}

function schemaVariant(
  schema: Schema,
  profile: FeatureProfile | undefined,
  changes?: Partial<Schema>,
  facts = definitionFacts(schema),
): Schema {
  const {
    description,
    roots,
    types,
    directives,
    possibleTypes,
    interfaceImplementations,
    buildErrors,
  } = schema;
  const variant = {
    description,
    roots,
    types,
    directives,
    possibleTypes,
    interfaceImplementations,
    buildErrors,
    ...changes,
  };
  if (schema.fieldPolicies) setFieldPolicies(variant, fieldPolicyDeclarations(schema)!, schema);
  attachDefinitions(variant, facts!, profile);
  return variant;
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
  visitDirectives(
    node,
    uses => {
      for (const use of uses) assertProfileDirective(profile, use.name);
      return false;
    },
    true,
  );
}

function groupExtension(facts: DefinitionFacts, node: TypeSystemDefinition) {
  const key =
    node.kind === Kind.Schema
      ? ''
      : node.kind === Kind.DirectiveDefinition
        ? '@' + node.name
        : node.name;
  const groups = (facts.groups ??= new Map());
  const group = groups.get(key);
  if (group) group.extensions.push(node);
  else groups.set(key, { extensions: [node] });
}

type Item = string | { readonly name: string };

function items(type: TypeSystemDefinition): readonly Item[] {
  if (
    type.kind === Kind.ObjectType ||
    type.kind === Kind.InterfaceType ||
    type.kind === Kind.InputObjectType
  ) {
    return type.fields;
  }
  if (type.kind === Kind.EnumType) return type.values;
  return type.kind === Kind.UnionType ? type.members : EMPTY;
}

function itemName(item: Item): string {
  return typeof item === 'string' ? item : item.name;
}

function overlap(
  previous: ReadonlySet<string> | ReadonlyMap<string, Field>,
  added: readonly Item[],
): string | undefined {
  for (const item of added) if (previous.has(itemName(item))) return itemName(item);
}

function duplicate(added: readonly Item[]): string | undefined {
  if (added.length < 2) return;
  if (added.length === 2) {
    return itemName(added[0]) === itemName(added[1]) ? itemName(added[0]) : undefined;
  }
  const names = new Set<string>();
  for (const item of added) {
    const name = itemName(item);
    if (names.has(name)) return name;
    names.add(name);
  }
}

function appendNew<T extends Item>(target: T[], added: readonly T[], seen: Set<string>) {
  for (const item of added) {
    const name = itemName(item);
    if (seen.has(name)) continue;
    seen.add(name);
    target.push(item);
  }
}

function draft(type: TypeSystemDefinition) {
  switch (type.kind) {
    case Kind.Schema:
      return { ...type, operations: [...type.operations] };
    case Kind.ObjectType:
    case Kind.InterfaceType:
      return { ...type, fields: [...type.fields], interfaces: [...type.interfaces] };
    case Kind.InputObjectType:
      return { ...type, fields: [...type.fields] };
    case Kind.EnumType:
      return { ...type, values: [...type.values] };
    case Kind.UnionType:
      return { ...type, members: [...type.members] };
    default:
      return { ...type };
  }
}

// NOTE(@kitten): Compare a clause with the previous state before admitting any of its members.
function overlay<T extends TypeSystemDefinition>(
  base: T | undefined,
  extensions: readonly TypeSystemDefinition[],
  directives: ReadonlyMap<string, DirectiveDefinition>,
  errors: SchemaError[],
  coordinate?: string,
  fields?: Map<string, Field>,
): T | undefined {
  const result = base && draft(base);
  const previous = fields ?? new Set<string>();
  if (base && previous instanceof Set) for (const item of items(base)) previous.add(itemName(item));
  let interfaces: Set<string> | undefined;
  let applications: Set<string> | undefined;
  let uses: TypeSystemDefinition['directives'][number][] | undefined;
  const report = (code: string, message: string) =>
    errors.push({ code, message, ...(coordinate && { coordinate }) });
  for (const node of extensions) {
    const added = items(node);
    const repeated = duplicate(added);
    if (repeated !== undefined) {
      report('extensionItemsUnique', 'Duplicate extension member "' + repeated + '".');
    }
    if (!result) {
      if (node.kind === Kind.DirectiveDefinition) {
        report(
          'directiveExtensionDefined',
          'Unknown directive extension target "@' + node.name + '".',
        );
      } else {
        report('extensionTargetDefined', 'Unknown type extension target "' + coordinate + '".');
      }
      continue;
    }
    if (result.kind !== node.kind) {
      report('extensionTargetKind', 'The extension kind does not match the target.');
      continue;
    }
    const existing = overlap(previous, added);
    if (existing !== undefined) {
      report('extensionItemsNew', 'The extension redeclares member "' + existing + '".');
    }
    if (node.kind === Kind.ObjectType || node.kind === Kind.InterfaceType) {
      if (result.kind === node.kind) {
        if (node.kind === Kind.ObjectType && node.interfaces.length) {
          interfaces ??= new Set(result.interfaces);
          const implemented = overlap(interfaces, node.interfaces);
          if (implemented !== undefined) {
            report(
              'extensionInterfacesNew',
              'The extension repeats implemented interface "' + implemented + '".',
            );
          }
          appendNew(result.interfaces, node.interfaces, interfaces);
        } else for (const name of node.interfaces) result.interfaces.push(name);
        for (const field of node.fields) {
          if (previous.has(field.name)) continue;
          if (previous instanceof Set) previous.add(field.name);
          if (!fields) result.fields.push(field);
          else {
            const record = fieldRecord(field);
            result.fields.push(record);
            fields.set(field.name, record);
          }
        }
      }
    } else if (
      node.kind === Kind.InputObjectType &&
      result.kind === node.kind &&
      previous instanceof Set
    ) {
      if (node.directives.some(use => use.name === 'oneOf')) {
        report('extensionOneOf', 'An extension cannot add @oneOf.');
      }
      appendNew(result.fields, node.fields, previous);
    } else if (
      node.kind === Kind.EnumType &&
      result.kind === node.kind &&
      previous instanceof Set
    ) {
      appendNew(result.values, node.values, previous);
    } else if (
      node.kind === Kind.UnionType &&
      result.kind === node.kind &&
      previous instanceof Set
    ) {
      appendNew(result.members, node.members, previous);
    } else if (node.kind === Kind.Schema && result.kind === node.kind) {
      for (const operation of node.operations) result.operations.push(operation);
    } else if (
      node.kind === Kind.ScalarType &&
      scalarNames.has(node.name) &&
      node.directives.some(use => use.name === 'specifiedBy')
    ) {
      report('specifiedByNotBuiltin', 'A built-in scalar cannot use @specifiedBy.');
    }
    if (!node.directives.length) continue;
    uses ??= [...result.directives];
    applications ??= new Set(uses.map(use => use.name));
    for (const use of node.directives) {
      if (applications.has(use.name) && !directives.get(use.name)?.repeatable) {
        report(
          node.kind === Kind.DirectiveDefinition
            ? 'directiveExtensionNotReapplied'
            : 'extensionDirectivesNotReapplied',
          'An extension repeats @' + use.name + '.',
        );
      }
    }

    if (
      node.kind === Kind.DirectiveDefinition &&
      node.directives.some(use => use.name === node.name)
    ) {
      report('directiveExtensionUsesPrevious', 'The extension applies the directive it extends.');
    }
    for (const use of node.directives) {
      applications.add(use.name);
      uses.push(use);
    }
  }

  if (result && uses) result.directives = uses;
  return result as T | undefined;
}

function fieldRecord(field: FieldDefinition): Field {
  return nativeFieldRecord(
    field.name,
    field.description,
    field.type,
    field.arguments,
    field.directives,
  );
}

function finalizeType(type: TypeDefinition, previous?: NamedType): NamedType {
  switch (type.kind) {
    case Kind.ObjectType:
    case Kind.InterfaceType: {
      const existing = previous?.kind === type.kind ? previous.fields : undefined;
      const fields = new Array<Field>(type.fields.length);
      for (let i = 0; i < type.fields.length; i++) {
        fields[i] = existing?.[i] ?? fieldRecord(type.fields[i]);
      }
      return nativeObjectRecord(
        type.kind,
        type.name,
        type.description,
        type.extension,
        type.interfaces,
        fields,
        type.directives,
      );
    }
    case Kind.InputObjectType:
      return {
        ...type,
        fieldMap: nameIndex(type.fields),
        isOneOf: type.directives.some(directive => directive.name === 'oneOf'),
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
  [...standardDirectives.values()].map(directive => [
    directive,
    finalizeDirective(directive, true),
  ]),
);

// NOTE(@kitten): A graph supplies a complete directive list. SDL and authored config declare additions to the defaults.
export function importSchemaConfig(
  root: Pick<Schema, 'description' | 'roots' | 'fieldPolicies'>,
  definitions: Iterable<TypeSystemDefinition>,
  surface: ReturnType<typeof schemaSurface>,
  mode: 'flat' | 'grouped',
): Schema {
  function* explicit() {
    yield { ...explicitRoot(root), directives: surface.directives };
    yield* definitions;
  }
  const fixed = root.description === null && !surface.directives.length;
  return buildSchemaFromDefinitions(
    fixed ? definitions : explicit(),
    undefined,
    root.fieldPolicies,
    !!surface.project,
    fixed ? root : undefined,
    mode,
  );
}

/** Builds a schema from programmatic type and directive definitions. */
export function schemaFromConfig(config: SchemaConfig): SourceSchema {
  return profileSchemaFromConfig(config);
}

export function profileSchemaFromConfig(
  config: SchemaConfig,
  profile?: FeatureProfile,
): SourceSchema {
  function* definitions() {
    const { roots, description = null } = config;
    if (roots || description !== null) {
      const names =
        roots ??
        Object.fromEntries(
          operations
            .filter(key => config.types.some(type => type.name === defaultRoots[key]))
            .map(key => [key, defaultRoots[key]]),
        );
      yield explicitRoot({ roots: names, description });
    }
    yield* config.types;
    if (config.directives) yield* config.directives;
  }
  return buildSchemaFromDefinitions(
    definitions(),
    profile,
    config.fieldPolicies,
    true,
  ) as SourceSchema;
}

// @ref LLP 0007#schema-model
export function finishBuilderSchema(
  types: Map<string, NamedType>,
  roots: Schema['roots'],
  profile: FeatureProfile,
  description: string | null,
  fieldPolicies: Schema['fieldPolicies'],
  literalDefaults?: readonly InputValueDefinition[],
): Schema {
  if (description !== null && typeof description !== 'string') {
    throw new TypeError('Description must be a string');
  }

  const directives = new Map<string, Directive>();
  for (const directive of finalizedBuiltinDirectives.values()) {
    if (enabled(directive.name, profile)) directives.set(directive.name, directive);
  }

  const facts: DefinitionFacts = { fixedRoots: true };
  for (const scalar of builtinScalars) types.set(scalar.name, scalar);
  addIntrospection(types, facts, profile);
  const schema = finishSchema(
    types,
    directives,
    facts,
    profile,
    roots,
    description,
    [],
    fieldPolicies,
  );
  assertTypedSchema(schema, literalDefaults);
  return markTypedSchema(schema);
}

/** Builds a schema from a parsed SDL document. */
export function schemaFromSDL(
  input: SchemaDocument,
  options?: { readonly fieldPolicies?: Schema['fieldPolicies'] },
): SourceSchema {
  return profileSchemaFromSDL(input, undefined, options?.fieldPolicies);
}

export function profileSchemaFromSDL(
  input: SchemaDocument,
  profile?: FeatureProfile,
  fieldPolicies?: Schema['fieldPolicies'],
): SourceSchema {
  return buildSchemaFromDefinitions(
    input.definitions,
    profile,
    fieldPolicies,
    true,
  ) as SourceSchema;
}

export function buildSchemaFromDefinitions(
  definitions: Iterable<TypeSystemDefinition>,
  profile: FeatureProfile | undefined,
  fieldPolicies: Schema['fieldPolicies'],
  project: boolean,
  native?: Pick<Schema, 'description' | 'roots'>,
  base?: Schema | 'flat' | 'grouped',
): Schema {
  const exact = typeof base === 'string';
  const facts: DefinitionFacts = { project, fixedRoots: native !== undefined };
  const typeDefinitions = new Map<string, TypeDefinition>();
  const directiveDefinitions = new Map<string, DirectiveDefinition>();
  const buildErrors: SchemaError[] = [];
  if (base && !exact) {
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
    if (profile && (!profile.oneOf || !profile.incrementalDelivery)) {
      assertProfileDirectives(node, profile);
    }
    if (node.extension) {
      groupExtension(facts, node);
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
        ? {
            code: 'directiveNamesUnique',
            message: 'Duplicate directive ' + node.name + '.',
            coordinate: '@' + node.name,
          }
        : {
            code: 'typeNamesUnique',
            message: 'Duplicate type ' + node.name + '.',
            coordinate: node.name,
          };
      buildErrors.push(issue);
      // NOTE(@kitten): Replaying a discarded graph record could promote it to the declaration of an implicit built-in.
      if (exact) (facts.importedDuplicates ??= []).push(issue);
      else (facts.duplicates ??= []).push(node);
      continue;
    }
    if (!directive) {
      const scalar = exact && node.kind === Kind.ScalarType && standardTypes.get(node.name);
      if (scalar && matches(scalar, node, true)) {
        typeDefinitions.set(node.name, scalar);
        for (const use of node.directives) {
          groupExtension(facts, { ...node, description: null, extension: true, directives: [use] });
        }
      } else typeDefinitions.set(node.name, node);
      continue;
    }
    const standard = standardDirectives.get(node.name);
    // NOTE(@kitten): Only a flattened graph needs applications inferred as extensions.
    if (exact && standard && matches(standard, node, base === 'flat')) {
      directiveDefinitions.set(node.name, standard);
      for (const use of node.directives) {
        groupExtension(facts, {
          kind: Kind.DirectiveDefinition,
          extension: true,
          description: null,
          name: node.name,
          directives: [use],
          repeatable: false,
          arguments: EMPTY,
          locations: EMPTY,
        });
      }
    } else {
      if (standard) (facts.overrides ??= new Set()).add('@' + node.name);
      directiveDefinitions.set(node.name, node);
    }
  }

  if (exact) {
    for (const [name, standard] of standardTypes) {
      const node = typeDefinitions.get(name);
      if (
        node &&
        (matches(standard, node) || (name === '__Type' && matches(ordinaryTypeDefinition, node)))
      ) {
        typeDefinitions.delete(name);
      }
    }
  }
  for (const scalar of builtinScalars) {
    if (typeDefinitions.has(scalar.name)) {
      (facts.overrides ??= new Set()).add(scalar.name);
      report('typeNameNotBuiltin', 'A built-in scalar name is reserved.', scalar.name);
    } else typeDefinitions.set(scalar.name, scalar);
  }

  if (!exact) {
    for (const [name, node] of standardDirectives) {
      if (
        !directiveDefinitions.has(name) &&
        (base ? base.directives.has(name) : enabled(name, profile))
      ) {
        directiveDefinitions.set(name, node);
      }
    }
  }
  let mergedSchema = facts.schema;
  for (const [key, group] of facts.groups ?? EMPTY) {
    if (!key) {
      if (native) facts.schema ??= explicitRoot(native);
      group.base = facts.schema;
      mergedSchema = overlay(
        facts.schema ?? {
          kind: Kind.Schema,
          extension: false,
          description: null,
          directives: EMPTY,
          operations: operations.flatMap(operation =>
            typeDefinitions.has(defaultRoots[operation])
              ? [{ kind: Kind.RootOperation, operation, type: defaultRoots[operation] }]
              : [],
          ),
        },
        group.extensions,
        directiveDefinitions,
        buildErrors,
      );
    } else if (key.startsWith('@')) {
      const name = key.slice(1);
      const target = directiveDefinitions.get(name);
      if (!standardDirectives.has(name) || facts.overrides?.has(key)) group.base = target;
      const merged = overlay(target, group.extensions, directiveDefinitions, buildErrors, key);
      if (merged) directiveDefinitions.set(name, merged);
    } else {
      const target = typeDefinitions.get(key);
      if (!scalarNames.has(key) || facts.overrides?.has(key)) group.base = target;
      const merged = overlay(target, group.extensions, directiveDefinitions, buildErrors, key);
      if (merged) typeDefinitions.set(key, merged);
    }
  }

  const roots: Partial<Record<OperationKind, string>> = {};
  if (mergedSchema) {
    facts.merged = mergedSchema;
    for (const { operation, type } of mergedSchema.operations) {
      if (roots[operation] !== undefined) {
        report('rootOperationUnique', 'Duplicate ' + operation + ' root.');
      } else roots[operation] = type;
    }
  } else if (!native) {
    for (const operation of operations) {
      const name = defaultRoots[operation];
      if (typeDefinitions.has(name)) roots[operation] = name;
    }
  }
  const owned = base && !exact ? base : undefined;
  const priorGroups = owned && definitionFacts(owned)?.groups;
  for (const [name, node] of typeDefinitions) {
    const previous = owned?.types.get(name);
    if (previous === node) continue;
    // NOTE(@kitten): Replayed extensions preserve the original field prefix. A fresh declaration may shadow an implicit type.
    const group = facts.groups?.get(name);
    const prior = priorGroups?.get(name);
    if (previous && group?.base && group.base === (prior?.base ?? previous)) {
      typeDefinitions.set(
        name,
        prior?.extensions.length === group.extensions.length
          ? previous
          : finalizeType(node, previous),
      );
    } else typeDefinitions.set(name, finalizeType(node));
  }

  for (const [name, node] of directiveDefinitions) {
    if (owned?.directives.get(name) === node) continue;
    const builtin = standardDirectives.has(name) && enabled(name, profile);
    directiveDefinitions.set(
      name,
      finalizedBuiltinDirectives.get(node) ?? finalizeDirective(node, builtin),
    );
  }

  const types = typeDefinitions as Map<string, NamedType>;
  const directives = directiveDefinitions as Map<string, Directive>;
  addIntrospection(types, facts, profile);
  return finishSchema(
    types,
    directives,
    facts,
    profile,
    mergedSchema ? roots : (native?.roots ?? roots),
    mergedSchema?.description?.value ?? native?.description ?? null,
    buildErrors,
    fieldPolicies,
  );
}

function addIntrospection(
  types: Map<string, NamedType>,
  facts: DefinitionFacts,
  profile?: FeatureProfile,
): void {
  for (const type of profile?.oneOf === false ? ordinaryIntrospection : introspectionTypes) {
    if (types.has(type.name)) (facts.overrides ??= new Set()).add(type.name);
    else types.set(type.name, finalizedIntrospection.get(type)!);
  }
}

function finishSchema(
  types: Schema['types'],
  directives: Schema['directives'],
  facts: DefinitionFacts,
  profile: FeatureProfile | undefined,
  roots: Schema['roots'],
  description: string | null,
  buildErrors: SchemaError[],
  fieldPolicies: Schema['fieldPolicies'],
): Schema {
  const implementations = new Map<string, (ObjectType | Interface)[]>();
  const possible = new Map<string, readonly ObjectType[]>();
  for (const type of types.values()) {
    if (type.kind === Kind.ObjectType || type.kind === Kind.InterfaceType) {
      if (type.kind === Kind.ObjectType) possible.set(type.name, [type]);
      for (const name of type.interfaces.length > 1 ? new Set(type.interfaces) : type.interfaces) {
        const implementing = implementations.get(name);
        if (implementing) implementing.push(type);
        else implementations.set(name, [type]);
      }
    } else if (type.kind === Kind.UnionType) {
      const members = type.members
        .map(name => types.get(name))
        .filter((type): type is ObjectType => type?.kind === Kind.ObjectType);
      indexPossibleTypes(members);
      possible.set(type.name, members);
    }
  }

  for (const [name, children] of implementations) {
    const members = children.filter((type): type is ObjectType => type.kind === Kind.ObjectType);
    indexPossibleTypes(members);
    possible.set(name, members);
  }

  const schema = {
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
  attachDefinitions(schema, facts, profile);
  return schema;
}

// @ref LLP 0007#schema-model
const results = new WeakMap<Schema, readonly SchemaError[]>();

export function ownsSchema(schema: Schema): boolean {
  return !!definitionFacts(schema);
}

export function schemaForUse(schema: Schema): Schema {
  if (definitionFacts(schema)) return schema;
  const roots: Partial<Record<OperationKind, string>> = {};
  for (const operation of operations) {
    const name = schema.roots[operation];
    if (name !== undefined) roots[operation] = name;
  }
  function* projected() {
    for (const node of schema.types.values()) yield projectDefinition(node);
    for (const node of schema.directives.values()) yield projectDefinition(node);
  }
  return importSchemaConfig(
    {
      description: schema.description ?? null,
      roots,
      fieldPolicies: fieldPolicyDeclarations(schema),
    },
    projected(),
    schemaSurface(schema),
    'flat',
  );
}

/** Returns schema errors from all checks or just the named checks. */
export function validateSchema(
  schema: Schema,
  rules?: readonly SchemaValidationRule[],
): readonly SchemaError[] {
  if (!schemaValidationRequired(schema)) return EMPTY;

  const graph = schemaForUse(schema);
  if (rules) return checkSchema(graph, rules);

  const cached = results.get(graph);
  if (cached) return cached;

  const errors = checkSchema(graph);
  results.set(graph, errors);
  return errors;
}

function directiveSelection(
  schema: Schema,
  directives: Schema['directives'],
  profile?: FeatureProfile,
): Schema {
  const facts = definitionFacts(schema)!;
  let groups: DefinitionFacts['groups'];
  if (facts.groups && directives.size < schema.directives.size) {
    for (const name of schema.directives.keys()) {
      if (!directives.has(name) && facts.groups.has('@' + name)) {
        (groups ??= new Map(facts.groups)).delete('@' + name);
      }
    }
  }
  return schemaVariant(schema, profile, { directives }, groups ? { ...facts, groups } : facts);
}

export function selectDirectives(schema: Schema, names: readonly string[]): Schema {
  schema = schemaForUse(schema);
  const keys = schema.directives.keys();
  if (names.length === schema.directives.size && names.every(name => name === keys.next().value)) {
    return schema;
  }

  const directives = new Map<string, Directive>();
  for (const name of names) {
    const directive = schema.directives.get(name);
    if (directive) directives.set(name, directive);
  }

  const variant = directiveSelection(schema, directives, schemaProfile(schema));
  return directives.size === schema.directives.size ? preserveValidation(schema, variant) : variant;
}

// @ref LLP 0017#control-surface
export function bindSchemaProfile(input: Schema, profile: FeatureProfile): Schema {
  if (schemaProfile(input)) throw new TypeError('Expected an unbound schema.');
  return bindProfile(schemaForUse(input), profile);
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
      let current = authored
        ? { ...authored, builtin: true }
        : finalizedBuiltinDirectives.get(definition)!;
      if (group && !authored) {
        // NOTE(@kitten): This profile supplies a previously missing extension target.
        errors = (errors ?? schema.buildErrors).filter(
          issue => issue.code !== 'directiveExtensionDefined' || issue.coordinate !== key,
        );
        current = overlay(current, group.extensions, directives, errors, key)!;
      }
      directives.set(definition.name, current);
    }
  }
  return schemaVariant(schema, profile, {
    directives,
    types,
    possibleTypes,
    buildErrors: errors ?? schema.buildErrors,
  });
}

const incrementalSchemas = new WeakMap<Schema, Schema>();

// @ref LLP 0010#scope
export function withIncrementalDirectives(schema: Schema): Schema {
  const profile = schemaProfile(schema);
  if (profile?.incrementalDelivery) return schema;
  if (profile) throw new TypeError('Incremental delivery is disabled.');
  if (!definitionFacts(schema)) {
    return bindSchemaProfile(schema, resolveFeatures({ incrementalDelivery: true }));
  }

  let variant = incrementalSchemas.get(schema);
  if (!variant) {
    variant = bindProfile(schema, resolveFeatures({ incrementalDelivery: true }));
    incrementalSchemas.set(schema, variant);
  }
  return variant;
}

const subscriptionSchemas = new WeakMap<Schema, Schema>();

export function withoutIncrementalDirectives(schema: Schema): Schema {
  const profile = schemaProfile(schema);
  if (!profile?.incrementalDelivery) return schemaForUse(schema);
  let variant = subscriptionSchemas.get(schema);
  if (!variant) {
    const directives = new Map(schema.directives);
    directives.delete('defer');
    directives.delete('stream');
    variant = directiveSelection(
      schema,
      directives,
      resolveFeatures({
        [fragmentArgumentsOption]: profile.fragmentArguments,
        oneOf: profile.oneOf,
      }),
    );
    if (
      !schemaValidationRequired(schema) &&
      incrementalDirectiveDefinitions.every(({ name }) => {
        const directive = schema.directives.get(name);
        return directive && isImplicit(schema, directive);
      })
    ) {
      markTypedSchema(variant);
    }
    subscriptionSchemas.set(schema, variant);
  }
  return variant;
}

const hasApplications = () => true;

function extendTypes(
  schema: Schema,
  { definitions: sites }: SchemaDocument,
  proven: boolean,
  fieldPolicies?: Schema['fieldPolicies'],
): Schema | undefined {
  const facts = definitionFacts(schema);
  if (!facts) return;
  if (
    !proven &&
    (!facts.project ||
      facts.fixedRoots ||
      results.has(schema) ||
      schema.buildErrors.length ||
      facts.repair ||
      facts.duplicates?.length ||
      facts.importedDuplicates?.length)
  ) {
    return;
  }
  // NOTE(@kitten): Removing a repeatable directive can invalidate earlier extensions.
  if (!proven && facts.groups) {
    for (const key of facts.groups.keys()) {
      const owner = !key
        ? facts.merged
        : key.startsWith('@')
          ? schema.directives.get(key.slice(1))
          : schema.types.get(key);
      if (!owner) return;
      const uses = owner.directives;
      for (let i = 1; i < uses.length; i++) if (!schema.directives.has(uses[i].name)) return;
    }
  }
  const changes = new Map<string, NamedType>();
  const batch: DefinitionFacts = {};
  for (const node of sites) {
    if (
      node.kind === Kind.Schema ||
      node.kind === Kind.DirectiveDefinition ||
      node.name.startsWith('__') ||
      scalarNames.has(node.name) ||
      visitDirectives(node, hasApplications)
    ) {
      return;
    }
    if (node.extension) {
      if (
        node.kind !== Kind.ObjectType &&
        node.kind !== Kind.UnionType &&
        node.kind !== Kind.EnumType
      ) {
        return;
      }
      groupExtension(batch, node);
    } else {
      if (
        schema.types.has(node.name) ||
        changes.has(node.name) ||
        operations.some(op => defaultRoots[op] === node.name)
      ) {
        return;
      }
      changes.set(node.name, finalizeType(node));
    }
  }

  const errors: SchemaError[] = [];
  const groups = batch.groups ? new Map(facts.groups) : facts.groups;
  for (const [name, group] of batch.groups ?? EMPTY) {
    const target = changes.get(name) ?? schema.types.get(name);
    if (!target || group.extensions.some(node => node.kind !== target.kind)) return;
    // NOTE(@kitten): Iterate the first-wins index without allocating entry pairs.
    const fields = target.kind === Kind.ObjectType ? new Map<string, Field>() : undefined;
    if (target.kind === Kind.ObjectType) {
      target.fieldMap.forEach((field, key) => fields!.set(key, field));
    }
    const merged = overlay(target, group.extensions, schema.directives, errors, name, fields)!;
    if (merged.kind === Kind.ObjectType) changes.set(name, { ...merged, fieldMap: fields! });
    else if (merged.kind === Kind.EnumType) {
      changes.set(name, { ...merged, valueMap: nameIndex(merged.values) });
    } else changes.set(name, merged);
    const previous = facts.groups?.get(name);
    group.base = previous?.base ?? target;
    if (previous) group.extensions = previous.extensions.concat(group.extensions);
    groups!.set(name, group);
  }

  // NOTE(@kitten): Replay conflicting groups in their original diagnostic order.
  if (
    !proven &&
    facts.groups &&
    errors.length > 1 &&
    errors[0].coordinate !== errors[errors.length - 1].coordinate
  ) {
    return;
  }

  const types = new Map(schema.types);
  for (const [name, type] of changes) types.set(name, type);
  if (!proven && types.size !== schema.types.size) {
    // NOTE(@kitten): Authored declarations precede implicit types in SDL.
    for (const name of standardTypes.keys()) {
      if (facts.overrides?.has(name)) continue;
      const type = types.get(name)!;
      types.delete(name);
      types.set(name, type);
    }
  }
  const result = finishSchema(
    types,
    schema.directives,
    { ...facts, groups },
    schemaProfile(schema),
    schema.roots,
    schema.description,
    errors,
    fieldPolicies ?? fieldPolicyDeclarations(schema),
  );
  return proven
    ? proveExtension(result, checkSchema(result, undefined, { types: changes, sites }))
    : result;
}

function proveExtension(result: Schema, errors: readonly SchemaError[]): Schema {
  if (!errors.length) return markTypedSchema(result);
  definitionFacts(result)!.repair = true;
  results.set(result, errors);
  return result;
}

/** Builds a new schema by applying SDL definitions and extensions to a base schema. */
export function extendSchema(
  schema: SourceSchema,
  extension: SchemaDocument,
  fieldPolicies?: Schema['fieldPolicies'],
): SourceSchema;
export function extendSchema(
  schema: Schema,
  extension: SchemaDocument,
  fieldPolicies?: Schema['fieldPolicies'],
): Schema;
export function extendSchema(
  schema: Schema,
  extension: SchemaDocument,
  fieldPolicies?: Schema['fieldPolicies'],
): Schema {
  const proven = !schemaValidationRequired(schema);
  const local = extendTypes(schema, extension, proven, fieldPolicies);
  if (local) return local;
  schema = schemaForUse(schema);
  const facts = definitionFacts(schema)!;
  function* definitions() {
    yield* declarationSites(schema);
    yield* extension.definitions;
  }
  const result = buildSchemaFromDefinitions(
    definitions(),
    schemaProfile(schema),
    fieldPolicies ?? fieldPolicyDeclarations(schema),
    !!facts.project,
    facts.fixedRoots && !facts.schema ? schema : undefined,
    schema,
  );
  if (proven || facts.repair) return proveExtension(result, checkSchema(result));
  return result;
}
