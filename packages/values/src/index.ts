import {
  Kind,
  type Argument,
  type InputValueDefinition,
  type ScalarType,
  type TypeRef,
  type Value,
  type VariableDefinition,
} from '@gqqql/ast';
import { schemaForUse, type Enum, type Schema } from '@gqqql/schema/internal';
import {
  compileArgumentCoercion as compileArguments,
  createInputCompiler,
  type ArgumentCoercionPlan,
} from './input';
import {
  atInput,
  EMPTY_VALUES,
  failure,
  finishInput,
  map,
  own,
  success,
  type CoercionResult,
  type ValueMap,
} from './result';
import { resolveEnumValues, leafEnumMapping } from './enums';
import { scalarResult, type CoercionOptions } from './scalars';

export type { CoercionFailure, CoercionResult, ErrorRecord, ValueMap } from './result';
export { compileEnumValues, type CompiledEnumValues, type EnumValues } from './enums';
export { EMPTY_VALUES } from './result';
export type { CoercionOptions, ScalarHooks } from './scalars';

/** Converts runtime values and GraphQL literals to a given input type. */
export interface InputCoercionPlan {
  coerceInput(value: unknown): CoercionResult;
  coerceLiteral(value: Value, variables?: ValueMap): CoercionResult;
}

/** Coerces supplied variables and applies defaults from their definitions. */
export interface VariableCoercionPlan {
  coerce(variables?: ValueMap): CoercionResult<ValueMap>;
}

export type { ArgumentCoercionPlan } from './input';

/** Converts a resolver result to a scalar or enum output value. */
export interface LeafResultCoercionPlan {
  coerce(value: unknown): CoercionResult;
}

function inputOptions(schema: Schema, options: CoercionOptions) {
  return { scalars: options.scalars, enums: resolveEnumValues(schema, options.enumValues) };
}

/** Builds a plan for converting runtime values and literals to a schema input type. */
export function compileInputCoercion(
  schema: Schema,
  type: TypeRef,
  options: CoercionOptions = {},
): InputCoercionPlan {
  schema = schemaForUse(schema);
  const coerce = createInputCompiler(schema, inputOptions(schema, options)).compileType(type);
  return {
    coerceInput: value => coerce(value),
    coerceLiteral: (value, variables = EMPTY_VALUES) => coerce(value, variables),
  };
}

// @ref LLP 0009#field-plans
/** Compiles variable definitions and defaults into a plan for request variables. */
export function compileVariableCoercion(
  schema: Schema,
  definitions: readonly VariableDefinition[],
  options: CoercionOptions = {},
): VariableCoercionPlan {
  schema = schemaForUse(schema);
  const inputs = inputOptions(schema, options);
  if (!definitions.length) return { coerce: () => success(EMPTY_VALUES) };

  const compiler = createInputCompiler(schema, inputs);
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
      return success(finishInput(values));
    },
  };
}

/** Matches argument nodes to their definitions and builds a plan for binding variables. */
export function compileArgumentCoercion(
  schema: Schema,
  definitions: readonly (InputValueDefinition | VariableDefinition)[],
  args: readonly Argument[],
  options: CoercionOptions = {},
): ArgumentCoercionPlan {
  schema = schemaForUse(schema);
  return compileArguments(schema, definitions, args, inputOptions(schema, options));
}

/** Builds a plan for converting resolver results to scalar or enum values. */
export function compileLeafResultCoercion(
  type: Enum | ScalarType,
  options: CoercionOptions = {},
): LeafResultCoercionPlan {
  const name = type.name;
  const mapping = leafEnumMapping(type, options.enumValues);
  if (type.kind === Kind.EnumType) {
    const output = mapping?.output ?? type.valueMap;
    return {
      coerce(value) {
        const member = typeof value === 'string' ? output.get(value) : undefined;
        return member
          ? success(member.name)
          : failure(`Expected a result enum value of type "${name}".`);
      },
    };
  }
  const hooks = options.scalars?.get(name);
  return { coerce: value => scalarResult(name, hooks, value) };
}
