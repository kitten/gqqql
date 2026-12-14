import { Kind as NativeKind, type VariableDefinition as NativeVariable, type TypeRef } from '@gqqql/ast';
import { compileVariableCoercion, type VariableCoercionPlan } from '@gqqql/values';
import { GraphQLError, fromErrorRecord } from './error';
import { toNativeNode, type ConstValueNode, type DirectiveNode, type FieldNode, type TypeNode, type ValueNode, type VariableDefinitionNode } from './language/index';
import { nativeVariableDefinitions } from './language/conversion';
import {
  GraphQLEnumType, GraphQLInputObjectType, GraphQLList, GraphQLNonNull, GraphQLScalarType, GraphQLSchema,
  getNamedType, isInputType, scalarHooks, toNativeSchema,
  type GraphQLDirective, type GraphQLField, type GraphQLInputType, type GraphQLNamedType, type GraphQLType,
} from './schema/index';

type ObjMap = Readonly<Record<string, unknown>>;

interface VariableSignature {
  readonly name: string;
  readonly type: GraphQLInputType;
  readonly default: { readonly literal: ConstValueNode } | undefined;
}

export interface VariableValues {
  readonly sources: Readonly<Record<string, { readonly signature: VariableSignature; readonly value?: unknown }>>;
  readonly coerced: ObjMap;
}

function own(values: ObjMap | null | undefined, name: string): unknown {
  return values && Object.hasOwn(values, name) ? values[name] : undefined;
}

export function valueFromASTUntyped(node: ValueNode, variables?: ObjMap | null): unknown {
  switch (node.kind) {
    case 'NullValue': return null;
    case 'IntValue':
    case 'FloatValue': return Number(node.value);
    case 'StringValue':
    case 'BooleanValue':
    case 'EnumValue': return node.value;
    case 'Variable': return own(variables, node.name.value);
    case 'ListValue': return node.values.map(value => valueFromASTUntyped(value, variables));
    case 'ObjectValue': {
      const object = Object.create(null) as Record<string, unknown>;
      for (const field of node.fields) object[field.name.value] = valueFromASTUntyped(field.value, variables);
      return object;
    }
  }
}

export function typeFromAST(schema: GraphQLSchema, node: TypeNode): GraphQLType | undefined {
  if (node.kind === 'NamedType') return schema.getType(node.name.value);
  const child = typeFromAST(schema, node.type);
  if (!child) return undefined;
  return node.kind === 'ListType' ? new GraphQLList(child) : child instanceof GraphQLNonNull ? undefined : new GraphQLNonNull(child);
}

export function valueFromAST(node: ValueNode | null | undefined, type: GraphQLInputType, variables?: ObjMap | null): unknown {
  if (!node) return undefined;
  if (type instanceof GraphQLNonNull) {
    if (node.kind === 'NullValue') return undefined;
    const value = valueFromAST(node, type.ofType, variables);
    return value === null ? undefined : value;
  }
  if (node.kind === 'Variable') return own(variables, node.name.value);
  if (node.kind === 'NullValue') return null;
  if (type instanceof GraphQLList) {
    if (node.kind !== 'ListValue') {
      const value = valueFromAST(node, type.ofType, variables);
      return value === undefined ? undefined : [value];
    }
    const list: unknown[] = [];
    for (const entry of node.values) {
      if (entry.kind === 'Variable' && own(variables, entry.name.value) === undefined &&
          !(type.ofType instanceof GraphQLNonNull)) {
        list.push(null);
        continue;
      }
      const value = valueFromAST(entry, type.ofType, variables);
      if (value === undefined) return undefined;
      list.push(value);
    }
    return list;
  }
  if (type instanceof GraphQLInputObjectType) {
    if (node.kind !== 'ObjectValue') return undefined;
    const supplied = new Map(node.fields.map(field => [field.name.value, field.value]));
    const value = Object.create(null) as Record<string, unknown>;
    for (const field of Object.values(type.getFields())) {
      const entry = supplied.get(field.name);
      const missing = !entry || (entry.kind === 'Variable' && own(variables, entry.name.value) === undefined);
      if (missing) {
        if (field.defaultValue !== undefined) value[field.name] = field.defaultValue;
        else if (field.type instanceof GraphQLNonNull) return undefined;
      } else {
        const item = valueFromAST(entry, field.type, variables);
        if (item === undefined) return undefined;
        value[field.name] = item;
      }
    }
    if (type.isOneOf) {
      const keys = Object.keys(value);
      if (keys.length !== 1 || value[keys[0]] == null) return undefined;
    }
    return value;
  }
  if (type instanceof GraphQLEnumType) return node.kind === 'EnumValue' ? type.getValue(node.value)?.value : undefined;
  try {
    return (type as GraphQLScalarType).parseLiteral(node, variables ?? undefined);
  } catch {
    return undefined;
  }
}

// @ref LLP 0011#variable-and-argument-adaptation
function* project(
  type: GraphQLInputType, value: unknown, projected: Map<object, object>,
): Generator<[GraphQLInputType, unknown], unknown, unknown> {
  if (value == null) return value;
  while (type instanceof GraphQLNonNull) type = type.ofType;
  if (type instanceof GraphQLEnumType) return type.getValue(String(value))?.value;
  if (typeof value !== 'object' || type instanceof GraphQLScalarType) return value;
  const seen = projected.get(value);
  if (seen) return seen;
  projected.set(value, value);
  if (type instanceof GraphQLList) {
    if (!Array.isArray(value)) return value;
    let copy: unknown[] | undefined;
    for (let index = 0; index < value.length; index++) {
      const item: unknown = value[index];
      const adapted = yield [type.ofType, item];
      if (item !== adapted) (copy ??= value.slice())[index] = adapted;
    }
    if (copy) projected.set(value, copy);
    return copy ?? value;
  }
  const input = value as ObjMap;
  let copy: Record<string, unknown> | undefined;
  for (const name of Object.keys(input)) {
    const field = type.getFields()[name];
    if (!field || getNamedType(field.type) instanceof GraphQLScalarType) continue;
    const item = input[name];
    const adapted = yield [field.type, item];
    if (item !== adapted) (copy ??= Object.assign(Object.create(null), input))[name] = adapted;
  }
  if (copy) projected.set(value, copy);
  return copy ?? value;
}

export function adaptInput(type: GraphQLInputType, value: unknown): unknown {
  if (value == null || getNamedType(type) instanceof GraphQLScalarType) return value;
  // NOTE(@kitten): One coercion can share a default subtree along many paths.
  const projected = new Map<object, object>();
  const stack = [project(type, value, projected)];
  let result: unknown;
  while (stack.length) {
    const next = stack[stack.length - 1].next(result);
    if (next.done) {
      result = next.value;
      stack.pop();
    } else stack.push(project(...next.value, projected));
  }
  return result;
}

// @ref LLP 0011#variable-and-argument-adaptation
export function variableMetadata(
  schema: GraphQLSchema, nodes: readonly VariableDefinitionNode[], inputs: ObjMap | null | undefined, values: ObjMap,
): VariableValues {
  const native = nativeVariableDefinitions(nodes);
  const stableTypes = native && schema.getType === GraphQLSchema.prototype.getType;
  const sources = Object.create(null) as Record<string, VariableValues['sources'][string]>;
  const coerced = Object.create(null) as Record<string, unknown>;
  let lastName: string | undefined;
  let lastType: GraphQLNamedType | undefined;

  const wrappers: TypeRef['kind'][] = [];
  let scalar = false;
  function nativeType(ref: TypeRef): GraphQLInputType | undefined {
    let depth = 0;
    let hasList = false;
    while (ref.kind !== NativeKind.NamedType) {
      if (ref.kind === NativeKind.ListType) hasList = true;
      wrappers[depth++] = ref.kind;
      ref = ref.type;
    }
    if (!stableTypes || ref.name !== lastName) {
      lastName = ref.name;
      lastType = schema.getType(lastName);
    }
    if (!hasList && lastType instanceof GraphQLScalarType) {
      scalar = true;
      return depth ? new GraphQLNonNull(lastType) : lastType;
    }
    if (!isInputType(lastType)) return;
    let type: GraphQLInputType = lastType;
    for (let index = depth - 1; index >= 0; index--) {
      if (wrappers[index] === NativeKind.ListType) type = new GraphQLList(type);
      else if (type instanceof GraphQLNonNull) return;
      else type = new GraphQLNonNull(type);
    }
    return type;
  }

  for (let index = 0; index < nodes.length; index++) {
    let name: string;
    let type: GraphQLInputType;
    let literal: ConstValueNode | undefined;
    const entry = native?.[index];
    scalar = false;
    if (entry) {
      name = entry.name;
      const resolved = nativeType(entry.type);
      if (!resolved) continue;
      type = resolved;
      literal = entry.defaultValue === null ? undefined : nodes[index].defaultValue;
    } else {
      const node = nodes[index];
      name = node.variable.name.value;
      const resolved = typeFromAST(schema, node.type);
      if (!isInputType(resolved)) continue;
      type = resolved;
      literal = node.defaultValue;
    }
    const signature = { name, type, default: literal && { literal } };
    sources[name] = inputs && Object.hasOwn(inputs, name) ? { signature, value: inputs[name] } : { signature };
    const value = values[name];
    if (value !== undefined) {
      coerced[name] = scalar ? value : adaptInput(type, value);
    }
  }
  return { sources, coerced };
}

type VariableResult =
  { readonly variableValues: VariableValues; readonly errors?: never } |
  { readonly variableValues?: never; readonly errors: readonly GraphQLError[] };

function variablePlan(schema: GraphQLSchema, nodes: readonly VariableDefinitionNode[]): VariableCoercionPlan {
  const owned = nativeVariableDefinitions(nodes);
  const definitions = owned ?? nodes.map(node => toNativeNode(node) as NativeVariable);
  const scalars = scalarHooks(schema);
  return compileVariableCoercion(toNativeSchema(schema), definitions, scalars.size ? { scalars } : undefined);
}

export function getVariableValues(
  schema: GraphQLSchema, nodes: readonly VariableDefinitionNode[], inputs: ObjMap,
  _options?: { maxErrors?: number; hideSuggestions?: boolean },
): VariableResult {
  if (!nodes.length) return { variableValues: { sources: Object.create(null), coerced: Object.create(null) } };
  const result = variablePlan(schema, nodes).coerce(inputs);
  if (!result.ok) return { errors: [fromErrorRecord(result.error)] };
  return { variableValues: variableMetadata(schema, nodes, inputs, result.value) };
}

export function getArgumentValues(
  definition: GraphQLField<any, any> | GraphQLDirective, node: FieldNode | DirectiveNode,
  variableValues?: VariableValues | ObjMap | null, _fragmentVariables?: unknown, _hideSuggestions?: boolean,
): Record<string, unknown> {
  const variables = variableValues && 'sources' in variableValues && 'coerced' in variableValues
    ? variableValues.coerced as ObjMap : variableValues;
  const arguments_ = node.arguments;
  const single = arguments_?.length === 1 ? arguments_[0] : undefined;
  const singleName = single?.name.value;
  const singleValue = single?.value;
  const supplied = arguments_ && arguments_.length > 1 ? new Map(arguments_.map(arg => [arg.name.value, arg.value])) : undefined;
  const args = Object.create(null) as Record<string, unknown>;
  for (const argument of definition.args) {
    const value = singleName === argument.name ? singleValue : supplied?.get(argument.name);
    const missing = value === undefined || (value.kind === 'Variable' && own(variables, value.name.value) === undefined);
    if (missing) {
      if (argument.defaultValue !== undefined) args[argument.name] = argument.defaultValue;
      else if (argument.type instanceof GraphQLNonNull) {
        throw new GraphQLError('Argument "' + argument.name + '" is required.');
      }
    } else {
      const item = valueFromAST(value, argument.type, variables);
      if (item === undefined) throw new GraphQLError('Invalid value for argument "' + argument.name + '".');
      args[argument.name] = item;
    }
  }
  return args;
}

export function getDirectiveValues(
  definition: GraphQLDirective, node: { readonly directives?: readonly DirectiveNode[] },
  variableValues?: VariableValues | ObjMap | null,
): Record<string, unknown> | undefined {
  const directive = node.directives?.find(item => item.name.value === definition.name);
  return directive ? getArgumentValues(definition, directive, variableValues) : undefined;
}

export function astFromValue(value: unknown, type: GraphQLInputType): ValueNode | null {
  if (type instanceof GraphQLNonNull) return value == null ? null : astFromValue(value, type.ofType);
  if (value === null) return { kind: 'NullValue' };
  if (value === undefined) return null;
  if (type instanceof GraphQLList) {
    if (!Array.isArray(value)) return astFromValue(value, type.ofType);
    const values = value.map(item => astFromValue(item, type.ofType));
    return values.every(item => item !== null) ? { kind: 'ListValue', values } : null;
  }
  if (type instanceof GraphQLInputObjectType) {
    if (typeof value !== 'object') return null;
    const fields = [];
    for (const field of Object.values(type.getFields())) {
      const item = astFromValue(own(value as ObjMap, field.name), field.type);
      if (item) fields.push({ kind: 'ObjectField' as const, name: { kind: 'Name' as const, value: field.name }, value: item });
    }
    return { kind: 'ObjectValue', fields };
  }
  if (type instanceof GraphQLEnumType) return { kind: 'EnumValue', value: type.serialize(value) };
  const scalar = (type as GraphQLScalarType).serialize(value);
  if (typeof scalar === 'boolean') return { kind: 'BooleanValue', value: scalar };
  if (typeof scalar === 'string') {
    if (type.name === 'ID' && /^-?(?:0|[1-9][0-9]*)$/.test(scalar)) return { kind: 'IntValue', value: scalar };
    return { kind: 'StringValue', value: scalar };
  }
  if (typeof scalar === 'number' && Number.isFinite(scalar)) {
    return { kind: Number.isInteger(scalar) ? 'IntValue' : 'FloatValue', value: String(scalar) };
  }
  return null;
}
