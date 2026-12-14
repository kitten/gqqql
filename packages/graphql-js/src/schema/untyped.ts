import { falseValue, nullValue, trueValue } from '@gqqql/ast/internal';
import { isConstant } from '@gqqql/values/internal';
import { Kind, type ConstValue, type Value } from '@gqqql/ast';
import { fromNativeNode, toNativeNode, type ConstValueNode, type ValueNode } from '../language/index';

function read(value: Value, variables?: Record<string, unknown> | null): unknown {
  switch (value.kind) {
    case Kind.Variable: return variables && Object.hasOwn(variables, value.name) ? variables[value.name] : undefined;
    case Kind.Int:
    case Kind.Float: return Number(value.value);
    case Kind.Null: return null;
    case Kind.List: return value.items.map(item => read(item, variables));
    case Kind.Object: return Object.assign(Object.create(null), Object.fromEntries(
      value.fields.map(field => [field.name, read(field.value, variables)]),
    ));
    default: return value.value;
  }
}

export function untypedValue(node: ValueNode, variables?: Record<string, unknown> | null): unknown {
  return read(toNativeNode(node), variables);
}

export function untypedLiteral(value: unknown): ConstValue | undefined {
  switch (typeof value) {
    case 'boolean': return value ? trueValue : falseValue;
    case 'number':
      if (Number.isFinite(value)) {
        const source = String(value);
        return { kind: /^-?\d+$/.test(source) ? Kind.Int : Kind.Float, value: source };
      }
      return undefined;
    case 'bigint': return { kind: Kind.Int, value: String(value) };
    case 'string': return { kind: Kind.String, value, block: false };
    case 'object': {
      if (!value) return nullValue;
      if (Array.isArray(value)) return listLiteral(value);
      const fields: { kind: typeof Kind.ObjectField; name: string; value: ConstValue }[] = [];
      for (const [name, entry] of Object.entries(value)) {
        if (entry === undefined) continue;
        const item = untypedLiteral(entry);
        if (item === undefined) return undefined;
        fields.push({ kind: Kind.ObjectField, name, value: item });
      }
      return { kind: Kind.Object, fields };
    }
    default: return undefined;
  }
}

export function listLiteral(values: readonly unknown[], convert = untypedLiteral): ConstValue | undefined {
  const items: ConstValue[] = [];
  for (const value of values) {
    const item = convert(value);
    if (item === undefined) return undefined;
    items.push(item);
  }
  return { kind: Kind.List, items };
}

export function replaceVariables(node: Value, variables?: Record<string, unknown> | null): ConstValueNode | undefined {
  function replace(value: Value): ConstValue | undefined {
    switch (value.kind) {
      case Kind.Variable: return untypedLiteral(read(value, variables));
      case Kind.List: {
        const items: ConstValue[] = [];
        for (const item of value.items) {
          const replaced = replace(item);
          items.push(replaced ?? nullValue);
        }
        return { ...value, items };
      }
      case Kind.Object: return { ...value, fields: value.fields.flatMap(field => {
        const replaced = replace(field.value);
        return replaced === undefined ? [] : [{ ...field, value: replaced }];
      }) };
      default: return value;
    }
  }
  const result = isConstant(node) ? node : replace(node);
  return result && fromNativeNode(result);
}
