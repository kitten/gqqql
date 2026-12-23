// @ref LLP 0007#schema-model
import {
  EMPTY,
  Kind,
  type DirectiveDefinition,
  type SchemaDefinition,
  type SchemaDocument,
  type TypeSystemDefinition,
} from '@gqqql/ast';
import { type FeatureProfile } from '@gqqql/ast/internal';
import {
  builtinDirectives,
  builtinScalars,
  incrementalDirectiveDefinitions,
  introspectionTypes,
  ordinaryIntrospection,
} from './builtins';
import type { Directive, NamedType, Schema, SchemaError, TypeDefinition } from './model';

type Group = {
  base?: TypeSystemDefinition;
  extensions: TypeSystemDefinition[];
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

export function attachDefinitions(
  schema: Schema,
  facts: DefinitionFacts,
  profile?: FeatureProfile,
): void {
  Object.defineProperty(schema, factsKey, { value: { owner: schema, facts, profile } });
  const directives = facts.merged?.directives ?? EMPTY;
  if (facts.project || directives.length) {
    Object.defineProperty(schema, surfaceKey, {
      value: { project: facts.project, directives },
      enumerable: true,
    });
  }
  if (facts.project) Object.defineProperties(schema, projections);
}

export const ordinaryType = ordinaryIntrospection.find(type => type.name === '__Type')!;
export const standardTypes = new Map(
  [...builtinScalars, ...introspectionTypes].map(node => [node.name, node]),
);
export const standardDirectives = new Map(
  [...builtinDirectives, ...incrementalDirectiveDefinitions].map(node => [node.name, node]),
);

export function isImplicit(schema: Schema, record: NamedType | Directive): boolean {
  const directive = record.kind === Kind.DirectiveDefinition;
  return (
    (directive ? standardDirectives : standardTypes).has(record.name) &&
    !definitionFacts(schema)?.overrides?.has(directive ? '@' + record.name : record.name)
  );
}

export function ownerDefinition(schema: Schema, key: string): TypeSystemDefinition | undefined {
  const facts = definitionFacts(schema);
  const group = facts?.groups?.get(key);
  if (group) return group.base;
  if (!key) return facts?.schema;

  const record = key.startsWith('@') ? schema.directives.get(key.slice(1)) : schema.types.get(key);
  return record && !isImplicit(schema, record) ? record : undefined;
}

export function ownerExtensions(schema: Schema, key: string): readonly TypeSystemDefinition[] {
  return definitionFacts(schema)?.groups?.get(key)?.extensions ?? EMPTY;
}

export function declarations(schema: Schema): TypeSystemDefinition[] {
  const nodes: TypeSystemDefinition[] = [];
  const facts = definitionFacts(schema);
  if (facts?.schema) nodes.push(facts.schema);
  for (const type of schema.types.values()) {
    if (!isImplicit(schema, type)) nodes.push(facts?.groups?.get(type.name)?.base ?? type);
  }

  for (const directive of schema.directives.values()) {
    if (!isImplicit(schema, directive)) {
      nodes.push(facts?.groups?.get('@' + directive.name)?.base ?? directive);
    }
  }

  if (facts?.duplicates) for (const node of facts.duplicates) nodes.push(node);
  return nodes;
}

export function forEachExtension(
  schema: Schema,
  visit: (node: TypeSystemDefinition) => void,
): void {
  const groups = definitionFacts(schema)?.groups;
  if (groups) for (const group of groups.values()) for (const node of group.extensions) visit(node);
}

export function declarationSites(schema: Schema): TypeSystemDefinition[] {
  const nodes = declarations(schema);
  forEachExtension(schema, node => nodes.push(node));
  return nodes;
}

// NOTE(@kitten): Compare only definition fields. Derived indexes and flags have no authority on import.
export function matches(expected: unknown, actual: unknown, skipApplications = false): boolean {
  if (expected === actual) return true;
  if (!expected || !actual || typeof expected !== 'object' || typeof actual !== 'object') {
    return false;
  }
  if (Array.isArray(expected)) {
    if (!Array.isArray(actual) || expected.length !== actual.length) return false;
    for (let i = 0; i < expected.length; i++) if (!matches(expected[i], actual[i])) return false;
  } else {
    for (const key in expected) {
      if (!Object.hasOwn(expected, key) || (skipApplications && key === 'directives')) continue;
      if (
        !matches(
          (expected as Record<string, unknown>)[key],
          (actual as Record<string, unknown>)[key],
        )
      ) {
        return false;
      }
    }
  }
  return true;
}

export function schemaSurface(schema: WithFacts) {
  return schema[surfaceKey] ?? { directives: EMPTY };
}

export function hasDefaultRoots(schema: Schema): boolean {
  const { types, roots } = schema;
  return (
    roots.query === (types.has('Query') ? 'Query' : undefined) &&
    roots.mutation === (types.has('Mutation') ? 'Mutation' : undefined) &&
    roots.subscription === (types.has('Subscription') ? 'Subscription' : undefined)
  );
}

export function effectiveDefinitions(schema: Schema): readonly TypeSystemDefinition[] {
  const root = definitionFacts(schema)?.merged;
  const definitions: TypeSystemDefinition[] = root ? [root] : [];
  for (const type of schema.types.values()) if (!isImplicit(schema, type)) definitions.push(type);
  for (const directive of schema.directives.values()) {
    if (!isImplicit(schema, directive)) definitions.push(directive);
  }
  return definitions;
}

export { effectiveDefinitions as schemaDocumentDefinitions };

export function schemaDefinition(schema: Schema): SchemaDefinition | undefined {
  const facts = definitionFacts(schema);
  if (facts?.schema || (facts?.project && !facts.fixedRoots)) return facts.schema;
  return explicitRoot(schema);
}

const operations = ['query', 'mutation', 'subscription'] as const;

export function explicitRoot(schema: Pick<Schema, 'description' | 'roots'>): SchemaDefinition {
  return {
    kind: Kind.Schema,
    extension: false,
    description:
      schema.description === null
        ? null
        : { kind: Kind.String, value: schema.description, block: false },
    directives: EMPTY,
    operations: operations.flatMap(operation => {
      const type = schema.roots[operation];
      return type === undefined ? [] : [{ kind: Kind.RootOperation, operation, type }];
    }),
  };
}

export function projectDefinition(node: TypeDefinition): TypeDefinition;
export function projectDefinition(node: DirectiveDefinition): DirectiveDefinition;
export function projectDefinition(
  node: TypeDefinition | DirectiveDefinition,
  extension: boolean,
): TypeSystemDefinition;
export function projectDefinition(
  node: TypeDefinition | DirectiveDefinition,
  extension = false,
): TypeSystemDefinition {
  const { kind, name, description, directives } = node;
  switch (kind) {
    case Kind.ObjectType:
    case Kind.InterfaceType: {
      const fields = node.fields.map(
        ({ kind, name, description, type, arguments: args, directives }) => ({
          kind,
          name,
          description,
          type,
          arguments: args,
          directives,
        }),
      );
      return {
        kind,
        name,
        description,
        extension,
        directives,
        interfaces: node.interfaces,
        fields,
      };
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
      return {
        kind,
        name,
        description,
        extension,
        directives,
        arguments: node.arguments,
        locations: node.locations,
        repeatable: node.repeatable,
      };
  }
}

function projectNode(node: TypeSystemDefinition): TypeSystemDefinition {
  return node.kind === Kind.Schema ? node : projectDefinition(node, node.extension);
}

function projection(key: 'source' | 'document', read: typeof effectiveDefinitions) {
  return {
    configurable: true,
    get(this: Schema): SchemaDocument {
      const value: SchemaDocument = {
        kind: Kind.SchemaDocument,
        definitions: read(this).map(projectNode),
      };
      if (Object.getOwnPropertyDescriptor(this, key)?.configurable) {
        Object.defineProperty(this, key, { value });
      }
      return value;
    },
  };
}

const projections = {
  source: projection('source', declarationSites),
  document: projection('document', effectiveDefinitions),
};
