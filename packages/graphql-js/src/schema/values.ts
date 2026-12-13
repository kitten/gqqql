import { nullValue } from '@gqqql/ast/internal';
import { Kind, type ConstValue } from '@gqqql/ast';
import { fromNativeNode, toNativeNode } from '../language/index';
import { listLiteral, untypedLiteral } from './untyped';
import {
  isEnumType, isInputObjectType, isListType, isNonNullType, isScalarType, type GraphQLInputType,
} from './types';

export function literalValue(value: unknown, type: GraphQLInputType): ConstValue | undefined {
  if (isNonNullType(type)) return value == null ? undefined : literalValue(value, type.ofType);
  if (value === null) return nullValue;
  if (value === undefined) return undefined;
  if (isListType(type)) {
    if (!Array.isArray(value)) return literalValue(value, type.ofType);
    return listLiteral(value, item => literalValue(item, type.ofType));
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
  return untypedLiteral(value);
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
