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

See [LLP 0008](../../llp/0008-validation.guide.md) for validation and
[LLP 0017](../../llp/0017-feature-profiles.guide.md) for feature-aware rules.

## API Reference

All exports below come from `@gqqql/validation`. `ErrorRecord` is defined by
[`@gqqql/errors`](../errors/README.md), AST types by
[`@gqqql/ast`](../ast/README.md), and visitor hooks by
[`@gqqql/visitor`](../visitor/README.md). `Schema`, `OutputType`, `Field` and
`Directive` are schema metadata; `ScalarHooks` and `prepareLiteralCoercion` are
from [`@gqqql/values`](../values/README.md). Internal `AdmissionPolicy` and
`standardGrammar` are defined in [admission.ts](src/admission.ts) and
[index.ts](src/index.ts), respectively.

### `validate`

```ts
export declare function validate(schema: Schema, document: ValidationDocument, options?: ValidationOptions): readonly ErrorRecord[];
```

Returns validation errors in traversal/rule order. With no options it runs the standard schema-profile-aware rules. An explicit `rules` list replaces the defaults; `[]` or `maxErrors: 0` returns no errors.

- `schema`: native schema metadata.
- `document`: parsed native executable/combined document.
- `options`: optional settings described by the declared options type.

[Source](src/index.ts)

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

[Source](src/context.ts)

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
interface Frame extends AdmissionFrame {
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
  readonly checkScalarLiteral?: (name: string, literal: Value) => void;
  readonly compareFields?: () => void;
  readonly mergeComparisonLimit?: number;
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
- `checkScalarLiteral`: internal custom scalar literal diagnostic hook.
- `compareFields`: internal field-comparison accounting hook.
- `mergeComparisonLimit`: internal field-merge budget.
- `report`: append a diagnostic with optional coordinate.

[Source](src/context.ts)

### `ValidationRule`

```ts
export type ValidationRule = (context: RuleContext) => Visitor;
```

A rule factory receiving fresh validation context and returning enter/leave visitor hooks.

[Source](src/context.ts)

### `singletonListVariableUsages`

```ts
type RuleHook = NonNullable<Visitor['enter']>;
type BuiltInVisitor = { [K in keyof Visitor]: (...args: Parameters<RuleHook>) => typeof Next };
type BuiltInValidationRule = (context: RuleContext) => BuiltInVisitor;
export declare const singletonListVariableUsages: BuiltInValidationRule;
```

Alternative variable-usage rule allowing singleton-to-list compatibility in addition to standard default-value handling. It is not installed by default.

- `context`: this validation call's `RuleContext`.
- Returns a visitor whose hooks continue traversal with `Next`.

[Source](src/references.ts)

### `strictVariableUsages`

```ts
export declare const strictVariableUsages: BuiltInValidationRule;
```

Alternative variable-usage rule that disallows the nullable-variable/default-value exception at non-null or OneOf positions. It is not installed by default.

- `context`: this validation call's `RuleContext`.
- Returns a visitor whose hooks continue traversal with `Next`.

[Source](src/references.ts)

### `ValidationDocument`

```ts
export type ValidationDocument = Document<ExecutableDefinition | TypeSystemDefinition>;
```

Combined native document shape accepted by executable validation; type-system definitions can be reported as non-executable.

[Source](src/index.ts)

### `ValidationOptions`

```ts
export interface ValidationOptions {
  readonly rules?: readonly ValidationRule[];
  readonly maxErrors?: number;
  readonly scalars?: ReadonlyMap<string, ScalarHooks>;
  readonly literalCoercion?: ReturnType<typeof prepareLiteralCoercion>['check'];
  readonly literalError?: (issue: ErrorRecord, literal: Value) => ErrorRecord;
  readonly compareFields?: () => void;
  readonly admission?: AdmissionPolicy;
  readonly [standardGrammar]?: true;
}
```

Optional rule selection, error cap and custom-scalar hooks. Other exposed members are currently annotated `@internal` integration hooks.

- `rules`: replacement visitor-rule factories.
- `maxErrors`: non-negative safe integer or Infinity; default Infinity. Other numbers throw RangeError.
- `scalars`: scalar hooks keyed by scalar name.
- `literalCoercion`: internal prepared literal checker.
- `literalError`: internal source-backed literal error enrichment hook.
- `compareFields`: internal field-comparison accounting hook.
- `admission`: internal runner admission policy.
- `[standardGrammar]`: internal symbol-keyed marker for a standard-grammar document.

[Source](src/index.ts)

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

Frozen name-to-rule map. Passing `Object.values(specifiedRules)` explicitly configures those rule factories; it replaces the optimized default schedule.

[Source](src/index.ts)
