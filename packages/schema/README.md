# @gqqql/schema

Immutable native GraphQL schemas, schema validation, introspection and schema
coordinates. Use it to build a schema for the native validator or executor;
SDL parsing is supplied separately by `@gqqql/schema-parser`.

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

Schemas are plain immutable records with name-keyed indexes and ordered
metadata arrays. Builders collect schema errors; `validateSchema` reports them
alongside semantic checks. Default validation is cached by schema identity;
filtered validation is independent. Extension returns a new schema. The
stateful schema pointer belongs to one traversal.

See [LLP 0007](../../llp/0007-schema.guide.md) for the schema contract,
[LLP 0017](../../llp/0017-feature-profiles.guide.md) for feature profiles and
[LLP 0018](../../llp/0018-runner-security.guide.md) for field policies.

## API Reference

All exports below come from `@gqqql/schema`. AST types such as `TypeRef`,
`OperationKind`, `SchemaDocument` and `FeatureProfile` are defined by
[`@gqqql/ast`](../ast/README.md). Inherited AST fields retain those definitions.
`ErrorRecord` is defined by [`@gqqql/errors`](../errors/README.md).
Profile helpers are currently exported with `@internal` annotations; the
[`@gqqql/runtime`](../runtime/README.md) facade binds features for applications.

### `CompositeType`

```ts
export type CompositeType = Object | Interface | UnionType;
```

Object, interface or union metadata: types with selectable fields or possible object types.

[Source](src/model.ts)

### `Directive`

```ts
export type Directive = DirectiveDefinition & {
  readonly argumentMap: ReadonlyMap<string, InputValueDefinition>;
  readonly builtin: boolean;
};
```

Directive-definition AST metadata plus an argument-name index and a `builtin` flag.

- `argumentMap`: argument definitions indexed by name.
- `builtin`: whether the directive is supplied by the schema implementation.

[Source](src/model.ts)

### `Enum`

```ts
export type Enum = EnumType & {
  readonly valueMap: ReadonlyMap<string, EnumType['values'][number]>;
};
```

Enum-definition AST metadata plus a value-name index.

- `valueMap`: enum value definitions indexed by name.

[Source](src/model.ts)

### `Field`

```ts
export interface Field extends FieldDefinition {
  readonly argumentMap: ReadonlyMap<string, InputValueDefinition>;
}
```

Field-definition AST metadata plus an argument-name index.

- `argumentMap`: argument definitions indexed by name.

[Source](src/model.ts)

### `InputObject`

```ts
export type InputObject = InputObjectType & {
  readonly fieldMap: ReadonlyMap<string, InputValueDefinition>;
  readonly isOneOf: boolean;
};
```

Input-object AST metadata plus a field-name index and the OneOf marker.

- `fieldMap`: field definitions indexed by name.
- `isOneOf`: whether the input object has OneOf semantics.

[Source](src/model.ts)

### `InputType`

```ts
export type InputType = ScalarType | Enum | InputObject;
```

Named scalar, enum or input-object metadata accepted in input positions.

[Source](src/model.ts)

### `Interface`

```ts
export type Interface = Omit<InterfaceType, 'fields'> & {
  readonly fields: readonly Field[];
  readonly fieldMap: ReadonlyMap<string, Field>;
};
```

Interface AST metadata with indexed native fields.

- `fields`: ordered field metadata.
- `fieldMap`: field definitions indexed by name.

[Source](src/model.ts)

### `NamedType`

```ts
export type NamedType = InputType | OutputType;
```

The union of all named native input and output types.

[Source](src/model.ts)

### `Object`

```ts
export type Object = Omit<ObjectType, 'fields'> & {
  readonly fields: readonly Field[];
  readonly fieldMap: ReadonlyMap<string, Field>;
};
```

Object AST metadata with indexed native fields; this is a type alias, not a JavaScript constructor.

- `fields`: ordered field metadata.
- `fieldMap`: field definitions indexed by name.

[Source](src/model.ts)

### `OutputType`

```ts
export type OutputType = ScalarType | Enum | Object | Interface | UnionType;
```

Named scalar, enum, object, interface or union metadata accepted in output positions.

[Source](src/model.ts)

### `Schema`

```ts
interface FieldPolicy {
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
  readonly possibleTypes: ReadonlyMap<string, readonly Object[]>;
  readonly interfaceImplementations: ReadonlyMap<string, readonly (Object | Interface)[]>;
  readonly source: SchemaDocument;
  readonly document: SchemaDocument;
  readonly buildErrors: readonly SchemaError[];
  readonly fieldPolicies?: Readonly<Record<string, FieldPolicy>>;
}
```

Immutable schema metadata and indexes returned by the builders.

- `description`: schema/type description or null.
- `roots`: operation-kind-to-root-type-name mapping.
- `types`: named type metadata indexed by name.
- `directives`: directive metadata indexed by name.
- `possibleTypes`: concrete objects indexed by composite type name.
- `interfaceImplementations`: direct implementing object/interface metadata indexed by interface name.
- `source`: source SDL document retained by the builder.
- `document`: merged schema document.
- `buildErrors`: schema-construction diagnostics.
- `fieldPolicies`: optional coordinate-keyed pagination, bulk-ID and cost declarations.
  `pagination` names a size argument and optional default/maximum size; `bulkIds`
  names an ID-list argument and optional count ceiling; `costWeight` supplies
  a field weight for opt-in cost policy.

[Source](src/model.ts)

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

Programmatic schema input. Definitions use native AST records.

- `types`: ordered native type definitions.
- `directives`: optional ordered directive definitions.
- `roots`: operation-kind-to-root-type-name mapping.
- `description`: schema/type description or null.
- `fieldPolicies`: optional coordinate-keyed pagination, bulk-ID and cost declarations.

[Source](src/model.ts)

### `SchemaError`

```ts
export interface SchemaError extends ErrorRecord {
  readonly code: string;
}
```

Native error record with a schema-validation code.

- `code`: schema-validation rule identifier.

[Source](src/model.ts)

### `TypeDefinition`

```ts
export type TypeDefinition = ScalarType | ObjectType | InterfaceType | UnionType | EnumType | InputObjectType;
```

Native AST definition union accepted by programmatic schema construction.

[Source](src/model.ts)

### `inputType`

```ts
export declare function inputType(schema: Schema, type: TypeRef): InputType | undefined;
```

Resolves a wrapped type reference to its named input type, or returns `undefined` for a missing or output-only type.

- `schema`: native schema metadata.
- `type`: wrapped native type reference.

[Source](src/model.ts)

### `isCompositeType`

```ts
export declare function isCompositeType(type: NamedType | undefined): type is CompositeType;
```

Narrows existing named metadata to an object, interface or union.

- `type`: named schema metadata, or `undefined` when lookup failed.

[Source](src/model.ts)

### `isInputType`

```ts
export declare function isInputType(type: NamedType | undefined): type is InputType;
```

Narrows existing named metadata to an input type.

- `type`: named schema metadata, or `undefined` when lookup failed.

[Source](src/model.ts)

### `isOutputType`

```ts
export declare function isOutputType(type: NamedType | undefined): type is OutputType;
```

Narrows existing named metadata to an output type.

- `type`: named schema metadata, or `undefined` when lookup failed.

[Source](src/model.ts)

### `outputType`

```ts
export declare function outputType(schema: Schema, type: TypeRef): OutputType | undefined;
```

Resolves a wrapped type reference to its named output type, or returns `undefined` for a missing or input-only type.

- `schema`: native schema metadata.
- `type`: wrapped native type reference.

[Source](src/model.ts)

### `possibleTypes`

```ts
export declare function possibleTypes(schema: Schema, name: string): readonly Object[];
```

Returns the indexed possible concrete objects for `name`, or a shared empty array when there are none.

- `schema`: native schema metadata.
- `name`: schema type name.

[Source](src/model.ts)

### `rootType`

```ts
export declare function rootType(schema: Schema, operation: OperationKind): Object | undefined;
```

Returns the object type configured for the operation, or `undefined` when absent or invalid.

- `schema`: native schema metadata.
- `operation`: `query`, `mutation` or `subscription`.

[Source](src/model.ts)

### `typesOverlap`

```ts
export declare function typesOverlap(schema: Schema, first: CompositeType, second: CompositeType): boolean;
```

Reports whether two composite types can represent the same concrete object.

- `schema`: native schema metadata.
- `first`: first composite type.
- `second`: second composite type.

[Source](src/model.ts)

### `unwrapType`

```ts
export declare function unwrapType(type: TypeRef): string;
```

Returns the named type at the end of list/non-null wrappers.

- `type`: wrapped native type reference.

[Source](src/model.ts)

### `typeRef`

```ts
export declare function typeRef(source: string): TypeRef;
```

Parses a GraphQL type-reference string such as `[Int!]!`; malformed input throws a parser syntax record.

- `source`: GraphQL type-reference source.

[Source](src/builtins.ts)

### `extendSchema`

```ts
export declare function extendSchema(schema: Schema, extension: SchemaDocument): Schema;
```

Applies a parsed schema-extension document, preserving the original schema and its feature profile/field policies. Returns new metadata with build errors retained for validation.

- `schema`: native schema metadata.
- `extension`: parsed schema-extension document.

[Source](src/build.ts)

### `schemaFromConfig`

```ts
export declare function schemaFromConfig(config: SchemaConfig): Schema;
```

Builds immutable schema metadata from programmatic AST definitions, roots, directives and optional field policies.

- `config`: programmatic schema definitions and settings.

[Source](src/build.ts)

### `schemaFromSDL`

```ts
export declare function schemaFromSDL(input: SchemaDocument, options?: { readonly fieldPolicies?: Schema["fieldPolicies"]; }): Schema;
```

Builds immutable schema metadata from a parsed SDL document. It accepts an AST, not an SDL string; semantic issues are returned by `validateSchema`.

- `input`: parsed SDL document.
- `options.fieldPolicies`: optional coordinate-keyed pagination, bulk-ID and cost declarations.

[Source](src/build.ts)

### `profileSchemaFromSDL`

```ts
export declare function profileSchemaFromSDL(input: SchemaDocument, profile?: FeatureProfile, fieldPolicies?: Schema["fieldPolicies"]): Schema;
```

Currently annotated `@internal`. Builds SDL metadata with an optional bound feature profile and field policies. Disabled profile directives cause a `TypeError`.

- `input`: parsed SDL document.
- `profile`: optional resolved feature profile from `@gqqql/ast`.
- `fieldPolicies`: coordinate-keyed pagination, bulk-ID and cost declarations.

[Source](src/build.ts)

### `profileSchemaFromConfig`

```ts
export declare function profileSchemaFromConfig(config: SchemaConfig, profile?: FeatureProfile): Schema;
```

Currently annotated `@internal`. Builds programmatic metadata with an optional bound feature profile.

- `config`: programmatic schema definitions and settings.
- `profile`: optional resolved feature profile from `@gqqql/ast`.

[Source](src/build.ts)

### `schemaProfile`

```ts
export declare function schemaProfile(schema: Schema): FeatureProfile | undefined;
```

Currently annotated `@internal`. Returns the profile bound to a schema, or `undefined` for unbound metadata.

- `schema`: native schema metadata.

[Source](src/build.ts)

### `withIncrementalDirectives`

```ts
export declare function withIncrementalDirectives(schema: Schema): Schema;
```

Currently exported through an `@internal` re-export. Returns a cached schema variant with incremental directives. A profile that explicitly disables incremental delivery causes a `TypeError`; an already-enabled schema is returned unchanged.

- `schema`: native schema metadata.

[Source](src/build.ts)

### `withoutIncrementalDirectives`

```ts
export declare function withoutIncrementalDirectives(schema: Schema): Schema;
```

Currently annotated `@internal`. Returns a cached variant without incremental directives for subscription execution, or the original schema when no enabled profile needs changing.

- `schema`: native schema metadata.

[Source](src/build.ts)

### `profileSchemaFromIntrospection`

```ts
export declare function profileSchemaFromIntrospection(result: IntrospectionResult, profile?: FeatureProfile): Schema;
```

Currently annotated `@internal`. Reconstructs metadata from introspection under an optional feature profile.

- `profile`: optional resolved feature profile from `@gqqql/ast`.
- `result`: the `__schema` introspection payload.

[Source](src/from-introspection.ts)

### `createSchemaPointer`

```ts
export declare function createSchemaPointer(schema: Schema, root: OperationKind | string | { readonly typeCondition: string; }): SchemaPointer;
```

Creates a traversal-local cursor starting at an operation root or a composite type condition.

- `schema`: native schema metadata.
- `root`: operation kind, composite type name, or explicit `{ typeCondition }`.

[Source](src/reference.ts)

### `getField`

```ts
export declare function getField(schema: Schema, type: OutputType | undefined, name: string): Field | undefined;
```

Looks up a selectable field, including `__typename` and query-root `__schema`/`__type`; returns `undefined` when unavailable.

- `schema`: native schema metadata.
- `type`: current named output metadata, or undefined.
- `name`: field name, including supported meta-fields.

[Source](src/reference.ts)

### `resolveCoordinate`

```ts
export declare function resolveCoordinate(schema: Schema, coordinate: SchemaCoordinate): ResolvedCoordinate | null;
```

Resolves a parsed schema coordinate. A missing leaf returns `null`; a missing or wrong-kind container throws a schema error record.

- `schema`: native schema metadata.
- `coordinate`: parsed coordinate from `parseSchemaCoordinate` in `@gqqql/query-parser`.

[Source](src/reference.ts)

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

Successful coordinate resolution, discriminated by `kind`; `path` identifies the schema elements and `value` contains native metadata.

[Source](src/reference.ts)

### `SchemaPointer`

```ts
export interface SchemaPointer {
  readonly current: OutputType | undefined;
  selectField(name: string): Field | undefined;
  selectCondition(name: string | null): OutputType | undefined;
  leave(): OutputType | undefined;
}
```

A stateful output-type cursor. Field and condition selection push a frame even on an unsuccessful lookup; `leave` balances that selection.

- `current`: currently selected output type, or undefined.
- `selectField`: push the current type and select the named field output type.
- `selectCondition`: push the current type and select a composite type condition; null retains the current type.
- `leave`: restore the preceding type and return it.

[Source](src/reference.ts)

### `printSchema`

```ts
export declare function printSchema(schema: Schema): string;
```

Returns SDL for the schema metadata.

- `schema`: native schema metadata.

[Source](src/print.ts)

### `introspectSchema`

```ts
export declare function introspectSchema(schema: Schema): IntrospectionObject;
```

Returns a lazy introspection view for `__Schema`.

- `schema`: native schema metadata.

[Source](src/introspection.ts)

### `introspectType`

```ts
export declare function introspectType(schema: Schema, name: string): IntrospectionObject | null;
```

Returns a lazy `__Type` view for a named type, or `null` when unknown.

- `schema`: native schema metadata.
- `name`: schema type name.

[Source](src/introspection.ts)

### `IntrospectionObject`

```ts
export interface IntrospectionObject {
  readonly typeName: string;
  read(field: string, includeDeprecated?: boolean): IntrospectionValue | undefined;
}
```

Lazy introspection metadata read by the native executor.

- `typeName`: introspection object type name.
- `read`: read one introspection field; includeDeprecated controls deprecated entries.

[Source](src/introspection.ts)

### `IntrospectionValue`

```ts
export type IntrospectionValue = string | boolean | null | IntrospectionObject | readonly IntrospectionValue[];
```

Recursive value returned by an introspection view.

[Source](src/introspection.ts)

### `schemaFromIntrospection`

```ts
export declare function schemaFromIntrospection(result: IntrospectionResult): Schema;
```

Reconstructs a native schema from an introspection response payload. Incomplete wrapped references or missing named-type names throw `TypeError`.

- `result`: the `__schema` introspection payload.

[Source](src/from-introspection.ts)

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

Introspection directive input with arguments, locations, repeatability and optional metadata.

- `args`: ordered argument definitions.
- `locations`: directive location names from introspection.
- `isRepeatable`: whether multiple directive applications are permitted at one location.

[Source](src/from-introspection.ts)

### `IntrospectionField`

```ts
export interface IntrospectionField extends Name, Description, Deprecation {
  readonly args?: readonly IntrospectionInput[];
  readonly type: IntrospectionTypeRef;
}
```

Introspection output-field input with arguments, type and optional metadata.

- `args`: ordered argument definitions.
- `type`: the expected or exposed type reference.

[Source](src/from-introspection.ts)

### `IntrospectionInput`

```ts
export interface IntrospectionInput extends Name, Description, Deprecation {
  readonly type: IntrospectionTypeRef;
  readonly defaultValue?: string | null;
}
```

Introspection argument/input-field input with a wrapped type and optional GraphQL default-value source.

- `type`: the expected or exposed type reference.
- `defaultValue`: default literal/source, or null when absent.

[Source](src/from-introspection.ts)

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

Named introspection type input. Optional collections depend on the type kind.

- `kind`: introspection/native kind discriminator.
- `fields`: ordered field metadata.
- `interfaces`: implemented interface names.
- `possibleTypes`: possible concrete object names for interfaces/unions.
- `enumValues`: enum names and optional metadata.
- `inputFields`: input-object fields.
- `isOneOf`: whether the input object has OneOf semantics.
- `specifiedByURL`: custom scalar specification URL.

[Source](src/from-introspection.ts)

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

The `__schema` payload accepted by introspection reconstruction; outer response `data` is not included.

- `__schema`: schema description, operation roots, types and directives.
- `description`: schema/type description or null.
- `queryType`: query root name.
- `mutationType`: optional mutation root name, or null.
- `subscriptionType`: optional subscription root name, or null.
- `types`: introspection named-type records.
- `directives`: introspection directive records.

[Source](src/from-introspection.ts)

### `IntrospectionTypeRef`

```ts
export interface IntrospectionTypeRef {
  readonly kind: string;
  readonly name?: string | null;
  readonly ofType?: IntrospectionTypeRef | null;
}
```

Recursive introspection reference: wrappers use `ofType`, named references use `name`.

- `kind`: introspection/native kind discriminator.
- `name`: schema name.
- `ofType`: wrapped type reference.

[Source](src/from-introspection.ts)

### `schemaValidationRules`

```ts
export declare const schemaValidationRules: readonly SchemaValidationRule[];
```

Frozen list of accepted schema-validation rule names, including schema-build diagnostics.

[Source](src/validate.ts)

### `validateSchema`

```ts
export declare function validateSchema(schema: Schema, rules?: readonly SchemaValidationRule[]): readonly SchemaError[];
```

Returns frozen native schema errors. Omitted `rules` runs all checks and caches the result by schema identity; an explicit selection runs separately without replacing the default cache.

- `schema`: native schema metadata.
- `rules`: optional subset of names from `schemaValidationRules`.

[Source](src/validate.ts)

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

Accepted schema-validation rule name. The union above expands the names in `schemaValidationRules`.

[Source](src/validate.ts)
