import { Kind, type ConstValue, type ObjectField, type Value } from '@gqqql/ast';
import { wrapErrorPreservingDisclosure } from '@gqqql/errors/internal';
import type { CompiledEnumValues, EnumValues } from './enums';
import { EMPTY_VALUES, failure, success, type CoercionResult, type ValueMap } from './result';

/** Custom conversions for scalar inputs, literals and results. */
export interface ScalarHooks {
  readonly coerceInput?: (value: unknown) => unknown;
  readonly coerceLiteral?: (literal: Value, variables: ValueMap) => unknown;
  readonly coerceResult?: (value: unknown) => unknown;
}

export interface InternalScalarHooks extends ScalarHooks {
  readonly coerceConstant?: (literal: ConstValue) => unknown;
}

/** Custom scalar hooks and public-to-internal enum string maps indexed by type name. */
export interface CoercionOptions {
  readonly scalars?: ReadonlyMap<string, ScalarHooks>;
  readonly enumValues?: EnumValues | CompiledEnumValues;
}

export function isConstant(value: Value): value is ConstValue {
  const stack: { items: readonly (Value | ObjectField)[]; index: number }[] = [];
  for (;;) {
    if (value.kind === Kind.Variable) return false;
    if (value.kind === Kind.List || value.kind === Kind.Object) {
      stack.push({ items: value.kind === Kind.List ? value.items : value.fields, index: 0 });
    }
    while (stack.length) {
      const frame = stack[stack.length - 1];
      if (frame.index < frame.items.length) {
        const item = frame.items[frame.index++];
        value = item.kind === Kind.ObjectField ? item.value : item;
        break;
      }
      stack.pop();
    }
    if (!stack.length) return true;
  }
}

export function checkLiteral(
  name: string,
  scalar: InternalScalarHooks | undefined,
  literal: Value,
) {
  if (!scalar?.coerceLiteral || !isConstant(literal)) return;
  if (!scalar.coerceConstant) return scalarInput(name, scalar, literal, EMPTY_VALUES);
  try {
    return hookResult(name, scalar.coerceConstant(literal));
  } catch (cause) {
    return hookFailure(name, cause);
  }
}

const isInt = (value: unknown): value is number =>
  typeof value === 'number' &&
  Number.isInteger(value) &&
  value >= -2147483648 &&
  value <= 2147483647;
const isFloat = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

function scanString(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  for (let index = 0; index < value.length; index++) {
    const first = value.charCodeAt(index);
    if (first < 0xd800 || first > 0xdfff) continue;
    const second = value.charCodeAt(++index);
    if (!(first <= 0xdbff && second >= 0xdc00 && second <= 0xdfff)) return false;
  }
  return true;
}

const isWellFormed = (String.prototype as { isWellFormed?: (this: string) => boolean })
  .isWellFormed;
const isString =
  typeof isWellFormed === 'function'
    ? (value: unknown): value is string => typeof value === 'string' && isWellFormed.call(value)
    : scanString;

function integerID(value: unknown): string | undefined {
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'number' && Number.isInteger(value)) {
    return Math.abs(value) < 1e21 ? String(value) : BigInt(value).toString();
  }
}

function hookResult(name: string, value: unknown): CoercionResult {
  return value === undefined ? failure(`Scalar "${name}" rejected the value.`) : success(value);
}

function hookFailure(name: string, cause: unknown): CoercionResult {
  return { ok: false, error: { message: `Scalar "${name}" rejected the value.`, cause } };
}

export function isBuiltin(name: string): boolean {
  return (
    name === 'Int' || name === 'String' || name === 'Boolean' || name === 'Float' || name === 'ID'
  );
}

export function builtinInput(
  name: string,
  raw: unknown,
  literal?: Value,
): string | number | boolean | undefined {
  switch (name) {
    case 'Int': {
      const value = literal ? (literal.kind === Kind.Int ? Number(literal.value) : undefined) : raw;
      if (isInt(value)) return value;
      break;
    }
    case 'Float': {
      const value = literal
        ? literal.kind === Kind.Int || literal.kind === Kind.Float
          ? Number(literal.value)
          : undefined
        : raw;
      if (isFloat(value)) return value;
      break;
    }
    case 'String': {
      const value = literal ? (literal.kind === Kind.String ? literal.value : undefined) : raw;
      if (isString(value)) return value;
      break;
    }
    case 'Boolean': {
      const value = literal ? (literal.kind === Kind.Boolean ? literal.value : undefined) : raw;
      if (typeof value === 'boolean') return value;
      break;
    }
    case 'ID':
      if (literal?.kind === Kind.Int) return literal.value === '-0' ? '0' : literal.value;
      if (literal?.kind === Kind.String && isString(literal.value)) return literal.value;
      if (!literal && isString(raw)) return raw;
      if (!literal) return integerID(raw);
      break;
  }
}

export function scalarInput(
  name: string,
  hooks: ScalarHooks | undefined,
  raw: unknown,
  variables: ValueMap | undefined,
): CoercionResult {
  const literal = variables === undefined ? undefined : (raw as Value);
  if (!isBuiltin(name)) {
    if (!hooks || !(literal ? hooks.coerceLiteral : hooks.coerceInput)) {
      return failure(`Scalar "${name}" has no ${literal ? 'literal' : 'input'} coercion hook.`);
    }
    try {
      return hookResult(
        name,
        literal ? hooks.coerceLiteral!(literal, variables!) : hooks.coerceInput!(raw),
      );
    } catch (cause) {
      return hookFailure(name, cause);
    }
  }
  const value = builtinInput(name, raw, literal);
  if (value !== undefined) return success(value);
  return failure(`Expected an input value of type "${name}".`);
}

function invalidResult(name: string): string {
  return `Expected a result value of type "${name}".`;
}

function stringOrIntegerID(value: unknown): string | undefined {
  return isString(value) ? value : integerID(value);
}

function canonicalIDResult(value: unknown): string {
  const id = stringOrIntegerID(value);
  if (id !== undefined) return id;
  throw { message: invalidResult('ID') };
}

function canonicalStringResult(value: unknown): string {
  if (isString(value)) return value;
  throw { message: invalidResult('String') };
}

function canonicalFloatResult(value: unknown): number {
  if (isFloat(value)) return value;
  throw { message: invalidResult('Float') };
}

function canonicalIntResult(value: unknown): number {
  if (isInt(value)) return value;
  throw { message: invalidResult('Int') };
}

function canonicalBooleanResult(value: unknown): boolean {
  if (typeof value === 'boolean') return value;
  throw { message: invalidResult('Boolean') };
}

export const builtinPropertyResultCoercers = {
  canonicalBooleanResult,
  canonicalFloatResult,
  canonicalIDResult,
  canonicalIntResult,
  canonicalStringResult,
} as const;

export function directScalarResult(
  name: string,
  hooks: ScalarHooks | undefined,
): (raw: unknown) => unknown {
  const coerce = hooks?.coerceResult;
  if (!coerce) {
    return () => {
      throw { message: `Scalar "${name}" has no result coercion hook.` };
    };
  }
  return raw => {
    let value: unknown;
    try {
      value = coerce(raw);
    } catch (cause) {
      throw wrapErrorPreservingDisclosure(`Scalar "${name}" rejected the value.`, cause);
    }
    if (value === null) throw { message: invalidResult(name) };
    if (value === undefined) throw { message: `Scalar "${name}" rejected the value.` };
    return value;
  };
}

export function scalarResult(
  name: string,
  hooks: ScalarHooks | undefined,
  raw: unknown,
): CoercionResult {
  switch (name) {
    case 'Int':
      if (isInt(raw)) return success(raw);
      break;
    case 'Float':
      if (isFloat(raw)) return success(raw);
      break;
    case 'String':
      if (isString(raw)) return success(raw);
      break;
    case 'Boolean':
      if (typeof raw === 'boolean') return success(raw);
      break;
    case 'ID': {
      const id = stringOrIntegerID(raw);
      if (id !== undefined) return success(id);
      break;
    }
    default:
      if (hooks?.coerceResult) {
        try {
          const value = hooks.coerceResult(raw);
          if (value !== null) return hookResult(name, value);
          break;
        } catch (cause) {
          return hookFailure(name, cause);
        }
      }
      return failure(`Scalar "${name}" has no result coercion hook.`);
  }
  return failure(invalidResult(name));
}
