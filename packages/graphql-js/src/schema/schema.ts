import { type OperationKind } from '@gqqql/ast';
import { schemaFromConfig, type Schema } from '@gqqql/schema';
import { importSchemaConfig, schemaForUse, selectDirectives, validateSchema } from '@gqqql/schema/internal';
import type { SchemaDefinitionNode, SchemaExtensionNode } from '../language/index';
import { GraphQLString, specifiedDirectives } from './builtins';
import { SchemaMetaFieldDef, TypeMetaFieldDef, TypeNameMetaFieldDef } from './meta-fields';
import {
  getNamedType, GraphQLNonNull, isInterfaceType, isObjectType, isScalarType, type Extensions, type GraphQLAbstractType, type GraphQLCompositeType, type GraphQLDirective, type GraphQLField,
  type GraphQLInterfaceType, type GraphQLNamedType, type GraphQLObjectType,
} from './types';
import { applied, collectTypes, definitions, directiveDefinition } from './programmatic';
import { createViews } from './views';

export interface GraphQLSchemaConfig {
  description?: string | null;
  query?: GraphQLObjectType | null;
  mutation?: GraphQLObjectType | null;
  subscription?: GraphQLObjectType | null;
  types?: readonly GraphQLNamedType[] | null;
  directives?: readonly GraphQLDirective[] | null;
  extensions?: Extensions | null;
  astNode?: SchemaDefinitionNode | null;
  extensionASTNodes?: readonly SchemaExtensionNode[] | null;
  assumeValid?: boolean;
}

interface SchemaState {
  native?: Schema;
  views?: ReturnType<typeof createViews>;
  types?: TypeMap;
  meta?: ReturnType<typeof metaFields>;
}

const states = new WeakMap<GraphQLSchema, SchemaState>();
function state(schema: GraphQLSchema) { return states.get(schema)!; }

const operations = ['query', 'mutation', 'subscription'] as const;
export type TypeMap = Record<string, GraphQLNamedType>;

export class GraphQLSchema {
  get [Symbol.toStringTag]() { return 'GraphQLSchema'; }
  extensions: Extensions;
  #possible = new Map<string, readonly GraphQLObjectType[]>();
  #implementations = new Map<string, { objects: readonly GraphQLObjectType[]; interfaces: readonly GraphQLInterfaceType[] }>();

  constructor(private readonly config: GraphQLSchemaConfig) {
    this.extensions = config.extensions ?? Object.create(null);
    states.set(this, {});
  }

  get description() { return state(this).views?.description ?? this.config.description; }
  get astNode() { return state(this).views?.astNode ?? this.config.astNode; }
  get extensionASTNodes() { return state(this).views?.extensionASTNodes ?? this.config.extensionASTNodes ?? []; }

  getRootType(operation: OperationKind): GraphQLObjectType | undefined {
    const current = state(this);
    if (!current.views) return this.config[operation] ?? undefined;
    const name = current.native!.roots[operation];
    const type = name === undefined ? undefined : this.getType(name);
    return isObjectType(type) ? type : undefined;
  }

  getQueryType() { return this.getRootType('query'); }
  getMutationType() { return this.getRootType('mutation'); }
  getSubscriptionType() { return this.getRootType('subscription'); }

  getType(name: string): GraphQLNamedType | undefined {
    const current = state(this);
    return current.types ? current.types[name] : current.views ? current.views.type(name) : this.getTypeMap()[name];
  }

  getTypeMap(): TypeMap {
    const current = state(this);
    if (!current.types) {
      const map: Record<string, GraphQLNamedType> = Object.create(null);
      if (current.views) {
        for (const name of current.native!.types.keys()) map[name] = current.views.type(name)!;
      } else {
        for (const type of collectTypes(this.config.types ?? [], operations.map(operation => this.config[operation]), this.getDirectives())) {
          map[type.name] = type;
        }
        const introspection = programmaticIntrospection();
        for (const [name, type] of Object.entries(introspection)) map[name] ??= type;
      }
      current.types = map;
    }
    return current.types;
  }

  getField(parentType: GraphQLCompositeType, name: string): GraphQLField | undefined {
    if (name === '__typename' || ((name === '__schema' || name === '__type') && parentType === this.getQueryType())) {
      return (state(this).meta ??= metaFields(this))[name];
    }
    return isObjectType(parentType) || isInterfaceType(parentType) ? parentType.getFields()[name] : undefined;
  }

  getDirectives(): readonly GraphQLDirective[] {
    return state(this).views?.directives() ?? this.config.directives ?? specifiedDirectives;
  }

  getDirective(name: string): GraphQLDirective | undefined {
    const current = state(this);
    return current.views ? current.views.directive(name) : this.getDirectives().find(directive => directive.name === name);
  }

  getPossibleTypes(type: GraphQLAbstractType): readonly GraphQLObjectType[] {
    let result = this.#possible.get(type.name);
    if (!result) {
      result = (toNativeSchema(this).possibleTypes.get(type.name) ?? []).map(type => this.getType(type.name)).filter(isObjectType);
      this.#possible.set(type.name, result);
    }
    return result;
  }

  getImplementations(type: GraphQLInterfaceType) {
    let result = this.#implementations.get(type.name);
    if (!result) {
      const types = (toNativeSchema(this).interfaceImplementations.get(type.name) ?? []).map(type => this.getType(type.name));
      result = { objects: types.filter(isObjectType), interfaces: types.filter(isInterfaceType) };
      this.#implementations.set(type.name, result);
    }
    return result;
  }

  isSubType(abstractType: GraphQLAbstractType, type: GraphQLObjectType | GraphQLInterfaceType): boolean {
    return (isInterfaceType(abstractType) && isInterfaceType(type))
      ? this.getImplementations(abstractType).interfaces.includes(type)
      : isObjectType(type) && this.getPossibleTypes(abstractType).includes(type);
  }

  toConfig() {
    return {
      description: this.description, query: this.getQueryType(), mutation: this.getMutationType(),
      subscription: this.getSubscriptionType(), types: Object.values(this.getTypeMap()), directives: this.getDirectives(),
      extensions: this.extensions, astNode: this.astNode, extensionASTNodes: this.extensionASTNodes,
      assumeValid: this.config.assumeValid ?? false,
    };
  }

  /** @internal */
  static native(schema: GraphQLSchema): Schema {
    const current = state(schema);
    if (current.native) return current.native;
    const config = schema.config;
    const roots = Object.fromEntries(operations.flatMap(operation => {
      const type = config[operation];
      return type ? [[operation, type.name]] : [];
    }));
    const directives = schema.getDirectives();
    current.native = importSchemaConfig({
      description: config.description, roots,
      types: definitions(Object.values(schema.getTypeMap())),
      directives: directives.filter(directive => !specifiedDirectives.includes(directive)).map(directiveDefinition),
    }, applied([schema.astNode, ...schema.extensionASTNodes]));
    if (config.directives) current.native = selectDirectives(current.native, directives.map(directive => directive.name));
    if (!config.assumeValid) validateSchema(current.native);
    wrappers.set(current.native, schema);
    return current.native;
  }
}

function metaFields(schema: GraphQLSchema) {
  const string = schema.getType('String');
  const type = schema.getType('__Type');
  const root = schema.getType('__Schema');
  const local = isScalarType(string) && string !== GraphQLString;
  return {
    __typename: local ? { ...TypeNameMetaFieldDef, type: new GraphQLNonNull(string) } : TypeNameMetaFieldDef,
    __schema: isObjectType(root) && root !== getNamedType(SchemaMetaFieldDef.type)
      ? { ...SchemaMetaFieldDef, type: new GraphQLNonNull(root) } : SchemaMetaFieldDef,
    __type: isObjectType(type) && (local || type !== TypeMetaFieldDef.type)
      ? { ...TypeMetaFieldDef, type, args: local ? [{ ...TypeMetaFieldDef.args[0], type: new GraphQLNonNull(string) }] : TypeMetaFieldDef.args }
      : TypeMetaFieldDef,
  };
}

export { selectDirectives };

const wrappers = new WeakMap<Schema, GraphQLSchema>();

export function toNativeSchema(schema: GraphQLSchema): Schema {
  return GraphQLSchema.native(schema);
}

// @ref LLP 0011#shapes-at-the-boundary-decided
export function wrapSchema(native: Schema): GraphQLSchema {
  let schema = wrappers.get(native);
  if (!schema) {
    schema = new GraphQLSchema({});
    const current = state(schema);
    current.native = schemaForUse(native);
    current.views = createViews(current.native);
    wrappers.set(native, schema);
  }
  return schema;
}

export function wrapExtendedSchema(native: Schema, previous: GraphQLSchema): GraphQLSchema {
  const schema = new GraphQLSchema({ extensions: previous.extensions });
  const current = state(schema);
  current.native = native;
  current.views = createViews(native, previous);
  wrappers.set(native, schema);
  return schema;
}

let introspection: Record<string, GraphQLNamedType> | undefined;
function programmaticIntrospection() {
  if (!introspection) {
    const schema = wrapSchema(schemaFromConfig({ types: [] }));
    introspection = Object.fromEntries(Object.entries(schema.getTypeMap()).filter(([name]) => name.startsWith('__')));
  }
  return introspection;
}

export const isSchema = (value: unknown): value is GraphQLSchema => value instanceof GraphQLSchema;

export function doTypesOverlap(schema: GraphQLSchema, first: GraphQLObjectType | GraphQLAbstractType, second: GraphQLObjectType | GraphQLAbstractType): boolean {
  if (first === second) return true;
  if (isObjectType(first)) return !isObjectType(second) && schema.isSubType(second, first);
  if (isObjectType(second)) return schema.isSubType(first, second);
  return schema.getPossibleTypes(first).some(type => schema.isSubType(second, type));
}
