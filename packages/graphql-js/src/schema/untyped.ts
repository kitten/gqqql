import { falseValue, nullValue, trueValue } from '@gqqql/ast/internal';
import { createValueMap, isConstant } from '@gqqql/values/internal';
import { Kind, type ConstValue, type Value } from '@gqqql/ast';
import { nativeList } from '../language/conversion';
import { foldLists } from '../language/lists';
import { fromNativeNode, type ConstValueNode, type ValueNode } from '../language/index';

function variable(values: Readonly<Record<string, unknown>> | null | undefined, name: string) {
  return values && Object.hasOwn(values, name) ? values[name] : undefined;
}

/** Converts an input expression to a JavaScript value without schema coercion. */
export function valueFromASTUntyped(
  node: ValueNode,
  variables?: Readonly<Record<string, unknown>> | null,
): unknown {
  return readValue(node, variables);
}

function readValue(
  node: ValueNode | Value,
  variables: Readonly<Record<string, unknown>> | null | undefined,
): unknown {
  switch (node.kind) {
    case Kind.Null:
    case 'NullValue':
      return null;
    case Kind.Int:
    case Kind.Float:
    case 'IntValue':
    case 'FloatValue':
      return Number(node.value);
    case Kind.String:
    case Kind.Boolean:
    case Kind.Enum:
    case 'StringValue':
    case 'BooleanValue':
    case 'EnumValue':
      return node.value;
    case Kind.Variable:
    case 'Variable': {
      const name = node.name;
      return variable(variables, typeof name === 'string' ? name : name.value);
    }
    case Kind.List:
    case 'ListValue':
      return foldLists<ValueNode | Value, undefined, unknown>(
        node,
        undefined,
        item => {
          if (item.kind === Kind.List) return { items: item.items, context: undefined };
          if (item.kind === 'ListValue') {
            return { items: nativeList(item) ?? item.values, context: undefined };
          }
          return { value: readValue(item, variables) };
        },
        items => items,
      );
    case Kind.Object:
    case 'ObjectValue': {
      const object = createValueMap();
      for (const field of node.fields) {
        const name = field.name;
        object[typeof name === 'string' ? name : name.value] = readValue(field.value, variables);
      }
      return object;
    }
  }
}

export function untypedLiteral(value: unknown): ConstValue | undefined {
  switch (typeof value) {
    case 'boolean':
      return value ? trueValue : falseValue;
    case 'number':
      if (Number.isFinite(value)) {
        const source = String(value);
        return { kind: /^-?\d+$/.test(source) ? Kind.Int : Kind.Float, value: source };
      }
      return undefined;
    case 'bigint':
      return { kind: Kind.Int, value: String(value) };
    case 'string':
      return { kind: Kind.String, value, block: false };
    case 'object': {
      if (!value) return nullValue;
      if (Array.isArray(value)) {
        return foldLists<unknown, undefined, ConstValue>(
          value,
          undefined,
          item => {
            if (Array.isArray(item)) return { items: item, context: undefined };
            const literal = untypedLiteral(item);
            return literal && { value: literal };
          },
          items => ({ kind: Kind.List, items }),
        );
      }
      const fields: { kind: typeof Kind.ObjectField; name: string; value: ConstValue }[] = [];
      for (const [name, entry] of Object.entries(value)) {
        if (entry === undefined) continue;
        const item = untypedLiteral(entry);
        if (item === undefined) return undefined;
        fields.push({ kind: Kind.ObjectField, name, value: item });
      }
      return { kind: Kind.Object, fields };
    }
    default:
      return undefined;
  }
}

export function replaceVariables(
  node: Value,
  variables?: Record<string, unknown> | null,
): ConstValueNode | undefined {
  function replace(value: Value): ConstValue | undefined {
    switch (value.kind) {
      case Kind.Variable:
        return untypedLiteral(variable(variables, value.name));
      case Kind.List:
        return foldLists<Value, undefined, ConstValue>(
          value,
          undefined,
          item =>
            item.kind === Kind.List
              ? { items: item.items, context: undefined }
              : { value: replace(item) ?? nullValue },
          (items, source) => ({ ...source, kind: Kind.List, items }),
        );
      case Kind.Object:
        return {
          ...value,
          fields: value.fields.flatMap(field => {
            const replaced = replace(field.value);
            return replaced === undefined ? [] : [{ ...field, value: replaced }];
          }),
        };
      default:
        return value;
    }
  }
  const result = isConstant(node) ? node : replace(node);
  return result && fromNativeNode(result);
}
