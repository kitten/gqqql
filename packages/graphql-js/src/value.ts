import { Kind as NativeKind, type VariableDefinition as NativeVariable, type TypeRef } from '@gqqql/ast';
import { coerceVariables, createValueMap } from '@gqqql/values/internal';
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
  let wrappers: TypeNode['kind'][] | undefined;
  while (node.kind !== 'NamedType') {
    (wrappers ??= []).push(node.kind);
    node = node.type;
  }
  let type: GraphQLType | undefined = schema.getType(node.name.value);
  if (!type) return;
  while (wrappers?.length) {
    if (wrappers.pop() === 'ListType') type = new GraphQLList(type);
    else if (type instanceof GraphQLNonNull) return;
    else type = new GraphQLNonNull(type);
  }
  return type;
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

type Projection = { readonly parent?: Projection; index: number; item?: unknown } & (
  | { readonly keys: readonly string[]; readonly fields: ReturnType<GraphQLInputObjectType['getFields']>;
      readonly input: ObjMap; copy?: Record<string, unknown> }
  | { readonly keys?: undefined; readonly type: GraphQLInputType; readonly input: readonly unknown[]; copy?: unknown[] }
);

// @ref LLP 0011#variable-and-argument-adaptation
function project(input: ObjMap, previous: Record<string, unknown> | undefined, key: string, value: unknown) {
  const copy: Record<string, unknown> = previous ?? Object.assign(Object.create(null), input);
  copy[key] = value;
  return copy;
}

interface ProjectionState {
  readonly root: object;
  first?: object;
  result?: object;
  projected?: Map<object, object>;
}

const directProjectionDepth = 16;

function projectDirect(
  type: GraphQLInputType, value: unknown, depth: number, state: ProjectionState,
): unknown {
  if (value == null) return value;
  if (type instanceof GraphQLNonNull) type = type.ofType;
  if (type instanceof GraphQLEnumType) return type.getValue(String(value))?.value;
  if (typeof value !== 'object' || type instanceof GraphQLScalarType) return value;

  // NOTE(@kitten): Keep the first nested container inline until a second needs the identity map.
  if (depth && value === state.root) return value;
  if (depth && !state.first) state.first = value;
  else if (depth) {
    const projected = state.projected ??= new Map<object, object>()
      .set(state.root, state.root).set(state.first!, state.result ?? state.first!);
    if (depth === directProjectionDepth) return projectIterative(type, value, projected);
    const seen = projected.get(value);
    if (seen) return seen;
    projected.set(value, value);
  }
  let result: object = value;
  if (type instanceof GraphQLInputObjectType) {
    const input = value as ObjMap;
    const fields = type.getFields();
    let copy: Record<string, unknown> | undefined;
    for (const key in input) {
      if (!Object.hasOwn(input, key)) continue;
      const field = fields[key];
      if (!field || getNamedType(field.type) instanceof GraphQLScalarType) continue;
      const item = input[key];
      const next = projectDirect(field.type, item, depth + 1, state);
      if (item !== next) copy = project(input, copy, key, next);
    }
    result = copy ?? input;
  } else if (type instanceof GraphQLList && Array.isArray(value)) {
    const inner = type.ofType;
    let copy: unknown[] | undefined;
    for (let i = 0; i < value.length; i++) {
      const item = value[i];
      const next = projectDirect(inner, item, depth + 1, state);
      if (copy || item !== next) (copy ??= value.slice(0, i)).push(next);
    }
    result = copy ?? value;
  }
  if (depth && result !== value) {
    if (state.projected) state.projected.set(value, result);
    else state.result = result;
  }
  return result;
}

function projectIterative(type: GraphQLInputType, value: unknown, projected: Map<object, object>): unknown {
  let parent: Projection | undefined;
  for (;;) {
    if (type instanceof GraphQLNonNull) type = type.ofType;
    if (value != null && type instanceof GraphQLEnumType) {
      value = type.getValue(String(value))?.value;
    } else if (value && typeof value === 'object' && !(type instanceof GraphQLScalarType)) {
      const seen = projected.get(value);
      if (seen) value = seen;
      else {
        projected.set(value, value);
        if (type instanceof GraphQLInputObjectType) {
          parent = {
            parent, fields: type.getFields(), input: value as ObjMap, keys: Object.keys(value),
            index: -1, item: undefined, copy: undefined,
          };
        } else if (type instanceof GraphQLList && Array.isArray(value)) {
          parent = { parent, type: type.ofType, input: value, keys: undefined, index: -1, item: undefined, copy: undefined };
        }
      }
    }
    while (parent) {
      if (parent.keys) {
        if (parent.index >= 0 && parent.item !== value) {
          parent.copy = project(parent.input, parent.copy, parent.keys[parent.index], value);
        }
        while (++parent.index < parent.keys.length) {
          const key = parent.keys[parent.index];
          const field = parent.fields[key];
          if (!field || getNamedType(field.type) instanceof GraphQLScalarType) continue;
          type = field.type;
          value = parent.item = parent.input[key];
          break;
        }
        if (parent.index < parent.keys.length) break;
      } else {
        if (parent.index >= 0 && (parent.copy || parent.item !== value)) {
          (parent.copy ??= parent.input.slice(0, parent.index)).push(value);
        }
        if (++parent.index < parent.input.length) {
          type = parent.type;
          value = parent.item = parent.input[parent.index];
          break;
        }
      }
      value = parent.copy ?? parent.input;
      if (parent.copy) projected.set(parent.input, parent.copy);
      parent = parent.parent;
    }
    if (!parent) return value;
  }
}

export function adaptInput(type: GraphQLInputType, value: unknown): unknown {
  return value == null || getNamedType(type) instanceof GraphQLScalarType ? value : projectDirect(type, value, 0, { root: value });
}

// @ref LLP 0011#variable-and-argument-adaptation
export function variableMetadata(
  schema: GraphQLSchema, nodes: readonly VariableDefinitionNode[], inputs: ObjMap | null | undefined, values: ObjMap,
): VariableValues {
  const native = nativeVariableDefinitions(nodes);
  const stableTypes = native && schema.getType === GraphQLSchema.prototype.getType;
  const sources = createValueMap() as Record<string, VariableValues['sources'][string]>;
  const coerced = createValueMap();
  let lastName: string | undefined;
  let lastType: GraphQLNamedType | undefined;

  const wrappers: TypeRef['kind'][] = [];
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
    if (value !== undefined) coerced[name] = adaptInput(type, value);
  }
  return { sources, coerced };
}

type VariableResult =
  { readonly variableValues: VariableValues; readonly errors?: never } |
  { readonly variableValues?: never; readonly errors: readonly GraphQLError[] };

export function getVariableValues(
  schema: GraphQLSchema, nodes: readonly VariableDefinitionNode[], inputs: ObjMap,
  _options?: { maxErrors?: number; hideSuggestions?: boolean },
): VariableResult {
  if (!nodes.length) {
    return { variableValues: { sources: createValueMap() as VariableValues['sources'], coerced: createValueMap() } };
  }
  const definitions = nativeVariableDefinitions(nodes) ?? nodes.map(node => toNativeNode(node) as NativeVariable);
  const scalars = scalarHooks(schema);
  const result = coerceVariables(toNativeSchema(schema), definitions, inputs, scalars.size ? { scalars } : undefined);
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
