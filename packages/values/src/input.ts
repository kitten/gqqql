import { Kind, type ConstValue, type TypeRef, type Value } from '@gqqql/ast';
import { inputType, type InputObject, type InputType, type Schema } from '@gqqql/schema';
import { scalarInput, type CoercionOptions } from './scalars';
import { atInput, EMPTY_VALUES, failure, map, own, success, type CoercionResult, type ValueMap } from './result';

type Coerce = (raw: unknown, variables?: ValueMap) => CoercionResult;
type Bound<T = unknown> = CoercionResult<T> | ((variables: ValueMap) => CoercionResult<T>);
type LiteralSlot = readonly [name: string, value: Bound];
const absent = success(undefined);
const nil = success(null);
const nullError = () => failure('Expected a non-null input value.');

export function bindValues(slots: readonly LiteralSlot[]): Bound<ValueMap> {
  function evaluate(variables: ValueMap): CoercionResult<ValueMap> {
    const values: Record<string, unknown> = Object.setPrototypeOf({}, null);
    for (let index = 0; index < slots.length; index++) {
      const slot = slots[index];
      const name = slot[0];
      const bound = slot[1];
      const result = typeof bound === 'function' ? bound(variables) : bound;
      if (!result.ok) return atInput(result, name);
      if (result.value !== undefined) values[name] = result.value;
    }
    return success(Object.freeze(values));
  }
  return slots.some(([, bound]) => typeof bound === 'function') ? evaluate : evaluate(EMPTY_VALUES);
}

function record(raw: unknown): raw is ValueMap {
  if (raw === null || typeof raw !== 'object') return false;
  const prototype = Object.getPrototypeOf(raw);
  return prototype === null || prototype === Object.prototype;
}

function variable(raw: unknown, variables: ValueMap | undefined) {
  if (variables !== undefined && (raw as Value | undefined)?.kind === Kind.Variable) {
    return raw as Extract<Value, { kind: typeof Kind.Variable }>;
  }
}

function compileList(item: Coerce): Coerce {
  return (raw, variables) => {
    const literal = variables === undefined ? undefined : raw as Value;
    const items = literal
      ? (literal.kind === Kind.List ? literal.items : undefined)
      : (Array.isArray(raw) ? raw : undefined);
    if (!items) {
      const reference = variable(raw, variables);
      const value = reference && own(variables!, reference.name) === undefined ? undefined : raw;
      const result = value === undefined ? item(null) : item(value, variables);
      return result.ok ? success(Object.freeze([result.value])) : atInput(result, 0);
    }
    const values: unknown[] = [];
    for (let index = 0; index < items.length; index++) {
      const entry = variable(items[index], variables);
      const value = entry && own(variables!, entry.name) === undefined ? undefined : items[index];
      const result = value === undefined ? item(null) : item(value, variables);
      if (!result.ok) return atInput(result, index);
      values.push(result.value);
    }
    return success(Object.freeze(values));
  };
}

interface Definition {
  readonly name: string;
  readonly type: TypeRef;
  readonly defaultValue: ConstValue | null;
}

export function once<T>(evaluate: () => CoercionResult<T>): () => CoercionResult<T> {
  let cached: CoercionResult<T> | undefined;
  let active = false;
  return () => {
    if (active) return failure('Input defaults form a cycle.');
    if (cached !== undefined) return cached;
    active = true;
    try {
      return cached = evaluate();
    } finally {
      active = false;
    }
  };
}

const defaultCompilers = new WeakMap<Schema, ReturnType<typeof inputCompiler>>();

export function createInputCompiler(schema: Schema, options: CoercionOptions) {
  if (options.scalars !== undefined) return inputCompiler(schema, options);
  let compiler = defaultCompilers.get(schema);
  if (!compiler) defaultCompilers.set(schema, compiler = inputCompiler(schema, {}));
  return compiler;
}

function inputCompiler(schema: Schema, options: CoercionOptions) {
  const types = new WeakMap<TypeRef, Coerce>();
  const objects = new Map<InputObject, {
    coerce: Coerce;
    fields: Map<string, Coerce>;
  }>();

  function compileObject(type: InputObject): Coerce {
    const existing = objects.get(type);
    if (existing !== undefined) return existing.coerce;

    const fields = new Map<string, Coerce>();
    let slots: [string, Coerce][];
    const oneOf = type.isOneOf;
    const display = `"${type.name}"`;
    const oneOfError = () => failure(`Expected exactly one non-null field of OneOf input ${display}.`);
    const coerce: Coerce = (raw, variables) => {
      let input: ValueMap;
      if (variables !== undefined) {
        const literal = raw as Value;
        if (literal.kind !== Kind.Object) return failure(`Expected an input object of type ${display}.`);
        const supplied = map();
        for (const field of literal.fields) {
          if (Object.hasOwn(supplied, field.name)) {
            return atInput(failure(`Duplicate field of input ${display}.`), field.name);
          }
          supplied[field.name] = field.value;
        }
        input = supplied;
      } else {
        if (!record(raw)) return failure(`Expected an input object of type ${display}.`);
        input = raw;
      }

      const keys = Object.keys(input);
      let selected: string | undefined;
      if (oneOf) {
        for (const key of keys) {
          const value = input[key];
          if (variables === undefined && value === undefined) continue;
          if (selected !== undefined || (variables === undefined ? value === null : (value as Value).kind === Kind.Null)) {
            return oneOfError();
          }
          selected = key;
        }
        if (selected === undefined) return oneOfError();
        if (!fields.has(selected)) return atInput(failure(`Unknown field of input ${display}.`), selected);
      } else {
        for (const key of keys) {
          if (!fields.has(key)) return atInput(failure(`Unknown field of input ${display}.`), key);
        }
      }
      const values = map();
      for (let index = 0; index < slots.length; index++) {
        const [name, field] = slots[index];
        const result = field(own(input, name), variables);
        if (!result.ok) return atInput(result, name);
        if (result.value !== undefined) values[name] = result.value;
      }
      if (selected !== undefined && (values[selected] == null || Object.keys(values).length !== 1)) {
        return atInput(oneOfError(), selected);
      }
      return success(Object.freeze(values));
    };
    objects.set(type, { coerce, fields });
    for (const field of type.fields) fields.set(field.name, compileSlot(field));
    slots = [...fields];
    return coerce;
  }

  function compileType(type: TypeRef): Coerce {
    let result = types.get(type);
    if (!result) types.set(type, result = buildType(type));
    return result;
  }

  function buildType(type: TypeRef): Coerce {
    const required = type.kind === Kind.NonNullType;
    const nullable = required ? type.type : type;
    let nonNull: Coerce;
    if (nullable.kind === Kind.ListType) {
      nonNull = compileList(compileType(nullable.type));
    } else {
      const name = nullable.name;
      const named = inputType(schema, nullable);
      if (named?.kind === Kind.InputObjectType) {
        nonNull = compileObject(named);
      } else if (named?.kind === Kind.EnumType) {
        nonNull = (raw, variables) => {
          const literal = variables === undefined ? undefined : raw as Value;
          const value = literal ? (literal.kind === Kind.Enum ? literal.value : undefined) : raw;
          return typeof value === 'string' && named.valueMap.has(value)
            ? success(value)
            : failure(`Expected an enum value of type "${name}".`);
        };
      } else if (named?.kind === Kind.ScalarType) {
        const hooks = options.scalars?.get(name);
        nonNull = (raw, variables) => scalarInput(name, hooks, raw, variables);
      } else {
        return () => failure(`Unknown input type "${name}".`);
      }
    }

    return (raw, variables) => {
      const reference = variable(raw, variables);
      if (reference) {
        const value = own(variables!, reference.name);
        if (required && value == null) return nullError();
        return success(value);
      }
      if (raw === undefined) return required ? nullError() : absent;
      if (raw === null || (variables !== undefined && (raw as Value).kind === Kind.Null)) {
        return required ? nullError() : nil;
      }
      const result = nonNull(raw, variables);
      return required && result.ok && result.value === null ? nullError() : result;
    };
  }

  function compileSlot(definition: Definition): Coerce {
    const coerce = compileType(definition.type);
    const literal = definition.defaultValue;
    if (literal === null) return coerce;
    const defaultValue = once(() => coerce(literal, EMPTY_VALUES));
    return (raw, variables) => {
      const reference = variable(raw, variables);
      return raw === undefined || (reference && own(variables!, reference.name) === undefined)
        ? defaultValue()
        : coerce(raw, variables);
    };
  }

  function bindVariable(type: TypeRef, literal: Extract<Value, { kind: typeof Kind.Variable }>, coerce: Coerce) {
    const required = type.kind === Kind.NonNullType;
    const nullable = required ? type.type : type;
    if (nullable.kind !== Kind.ListType && inputType(schema, nullable) === undefined) {
      return (variables: ValueMap) => coerce(literal, variables);
    }
    const name = literal.name;
    return (variables: ValueMap) => {
      const value = own(variables, name);
      return required && value == null ? nullError() : success(value);
    };
  }

  function bindLiteral(type: TypeRef, literal: Value, coerce: Coerce): Bound {
    if (literal.kind === Kind.Variable) return bindVariable(type, literal, coerce);
    const nullable = type.kind === Kind.NonNullType ? type.type : type;
    const named = nullable.kind === Kind.ListType ? undefined : inputType(schema, nullable);
    const fallback = (variables: ValueMap) => coerce(literal, variables);
    if (nullable.kind !== Kind.ListType && named === undefined) return fallback;
    if (literal.kind === Kind.Null) return coerce(literal, EMPTY_VALUES);

    if (nullable.kind === Kind.ListType) {
      const item = compileType(nullable.type);
      const items = (literal.kind === Kind.List ? literal.items : [literal]).map(entry => {
        if (entry.kind !== Kind.Variable) return bindLiteral(nullable.type, entry, item);
        const { name } = entry;
        const bound = bindVariable(nullable.type, entry, item);
        const missing = item(null);
        return (variables: ValueMap) => own(variables, name) === undefined
          ? missing
          : bound(variables);
      });
      function evaluate(variables: ValueMap): CoercionResult {
        const values: unknown[] = [];
        for (let index = 0; index < items.length; index++) {
          const bound = items[index];
          const result = typeof bound === 'function' ? bound(variables) : bound;
          if (!result.ok) return atInput(result, index);
          values.push(result.value);
        }
        return success(Object.freeze(values));
      }
      return items.some(bound => typeof bound === 'function') ? evaluate : evaluate(EMPTY_VALUES);
    }

    if (named?.kind === Kind.InputObjectType) {
      if (literal.kind !== Kind.Object || named.isOneOf) return fallback;
      const fields = objects.get(named)!.fields;
      if (fields.size !== named.fields.length) return fallback;
      const supplied = new Map<string, Value>();
      for (const field of literal.fields) {
        if (supplied.has(field.name) || !fields.has(field.name)) return fallback;
        supplied.set(field.name, field.value);
      }
      return bindValues(named.fields.map(field => [
        field.name, bindSlot(field, supplied.get(field.name), fields.get(field.name)!),
      ]));
    }
    return isPureLeaf(named) ? coerce(literal, EMPTY_VALUES) : fallback;
  }

  function isPureLeaf(named: InputType | undefined): boolean {
    if (named?.kind === Kind.EnumType) return true;
    if (named?.kind !== Kind.ScalarType) return false;
    switch (named.name) {
      case 'Int':
      case 'Float':
      case 'String':
      case 'Boolean':
      case 'ID': return true;
      default: return false;
    }
  }

  function bindSlot(definition: Definition, literal: Value | undefined, coerce = compileSlot(definition)): Bound {
    const { type, defaultValue } = definition;
    if (literal === undefined) {
      return defaultValue === null || isPureLeaf(inputType(schema, type))
        ? coerce(undefined, EMPTY_VALUES)
        : () => coerce(undefined, EMPTY_VALUES);
    }
    if (literal.kind === Kind.Variable && defaultValue !== null) {
      const nullable = type.kind === Kind.NonNullType ? type.type : type;
      if (nullable.kind !== Kind.ListType && inputType(schema, nullable) === undefined) {
        return variables => coerce(literal, variables);
      }
      const name = literal.name;
      const bound = bindVariable(type, literal, coerce);
      const omitted = isPureLeaf(inputType(schema, type)) ? coerce(undefined, EMPTY_VALUES) : undefined;
      return variables => {
        if (own(variables, name) === undefined) return omitted ?? coerce(undefined, EMPTY_VALUES);
        return bound(variables);
      };
    }
    return bindLiteral(type, literal, coerce);
  }

  return { compileType, compileSlot, bindSlot };
}
