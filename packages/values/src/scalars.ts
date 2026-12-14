import { Kind, type ConstValue, type Value } from '@gqqql/ast';
import { EMPTY_VALUES, failure, success, type CoercionResult, type ValueMap } from './result';

export interface ScalarHooks {
  readonly coerceInput?: (value: unknown) => unknown;
  readonly coerceLiteral?: (literal: Value, variables: ValueMap) => unknown;
  /** @internal */
  readonly coerceConstant?: (literal: ConstValue) => unknown;
  readonly coerceResult?: (value: unknown) => unknown;
}

export interface CoercionOptions {
  readonly scalars?: ReadonlyMap<string, ScalarHooks>;
}

export function hasVariable(value: Value): boolean {
  switch (value.kind) {
    case Kind.Variable: return true;
    case Kind.List: return value.items.some(hasVariable);
    case Kind.Object: return value.fields.some(field => hasVariable(field.value));
    default: return false;
  }
}

/** @internal */
export function prepareLiteralCoercion(hooks: ReadonlyMap<string, ScalarHooks>) {
  const checked = new WeakMap<Value, Map<string, CoercionResult>>();
  let prepared: Map<string, ScalarHooks> | undefined;
  return {
    get scalars(): ReadonlyMap<string, ScalarHooks> { return prepared ?? hooks; },
    check(name: string, literal: Value): CoercionResult | undefined {
      const scalar = hooks.get(name);
      if (!scalar?.coerceLiteral || hasVariable(literal)) return undefined;
      let results = checked.get(literal);
      if (!results) checked.set(literal, results = new Map());
      const prior = results.get(name);
      if (prior) return prior;
      const result = scalar.coerceConstant
        ? hookResult(name, () => scalar.coerceConstant!(literal as ConstValue))
        : scalarInput(name, scalar, literal, EMPTY_VALUES);
      results.set(name, result);
      if (result.ok) {
        prepared ??= new Map(hooks);
        if (prepared.get(name) === scalar) {
          prepared.set(name, {
            ...scalar,
            coerceLiteral(value, variables) {
              const result = checked.get(value)?.get(name);
              return result?.ok ? result.value : scalar.coerceLiteral!(value, variables);
            },
          });
        }
      }
      return result;
    },
  };
}

export const isInt = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= -2147483648 && value <= 2147483647;
export const isFloat = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

export function isString(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  for (let index = 0; index < value.length; index++) {
    const first = value.charCodeAt(index);
    if (first < 0xd800 || first > 0xdfff) continue;
    const second = value.charCodeAt(++index);
    if (!(first <= 0xdbff && second >= 0xdc00 && second <= 0xdfff)) return false;
  }
  return true;
}

const isWellFormed = (String.prototype as { isWellFormed?: (this: string) => boolean }).isWellFormed;
const isResultString = typeof isWellFormed === 'function'
  ? (value: unknown): value is string => typeof value === 'string' && isWellFormed.call(value)
  : isString;

export function integerID(value: unknown): string | undefined {
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'number' && Number.isInteger(value)) {
    return Math.abs(value) < 1e21 ? String(value) : BigInt(value).toString();
  }
}

function hookResult(name: string, coerce: () => unknown): CoercionResult {
  try {
    const value = coerce();
    if (value !== undefined) return success(value);
    return failure(`Scalar "${name}" rejected the value.`);
  } catch (cause) {
    return { ok: false, error: { message: `Scalar "${name}" rejected the value.`, cause } };
  }
}

export function scalarInput(
  name: string, hooks: ScalarHooks | undefined, raw: unknown, variables: ValueMap | undefined,
): CoercionResult {
  const literal = variables === undefined ? undefined : raw as Value;
  switch (name) {
    case 'Int': {
      const value = literal ? (literal.kind === Kind.Int ? Number(literal.value) : undefined) : raw;
      if (isInt(value)) return success(value);
      break;
    }
    case 'Float': {
      const value = literal
        ? (literal.kind === Kind.Int || literal.kind === Kind.Float ? Number(literal.value) : undefined)
        : raw;
      if (isFloat(value)) return success(value);
      break;
    }
    case 'String': {
      const value = literal ? (literal.kind === Kind.String ? literal.value : undefined) : raw;
      if (isString(value)) return success(value);
      break;
    }
    case 'Boolean': {
      const value = literal ? (literal.kind === Kind.Boolean ? literal.value : undefined) : raw;
      if (typeof value === 'boolean') return success(value);
      break;
    }
    case 'ID':
      if (literal?.kind === Kind.Int) return success(literal.value === '-0' ? '0' : literal.value);
      if (literal?.kind === Kind.String && isString(literal.value)) return success(literal.value);
      if (!literal && isString(raw)) return success(raw);
      if (!literal) {
        const id = integerID(raw);
        if (id !== undefined) return success(id);
      }
      break;
    default:
      if (literal && hooks?.coerceLiteral) return hookResult(name, () => hooks.coerceLiteral!(literal, variables!));
      if (!literal && hooks?.coerceInput) return hookResult(name, () => hooks.coerceInput!(raw));
      return failure(`Scalar "${name}" has no ${literal ? 'literal' : 'input'} coercion hook.`);
  }
  return failure(`Expected an input value of type "${name}".`);
}

function invalidResult(name: string): string {
  return `Expected a result value of type "${name}".`;
}

function stringOrIntegerID(value: unknown): string | undefined {
  return isResultString(value) ? value : integerID(value);
}

function canonicalIDResult(value: unknown): string {
  const id = stringOrIntegerID(value);
  if (id !== undefined) return id;
  throw { message: invalidResult('ID') };
}

function canonicalStringResult(value: unknown): string {
  if (isResultString(value)) return value;
  throw { message: invalidResult('String') };
}

function canonicalIntResult(value: unknown): number {
  if (isInt(value)) return value;
  throw { message: invalidResult('Int') };
}

function canonicalBooleanResult(value: unknown): boolean {
  if (typeof value === 'boolean') return value;
  throw { message: invalidResult('Boolean') };
}

/** @internal */
export const builtinPropertyResultCoercers = Object.freeze({
  canonicalBooleanResult, canonicalIDResult, canonicalIntResult, canonicalStringResult,
});

export function scalarResult(name: string, hooks: ScalarHooks | undefined, raw: unknown): CoercionResult {
  switch (name) {
    case 'Int':
      if (isInt(raw)) return success(raw);
      break;
    case 'Float':
      if (isFloat(raw)) return success(raw);
      break;
    case 'String':
      if (isResultString(raw)) return success(raw);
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
        const result = hookResult(name, () => hooks.coerceResult!(raw));
        if (!result.ok || result.value !== null) return result;
        break;
      }
      return failure(`Scalar "${name}" has no result coercion hook.`);
  }
  return failure(invalidResult(name));
}
