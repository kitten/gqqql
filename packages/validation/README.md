# @gqqql/validation

`@gqqql/validation` checks operations and fragments against a native schema
using the [GraphQL validation rules](https://spec.graphql.org/September2026/#sec-Validation).

## Implementation

You can check saved queries against a new schema before deploying it, or
validate an incoming operation before running resolvers. The rules share
a traversal of the document. Each call gets a fresh context
with a shared fragment index and the current position in the schema.

An application rule can skip a subtree or stop early without interrupting
other visitors. See [LLP 0008](https://github.com/kitten/gqqql/blob/main/llp/0008-validation.guide.md)
for rule ordering and [LLP 0017](https://github.com/kitten/gqqql/blob/main/llp/0017-feature-profiles.guide.md)
for checks that depend on schema features.

## Quick start

A storefront still requests `price` after the catalog schema drops the field.
Check the saved query without fetching any products.

```sh
pnpm add @gqqql/validation @gqqql/query-parser @gqqql/schema @gqqql/schema-parser
```

In an ES module project with Node.js 24, save the program as `example.ts`
and run `pnpm exec node example.ts`.

```ts
import { parse } from '@gqqql/query-parser';
import { schemaFromSDL } from '@gqqql/schema';
import { parseSchema } from '@gqqql/schema-parser';
import { validate } from '@gqqql/validation';

const schema = schemaFromSDL(parseSchema(`
  type Query { product: Product }
  type Product { name: String! }
`));
const document = parse('{ product { name price } }');
for (const error of validate(schema, document)) {
  console.log(error.message);
}
```

```text
Field price is not defined on Product.
```

If you’re [building from source](https://github.com/kitten/gqqql/blob/main/README.md#building-from-source),
save the program as `packages/validation/example.ts` instead and run
`pnpm exec node packages/validation/example.ts` from the repository root.

## Behavior

### Choosing which checks to run

Use `additionalRules` to run your own checks alongside the standard ones.
Passing `rules` replaces the standard checks. For example,
`rules: [specifiedRules.fieldSelections]` checks field selections alone,
so an empty result tells you nothing about unused variables.

### Stopping early

`maxErrors: 0` and `rules: []` both skip validation and return an empty
array. A separate limit on field merging can end validation with a single
`Validation aborted.` error. If messages and coordinates exhaust the
[text budget](https://github.com/kitten/gqqql/blob/main/packages/validation/src/validate.ts),
earlier errors remain and the abort message appears last.

## API Reference

### `validate(schema: Schema, document: ValidationDocument, options?: ValidationOptions): readonly ErrorRecord[]`

Returns errors in report order, with schema coordinates where available.
The default checks reflect the schema’s enabled features. To check the schema
itself, use [`validateSchema`](https://github.com/kitten/gqqql/blob/main/packages/schema/README.md).

### `ValidationDocument`

A parsed `Document<ExecutableDefinition | TypeSystemDefinition>`. The
standard checks report type system definitions as non-executable.

### `ValidationOptions`

| Setting | Purpose | Default |
| --- | --- | --- |
| `maxErrors` | Stop after this many errors. Invalid counts throw `RangeError`. | `Infinity` |
| `scalars` | Check custom scalar literals with [coercion hooks](https://github.com/kitten/gqqql/blob/main/packages/values/README.md). | No custom hooks |
| `rules` | Replace the rule list. | Standard checks for the schema |
| `additionalRules` | Append checks to the standard ones. | No extra checks |

`maxErrors` accepts a non-negative safe integer or `Infinity`. The two
rule options are mutually exclusive.

### `ValidationRule = (context: RuleContext) => Visitor`

Create any per-call state inside the rule function. The returned
[visitor](https://github.com/kitten/gqqql/blob/main/packages/visitor/README.md) can implement `enter`,
`leave` or both.

### `RuleContext`

`document` includes every definition. `executableDocument` contains only
operations and fragments, and `fragments` indexes the fragments by name.
During a visit, `definition` gives the enclosing operation or fragment and
`definitionChild` its immediate child on the current path.

Call `report(message: string, coordinate?: string)` to add an error. The
[context declaration](https://github.com/kitten/gqqql/blob/main/packages/validation/src/context.ts)
lists the available schema and traversal state.

### `Frame`

`context.frame` describes the current node and `context.parent` the enclosing
node. Use `frame.parentType` to distinguish fields with the same name
on different objects.

### `InputPosition`

When `frame.input` is present, `type` is the expected input type and
`defaultValue` is a constant literal or `null` for no default. The optional
`coordinate` locates the input in the schema. `oneOf` marks OneOf fields.

### `specifiedRules: Readonly<Record<keyof typeof registrations, ValidationRule>>`

The [registrations for built-in rules](https://github.com/kitten/gqqql/blob/main/packages/validation/src/validate.ts)
are indexed by name. Replacing the defaults with `Object.values(specifiedRules)`
omits the extra checks for incremental delivery.

### `singletonListVariableUsages: ValidationRule`

Replace `specifiedRules.allVariableUsagesAreAllowed` with this rule to
accept an `Int` variable where `[Int]` is expected. It also handles nested
lists. Adding it alongside the standard rule still produces an error.

### `strictVariableUsages: ValidationRule`

Rejects a nullable variable in a non-null position or a OneOf field even
when the variable or input position has a default.
