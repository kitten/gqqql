import { Kind, type Directive as AppliedDirective, type InputValueDefinition, type TypeRef } from '@gqqql/ast';
import type { Directive, Field, IntrospectionObject, Schema } from '@gqqql/schema';
import { hasIntrospectionOverride, isImplicit, ownerDefinition, ownerExtensions } from '@gqqql/schema/internal';
import { fromNativeNode, Kind as ViewKind, type DirectiveNode, type ConstValueNode, type SchemaDefinitionNode, type SchemaExtensionNode } from '../language/index';
import { viewKind } from '../language/conversion';
import { foundation, DEFAULT_DEPRECATION_REASON, specifiedDirectives, specifiedScalars } from './builtins';
import type { GraphQLSchema } from './schema';
import {
  GraphQLDirective, GraphQLEnumType, GraphQLInputObjectType, GraphQLInterfaceType, GraphQLList,
  getNamedType, GraphQLNonNull, GraphQLObjectType, GraphQLScalarType, GraphQLUnionType, isEnumType, isInputObjectType,
  isInterfaceType, isObjectType, isScalarType, isUnionType, makeArgument, viewFields, members, defaultParser,
  type DirectiveLocation, type GraphQLArgument, type GraphQLArgumentConfig, type GraphQLField, type GraphQLFieldMap,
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

function introspectionField(name: string): GraphQLField['resolve'] {
  return (source: IntrospectionObject, args) => source.read(name, args.includeDeprecated === true);
}

type Binding = Partial<Pick<GraphQLField, 'resolve' | 'subscribe'> & Pick<GraphQLArgument, 'default' | 'defaultValue'> &
  Pick<GraphQLScalarType, 'coerceOutputValue' | 'coerceInputValue' | 'coerceInputLiteral' | 'parseLiteral' | 'valueToLiteral'>> & {
  extensions: GraphQLField['extensions'];
  isTypeOf?: GraphQLObjectType['isTypeOf'];
  resolveType?: GraphQLInterfaceType['resolveType'];
  astNode?: unknown;
  extensionASTNodes?: readonly { readonly directives?: readonly unknown[] }[];
  value?: unknown;
};

// NOTE(@kitten): Keep only caller data and live hooks. Retaining a field or a lazy getter retains its schema.
export function bindings(types: Iterable<GraphQLNamedType>, directives: Iterable<GraphQLDirective>,
  supplied?: GraphQLSchema, inherited?: Map<string, Binding>) {
  const result = new Map(inherited);
  function retain(key: string, site: Pick<Binding, 'extensions' | 'astNode' | 'extensionASTNodes'>) {
    const entry: Binding = { ...inherited?.get(key), extensions: site.extensions };
    if (supplied) { entry.astNode = site.astNode; entry.extensionASTNodes = site.extensionASTNodes; }
    result.set(key, entry);
    return entry;
  }
  function argument(key: string, arg: GraphQLArgument) {
    const item = retain(key + '.' + arg.name, arg);
    if (supplied) {
      item.default = arg.default;
      if (!item.default?.literal) item.defaultValue = arg.defaultValue;
    }
  }
  if (supplied) retain('', supplied);
  for (const type of types) {
    const name = type.name;
    if (name.startsWith('__')) continue;
    const item = retain(name, type);
    if (isObjectType(type)) item.isTypeOf = type.isTypeOf;
    if (isUnionType(type) || isInterfaceType(type)) item.resolveType = type.resolveType;
    if (isScalarType(type)) {
      const { coerceOutputValue, coerceInputValue, coerceInputLiteral, parseLiteral, valueToLiteral } = type;
      Object.assign(item, { coerceOutputValue, coerceInputValue, coerceInputLiteral, valueToLiteral,
        parseLiteral: defaultParser in parseLiteral ? undefined : parseLiteral });
    } else if (isObjectType(type) || isInterfaceType(type)) {
      for (const field of Object.values(type[members] ?? {})) {
        const key = name + '.' + field.name;
        const props = retain(key, field);
        props.resolve = field.resolve;
        props.subscribe = field.subscribe;
        for (const arg of field.args) argument(key, arg);
      }
    } else if (isInputObjectType(type)) {
      for (const field of Object.values(type[members] ?? {})) argument(name, field);
    } else if (isEnumType(type)) {
      for (const value of Object.values(type[members] ?? {})) retain(name + '.' + value.name, value).value = value.value;
    }
  }
  for (const directive of directives) {
    const key = '@' + directive.name;
    retain(key, directive);
    for (const arg of directive[members] ?? []) argument(key, arg);
  }
  return result;
}

let sharedIntrospectionType: ((name: string) => GraphQLNamedType | undefined) | undefined;

export function createViews(schema: Schema, previous?: Map<string, Binding>, shareIntrospection = true) {
  const types = new Map<string, GraphQLNamedType>();
  const directives = new Map<string, GraphQLDirective>();
  let directiveList: readonly GraphQLDirective[] | undefined;
  const shared = shareIntrospection && !hasIntrospectionOverride(schema) && schema.directives.has('oneOf') &&
    !schema.types.get('String')?.directives.length && !schema.types.get('Boolean')?.directives.length;

  function metadataNode<T>(node: Exclude<Parameters<typeof fromNativeNode>[0], string>): T | undefined {
    if (!('directives' in node) || !node.directives.length) return undefined;
    const kind = viewKind(node);
    if (kind === undefined) throw new TypeError('Unsupported native schema metadata kind');
    return {
      kind,
      ...('name' in node && typeof node.name === 'string' ? { name: { kind: ViewKind.NAME, value: node.name } } : null),
      directives: node.directives.map(directive => nodeView<DirectiveNode>(directive)),
    } as T;
  }

  function metadata<Node, Extension>(name: string) {
    const supplied = previous?.get(name);
    let astNode = supplied?.astNode as Node | undefined;
    let extensions: readonly Extension[] | undefined;
    return {
      astNode() {
        if (astNode != null) return astNode;
        const definition = ownerDefinition(schema, name);
        return definition === undefined ? undefined : astNode ??= metadataNode<Node>(definition);
      },
      extensionASTNodes() {
        if (extensions) return extensions;
        const originals = supplied?.extensionASTNodes ?? [];
        let skip = 0;
        for (const node of originals) if (node.directives?.length) skip++;
        const nodes = [...originals] as Extension[];
        for (const node of ownerExtensions(schema, name)) {
          if (!node.directives.length || skip-- > 0) continue;
          nodes.push(metadataNode<Extension>(node)!);
        }
        return extensions = nodes;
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

  function input(node: InputValueDefinition, parent: string, authored = true): GraphQLArgumentConfig {
    const old = previous?.get(parent + '.' + node.name);
    const type = ref(node.type) as GraphQLInputType;
    const literal = node.defaultValue;
    let initialized = false;
    let value: unknown;
    let astNode = old?.astNode as GraphQLArgumentConfig['astNode'];
    let defaultInput: GraphQLArgumentConfig['default'];
    return {
      type, description: node.description?.value, deprecationReason: deprecation(node), extensions: old?.extensions,
      get default() {
        return old?.default ?? (literal === null ? undefined : defaultInput ??= { literal: nodeView<ConstValueNode>(literal) });
      },
      get defaultValue() {
        if (!initialized) {
          value = old && 'defaultValue' in old ? old.defaultValue : literal === null ? undefined : readLiteral(type, literal);
          initialized = true;
        }
        return value;
      },
      get astNode() { return authored ? astNode ??= metadataNode(node) : undefined; },
    };
  }

  function fields(entries: readonly Field[], parent: string, authored: boolean) {
    const result: GraphQLFieldMap<any, any> = Object.create(null);
    for (const node of entries) {
      const key = parent + '.' + node.name;
      const oldField = previous?.get(key);
      let astNode = oldField?.astNode as GraphQLField['astNode'];
      result[node.name] = {
        name: node.name, type: ref(node.type) as GraphQLOutputType, description: node.description?.value,
        deprecationReason: deprecation(node), extensions: oldField?.extensions ?? Object.create(null),
        args: node.arguments.map(arg => makeArgument(input(arg, key, authored), arg.name)),
        resolve: oldField?.resolve ?? (authored ? undefined : introspectionField(node.name)),
        subscribe: oldField?.subscribe,
        get astNode() { return authored ? astNode ??= metadataNode(node) : undefined; },
      };
    }
    return result;
  }

  function interfaces(names: readonly string[]) { return names.map(type).filter(isInterfaceType); }

  function config<T extends object>(base: T, name: string) {
    const { astNode, extensionASTNodes } = metadata(name);
    return Object.defineProperties(base, {
      astNode: { get: astNode, enumerable: true, configurable: true },
      extensionASTNodes: { get: extensionASTNodes, enumerable: true, configurable: true },
    });
  }

  function type(name: string): GraphQLNamedType | undefined {
    const existing = types.get(name);
    if (existing) return existing;
    const node = schema.types.get(name);
    if (!node) return undefined;
    if (shared && name.startsWith('__')) {
      sharedIntrospectionType ??= createViews(foundation, undefined, false).type;
      const builtin = sharedIntrospectionType(name);
      if (builtin) return builtin;
    }
    const old = previous?.get(name);
    const common = { name, description: node.description?.value, extensions: old?.extensions };
    const authored = !name.startsWith('__') || !isImplicit(schema, node);
    let view: GraphQLNamedType;
    switch (node.kind) {
      case Kind.ScalarType: {
        const standard = specifiedScalars.get(name);
        if (standard && !node.directives.length && isImplicit(schema, node)) return standard;
        const scalar = old ?? standard;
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
          fields: viewFields(() => fields(node.fields, name, authored)),
          isTypeOf: old?.isTypeOf,
        }, name));
        break;
      case Kind.InterfaceType:
        view = new GraphQLInterfaceType(config({
          ...common, interfaces: () => interfaces(node.interfaces),
          fields: viewFields(() => fields(node.fields, name, authored)),
          resolveType: old?.resolveType,
        }, name));
        break;
      case Kind.UnionType:
        view = new GraphQLUnionType(config({
          ...common, types: () => node.members.map(type).filter(isObjectType),
          resolveType: old?.resolveType,
        }, name));
        break;
      case Kind.EnumType:
        view = new GraphQLEnumType(config({
          ...common, values: () => Object.fromEntries(node.values.map(value => {
            const entry = previous?.get(name + '.' + value.name);
            let astNode = entry?.astNode as import('./types').GraphQLEnumValueConfig['astNode'];
            return [value.name, {
              value: entry?.value, extensions: entry?.extensions,
              description: value.description?.value, deprecationReason: deprecation(value),
              get astNode() { return authored ? astNode ??= metadataNode(value) : undefined; },
            }];
          })),
        }, name));
        break;
      case Kind.InputObjectType:
        view = new GraphQLInputObjectType(config({
          ...common, isOneOf: node.isOneOf,
          fields: () => Object.fromEntries(node.fields.map(field => [
            field.name, input(field, name, authored),
          ])),
        }, name));
        break;
    }
    types.set(name, view);
    return view;
  }

  function makeDirective(node: Directive): GraphQLDirective {
    const old = previous?.get('@' + node.name);
    const implicit = isImplicit(schema, node);
    const standard = implicit && !node.directives.length && specifiedDirectives.find(item => item.name === node.name);
    if (standard && standard.args.every(arg => {
      const named = getNamedType(arg.type);
      return type(named.name) === named;
    })) return standard;
    return new GraphQLDirective(config({
      name: node.name, description: node.description?.value, locations: node.locations as readonly DirectiveLocation[],
      isRepeatable: node.repeatable, deprecationReason: deprecation(node), extensions: old?.extensions,
      get args() {
        return Object.fromEntries(node.arguments.map(arg =>
          [arg.name, input(arg, '@' + node.name, !implicit)]));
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
    bindings: () => types.size || directives.size ? bindings(types.values(), directives.values(), undefined, previous) : previous,
    type, directive, directives: () => directiveList ??= [...schema.directives.keys()].map(name => directive(name)!),
    description: schema.description,
    get astNode() { return schemaMetadata.astNode(); },
    get extensionASTNodes() { return schemaMetadata.extensionASTNodes(); },
  };
}
