# @gqqql/values

`@gqqql/values` applies GraphQL’s [input](https://spec.graphql.org/September2026/#sec-Input-Objects) and
[scalar coercion](https://spec.graphql.org/September2026/#sec-Scalars) rules to request values, literals and resolver results.

## Implementation

A saved query accepts different variables on each request, but its argument
definitions stay the same. Compile the definitions once and reuse the
plan for each request. You can also compile a single
input type to check values outside the executor.

Plans assume a valid schema. Argument plans rely on document validation to
check argument names, uniqueness and variable types.

## Quick start

A client can leave out the page size to get the schema default. What happens
if it sends `null`?

```sh
pnpm add @gqqql/values @gqqql/schema @gqqql/schema-parser @gqqql/ast
```

```ts
import { schemaFromSDL, typeRef } from '@gqqql/schema';
import { parseSchema } from '@gqqql/schema-parser';
import { compileInputCoercion } from '@gqqql/values';

const schema = schemaFromSDL(parseSchema(`
  input Page { size: Int! = 20 }
  type Query { books(page: Page): [String!]! }
`));
const page = compileInputCoercion(schema, typeRef('Page!'));

for (const input of [{}, { size: null }, { size: 12 }]) {
  const result = page.coerceInput(input);
  console.log(result.ok ? JSON.stringify(result.value) : result.error.extensions?.inputPath);
}

// {"size":20}
// [ 'size' ]
// {"size":12}
```

## Behavior

### Omitted and null inputs

A default applies when you omit a property or pass `undefined`. An explicit
`null` stays `null` for a nullable input and fails for a non-null input.
In the example, `[ 'size' ]` points to the field that rejected `null`.

### Custom scalars

The built-in scalars have fixed conversions. For a custom scalar, supply a
hook for each conversion you use. A JSON variable goes through `coerceInput`,
while a literal in the query goes through `coerceLiteral`. A missing hook
fails the conversion.

## API Reference

The syntax types come from [`@gqqql/ast`](https://github.com/kitten/gqqql/blob/main/packages/ast/README.md).
[`@gqqql/schema`](https://github.com/kitten/gqqql/blob/main/packages/schema/README.md) supplies `Schema` and `Enum`.

### `compileInputCoercion(schema: Schema, type: TypeRef, options?: CoercionOptions): InputCoercionPlan`

The plan handles list and non-null wrappers as well as defaults on input
object fields.

### `InputCoercionPlan`

Use `coerceInput(value: unknown)` for a runtime value or
`coerceLiteral(value: Value, variables?: ValueMap)` for a parsed value.
Both return a `CoercionResult`. If you omit the variable map,
`coerceLiteral` uses `EMPTY_VALUES`.

### `compileVariableCoercion(schema: Schema, definitions: readonly VariableDefinition[], options?: CoercionOptions): VariableCoercionPlan`

Only variables declared by the operation appear in the output, even if
the client supplied extra keys.

### `VariableCoercionPlan`

`coerce(variables?: ValueMap): CoercionResult<ValueMap>` applies variable
defaults, starting with an empty map when you omit the argument.

### `compileArgumentCoercion(schema: Schema, definitions: readonly (InputValueDefinition | VariableDefinition)[], args: readonly Argument[], options?: CoercionOptions): ArgumentCoercionPlan`

Matches argument nodes to field, directive or fragment parameter definitions.
The same plan can bind the arguments for several executions.

### `ArgumentCoercionPlan`

`coerce(variables?: ValueMap): CoercionResult<ValueMap>` combines literal
arguments with already coerced variables. The map defaults to empty.

### `compileLeafResultCoercion(type: Enum | ScalarType, options?: CoercionOptions): LeafResultCoercionPlan`

Compiles the last conversion before a scalar or enum reaches the response.
Enum results must match a name declared in the schema.

### `LeafResultCoercionPlan`

`coerce(value: unknown): CoercionResult` takes one non-null result.
The executor handles lists, objects and null propagation.

### `CoercionResult<T = unknown>`

```ts
import type { CoercionFailure } from '@gqqql/values';

export type CoercionResult<T = unknown> =
  | { readonly ok: true; readonly value: T }
  | CoercionFailure;
```

Check `ok` before reading `value`. An omitted input can succeed with
`value: undefined`.

### `CoercionFailure`

Coercion stops at the first failure. Its `error` can include
`extensions.inputPath` with field names and list indices within the input.

### `ErrorRecord`

Re-exported from [`@gqqql/errors`](https://github.com/kitten/gqqql/blob/main/packages/errors/README.md).
A scalar hook that throws leaves the thrown value in `cause`.

### `ValueMap<T = Record<string, unknown>>`

The input map and nested properties are read-only. Coerced maps have a
null prototype, so use `Object.hasOwn` to check for a key.

### `EMPTY_VALUES: ValueMap`

The shared empty map for calls without arguments or variables.

### `CoercionOptions`

The optional `scalars` map associates schema type names with `ScalarHooks`.
By default there are no custom hooks.

The optional `enumValues` accepts a map or a [compiled snapshot](#compileenumvaluesschema-values).
The map type is `EnumValues`, an alias for
`ReadonlyMap<string, ReadonlyMap<string, string>>`. It maps public members
to internal strings by enum type. Each plan snapshots the maps when
compiled. Members you leave out keep their public names.
Use distinct internal strings within each type, including those unchanged
names. A leaf result plan checks only the supplied type. Schema-based plans
check every entry. Invalid mappings throw `TypeError`.

Pass public names to `coerceInput` and the variable plan. Pass the resulting
coerced variables to `coerceLiteral` or the argument plan. The result plan
converts internal strings back to public names.

### `compileEnumValues(schema, values)`

Pass a native schema and an `EnumValues` map. The function validates all
entries and returns a `CompiledEnumValues` snapshot. Use it as `enumValues`
across plans and executions with the same schema. Later edits to either
map have no effect. Recompile after changing the schema or mappings.

### `ScalarHooks`

```ts
import type { Value } from '@gqqql/ast';
import type { ValueMap } from '@gqqql/values';

export interface ScalarHooks {
  readonly coerceInput?: (value: unknown) => unknown;
  readonly coerceLiteral?: (literal: Value, variables: ValueMap) => unknown;
  readonly coerceResult?: (value: unknown) => unknown;
}
```

A hook can reject a value by returning `undefined` or throwing. `coerceResult`
converts the resolver result to its external representation. Returning
`null` from that hook also fails the conversion.
