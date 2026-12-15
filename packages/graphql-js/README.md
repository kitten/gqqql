# @gqqql/graphql-js

GraphQL.js-compatible schema classes, AST shapes and execution functions backed by
gqqql. Use this package for libraries that expect the GraphQL.js 17.1 API surface.
The grouped export index below lists the supported GraphQL.js 17.1 surface;
gqqql-specific adapters and options have full references.

## Installation and usage

```sh
pnpm add @gqqql/graphql-js
```

```ts
import { buildSchema, graphql } from '@gqqql/graphql-js';

const schema = buildSchema('type Query { hello: String! }');
const result = await graphql({
  schema,
  source: '{ hello }',
  rootValue: { hello: 'Hello' },
});
console.log(result); // { data: { hello: 'Hello' } }
```

To replace an existing direct `graphql` dependency:

```sh
pnpm add graphql@npm:@gqqql/graphql-js
```

For transitive imports, a pnpm workspace override selects the same package:

```yaml
# pnpm-workspace.yaml
overrides:
  graphql: npm:@gqqql/graphql-js
```

The alias changes package resolution; it does not broaden the compatibility
surface documented below.

## Implementation

Stable schema wrappers and lazy AST/resolver views adapt the native engine at this
package boundary. ESM, CommonJS and supported deep imports share constructors and
function identities. The shim does not generate JavaScript at runtime. It targets
the implemented GraphQL.js 17.1 surface, rather than every internal module or API.
Native runner security ceilings and masking do not apply to standalone shim calls.
Standalone validation applies its own fixed [field merge budget](https://github.com/kitten/gqqql/blob/main/llp/0011-graphql-js-shim.guide.md#field-merge-budget).
`parse` accepts `maxSourceLength` and an optional token ceiling.
`maxLexicalTokens` takes precedence over `maxTokens`.

[LLP 0011](https://github.com/kitten/gqqql/blob/main/llp/0011-graphql-js-shim.guide.md) describes the compatibility
surface; [LLP 0017](https://github.com/kitten/gqqql/blob/main/llp/0017-feature-profiles.guide.md) describes feature-bound
schemas. The [consumer inventory](https://github.com/kitten/gqqql/blob/main/llp/references.md#shim-compatibility-evidence) records
integration coverage.

## Differences from GraphQL.js 17.1

[LLP 0011](https://github.com/kitten/gqqql/blob/main/llp/0011-graphql-js-shim.guide.md#scope-decided) governs the compatibility boundary.

| Surface | GraphQL.js 17.1 | gqqql shim |
|---|---|---|
| Parsed documents | Ordinary AST objects with locations by default | Lazy AST views always omit `loc`. You can replace `SelectionSetNode.selections` before handoff. Use `fromNativeDocument` to prepare a public AST. Treat it as immutable once supplied to the shim. Only shim-parsed documents reuse their native conversion. Return a new document from `visit` for changes. |
| Errors | Validation and execution can refer to AST nodes and source locations | Results still carry `GraphQLError` instances. Parser locations are computed on access. Validation and execution preserve supplied nodes, locations and paths. Custom literal and introspection depth failures use `extensions.coordinate` when available. No source replay. Generated diagnostics shorten long document names, rejected literals and embedded scalar messages. The shim honors `maxErrors` regardless of total text length. Diagnostics can differ in wording. |
| Schemas | Type classes directly hold configuration and resolvers | Stable type wrappers expose writable field resolvers over readonly native metadata. SDL and source-free schemas expose lazy applied-directive headers with required AST properties, including field and input types. Optional members can be absent. Caller-supplied AST nodes retain their identity. Structural AST rewriting, mapSchema, merging and stitching are unsupported. |
| Execution | The stock executor consumes GraphQL.js ASTs and schema objects. Resolver info has own data properties. | Execution maps requests to native plans. Resolvers receive the original context and arguments in the same order. Resolver info has enumerable own properties. Spreading it reads the [lazy fields](https://github.com/kitten/gqqql/blob/main/llp/0011-graphql-js-shim.guide.md#lazy-resolver-info). Ordinary native resolvers use the [native per-object info interface](https://github.com/kitten/gqqql/blob/main/llp/0009-execution.guide.md#per-object-resolver-info). |
| Returned errors | Returning an `Error` fails its field or list item. Subscription setup errors include the root response key in the path. | The shim preserves the returned error as `originalError` and skips descendant callbacks. Subscription setup errors are pathless. Native execution treats returned errors as ordinary values. See [returned error tests](https://github.com/kitten/gqqql/blob/main/packages/graphql-js/src/__tests__/execution.returned-errors.test.ts). |
| Writable field resolver hooks | Read when resolving each field position | See the [execution-entry hook binding](https://github.com/kitten/gqqql/blob/main/llp/0011-graphql-js-shim.guide.md#resolver-routing-by-coordinate). |
| Null conditional directive variable | Coercing a null variable for `@include(if:)` or `@skip(if:)` raises an execution error, even when a non-null variable default makes the use valid. | Field collection reads the coerced variable directly. Null excludes the selection for `@include` and keeps it for `@skip`. See [LLP 0009](https://github.com/kitten/gqqql/blob/main/llp/0009-execution.guide.md#field-plans). |
| Async iterable list results | Ordinary `execute` can consume an async iterable for a list field. | Ordinary `execute` supports synchronous iterables for list fields. The incremental executor accepts async iterables, including streamed enum values and objects with `isTypeOf`. |
| Validation | Standard rule visitors and custom rules use the GraphQL.js traversal | Standard rules use gqqql validation; custom visitors use the shim's `ValidationContext` and `TypeInfo`. Shim-parsed documents reuse completed static checks by schema and rule identity in default modes. Parallel composites run on every call. Keep request-specific checks outside validation. |
| Extra validation rule errors | Extra and specified rule errors are interleaved in document traversal order. | Specified rule errors come first. `maxErrors` can retain a different diagnostic. See [the pinned shim tests](https://github.com/kitten/gqqql/blob/main/packages/graphql-js/src/__tests__/index.test.ts). |
| Directive and alias-conflict errors below a leaf | An alias conflict in the invalid selection set is reported before an unknown directive on one of the fields. | Directive validation runs before document-exit field merging. At `maxErrors: 2`, the shim keeps the leaf error and the directive error before truncation. GraphQL.js keeps the leaf error and the alias conflict. See [the pinned shim test](https://github.com/kitten/gqqql/blob/main/packages/graphql-js/src/__tests__/index.test.ts). |
| Field merge work budget | `OverlappingFieldsCanBeMergedRule` ends validation with `Validation aborted.` after a bounded amount of merge work. Errors reported earlier in its traversal are kept. | `validate` returns `Validation aborted.` alone when the native merge work budget is exhausted. The count covers comparisons, scope expansion, cross-scope scans and fragment binding analysis. A directly invoked rule throws the error. A wide fragment spread into many selection sets can exceed the shim budget even when GraphQL.js accepts it. See [the field merge budget](https://github.com/kitten/gqqql/blob/main/llp/0011-graphql-js-shim.guide.md#field-merge-budget) and [the pinned shim tests](https://github.com/kitten/gqqql/blob/main/packages/graphql-js/src/__tests__/validation.merge-budget.test.ts). |
| Split subscription execution | Exposes standalone source and selected-event execution | See [the subscription boundary](https://github.com/kitten/gqqql/blob/main/llp/0011-graphql-js-shim.guide.md#subscription-boundary). |
| Incremental delivery | GraphQL.js exposes current and legacy incremental APIs | `experimentalExecuteIncrementally` adapts the current format. The specified rules check `@defer` and `@stream` on every schema. Like native validation, the shim reports a single subscription root violation and leaves mistyped label and condition literals to ordinary coercion. Below a subscription root, the shim and native validation accept an explicit `if: null` as disabled when the directive declares a nullable condition. GraphQL.js rejects it. Validation does not enable delivery. Legacy incremental execution is outside the supported surface. |
| Feature profiles | GraphQL.js exposes standalone fragment argument and incremental entry points. | The standalone shim translates those entry points. For wrapped runtime schemas, see [LLP 0017](https://github.com/kitten/gqqql/blob/main/llp/0017-feature-profiles.guide.md#profile-boundaries). |
| Exports and identity | GraphQL.js ships its full public surface and internal module layout | Supported names and deep imports are listed in [the export map](https://github.com/kitten/gqqql/blob/main/packages/graphql-js/package.json). Unsupported imports fail during resolution. ESM and CommonJS share constructors and function identities. |

## API Reference

Standard GraphQL.js-compatible exports are indexed below. Their exact declarations
are available through the [entrypoint](https://github.com/kitten/gqqql/blob/main/packages/graphql-js/src/index.ts) and installed TypeScript types;
only the supported names and paths listed here exist. Observable differences are
listed above. This package implements compatibility adapters, not runtime
re-exports of the `graphql` dependency.

### Import paths

Supported root symbols are also available from their GraphQL.js modules.
File paths work with or without `.js`. Directory imports also accept
`/index` and `/index.js`. See the [complete export map](https://github.com/kitten/gqqql/blob/main/packages/graphql-js/package.json)
for individual modules.

| Path after `@gqqql/graphql-js` | Examples |
|---|---|
| root, `/index`, `/index.js` | All root exports indexed below |
| `/graphql`, `/version` | `graphqlSync`, `versionInfo` |
| `/language` | `/language/ast.js`, `/language/kinds`, `/language/visitor`, `/language/printer` |
| `/language/parser` | Parser functions, `ParseOptions`, `Parser` |
| `/language/lexer` | `Lexer`, `LexerInterface`, `TokenKind`, `Token`, `createToken`, `isPunctuatorTokenKind`, `printCodePointAt`, `readName`, `checkTokenStart` |
| `/type`, `/type.js` | `/type/definition`, `/type/schema`, `/type/scalars`, `/type/directives` |
| `/error` | `/error/GraphQLError`, `/error/locatedError`, `/error/syntaxError` |
| `/execution` | `/execution/execute`, `/execution/values`, `/execution/ExecutionArgs` |
| `/validation` | `/validation/validate`, `/validation/specifiedRules`, `/validation/rules/KnownDirectivesRule` |
| `/utilities` | `/utilities/buildASTSchema`, `/utilities/printSchema`, `/utilities/TypeInfo` |
| `/jsutils/isObjectLike` | `isObjectLike` |

### Root export index

The index includes functions, runtime constants/classes and type-only exports.
Names are grouped by their defining source module; the subpath table above and
[export map](https://github.com/kitten/gqqql/blob/main/packages/graphql-js/package.json) describe import availability.

| Source | Exports |
|---|---|
| [index](https://github.com/kitten/gqqql/blob/main/packages/graphql-js/src/index.ts) | `graphql`, `graphqlSync`, `version`, `versionInfo`, `GraphQLArgs` |
| [value](https://github.com/kitten/gqqql/blob/main/packages/graphql-js/src/value.ts) | `astFromValue`, `getArgumentValues`, `getDirectiveValues`, `getVariableValues`, `typeFromAST`, `valueFromAST`, `valueFromASTUntyped` |
|  | `VariableValues` |
| [error](https://github.com/kitten/gqqql/blob/main/packages/graphql-js/src/error.ts) | `printSourceLocation`, `printLocation`, `syntaxError`, `locatedError`, `fromErrorRecord`, `fromResponseError`, `GraphQLErrorExtensions` |
|  | `GraphQLFormattedErrorExtensions`, `GraphQLFormattedError`, `GraphQLErrorOptions`, `GraphQLError` |
| [execution](https://github.com/kitten/gqqql/blob/main/packages/graphql-js/src/execution.ts) | `responsePathAsArray`, `defaultFieldResolver`, `execute`, `executeSync`, `subscribe`, `validateExecutionArgs`, `experimentalExecuteIncrementally` |
|  | `ResponsePath`, `GraphQLFieldResolver`, `GraphQLTypeResolver`, `GraphQLIsTypeOfFn`, `GraphQLResolveInfoHelpers`, `GraphQLResolveInfo`, `ExecutionArgs` |
|  | `ExecutionHooks`, `AsyncWorkFinishedInfo`, `ExecutionResult`, `FormattedExecutionResult`, `ValidatedExecutionArgs`, `defaultTypeResolver`, `InitialIncrementalExecutionResult` |
|  | `SubsequentIncrementalExecutionResult`, `ExperimentalIncrementalExecutionResults` |
| [language/index](https://github.com/kitten/gqqql/blob/main/packages/graphql-js/src/language/index.ts) | `print`, `stripIgnoredCharacters`, `getOperationAST`, `separateOperations` |
| [language/conversion](https://github.com/kitten/gqqql/blob/main/packages/graphql-js/src/language/conversion.ts) | `fromNativeDocument`, `fromNativeNode`, `isNode`, `QueryDocumentKeys`, `toNativeDocument`, `toNativeNode`, `NativeDocument` |
| [language/kinds](https://github.com/kitten/gqqql/blob/main/packages/graphql-js/src/language/kinds.ts) | `Kind` |
| [language/lexer](https://github.com/kitten/gqqql/blob/main/packages/graphql-js/src/language/lexer.ts) | `Lexer`, `LexerInterface` |
| [language/parser](https://github.com/kitten/gqqql/blob/main/packages/graphql-js/src/language/parser.ts) | `parse`, `parseConstValue`, `parseSchemaCoordinate`, `parseType`, `parseValue`, `ParseOptions` |
| [language/source](https://github.com/kitten/gqqql/blob/main/packages/graphql-js/src/language/source.ts) | `getLocation`, `isSource`, `Source`, `SourceLocation`, `Location`, `Token` |
| [language/tokenKind](https://github.com/kitten/gqqql/blob/main/packages/graphql-js/src/language/tokenKind.ts) | `TokenKind` |
| [language/ast](https://github.com/kitten/gqqql/blob/main/packages/graphql-js/src/language/ast.ts) | `ASTNode`, `ASTKindToNode`, `NameNode`, `DocumentNode`, `DefinitionNode`, `ExecutableDefinitionNode`, `OperationDefinitionNode` |
|  | `SubscriptionOperationDefinitionNode`, `OperationTypeNode`, `VariableDefinitionNode`, `VariableNode`, `SelectionSetNode`, `SelectionNode`, `FieldNode` |
|  | `ArgumentNode`, `ConstArgumentNode`, `FragmentArgumentNode`, `FragmentSpreadNode`, `InlineFragmentNode`, `FragmentDefinitionNode`, `ValueNode` |
|  | `ConstValueNode`, `IntValueNode`, `FloatValueNode`, `StringValueNode`, `BooleanValueNode`, `NullValueNode`, `EnumValueNode` |
|  | `ListValueNode`, `ConstListValueNode`, `ObjectValueNode`, `ConstObjectValueNode`, `ObjectFieldNode`, `ConstObjectFieldNode`, `DirectiveNode` |
|  | `ConstDirectiveNode`, `TypeNode`, `NamedTypeNode`, `ListTypeNode`, `NonNullTypeNode`, `TypeSystemDefinitionNode`, `SchemaDefinitionNode` |
|  | `OperationTypeDefinitionNode`, `TypeDefinitionNode`, `ScalarTypeDefinitionNode`, `ObjectTypeDefinitionNode`, `FieldDefinitionNode`, `InputValueDefinitionNode`, `InterfaceTypeDefinitionNode` |
|  | `UnionTypeDefinitionNode`, `EnumTypeDefinitionNode`, `EnumValueDefinitionNode`, `InputObjectTypeDefinitionNode`, `DirectiveDefinitionNode`, `TypeSystemExtensionNode`, `SchemaExtensionNode` |
|  | `TypeExtensionNode`, `ScalarTypeExtensionNode`, `ObjectTypeExtensionNode`, `InterfaceTypeExtensionNode`, `UnionTypeExtensionNode`, `EnumTypeExtensionNode`, `InputObjectTypeExtensionNode` |
|  | `DirectiveExtensionNode`, `SchemaCoordinateNode`, `TypeCoordinateNode`, `MemberCoordinateNode`, `ArgumentCoordinateNode`, `DirectiveCoordinateNode`, `DirectiveArgumentCoordinateNode` |
|  | `TypedQueryDocumentNode` |
| [language/visitor](https://github.com/kitten/gqqql/blob/main/packages/graphql-js/src/language/visitor.ts) | `getEnterLeaveForKind`, `visit`, `visitInParallel`, `ASTVisitFn`, `ASTVisitor`, `ASTReducer`, `ASTVisitorKeyMap` |
|  | `BREAK` |
| [language/predicates](https://github.com/kitten/gqqql/blob/main/packages/graphql-js/src/language/predicates.ts) | `isExecutableDefinitionNode`, `isTypeSystemDefinitionNode`, `isTypeDefinitionNode`, `isTypeSystemExtensionNode`, `isDefinitionNode`, `concatAST` |
| [schema/index](https://github.com/kitten/gqqql/blob/main/packages/graphql-js/src/schema/index.ts) | `buildSchema`, `buildASTSchema`, `extendSchema`, `printSchema`, `buildClientSchema`, `introspectionFromSchema`, `validateSchema` |
|  | `validateSDL`, `assertValidSDL`, `assertValidSDLExtension`, `assertValidSchema`, `BuildSchemaOptions`, `IntrospectionQuery`, `IntrospectionOptions` |
| [schema/schema](https://github.com/kitten/gqqql/blob/main/packages/graphql-js/src/schema/schema.ts) | `GraphQLSchema`, `isSchema`, `toNativeSchema`, `wrapSchema`, `doTypesOverlap`, `GraphQLSchemaConfig`, `TypeMap`, `SchemaMetaFieldDef`, `TypeMetaFieldDef`, `TypeNameMetaFieldDef` |
| [schema/types](https://github.com/kitten/gqqql/blob/main/packages/graphql-js/src/schema/types.ts) | `DirectiveLocation`, `GraphQLDirective`, `GraphQLEnumType`, `GraphQLInputObjectType`, `GraphQLInterfaceType`, `GraphQLList`, `GraphQLNonNull` |
|  | `GraphQLObjectType`, `GraphQLScalarType`, `GraphQLUnionType`, `getNamedType`, `getNullableType`, `isAbstractType`, `isCompositeType` |
|  | `isDirective`, `isEnumType`, `isInputObjectType`, `isInputType`, `isInterfaceType`, `isIntrospectionType`, `isLeafType` |
|  | `isListType`, `isNamedType`, `isNonNullType`, `isNullableType`, `isObjectType`, `isOutputType`, `isScalarType` |
|  | `isType`, `isUnionType`, `isWrappingType`, `Extensions`, `GraphQLAbstractType`, `GraphQLArgument`, `GraphQLArgumentConfig` |
|  | `GraphQLCompositeType`, `GraphQLDefaultInput`, `GraphQLDirectiveConfig`, `GraphQLEnumTypeConfig`, `GraphQLEnumValue`, `GraphQLEnumValueConfig`, `GraphQLEnumValueConfigMap` |
|  | `GraphQLField`, `GraphQLFieldConfig`, `GraphQLFieldConfigArgumentMap`, `GraphQLFieldConfigMap`, `GraphQLFieldMap`, `GraphQLInputField`, `GraphQLInputFieldConfig` |
|  | `GraphQLInputFieldConfigMap`, `GraphQLInputFieldMap`, `GraphQLInputObjectTypeConfig`, `GraphQLInputType`, `GraphQLInterfaceTypeConfig`, `GraphQLLeafType`, `GraphQLNamedInputType` |
|  | `GraphQLNamedOutputType`, `GraphQLNamedType`, `GraphQLNullableInputType`, `GraphQLNullableOutputType`, `GraphQLNullableType`, `GraphQLObjectTypeConfig`, `GraphQLOutputType` |
|  | `GraphQLScalarInputLiteralCoercer`, `GraphQLScalarInputValueCoercer`, `GraphQLScalarLiteralParser`, `GraphQLScalarOutputValueCoercer`, `GraphQLScalarSerializer`, `GraphQLScalarTypeConfig`, `GraphQLScalarValueParser` |
|  | `GraphQLScalarValueToLiteral`, `GraphQLType`, `GraphQLUnionTypeConfig`, `GraphQLWrappingType`, `Thunk`, `ThunkObjMap`, `ThunkReadonlyArray` |
| [schema/scalar-hooks](https://github.com/kitten/gqqql/blob/main/packages/graphql-js/src/schema/scalar-hooks.ts) | `scalarHooks` |
| [schema/builtins](https://github.com/kitten/gqqql/blob/main/packages/graphql-js/src/schema/builtins.ts) | `DEFAULT_DEPRECATION_REASON`, `GraphQLBoolean`, `GraphQLDeprecatedDirective`, `GraphQLFloat`, `GraphQLID`, `GraphQLIncludeDirective`, `GraphQLInt` |
|  | `GraphQLOneOfDirective`, `GraphQLSkipDirective`, `GraphQLSpecifiedByDirective`, `GraphQLString`, `isSpecifiedDirective`, `isSpecifiedScalarType`, `specifiedDirectives` |
|  | `specifiedScalarTypes` |
| [packages/schema/src/from-introspection](https://github.com/kitten/gqqql/blob/main/packages/schema/src/from-introspection.ts) | `IntrospectionDirective`, `IntrospectionType`, `IntrospectionInputValue`, `IntrospectionTypeRef` |
| [schema/utilities](https://github.com/kitten/gqqql/blob/main/packages/graphql-js/src/schema/utilities.ts) | `getIntrospectionQuery`, `lexicographicSortSchema` |
| [validation](https://github.com/kitten/gqqql/blob/main/packages/graphql-js/src/validation.ts) | `visitWithTypeInfo`, `MaxIntrospectionDepthRule`, `validate`, `FragmentSignature`, `TypeInfo`, `ValidationOptions`, `ValidationContext` |
|  | `ValidationRule`, `ExecutableDefinitionsRule`, `KnownOperationTypesRule`, `UniqueOperationNamesRule`, `LoneAnonymousOperationRule`, `SingleFieldSubscriptionsRule`, `FieldsOnCorrectTypeRule` |
|  | `OverlappingFieldsCanBeMergedRule`, `ScalarLeafsRule`, `KnownArgumentNamesRule`, `UniqueArgumentNamesRule`, `ProvidedRequiredArgumentsRule`, `UniqueFragmentNamesRule`, `KnownTypeNamesRule` |
|  | `FragmentsOnCompositeTypesRule`, `NoUnusedFragmentsRule`, `KnownFragmentNamesRule`, `NoFragmentCyclesRule`, `PossibleFragmentSpreadsRule`, `ValuesOfCorrectTypeRule`, `UniqueInputFieldNamesRule` |
|  | `KnownDirectivesRule`, `UniqueDirectivesPerLocationRule`, `UniqueVariableNamesRule`, `VariablesAreInputTypesRule`, `NoUndefinedVariablesRule`, `NoUnusedVariablesRule`, `VariablesInAllowedPositionRule` |
|  | `specifiedRules`, `NoSchemaIntrospectionCustomRule` |

Deep-only exports are `Parser`, `createToken`, `isPunctuatorTokenKind`,
`printCodePointAt`, `readName`, `checkTokenStart` and `isObjectLike`; their paths are listed above.

### gqqql-specific adapters and options

Native types in the signatures below come from the corresponding `@gqqql/*`
packages. The adapters preserve identities as described in LLP 0011.

### `fromErrorRecord(error: ErrorRecord, source?: Source) => GraphQLError`

Wraps a native error record as a GraphQL error, optionally using source text for location reporting.

```ts
export declare function fromErrorRecord(error: ErrorRecord, source?: Source): GraphQLError;
```

- `error`: Error value to inspect or wrap.
- `source`: GraphQL source, source wrapper, or resolver parent as indicated by its type.

[Source](https://github.com/kitten/gqqql/blob/main/packages/graphql-js/src/error.ts)

### `fromResponseError(error: ResponseError, cause?: unknown) => GraphQLError`

Wraps a native response error as a GraphQL error. Both shim import modes use
the CommonJS implementation. The ESM and CommonJS builds of `@gqqql/errors`
store causes in separate `WeakMap`s keyed by the response error object.
For an error formatted by the ESM build, pass the original cause explicitly
as `fromResponseError(error, cause)` or call
`fromResponseError(error, responseErrorCause(error))` using
`responseErrorCause` from the same module instance that formatted the error.

```ts
export declare function fromResponseError(error: ResponseError, cause?: unknown): GraphQLError;
```

- `error`: Error value to inspect or wrap.
- `cause`: Original thrown value or field failure cause.

[Source](https://github.com/kitten/gqqql/blob/main/packages/graphql-js/src/error.ts)

### `experimentalExecuteIncrementally(args: ExecutionArgs) => PromiseOrValue<ExecutionResult | ExperimentalIncrementalExecutionResults>`

Adapts incremental native execution to the current public incremental result shape. Successful staged execution returns initial and subsequent result streams.

```ts
export declare function experimentalExecuteIncrementally(args: ExecutionArgs): PromiseOrValue<ExecutionResult | ExperimentalIncrementalExecutionResults>;
```

- `args`: Arguments for this operation or resolver call.

[Source](https://github.com/kitten/gqqql/blob/main/packages/graphql-js/src/execution.ts)

### `interface GraphQLResolveInfoHelpers`

```ts
export interface GraphQLResolveInfoHelpers {
    readonly promiseAll: <T>(values: readonly (T | PromiseLike<T>)[]) => Promise<Awaited<T>[]>;
    readonly track: (promises: readonly unknown[]) => void;
}
```

- `promiseAll`: Promise-all helper preserving the resolved element types.
- `track`: Registers pending asynchronous work with execution.

[Source](https://github.com/kitten/gqqql/blob/main/packages/graphql-js/src/execution.ts)

### `interface GraphQLResolveInfo`

```ts
export interface GraphQLResolveInfo {
    readonly fieldName: string;
    readonly fieldNodes: readonly FieldNode[];
    readonly returnType: GraphQLOutputType;
    readonly parentType: GraphQLObjectType;
    readonly path: ResponsePath;
    readonly schema: GraphQLSchema;
    readonly fragments: Readonly<Record<string, FragmentDefinitionNode>>;
    readonly rootValue: unknown;
    readonly operation: OperationDefinitionNode;
    readonly variableValues: VariableValues;
    readonly getAbortSignal: () => AbortSignal | undefined;
    readonly getAsyncHelpers: () => GraphQLResolveInfoHelpers;
}
```

- `fieldName`: Current field name without an alias.
- `fieldNodes`: Public AST field nodes merged for this field.
- `returnType`: Declared field output type.
- `parentType`: Concrete object type containing the field.
- `path`: Root-to-field response path or linked path component, as declared.
- `schema`: Schema metadata used by this operation.
- `fragments`: Named fragment definitions or prepared fragment records.
- `rootValue`: Root parent value supplied to public execution.
- `operation`: Selected query, mutation or subscription operation.
- `variableValues`: Public operation variable values.
- `getAbortSignal`: Accessor for the current execution cancellation signal.
- `getAsyncHelpers`: Accessor for asynchronous execution helpers.

[Source](https://github.com/kitten/gqqql/blob/main/packages/graphql-js/src/execution.ts)

### `interface ExecutionArgs`

```ts
export interface ExecutionArgs {
    readonly [inputPlan]?: InputPlan;
    schema: GraphQLSchema;
    document: DocumentNode;
    rootValue?: unknown;
    contextValue?: unknown;
    variableValues?: Readonly<Record<string, unknown>> | null;
    operationName?: string | null;
    fieldResolver?: GraphQLFieldResolver<any, any> | null;
    typeResolver?: GraphQLTypeResolver<any, any> | null;
    subscribeFieldResolver?: GraphQLFieldResolver<any, any> | null;
    hideSuggestions?: boolean | null;
    abortSignal?: AbortSignal | null;
    enableEarlyExecution?: boolean | null;
    hooks?: ExecutionHooks | null;
    options?: {
        readonly maxCoercionErrors?: number;
    };
}
```

- `[inputPlan]`: Internal input bindings for this combined call.
- `schema`: Schema metadata used by this operation.
- `document`: Parsed operation document.
- `rootValue`: Root parent value supplied to public execution.
- `contextValue`: Opaque context passed to public resolvers.
- `variableValues`: Public operation variable values.
- `operationName`: Optional named-operation selector.
- `fieldResolver`: Fallback public field resolver.
- `typeResolver`: Fallback interface/union type resolver.
- `subscribeFieldResolver`: Fallback public subscription source resolver.
- `hideSuggestions`: Compatibility option; diagnostic suggestions are omitted.
- `abortSignal`: Caller cancellation signal.
- `enableEarlyExecution`: Compatibility execution option accepted by this surface.
- `hooks`: Execution lifecycle callbacks.
- `options.maxCoercionErrors` is accepted for compatibility and does not change the native coercion limit.

[Source](https://github.com/kitten/gqqql/blob/main/packages/graphql-js/src/execution.ts)

### `fromNativeDocument(native: NativeDocument | SchemaDocument) => DocumentNode`

Creates an editable public AST document from native executable or schema AST data.

```ts
export declare function fromNativeDocument(native: NativeDocument | SchemaDocument): DocumentNode;
```

- `native`: Native gqqql object to wrap or convert.

[Source](https://github.com/kitten/gqqql/blob/main/packages/graphql-js/src/language/conversion.ts)

### `fromNativeNode`

Creates the corresponding editable public AST node from native AST data. Overloads below define the accepted node categories.

```ts
export declare function fromNativeNode(native: ConstValue): ConstValueNode;
export declare function fromNativeNode(native: Value): ValueNode;
export declare function fromNativeNode(native: TypeRef): TypeNode;
export declare function fromNativeNode(native: SchemaCoordinate): SchemaCoordinateNode;
export declare function fromNativeNode(native: NativeDocument | SchemaDocument): DocumentNode;
export declare function fromNativeNode(native: string): NameNode;
export declare function fromNativeNode(native: Node | string): ASTNode;
```

- `native`: Native gqqql object to wrap or convert.

[Source](https://github.com/kitten/gqqql/blob/main/packages/graphql-js/src/language/conversion.ts)

### `toNativeDocument(document: DocumentNode) => NativeDocument`

Converts or recovers a native document from a public document AST.

```ts
export declare function toNativeDocument(document: DocumentNode): NativeDocument;
```

- `document`: Parsed GraphQL document.

[Source](https://github.com/kitten/gqqql/blob/main/packages/graphql-js/src/language/conversion.ts)

### `toNativeNode`

Converts a public node to its native representation. Overloads below define the supported node categories.

```ts
export declare function toNativeNode(node: NameNode): string;
export declare function toNativeNode(node: ConstValueNode): ConstValue;
export declare function toNativeNode(node: ValueNode): Value;
export declare function toNativeNode(node: TypeNode): TypeRef;
export declare function toNativeNode(node: SchemaCoordinateNode): SchemaCoordinate;
export declare function toNativeNode(node: DocumentNode): NativeDocument;
export declare function toNativeNode(node: Exclude<ASTNode, NameNode>): Node;
export declare function toNativeNode(node: ASTNode): Node | string;
```

- `node`: AST node to inspect, convert or coerce.

[Source](https://github.com/kitten/gqqql/blob/main/packages/graphql-js/src/language/conversion.ts)

### `type NativeDocument`

```ts
export type NativeDocument = Document<ExecutableDefinition | TypeSystemDefinition>;
```

[Source](https://github.com/kitten/gqqql/blob/main/packages/graphql-js/src/language/conversion.ts)

### `interface ParseOptions`

```ts
export interface ParseOptions {
    noLocation?: boolean | undefined;
    maxLexicalTokens?: number | undefined;
    maxTokens?: number | undefined;
    maxComments?: number | undefined;
    maxSourceLength?: number | undefined;
    fragmentArguments?: boolean | undefined;
    experimentalFragmentArguments?: boolean | undefined;
    allowEmptySelectionSets?: boolean | undefined;
    lexer?: LexerInterface | undefined;
}
```

- `noLocation`: Parser compatibility flag; parsed views omit loc.
- `maxLexicalTokens`: Token ceiling used in preference to `maxTokens`.
- `maxTokens`: Maximum significant lexical tokens accepted. Independently, parsing reports a located syntax error above 256 active grammar constructs.
- `maxComments`: Maximum comment tokens accepted by the lexer.
- `maxSourceLength`: Maximum source length in UTF-16 code units.
- `fragmentArguments` enables fragment arguments. The GraphQL.js spelling
  `experimentalFragmentArguments` is an alias. An explicit `fragmentArguments`
  value takes precedence.
- `allowEmptySelectionSets`: Accepted for compatibility. The parser accepts empty selection sets regardless of this flag.
- `lexer`: Optional caller-provided lexer state.

[Source](https://github.com/kitten/gqqql/blob/main/packages/graphql-js/src/language/parser.ts)

### `toNativeSchema(schema: GraphQLSchema) => Schema`

Returns the native schema metadata underlying a public schema wrapper.
The result omits field resolvers, subscription handlers and custom scalar
hooks. Use the shim executor to keep the installed behavior. For native
execution, supply resolvers separately and pass `scalarHooks(schema)` as
the scalar map.

```ts
export declare function toNativeSchema(schema: GraphQLSchema): Schema;
```

[Source](https://github.com/kitten/gqqql/blob/main/packages/graphql-js/src/schema/schema.ts)

### `wrapSchema(native: Schema) => GraphQLSchema`

Returns a stable public wrapper for a native schema.

```ts
export declare function wrapSchema(native: Schema): GraphQLSchema;
```

- `native`: Native gqqql object to wrap or convert.

[Source](https://github.com/kitten/gqqql/blob/main/packages/graphql-js/src/schema/schema.ts)

### `scalarHooks(schema: GraphQLSchema) => ReadonlyMap<string, ScalarHooks>`

Collects configured scalar coercion hooks from the public schema for the native engine.

```ts
export declare function scalarHooks(schema: GraphQLSchema): ReadonlyMap<string, ScalarHooks>;
```

[Source](https://github.com/kitten/gqqql/blob/main/packages/graphql-js/src/schema/scalar-hooks.ts)

### `interface BuildSchemaOptions`

```ts
export interface BuildSchemaOptions {
    assumeValid?: boolean;
    assumeValidSDL?: boolean;
    noLocation?: boolean;
}
```

- `assumeValid`, `assumeValidSDL`: either suppresses throwing construction
  diagnostics; the diagnostics remain available to later schema validation.
- `noLocation`: accepted for compatibility; native schema metadata stores no locations.

Converting a programmatic schema to native records performs construction checks.
Use `validateSchema` or `assertValidSchema` for full schema validation.
`graphql` and `graphqlSync` validate the schema before parsing the request.

[Source](https://github.com/kitten/gqqql/blob/main/packages/graphql-js/src/schema/index.ts)

### `interface ValidationOptions`

```ts
export interface ValidationOptions {
    readonly maxErrors?: number;
    readonly hideSuggestions?: boolean | null;
    readonly allowEmptySelectionSets?: boolean;
    readonly [inputPlan]?: InputPlan;
}
```

- `maxErrors`: Maximum diagnostics collected by validation.
- `hideSuggestions`: Compatibility option; diagnostic suggestions are omitted.
- `allowEmptySelectionSets`: Exposed to custom validation rules. Enabling it disables reuse of completed checks.
- `[inputPlan]`: Internal target for validated constants.

[Source](https://github.com/kitten/gqqql/blob/main/packages/graphql-js/src/validation.ts)
