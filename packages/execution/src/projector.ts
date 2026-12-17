// @ref LLP 0009#projector-module
import type { Enum } from '@gqqql/schema/internal';
import { builtinPropertyResultCoercers } from '@gqqql/values/internal';
import { isFieldFailure, isLazy, pending, quiet } from './resolver-values';

export const enum OutputKind {
  List,
  Object,
  Boolean,
  Float,
  ID,
  Int,
  String,
  Enum,
  Typename,
}

export type Output =
  | { readonly kind: OutputKind.Typename; readonly required: true; readonly value: string }
  | {
      readonly kind: OutputKind.List;
      readonly required: boolean;
      readonly item: Output;
      readonly chargeItems: boolean;
    }
  | {
      readonly kind: OutputKind.Object;
      readonly required: boolean;
      readonly fields: readonly Instruction[];
      readonly charge: number;
    }
  | {
      readonly kind: OutputKind.Enum;
      readonly required: boolean;
      readonly values: Enum['valueMap'];
    }
  | {
      readonly kind:
        | OutputKind.Boolean
        | OutputKind.Float
        | OutputKind.ID
        | OutputKind.Int
        | OutputKind.String;
      readonly required: boolean;
    };

export interface Instruction {
  readonly name: string;
  readonly key: string;
  readonly output: Output;
}

const {
  canonicalBooleanResult,
  canonicalFloatResult,
  canonicalIDResult,
  canonicalIntResult,
  canonicalStringResult,
} = builtinPropertyResultCoercers;

export const bail = Symbol('depth completion fallback');
const arrayIterator = Array.prototype[Symbol.iterator];
const arrayIteratorPrototype = Object.getPrototypeOf(arrayIterator.call([]));
const arrayIteratorNext = arrayIteratorPrototype.next;

export function canProjectArrays(): boolean {
  return arrayIteratorPrototype.next === arrayIteratorNext && !('return' in arrayIteratorPrototype);
}

const emptyResponse = {};

export interface ProjectionBudget {
  total: number;
  ordinary: number;
}

export function project(
  output: Output,
  value: unknown,
  returnedErrors: boolean,
  asyncLists: boolean,
  budget?: ProjectionBudget,
): unknown {
  if (value == null) return output.required ? bail : null;
  const kind = output.kind;
  if (typeof value === 'object') {
    if (
      (kind !== OutputKind.List && kind !== OutputKind.Object) ||
      isFieldFailure(value) ||
      isLazy(value) ||
      pending(value) ||
      (returnedErrors && value instanceof Error)
    ) {
      quiet(value, 0);
      return bail;
    }
    if (kind === OutputKind.List) {
      if (
        !Array.isArray(value) ||
        (asyncLists &&
          typeof (value as Partial<AsyncIterable<unknown>>)[Symbol.asyncIterator] === 'function') ||
        !(Symbol.iterator in value) ||
        value[Symbol.iterator] !== arrayIterator
      ) {
        return bail;
      }

      const length = value.length;
      if (!Number.isSafeInteger(length) || length < 0) return bail;

      if (
        budget &&
        ((budget.total -= length) < 0 || (output.chargeItems && (budget.ordinary -= length) < 0))
      ) {
        return bail;
      }

      const results = new Array<unknown>(Math.min(length, 65536));
      for (let i = 0; i < length; i++) {
        const result = project(output.item, value[i], returnedErrors, asyncLists, budget);
        if (result === bail) return bail;
        results[i] = result;
      }

      return results;
    }
    if (
      budget &&
      ((budget.total -= output.fields.length) < 0 || (budget.ordinary -= output.charge) < 0)
    ) {
      return bail;
    }

    const data: Record<string, unknown> = { ...emptyResponse, __proto__: null };
    const source = value as Record<string, unknown>;
    const fields = output.fields;
    let index = 0;
    while (index < fields.length) {
      let field = fields[index++];
      if (field.output.kind === OutputKind.String) {
        const value = source[field.name];
        data[field.key] =
          value == null && !field.output.required ? null : canonicalStringResult(value);
      } else if (field.output.kind === OutputKind.Typename) {
        data[field.key] = field.output.value;
      } else if (!store(data, field, source[field.name], returnedErrors, asyncLists, budget)) {
        return bail;
      }
      if (index === fields.length) break;
      field = fields[index++];
      if (field.output.kind === OutputKind.String) {
        const value = source[field.name];
        data[field.key] =
          value == null && !field.output.required ? null : canonicalStringResult(value);
      } else if (field.output.kind === OutputKind.Typename) {
        data[field.key] = field.output.value;
      } else if (!store(data, field, source[field.name], returnedErrors, asyncLists, budget)) {
        return bail;
      }
      if (index === fields.length) break;
      field = fields[index++];
      if (field.output.kind === OutputKind.String) {
        const value = source[field.name];
        data[field.key] =
          value == null && !field.output.required ? null : canonicalStringResult(value);
      } else if (field.output.kind === OutputKind.Typename) {
        data[field.key] = field.output.value;
      } else if (!store(data, field, source[field.name], returnedErrors, asyncLists, budget)) {
        return bail;
      }
      if (index === fields.length) break;
      field = fields[index++];
      if (field.output.kind === OutputKind.String) {
        const value = source[field.name];
        data[field.key] =
          value == null && !field.output.required ? null : canonicalStringResult(value);
      } else if (field.output.kind === OutputKind.Typename) {
        data[field.key] = field.output.value;
      } else if (!store(data, field, source[field.name], returnedErrors, asyncLists, budget)) {
        return bail;
      }
      if (index === fields.length) break;
      field = fields[index++];
      if (field.output.kind === OutputKind.String) {
        const value = source[field.name];
        data[field.key] =
          value == null && !field.output.required ? null : canonicalStringResult(value);
      } else if (field.output.kind === OutputKind.Typename) {
        data[field.key] = field.output.value;
      } else if (!store(data, field, source[field.name], returnedErrors, asyncLists, budget)) {
        return bail;
      }
      if (index === fields.length) break;
      field = fields[index++];
      if (field.output.kind === OutputKind.String) {
        const value = source[field.name];
        data[field.key] =
          value == null && !field.output.required ? null : canonicalStringResult(value);
      } else if (field.output.kind === OutputKind.Typename) {
        data[field.key] = field.output.value;
      } else if (!store(data, field, source[field.name], returnedErrors, asyncLists, budget)) {
        return bail;
      }
      if (index === fields.length) break;
      field = fields[index++];
      if (field.output.kind === OutputKind.String) {
        const value = source[field.name];
        data[field.key] =
          value == null && !field.output.required ? null : canonicalStringResult(value);
      } else if (field.output.kind === OutputKind.Typename) {
        data[field.key] = field.output.value;
      } else if (!store(data, field, source[field.name], returnedErrors, asyncLists, budget)) {
        return bail;
      }
      if (index === fields.length) break;
      field = fields[index++];
      if (field.output.kind === OutputKind.String) {
        const value = source[field.name];
        data[field.key] =
          value == null && !field.output.required ? null : canonicalStringResult(value);
      } else if (field.output.kind === OutputKind.Typename) {
        data[field.key] = field.output.value;
      } else if (!store(data, field, source[field.name], returnedErrors, asyncLists, budget)) {
        return bail;
      }
    }

    return data;
  }
  if (typeof value === 'function') return bail;
  switch (kind) {
    case OutputKind.Boolean:
      return canonicalBooleanResult(value);
    case OutputKind.Float:
      return canonicalFloatResult(value);
    case OutputKind.ID:
      return canonicalIDResult(value);
    case OutputKind.Int:
      return canonicalIntResult(value);
    case OutputKind.String:
      return canonicalStringResult(value);
    case OutputKind.Enum:
      return typeof value === 'string' && output.values.has(value) ? value : bail;
    default:
      return bail;
  }
}

function store(
  data: Record<string, unknown>,
  field: Instruction,
  value: unknown,
  returnedErrors: boolean,
  asyncLists: boolean,
  budget: ProjectionBudget | undefined,
): boolean {
  const { key, output } = field;
  if (value == null) {
    if (output.required) return false;
    data[key] = null;
    return true;
  }
  switch (output.kind) {
    case OutputKind.List:
    case OutputKind.Object: {
      const result = project(output, value, returnedErrors, asyncLists, budget);
      if (result === bail) return false;
      data[key] = result;
      break;
    }
    case OutputKind.Boolean:
      data[key] = canonicalBooleanResult(value);
      break;
    case OutputKind.Float:
      data[key] = canonicalFloatResult(value);
      break;
    case OutputKind.ID:
      data[key] = canonicalIDResult(value);
      break;
    case OutputKind.Int:
      data[key] = canonicalIntResult(value);
      break;
    case OutputKind.Enum:
      if (typeof value !== 'string' || !output.values.has(value)) return false;
      data[key] = value;
      break;
  }
  return true;
}
