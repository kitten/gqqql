# @gqqql/validation

Validate executable GraphQL documents against a native schema. Use standalone
validation for embedding individual phases; the native runner integrates it
with request admission and caching.

```sh
pnpm add @gqqql/validation @gqqql/query-parser @gqqql/schema @gqqql/schema-parser
```

```ts
import { parse } from '@gqqql/query-parser';
import { schemaFromSDL } from '@gqqql/schema';
import { parseSchema } from '@gqqql/schema-parser';
import { validate } from '@gqqql/validation';

const schema = schemaFromSDL(parseSchema('type Query { hello: String! }'));
const document = parse('{ hello }');
console.log(validate(schema, document)); // []
```

## Implementation

Default validation schedules rule hooks by node kind. Configured rule arrays
replace that schedule and run through composed visitors with independent
traversal control. Each invocation has fresh context and rule state. Errors
are native records, with coordinates where available, rather than thrown
`GraphQLError` objects. Schema validation belongs to `@gqqql/schema`.

See [LLP 0008](https://github.com/kitten/gqqql/blob/main/llp/0008-validation.guide.md) for validation and
[LLP 0017](https://github.com/kitten/gqqql/blob/main/llp/0017-feature-profiles.guide.md) for feature-aware rules.

## API Reference

Declarations and supporting aliases are available through the
[source entrypoint](https://github.com/kitten/gqqql/blob/main/packages/validation/src/index.ts).

The signatures below omit internal integration hooks. All exports come from `@gqqql/validation`. `ErrorRecord` is defined by
[`@gqqql/errors`](https://github.com/kitten/gqqql/blob/main/packages/errors/README.md), AST types by
[`@gqqql/ast`](https://github.com/kitten/gqqql/blob/main/packages/ast/README.md), and visitor hooks by
[`@gqqql/visitor`](https://github.com/kitten/gqqql/blob/main/packages/visitor/README.md). `Schema`, `OutputType`, `Field` and
`Directive` are schema metadata; `ScalarHooks` comes from [`@gqqql/values`](https://github.com/kitten/gqqql/blob/main/packages/values/README.md).

### `validate(schema: Schema, document: ValidationDocument, options?: ValidationOptions): readonly ErrorRecord[]`

Returns validation errors in traversal/rule order. With no options it runs the standard schema-profile-aware rules. An explicit `rules` list replaces the defaults; `[]` or `maxErrors: 0` returns no errors.

Standalone field merging bounds expansion and comparison work across the
document. Exhausting this budget returns a single `Validation aborted.` error.
Validation shortens long document names in generated messages. Messages and coordinates,
including scalar rejections, share a [text budget](https://github.com/kitten/gqqql/blob/main/packages/validation/src/validate.ts)
independent of `maxErrors`. Even distinct errors can exhaust it. Validation
then retains the earlier errors and ends with `Validation aborted.`.

- `document`: parsed native executable/combined document.

### `InputPosition`

```ts
export interface InputPosition {
  readonly type: TypeRef;
  readonly defaultValue: ConstValue | null;
  readonly coordinate?: string;
  readonly oneOf?: boolean;
}
```

Expected type/default and optional coordinate/OneOf context for a value in the document.

- `type`: the expected or exposed type reference.
- `defaultValue`: default literal/source, or null when absent.
- `coordinate`: schema coordinate associated with a diagnostic or expected input.
- `oneOf`: whether this input position belongs to a OneOf field.

### `RuleContext`

```ts
type SchemaField = import('@gqqql/schema').Field;
interface AdmissionFrame {
  parentType?: OutputType;
  field?: SchemaField;
  admissionDepth?: number;
  admissionLists?: number;
  admissionRepeats?: number;
  admissionIntrospection?: boolean;
  admissionParent?: AdmissionFrame;
}
export interface Frame extends AdmissionFrame {
  node: Node;
  directive?: Directive;
  input?: InputPosition;
  owner?: string;
}
export interface RuleContext {
  readonly schema: Schema;
  readonly document: Document<ExecutableDefinition | TypeSystemDefinition>;
  readonly executableDocument: Document;
  readonly fragments: ReadonlyMap<string, Fragment>;
  readonly definition: ExecutableDefinition | undefined;
  readonly definitionChild: Node | undefined;
  readonly fragmentArguments: boolean;
  readonly frame: Readonly<Frame>;
  readonly parent: Readonly<Frame> | undefined;
  report(message: string, coordinate?: string): void;
}
```

Per-validation schema position, definition/fragment indexes and diagnostic sink passed to a rule factory. `frame` and `parent` expose the active traversal frames.

- `schema`: native schema for this validation.
- `document`: input document, including any type-system definitions.
- `executableDocument`: executable definitions selected from the input.
- `fragments`: fragment definitions indexed by name.
- `definition`: current operation/fragment definition, when entered.
- `definitionChild`: current child immediately beneath that definition.
- `fragmentArguments`: whether this document uses enabled fragment arguments.
- `frame`: current schema-position frame.
- `parent`: preceding frame, when present.
- `report`: append a diagnostic with optional coordinate.

### `ValidationRule`

```ts
export type ValidationRule = (context: RuleContext) => Visitor;
```

A rule factory receiving fresh validation context and returning enter/leave visitor hooks.

### `singletonListVariableUsages`

```ts
export declare const singletonListVariableUsages: ValidationRule;
```

Alternative variable-usage rule allowing singleton-to-list compatibility in addition to standard default-value handling. It is not installed by default.

### `strictVariableUsages`

```ts
export declare const strictVariableUsages: ValidationRule;
```

Alternative variable-usage rule that disallows the nullable-variable/default-value exception at non-null or OneOf positions. It is not installed by default.

### `ValidationDocument`

```ts
export type ValidationDocument = Document<ExecutableDefinition | TypeSystemDefinition>;
```

Combined native document shape accepted by executable validation; type-system definitions can be reported as non-executable.

### `ValidationOptions`

```ts
export type ValidationOptions = {
  readonly maxErrors?: number;
  readonly scalars?: ReadonlyMap<string, ScalarHooks>;
} & (
  | { readonly rules?: readonly ValidationRule[]; readonly additionalRules?: never }
  | { readonly rules?: never; readonly additionalRules?: readonly ValidationRule[] }
);
```

Optional rule selection, error cap and custom-scalar hooks.

- `rules` replaces the default schedule.
- `additionalRules` appends to the default schedule. Choose one of these options.
- `maxErrors`: non-negative safe integer or Infinity; default Infinity. Other numbers throw RangeError.
- `scalars`: scalar hooks keyed by scalar name. A rejection diagnostic bounds the rendered literal and hook message separately, marking shortened text with `... (truncated)`.
### `specifiedRules`

```ts
export declare const specifiedRules: Readonly<Record<
  "executableDefinitions"
  | "operationTypeExistence"
  | "operationNameUniqueness"
  | "loneAnonymousOperation"
  | "singleRootField"
  | "fieldSelections"
  | "fieldSelectionMerging"
  | "leafFieldSelections"
  | "argumentNames"
  | "argumentUniqueness"
  | "requiredArguments"
  | "fragmentNameUniqueness"
  | "fragmentSpreadTypeExistence"
  | "fragmentsOnCompositeTypes"
  | "fragmentsMustBeUsed"
  | "fragmentSpreadTargetDefined"
  | "fragmentSpreadsMustNotFormCycles"
  | "fragmentSpreadIsPossible"
  | "valuesOfCorrectType"
  | "inputObjectFieldNames"
  | "inputObjectFieldUniqueness"
  | "inputObjectRequiredFields"
  | "directivesAreDefined"
  | "directivesAreInValidLocations"
  | "directivesAreUniquePerLocation"
  | "variableUniqueness"
  | "variablesAreInputTypes"
  | "allVariableUsesDefined"
  | "allVariablesUsed"
  | "allVariableUsagesAreAllowed",
  ValidationRule
>>;
```

Readonly name-to-rule map. Passing `Object.values(specifiedRules)` explicitly configures those rule factories; it replaces the optimized default schedule.
