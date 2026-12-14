import {
  EMPTY, Kind, type Directive, type FieldDefinition, type InputValueDefinition,
  type ConstValue, type StringValue, type TypeRef, type TypeSystemDefinition,
} from '@gqqql/ast';
import type { Schema, TypeDefinition } from '@gqqql/schema';
import { importSchemaConfig } from '@gqqql/schema/internal';
import { toNativeNode, type ConstDirectiveNode } from '../language/index';
import type { GraphQLSchema } from './schema';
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
  function* children(named: GraphQLNamedType): IterableIterator<GraphQLType> {
    if (isObjectType(named) || isInterfaceType(named)) {
      yield* named.getInterfaces();
      for (const field of Object.values(named.getFields())) {
        yield field.type;
        for (const argument of field.args) yield argument.type;
      }
    } else if (isUnionType(named)) {
      yield* named.getTypes();
    } else if (isInputObjectType(named)) {
      for (const field of Object.values(named.getFields())) yield field.type;
    }
  }
  function* start() {
    yield* explicit;
    for (const root of roots) if (root) yield root;
    for (const directive of directives) for (const argument of directive.args) yield argument.type;
  }
  const stack: Iterator<GraphQLType>[] = [start()];
  while (stack.length) {
    const edge = stack[stack.length - 1].next();
    if (edge.done) {
      stack.pop();
      continue;
    }
    const named = getNamedType(edge.value);
    const previous = seen.get(named.name);
    if (previous === named) continue;
    if (previous) throw new TypeError(`Schema contains multiple types named "${named.name}".`);
    seen.set(named.name, named);
    stack.push(children(named));
  }
  return [...seen.values()];
}

export function typeRef(type: GraphQLType): TypeRef {
  if (!isListType(type) && !isNonNullType(type)) return { kind: Kind.NamedType, name: type.name };
  const wrappers: boolean[] = [];
  while (isListType(type) || isNonNullType(type)) {
    wrappers.push(isListType(type));
    type = type.ofType;
  }
  let ref: TypeRef = { kind: Kind.NamedType, name: type.name };
  while (wrappers.length) {
    if (wrappers.pop()) ref = { kind: Kind.ListType, type: ref };
    else {
      if (ref.kind === Kind.NonNullType) throw new TypeError('A non-null type cannot wrap a non-null type.');
      ref = { kind: Kind.NonNullType, type: ref };
    }
  }
  return ref;
}

function description(value?: string | null): StringValue | null {
  return value == null ? null : { kind: Kind.String, value, block: false };
}

type Site = { readonly directives?: readonly ConstDirectiveNode[] };
type Owner = { astNode?: Site | null; extensionASTNodes?: readonly Site[] };

function applied(node?: Site | null) {
  return node?.directives?.map(use => toNativeNode(use) as Directive<ConstValue>);
}

function applications(owner: Owner, name?: string, argument?: string, value?: string | null) {
  const uses = applied(owner.astNode);
  if (!name || uses?.some(use => use.name === name) ||
      owner.extensionASTNodes?.some(node => node.directives?.some(use => use.name.value === name))) return uses ?? EMPTY;
  const literal = description(value);
  const result = uses ?? [];
  result.push({
    kind: Kind.Directive, name,
    arguments: argument && literal ? [{ kind: Kind.Argument, name: argument, value: literal }] : EMPTY,
  });
  return result;
}

function deprecated(node: Owner & { deprecationReason?: string | null }) {
  const reason = node.deprecationReason;
  return applications(node, reason == null ? undefined : 'deprecated', 'reason', reason);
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

function definition(type: GraphQLNamedType, extension?: TypeDefinition['directives']): TypeDefinition {
  const common = { name: type.name, description: extension ? null : description(type.description), extension: !!extension };
  if (isScalarType(type)) return {
    ...common, kind: Kind.ScalarType,
    directives: extension ?? applications(type, type.specifiedByURL == null ? undefined : 'specifiedBy', 'url', type.specifiedByURL),
  };
  if (isInputObjectType(type)) return {
    ...common, kind: Kind.InputObjectType, directives: extension ?? applications(type, type.isOneOf ? 'oneOf' : undefined),
    fields: extension ? EMPTY : Object.values(type.getFields()).map(input),
  };
  const directives = extension ?? applications(type);
  if (isUnionType(type)) return {
    ...common, kind: Kind.UnionType, directives, members: extension ? EMPTY : type.getTypes().map(type => type.name),
  };
  if (isEnumType(type)) return {
    ...common, kind: Kind.EnumType, directives,
    values: extension ? EMPTY : type.getValues().map(value => ({
      name: value.name, description: description(value.description), kind: Kind.EnumValueDefinition, directives: deprecated(value),
    })),
  };
  return {
    ...common, kind: isObjectType(type) ? Kind.ObjectType : Kind.InterfaceType, directives,
    interfaces: extension ? EMPTY : type.getInterfaces().map(type => type.name),
    fields: extension ? EMPTY : Object.values(type.getFields()).map(field),
  };
}

// @ref LLP 0011#shapes-at-the-boundary-decided
export function programmaticSchema(schema: GraphQLSchema, roots: Schema['roots']): Schema {
  return importSchemaConfig({ roots, description: schema.description ?? null }, definitions(schema),
    { project: true, directives: applications(schema) }, 'grouped');
}

function* definitions(schema: GraphQLSchema): Iterable<TypeSystemDefinition> {
  for (const node of schema.extensionASTNodes) {
    const directives = applied(node);
    if (directives?.length) yield { kind: Kind.Schema, extension: true, description: null, directives, operations: EMPTY };
  }
  for (const type of Object.values(schema.getTypeMap())) {
    yield definition(type);
    for (const node of type.extensionASTNodes) {
      const directives = applied(node);
      if (directives?.length) yield definition(type, directives);
    }
  }
  const list = schema.getDirectives();
  for (const [index, directive] of list.entries()) {
    const name = directive.name;
    yield specifiedDirectives.includes(directive) ? standardDirectives.get(name)! : {
      kind: Kind.DirectiveDefinition, name, description: description(directive.description), extension: false,
      directives: deprecated(directive), locations: directive.locations, repeatable: directive.isRepeatable,
      arguments: directive.args.map(input),
    };
    const nodes = directive.extensionASTNodes;
    if (nodes.length && list.findIndex(item => item.name === name) === index) for (const node of nodes) {
      const directives = applied(node);
      if (directives?.length) yield {
        kind: Kind.DirectiveDefinition, name, description: null, extension: true, directives,
        locations: EMPTY, repeatable: false, arguments: EMPTY,
      };
    }
  }
}
