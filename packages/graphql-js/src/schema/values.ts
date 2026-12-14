import { falseValue, nullValue, trueValue } from '@gqqql/ast/internal';
import { Kind, type ConstValue, type Value } from '@gqqql/ast';
import { isConstant } from '@gqqql/values/internal';
import { fromNativeNode, toNativeNode, type ConstValueNode, type ValueNode } from '../language/index';
import {
  isEnumType, isInputObjectType, isListType, isNonNullType, isScalarType, type GraphQLInputType,
} from './types';

function read(value: Value, variables?: Record<string, unknown> | null): unknown {
  switch (value.kind) {
    case Kind.Variable: return variables && Object.hasOwn(variables, value.name) ? variables[value.name] : undefined;
    case Kind.Int:
    case Kind.Float: return Number(value.value);
    case Kind.Null: return null;
    case Kind.List: return value.items.map(item => read(item, variables));
    case Kind.Object: return Object.assign(Object.create(null), Object.fromEntries(
      value.fields.map(field => [field.name, read(field.value, variables)]),
    ));
    default: return value.value;
  }
}

export function untypedValue(node: ValueNode, variables?: Record<string, unknown> | null): unknown {
  return read(toNativeNode(node), variables);
}

export function literalValue(value: unknown, type?: GraphQLInputType): ConstValue | undefined {
  if (isNonNullType(type)) return value == null ? undefined : literalValue(value, type.ofType);
  if (value === null) return nullValue;
  if (value === undefined) return undefined;
  if (type && isListType(type)) {
    if (!Array.isArray(value)) return literalValue(value, type.ofType);
    return listLiteral(value, type.ofType);
  }
  if (isInputObjectType(type)) {
    if (typeof value !== 'object' || Array.isArray(value)) return undefined;
    const fields: { kind: typeof Kind.ObjectField; name: string; value: ConstValue }[] = [];
    for (const field of Object.values(type.getFields())) {
      if (!Object.hasOwn(value, field.name)) continue;
      const item = literalValue((value as Record<string, unknown>)[field.name], field.type);
      if (item === undefined) return undefined;
      fields.push({ kind: Kind.ObjectField, name: field.name, value: item });
    }
    return { kind: Kind.Object, fields };
  }
  if (isEnumType(type)) return { kind: Kind.Enum, value: type.coerceOutputValue(value) };
  if (isScalarType(type)) {
    if (type.valueToLiteral) {
      const node = type.valueToLiteral(value);
      return node && toNativeNode(node);
    }
    value = type.coerceOutputValue(value);
  }
  switch (typeof value) {
    case 'boolean': return value ? trueValue : falseValue;
    case 'number':
      if (Number.isFinite(value)) {
        const source = String(value);
        return { kind: /^-?\d+$/.test(source) ? Kind.Int : Kind.Float, value: source };
      }
      return undefined;
    case 'bigint': return { kind: Kind.Int, value: String(value) };
    case 'string': return { kind: Kind.String, value, block: false };
    case 'object': {
      if (!value) return nullValue;
      if (Array.isArray(value)) return listLiteral(value);
      const fields: { kind: typeof Kind.ObjectField; name: string; value: ConstValue }[] = [];
      for (const [name, entry] of Object.entries(value)) {
        if (entry === undefined) continue;
        const item = literalValue(entry);
        if (item === undefined) return undefined;
        fields.push({ kind: Kind.ObjectField, name, value: item });
      }
      return { kind: Kind.Object, fields };
    }
    default: return undefined;
  }
}

function listLiteral(values: readonly unknown[], type?: GraphQLInputType): ConstValue | undefined {
  const items: ConstValue[] = [];
  for (const value of values) {
    const item = literalValue(value, type);
    if (item === undefined) return undefined;
    items.push(item);
  }
  return { kind: Kind.List, items };
}

export function replaceVariables(node: Value, variables?: Record<string, unknown> | null): ConstValueNode | undefined {
  function replace(value: Value): ConstValue | undefined {
    switch (value.kind) {
      case Kind.Variable: return literalValue(read(value, variables));
      case Kind.List: {
        const items: ConstValue[] = [];
        for (const item of value.items) {
          const replaced = replace(item);
          items.push(replaced ?? nullValue);
        }
        return { ...value, items };
      }
      case Kind.Object: return { ...value, fields: value.fields.flatMap(field => {
        const replaced = replace(field.value);
        return replaced === undefined ? [] : [{ ...field, value: replaced }];
      }) };
      default: return value;
    }
  }
  const result = isConstant(node) ? node : replace(node);
  return result && fromNativeNode(result);
}

export function readLiteral(type: GraphQLInputType, value: ConstValue): unknown {
  if (isNonNullType(type)) return value.kind === Kind.Null ? undefined : readLiteral(type.ofType, value);
  if (value.kind === Kind.Null) return null;
  if (isListType(type)) return value.kind === Kind.List
    ? value.items.map(item => readLiteral(type.ofType, item)) : [readLiteral(type.ofType, value)];
  if (isInputObjectType(type)) {
    if (value.kind !== Kind.Object) return undefined;
    const byName = new Map(value.fields.map(field => [field.name, field.value]));
    const result: Record<string, unknown> = Object.create(null);
    for (const field of Object.values(type.getFields())) {
      const supplied = byName.get(field.name);
      const data = supplied ? readLiteral(field.type, supplied) : field.defaultValue;
      if (data !== undefined) result[field.name] = data;
    }
    return result;
  }
  const node = fromNativeNode(value);
  return type.coerceInputLiteral ? type.coerceInputLiteral(node) : type.parseLiteral(node);
}
