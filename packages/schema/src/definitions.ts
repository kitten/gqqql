// @ref LLP 0007#schema-model
import { EMPTY, Kind, type DirectiveDefinition, type SchemaDefinition, type SchemaDocument, type TypeSystemDefinition } from '@gqqql/ast';
import { builtinDirectives, builtinScalars, incrementalDirectiveDefinitions, introspectionTypes, ordinaryIntrospection } from './builtins';
import type { Directive, NamedType, Schema, TypeDefinition } from './model';

type Group = {
  readonly base?: TypeSystemDefinition;
  readonly extensions: TypeSystemDefinition[];
};

export interface DefinitionFacts {
  readonly project?: boolean;
  readonly fixedRoots?: boolean;
  schema?: SchemaDefinition;
  merged?: SchemaDefinition;
  groups?: Map<string, Group>;
  duplicates?: TypeSystemDefinition[];
  overrides?: Set<string>;
}

const factsKey = Symbol.for('@gqqql/schema/v1/definition-facts');
const surfaceKey = Symbol.for('@gqqql/schema/v1/schema-surface');
type WithFacts = Schema & {
  readonly [factsKey]?: { owner: Schema; facts: DefinitionFacts };
  readonly [surfaceKey]?: { project?: boolean; directives: SchemaDefinition['directives'] };
};

export function definitionFacts(schema: Schema): DefinitionFacts | undefined {
  const binding = (schema as WithFacts)[factsKey];
  if (!binding) return;
  const { owner, facts } = binding;
  if (owner === schema) return facts;
  // NOTE(@kitten): A transparent inspection proxy may expose the same graph.
  if (Object.hasOwn(schema, factsKey) && owner.types === schema.types && owner.directives === schema.directives &&
      owner.roots === schema.roots && owner.description === schema.description && owner.fieldPolicies === schema.fieldPolicies &&
      owner.possibleTypes === schema.possibleTypes && owner.interfaceImplementations === schema.interfaceImplementations &&
      owner.buildErrors === schema.buildErrors) return facts;
}

export function ownsSchema(schema: Schema): boolean {
  return definitionFacts(schema) !== undefined;
}

export function groupExtension(facts: DefinitionFacts, key: string, base: TypeSystemDefinition | undefined,
  extension: TypeSystemDefinition): void {
  const groups = facts.groups ??= new Map();
  let group = groups.get(key);
  if (!group) groups.set(key, group = { base, extensions: [] });
  group.extensions.push(extension);
}

export function attachDefinitions(schema: Schema, facts: DefinitionFacts): void {
  Object.defineProperty(schema, factsKey, { value: { owner: schema, facts } });
  const directives = facts.merged?.directives ?? EMPTY;
  if (facts.project || directives.length) {
    Object.defineProperty(schema, surfaceKey, { value: { project: facts.project, directives }, enumerable: true });
  }
  if (facts.project) attachProjections(schema);
}

const ordinaryType = ordinaryIntrospection.find(type => type.name === '__Type')!;
const standardTypes = new Map([...builtinScalars, ...introspectionTypes].map(node => [node.name, node]));
const standardDirectives = new Map([...builtinDirectives, ...incrementalDirectiveDefinitions].map(node => [node.name, node]));

export function isImplicit(schema: Schema, record: NamedType | Directive): boolean {
  const directive = record.kind === Kind.DirectiveDefinition;
  return (directive ? standardDirectives : standardTypes).has(record.name) &&
    !definitionFacts(schema)?.overrides?.has(directive ? '@' + record.name : record.name);
}

export function ownerDefinitions(schema: Schema, key: string): readonly TypeSystemDefinition[] {
  const facts = definitionFacts(schema);
  const group = facts?.groups?.get(key);
  if (group) return group.base ? [group.base, ...group.extensions] : group.extensions;
  if (!key) return facts?.schema ? [facts.schema] : EMPTY;
  const record = key.startsWith('@') ? schema.directives.get(key.slice(1)) : schema.types.get(key);
  return record && !isImplicit(schema, record) ? [record] : EMPTY;
}

export function* declarations(schema: Schema): Iterable<TypeSystemDefinition> {
  const facts = definitionFacts(schema);
  if (facts?.schema) yield facts.schema;
  for (const type of schema.types.values()) {
    if (!isImplicit(schema, type)) yield facts?.groups?.get(type.name)?.base ?? type;
  }
  for (const directive of schema.directives.values()) {
    if (!isImplicit(schema, directive)) yield facts?.groups?.get('@' + directive.name)?.base ?? directive;
  }
  if (facts?.duplicates) yield* facts.duplicates;
}

export function* extensions(schema: Schema): Iterable<TypeSystemDefinition> {
  const groups = definitionFacts(schema)?.groups;
  if (groups) for (const group of groups.values()) yield* group.extensions;
}

export function* declarationSites(schema: Schema): Iterable<TypeSystemDefinition> {
  yield* declarations(schema);
  yield* extensions(schema);
}

// NOTE(@kitten): Compare only definition fields. Derived indexes and flags have no authority on import.
function matches(expected: unknown, actual: unknown, skipApplications = false): boolean {
  if (expected === actual) return true;
  if (!expected || !actual || typeof expected !== 'object' || typeof actual !== 'object') return false;
  if (Array.isArray(expected)) return Array.isArray(actual) && expected.length === actual.length &&
    expected.every((value, index) => matches(value, actual[index]));
  return Object.entries(expected).every(([key, value]) =>
    (skipApplications && key === 'directives') || matches(value, (actual as Record<string, unknown>)[key]));
}

function* importDefinition(node: Exclude<TypeSystemDefinition, SchemaDefinition>): Iterable<TypeSystemDefinition> {
  const standard = node.kind === Kind.DirectiveDefinition ? standardDirectives.get(node.name) : standardTypes.get(node.name);
  if (!standard) {
    yield node;
    return;
  }
  if ((node.kind === Kind.ScalarType || node.kind === Kind.DirectiveDefinition) &&
      matches(standard, node, true)) {
    for (const use of node.directives) {
      const site = { name: node.name, extension: true, description: null, directives: [use] };
      yield node.kind === Kind.ScalarType ? { ...site, kind: Kind.ScalarType }
        : { ...site, kind: Kind.DirectiveDefinition, arguments: EMPTY, locations: EMPTY, repeatable: false };
    }
  } else if (!matches(standard, node) && !(node.name === '__Type' && matches(ordinaryType, node))) {
    yield node;
  }
}

export function hasProjection(schema: WithFacts): boolean {
  return schema[surfaceKey]?.project === true;
}

export function foreignRoot(schema: WithFacts): Schema | undefined {
  return !schema[surfaceKey]?.directives.length && schema.description === null && hasDefaultRoots(schema) ? schema : undefined;
}

export function* foreignDefinitions(schema: WithFacts): Iterable<TypeSystemDefinition> {
  const directives = schema[surfaceKey]?.directives ?? EMPTY;
  if (!foreignRoot(schema)) {
    yield { ...explicitRoot(schema), directives };
  }
  yield* importedRecords(schema.types.values(), schema.directives.values());
}

export function* importedRecords(types: Iterable<TypeDefinition>, directives: Iterable<DirectiveDefinition>): Iterable<TypeSystemDefinition> {
  for (const type of types) yield* importDefinition(type);
  for (const directive of directives) yield* importDefinition(directive);
}

export function hasDefaultRoots(schema: Schema): boolean {
  const roots = [['query', 'Query'], ['mutation', 'Mutation'], ['subscription', 'Subscription']] as const;
  return roots.every(([operation, name]) =>
    schema.types.has(name) ? schema.roots[operation] === name : schema.roots[operation] === undefined,
  );
}

export function* effectiveDefinitions(schema: Schema): Iterable<TypeSystemDefinition> {
  const root = definitionFacts(schema)?.merged;
  if (root) yield root;
  for (const type of schema.types.values()) if (!isImplicit(schema, type)) yield type;
  for (const directive of schema.directives.values()) if (!isImplicit(schema, directive)) yield directive;
}

export function schemaDocumentDefinitions(schema: Schema): readonly TypeSystemDefinition[] {
  return [...effectiveDefinitions(schema)];
}

export function schemaDefinition(schema: Schema): SchemaDefinition | undefined {
  const facts = definitionFacts(schema);
  if (facts?.schema || (facts?.project && !facts.fixedRoots)) return facts.schema;
  return explicitRoot(schema);
}

const operations = ['query', 'mutation', 'subscription'] as const;

export function explicitRoot(schema: Pick<Schema, 'description' | 'roots'>): SchemaDefinition {
  return {
    kind: Kind.Schema, extension: false,
    description: schema.description === null ? null : { kind: Kind.String, value: schema.description, block: false },
    directives: EMPTY,
    operations: operations.flatMap(operation => {
      const type = schema.roots[operation];
      return type === undefined ? [] : [{ kind: Kind.RootOperation, operation, type }];
    }),
  };
}

function projectNode(node: TypeSystemDefinition): TypeSystemDefinition {
  switch (node.kind) {
    case Kind.ObjectType:
    case Kind.InterfaceType: {
      const { kind, name, description, extension, directives, interfaces } = node;
      const fields = node.fields.map(({ kind, name, description, type, arguments: args, directives }) =>
        ({ kind, name, description, type, arguments: args, directives }));
      return { kind, name, description, extension, directives, interfaces, fields };
    }
    case Kind.InputObjectType: {
      const { kind, name, description, extension, directives, fields } = node;
      return { kind, name, description, extension, directives, fields };
    }
    case Kind.EnumType: {
      const { kind, name, description, extension, directives, values } = node;
      return { kind, name, description, extension, directives, values };
    }
    case Kind.DirectiveDefinition: {
      const { kind, name, description, extension, directives, arguments: args, locations, repeatable } = node;
      return { kind, name, description, extension, directives, arguments: args, locations, repeatable };
    }
    default: return node;
  }
}

function attachProjections(schema: Schema): void {
  Object.defineProperties(schema, projections);
}

function projection(key: 'source' | 'document', read: (schema: Schema) => Iterable<TypeSystemDefinition>) {
  return { configurable: true, get(this: Schema): SchemaDocument {
    const value: SchemaDocument = { kind: Kind.SchemaDocument, definitions: Array.from(read(this), projectNode) };
    if (Object.getOwnPropertyDescriptor(this, key)?.configurable) Object.defineProperty(this, key, { value });
    return value;
  } };
}

const projections = {
  source: projection('source', declarationSites),
  document: projection('document', effectiveDefinitions),
};
