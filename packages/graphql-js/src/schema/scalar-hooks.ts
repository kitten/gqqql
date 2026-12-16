import { Kind } from '@gqqql/ast';
import type { ScalarHooks } from '@gqqql/values/internal';
import { fromNativeNode } from '../language/index';
import { specifiedScalars } from './builtins';
import { toNativeSchema, type GraphQLSchema } from './schema';
import { isScalarType } from './types';
import { replaceVariables } from './untyped';

const hooksBySchema = new WeakMap<GraphQLSchema, ReadonlyMap<string, ScalarHooks>>();

/** Adapts the schema's custom scalars to native coercion hooks keyed by name. */
export function scalarHooks(schema: GraphQLSchema): ReadonlyMap<string, ScalarHooks> {
  const existing = hooksBySchema.get(schema);
  if (existing) return existing;

  const result = new Map<string, ScalarHooks>();
  for (const record of toNativeSchema(schema).types.values()) {
    if (record.kind !== Kind.ScalarType || specifiedScalars.has(record.name)) continue;
    const type = schema.getType(record.name);
    if (!isScalarType(type)) continue;
    result.set(type.name, {
      coerceInput: value => type.coerceInputValue(value),
      coerceResult: value => type.coerceOutputValue(value),
      coerceLiteral(literal, variables) {
        if (!type.coerceInputLiteral) return type.parseLiteral(fromNativeNode(literal), variables);
        const constant = replaceVariables(literal, variables);
        return constant === undefined ? undefined : type.coerceInputLiteral(constant);
      },
      coerceConstant(literal) {
        const node = fromNativeNode(literal);
        if (!type.coerceInputLiteral) return type.parseLiteral(node, undefined);
        return type.coerceInputLiteral(node);
      },
    });
  }

  hooksBySchema.set(schema, result);
  return result;
}
