import {
  EMPTY,
  Kind,
  type Directive,
  type FieldDefinition,
  type InputValueDefinition,
  type ConstValue,
  type StringValue,
  type TypeRef,
  type TypeSystemDefinition,
} from '@gqqql/ast';
import type { Schema, TypeDefinition } from '@gqqql/schema';
import { importSchemaConfig } from '@gqqql/schema/internal';
import { toNativeNode, type ConstDirectiveNode } from '../language/index';
import type { GraphQLSchema } from './schema';
import {
  getNamedType,
  isEnumType,
  isInputObjectType,
  isInterfaceType,
  isListType,
  isObjectType,
  isScalarType,
  isUnionType,
  isWrappingType,
  type GraphQLArgument,
  type GraphQLDirective,
  type GraphQLField,
  type GraphQLInterfaceType,
  type GraphQLNamedType,
  type GraphQLObjectType,
  type GraphQLType,
} from './types';
import { specifiedDirectives, standardDirectives } from './builtins';
import { literalValue } from './values';

type Children =
  | { types: Iterator<GraphQLNamedType>; owner?: GraphQLObjectType | GraphQLInterfaceType }
  | { fields: GraphQLField[]; index: number; current?: GraphQLField }
  | { inputs: Iterator<GraphQLArgument> };

export function collectTypes(
  explicit: readonly GraphQLNamedType[],
  roots: readonly (GraphQLNamedType | null | undefined)[],
  directives: readonly GraphQLDirective[],
): GraphQLNamedType[] {
  const seen = new Map<string, GraphQLNamedType>();
  const stack: Children[] = [];
  function enter(type: GraphQLType) {
    const named = getNamedType(type);
    const previous = seen.get(named.name);
    if (previous === named) return;
    if (previous) throw new TypeError(`Schema contains multiple types named "${named.name}".`);
    seen.set(named.name, named);
    if (isObjectType(named) || isInterfaceType(named)) {
      stack.push({ types: named.getInterfaces()[Symbol.iterator](), owner: named });
    } else if (isUnionType(named)) {
      stack.push({ types: named.getTypes()[Symbol.iterator]() });
    } else if (isInputObjectType(named)) {
      stack.push({ inputs: Object.values(named.getFields()).values() });
    }
  }
  function collect(type: GraphQLType) {
    enter(type);
    while (stack.length) {
      const frame = stack[stack.length - 1];
      if ('types' in frame) {
        const next = frame.types.next();
        if (!next.done) enter(next.value);
        else {
          stack.pop();
          if (frame.owner) stack.push({ fields: Object.values(frame.owner.getFields()), index: 0 });
        }
      } else if ('inputs' in frame) {
        const next = frame.inputs.next();
        if (next.done) stack.pop();
        else enter(next.value.type);
      } else if (frame.current) {
        const args = frame.current.args;
        frame.current = undefined;
        stack.push({ inputs: args[Symbol.iterator]() });
      } else if (frame.index < frame.fields.length) {
        frame.current = frame.fields[frame.index++];
        enter(frame.current.type);
      } else stack.pop();
    }
  }
  for (const type of explicit) collect(type);
  for (const root of roots) if (root) collect(root);
  for (const directive of directives) for (const argument of directive.args) collect(argument.type);
  return [...seen.values()];
}

function wrap(list: boolean, type: TypeRef): TypeRef {
  if (list) return { kind: Kind.ListType, type };
  if (type.kind === Kind.NonNullType) {
    throw new TypeError('A non-null type cannot wrap a non-null type.');
  }
  return { kind: Kind.NonNullType, type };
}

export function typeRef(type: GraphQLType): TypeRef {
  if (!isWrappingType(type)) return { kind: Kind.NamedType, name: type.name };

  const inner = type.ofType;
  if (!isWrappingType(inner)) {
    return wrap(isListType(type), { kind: Kind.NamedType, name: inner.name });
  }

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
  if (
    !name ||
    uses?.some(use => use.name === name) ||
    owner.extensionASTNodes?.some(node => node.directives?.some(use => use.name.value === name))
  ) {
    return uses ?? EMPTY;
  }

  const literal = description(value);
  const result = uses ?? [];
  result.push({
    kind: Kind.Directive,
    name,
    arguments:
      argument && literal ? [{ kind: Kind.Argument, name: argument, value: literal }] : EMPTY,
  });
  return result;
}

function deprecated(node: Owner & { deprecationReason?: string | null }) {
  const reason = node.deprecationReason;
  return applications(node, reason == null ? undefined : 'deprecated', 'reason', reason);
}

function input(value: GraphQLArgument): InputValueDefinition {
  const supplied = value.default;
  const defaultValue = supplied?.literal
    ? toNativeNode(supplied.literal)
    : literalValue(supplied ? supplied.value : value.defaultValue, value.type);
  return {
    kind: Kind.InputValueDefinition,
    name: value.name,
    description: description(value.description),
    directives: deprecated(value),
    type: typeRef(value.type),
    defaultValue: defaultValue ?? null,
  };
}

function field(value: GraphQLField): FieldDefinition {
  return {
    kind: Kind.FieldDefinition,
    name: value.name,
    description: description(value.description),
    directives: deprecated(value),
    type: typeRef(value.type),
    arguments: value.args.map(input),
  };
}

function definition(
  type: GraphQLNamedType,
  extension?: TypeDefinition['directives'],
): TypeDefinition {
  const common = {
    name: type.name,
    description: extension ? null : description(type.description),
    extension: !!extension,
  };
  if (isScalarType(type)) {
    return {
      ...common,
      kind: Kind.ScalarType,
      directives:
        extension ??
        applications(
          type,
          type.specifiedByURL == null ? undefined : 'specifiedBy',
          'url',
          type.specifiedByURL,
        ),
    };
  }
  if (isInputObjectType(type)) {
    return {
      ...common,
      kind: Kind.InputObjectType,
      directives: extension ?? applications(type, type.isOneOf ? 'oneOf' : undefined),
      fields: extension ? EMPTY : Object.values(type.getFields()).map(input),
    };
  }

  const directives = extension ?? applications(type);
  if (isUnionType(type)) {
    return {
      ...common,
      kind: Kind.UnionType,
      directives,
      members: extension ? EMPTY : type.getTypes().map(type => type.name),
    };
  }
  if (isEnumType(type)) {
    return {
      ...common,
      kind: Kind.EnumType,
      directives,
      values: extension
        ? EMPTY
        : type.getValues().map(value => ({
            name: value.name,
            description: description(value.description),
            kind: Kind.EnumValueDefinition,
            directives: deprecated(value),
          })),
    };
  }
  return {
    ...common,
    kind: isObjectType(type) ? Kind.ObjectType : Kind.InterfaceType,
    directives,
    interfaces: extension ? EMPTY : type.getInterfaces().map(type => type.name),
    fields: extension ? EMPTY : Object.values(type.getFields()).map(field),
  };
}

// @ref LLP 0011#shapes-at-the-boundary-decided
export function programmaticSchema(schema: GraphQLSchema, roots: Schema['roots']): Schema {
  return importSchemaConfig(
    { roots, description: schema.description ?? null },
    definitions(schema),
    { project: true, directives: applications(schema) },
    'grouped',
  );
}

function* definitions(schema: GraphQLSchema): Iterable<TypeSystemDefinition> {
  for (const node of schema.extensionASTNodes) {
    const directives = applied(node);
    if (directives?.length) {
      yield {
        kind: Kind.Schema,
        extension: true,
        description: null,
        directives,
        operations: EMPTY,
      };
    }
  }

  for (const type of Object.values(schema.getTypeMap())) {
    yield definition(type);
    for (const node of type.extensionASTNodes) {
      const directives = applied(node);
      if (directives?.length) yield definition(type, directives);
    }
  }
  const list = schema.getDirectives();
  let first: Map<string, number> | undefined;
  for (const [index, directive] of list.entries()) {
    const name = directive.name;
    yield specifiedDirectives.includes(directive)
      ? standardDirectives.get(name)!
      : {
          kind: Kind.DirectiveDefinition,
          name,
          description: description(directive.description),
          extension: false,
          directives: deprecated(directive),
          locations: directive.locations,
          repeatable: directive.isRepeatable,
          arguments: directive.args.map(input),
        };
    const nodes = directive.extensionASTNodes;
    if (nodes.length) {
      if (!first) {
        first = new Map();
        for (let i = list.length - 1; i >= 0; i--) first.set(list[i].name, i);
      }
      if (first.get(name) !== index) continue;
      for (const node of nodes) {
        const directives = applied(node);
        if (directives?.length) {
          yield {
            kind: Kind.DirectiveDefinition,
            name,
            description: null,
            extension: true,
            directives,
            locations: EMPTY,
            repeatable: false,
            arguments: EMPTY,
          };
        }
      }
    }
  }
}
