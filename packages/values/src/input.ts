import { Kind, type Argument, type Field, type FragmentSpread, type InputValueDefinition, type TypeRef, type Value, type VariableDefinition } from '@gqqql/ast';
import { inputType, type InputObject, type InputType, type Schema } from '@gqqql/schema/internal';
import { integerID, isConstant, isFloat, isInt, isString, scalarInput, type CoercionOptions } from './scalars';
import { atInput, EMPTY_VALUES, failure, map, own, success, type CoercionResult, type ValueMap } from './result';

type Ancestors = Map<InputObject, Set<ValueMap>>;
type Coerce<T = CoercionResult> = (raw: unknown, variables?: ValueMap, slot?: InputSlot, ancestors?: Ancestors) => T;
type Step = CoercionResult | Generator<Step, CoercionResult, CoercionResult>;

// NOTE(@kitten): Leaves finish directly. Lists, objects and defaults suspend at each child.
function run(step: Step): CoercionResult {
  if ('ok' in step) return step;
  const stack = [step];
  let result: CoercionResult = absent;
  try {
    while (stack.length) {
      const next = stack[stack.length - 1].next(result);
      if (next.done) stack.pop();
      if ('ok' in next.value) result = next.value;
      else stack.push(next.value);
    }
    return result;
  } finally {
    for (const frame of stack) frame.return(absent);
  }
}
type Bound<T = unknown> = CoercionResult<T> | ((variables: ValueMap) => CoercionResult<T>);
type LiteralSlot = readonly [name: string, value: Bound];
const absent = success(undefined);
const nil = success(null);
const nullError = () => failure('Expected a non-null input value.');

type VariableArgument = readonly [
  name: string, variable: string, required: boolean, defaultValue: unknown,
];

export function compileVariableArguments(
  schema: Schema, definitions: readonly Definition[], args: readonly Argument[],
): readonly VariableArgument[] | undefined {
  if (!definitions.length || definitions.length !== args.length) return;
  const slots: VariableArgument[] = [];
  for (const definition of definitions) {
    const value = args.find(argument => argument.name === definition.name)?.value;
    if (value?.kind !== Kind.Variable) return;
    const required = definition.type.kind === Kind.NonNullType;
    const type = required ? definition.type.type : definition.type;
    if (type.kind !== Kind.NamedType || inputType(schema, type)?.kind !== Kind.ScalarType) return;
    switch (type.name) {
      case 'Int': case 'Float': case 'String': case 'Boolean': case 'ID': break;
      default: return;
    }
    let defaultValue: unknown;
    const literal = definition.defaultValue;
    if (literal?.kind === Kind.Null) {
      if (required) return;
      defaultValue = null;
    } else if (literal) {
      const coerced = scalarInput(type.name, undefined, literal, EMPTY_VALUES);
      if (!coerced.ok) return;
      defaultValue = coerced.value;
    }
    slots.push([definition.name, value.name, required, defaultValue]);
  }
  return slots;
}

export function coerceVariableArguments(
  slots: readonly VariableArgument[], variables: ValueMap,
): CoercionResult<ValueMap> {
  const values = map();
  for (let i = 0; i < slots.length; i++) {
    const [name, variable, required, defaultValue] = slots[i];
    const raw = own(variables, variable);
    const value = raw === undefined ? defaultValue : raw;
    if (value == null && required) return atInput(nullError(), name);
    if (value !== undefined) values[name] = value;
  }
  return success(values);
}

export function coerceVariablesDirect(
  schema: Schema, definitions: readonly VariableDefinition[], variables: ValueMap = EMPTY_VALUES,
  options?: CoercionOptions,
): CoercionResult<ValueMap> {
  if (!definitions.length) return success(EMPTY_VALUES);
  const values = map();
  let compiler: ReturnType<typeof inputCompiler> | undefined;
  for (let i = 0; i < definitions.length; i++) {
    const definition = definitions[i];
    const name = definition.name;
    const raw = own(variables, name);
    const required = definition.type.kind === Kind.NonNullType;
    const nullable = required ? definition.type.type : definition.type;
    if (nullable.kind === Kind.NamedType) {
      const typeName = nullable.name;
      const named = inputType(schema, nullable);
      if (named?.kind === Kind.ScalarType &&
          (typeName === 'Int' || typeName === 'String' || typeName === 'Boolean' || typeName === 'Float' || typeName === 'ID')) {
        if (raw === undefined) {
          const literal = definition.defaultValue;
          if (literal === null) {
            if (required) return atInput(nullError(), name);
          } else if (literal.kind === Kind.Null) {
            if (required) return atInput(nullError(), name);
            values[name] = null;
          } else {
            const coerced = scalarInput(typeName, undefined, literal, EMPTY_VALUES);
            if (!coerced.ok) return atInput(coerced, name);
            values[name] = coerced.value;
          }
          continue;
        }
        if (raw === null) {
          if (required) return atInput(nullError(), name);
          values[name] = null;
          continue;
        }
        if (typeName === 'Int') {
          if (isInt(raw)) { values[name] = raw; continue; }
        } else if (typeName === 'String') {
          if (isString(raw)) { values[name] = raw; continue; }
        } else if (typeName === 'Boolean') {
          if (typeof raw === 'boolean') { values[name] = raw; continue; }
        } else if (typeName === 'Float') {
          if (isFloat(raw)) { values[name] = raw; continue; }
        } else {
          const id = isString(raw) ? raw : integerID(raw);
          if (id !== undefined) { values[name] = id; continue; }
        }
        return atInput(failure(`Expected an input value of type "${typeName}".`), name);
      }
    }
    const result = (compiler ??= createInputCompiler(schema, options ?? {})).compileSlot(definition)(raw);
    if (!result.ok) return atInput(result, name);
    if (result.value !== undefined) values[name] = result.value;
  }
  return success(values);
}

function bindValues(slots: readonly LiteralSlot[]): Bound<ValueMap> {
  function evaluate(variables: ValueMap): CoercionResult<ValueMap> {
    const values = map();
    for (let index = 0; index < slots.length; index++) {
      const slot = slots[index];
      const name = slot[0];
      const bound = slot[1];
      const result = typeof bound === 'function' ? bound(variables) : bound;
      if (!result.ok) return atInput(result, name);
      if (result.value !== undefined) values[name] = result.value;
    }
    return success(values);
  }
  return slots.some(([, bound]) => typeof bound === 'function') ? evaluate : evaluate(EMPTY_VALUES);
}

function record(raw: unknown): raw is ValueMap {
  if (raw === null || typeof raw !== 'object') return false;
  const prototype = Object.getPrototypeOf(raw);
  return prototype === null || prototype === Object.prototype;
}

function compileList(compile: () => Coerce<Step>): Coerce<Step> {
  let item: Coerce<Step> | undefined;
  return function* (raw, variables, slot, ancestors) {
    item ??= compile();
    const literal = raw as Value;
    const items = variables === undefined
      ? (Array.isArray(raw) ? raw : undefined)
      : (literal.kind === Kind.List ? literal.items : undefined);
    if (!items) {
      const result = yield item(raw, variables, slot, ancestors);
      return result.ok ? success([result.value]) : atInput(result, 0);
    }
    const values: unknown[] = [];
    for (let index = 0; index < items.length; index++) {
      const value: unknown = items[index];
      const result = yield value === undefined ? item(null) : item(value, variables, slot?.children?.[index], ancestors);
      if (!result.ok) return atInput(result, index);
      values.push(result.value);
    }
    return success(values);
  };
}

type Definition = InputValueDefinition | VariableDefinition;

function once<T>(evaluate: () => CoercionResult<T>): () => CoercionResult<T> {
  let cached: CoercionResult<T> | undefined;
  let active = false;
  return () => {
    if (active) return failure('Input defaults form a cycle.');
    if (cached !== undefined) return cached;
    active = true;
    try {
      const result = evaluate();
      if (result.ok) cached = result;
      return result;
    } finally {
      active = false;
    }
  };
}

export interface ArgumentCoercionPlan {
  coerce(variables?: ValueMap): CoercionResult<ValueMap>;
}

export const inputPlan = Symbol.for('gqqql.values.inputPlan');

export interface InputSlot {
  children?: Record<string, InputSlot>;
  scalar?: string;
  result?: CoercionResult;
}
interface Program extends InputSlot {
  definitions?: readonly Definition[];
  plan?: ArgumentCoercionPlan;
  alternatives?: WeakMap<readonly Definition[], ArgumentCoercionPlan>;
}

// @ref LLP 0009#field-plans
export class InputPlan {
  private programs?: WeakMap<Field | FragmentSpread | VariableDefinition, Program>;

  constructor(readonly scalars?: CoercionOptions['scalars']) {}

  program(owner: Field | FragmentSpread | VariableDefinition): Program {
    const programs = this.programs ??= new WeakMap();
    let program = programs.get(owner);
    if (!program) programs.set(owner, program = {});
    return program;
  }

  arguments(schema: Schema, owner: Field | FragmentSpread, definitions: readonly Definition[]) {
    const entry = this.program(owner);
    if (entry.definitions === definitions) return entry.plan!;
    const prior = entry.alternatives?.get(definitions);
    if (prior) return prior;
    const plan = compileArgumentCoercion(schema, definitions, owner.arguments, this, entry);
    if (!entry.plan) {
      entry.definitions = definitions;
      entry.plan = plan;
    } else (entry.alternatives ??= new WeakMap()).set(definitions, plan);
    return plan;
  }
}

export function compileArgumentCoercion(
  schema: Schema, definitions: readonly Definition[], args: readonly Argument[],
  options: CoercionOptions = {}, program?: InputSlot,
): ArgumentCoercionPlan {
  if (!definitions.length) return { coerce: () => success(EMPTY_VALUES) };
  const supplied = new Map(args.map(argument => [argument.name, argument.value]));
  const compiler = createInputCompiler(schema, options);
  let dynamic = false;
  const slots = definitions.map(definition => {
    const literal = supplied.get(definition.name);
    if (literal !== undefined && !isConstant(literal)) {
      dynamic = true;
      return [definition.name, compiler.bindSlot(definition, literal)] as const;
    }
    const slot = literal && program?.children?.[definition.name];
    if (slot) {
      const coerce = compiler.compileType(definition.type);
      return [definition.name, once(() => coerce(literal, EMPTY_VALUES, slot))] as const;
    }
    const bound = compiler.bindSlot(definition, literal);
    return [definition.name, typeof bound === 'function' ? once(() => bound(EMPTY_VALUES)) : bound] as const;
  });
  const bound = bindValues(slots);
  if (typeof bound !== 'function') return { coerce: () => bound };
  return { coerce: dynamic ? (variables = EMPTY_VALUES) => bound(variables) : once(() => bound(EMPTY_VALUES)) };
}

export function compileFieldInputs(schema: Schema, definitions: readonly Definition[]) {
  const compiler = createInputCompiler(schema, {});
  const slots = definitions.map(definition => compiler.compileSlot(definition));
  return (args: readonly Argument[], variables: ValueMap): CoercionResult<ValueMap> => {
    const values = map();
    for (let index = 0; index < slots.length; index++) {
      const name = definitions[index].name;
      let literal: Value | undefined;
      for (let i = args.length - 1; i >= 0; i--) {
        if (args[i].name === name) {
          literal = args[i].value;
          break;
        }
      }
      const result = slots[index](literal, variables);
      if (!result.ok) return atInput(result, name);
      if (result.value !== undefined) values[name] = result.value;
    }
    return success(values);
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
  const objects = new Map<InputObject, Coerce<Step>>();

  function compileObject(type: InputObject): Coerce<Step> {
    const existing = objects.get(type);
    if (existing !== undefined) return existing;

    let slots: readonly (readonly [string, Coerce<Step>])[] | undefined;
    const fields = type.fieldMap;
    const oneOf = type.isOneOf;
    const display = `"${type.name}"`;
    function unknownField(key: string, variables?: ValueMap) {
      const issue = failure(`Unknown field of input ${display}.`);
      return variables === undefined ? issue : atInput(issue, key);
    }
    const oneOfError = () => failure(`Expected exactly one non-null field of OneOf input ${display}.`);
    const coerce: Coerce<Step> = function* (raw, variables, slot, ancestors) {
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
        if (!fields.has(selected)) return unknownField(selected, variables);
      } else {
        for (const key of keys) {
          if (!fields.has(key)) return unknownField(key, variables);
        }
      }
      slots ??= type.fields.map(field => [field.name, slotStep(field)] as const);
      let active: Set<ValueMap> | undefined;
      if (variables === undefined) {
        ancestors ??= new Map();
        active = ancestors.get(type);
        if (!active) ancestors.set(type, active = new Set());
        if (active.has(input)) return failure('Input values form a cycle.');
        active.add(input);
      }
      try {
        const values = map();
        for (let index = 0; index < slots.length; index++) {
          const [name, field] = slots[index];
          const result = yield field(own(input, name), variables, slot?.children?.[name], ancestors);
          if (!result.ok) return atInput(result, name);
          if (result.value !== undefined) values[name] = result.value;
        }
        if (selected !== undefined && (values[selected] == null || Object.keys(values).length !== 1)) {
          return atInput(oneOfError(), selected);
        }
        return success(values);
      } finally {
        active?.delete(input);
      }
    };
    objects.set(type, coerce);
    return coerce;
  }

  function typeStep(type: TypeRef, listItem = false): Coerce<Step> {
    const required = type.kind === Kind.NonNullType;
    const nullable = required ? type.type : type;
    let nonNull: Coerce<Step>;
    if (nullable.kind === Kind.ListType) {
      nonNull = compileList(() => typeStep(nullable.type, true));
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
        nonNull = (raw, variables, slot) => slot?.scalar === name ? slot.result! : scalarInput(name, hooks, raw, variables);
      } else {
        return () => failure(`Unknown input type "${name}".`);
      }
    }

    return (raw, variables, slot, ancestors) => {
      const literal = raw as Value | undefined;
      if (variables !== undefined && literal?.kind === Kind.Variable) {
        const value = own(variables, literal.name);
        if (required && value == null) return nullError();
        return listItem && value === undefined ? nil : success(value);
      }
      if (raw === undefined) return required ? nullError() : absent;
      if (raw === null || (variables !== undefined && (raw as Value).kind === Kind.Null)) {
        return required ? nullError() : nil;
      }
      const result = nonNull(raw, variables, slot, ancestors);
      return required && 'ok' in result && result.ok && result.value === null ? nullError() : result;
    };
  }

  function slotStep(definition: Definition): Coerce<Step> {
    const coerce = typeStep(definition.type);
    const literal = definition.defaultValue;
    if (literal === null) return coerce;
    let cached: CoercionResult | undefined;
    let active = false;
    function* defaultValue(): Generator<Step, CoercionResult, CoercionResult> {
      if (active) return failure('Input defaults form a cycle.');
      active = true;
      try {
        const result = yield coerce(literal, EMPTY_VALUES,
          options instanceof InputPlan && definition.kind === Kind.VariableDefinition
            ? options.program(definition) : undefined);
        if (result.ok) cached = result;
        return result;
      } finally {
        active = false;
      }
    }
    return (raw, variables, slot, ancestors) => {
      const literal = raw as Value | undefined;
      return raw === undefined || (variables !== undefined && literal?.kind === Kind.Variable &&
        own(variables, literal.name) === undefined)
        ? cached ?? defaultValue()
        : coerce(raw, variables, slot, ancestors);
    };
  }

  function compileType(type: TypeRef): Coerce {
    const step = typeStep(type);
    return (raw, variables, slot) => run(step(raw, variables, slot));
  }

  function compileSlot(definition: Definition): Coerce {
    const step = slotStep(definition);
    return (raw, variables, slot) => run(step(raw, variables, slot));
  }

  function bindVariable(
    type: TypeRef, literal: Extract<Value, { kind: typeof Kind.Variable }>, omitted?: Bound,
  ) {
    const required = type.kind === Kind.NonNullType;
    const nullable = required ? type.type : type;
    if (nullable.kind !== Kind.ListType && inputType(schema, nullable) === undefined) {
      return bindFallback(type, literal);
    }
    const name = literal.name;
    return (variables: ValueMap) => {
      const value = own(variables, name);
      if (value === undefined && omitted !== undefined) return typeof omitted === 'function' ? omitted(variables) : omitted;
      return required && value == null ? nullError() : success(value);
    };
  }

  function bindFallback(type: TypeRef, literal: Value): Bound {
    const coerce = compileType(type);
    return (variables: ValueMap) => coerce(literal, variables);
  }

  function bindLiteral(type: TypeRef, literal: Value): Bound {
    const required = type.kind === Kind.NonNullType;
    const nullable = required ? type.type : type;
    const named = nullable.kind === Kind.ListType ? undefined : inputType(schema, nullable);
    if (nullable.kind !== Kind.ListType && named === undefined) return bindFallback(type, literal);
    if (literal.kind === Kind.Null) return required ? nullError() : nil;

    if (nullable.kind === Kind.ListType) {
      const item = nullable.type;
      if (literal.kind !== Kind.List) return bindFallback(type, literal);
      const items = literal.items.map(entry => entry.kind === Kind.Variable
        ? bindVariable(item, entry, item.kind === Kind.NonNullType ? nullError() : nil)
        : bindLiteral(item, entry));
      function evaluate(variables: ValueMap): CoercionResult {
        const values: unknown[] = [];
        for (let index = 0; index < items.length; index++) {
          const bound = items[index];
          const result = typeof bound === 'function' ? bound(variables) : bound;
          if (!result.ok) return atInput(result, index);
          values.push(result.value);
        }
        return success(values);
      }
      return items.some(bound => typeof bound === 'function') ? evaluate : evaluate(EMPTY_VALUES);
    }

    if (named?.kind === Kind.InputObjectType) {
      const fields = named.fieldMap;
      if (literal.kind !== Kind.Object || named.isOneOf || fields.size !== named.fields.length) {
        return bindFallback(type, literal);
      }
      const supplied = new Map<string, Value>();
      for (const field of literal.fields) {
        if (supplied.has(field.name) || !fields.has(field.name)) return bindFallback(type, literal);
        supplied.set(field.name, field.value);
      }
      return bindValues(named.fields.map(field => [
        field.name, bindSlot(field, supplied.get(field.name)),
      ]));
    }
    return isPureLeaf(named) ? compileType(type)(literal, EMPTY_VALUES) : bindFallback(type, literal);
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

  function bindSlot(definition: Definition, literal: Value | undefined): Bound {
    const { type, defaultValue } = definition;
    if (literal !== undefined && literal.kind !== Kind.Variable) return bindLiteral(type, literal);
    if (defaultValue === null) {
      if (literal !== undefined) return bindVariable(type, literal);
      const nullable = type.kind === Kind.NonNullType ? type.type : type;
      if (nullable.kind !== Kind.ListType && inputType(schema, nullable) === undefined) {
        return compileType(type)(undefined);
      }
      return type.kind === Kind.NonNullType ? nullError() : absent;
    }
    const coerce = compileSlot(definition);
    const omitted = isPureLeaf(inputType(schema, type))
      ? coerce(undefined, EMPTY_VALUES)
      : () => coerce(undefined, EMPTY_VALUES);
    return literal === undefined ? omitted : bindVariable(type, literal, omitted);
  }

  return { compileType, compileSlot, bindSlot };
}
