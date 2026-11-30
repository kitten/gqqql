import { Kind } from '@gqqql/ast';
import { builtinPropertyResultCoercers } from '@gqqql/values';
import type { Coercion } from './engine';
import { depthPlan, OutputKind, type Instruction, type Output } from './depth-plan';
import type { FieldPlan, OperationPlan } from './plan';
import { isFieldFailure, isLazy, pending, type ResolverOptions } from './resolvers';

const { canonicalBooleanResult, canonicalIDResult, canonicalIntResult, canonicalStringResult } =
  builtinPropertyResultCoercers;

const bail = Symbol('depth completion fallback');
const arrayIterator = Array.prototype[Symbol.iterator];
const arrayIteratorPrototype = Object.getPrototypeOf(arrayIterator.call([]));
const arrayIteratorNext = arrayIteratorPrototype.next;

class EmptyRecord {}
class ProjectedRecord extends EmptyRecord {}

function project(output: Output, value: unknown, coercion: Coercion): unknown {
  if (value == null) return output.required ? bail : null;
  const kind = output.kind;
  if (typeof value === 'object') {
    if (kind !== OutputKind.List && kind !== OutputKind.Object ||
        isFieldFailure(value) || isLazy(value) || pending(value)) return bail;
    if (kind === OutputKind.List) {
      if (!Array.isArray(value) || !(Symbol.iterator in value) || value[Symbol.iterator] !== arrayIterator) return bail;
      const results: unknown[] = [];
      for (const entry of value) {
        const result = project(output.item, entry, coercion);
        if (result === bail) return bail;
        results.push(result);
      }
      return results;
    }
    const data = Object.setPrototypeOf(new ProjectedRecord(), null) as Record<string, unknown>;
    const source = value as Record<string, unknown>;
    const fields = output.fields;
    let index = 0;
    while (index < fields.length) {
      let field = fields[index++];
      let value = source[field.name];
      if (field.output.kind === OutputKind.String && typeof value === 'string') {
        data[field.key] = canonicalStringResult(value);
      } else if (!store(data, field, value, coercion)) return bail;
      if (index === fields.length) break;
      field = fields[index++];
      value = source[field.name];
      if (field.output.kind === OutputKind.String && typeof value === 'string') {
        data[field.key] = canonicalStringResult(value);
      } else if (!store(data, field, value, coercion)) return bail;
      if (index === fields.length) break;
      field = fields[index++];
      value = source[field.name];
      if (field.output.kind === OutputKind.String && typeof value === 'string') {
        data[field.key] = canonicalStringResult(value);
      } else if (!store(data, field, value, coercion)) return bail;
      if (index === fields.length) break;
      field = fields[index++];
      value = source[field.name];
      if (field.output.kind === OutputKind.String && typeof value === 'string') {
        data[field.key] = canonicalStringResult(value);
      } else if (!store(data, field, value, coercion)) return bail;
      if (index === fields.length) break;
      field = fields[index++];
      value = source[field.name];
      if (field.output.kind === OutputKind.String && typeof value === 'string') {
        data[field.key] = canonicalStringResult(value);
      } else if (!store(data, field, value, coercion)) return bail;
      if (index === fields.length) break;
      field = fields[index++];
      value = source[field.name];
      if (field.output.kind === OutputKind.String && typeof value === 'string') {
        data[field.key] = canonicalStringResult(value);
      } else if (!store(data, field, value, coercion)) return bail;
      if (index === fields.length) break;
      field = fields[index++];
      value = source[field.name];
      if (field.output.kind === OutputKind.String && typeof value === 'string') {
        data[field.key] = canonicalStringResult(value);
      } else if (!store(data, field, value, coercion)) return bail;
      if (index === fields.length) break;
      field = fields[index++];
      value = source[field.name];
      if (field.output.kind === OutputKind.String && typeof value === 'string') {
        data[field.key] = canonicalStringResult(value);
      } else if (!store(data, field, value, coercion)) return bail;
    }
    return data;
  }
  if (typeof value === 'function') return bail;
  switch (kind) {
    case OutputKind.Boolean: return canonicalBooleanResult(value);
    case OutputKind.ID: return canonicalIDResult(value);
    case OutputKind.Int: return canonicalIntResult(value);
    case OutputKind.String: return canonicalStringResult(value);
    case OutputKind.Leaf: return coercion.leaf(output.leaf, value);
    default: return bail;
  }
}

function store(data: Record<string, unknown>, field: Instruction, value: unknown, coercion: Coercion): boolean {
  const { key, output } = field;
  if (value == null) {
    if (output.required) return false;
    data[key] = null;
    return true;
  }
  switch (output.kind) {
    case OutputKind.List:
    case OutputKind.Object: {
      const result = project(output, value, coercion);
      if (result === bail) return false;
      data[key] = result;
      return true;
    }
    default:
      if (typeof value === 'function' || typeof value === 'object') return false;
  }
  switch (output.kind) {
    case OutputKind.Boolean: data[key] = canonicalBooleanResult(value); break;
    case OutputKind.ID: data[key] = canonicalIDResult(value); break;
    case OutputKind.Int: data[key] = canonicalIntResult(value); break;
    case OutputKind.String: data[key] = canonicalStringResult(value); break;
    case OutputKind.Leaf: data[key] = coercion.leaf(output.leaf, value); break;
  }
  return true;
}

export function tryDepthCompletion<Context>(
  plan: OperationPlan, field: FieldPlan, value: unknown, options: ResolverOptions<Context>, coercion: Coercion,
): unknown {
  if (options.fallbackResolver || arrayIteratorPrototype.next !== arrayIteratorNext ||
      'return' in arrayIteratorPrototype) return;
  const { resolvers, plainResolvers, batchResolvers } = options;
  try {
    if (resolvers || plainResolvers || batchResolvers) {
      const first = field.children?.sets[0].selections[0];
      const type = field.namedReturnType;
      if (type && first?.kind === Kind.Field) {
        const coordinate = type.name + '.' + first.name;
        if (resolvers && Object.hasOwn(resolvers, coordinate) ||
            plainResolvers && Object.hasOwn(plainResolvers, coordinate) ||
            batchResolvers && Object.hasOwn(batchResolvers, coordinate)) return;
      }
    }
    const program = depthPlan(plan, field);
    if (!program) return;
    if (resolvers || plainResolvers || batchResolvers) {
      for (const coordinate of program.coordinates) {
        if (resolvers && Object.hasOwn(resolvers, coordinate) ||
            plainResolvers && Object.hasOwn(plainResolvers, coordinate) ||
            batchResolvers && Object.hasOwn(batchResolvers, coordinate)) return;
      }
    }
    const result = project(program.output, value, coercion);
    return result === bail ? undefined : result;
  } catch {
    return undefined;
  }
}
