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

Treat schemas and their borrowed inputs as readonly. Schemas use name-keyed
indexes and ordered metadata arrays. SDL and config construction collect errors.
`validateSchema` reports them alongside semantic checks. Reuse default validation on owned schemas only.
Run filtered checks independently. Extension returns a new schema. The
stateful schema pointer belongs to one traversal. Keep the original schema
when extending its authored declarations. A structural copy supplies only
the visible graph. Each import treats effective records as definitions, rebuilds
indexes and built-in applications, and discards the original feature profile,
extension boundaries and validation proof. The receiving runtime checks
its own feature profile after structural admission.

See [LLP 0007](https://github.com/kitten/gqqql/blob/main/llp/0007-schema.guide.md) for the schema contract,
[LLP 0017](https://github.com/kitten/gqqql/blob/main/llp/0017-feature-profiles.guide.md) for feature profiles and
[LLP 0018](https://github.com/kitten/gqqql/blob/main/llp/0018-runner-security.guide.md) for field policies.

## API Reference

Declarations and supporting aliases are available through the
[source entrypoint](https://github.com/kitten/gqqql/blob/main/packages/schema/src/index.ts).

All exports below come from `@gqqql/schema`. AST types such as `TypeRef`,
`OperationKind`, `SchemaDocument` and `FeatureProfile` are defined by
[`@gqqql/ast`](https://github.com/kitten/gqqql/blob/main/packages/ast/README.md). Inherited AST fields retain those definitions.
`ErrorRecord` is defined by [`@gqqql/errors`](https://github.com/kitten/gqqql/blob/main/packages/errors/README.md).
Profile helpers are currently exported with `@internal` annotations; the
[`@gqqql/runtime`](https://github.com/kitten/gqqql/blob/main/packages/runtime/README.md) facade binds features for applications.

### `CompositeType`

```ts
export type CompositeType = Object | Interface | UnionType;
```

Object, interface or union metadata: types with selectable fields or possible object types.

### `Directive`

```ts
export type Directive = DirectiveDefinition & {
  readonly argumentMap: ReadonlyMap<string, InputValueDefinition>;
  readonly builtin: boolean;
};
```

Directive-definition AST metadata plus an argument-name index and a `builtin` flag.

- `builtin`: whether the directive is supplied by the schema implementation.

### `Enum`

```ts
export type Enum = EnumType & {
  readonly valueMap: ReadonlyMap<string, EnumType['values'][number]>;
};
```

Enum-definition AST metadata plus a value-name index.

- `valueMap`: enum value definitions indexed by name.

### `Field`

```ts
export interface Field extends FieldDefinition {
  readonly argumentMap: ReadonlyMap<string, InputValueDefinition>;
}
```

Field-definition AST metadata plus an argument-name index.

### `InputObject`

```ts
export type InputObject = InputObjectType & {
  readonly fieldMap: ReadonlyMap<string, InputValueDefinition>;
  readonly isOneOf: boolean;
};
```

Input-object AST metadata plus a field-name index and the OneOf marker.

### `InputType`

```ts
export type InputType = ScalarType | Enum | InputObject;
```

Named scalar, enum or input-object metadata accepted in input positions.

### `Interface`

```ts
export type Interface = Omit<InterfaceType, 'fields'> & {
  readonly fields: readonly Field[];
  readonly fieldMap: ReadonlyMap<string, Field>;
};
```

Interface AST metadata with indexed native fields.

### `NamedType`

```ts
export type NamedType = InputType | OutputType;
```

The union of all named native input and output types.

### `Object`

```ts
export type Object = Omit<ObjectType, 'fields'> & {
  readonly fields: readonly Field[];
  readonly fieldMap: ReadonlyMap<string, Field>;
};
```

Object AST metadata with indexed native fields; this is a type alias, not a JavaScript constructor.

### `OutputType`

```ts
export type OutputType = ScalarType | Enum | Object | Interface | UnionType;
```

Named scalar, enum, object, interface or union metadata accepted in output positions.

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
  readonly source?: SchemaDocument;
  readonly document?: SchemaDocument;
  readonly buildErrors: readonly SchemaError[];
  readonly fieldPolicies?: Readonly<Record<string, FieldPolicy>>;
}
```

Treat the schema, its inputs, nested values and indexes as readonly. Construction
borrows them without defensive copying or freezing. Code-first schemas omit
both document properties. SDL, config and introspection builders return
`SourceSchema` with both views available on demand.

- `types`: named type metadata indexed by name.
- `directives`: directive metadata indexed by name.
- `possibleTypes`: concrete objects indexed by composite type name.
- `interfaceImplementations`: direct implementing object/interface metadata indexed by interface name.
- `source`: lazy representative declarations and extensions on `SourceSchema` results.
- `document`: lazy merged definitions on `SourceSchema` results.
- `buildErrors`: schema-construction diagnostics.
  `pagination` names a size argument and optional default/maximum size; `bulkIds`
  names an ID-list argument and optional count ceiling; `costWeight` supplies
  a field weight for opt-in cost policy.

### `SourceSchema`

```ts
export interface SourceSchema extends Schema {
  readonly source: SchemaDocument;
  readonly document: SchemaDocument;
}
```

Read either view independently. Both are non-enumerable. The representative
source preserves member order and extension order per owner. Keep the original
input if you need the exact order of unrelated top-level declarations.
Code-first native schemas use `Schema` without either reference.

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

### `SchemaError`

```ts
export interface SchemaError extends ErrorRecord {
  readonly code: string;
}
```

Native error record with a schema-validation code.

- `code`: schema-validation rule identifier.

### `TypeDefinition`

```ts
export type TypeDefinition = ScalarType | ObjectType | InterfaceType | UnionType | EnumType | InputObjectType;
```

Native AST definition union accepted by programmatic schema construction.

### `inputType(schema: Schema, type: TypeRef): InputType | undefined`

Resolves a wrapped type reference to its named input type, or returns `undefined` for a missing or output-only type.

### `isCompositeType(type: NamedType | undefined): type is CompositeType`

Narrows existing named metadata to an object, interface or union.

- `type`: named schema metadata, or `undefined` when lookup failed.

### `isInputType(type: NamedType | undefined): type is InputType`

Narrows existing named metadata to an input type.

- `type`: named schema metadata, or `undefined` when lookup failed.

### `isOutputType(type: NamedType | undefined): type is OutputType`

Narrows existing named metadata to an output type.

- `type`: named schema metadata, or `undefined` when lookup failed.

### `outputType(schema: Schema, type: TypeRef): OutputType | undefined`

Resolves a wrapped type reference to its named output type, or returns `undefined` for a missing or input-only type.

### `possibleTypes(schema: Schema, name: string): readonly Object[]`

Returns the indexed possible concrete objects for `name`, or a shared empty array when there are none.

### `rootType(schema: Schema, operation: OperationKind): Object | undefined`

Returns the object type configured for the operation, or `undefined` when absent or invalid.

- `operation`: `query`, `mutation` or `subscription`.

### `typesOverlap(schema: Schema, first: CompositeType, second: CompositeType): boolean`

Reports whether two composite types can represent the same concrete object.

- `first`: first composite type.
- `second`: second composite type.

### `unwrapType(type: TypeRef): string`

Returns the named type at the end of list/non-null wrappers.

### `typeRef(source: string): TypeRef`

Parses a GraphQL type-reference string such as `[Int!]!`; malformed input throws a parser syntax record.

- `source`: GraphQL type-reference source.

### `extendSchema(schema: Schema, extension: SchemaDocument): Schema`

The overload for a `SourceSchema` returns a `SourceSchema`. Apply a parsed extension to
the original schema to preserve its feature profile and explicit policies. For a proven schema,
extension checks the affected invariants or falls back to full validation.
An invalid result loses its proof. A later extension can supply a missing
definition and restore proof after a full check. Inspect errors with `validateSchema`.

- `extension`: parsed schema-extension document.

### `schemaFromConfig(config: SchemaConfig): SourceSchema`

Builds immutable schema metadata from programmatic AST definitions, roots, directives and optional field policies.

### `schemaFromSDL(input: SchemaDocument, options?: { readonly fieldPolicies?: Schema["fieldPolicies"]; }): SourceSchema`

Builds immutable schema metadata from a parsed SDL document. It accepts an AST, not an SDL string; semantic issues are returned by `validateSchema`.

- `options.fieldPolicies`: optional coordinate-keyed pagination, bulk-ID and cost declarations.

### `profileSchemaFromSDL(input: SchemaDocument, profile?: FeatureProfile, fieldPolicies?: Schema["fieldPolicies"]): SourceSchema`

Currently annotated `@internal`. Builds SDL metadata with an optional bound feature profile and field policies. Disabled profile directives cause a `TypeError`.

- `fieldPolicies`: coordinate-keyed pagination, bulk-ID and cost declarations.

### `profileSchemaFromConfig(config: SchemaConfig, profile?: FeatureProfile): SourceSchema`

Currently annotated `@internal`. Builds programmatic metadata with an optional bound feature profile.

### `schemaProfile(schema: Schema): FeatureProfile | undefined`

Currently annotated `@internal`. Returns the profile bound to a schema, or `undefined` for unbound metadata.

### `withIncrementalDirectives(schema: Schema): Schema`

Currently exported through an `@internal` re-export. Returns a variant with incremental directives. Only owned schemas reuse a cached variant. A profile that explicitly disables incremental delivery causes a `TypeError`; an already-enabled schema is returned unchanged.

### `withoutIncrementalDirectives(schema: Schema): Schema`

Currently annotated `@internal`. Returns the subscription view without incremental directives. Reuse an owned graph if its profile already disables them. Rebuild structural inputs at entry.

### `profileSchemaFromIntrospection(result: IntrospectionResult, profile?: FeatureProfile): SourceSchema`

Currently annotated `@internal`. Reconstructs metadata from introspection under an optional feature profile.

### `createSchemaPointer(schema: Schema, root: OperationKind | string | { readonly typeCondition: string; }): SchemaPointer`

Creates a traversal-local cursor starting at an operation root or a composite type condition.

- `root`: operation kind, composite type name, or explicit `{ typeCondition }`.

### `getField(schema: Schema, type: OutputType | undefined, name: string): Field | undefined`

Looks up a selectable field, including `__typename` and query-root `__schema`/`__type`; returns `undefined` when unavailable.

- `type`: current named output metadata, or undefined.
- `name`: field name, including supported meta-fields.

### `resolveCoordinate(schema: Schema, coordinate: SchemaCoordinate): ResolvedCoordinate | null`

Resolves a parsed schema coordinate. A missing leaf returns `null`; a missing or wrong-kind container throws a schema error record.

- `coordinate`: parsed coordinate from `parseSchemaCoordinate` in `@gqqql/query-parser`.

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

### `printSchema(schema: Schema): string`

Returns SDL for the schema metadata.

### `introspectSchema(schema: Schema): IntrospectionObject`

Returns a lazy introspection view for `__Schema`.

### `introspectType(schema: Schema, name: string): IntrospectionObject | null`

Returns a lazy `__Type` view for a named type, or `null` when unknown.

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

### `IntrospectionValue`

```ts
export type IntrospectionValue = string | boolean | null | IntrospectionObject | readonly IntrospectionValue[];
```

Recursive value returned by an introspection view.

### `schemaFromIntrospection(result: IntrospectionResult): SourceSchema`

Reconstructs a native schema from an introspection response payload. Incomplete wrapped references or missing named-type names throw `TypeError`.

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

- `locations`: directive location names from introspection.
- `isRepeatable`: whether multiple directive applications are permitted at one location.

### `IntrospectionField`

```ts
export interface IntrospectionField extends Name, Description, Deprecation {
  readonly args?: readonly IntrospectionInput[];
  readonly type: IntrospectionTypeRef;
}
```

Introspection output-field input with arguments, type and optional metadata.

### `IntrospectionInput`

```ts
export interface IntrospectionInput extends Name, Description, Deprecation {
  readonly type: IntrospectionTypeRef;
  readonly defaultValue?: string | null;
}
```

Introspection argument/input-field input with a wrapped type and optional GraphQL default-value source.

- `defaultValue`: default literal/source, or null when absent.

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

- `interfaces`: implemented interface names.
- `possibleTypes`: possible concrete object names for interfaces/unions.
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

The `__schema` payload accepted by introspection reconstruction; outer response `data` is not included.

- `__schema`: schema description, operation roots, types and directives.
- `queryType`: query root name.
- `mutationType`: optional mutation root name, or null.
- `subscriptionType`: optional subscription root name, or null.
- `types`: introspection named-type records.
- `directives`: introspection directive records.

### `IntrospectionTypeRef`

```ts
export interface IntrospectionTypeRef {
  readonly kind: string;
  readonly name?: string | null;
  readonly ofType?: IntrospectionTypeRef | null;
}
```

Recursive introspection reference: wrappers use `ofType`, named references use `name`.

- `name`: schema name.
- `ofType`: wrapped type reference.

### `schemaValidationRules`

```ts
export declare const schemaValidationRules: readonly SchemaValidationRule[];
```

Readonly list of accepted schema-validation rule names, including schema-build diagnostics.

### `validateSchema(schema: Schema, rules?: readonly SchemaValidationRule[]): readonly SchemaError[]`

Returns readonly native schema errors. Importing a structural schema rebuilds its indexes without running full validation. Call `validateSchema` to check the graph. HTTP and WebSocket runners check it by default at startup. Malformed records can throw during these checks.

Omit `rules` to reuse the default result for an owned schema. Structural inputs are rebuilt on each call. An explicit selection runs separately without replacing the default result.

- `rules`: optional subset of names from `schemaValidationRules`.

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
