import { nullValue } from '@gqqql/ast/internal';
import { Kind, type ConstValue } from '@gqqql/ast';
import { fromNativeNode, toNativeNode } from '../language/index';
import { foldLists } from '../language/lists';
import { untypedLiteral } from './untyped';
import {
  isEnumType,
  isInputObjectType,
  isListType,
  isNonNullType,
  type GraphQLInputType,
  type GraphQLNamedInputType,
} from './types';

export function inputLiteral<T>(
  value: unknown,
  type: GraphQLInputType,
  nullNode: () => T,
  invalid: T | undefined,
  named: (value: NonNullable<unknown>, type: GraphQLNamedInputType) => T | undefined,
  list: (items: T[]) => T,
): T | undefined {
  return foldLists<unknown, GraphQLInputType, T>(
    value,
    type,
    (input, type) => {
      if (input == null) {
        if (input === null && !isNonNullType(type)) return { value: nullNode() };
        return invalid === undefined ? undefined : { value: invalid };
      }
      while (isNonNullType(type) || isListType(type)) {
        if (isListType(type) && Array.isArray(input)) return { items: input, context: type.ofType };
        type = type.ofType;
      }
      const value = named(input, type) ?? invalid;
      return value === undefined ? undefined : { value };
    },
    list,
  );
}

export function literalValue(value: unknown, type: GraphQLInputType): ConstValue | undefined {
  return inputLiteral<ConstValue>(
    value,
    type,
    () => nullValue,
    undefined,
    namedLiteral,
    items => ({ kind: Kind.List, items }),
  );
}

function namedLiteral(
  value: NonNullable<unknown>,
  type: GraphQLNamedInputType,
): ConstValue | undefined {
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
  if (type.valueToLiteral) {
    const node = type.valueToLiteral(value);
    return node && toNativeNode(node);
  }
  return untypedLiteral(type.coerceOutputValue(value));
}

export function readLiteral(type: GraphQLInputType, value: ConstValue): unknown {
  return foldLists<ConstValue, GraphQLInputType, unknown>(
    value,
    type,
    (node, type) => {
      if (node.kind === Kind.Null) return { value: isNonNullType(type) ? undefined : null };
      if (isNonNullType(type)) type = type.ofType;
      if (isListType(type)) {
        return { items: node.kind === Kind.List ? node.items : [node], context: type.ofType };
      }
      return { value: readNamed(type, node) };
    },
    items => items,
  );
}

function readNamed(type: GraphQLNamedInputType, value: ConstValue): unknown {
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
