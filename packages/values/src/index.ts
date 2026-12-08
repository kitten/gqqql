import { Kind, type Argument, type InputValueDefinition, type ScalarType, type TypeRef, type Value, type VariableDefinition } from '@gqqql/ast';
import type { Enum, Schema } from '@gqqql/schema';
import { bindValues, coerceVariableArguments, coerceVariablesDirect, compileVariableArguments, createInputCompiler, once } from './input';
import { atInput, EMPTY_VALUES, failure, map, own, success, type CoercionResult, type ValueMap } from './result';
import { hasVariable, scalarResult, type CoercionOptions } from './scalars';

export type { CoercionFailure, CoercionResult, ErrorRecord, ValueMap } from './result';
export { EMPTY_VALUES } from './result';
export type { CoercionOptions, ScalarHooks } from './scalars';
/** @internal */
export { coerceVariablesDirect as coerceVariables };
/** @internal */
export { builtinPropertyResultCoercers, prepareLiteralCoercion } from './scalars';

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

export function compileArgumentCoercion(
  schema: Schema, definitions: readonly (InputValueDefinition | VariableDefinition)[], args: readonly Argument[],
  options: CoercionOptions = {},
): ArgumentCoercionPlan {
  if (!definitions.length) return { coerce: () => success(EMPTY_VALUES) };
  const supplied = new Map(args.map(argument => [argument.name, argument.value]));
  const compiler = createInputCompiler(schema, options);
  let dynamic = false;
  const slots = definitions.map(definition => {
    const literal = supplied.get(definition.name);
    const bound = compiler.bindSlot(definition, literal);
    if (literal !== undefined && hasVariable(literal)) {
      dynamic = true;
      return [definition.name, bound] as const;
    }
    return [definition.name, typeof bound === 'function' ? once(() => bound(EMPTY_VALUES)) : bound] as const;
  });
  const bound = bindValues(slots);
  if (typeof bound !== 'function') return { coerce: () => bound };
  return { coerce: dynamic ? (variables = EMPTY_VALUES) => bound(variables) : once(() => bound(EMPTY_VALUES)) };
}

Object.defineProperty(compileArgumentCoercion, Symbol.for('gqqql.values.variableArguments'), {
  value: Object.freeze({ compile: compileVariableArguments, coerce: coerceVariableArguments }),
});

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
