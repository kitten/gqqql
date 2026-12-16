# @gqqql/values

Convert request values and GraphQL literals to the types in a schema, or
convert resolver results to scalar and enum values. Compile a plan once
and reuse it with different inputs.

```sh
pnpm add @gqqql/values @gqqql/schema @gqqql/schema-parser
```

```ts
import { schemaFromSDL, typeRef } from '@gqqql/schema';
import { parseSchema } from '@gqqql/schema-parser';
import { compileInputCoercion } from '@gqqql/values';

const schema = schemaFromSDL(parseSchema('type Query { count: Int! }'));
const plan = compileInputCoercion(schema, typeRef('Int!'));
console.log(plan.coerceInput(42)); // { ok: true, value: 42 }
console.log(plan.coerceInput(null).ok); // false
```

## Implementation

Each call returns a coerced value or the first error. An input of
`undefined` counts as omitted, so a default can apply. An explicit `null`
stays `null` for a nullable type and fails for a non-null type. Coerced maps
have a null prototype. Enum values use the names declared in the schema.

An error can include `extensions.inputPath` to locate a nested input.
The executor supplies response paths and schema coordinates.

Plans assume a validated schema. Argument plans also assume that document
validation has checked argument names, uniqueness and variable types.
See [LLP 0009](https://github.com/kitten/gqqql/blob/main/llp/0009-execution.guide.md#field-plans) for coercion and hooks.

## API Reference

The [package entry point](https://github.com/kitten/gqqql/blob/main/packages/values/src/index.ts)
exports the public plans and hooks. `TypeRef`, `Value`,
`InputValueDefinition`, `VariableDefinition`, `Argument` and `ScalarType` come
from [`@gqqql/ast`](https://github.com/kitten/gqqql/blob/main/packages/ast/README.md). `Schema` and `Enum` come from
[`@gqqql/schema`](https://github.com/kitten/gqqql/blob/main/packages/schema/README.md).

### `compileInputCoercion(schema: Schema, type: TypeRef, options?: CoercionOptions): InputCoercionPlan`

Builds a plan that converts runtime values and parsed literals to the specified input type.

### `compileVariableCoercion(schema: Schema, definitions: readonly VariableDefinition[], options?: CoercionOptions): VariableCoercionPlan`

Compiles variable definitions into a plan that applies defaults for omitted variables.

### `compileArgumentCoercion(schema: Schema, definitions: readonly (InputValueDefinition | VariableDefinition)[], args: readonly Argument[], options?: CoercionOptions): ArgumentCoercionPlan`

Matches the arguments in the document to field, directive or fragment
parameter definitions. The plan takes variables that have already been coerced.

### `compileLeafResultCoercion(type: Enum | ScalarType, options?: CoercionOptions): LeafResultCoercionPlan`

Builds a plan for a single non-null scalar or enum result. The executor
handles nullability, lists and objects.

### `CoercionFailure`

```ts
export type CoercionFailure = { readonly ok: false; readonly error: ErrorRecord };
```

The error can include a path to the invalid input or a value thrown by a scalar hook.

### `CoercionResult`

```ts
export type CoercionResult<T = unknown> =
  | { readonly ok: true; readonly value: T }
  | CoercionFailure;
```

Check `ok` before reading the result. On success, `value` holds the coerced
value, which can be `undefined` for an omitted input. On failure, `error`
holds an `ErrorRecord`.

### `ErrorRecord`

```ts
export type { ErrorRecord } from '@gqqql/errors';
```

Re-exported from [`@gqqql/errors`](https://github.com/kitten/gqqql/blob/main/packages/errors/README.md).

### `ValueMap`

```ts
type ReadonlyInput<T> = T extends (...args: never[]) => unknown ? T
  : T extends object ? { readonly [Key in keyof T]: ReadonlyInput<T[Key]> }
  : T;
export type ValueMap<T = Record<string, unknown>> = ReadonlyInput<T>;
```

The map and its nested properties are read-only. Function types stay unchanged.

### `EMPTY_VALUES`

```ts
export declare const EMPTY_VALUES: ValueMap;
```

A shared empty map for calls without variables or arguments. It has a null prototype.

### `CoercionOptions`

```ts
export interface CoercionOptions {
  readonly scalars?: ReadonlyMap<string, ScalarHooks>;
}
```

`scalars` maps custom scalar names to their hooks.

### `ScalarHooks`

```ts
export interface ScalarHooks {
  readonly coerceInput?: (value: unknown) => unknown;
  readonly coerceLiteral?: (literal: Value, variables: ValueMap) => unknown;
  readonly coerceResult?: (value: unknown) => unknown;
}
```

A hook rejects a value by returning `undefined` or throwing. A thrown value
becomes the cause of the error. Coercion also fails if the required hook
is missing.

- `coerceInput` converts a request value to the scalar's internal representation.
- `coerceLiteral` reads a parsed literal and the coerced variables.
- `coerceResult` converts a resolver result to the scalar's external representation.

### `coerceVariables(schema: Schema, definitions: readonly VariableDefinition[], variables?: ValueMap, options?: CoercionOptions): CoercionResult<ValueMap>`

The executor imports this function from `@gqqql/values/internal` to coerce
request variables directly.

### `builtinPropertyResultCoercers`

```ts
export declare const builtinPropertyResultCoercers: Readonly<{ canonicalBooleanResult: (value: unknown) => boolean; canonicalIDResult: (value: unknown) => string; canonicalIntResult: (value: unknown) => number; canonicalStringResult: (value: unknown) => string; }>;
```

These helpers from `@gqqql/values/internal` convert property values to
built-in scalar results. On invalid input they throw an error record.

### Internal input plans

`checkLiteral` from `@gqqql/values/internal` checks a constant with the
configured scalar hook. It returns `undefined` if the hook is absent or
the literal contains variables. The enclosing `InputPlan` can reuse a
successful result at the same argument or default position.

### `InputCoercionPlan`

```ts
export interface InputCoercionPlan {
  coerceInput(value: unknown): CoercionResult;
  coerceLiteral(value: Value, variables?: ValueMap): CoercionResult;
}
```

`coerceInput` accepts a runtime value. `coerceLiteral` accepts a syntax
node and an optional map of coerced variables.

### `VariableCoercionPlan`

```ts
export interface VariableCoercionPlan {
  coerce(variables?: ValueMap): CoercionResult<ValueMap>;
}
```

`coerce` applies the variable definitions and their defaults to raw request
variables. With no argument, it starts with an empty map.

### `ArgumentCoercionPlan`

```ts
export interface ArgumentCoercionPlan {
  coerce(variables?: ValueMap): CoercionResult<ValueMap>;
}
```

`coerce` combines argument literals with values from the supplied map of
coerced variables. The map defaults to empty.

### `LeafResultCoercionPlan`

```ts
export interface LeafResultCoercionPlan {
  coerce(value: unknown): CoercionResult;
}
```

`coerce` converts one non-null resolver result to a scalar or enum value.

## Integration entrypoint

`@gqqql/values/internal` also exports `compileVariableArguments` and
`coerceVariableArguments` to bind field arguments to variables in the
current request.
