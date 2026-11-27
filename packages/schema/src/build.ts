// @ref LLP 0007#schema-model
import {
  EMPTY, Kind, type DirectiveDefinition, type OperationKind, type FieldDefinition,
  type SchemaDefinition, type SchemaDocument, type TypeSystemDefinition,
} from '@gqqql/ast';
import { builtinDirectives, builtinScalars, incrementalDirectiveDefinitions, introspectionTypes, string } from './builtins';
import {
  nameIndex, readonlyIndex, type Directive, type Field, type Interface, type NamedType,
  type Object as ObjectType, type Schema, type SchemaConfig, type SchemaError, type TypeDefinition,
} from './model';

const defaultRoots = { query: 'Query', mutation: 'Mutation', subscription: 'Subscription' } as const;
const operations = Object.keys(defaultRoots) as OperationKind[];
const builtinNames = new Set<string>(builtinScalars.map(type => type.name));

function immutableCopy<T>(value: T): T {
  if (Array.isArray(value)) return (value.length ? Object.freeze(value.map(immutableCopy)) : EMPTY) as T;
  if (value === null || typeof value !== 'object') return value;
  return Object.freeze(Object.fromEntries(
    Object.entries(value).map(([key, child]) => [key, immutableCopy(child)]),
  )) as T;
}

function itemNames(type: TypeDefinition): readonly string[] {
  switch (type.kind) {
    case Kind.ObjectType:
    case Kind.InterfaceType:
    case Kind.InputObjectType:
      return type.fields.map(field => field.name);
    case Kind.UnionType:
      return type.members;
    case Kind.EnumType:
      return type.values.map(value => value.name);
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

function finalizeType(type: TypeDefinition): NamedType {
  switch (type.kind) {
    case Kind.ObjectType:
    case Kind.InterfaceType: {
      const fields = Object.freeze(type.fields.map(fieldRecord));
      return Object.freeze({ ...type, fields, fieldMap: nameIndex(fields) });
    }
    case Kind.InputObjectType:
      return Object.freeze({ ...type, fieldMap: nameIndex(type.fields) });
    case Kind.EnumType:
      return Object.freeze({ ...type, valueMap: nameIndex(type.values) });
    default:
      return type;
  }
}

function finalizeDirective(node: DirectiveDefinition, builtin: boolean): Directive {
  return Object.freeze({ ...node, builtin, argumentMap: nameIndex(node.arguments) });
}

function makeDefinitions(config: SchemaConfig): readonly TypeSystemDefinition[] {
  const definitions: TypeSystemDefinition[] = [...config.types, ...(config.directives ?? EMPTY)];
  if (config.roots !== undefined || config.description != null) {
    const roots = config.roots ?? Object.fromEntries(
      operations.filter(operation => config.types.some(type => type.name === defaultRoots[operation]))
        .map(operation => [operation, defaultRoots[operation]]),
    );
    definitions.unshift({
      kind: Kind.Schema,
      extension: false,
      description: config.description == null ? null : string(config.description),
      directives: EMPTY,
      operations: operations.flatMap(operation => {
        const type = roots[operation];
        return type === undefined ? [] : [{ kind: Kind.RootOperation, operation, type }];
      }),
    });
  }
  return definitions;
}

export function schemaFromConfig(config: SchemaConfig): Schema {
  return schemaFromSDL({ kind: Kind.SchemaDocument, definitions: makeDefinitions(config) });
}

export function schemaFromSDL(input: SchemaDocument): Schema {
  const source = immutableCopy(input);
  const typeDefinitions = new Map<string, TypeDefinition>();
  const directiveDefinitions = new Map<string, DirectiveDefinition>();
  const implicitScalars = new Map<string, TypeDefinition>(builtinScalars.map(type => [type.name, type]));
  const implicitDirectives = new Map(builtinDirectives.map(directive => [directive.name, directive]));
  const buildErrors: SchemaError[] = [];
  const report = (code: string, message: string, coordinate?: string) => {
    buildErrors.push(Object.freeze({ code, message, ...(coordinate === undefined ? {} : { coordinate }) }));
  };

  // Index definitions before applying any extensions, including forward targets.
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
  });

  const types = new Map<string, NamedType>();
  const directives = new Map<string, Directive>();
  for (const node of document.definitions) {
    if (node.kind === Kind.DirectiveDefinition) directives.set(node.name, finalizeDirective(node, implicitDirectives.has(node.name)));
    else if (node.kind !== Kind.Schema) types.set(node.name, finalizeType(node));
  }
  for (const type of [...implicitScalars.values(), ...introspectionTypes]) {
    if (!types.has(type.name)) types.set(type.name, finalizeType(immutableCopy(type)));
  }
  for (const directive of implicitDirectives.values()) {
    if (!directives.has(directive.name)) directives.set(directive.name, finalizeDirective(immutableCopy(directive), true));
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

  return Object.freeze({
    description: mergedSchema.description?.value ?? null,
    roots: Object.freeze(roots),
    types: readonlyIndex(types),
    directives: readonlyIndex(directives),
    possibleTypes: readonlyIndex(possible),
    interfaceImplementations: readonlyIndex(implementations),
    source,
    document,
    buildErrors: Object.freeze(buildErrors),
  });
}

const incrementalSchemas = new WeakMap<Schema, Schema>();

// @ref LLP 0010#scope
export function withIncrementalDirectives(schema: Schema): Schema {
  let variant = incrementalSchemas.get(schema);
  if (!variant) {
    const directives = new Map(schema.directives);
    for (const definition of incrementalDirectiveDefinitions) {
      directives.set(definition.name, finalizeDirective(immutableCopy(definition), true));
    }
    variant = Object.freeze({ ...schema, directives: readonlyIndex(directives) });
    incrementalSchemas.set(schema, variant);
    incrementalSchemas.set(variant, variant);
  }
  return variant;
}

export function extendSchema(schema: Schema, extension: SchemaDocument): Schema {
  return schemaFromSDL({ kind: Kind.SchemaDocument, definitions: [...schema.source.definitions, ...extension.definitions] });
}
