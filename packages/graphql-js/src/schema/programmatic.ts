import {
  Kind, type Directive, type DirectiveDefinition, type FieldDefinition, type InputValueDefinition,
  type ConstValue, type StringValue, type TypeRef,
} from '@gqqql/ast';
import type { TypeDefinition } from '@gqqql/schema';
import { toNativeNode } from '../language/index';
import {
  getNamedType, isEnumType, isInputObjectType, isInterfaceType, isListType,
  isNonNullType, isObjectType, isScalarType, isUnionType,
  type GraphQLArgument, type GraphQLDirective, type GraphQLField, type GraphQLNamedType, type GraphQLType,
} from './types';
import { specifiedDirectives, standardDirectives } from './builtins';
import { literalValue } from './values';

export function collectTypes(
  explicit: readonly GraphQLNamedType[], roots: readonly (GraphQLNamedType | null | undefined)[], directives: readonly GraphQLDirective[],
): GraphQLNamedType[] {
  const seen = new Map<string, GraphQLNamedType>();
  function visit(type: GraphQLType): void {
    const named = getNamedType(type);
    const previous = seen.get(named.name);
    if (previous === named) return;
    if (previous) throw new TypeError(`Schema contains multiple types named "${named.name}".`);
    seen.set(named.name, named);
    if (isObjectType(named) || isInterfaceType(named)) {
      named.getInterfaces().forEach(visit);
      for (const field of Object.values(named.getFields())) {
        visit(field.type);
        for (const argument of field.args) visit(argument.type);
      }
    } else if (isUnionType(named)) {
      named.getTypes().forEach(visit);
    } else if (isInputObjectType(named)) {
      for (const field of Object.values(named.getFields())) visit(field.type);
    }
  }
  explicit.forEach(visit);
  for (const root of roots) if (root) visit(root);
  for (const directive of directives) for (const argument of directive.args) visit(argument.type);
  return [...seen.values()];
}

export function typeRef(type: GraphQLType): TypeRef {
  if (isListType(type)) return { kind: Kind.ListType, type: typeRef(type.ofType) };
  if (isNonNullType(type)) {
    const inner = typeRef(type.ofType);
    if (inner.kind === Kind.NonNullType) throw new TypeError('A non-null type cannot wrap a non-null type.');
    return { kind: Kind.NonNullType, type: inner };
  }
  return { kind: Kind.NamedType, name: type.name };
}

function description(value?: string | null): StringValue | null {
  return value == null ? null : { kind: Kind.String, value, block: false };
}

export function applied(
  nodes: readonly unknown[],
  name?: string, argument?: string, value?: string | null,
): readonly Directive<ConstValue>[] {
  const directives = nodes.flatMap(node => {
    const uses = (node as { directives?: readonly import('../language/index').DirectiveNode[] } | null)?.directives;
    return uses?.map(use => toNativeNode(use) as Directive<ConstValue>) ?? [];
  });
  if (name && !directives.some(directive => directive.name === name)) {
    const literal = description(value);
    directives.push({
      kind: Kind.Directive, name,
      arguments: argument && literal ? [{ kind: Kind.Argument, name: argument, value: literal }] : [],
    });
  }
  return directives;
}

function deprecated(node: { astNode?: unknown; deprecationReason?: string | null }) {
  const reason = node.deprecationReason;
  return applied([node.astNode], reason == null ? undefined : 'deprecated', 'reason', reason);
}

function input(value: GraphQLArgument): InputValueDefinition {
  const supplied = value.default;
  const defaultValue = supplied?.literal ? toNativeNode(supplied.literal)
    : literalValue(supplied ? supplied.value : value.defaultValue, value.type);
  return {
    kind: Kind.InputValueDefinition, name: value.name, description: description(value.description),
    directives: deprecated(value), type: typeRef(value.type), defaultValue: defaultValue ?? null,
  };
}

function field(value: GraphQLField): FieldDefinition {
  return {
    kind: Kind.FieldDefinition, name: value.name, description: description(value.description),
    directives: deprecated(value), type: typeRef(value.type), arguments: value.args.map(input),
  };
}

export function definitions(types: readonly GraphQLNamedType[]): TypeDefinition[] {
  const result: TypeDefinition[] = [];
  for (const type of types) {
    const common = { name: type.name, description: description(type.description), extension: false };
    const nodes = () => [type.astNode, ...type.extensionASTNodes];
    if (isScalarType(type)) {
      result.push({
        ...common, kind: Kind.ScalarType,
        directives: applied(nodes(), type.specifiedByURL == null ? undefined : 'specifiedBy', 'url', type.specifiedByURL),
      });
    } else if (isObjectType(type) || isInterfaceType(type)) {
      result.push({
        ...common, kind: isObjectType(type) ? Kind.ObjectType : Kind.InterfaceType, directives: applied(nodes()),
        interfaces: type.getInterfaces().map(type => type.name), fields: Object.values(type.getFields()).map(field),
      });
    } else if (isUnionType(type)) {
      result.push({ ...common, kind: Kind.UnionType, directives: applied(nodes()), members: type.getTypes().map(type => type.name) });
    } else if (isInputObjectType(type)) {
      result.push({
        ...common, kind: Kind.InputObjectType, directives: applied(nodes(), type.isOneOf ? 'oneOf' : undefined),
        fields: Object.values(type.getFields()).map(input),
      });
    } else if (isEnumType(type)) {
      result.push({
        ...common, kind: Kind.EnumType, directives: applied(nodes()),
        values: type.getValues().map(value => ({
          name: value.name, description: description(value.description), kind: Kind.EnumValueDefinition, directives: deprecated(value),
        })),
      });
    }
  }
  return result;
}

export function directiveDefinition(directive: GraphQLDirective): DirectiveDefinition {
  if (specifiedDirectives.includes(directive)) return standardDirectives.get(directive.name)!;
  return {
    kind: Kind.DirectiveDefinition, name: directive.name, description: description(directive.description), extension: false,
    directives: applied([directive.astNode, ...directive.extensionASTNodes],
      directive.deprecationReason == null ? undefined : 'deprecated', 'reason', directive.deprecationReason),
    locations: directive.locations, repeatable: directive.isRepeatable,
    arguments: directive.args.map(input),
  };
}
