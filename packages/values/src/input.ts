import { Kind, type ConstValue, type TypeRef, type Value } from '@gqqql/ast';
import { inputType, type InputObject, type Schema } from '@gqqql/schema';
import { scalarInput, type CoercionOptions } from './scalars';
import { atInput, EMPTY_VALUES, failure, map, own, success, type CoercionResult, type ValueMap } from './result';

type Coerce = (raw: unknown, variables?: ValueMap) => CoercionResult;
const absent = success(undefined);
const nil = success(null);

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

export function createInputCompiler(schema: Schema, options: CoercionOptions) {
  const objects = new Map<InputObject, Coerce>();

  function compileObject(type: InputObject): Coerce {
    const existing = objects.get(type);
    if (existing !== undefined) return existing;

    const fields = new Map<string, Coerce>();
    let slots: [string, Coerce][];
    const oneOf = type.directives.some(directive => directive.name === 'oneOf');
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
    objects.set(type, coerce);
    for (const field of type.fields) fields.set(field.name, compileSlot(field));
    slots = [...fields];
    return coerce;
  }

  function compileType(type: TypeRef): Coerce {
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

    const nullError = () => failure('Expected a non-null input value.');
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

  return { compileType, compileSlot };
}
