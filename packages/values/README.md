# @gqqql/values

Compile native GraphQL input, variable, argument and leaf-result coercion
plans. Use these when embedding execution or implementing custom scalar hooks.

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

Compiled plans reuse type metadata while request values remain separate.
Evaluation returns the first coercion failure as data. `undefined` means an
omitted input; explicit `null` is retained. Coerced maps have a null prototype.
Input errors can carry `extensions.inputPath`; response paths and coordinates
are supplied by execution. Enum values use their declared names.

Plans assume a validated schema; argument plans also assume executable
validation has checked argument names, uniqueness and variable types. See
[LLP 0009](../../llp/0009-execution.guide.md#field-plans) for coercion and hooks.

## API Reference

All exports below come from `@gqqql/values`. `TypeRef`, `Value`,
`InputValueDefinition`, `VariableDefinition`, `Argument` and `ScalarType` come
from [`@gqqql/ast`](../ast/README.md); `Schema` and `Enum` come from
[`@gqqql/schema`](../schema/README.md).

### `compileInputCoercion`

```ts
export declare function compileInputCoercion(schema: Schema, type: TypeRef, options?: CoercionOptions): InputCoercionPlan;
```

Compiles runtime and AST-literal coercion for an input type. Returns an `InputCoercionPlan` reusable with different inputs.

- `schema`: native schema metadata.
- `type`: native input type reference.
- `options.scalars`: optional custom scalar hook map keyed by scalar name.

[Source](src/index.ts)

### `compileVariableCoercion`

```ts
export declare function compileVariableCoercion(schema: Schema, definitions: readonly VariableDefinition[], options?: CoercionOptions): VariableCoercionPlan;
```

Compiles variable definitions, including defaults, into a plan accepting raw request variables.

- `schema`: native schema metadata.
- `options.scalars`: optional custom scalar hook map keyed by scalar name.
- `definitions`: variable or input-value definitions in declaration order.

[Source](src/index.ts)

### `compileArgumentCoercion`

```ts
export declare function compileArgumentCoercion(schema: Schema, definitions: readonly (InputValueDefinition | VariableDefinition)[], args: readonly Argument[], options?: CoercionOptions): ArgumentCoercionPlan;
```

Compiles provided argument ASTs against field, directive or fragment parameter definitions. Its evaluation receives already-coerced variables.

- `schema`: native schema metadata.
- `options.scalars`: optional custom scalar hook map keyed by scalar name.
- `definitions`: variable or input-value definitions in declaration order.
- `args`: authored argument AST nodes.

[Source](src/index.ts)

### `compileLeafResultCoercion`

```ts
export declare function compileLeafResultCoercion(type: Enum | ScalarType, options?: CoercionOptions): LeafResultCoercionPlan;
```

Compiles a non-null scalar/enum leaf result coercer. Nullable/list/object completion belongs to execution.

- `type`: native enum or scalar definition; wrappers and nullability are handled by execution.
- `options.scalars`: optional custom scalar hook map keyed by scalar name.

[Source](src/index.ts)

### `CoercionFailure`

```ts
export type CoercionFailure = { readonly ok: false; readonly error: ErrorRecord };
```

Coercion failure branch. Its native error may contain an input path or a thrown scalar-hook cause.

- `ok`: always `false`.
- `error`: the first native coercion error.

[Source](src/result.ts)

### `CoercionResult`

```ts
export type CoercionResult<T = unknown> =
  | { readonly ok: true; readonly value: T }
  | CoercionFailure;
```

Discriminated success/failure union returned by coercion evaluations.

- `ok: true`: `value` contains the coerced value, which can be `undefined` for omission.
- `ok: false`: `error` contains a native `ErrorRecord`.

[Source](src/result.ts)

### `ErrorRecord`

```ts
export interface ErrorRecord {
  readonly message: string;
  readonly locations?: readonly SourceLocation[];
  readonly path?: readonly (string | number)[];
  readonly coordinate?: string;
  readonly extensions?: Readonly<Record<string, unknown>>;
  readonly cause?: unknown;
}
```

Re-exported native error-record type from `@gqqql/errors`.

- `message`: diagnostic text.
- `locations`: optional explicit source positions (`SourceLocation` from `@gqqql/errors`).
- `path`: response path when assigned by execution.
- `coordinate`: schema coordinate associated with a diagnostic or expected input.
- `extensions`: extra response/error metadata, including inputPath when supplied.
- `cause`: original thrown scalar/resolver value when retained.

[Source](../errors/src/index.ts)

### `ValueMap`

```ts
type ReadonlyInput<T> = T extends (...args: never[]) => unknown ? T
  : T extends object ? { readonly [Key in keyof T]: ReadonlyInput<T[Key]> }
  : T;
export type ValueMap<T = Record<string, unknown>> = ReadonlyInput<T>;
```

Recursively readonly input map. The private `ReadonlyInput` helper leaves function types unchanged and recursively makes object properties readonly.

[Source](src/result.ts)

### `EMPTY_VALUES`

```ts
export declare const EMPTY_VALUES: ValueMap;
```

Frozen empty null-prototype value map used when no variables or arguments are supplied.

[Source](src/result.ts)

### `CoercionOptions`

```ts
export interface CoercionOptions {
  readonly scalars?: ReadonlyMap<string, ScalarHooks>;
}
```

Custom scalar hook registry keyed by scalar name.

- `scalars`: scalar hooks keyed by scalar name.

[Source](src/scalars.ts)

### `ScalarHooks`

```ts
export interface ScalarHooks {
  readonly coerceInput?: (value: unknown) => unknown;
  readonly coerceLiteral?: (literal: Value, variables: ValueMap) => unknown;
  readonly coerceConstant?: (literal: Value) => unknown;
  readonly coerceResult?: (value: unknown) => unknown;
}
```

Custom scalar coercion callbacks. Returning `undefined` rejects an input; thrown values become failure causes. Missing required hooks also produce failures. `coerceConstant` is currently annotated `@internal`.

- `coerceInput(value)`: convert a supplied transport value to an internal scalar value.
- `coerceLiteral(literal, variables)`: convert an AST literal using the already-coerced variable map.
- `coerceConstant`: internal constant-literal hook.
- `coerceResult`: convert a resolver internal value to its scalar result.

[Source](src/scalars.ts)

### `coerceVariables`

```ts
export declare function coerceVariables(schema: Schema, definitions: readonly VariableDefinition[], variables?: ValueMap, options?: CoercionOptions): CoercionResult<ValueMap>;
```

Currently annotated `@internal`. Direct variable coercion without first creating a public variable plan; returns the same success/failure union.

- `schema`: native schema metadata.
- `options.scalars`: optional custom scalar hook map keyed by scalar name.
- `definitions`: variable or input-value definitions in declaration order.
- `variables`: raw request variable map for direct variable coercion.

[Source](src/input.ts)

### `builtinPropertyResultCoercers`

```ts
export declare const builtinPropertyResultCoercers: Readonly<{ canonicalBooleanResult: (value: unknown) => boolean; canonicalIDResult: (value: unknown) => string; canonicalIntResult: (value: unknown) => number; canonicalStringResult: (value: unknown) => string; }>;
```

Currently annotated `@internal`. Frozen property-result fast-path functions. Invalid inputs throw native error records rather than returning `CoercionResult`.

[Source](src/scalars.ts)

### `prepareLiteralCoercion`

```ts
export declare function prepareLiteralCoercion(hooks: ReadonlyMap<string, ScalarHooks>): { readonly scalars: ReadonlyMap<string, ScalarHooks>; check(name: string, literal: Value): CoercionResult | undefined; };
```

Currently annotated `@internal`. Prepares cached constant-literal checks. `check` returns `undefined` for an unavailable literal hook or variable-dependent literal; successful checks can provide reusable scalar hooks.

- `hooks`: scalar-name-to-hook map.

[Source](src/scalars.ts)

### `InputCoercionPlan`

```ts
export interface InputCoercionPlan {
  coerceInput(value: unknown): CoercionResult;
  coerceLiteral(value: Value, variables?: ValueMap): CoercionResult;
}
```

Reusable input-type coercion plan.

- `coerceInput`: coerce a runtime value; undefined represents omission.
- `coerceLiteral`: coerce an AST value with an optional already-coerced variable map.

[Source](src/index.ts)

### `VariableCoercionPlan`

```ts
export interface VariableCoercionPlan {
  coerce(variables?: ValueMap): CoercionResult<ValueMap>;
}
```

Reusable variable-definition coercion plan.

- `coerce`: coerce raw variables, applying variable defaults; omitted variables use an empty map. Returns `CoercionResult`.

[Source](src/index.ts)

### `ArgumentCoercionPlan`

```ts
export interface ArgumentCoercionPlan {
  coerce(variables?: ValueMap): CoercionResult<ValueMap>;
}
```

Reusable argument-binding coercion plan.

- `coerce`: bind argument literals and already-coerced variables; omitted variables use an empty map. Returns `CoercionResult`.

[Source](src/index.ts)

### `LeafResultCoercionPlan`

```ts
export interface LeafResultCoercionPlan {
  coerce(value: unknown): CoercionResult;
}
```

Reusable scalar/enum result coercion plan.

- `coerce`: coerce one non-null scalar/enum resolver result. Returns `CoercionResult`.

[Source](src/index.ts)
