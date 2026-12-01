import { Kind } from '@gqqql/ast';
import type { ScalarHooks } from '@gqqql/values';
import { fromNativeNode } from '../language/index';
import { specifiedScalars } from './builtins';
import { toNativeSchema, type GraphQLSchema } from './schema';
import { isScalarType } from './types';
import { replaceVariables } from './values';

const hooksBySchema = new WeakMap<GraphQLSchema, ReadonlyMap<string, ScalarHooks>>();
export const validatedLiteralHooks = Symbol('validated literal hooks');
export const literalValidation = Symbol('literal validation');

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
        const node = fromNativeNode(literal);
        if (!type.coerceInputLiteral) return type.parseLiteral(node, variables);
        const constant = replaceVariables(node, variables);
        return constant === undefined ? undefined : type.coerceInputLiteral(constant);
      },
      coerceConstant(literal) {
        const node = fromNativeNode(literal);
        if (!type.coerceInputLiteral) return type.parseLiteral(node, undefined);
        const constant = replaceVariables(node);
        return constant === undefined ? undefined : type.coerceInputLiteral(constant);
      },
    });
  }
  hooksBySchema.set(schema, result);
  return result;
}
