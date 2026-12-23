// @ref LLP 0009#projector-module
import type { Enum } from '@gqqql/schema/internal';
import { builtinPropertyResultCoercers, type EnumMappings } from '@gqqql/values/internal';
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

// @ref LLP 0009#result-representation
export const wideResponseThreshold = 20;
const emptyResponse = {};

export function responseRecord(wide: boolean): Record<string, unknown> {
  return wide ? { __proto__: null } : { ...emptyResponse, __proto__: null };
}

export interface ProjectionBudget {
  total: number;
  ordinary: number;
}

export const enum ProjectionFlags {
  ReturnedErrors = 1,
  AsyncLists = 2,
}

function listDepth(output: Output): number {
  let depth = 0;
  for (let current: Output = output; current.kind === OutputKind.List; current = current.item) {
    depth++;
  }
  return depth;
}

function quietProjection(output: Output, value: unknown): void {
  quiet(value, output.kind === OutputKind.List ? listDepth(output) : 0);
}

export function project(
  output: Output,
  value: unknown,
  flags: number,
  budget?: ProjectionBudget,
  enums?: EnumMappings,
  nestedList?: boolean,
): unknown {
  if (value == null) return output.required ? bail : null;
  const kind = output.kind;
  if (typeof value === 'object') {
    try {
      if (
        (kind !== OutputKind.List && kind !== OutputKind.Object) ||
        isFieldFailure(value) ||
        isLazy(value) ||
        pending(value, 0) ||
        (flags & ProjectionFlags.ReturnedErrors && value instanceof Error)
      ) {
        if (!nestedList || kind !== OutputKind.List) quietProjection(output, value);
        else if (!Array.isArray(value)) quiet(value, 0);
        return bail;
      }
      if (kind === OutputKind.List) {
        if (
          !Array.isArray(value) ||
          (flags & ProjectionFlags.AsyncLists &&
            typeof (value as Partial<AsyncIterable<unknown>>)[Symbol.asyncIterator] ===
              'function') ||
          !(Symbol.iterator in value) ||
          value[Symbol.iterator] !== arrayIterator
        ) {
          if (!nestedList) quietProjection(output, value);
          return bail;
        }

        const length = value.length;
        if (!Number.isSafeInteger(length) || length < 0) {
          if (!nestedList) quietProjection(output, value);
          return bail;
        }

        if (
          budget &&
          ((budget.total -= length) < 0 || (output.chargeItems && (budget.ordinary -= length) < 0))
        ) {
          if (!nestedList) quietProjection(output, value);
          return bail;
        }

        const results = new Array<unknown>(Math.min(length, 65536));
        for (let i = 0; i < length; i++) {
          const result = project(output.item, value[i], flags, budget, enums, true);
          if (result === bail) {
            if (!nestedList) quietProjection(output, value);
            return bail;
          }
          results[i] = result;
        }

        return results;
      }
    } catch (cause) {
      if (!nestedList || kind !== OutputKind.List) quietProjection(output, value);
      throw cause;
    }
    if (
      budget &&
      ((budget.total -= output.fields.length) < 0 || (budget.ordinary -= output.charge) < 0)
    ) {
      return bail;
    }

    const fields = output.fields;
    const data = responseRecord(fields.length >= wideResponseThreshold);
    const source = value as Record<string, unknown>;
    let index = 0;
    while (index < fields.length) {
      let field = fields[index++];
      if (field.output.kind === OutputKind.String) {
        const value = source[field.name];
        if (typeof value === 'string') data[field.key] = canonicalStringResult(value);
        else if (value == null && !field.output.required) data[field.key] = null;
        else return bailValue(value);
      } else if (field.output.kind === OutputKind.Typename) {
        data[field.key] = field.output.value;
      } else if (!store(data, field, source[field.name], flags, budget, enums)) {
        return bail;
      }
      if (index === fields.length) break;
      field = fields[index++];
      if (field.output.kind === OutputKind.String) {
        const value = source[field.name];
        if (typeof value === 'string') data[field.key] = canonicalStringResult(value);
        else if (value == null && !field.output.required) data[field.key] = null;
        else return bailValue(value);
      } else if (field.output.kind === OutputKind.Typename) {
        data[field.key] = field.output.value;
      } else if (!store(data, field, source[field.name], flags, budget, enums)) {
        return bail;
      }
      if (index === fields.length) break;
      field = fields[index++];
      if (field.output.kind === OutputKind.String) {
        const value = source[field.name];
        if (typeof value === 'string') data[field.key] = canonicalStringResult(value);
        else if (value == null && !field.output.required) data[field.key] = null;
        else return bailValue(value);
      } else if (field.output.kind === OutputKind.Typename) {
        data[field.key] = field.output.value;
      } else if (!store(data, field, source[field.name], flags, budget, enums)) {
        return bail;
      }
      if (index === fields.length) break;
      field = fields[index++];
      if (field.output.kind === OutputKind.String) {
        const value = source[field.name];
        if (typeof value === 'string') data[field.key] = canonicalStringResult(value);
        else if (value == null && !field.output.required) data[field.key] = null;
        else return bailValue(value);
      } else if (field.output.kind === OutputKind.Typename) {
        data[field.key] = field.output.value;
      } else if (!store(data, field, source[field.name], flags, budget, enums)) {
        return bail;
      }
      if (index === fields.length) break;
      field = fields[index++];
      if (field.output.kind === OutputKind.String) {
        const value = source[field.name];
        if (typeof value === 'string') data[field.key] = canonicalStringResult(value);
        else if (value == null && !field.output.required) data[field.key] = null;
        else return bailValue(value);
      } else if (field.output.kind === OutputKind.Typename) {
        data[field.key] = field.output.value;
      } else if (!store(data, field, source[field.name], flags, budget, enums)) {
        return bail;
      }
      if (index === fields.length) break;
      field = fields[index++];
      if (field.output.kind === OutputKind.String) {
        const value = source[field.name];
        if (typeof value === 'string') data[field.key] = canonicalStringResult(value);
        else if (value == null && !field.output.required) data[field.key] = null;
        else return bailValue(value);
      } else if (field.output.kind === OutputKind.Typename) {
        data[field.key] = field.output.value;
      } else if (!store(data, field, source[field.name], flags, budget, enums)) {
        return bail;
      }
      if (index === fields.length) break;
      field = fields[index++];
      if (field.output.kind === OutputKind.String) {
        const value = source[field.name];
        if (typeof value === 'string') data[field.key] = canonicalStringResult(value);
        else if (value == null && !field.output.required) data[field.key] = null;
        else return bailValue(value);
      } else if (field.output.kind === OutputKind.Typename) {
        data[field.key] = field.output.value;
      } else if (!store(data, field, source[field.name], flags, budget, enums)) {
        return bail;
      }
      if (index === fields.length) break;
      field = fields[index++];
      if (field.output.kind === OutputKind.String) {
        const value = source[field.name];
        if (typeof value === 'string') data[field.key] = canonicalStringResult(value);
        else if (value == null && !field.output.required) data[field.key] = null;
        else return bailValue(value);
      } else if (field.output.kind === OutputKind.Typename) {
        data[field.key] = field.output.value;
      } else if (!store(data, field, source[field.name], flags, budget, enums)) {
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
      return enumResult(output.values, value, enums);
    default:
      return bail;
  }
}

function bailValue(value: unknown): typeof bail {
  quiet(value, 0);
  return bail;
}

function store(
  data: Record<string, unknown>,
  field: Instruction,
  value: unknown,
  flags: number,
  budget: ProjectionBudget | undefined,
  enums: EnumMappings | undefined,
): boolean {
  const { key, output } = field;
  if (value == null) {
    if (output.required) return false;
    data[key] = null;
    return true;
  }
  if (output.kind === OutputKind.List || output.kind === OutputKind.Object) {
    const result = project(output, value, flags, budget, enums);
    if (result === bail) return false;
    data[key] = result;
    return true;
  }
  if (typeof value === 'object') {
    quiet(value, 0);
    return false;
  }
  switch (output.kind) {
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
    case OutputKind.Enum: {
      if (!enums) {
        if (typeof value !== 'string' || !output.values.has(value)) return false;
        data[key] = value;
      } else {
        const member = enumResult(output.values, value, enums);
        if (member === bail) return false;
        data[key] = member;
      }
      break;
    }
  }
  return true;
}

function enumResult(values: Enum['valueMap'], value: unknown, enums?: EnumMappings) {
  if (typeof value !== 'string') return bail;
  const output = enums?.get(values)?.output;
  if (output) return output.get(value)?.name ?? bail;
  return values.has(value) ? value : bail;
}
