# @gqqql/validation

Check a GraphQL document against a native schema before execution.
Call `validate` directly or let the native runner validate incoming requests.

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

Each call creates a fresh context for the rules. The validator runs checks
for each kind of node as it walks the document. A custom visitor can skip a
subtree or stop early without interrupting the other visitors.

`validate` returns error records with schema coordinates where available.
To check the schema itself, use `validateSchema` from `@gqqql/schema`.

See [LLP 0008](https://github.com/kitten/gqqql/blob/main/llp/0008-validation.guide.md) for validation and
[LLP 0017](https://github.com/kitten/gqqql/blob/main/llp/0017-feature-profiles.guide.md) for feature-aware rules.

## API Reference

The [package entry point](https://github.com/kitten/gqqql/blob/main/packages/validation/src/index.ts)
exports the functions and types below. The signatures refer to error records
from [`@gqqql/errors`](https://github.com/kitten/gqqql/blob/main/packages/errors/README.md),
syntax nodes from [`@gqqql/ast`](https://github.com/kitten/gqqql/blob/main/packages/ast/README.md),
schema types from [`@gqqql/schema`](https://github.com/kitten/gqqql/blob/main/packages/schema/README.md),
visitor hooks from [`@gqqql/visitor`](https://github.com/kitten/gqqql/blob/main/packages/visitor/README.md)
and scalar hooks from [`@gqqql/values`](https://github.com/kitten/gqqql/blob/main/packages/values/README.md).

### `validate(schema: Schema, document: ValidationDocument, options?: ValidationOptions): readonly ErrorRecord[]`

Returns errors in the order the rules report them. By default, the checks
reflect the features enabled on the schema. Passing `rules: []` or
`maxErrors: 0` returns an empty array without running any checks.

Two limits can end validation early. If field merging exceeds the document's
work limit, the only error is `Validation aborted.` If messages and coordinates
exceed the [text limit](https://github.com/kitten/gqqql/blob/main/packages/validation/src/validate.ts),
the earlier errors remain and `Validation aborted.` appears last. Both limits
apply independently of `maxErrors`. Generated messages shorten long names
from the document.

### `InputPosition`

```ts
export interface InputPosition {
  readonly type: TypeRef;
  readonly defaultValue: ConstValue | null;
  readonly coordinate?: string;
  readonly oneOf?: boolean;
}
```

Describes the type expected at a particular input position. `defaultValue`
holds the default literal or `null` if there is none. A diagnostic can use
`coordinate` to identify the input in the schema. `oneOf` marks fields of
OneOf input objects.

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

Each rule receives the schema and the original `document`. The
`executableDocument` contains only operations and fragments, and
`fragments` indexes the fragments by name. `fragmentArguments` indicates
whether the document uses fragment arguments.

During traversal, `frame` describes the current node and `parent` the
enclosing node. `definition` tracks the current operation or fragment,
and `definitionChild` tracks its immediate child on the current path.
Call `report(message, coordinate)` to add an error. The coordinate is optional.

### `ValidationRule`

```ts
export type ValidationRule = (context: RuleContext) => Visitor;
```

A rule takes a context and returns a visitor with `enter` or `leave` hooks, or both.

### `singletonListVariableUsages`

```ts
export declare const singletonListVariableUsages: ValidationRule;
```

This opt-in check allows a variable of type `Int` where `[Int]` is expected.
It also applies to nested lists and handles defaults like the standard check.

### `strictVariableUsages`

```ts
export declare const strictVariableUsages: ValidationRule;
```

With this option, a nullable variable fails validation in a non-null position
or a OneOf field even when the variable or input position has a default.

### `ValidationDocument`

```ts
export type ValidationDocument = Document<ExecutableDefinition | TypeSystemDefinition>;
```

A document can include type system definitions alongside operations and
fragments. The standard checks report those definitions as non-executable.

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

`rules` replaces the standard checks. `additionalRules` runs extra checks
after the standard ones on each node. The two options are mutually exclusive.

`maxErrors` defaults to `Infinity`. The validator accepts a non-negative
safe integer or `Infinity` and throws `RangeError` for other numbers.

`scalars` maps scalar names to coercion hooks. If a hook rejects a literal,
the error message limits the literal and the hook's message separately.
Each shortened part ends in `... (truncated)`.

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

A read-only map of built-in checks by name. For example, passing
`rules: [specifiedRules.fieldSelections]` checks field selections alone.
Unlike the default checks, `rules: Object.values(specifiedRules)` omits
the extra checks for incremental delivery.
