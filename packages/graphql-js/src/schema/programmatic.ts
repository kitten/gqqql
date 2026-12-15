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
  isObjectType, isScalarType, isUnionType, isWrappingType,
  type GraphQLArgument, type GraphQLDirective, type GraphQLField, type GraphQLInterfaceType,
  type GraphQLNamedType, type GraphQLObjectType, type GraphQLType,
} from './types';
import { specifiedDirectives, standardDirectives } from './builtins';
import { literalValue } from './values';

class PendingFields {
  constructor(readonly owner: GraphQLObjectType | GraphQLInterfaceType) {}
}

export function collectTypes(
  explicit: readonly GraphQLNamedType[], roots: readonly (GraphQLNamedType | null | undefined)[], directives: readonly GraphQLDirective[],
): GraphQLNamedType[] {
  const seen = new Map<string, GraphQLNamedType>();
  const stack: (GraphQLType | PendingFields)[] = [];
  function pushFields(fields: Record<string, GraphQLField>) {
    const values = Object.values(fields);
    for (let i = values.length - 1; i >= 0; i--) {
      const field = values[i];
      for (let j = field.args.length - 1; j >= 0; j--) stack.push(field.args[j].type);
      stack.push(field.type);
    }
  }
  function collect(type: GraphQLType) {
    stack.push(type);
    while (stack.length) {
      const edge = stack.pop()!;
      if (edge instanceof PendingFields) {
        pushFields(edge.owner.getFields());
        continue;
      }
      const named = getNamedType(edge);
      const previous = seen.get(named.name);
      if (previous === named) continue;
      if (previous) throw new TypeError(`Schema contains multiple types named "${named.name}".`);
      seen.set(named.name, named);
      if (isObjectType(named) || isInterfaceType(named)) {
        const interfaces = named.getInterfaces();
        if (!interfaces.length) pushFields(named.getFields());
        else {
          // NOTE(@kitten): Finish interfaces before evaluating the fields thunk.
          stack.push(new PendingFields(named));
          for (let i = interfaces.length - 1; i >= 0; i--) stack.push(interfaces[i]);
        }
      } else if (isUnionType(named)) {
        const types = named.getTypes();
        for (let i = types.length - 1; i >= 0; i--) stack.push(types[i]);
      } else if (isInputObjectType(named)) {
        const fields = Object.values(named.getFields());
        for (let i = fields.length - 1; i >= 0; i--) stack.push(fields[i].type);
      }
    }
  }
  for (const type of explicit) collect(type);
  for (const root of roots) if (root) collect(root);
  for (const directive of directives) for (const argument of directive.args) collect(argument.type);
  return [...seen.values()];
}

function wrap(list: boolean, type: TypeRef): TypeRef {
  if (list) return { kind: Kind.ListType, type };
  if (type.kind === Kind.NonNullType) throw new TypeError('A non-null type cannot wrap a non-null type.');
  return { kind: Kind.NonNullType, type };
}

export function typeRef(type: GraphQLType): TypeRef {
  if (!isWrappingType(type)) return { kind: Kind.NamedType, name: type.name };
  const inner = type.ofType;
  if (!isWrappingType(inner)) return wrap(isListType(type), { kind: Kind.NamedType, name: inner.name });
  let item = inner.ofType;
  let wrappers: boolean[] | undefined;
  while (isWrappingType(item)) {
    (wrappers ??= []).push(isListType(item));
    item = item.ofType;
  }
  let ref: TypeRef = { kind: Kind.NamedType, name: item.name };
  while (wrappers?.length) ref = wrap(wrappers.pop()!, ref);
  return wrap(isListType(type), wrap(isListType(inner), ref));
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
