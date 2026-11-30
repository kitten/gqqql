import { Kind as NativeKind, type VariableDefinition as NativeVariable, type TypeRef } from '@gqqql/ast';
import { inputType, type Schema } from '@gqqql/schema';
import { compileVariableCoercion, type VariableCoercionPlan } from '@gqqql/values';
import { GraphQLError, fromErrorRecord } from './error';
import { toNativeNode, type ConstValueNode, type DirectiveNode, type FieldNode, type TypeNode, type ValueNode, type VariableDefinitionNode } from './language/index';
import { nativeVariableDefinitions } from './language/conversion';
import { specifiedScalars } from './schema/builtins';
import {
  GraphQLEnumType, GraphQLInputObjectType, GraphQLList, GraphQLNonNull, GraphQLScalarType,
  isInputType, scalarHooks, toNativeSchema,
  type GraphQLArgument, type GraphQLDirective, type GraphQLField, type GraphQLInputType, type GraphQLSchema, type GraphQLType,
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

interface OwnedInput {
  readonly entries?: readonly [string, unknown][];
  type?: GraphQLInputType;
  copy?: unknown;
}

interface VariableInputs {
  readonly owned: WeakMap<object, OwnedInput>;
  liveReads: number;
}

function collectOwnedInputs(schema: Schema, type: TypeRef, value: unknown, owned: VariableInputs['owned']): void {
  if (value === null || typeof value !== 'object' || owned.has(value)) return;
  const nullable = type.kind === NativeKind.NonNullType ? type.type : type;
  if (nullable.kind === NativeKind.ListType) {
    if (Array.isArray(value)) {
      owned.set(value, {});
      for (const item of value) collectOwnedInputs(schema, nullable.type, item, owned);
    }
    return;
  }
  const named = inputType(schema, nullable);
  if (named?.kind !== NativeKind.InputObjectType) return;
  const entries = Object.entries(value);
  owned.set(value, { entries });
  for (const [key, item] of entries) {
    const field = named.fieldMap.get(key);
    if (field) collectOwnedInputs(schema, field.type, item, owned);
  }
}

export function prepareVariableInputs(
  schema: GraphQLSchema, definitions: readonly VariableDefinitionNode[] | undefined, values: ObjMap,
): VariableInputs | null {
  const native = definitions && nativeVariableDefinitions(definitions);
  if (!native) return null;
  let result: VariableInputs | null = null;
  const core = toNativeSchema(schema);
  for (const { name, type } of native) {
    const value = values[name];
    if (value !== null && typeof value === 'object') {
      result ??= { owned: new WeakMap(), liveReads: 0 };
      collectOwnedInputs(core, type, value, result.owned);
    }
  }
  return result;
}

function sameInputType(left: GraphQLInputType, right: GraphQLInputType): boolean {
  while (left instanceof GraphQLNonNull) left = left.ofType;
  while (right instanceof GraphQLNonNull) right = right.ofType;
  return left === right || (left instanceof GraphQLList && right instanceof GraphQLList
    && sameInputType(left.ofType, right.ofType));
}

export function inputValue(type: GraphQLInputType, value: unknown, inputs?: VariableInputs | null): unknown {
  if (value == null) return value;
  while (type instanceof GraphQLNonNull) type = type.ofType;
  if (type instanceof GraphQLScalarType) return value;
  if (type instanceof GraphQLEnumType) {
    if (inputs) inputs.liveReads++;
    return type.getValue(String(value))?.value;
  }
  if (typeof value !== 'object') return value;
  const owned = inputs?.owned.get(value);
  if (owned?.type !== undefined && (owned.type === type || sameInputType(owned.type, type))) return owned.copy;
  const liveReads = inputs?.liveReads;
  if (inputs && !owned) inputs.liveReads++;
  let copy: unknown;
  if (type instanceof GraphQLList && Array.isArray(value)) {
    copy = value.map(item => inputValue(type.ofType, item, inputs));
  } else if (type instanceof GraphQLInputObjectType) {
    const fields = type.getFields();
    const result: Record<string, unknown> = Object.create(null);
    for (const [key, item] of owned?.entries ?? Object.entries(value)) {
      const field = fields[key];
      result[key] = field ? inputValue(field.type, item, inputs) : item;
    }
    copy = result;
  } else {
    return value;
  }
  if (owned && liveReads === inputs?.liveReads) {
    owned.type = type;
    owned.copy = copy;
  }
  return copy;
}

interface VariableLayout {
  readonly name: string;
  readonly typeName: string;
  readonly wrappers: readonly ('ListType' | 'NonNullType')[];
}

const variableLayouts = new WeakMap<readonly VariableDefinitionNode[], readonly VariableLayout[]>();

function variableLayout(nodes: readonly VariableDefinitionNode[]): readonly VariableLayout[] | undefined {
  const existing = variableLayouts.get(nodes);
  if (existing || !nativeVariableDefinitions(nodes)) return existing;
  const layout = nodes.map(node => {
    const wrappers: VariableLayout['wrappers'][number][] = [];
    let type = node.type;
    while (type.kind !== 'NamedType') {
      wrappers.push(type.kind);
      type = type.type;
    }
    return { name: node.variable.name.value, typeName: type.name.value, wrappers: wrappers.reverse() };
  });
  variableLayouts.set(nodes, layout);
  return layout;
}

function resolveVariableType(schema: GraphQLSchema, layout: VariableLayout): GraphQLType | undefined {
  let type: GraphQLType | undefined = schema.getType(layout.typeName);
  for (const wrapper of layout.wrappers) {
    if (!type) return undefined;
    type = wrapper === 'ListType' ? new GraphQLList(type)
      : type instanceof GraphQLNonNull ? undefined : new GraphQLNonNull(type);
  }
  return type;
}

// @ref LLP 0011#variable-and-argument-adaptation
export function variableMetadata(
  schema: GraphQLSchema, nodes: readonly VariableDefinitionNode[], inputs: ObjMap | null | undefined, values: ObjMap,
  adaptation?: VariableInputs | null,
): VariableValues {
  const layout = variableLayout(nodes);
  const sources = Object.create(null) as Record<string, VariableValues['sources'][string]>;
  const coerced = Object.create(null) as Record<string, unknown>;
  let index = 0;
  for (const node of nodes) {
    const entry = layout?.[index++];
    const name = entry ? entry.name : node.variable.name.value;
    const type = entry ? resolveVariableType(schema, entry) : typeFromAST(schema, node.type);
    if (!isInputType(type)) continue;
    sources[name] = {
      signature: { name, type, default: node.defaultValue && { literal: node.defaultValue } },
      ...(inputs && Object.hasOwn(inputs, name) && { value: inputs[name] }),
    };
    if (Object.hasOwn(values, name)) coerced[name] = inputValue(type, values[name], adaptation);
  }
  return { sources, coerced };
}

type VariableResult =
  { readonly variableValues: VariableValues; readonly errors?: never } |
  { readonly variableValues?: never; readonly errors: readonly GraphQLError[] };

const variablePlans = new WeakMap<GraphQLSchema, WeakMap<readonly NativeVariable[], VariableCoercionPlan>>();

function variablePlan(schema: GraphQLSchema, nodes: readonly VariableDefinitionNode[]): VariableCoercionPlan {
  const owned = nativeVariableDefinitions(nodes);
  let plans = owned && variablePlans.get(schema);
  const existing = owned && plans?.get(owned);
  if (existing) return existing;

  const definitions = owned ?? nodes.map(node => toNativeNode(node) as NativeVariable);
  const scalars = scalarHooks(schema);
  const result = compileVariableCoercion(toNativeSchema(schema), definitions, scalars.size ? { scalars } : undefined);
  if (owned && owned.every(definition => {
    let type = definition.type;
    while (type.kind !== NativeKind.NamedType) type = type.type;
    return specifiedScalars.has(type.name);
  })) {
    if (!plans) variablePlans.set(schema, plans = new WeakMap());
    plans.set(owned, result);
  }
  return result;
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
  for (const argument of definition.args as readonly GraphQLArgument[]) {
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
