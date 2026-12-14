// @ref LLP 0007#schema-model
import { EMPTY, Kind, type DirectiveDefinition, type FeatureProfile, type SchemaDefinition, type SchemaDocument, type TypeSystemDefinition } from '@gqqql/ast';
import { builtinDirectives, builtinScalars, incrementalDirectiveDefinitions, introspectionTypes, ordinaryIntrospection } from './builtins';
import type { Directive, NamedType, Schema, SchemaError, TypeDefinition } from './model';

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
  importedDuplicates?: SchemaError[];
  repair?: true;
  overrides?: Set<string>;
}

const factsKey = Symbol.for('@gqqql/schema/v1/definition-facts');
const surfaceKey = Symbol.for('@gqqql/schema/v1/schema-surface');
type WithFacts = Schema & {
  readonly [factsKey]?: { owner: Schema; facts: DefinitionFacts; profile?: FeatureProfile };
  readonly [surfaceKey]?: { project?: boolean; directives: SchemaDefinition['directives'] };
};

function binding(schema: WithFacts) {
  const entry = schema[factsKey];
  return entry?.owner === schema ? entry : undefined;
}

export function definitionFacts(schema: Schema): DefinitionFacts | undefined {
  return binding(schema)?.facts;
}

export function schemaProfile(schema: Schema): FeatureProfile | undefined {
  return binding(schema)?.profile;
}

export function hasIntrospectionOverride(schema: Schema): boolean {
  const overrides = definitionFacts(schema)?.overrides;
  if (overrides) for (const name of overrides) if (name.startsWith('__')) return true;
  return false;
}

export function groupExtension(facts: DefinitionFacts, key: string, base: TypeSystemDefinition | undefined,
  extension: TypeSystemDefinition): void {
  const groups = facts.groups ??= new Map();
  let group = groups.get(key);
  if (!group) groups.set(key, group = { base, extensions: [] });
  group.extensions.push(extension);
}

export function attachDefinitions(schema: Schema, facts: DefinitionFacts, profile?: FeatureProfile): void {
  Object.defineProperty(schema, factsKey, { value: { owner: schema, facts, profile } });
  const directives = facts.merged?.directives ?? EMPTY;
  if (facts.project || directives.length) {
    Object.defineProperty(schema, surfaceKey, { value: { project: facts.project, directives }, enumerable: true });
  }
  if (facts.project) Object.defineProperties(schema, projections);
}

export const ordinaryType = ordinaryIntrospection.find(type => type.name === '__Type')!;
export const standardTypes = new Map([...builtinScalars, ...introspectionTypes].map(node => [node.name, node]));
export const standardDirectives = new Map([...builtinDirectives, ...incrementalDirectiveDefinitions].map(node => [node.name, node]));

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
export function matches(expected: unknown, actual: unknown, skipApplications = false): boolean {
  if (expected === actual) return true;
  if (!expected || !actual || typeof expected !== 'object' || typeof actual !== 'object') return false;
  if (Array.isArray(expected)) return Array.isArray(actual) && expected.length === actual.length &&
    expected.every((value, index) => matches(value, actual[index]));
  return Object.entries(expected).every(([key, value]) =>
    (skipApplications && key === 'directives') || matches(value, (actual as Record<string, unknown>)[key]));
}

export function schemaSurface(schema: WithFacts) {
  return schema[surfaceKey] ?? { directives: EMPTY };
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

export function projectDefinition(node: TypeDefinition): TypeDefinition;
export function projectDefinition(node: DirectiveDefinition): DirectiveDefinition;
export function projectDefinition(node: TypeDefinition | DirectiveDefinition, extension: boolean): TypeSystemDefinition;
export function projectDefinition(node: TypeDefinition | DirectiveDefinition, extension = false): TypeSystemDefinition {
  const { kind, name, description, directives } = node;
  switch (kind) {
    case Kind.ObjectType:
    case Kind.InterfaceType: {
      const fields = node.fields.map(({ kind, name, description, type, arguments: args, directives }) =>
        ({ kind, name, description, type, arguments: args, directives }));
      return { kind, name, description, extension, directives, interfaces: node.interfaces, fields };
    }
    case Kind.InputObjectType:
      return { kind, name, description, extension, directives, fields: node.fields };
    case Kind.EnumType:
      return { kind, name, description, extension, directives, values: node.values };
    case Kind.UnionType:
      return { kind, name, description, extension, directives, members: node.members };
    case Kind.ScalarType:
      return { kind, name, description, extension, directives };
    case Kind.DirectiveDefinition:
      return { kind, name, description, extension, directives, arguments: node.arguments,
        locations: node.locations, repeatable: node.repeatable };
  }
}

function projectNode(node: TypeSystemDefinition): TypeSystemDefinition {
  return node.kind === Kind.Schema ? node : projectDefinition(node, node.extension);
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
