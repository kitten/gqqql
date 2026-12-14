import { Kind, type Directive as AppliedDirective, type InputValueDefinition, type TypeRef } from '@gqqql/ast';
import { schemaFromConfig, type Directive, type Field, type IntrospectionObject, type Schema } from '@gqqql/schema';
import { hasIntrospectionOverride, isImplicit, ownerDefinitions } from '@gqqql/schema/internal';
import { fromNativeNode, Kind as ViewKind, type DirectiveNode, type ConstValueNode, type DirectiveDefinitionNode, type DirectiveExtensionNode, type SchemaDefinitionNode, type SchemaExtensionNode } from '../language/index';
import { DEFAULT_DEPRECATION_REASON, specifiedDirectives, specifiedScalars } from './builtins';
import type { GraphQLSchema } from './schema';
import {
  GraphQLDirective, GraphQLEnumType, GraphQLInputObjectType, GraphQLInterfaceType, GraphQLList,
  getNamedType, GraphQLNonNull, GraphQLObjectType, GraphQLScalarType, GraphQLUnionType, isEnumType, isInputObjectType,
  isInterfaceType, isObjectType, isScalarType, isUnionType, mapEntries,
  type DirectiveLocation, type GraphQLArgumentConfig, type GraphQLFieldConfig,
  type GraphQLInputType, type GraphQLNamedType, type GraphQLNullableType, type GraphQLOutputType, type GraphQLType,
} from './types';
import { readLiteral } from './values';

type WithDirectives = { readonly directives: readonly AppliedDirective[] };
function stringArgument(node: WithDirectives, name: string, argument: string) {
  const value = node.directives.find(item => item.name === name)?.arguments.find(item => item.name === argument)?.value;
  return value?.kind === Kind.String ? value.value : undefined;
}

function nodeView<T>(node: Parameters<typeof fromNativeNode>[0]): T {
  return fromNativeNode(node) as T;
}

const definitionKinds: Partial<Record<Kind, ViewKind>> = {
  [Kind.Schema]: ViewKind.SCHEMA_DEFINITION,
  [Kind.ScalarType]: ViewKind.SCALAR_TYPE_DEFINITION,
  [Kind.ObjectType]: ViewKind.OBJECT_TYPE_DEFINITION,
  [Kind.InterfaceType]: ViewKind.INTERFACE_TYPE_DEFINITION,
  [Kind.UnionType]: ViewKind.UNION_TYPE_DEFINITION,
  [Kind.EnumType]: ViewKind.ENUM_TYPE_DEFINITION,
  [Kind.InputObjectType]: ViewKind.INPUT_OBJECT_TYPE_DEFINITION,
  [Kind.FieldDefinition]: ViewKind.FIELD_DEFINITION,
  [Kind.InputValueDefinition]: ViewKind.INPUT_VALUE_DEFINITION,
  [Kind.EnumValueDefinition]: ViewKind.ENUM_VALUE_DEFINITION,
  [Kind.DirectiveDefinition]: ViewKind.DIRECTIVE_DEFINITION,
};
const extensionKinds: Partial<Record<Kind, ViewKind>> = {
  [Kind.Schema]: ViewKind.SCHEMA_EXTENSION,
  [Kind.DirectiveDefinition]: ViewKind.DIRECTIVE_EXTENSION,
  [Kind.ScalarType]: ViewKind.SCALAR_TYPE_EXTENSION,
  [Kind.ObjectType]: ViewKind.OBJECT_TYPE_EXTENSION,
  [Kind.InterfaceType]: ViewKind.INTERFACE_TYPE_EXTENSION,
  [Kind.UnionType]: ViewKind.UNION_TYPE_EXTENSION,
  [Kind.EnumType]: ViewKind.ENUM_TYPE_EXTENSION,
  [Kind.InputObjectType]: ViewKind.INPUT_OBJECT_TYPE_EXTENSION,
};

let sharedIntrospectionType: ((name: string) => GraphQLNamedType | undefined) | undefined;

export function createViews(schema: Schema, previous?: GraphQLSchema, shareIntrospection = true) {
  const types = new Map<string, GraphQLNamedType>();
  const directives = new Map<string, GraphQLDirective>();
  let directiveList: readonly GraphQLDirective[] | undefined;
  const nativeMetadata = !('source' in schema);
  const shared = shareIntrospection && !hasIntrospectionOverride(schema) && schema.directives.has('oneOf') &&
    !schema.types.get('String')?.directives.length && !schema.types.get('Boolean')?.directives.length;

  function metadataNode<T>(node: Exclude<Parameters<typeof fromNativeNode>[0], string>): T | undefined {
    if (!nativeMetadata) return nodeView<T>(node);
    if (!('directives' in node) || !node.directives.length) return undefined;
    const kind = ('extension' in node && node.extension ? extensionKinds[node.kind] : undefined) ?? definitionKinds[node.kind];
    if (kind === undefined) throw new TypeError('Unsupported native schema metadata kind');
    return {
      kind,
      ...('name' in node && typeof node.name === 'string' ? { name: { kind: ViewKind.NAME, value: node.name } } : null),
      directives: 'directives' in node ? node.directives.map(directive => nodeView<DirectiveNode>(directive)) : [],
    } as T;
  }

  function metadata<Node, Extension>(name: string) {
    let astNode: Node | undefined;
    let extensions: readonly Extension[] | undefined;
    return {
      astNode() {
        if (astNode !== undefined) return astNode;
        const definition = ownerDefinitions(schema, name).find(definition => !definition.extension);
        return definition === undefined ? undefined : astNode ??= metadataNode<Node>(definition);
      },
      extensionASTNodes() {
        return extensions ??= ownerDefinitions(schema, name).filter(definition => definition.extension).flatMap(node => {
          const view = metadataNode<Extension>(node);
          return view === undefined ? [] : [view];
        });
      },
    };
  }

  function ref(node: TypeRef): GraphQLType {
    if (node.kind === Kind.NamedType) {
      const named = type(node.name);
      if (!named) throw new TypeError(`Unknown schema type "${node.name}".`);
      return named;
    }
    if (node.kind === Kind.ListType) return new GraphQLList(ref(node.type));
    return new GraphQLNonNull(ref(node.type) as GraphQLNullableType);
  }

  function deprecation(node: WithDirectives): string | undefined {
    if (!node.directives.some(item => item.name === 'deprecated')) return undefined;
    const fallback = schema.directives.get('deprecated')?.argumentMap.get('reason')?.defaultValue;
    return stringArgument(node, 'deprecated', 'reason') ??
      (fallback?.kind === Kind.String ? fallback.value : DEFAULT_DEPRECATION_REASON);
  }

  function input(node: InputValueDefinition, old?: GraphQLArgumentConfig, hasSource = true): GraphQLArgumentConfig {
    const type = ref(node.type) as GraphQLInputType;
    const literal = node.defaultValue;
    let initialized = false;
    let value: unknown;
    let astNode: GraphQLArgumentConfig['astNode'];
    let defaultInput: GraphQLArgumentConfig['default'];
    return {
      type, description: node.description?.value, deprecationReason: deprecation(node), extensions: old?.extensions,
      get default() {
        return old?.default ?? (literal === null ? undefined : defaultInput ??= { literal: nodeView<ConstValueNode>(literal) });
      },
      get defaultValue() {
        if (!initialized) {
          value = old ? old.defaultValue : literal === null ? undefined : readLiteral(type, literal);
          initialized = true;
        }
        return value;
      },
      get astNode() { return old?.astNode ?? (hasSource ? astNode ??= metadataNode(node) : undefined); },
    };
  }

  function fields(entries: readonly Field[], old: Record<string, import('./types').GraphQLField> | undefined, hasSource: boolean) {
    return Object.fromEntries(entries.map((node): [string, GraphQLFieldConfig<any, any>] => {
      const oldField = old?.[node.name];
      let astNode: GraphQLFieldConfig<any, any>['astNode'];
      return [node.name, {
        type: ref(node.type) as GraphQLOutputType, description: node.description?.value,
        deprecationReason: deprecation(node), extensions: oldField?.extensions,
        args: Object.fromEntries(node.arguments.map(arg => [arg.name, input(arg, oldField?.args.find(old => old.name === arg.name), hasSource)])),
        resolve: oldField?.resolve ?? (hasSource ? undefined : (source: IntrospectionObject, args) =>
          source.read(node.name, args.includeDeprecated === true)),
        subscribe: oldField?.subscribe,
        get astNode() { return oldField?.astNode ?? (hasSource ? astNode ??= metadataNode(node) : undefined); },
      }];
    }));
  }

  function interfaces(names: readonly string[]) { return names.map(type).filter(isInterfaceType); }

  function config<T extends object, Node, Extension>(base: T, name: string): T & {
    readonly astNode: Node | undefined;
    readonly extensionASTNodes: readonly Extension[];
  } {
    const { astNode, extensionASTNodes } = metadata<Node, Extension>(name);
    return Object.defineProperties(base, {
      astNode: { get: astNode, enumerable: true, configurable: true },
      extensionASTNodes: { get: extensionASTNodes, enumerable: true, configurable: true },
    }) as T & { readonly astNode: Node | undefined; readonly extensionASTNodes: readonly Extension[] };
  }

  function type(name: string): GraphQLNamedType | undefined {
    const existing = types.get(name);
    if (existing) return existing;
    const node = schema.types.get(name);
    if (!node) return undefined;
    if (shared && name.startsWith('__')) {
      sharedIntrospectionType ??= createViews(schemaFromConfig({ types: [] }), undefined, false).type;
      const builtin = sharedIntrospectionType(name);
      if (builtin) return builtin;
    }
    const old = previous?.getType(name);
    const common = { name, description: node.description?.value, extensions: old?.extensions };
    const hasSource = !name.startsWith('__') || !isImplicit(schema, node);
    let view: GraphQLNamedType;
    switch (node.kind) {
      case Kind.ScalarType: {
        const standard = specifiedScalars.get(name);
        if (standard && !node.directives.length && isImplicit(schema, node)) return standard;
        const scalar = isScalarType(old) ? old : standard;
        view = new GraphQLScalarType(config({
          ...common, specifiedByURL: stringArgument(node, 'specifiedBy', 'url'),
          coerceOutputValue: scalar?.coerceOutputValue, coerceInputValue: scalar?.coerceInputValue,
          coerceInputLiteral: scalar?.coerceInputLiteral, parseLiteral: scalar?.parseLiteral,
          valueToLiteral: scalar?.valueToLiteral,
        }, name));
        break;
      }
      case Kind.ObjectType:
        view = new GraphQLObjectType(config({
          ...common, interfaces: () => interfaces(node.interfaces),
          fields: () => fields(node.fields, isObjectType(old) ? old.getFields() : undefined, hasSource),
          isTypeOf: isObjectType(old) ? old.isTypeOf : undefined,
        }, name));
        break;
      case Kind.InterfaceType:
        view = new GraphQLInterfaceType(config({
          ...common, interfaces: () => interfaces(node.interfaces),
          fields: () => fields(node.fields, isInterfaceType(old) ? old.getFields() : undefined, hasSource),
          resolveType: isInterfaceType(old) ? old.resolveType : undefined,
        }, name));
        break;
      case Kind.UnionType:
        view = new GraphQLUnionType(config({
          ...common, types: () => node.members.map(type).filter(isObjectType),
          resolveType: isUnionType(old) ? old.resolveType : undefined,
        }, name));
        break;
      case Kind.EnumType:
        view = new GraphQLEnumType(config({
          ...common, values: () => Object.fromEntries(node.values.map(value => {
            const entry = isEnumType(old) ? old.getValue(value.name) : undefined;
            let astNode: import('./types').GraphQLEnumValueConfig['astNode'];
            return [value.name, {
              value: entry?.value, extensions: entry?.extensions,
              description: value.description?.value, deprecationReason: deprecation(value),
              get astNode() { return entry?.astNode ?? (hasSource ? astNode ??= metadataNode(value) : undefined); },
            }];
          })),
        }, name));
        break;
      case Kind.InputObjectType:
        view = new GraphQLInputObjectType(config({
          ...common, isOneOf: node.isOneOf,
          fields: () => Object.fromEntries(node.fields.map(field => [
            field.name, input(field, isInputObjectType(old) ? old.getFields()[field.name] : undefined, hasSource),
          ])),
        }, name));
        break;
    }
    types.set(name, view);
    return view;
  }

  function makeDirective(node: Directive): GraphQLDirective {
    const old = previous?.getDirective(node.name);
    const implicit = isImplicit(schema, node);
    const standard = implicit && !node.directives.length && specifiedDirectives.find(item => item.name === node.name);
    if (standard && standard.args.every(arg => {
      const named = getNamedType(arg.type);
      return type(named.name) === named;
    })) return standard;
    return new GraphQLDirective(config<import('./types').GraphQLDirectiveConfig, DirectiveDefinitionNode, DirectiveExtensionNode>({
      name: node.name, description: node.description?.value, locations: node.locations as readonly DirectiveLocation[],
      isRepeatable: node.repeatable, deprecationReason: deprecation(node), extensions: old?.extensions,
      get args() {
        return mapEntries(Object.fromEntries(node.arguments.map(arg => [arg.name, arg])), arg =>
          input(arg, old?.args.find(item => item.name === arg.name), !implicit));
      },
    }, '@' + node.name));
  }

  function directive(name: string) {
    let result = directives.get(name);
    if (!result) {
      const node = schema.directives.get(name);
      if (!node) return undefined;
      result = makeDirective(node);
      directives.set(name, result);
    }
    return result;
  }

  const schemaMetadata = metadata<SchemaDefinitionNode, SchemaExtensionNode>('');
  return {
    type, directive, directives: () => directiveList ??= [...schema.directives.keys()].map(name => directive(name)!),
    description: schema.description,
    get astNode() { return schemaMetadata.astNode(); },
    get extensionASTNodes() { return schemaMetadata.extensionASTNodes(); },
  };
}
