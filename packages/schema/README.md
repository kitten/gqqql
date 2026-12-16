# @gqqql/schema

Build and validate a native GraphQL schema from a parsed document, a set
of type definitions or an introspection result. For schema definition
language (SDL) text, start with `parseSchema` from `@gqqql/schema-parser`.

```sh
pnpm add @gqqql/schema @gqqql/schema-parser
```

```ts
import { printSchema, schemaFromSDL, validateSchema } from '@gqqql/schema';
import { parseSchema } from '@gqqql/schema-parser';

const schema = schemaFromSDL(parseSchema('type Query { hello: String! }'));
console.log(validateSchema(schema)); // []
console.log(printSchema(schema));
```

## Implementation

A schema preserves field order and indexes types and directives by name. Construction
can share objects and arrays with the input. Both the input and the resulting
schema are readonly.

`extendSchema` returns a new schema. Passing the original preserves its
feature profile and the boundaries between definitions and extensions.
If you pass a copy, gqqql treats the visible types and directives as new
definitions. It rebuilds the indexes and built-in directive applications
without carrying over validation results. The receiving runtime applies its
own feature settings.

See [LLP 0007](https://github.com/kitten/gqqql/blob/main/llp/0007-schema.guide.md) for the schema contract,
[LLP 0017](https://github.com/kitten/gqqql/blob/main/llp/0017-feature-profiles.guide.md) for feature profiles and
[LLP 0018](https://github.com/kitten/gqqql/blob/main/llp/0018-runner-security.guide.md) for field policies.

## API Reference

[Package entry point](https://github.com/kitten/gqqql/blob/main/packages/schema/src/index.ts)

The signatures below use `TypeRef`, `OperationKind` and `SchemaDocument` from
[`@gqqql/ast`](https://github.com/kitten/gqqql/blob/main/packages/ast/README.md)
and `ErrorRecord` from [`@gqqql/errors`](https://github.com/kitten/gqqql/blob/main/packages/errors/README.md).
To select features when building a schema, use
[`@gqqql/runtime`](https://github.com/kitten/gqqql/blob/main/packages/runtime/README.md).

### `CompositeType`

```ts
export type CompositeType = ObjectType | Interface | UnionType;
```

An object, interface or union on which a query can make selections.

### `Directive`

```ts
export type Directive = DirectiveDefinition & {
  readonly argumentMap: ReadonlyMap<string, InputValueDefinition>;
  readonly builtin: boolean;
};
```

A directive definition with arguments indexed by name. The `builtin` flag identifies built-in directives.

### `Enum`

```ts
export type Enum = EnumType & {
  readonly valueMap: ReadonlyMap<string, EnumType['values'][number]>;
};
```

An enum with a `valueMap` for looking up values by name.

### `Field`

```ts
export interface Field extends FieldDefinition {
  readonly argumentMap: ReadonlyMap<string, InputValueDefinition>;
}
```

A field definition with arguments indexed by name.

### `InputObject`

```ts
export type InputObject = InputObjectType & {
  readonly fieldMap: ReadonlyMap<string, InputValueDefinition>;
  readonly isOneOf: boolean;
};
```

An input object with fields indexed by name. `isOneOf` identifies OneOf inputs.

### `InputType`

```ts
export type InputType = ScalarType | Enum | InputObject;
```

A scalar, enum or input object that can appear in an argument, variable or input field.

### `Interface`

```ts
export type Interface = Omit<InterfaceType, 'fields'> & {
  readonly fields: readonly Field[];
  readonly fieldMap: ReadonlyMap<string, Field>;
};
```

An interface with fields in declaration order and a `fieldMap` for lookup by name.

### `NamedType`

```ts
export type NamedType = InputType | OutputType;
```

Any input or output type without list or non-null wrappers.

### `ObjectType`

```ts
export type ObjectType = Omit<import('@gqqql/ast').ObjectType, 'fields'> & {
  readonly fields: readonly Field[];
  readonly fieldMap: ReadonlyMap<string, Field>;
};
```

An object type. Its `fields` array preserves declaration order and `fieldMap` supports lookup by name.

### `OutputType`

```ts
export type OutputType = ScalarType | Enum | ObjectType | Interface | UnionType;
```

A named type that a field can return.

### `Schema`

```ts
export interface FieldPolicy {
  readonly pagination?: {
    readonly sizeArgument: string;
    readonly defaultSize?: number;
    readonly maxSize?: number;
  };
  readonly bulkIds?: {
    readonly argument: string;
    readonly maxIds?: number;
  };
  readonly costWeight?: number;
}
export interface Schema {
  readonly description: string | null;
  readonly roots: Readonly<Partial<Record<OperationKind, string>>>;
  readonly types: ReadonlyMap<string, NamedType>;
  readonly directives: ReadonlyMap<string, Directive>;
  readonly possibleTypes: ReadonlyMap<string, readonly ObjectType[]>;
  readonly interfaceImplementations: ReadonlyMap<string, readonly (ObjectType | Interface)[]>;
  readonly source?: SchemaDocument;
  readonly document?: SchemaDocument;
  readonly buildErrors: readonly SchemaError[];
  readonly fieldPolicies?: Readonly<Record<string, FieldPolicy>>;
}
```

The `types` and `directives` maps support lookup by name. For a composite type,
`possibleTypes` lists the concrete objects it can represent. For an interface,
`interfaceImplementations` lists the objects and interfaces that implement
it directly.

`buildErrors` holds errors found during construction. The optional
`fieldPolicies` map uses schema coordinates as keys. Each entry can specify
a page size argument and its default and maximum sizes, a limit on the
number of IDs in a list, and a weight for operation cost estimates.

### `SourceSchema`

```ts
export interface SourceSchema extends Schema {
  readonly source: SchemaDocument;
  readonly document: SchemaDocument;
}
```

Schemas built from SDL, configuration or introspection expose two
non-enumerable views. Each loads on first access. `source` shows declarations
and extensions, preserving member order and the order of extensions for each
type or directive. Unrelated top-level declarations can change order.
`document` shows merged definitions. Code-first schemas from `@gqqql/builder`
omit both views.

### `SchemaConfig`

```ts
export interface SchemaConfig {
  readonly types: readonly TypeDefinition[];
  readonly directives?: readonly DirectiveDefinition[];
  readonly roots?: Readonly<Partial<Record<OperationKind, string>>>;
  readonly description?: string | null;
  readonly fieldPolicies?: Schema['fieldPolicies'];
}
```

Programmatic input for `schemaFromConfig`. The `types` and `directives` arrays contain native AST definitions in declaration order.

### `SchemaError`

```ts
export interface SchemaError extends ErrorRecord {
  readonly code: string;
}
```

A construction or validation error. Its `code` identifies the check that failed.

### `TypeDefinition`

```ts
export type TypeDefinition = ScalarType | ObjectType | InterfaceType | UnionType | EnumType | InputObjectType;
```

A named type definition accepted in `SchemaConfig.types`.

### `inputType(schema: Schema, type: TypeRef): InputType | undefined`

Resolves a wrapped type reference to its named input type, or returns `undefined` for a missing or output-only type.

### `isCompositeType(type: NamedType | undefined): type is CompositeType`

Checks for an object, interface or union.

### `isInputType(type: NamedType | undefined): type is InputType`

Checks for a scalar, enum or input object.

### `isOutputType(type: NamedType | undefined): type is OutputType`

Checks whether the type can appear as a field result.

### `outputType(schema: Schema, type: TypeRef): OutputType | undefined`

Resolves a wrapped type reference to its named output type, or returns `undefined` for a missing or input-only type.

### `possibleTypes(schema: Schema, name: string): readonly ObjectType[]`

Lists the concrete object types that `name` can represent. The result is empty for an unknown name.

### `rootType(schema: Schema, operation: OperationKind): ObjectType | undefined`

Returns the object type configured for the operation, or `undefined` when absent or invalid.

- `operation`: `query`, `mutation` or `subscription`.

### `typesOverlap(schema: Schema, first: CompositeType, second: CompositeType): boolean`

Returns `true` for identical composite types or types that share a possible object type.

### `unwrapType(type: TypeRef): string`

Returns the name inside any list and non-null wrappers. For `[Int!]!`, the result is `Int`.

### `typeRef(source: string): TypeRef`

Parses a type reference such as `[Int!]!`. Malformed input raises a syntax error record.

### `extendSchema(schema: Schema, extension: SchemaDocument, fieldPolicies?: Schema["fieldPolicies"]): Schema`

Applies a parsed extension to a schema and returns a new one. A `SourceSchema`
input produces a `SourceSchema` result. Supplying `fieldPolicies` replaces the
original declarations. Omitting it preserves them.

For a type-checked builder schema, the extension checks the affected types
or runs a full validation. If the result is invalid, `validateSchema` reports
the errors. A later extension can supply missing definitions and trigger a
full check.

### `schemaFromConfig(config: SchemaConfig): SourceSchema`

Builds a schema from type definitions, roots, directives and optional field policies.

### `schemaFromSDL(input: SchemaDocument, options?: { readonly fieldPolicies?: Schema["fieldPolicies"]; }): SourceSchema`

Builds a schema from the document returned by `parseSchema`.
`options.fieldPolicies` supplies pagination, bulk ID and cost settings by
schema coordinate. Call `validateSchema` to inspect any errors.

### `createSchemaPointer(schema: Schema, root: OperationKind | string | { readonly typeCondition: string; }): SchemaPointer`

Starts a cursor at an operation root or a composite type. Pass an operation
kind such as `query`, a type name, or an explicit `{ typeCondition }` object
for a type whose name matches an operation kind.

### `getField(schema: Schema, type: OutputType | undefined, name: string): Field | undefined`

Looks up a field on the current output type and returns `undefined` if the
field is unavailable. The lookup includes `__typename` on composite types and
`__schema` and `__type` on the query root.

### `resolveCoordinate(schema: Schema, coordinate: SchemaCoordinate): ResolvedCoordinate | null`

Looks up a coordinate parsed by `parseSchemaCoordinate` from `@gqqql/query-parser`.
For example, `Query.hello` returns `null` if the field is missing. If `Query`
is missing or cannot contain fields, the lookup throws a schema error record.

### `ResolvedCoordinate`

```ts
type Resolution<K extends string, T> = {
  readonly kind: K;
  readonly path: readonly string[];
  readonly value: T;
};
type Input = import('@gqqql/ast').InputValueDefinition;
type EnumValue = import('@gqqql/ast').EnumValueDefinition;
export type ResolvedCoordinate =
  | Resolution<'type', NamedType>
  | Resolution<'field', Field>
  | Resolution<'enumValue', EnumValue>
  | Resolution<'inputField' | 'argument' | 'directiveArgument', Input>
  | Resolution<'directive', Directive>;
```

For `Query.hello`, `kind` is `field`, `path` is `['Query', 'hello']` and
`value` holds the field definition.

### `SchemaPointer`

```ts
export interface SchemaPointer {
  readonly current: OutputType | undefined;
  selectField(name: string): Field | undefined;
  selectCondition(name: string | null): OutputType | undefined;
  leave(): OutputType | undefined;
}
```

The cursor tracks the current output type as you walk a selection set.
`selectField` returns the named field and moves to its output type.
`selectCondition` moves to a composite type by name, or stays on the current
type for `null`. Both save the previous type even when a lookup fails and
`current` becomes `undefined`. Calling `leave()` restores and returns the
previous type.

### `printSchema(schema: Schema): string`

Prints the schema’s merged definitions as SDL.

### `materializeIntrospection(schema: Schema, options?: IntrospectionOptions): IntrospectionResult`

Builds an introspection result from a schema. The options control type and
schema descriptions, scalar specification URLs, directive repeatability,
deprecation details for inputs and directives, and OneOf metadata.

### `schemaFromIntrospection(result: IntrospectionResult): SourceSchema`

Rebuilds a schema from introspection data. The function throws `TypeError`
if a named type lacks a name or a wrapper lacks its inner type.

### `IntrospectionDirective`

```ts
interface Name { readonly name: string; }
interface Description { readonly description?: string | null; }
interface Deprecation {
  readonly isDeprecated?: boolean;
  readonly deprecationReason?: string | null;
}
export interface IntrospectionDirective extends Name, Description, Deprecation {
  readonly args?: readonly IntrospectionInput[];
  readonly locations: readonly string[];
  readonly isRepeatable?: boolean;
}
```

A directive with its arguments and locations. `isRepeatable` indicates whether it can appear more than once at a location.

### `IntrospectionField`

```ts
export interface IntrospectionField extends Name, Description, Deprecation {
  readonly args?: readonly IntrospectionInput[];
  readonly type: IntrospectionTypeRef;
}
```

An output field with its arguments and return type.

### `IntrospectionInput`

```ts
export interface IntrospectionInput extends Name, Description, Deprecation {
  readonly type: IntrospectionTypeRef;
  readonly defaultValue?: string | null;
}
```

An argument or input field. `defaultValue` contains the GraphQL literal as text, or `null` if there is no default.

### `IntrospectionNamedType`

```ts
export interface IntrospectionNamedType extends Name, Description {
  readonly kind: 'SCALAR' | 'OBJECT' | 'INTERFACE' | 'UNION' | 'ENUM' | 'INPUT_OBJECT';
  readonly fields?: readonly IntrospectionField[] | null;
  readonly interfaces?: readonly Name[] | null;
  readonly possibleTypes?: readonly Name[] | null;
  readonly enumValues?: readonly (Name & Description & Deprecation)[] | null;
  readonly inputFields?: readonly IntrospectionInput[] | null;
  readonly isOneOf?: boolean | null;
  readonly specifiedByURL?: string | null;
}
```

The available details depend on the type’s `kind`.

- `interfaces`: implemented interface names.
- `possibleTypes`: names of the objects an interface or union can represent.
- `enumValues`: enum names and optional metadata.
- `inputFields`: input-object fields.
- `specifiedByURL`: custom scalar specification URL.

### `IntrospectionResult`

```ts
export interface IntrospectionResult {
  readonly __schema: {
    readonly description?: string | null;
    readonly queryType: Name;
    readonly mutationType?: Name | null;
    readonly subscriptionType?: Name | null;
    readonly types: readonly IntrospectionNamedType[];
    readonly directives: readonly IntrospectionDirective[];
  };
}
```

The object containing `__schema`. For a GraphQL response, pass `response.data`
to `schemaFromIntrospection`.

### `IntrospectionTypeRef`

```ts
export interface IntrospectionTypeRef {
  readonly kind: string;
  readonly name?: string | null;
  readonly ofType?: IntrospectionTypeRef | null;
}
```

Named types use `name`. For lists and non-null types, `ofType` points to the enclosed type.

### `schemaValidationRules`

```ts
export declare const schemaValidationRules: readonly SchemaValidationRule[];
```

Names of the checks available to `validateSchema`, including checks performed during construction.

### `validateSchema(schema: Schema, rules?: readonly SchemaValidationRule[]): readonly SchemaError[]`

Returns construction and validation errors in a readonly array. The HTTP and
WebSocket runners validate schemas by default at startup. Validation can throw if a record
is malformed.

With no `rules` argument, gqqql caches the result for schemas it built.
A structural copy gets fresh indexes on each call. Passing a subset of names
from `schemaValidationRules` runs just those checks without replacing the
cached result.

### `SchemaValidationRule`

```ts
export type SchemaValidationRule =
  'schemaDefinitionUnique'
  | 'directiveNamesUnique'
  | 'typeNamesUnique'
  | 'rootOperationUnique'
  | 'extensionTargetDefined'
  | 'extensionTargetKind'
  | 'extensionItemsUnique'
  | 'extensionItemsNew'
  | 'extensionInterfacesNew'
  | 'extensionDirectivesNotReapplied'
  | 'extensionOneOf'
  | 'directiveExtensionDefined'
  | 'directiveExtensionNotReapplied'
  | 'directiveExtensionUsesPrevious'
  | 'argNameReserved'
  | 'argInputType'
  | 'requiredArgNotDeprecated'
  | 'argDefaultCompatible'
  | 'implArgProvided'
  | 'implArgInvariant'
  | 'implExtraArgOptional'
  | 'implFieldCovariant'
  | 'implDeprecation'
  | 'typeNameNotBuiltin'
  | 'typeNameReserved'
  | 'directiveNameReserved'
  | 'queryRootProvided'
  | 'rootTypesAreObjects'
  | 'rootTypesDifferent'
  | 'schemaExtensionDefined'
  | 'fieldsDefined'
  | 'fieldNamesUnique'
  | 'fieldNameReserved'
  | 'fieldOutputType'
  | 'argNamesUnique'
  | 'implementsUnique'
  | 'implementsInterfaces'
  | 'implementsItself'
  | 'implTransitive'
  | 'implFieldProvided'
  | 'unionMembersDefined'
  | 'unionMembersUnique'
  | 'unionMembersObjects'
  | 'enumValuesDefined'
  | 'enumValuesUnique'
  | 'enumValueNameReserved'
  | 'inputFieldsDefined'
  | 'inputFieldNamesUnique'
  | 'inputFieldNameReserved'
  | 'inputFieldInputType'
  | 'requiredInputFieldNotDeprecated'
  | 'inputFieldDefaultCompatible'
  | 'oneOfFieldNullable'
  | 'oneOfFieldNoDefault'
  | 'inputObjectUnbreakableCycle'
  | 'inputObjectDefaultValueCycle'
  | 'directiveLocationsDefined'
  | 'directiveLocationKnown'
  | 'directiveUsesItself'
  | 'directiveReferencesItselfIndirectly'
  | 'directiveExtensionReferencesPrevious'
  | 'directivesDefined'
  | 'directiveLocationsValid'
  | 'directiveNotRepeated'
  | 'appliedDirectiveArguments'
  | 'specifiedByNotBuiltin';
```

A check name from `schemaValidationRules`.
