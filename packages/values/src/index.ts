import { Kind, type Argument, type InputValueDefinition, type ScalarType, type TypeRef, type Value, type VariableDefinition } from '@gqqql/ast';
import type { Enum, Schema } from '@gqqql/schema';
import { createInputCompiler, once } from './input';
import { atInput, EMPTY_VALUES, failure, map, own, success, type CoercionResult, type ValueMap } from './result';
import { scalarResult, type CoercionOptions } from './scalars';

export type { CoercionFailure, CoercionResult, ErrorRecord, ValueMap } from './result';
export { EMPTY_VALUES } from './result';
export type { CoercionOptions, ScalarHooks } from './scalars';

export interface InputCoercionPlan {
  coerceInput(value: unknown): CoercionResult;
  coerceLiteral(value: Value, variables?: ValueMap): CoercionResult;
}

export interface VariableCoercionPlan {
  coerce(variables?: ValueMap): CoercionResult<ValueMap>;
}

export interface ArgumentCoercionPlan {
  coerce(variables?: ValueMap): CoercionResult<ValueMap>;
}

export interface LeafResultCoercionPlan {
  coerce(value: unknown): CoercionResult;
}

export function compileInputCoercion(
  schema: Schema, type: TypeRef, options: CoercionOptions = {},
): InputCoercionPlan {
  const coerce = createInputCompiler(schema, options).compileType(type);
  return {
    coerceInput: value => coerce(value),
    coerceLiteral: (value, variables = EMPTY_VALUES) => coerce(value, variables),
  };
}

// @ref LLP 0009#field-plans
export function compileVariableCoercion(
  schema: Schema, definitions: readonly VariableDefinition[], options: CoercionOptions = {},
): VariableCoercionPlan {
  if (!definitions.length) return { coerce: () => success(EMPTY_VALUES) };
  const compiler = createInputCompiler(schema, options);
  const slots = definitions.map(definition => ({
    name: definition.name,
    coerce: compiler.compileSlot(definition),
  }));
  return {
    coerce(variables = EMPTY_VALUES) {
      const values = map();
      for (const { name, coerce } of slots) {
        const result = coerce(own(variables, name));
        if (!result.ok) return atInput(result, name);
        if (result.value !== undefined) values[name] = result.value;
      }
      return success(Object.freeze(values));
    },
  };
}

function hasVariable(value: Value): boolean {
  switch (value.kind) {
    case Kind.Variable: return true;
    case Kind.List: return value.items.some(hasVariable);
    case Kind.Object: return value.fields.some(field => hasVariable(field.value));
    default: return false;
  }
}

export function compileArgumentCoercion(
  schema: Schema, definitions: readonly InputValueDefinition[], args: readonly Argument[],
  options: CoercionOptions = {},
): ArgumentCoercionPlan {
  if (!definitions.length) return { coerce: () => success(EMPTY_VALUES) };
  const supplied = new Map(args.map(argument => [argument.name, argument.value]));
  const compiler = createInputCompiler(schema, options);
  let dynamic = false;
  const slots = definitions.map(definition => {
    const name = definition.name;
    const value = supplied.get(name);
    const coerce = compiler.compileSlot(definition);
    if (value !== undefined && hasVariable(value)) {
      dynamic = true;
      return { name, evaluate: (variables: ValueMap) => coerce(value, variables) };
    }
    return { name, evaluate: once(() => coerce(value, EMPTY_VALUES)) };
  });

  function evaluate(variables = EMPTY_VALUES): CoercionResult<ValueMap> {
    const values = map();
    for (const { name, evaluate } of slots) {
      const result = evaluate(variables);
      if (!result.ok) return atInput(result, name);
      if (result.value !== undefined) values[name] = result.value;
    }
    return success(Object.freeze(values));
  }
  return { coerce: dynamic ? evaluate : once(evaluate) };
}

export function compileLeafResultCoercion(
  type: Enum | ScalarType,
  options: CoercionOptions = {},
): LeafResultCoercionPlan {
  const name = type.name;
  if (type.kind === Kind.EnumType) {
    return {
      coerce: value => typeof value === 'string' && type.valueMap.has(value)
        ? success(value)
        : failure(`Expected a result enum value of type "${name}".`),
    };
  }
  const hooks = options.scalars?.get(name);
  return { coerce: value => scalarResult(name, hooks, value) };
}
