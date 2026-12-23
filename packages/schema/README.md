# @gqqql/schema

`@gqqql/schema` builds, checks and inspects native schemas for the
[GraphQL type system](https://spec.graphql.org/September2026/#sec-Type-System).

## Implementation

When you print a schema, the fields appear in declaration order. Validation
needs frequent lookups by name, so the schema also indexes those fields.
Looking up one field doesn’t require a scan of the entire list.

Start with a parsed document in GraphQL’s schema definition language (SDL),
construct definitions in code or import an introspection result.

## Quick start

Check a catalog schema and list the fields available on `Product`.

```sh
pnpm add @gqqql/schema @gqqql/schema-parser @gqqql/ast
```

```ts
import { createSchemaPointer, schemaFromSDL, validateSchema } from '@gqqql/schema';
import { parseSchema } from '@gqqql/schema-parser';

const schema = schemaFromSDL(parseSchema(`
  type Query { products: [Product!]! }
  type Product { id: ID!, name: String! }
`));
const errors = validateSchema(schema);
if (errors.length) throw new Error(errors[0].message);

const cursor = createSchemaPointer(schema, 'query');
cursor.selectField('products');
const product = cursor.current;
if (product && 'fields' in product) {
  console.log(product.fields.map(field => field.name).join(', ')); // id, name
}
```

The cursor follows `products` through the list and non-null wrappers to
`Product`. Calling `cursor.leave()` returns to `Query`.

## Behavior

### Reusing and extending a schema

Construction can share arrays and objects with your input. Treat both as
read-only so the indexes stay in sync. Pass the original to `extendSchema`
to preserve its feature settings and the boundaries between definitions
and extensions. You get a new schema and can keep serving the old one.

A copy made with object spread loses those boundaries. The package rebuilds
indexes from the visible types and directives. Validating the copy runs
the checks again.

### Field policies

The [native runner](https://github.com/kitten/gqqql/blob/main/packages/runtime/README.md) applies pagination,
bulk ID limits and optional operation cost checks. Calling `execute` directly
bypasses these checks. An object field’s own policy takes precedence over inherited interface
policies. If two applicable interfaces specify different policy objects,
provide a policy on the object to resolve the conflict.
[LLP 0018](https://github.com/kitten/gqqql/blob/main/llp/0018-runner-security.guide.md) covers enforcement.

## API Reference

The [schema model](https://github.com/kitten/gqqql/blob/main/packages/schema/src/model.ts)
extends definitions from [`@gqqql/ast`](https://github.com/kitten/gqqql/blob/main/packages/ast/README.md)
with indexes for validation and execution.

### `schemaFromSDL(input: SchemaDocument, options?: { readonly fieldPolicies?: Schema["fieldPolicies"]; }): SourceSchema`

Pass the document returned by [`parseSchema`](https://github.com/kitten/gqqql/blob/main/packages/schema-parser/README.md).
Use `validateSchema` on the result to include errors found during construction.

### `schemaFromConfig(config: SchemaConfig): SourceSchema`

Supply native definitions directly when the types come from another tool.
Omitting `roots` selects the conventional `Query`, `Mutation` and
`Subscription` types where present.

### `SchemaConfig`

```ts
import type { DirectiveDefinition, OperationKind } from '@gqqql/ast';
import type { Schema, TypeDefinition } from '@gqqql/schema';

export interface SchemaConfig {
  readonly types: readonly TypeDefinition[];
  readonly directives?: readonly DirectiveDefinition[];
  readonly roots?: Readonly<Partial<Record<OperationKind, string>>>;
  readonly description?: string | null;
  readonly fieldPolicies?: Schema['fieldPolicies'];
}
```

Only `types` is required. The description defaults to `null` and there
are no custom directives or field policies unless you supply them.

### `extendSchema(schema: Schema, extension: SchemaDocument, fieldPolicies?: Schema["fieldPolicies"]): Schema`

`extendSchema(schema: SourceSchema, extension: SchemaDocument, fieldPolicies?: Schema["fieldPolicies"]): SourceSchema`

Applies a parsed extension. Supplying `fieldPolicies` replaces the original
declarations. Omitting it preserves them. Inspect the result with
`validateSchema`, since extensions can introduce new errors.

### `validateSchema(schema: Schema, rules?: readonly SchemaValidationRule[]): readonly SchemaError[]`

Returns construction and validation errors. Without `rules`, the package
caches the full result for schemas it built. Selecting a subset of rules
leaves that cache intact. `validateSchema` can throw on malformed records.

### `schemaValidationRules: readonly SchemaValidationRule[]`

Lists the available check names, including those for construction errors.

### `SchemaValidationRule`

A [rule name](https://github.com/kitten/gqqql/blob/main/packages/schema/src/validate.ts)
you can use to select checks by diagnostic code.

### `SchemaError`

An [error record](https://github.com/kitten/gqqql/blob/main/packages/errors/README.md) with a string `code`.
Use the code to group diagnostics even when messages name different fields.

### `printSchema(schema: Schema): string`

Prints merged definitions as SDL. To inspect the original extension
boundaries, read `SourceSchema.source`.

### `Schema`

`types` and `directives` index definitions by name. `roots` maps operation
kinds to type names. `interfaceImplementations` lists the objects and
interfaces that implement each interface directly. `buildErrors` covers
construction alone.

### `SourceSchema`

`source` keeps declarations and extensions separate. `document` merges
them. Both properties are non-enumerable and load on first access.
[Code-first schemas](https://github.com/kitten/gqqql/blob/main/packages/builder/README.md) omit these views.

### `FieldPolicy`

Each key in `schema.fieldPolicies` is a coordinate such as `Query.products`.
For a configured policy, the runner uses these defaults.

| Setting | Purpose | Default |
| --- | --- | --- |
| `pagination.sizeArgument` | Name the argument that controls page size. | Required for pagination |
| `pagination.defaultSize` | Supply a missing page size. | 20 items |
| `pagination.maxSize` | Cap the requested page size. | 100 items |
| `bulkIds.argument` | Name the list of IDs to check. | Required for bulk IDs |
| `bulkIds.maxIds` | Reject longer lists. | 50 IDs |
| `costWeight` | Weight the field when estimating operation cost. | 1 |
| `costMultiplier` | Estimate the size of a field and its subtree without changing arguments. | Effective pagination size or one extra unit per unsized list layer |

Set `costMultiplier` to a positive safe integer for a fixed size across
all list wrappers, or use a nonempty array such as `['first', 'last']`.
The runner takes the largest non-null named `Int` after GraphQL defaults.
An argument size covers the outer list layer. Each remaining unsized layer
adds one unit. If none of the names has a value, all layers are unsized.
A negative size fails input preparation when cost is enabled. A zero size
charges the list field once and skips the cost of its children.
Choose either `pagination` or `costMultiplier` on a field. With either
setting, a non-list field such as a connection multiplies its entire subtree
at least once. See [operation cost](https://github.com/kitten/gqqql/blob/main/packages/runtime/README.md#operation-cost).

### `rootType(schema: Schema, operation: OperationKind): ObjectType | undefined`

Looks up the root object for `query`, `mutation` or `subscription`.
An absent or invalid root yields `undefined`.

### `createSchemaPointer(schema: Schema, root: OperationKind | string | { readonly typeCondition: string; }): SchemaPointer`

Start at an operation root or a composite type. Use `{ typeCondition: 'query' }`
to select a type literally named `query`.

### `SchemaPointer`

`selectField(name)` returns the field and advances `current` to its output
type. `selectCondition(name)` follows a type condition and accepts `null` to
stay on the same type. Both save the previous position even on a failed
lookup, so call `leave()` to restore it.

### `getField(schema: Schema, type: OutputType | undefined, name: string): Field | undefined`

Includes `__typename` on composite types and `__schema` and `__type` on the
query root. A missing field yields `undefined`.

### `resolveCoordinate(schema: Schema, coordinate: SchemaCoordinate): ResolvedCoordinate | null`

Pass a coordinate from [`parseSchemaCoordinate`](https://github.com/kitten/gqqql/blob/main/packages/query-parser/README.md).
For `Query.products`, a missing field yields `null`. A missing `Query` or
one that cannot contain fields causes the lookup to throw a schema error.

### `ResolvedCoordinate`

For `Query.products`, `kind` is `field`, `path` is `['Query', 'products']`
and `value` is the field definition.

### `typeRef(source: string): TypeRef`

Parses a reference such as `[Product!]!` without looking up the name.
Malformed syntax throws an error record.

### `unwrapType(type: TypeRef): string`

Strips all list and non-null wrappers. For `[Product!]!` the name is `Product`.

### `inputType(schema: Schema, type: TypeRef): InputType | undefined`

Resolves the name under the wrappers. An unknown or output-only type
yields `undefined`.

### `outputType(schema: Schema, type: TypeRef): OutputType | undefined`

Resolves the named return type. An unknown name or input object yields
`undefined`.

### `possibleTypes(schema: Schema, name: string): readonly ObjectType[]`

Lists the concrete objects that the named type can represent. An unknown
name yields an empty list.

### `typesOverlap(schema: Schema, first: CompositeType, second: CompositeType): boolean`

Two composite types overlap if they’re identical or share a possible
object type. This determines whether a fragment could apply.

### `isCompositeType(type: NamedType | undefined): type is CompositeType`

Narrows a lookup to the types that can have child selections.

### `isInputType(type: NamedType | undefined): type is InputType`

Checks whether a named type is legal in a variable or argument definition.

### `isOutputType(type: NamedType | undefined): type is OutputType`

Checks whether a named type can appear as a field result.

### `TypeDefinition`

A syntax node for a named type, before schema construction adds lookup
maps. Use these nodes in `SchemaConfig.types`.

### `NamedType = InputType | OutputType`

The values of `schema.types` have no list or non-null wrappers.

### `InputType = ScalarType | Enum | InputObject`

Scalars and enums work in both directions. Input objects can only appear
on the input side.

### `OutputType = ScalarType | Enum | ObjectType | Interface | UnionType`

To inspect the list and non-null wrappers, read `field.type` before
resolving the named output type.

### `CompositeType = ObjectType | Interface | UnionType`

These types can be fragment conditions. A union only exposes `__typename`
until you narrow it to a member type or an applicable interface.

### `ObjectType`

`fields` preserves order. `fieldMap` indexes the same fields by name.

### `Interface`

An interface has its own ordered fields and name index. Look up concrete
implementations with `possibleTypes`.

### `Field`

`argumentMap` indexes argument definitions, including their default literals.

### `InputObject`

`fieldMap` indexes input definitions. `isOneOf` identifies inputs that
require exactly one supplied, non-null field.

### `Enum`

`valueMap` resolves an enum value name to its definition and directives.

### `Directive`

`builtin` distinguishes built-in directives from user declarations.
`argumentMap` indexes the directive’s argument definitions.

### `materializeIntrospection(schema: Schema, options?: IntrospectionOptions): IntrospectionResult`

Produces the data for a schema introspection query without running an
operation. The [introspection types](https://github.com/kitten/gqqql/blob/main/packages/schema/src/from-introspection.ts)
also describe the input to `schemaFromIntrospection`.

### `IntrospectionOptions`

All switches default to `true`. Use `descriptions` and `schemaDescription`
independently. The other switches are `specifiedByUrl`, `directiveIsRepeatable`,
`inputValueDeprecation`, `directiveDeprecation` and `oneOf`. A schema with
OneOf disabled omits that metadata even when requested. Disabling
`directiveDeprecation` omits deprecated directives from the result.

### `schemaFromIntrospection(result: IntrospectionResult): SourceSchema`

Rebuilds a schema from introspection data. A missing type name, missing
wrapped type or cyclic `ofType` chain throws `TypeError`.

### `IntrospectionResult`

Pass the object containing `__schema`, usually `response.data`.

### `IntrospectionNamedType`

Use `kind` to interpret the details. For example, unions list
`possibleTypes` and input objects list `inputFields`.

### `IntrospectionTypeRef`

Follow `ofType` through list and non-null wrappers to reach a named type.

### `IntrospectionField`

`type` describes the return type. Each entry in `args` has its own input type.

### `IntrospectionInput`

An argument or input field’s `defaultValue` is GraphQL source text.
The string `"null"` represents a literal null default, while `null` means
there’s no default.

### `IntrospectionDirective`

`locations` lists where the directive can appear. `isRepeatable` indicates
whether it can appear more than once at a location.
