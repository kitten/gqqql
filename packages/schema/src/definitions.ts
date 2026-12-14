// @ref LLP 0007#schema-model
import { EMPTY, Kind, type SchemaDefinition, type SchemaDocument, type TypeSystemDefinition } from '@gqqql/ast';
import type { Directive, NamedType, Schema } from './model';

const implicit = Symbol.for('@gqqql/schema/v1/implicit');
export function markImplicit<T extends NamedType | Directive>(record: T): T {
  return Object.defineProperty(record, implicit, { value: true });
}

export function isImplicit(record: NamedType | Directive): boolean {
  return Object.hasOwn(record, implicit);
}

type Group = {
  readonly base?: TypeSystemDefinition;
  readonly extensions: TypeSystemDefinition[];
  current?: NamedType | Directive;
};

export interface DefinitionFacts {
  readonly project?: boolean;
  schema?: SchemaDefinition;
  merged?: SchemaDefinition;
  groups?: Map<string, Group>;
  duplicates?: TypeSystemDefinition[];
}

const factsKey = Symbol.for('@gqqql/schema/v1/definition-facts');
type WithFacts = Schema & { [factsKey]?: DefinitionFacts };
export function definitionFacts(schema: Schema): DefinitionFacts | undefined {
  return (schema as WithFacts)[factsKey];
}

export function groupExtension(facts: DefinitionFacts, key: string, base: TypeSystemDefinition | undefined,
  extension: TypeSystemDefinition): void {
  const groups = facts.groups ??= new Map();
  let group = groups.get(key);
  if (!group) groups.set(key, group = { base, extensions: [] });
  group.extensions.push(extension);
}

function owner(schema: Schema, key: string) {
  return key.startsWith('@') ? schema.directives.get(key.slice(1)) : schema.types.get(key);
}

export function attachDefinitions(schema: Schema, facts: DefinitionFacts): void {
  if (facts.groups) for (const [key, group] of facts.groups) {
    if (!Object.hasOwn(group, 'current')) group.current = owner(schema, key);
  }
  if (facts.project || facts.groups || facts.duplicates || facts.schema || facts.merged) {
    Object.defineProperty(schema, factsKey, { value: facts, enumerable: true });
  }
  if (facts.project) attachProjections(schema);
}

export function ownerDefinitions(schema: Schema, key: string): readonly TypeSystemDefinition[] {
  const facts = definitionFacts(schema);
  const record = owner(schema, key);
  const group = facts?.groups?.get(key);
  if (group && group.current === record) return group.base ? [group.base, ...group.extensions] : group.extensions;
  if (!key) return facts?.schema ? [facts.schema] : EMPTY;
  return record && !isImplicit(record) ? [record] : EMPTY;
}

export function* declarations(schema: Schema): Iterable<TypeSystemDefinition> {
  const facts = definitionFacts(schema);
  if (facts?.schema) yield facts.schema;
  for (const type of schema.types.values()) {
    if (isImplicit(type)) continue;
    const group = facts?.groups?.get(type.name);
    yield group && group.current === type && group.base ? group.base : type;
  }
  for (const directive of schema.directives.values()) {
    if (isImplicit(directive)) continue;
    const group = facts?.groups?.get('@' + directive.name);
    yield group && group.current === directive && group.base ? group.base : directive;
  }
  if (facts?.duplicates) yield* facts.duplicates;
}

export function* extensions(schema: Schema): Iterable<TypeSystemDefinition> {
  const groups = definitionFacts(schema)?.groups;
  if (groups) for (const [key, group] of groups) {
    if (group.current === owner(schema, key)) yield* group.extensions;
  }
}

export function* declarationSites(schema: Schema): Iterable<TypeSystemDefinition> {
  yield* declarations(schema);
  yield* extensions(schema);
}

export function* effectiveDefinitions(schema: Schema): Iterable<TypeSystemDefinition> {
  const root = definitionFacts(schema)?.merged;
  if (root) yield root;
  for (const type of schema.types.values()) if (!isImplicit(type)) yield type;
  for (const directive of schema.directives.values()) if (!isImplicit(directive)) yield directive;
}

export function schemaDocumentDefinitions(schema: Schema): readonly TypeSystemDefinition[] {
  return [...effectiveDefinitions(schema)];
}

export function schemaDefinition(schema: Schema): SchemaDefinition | undefined {
  const facts = definitionFacts(schema);
  if (facts?.schema || facts?.project) return facts.schema;
  return {
    kind: Kind.Schema, extension: false,
    description: schema.description === null ? null : { kind: Kind.String, value: schema.description, block: false },
    directives: EMPTY,
    operations: (['query', 'mutation', 'subscription'] as const).flatMap(operation => {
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

export function attachProjections(schema: Schema): void {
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
