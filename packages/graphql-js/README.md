# @gqqql/graphql-js

Use gqqql with libraries that expect GraphQL.js 17.1 schema classes, syntax
trees and resolvers. The shim implements a [subset of the API](#root-export-index).
Check the [differences from GraphQL.js](#differences-from-graphqljs-171)
before switching an existing application.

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

For code that already imports `graphql`, install the shim under that name.

```sh
pnpm add graphql@npm:@gqqql/graphql-js
```

A workspace override also redirects imports from dependencies.

```yaml
# pnpm-workspace.yaml
overrides:
  graphql: npm:@gqqql/graphql-js
```

## Implementation

The shim wraps native schemas and builds AST nodes and resolver metadata
on demand. ESM, CommonJS and [deep imports](#import-paths) share the same
constructors and functions. The shim runs without generating JavaScript.

Standalone calls bypass the native runner’s request limits and error masking.
Validation has a fixed [field merge budget](https://github.com/kitten/gqqql/blob/main/llp/0011-graphql-js-shim.guide.md#field-merge-budget).
For parser limits, see [ParseOptions](#interface-parseoptions).

[LLP 0011](https://github.com/kitten/gqqql/blob/main/llp/0011-graphql-js-shim.guide.md) describes the shim.
The [consumer inventory](https://github.com/kitten/gqqql/blob/main/llp/references.md#shim-compatibility-evidence)
lists the integrations covered by tests.

## Differences from GraphQL.js 17.1

| Surface | GraphQL.js 17.1 | gqqql shim |
|---|---|---|
| Parsed documents | Ordinary AST objects with locations by default | The parser builds AST views on demand and omits `loc`. Only documents parsed by the shim reuse their native conversion. You can replace `SelectionSetNode.selections` before passing the document to validation or execution. After that, edits through `visit` produce a new document. |
| Errors | Validation and execution can refer to AST nodes and source locations | Results contain `GraphQLError` instances. The shim computes parser locations on access and preserves supplied nodes, locations and paths. Custom literal and introspection depth errors include `extensions.coordinate` when available. Wording can differ. The shim shortens long names, literals and scalar messages without reducing `maxErrors`. |
| Schemas | Type classes directly hold configuration and resolvers | Field resolvers are writable. The underlying native schema is read-only. With or without SDL, the shim exposes applied directives and required AST properties such as field and input types. Optional members can be absent. Caller-supplied AST nodes retain their identity. Structural AST rewriting, `mapSchema`, merging and stitching are unsupported. |
| Execution | The executor passes resolver metadata as data properties on `info`. | The shim passes `(source, args, context, info)` with the original context. Spreading `info` reads its [lazy properties](https://github.com/kitten/gqqql/blob/main/llp/0011-graphql-js-shim.guide.md#lazy-resolver-info). Native resolvers use a [different field interface](https://github.com/kitten/gqqql/blob/main/llp/0009-execution.guide.md#per-object-resolver-info). |
| Returned errors | Returning an `Error` fails its field or list item. Subscription setup errors include the root response key in the path. | The shim preserves the returned error as `originalError` and skips descendant callbacks. Subscription setup errors omit `path`. Native execution treats returned errors as ordinary values. See [returned error tests](https://github.com/kitten/gqqql/blob/main/packages/graphql-js/src/__tests__/execution.returned-errors.test.ts). |
| Writable field resolver hooks | Read when resolving each field position | The shim [reads the hooks at the start of execution](https://github.com/kitten/gqqql/blob/main/llp/0011-graphql-js-shim.guide.md#resolver-routing-by-coordinate). Changes during a request apply to later executions. |
| Null variable in `@include` or `@skip` | Coercing a null variable for `@include(if:)` or `@skip(if:)` raises an execution error, even when a non-null variable default makes the use valid. | Field collection reads the coerced variable directly. Null excludes the selection for `@include` and keeps it for `@skip`. See [LLP 0009](https://github.com/kitten/gqqql/blob/main/llp/0009-execution.guide.md#field-plans). |
| Async iterable list results | Ordinary `execute` can consume an async iterable for a list field. | Ordinary `execute` supports synchronous iterables for list fields. The incremental executor accepts async iterables, including streamed enum values and objects with `isTypeOf`. |
| Validation | Standard rule visitors and custom rules use the GraphQL.js traversal | Built-in checks use gqqql validation. Custom visitors receive the shim’s `ValidationContext` and `TypeInfo`. With default options, the shim can reuse successful checks for the same parsed document, schema and rules. Visitors combined with `visitInParallel` run on every call. |
| Extra validation rule errors | Extra and specified rule errors are interleaved in document traversal order. | The shim reports specified rule errors first. With `maxErrors`, [different errors can reach the caller](https://github.com/kitten/gqqql/blob/main/packages/graphql-js/src/__tests__/index.test.ts). |
| Directive and alias-conflict errors below a leaf | An alias conflict in the invalid selection set is reported before an unknown directive on one of the fields. | The shim checks directives before merging fields. With [`maxErrors: 2`](https://github.com/kitten/gqqql/blob/main/packages/graphql-js/src/__tests__/index.test.ts), the first two errors concern the leaf and the unknown directive. |
| Field merge work budget | `OverlappingFieldsCanBeMergedRule` ends validation with `Validation aborted.` after a bounded amount of merge work. Errors reported earlier in its traversal are kept. | `validate` returns `Validation aborted.` alone when the native merge work budget is exhausted. The budget covers field comparisons, expansion and scanning of selection sets, and analysis of fragment arguments. A directly invoked rule throws the error. A large fragment used in many selection sets can exceed the [field merge budget](https://github.com/kitten/gqqql/blob/main/llp/0011-graphql-js-shim.guide.md#field-merge-budget) even when [GraphQL.js accepts it](https://github.com/kitten/gqqql/blob/main/packages/graphql-js/src/__tests__/validation.merge-budget.test.ts). |
| Split subscription execution | Provides separate functions to open a subscription source and execute an event. | [`subscribe`](https://github.com/kitten/gqqql/blob/main/llp/0011-graphql-js-shim.guide.md#subscription-boundary) opens the source and executes each event. The shim exposes no separate entry points for those steps. |
| Incremental delivery | GraphQL.js exposes current and legacy incremental APIs | `experimentalExecuteIncrementally` adapts the current format. The shim has no legacy incremental API. Validation checks `@defer` and `@stream` on every schema without enabling delivery. It reports a subscription root violation once. Ordinary coercion handles mistyped label and condition literals. Below the subscription root, `if: null` disables a directive with a nullable condition. GraphQL.js rejects that value. |
| Feature profiles | GraphQL.js exposes standalone fragment argument and incremental entry points. | The standalone shim supports fragment arguments and incremental execution. A wrapped runtime schema retains its [feature settings](https://github.com/kitten/gqqql/blob/main/llp/0017-feature-profiles.guide.md#profile-boundaries). |
| Exports and identity | GraphQL.js ships its full public surface and internal module layout | The [export map](https://github.com/kitten/gqqql/blob/main/packages/graphql-js/package.json) lists all supported import paths. Other paths fail to resolve. |

## API Reference

The [package entry point](https://github.com/kitten/gqqql/blob/main/packages/graphql-js/src/index.ts)
and the installed TypeScript declarations provide the exact signatures.

### Import paths

File imports work with or without `.js`. Directory imports also accept
`/index` and `/index.js`.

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

The table groups runtime exports and TypeScript types by source file.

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

## gqqql-specific adapters and options

The native types in these signatures come from the corresponding `@gqqql/*` packages.

### `fromErrorRecord(error: ErrorRecord, source?: Source) => GraphQLError`

Converts a native error to a `GraphQLError`. For a syntax error, `source`
provides the text for the error excerpt.

```ts
export declare function fromErrorRecord(error: ErrorRecord, source?: Source): GraphQLError;
```

[Source](https://github.com/kitten/gqqql/blob/main/packages/graphql-js/src/error.ts)

### `fromResponseError(error: ResponseError, cause?: unknown) => GraphQLError`

Converts a response error to a `GraphQLError`. Both shim import modes use
the CommonJS build of `@gqqql/errors` to look up the cause. The ESM build
stores causes separately. If it formatted the error, pass the cause directly
or call `fromResponseError(error, responseErrorCause(error))` with
`responseErrorCause` from that same ESM instance.

```ts
export declare function fromResponseError(error: ResponseError, cause?: unknown): GraphQLError;
```

[Source](https://github.com/kitten/gqqql/blob/main/packages/graphql-js/src/error.ts)

### `experimentalExecuteIncrementally(args: ExecutionArgs) => PromiseOrValue<ExecutionResult | ExperimentalIncrementalExecutionResults>`

For incremental delivery, read the first payload from `initialResult` and
iterate over `subsequentResults` for updates. Otherwise the call returns a
single execution result.

```ts
export declare function experimentalExecuteIncrementally(args: ExecutionArgs): PromiseOrValue<ExecutionResult | ExperimentalIncrementalExecutionResults>;
```

[Source](https://github.com/kitten/gqqql/blob/main/packages/graphql-js/src/execution.ts)

### `interface GraphQLResolveInfoHelpers`

```ts
export interface GraphQLResolveInfoHelpers {
    readonly promiseAll: <T>(values: readonly (T | PromiseLike<T>)[]) => Promise<Awaited<T>[]>;
    readonly track: (promises: readonly unknown[]) => void;
}
```

`track` registers pending work with the `asyncWorkFinished` hook.
`promiseAll` calls `Promise.all` and tracks the inputs when the hook is present.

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

For `{ author: user { name } }`, the `user` resolver sees `fieldName` set
to `"user"` and `path.key` set to `"author"`. The linked `path` also includes
list indices. `fieldNodes` contains the selections merged into this field,
and `parentType` is the concrete object type.

`getAbortSignal()` returns the caller’s cancellation signal, if supplied.
`getAsyncHelpers()` returns the [promise helpers](#interface-graphqlresolveinfohelpers).

[Source](https://github.com/kitten/gqqql/blob/main/packages/graphql-js/src/execution.ts)

### `interface ExecutionArgs`

```ts
export interface ExecutionArgs {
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

`operationName` selects an operation from `document`. Resolvers receive
`rootValue` as the parent of root fields and `contextValue` as their context.
`fieldResolver`, `typeResolver` and `subscribeFieldResolver` supply fallbacks
for fields, abstract types and subscription sources.

`abortSignal` carries cancellation. `hooks.asyncWorkFinished` runs after
tracked work settles. The shim accepts `hideSuggestions`, `enableEarlyExecution`
and `options.maxCoercionErrors` for compatibility. It omits suggestions and
uses native scheduling and coercion limits regardless of those settings.

[Source](https://github.com/kitten/gqqql/blob/main/packages/graphql-js/src/execution.ts)

### `fromNativeDocument(native: NativeDocument | SchemaDocument) => DocumentNode`

Converts a native executable or schema document to a GraphQL.js AST without locations.

```ts
export declare function fromNativeDocument(native: NativeDocument | SchemaDocument): DocumentNode;
```

[Source](https://github.com/kitten/gqqql/blob/main/packages/graphql-js/src/language/conversion.ts)

### `fromNativeNode`

Converts a native node to a GraphQL.js node. A string becomes a `NameNode`.

```ts
export declare function fromNativeNode(native: ConstValue): ConstValueNode;
export declare function fromNativeNode(native: Value): ValueNode;
export declare function fromNativeNode(native: TypeRef): TypeNode;
export declare function fromNativeNode(native: SchemaCoordinate): SchemaCoordinateNode;
export declare function fromNativeNode(native: NativeDocument | SchemaDocument): DocumentNode;
export declare function fromNativeNode(native: string): NameNode;
export declare function fromNativeNode(native: Node | string): ASTNode;
```

[Source](https://github.com/kitten/gqqql/blob/main/packages/graphql-js/src/language/conversion.ts)

### `toNativeDocument(document: DocumentNode) => NativeDocument`

For documents parsed by the shim, this returns the original native document.
For other documents, it converts the AST on each call.

```ts
export declare function toNativeDocument(document: DocumentNode): NativeDocument;
```

[Source](https://github.com/kitten/gqqql/blob/main/packages/graphql-js/src/language/conversion.ts)

### `toNativeNode`

Converts a GraphQL.js node to its native form. A `NameNode` becomes a string.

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

`maxSourceLength` counts UTF-16 code units. `maxComments` limits comment
tokens. `maxLexicalTokens` limits significant tokens and takes precedence
over `maxTokens`. Nesting beyond 256 active grammar constructs produces a
syntax error at the opening token.

`fragmentArguments` enables fragment arguments and takes precedence over
its alias `experimentalFragmentArguments`. The parser accepts empty
selection sets and omits `loc` regardless of `allowEmptySelectionSets` and
`noLocation`. The `lexer` option accepts a custom lexer.

[Source](https://github.com/kitten/gqqql/blob/main/packages/graphql-js/src/language/parser.ts)

### `toNativeSchema(schema: GraphQLSchema) => Schema`

Returns the native schema without the field resolvers, subscription handlers
or custom scalar hooks installed on the wrapper. The shim executor uses
those callbacks directly. For native execution, supply resolvers separately
and pass `scalarHooks(schema)` as the scalar map.

```ts
export declare function toNativeSchema(schema: GraphQLSchema): Schema;
```

[Source](https://github.com/kitten/gqqql/blob/main/packages/graphql-js/src/schema/schema.ts)

### `wrapSchema(native: Schema) => GraphQLSchema`

Repeated calls with the same native schema return the same `GraphQLSchema` instance.

```ts
export declare function wrapSchema(native: Schema): GraphQLSchema;
```

[Source](https://github.com/kitten/gqqql/blob/main/packages/graphql-js/src/schema/schema.ts)

### `scalarHooks(schema: GraphQLSchema) => ReadonlyMap<string, ScalarHooks>`

Maps each custom scalar’s name to its native coercion hooks.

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

With `assumeValid` or `assumeValidSDL`, construction errors surface during
schema validation. The `noLocation` flag has no effect on native schema
metadata, which stores no source locations.

Converting a programmatic schema runs construction checks.
`validateSchema` returns schema errors and `assertValidSchema` throws on failure.
`graphql` and `graphqlSync` validate the schema before parsing the request.

[Source](https://github.com/kitten/gqqql/blob/main/packages/graphql-js/src/schema/index.ts)

### `interface ValidationOptions`

```ts
export interface ValidationOptions {
    readonly maxErrors?: number;
    readonly hideSuggestions?: boolean | null;
    readonly allowEmptySelectionSets?: boolean;
}
```

`maxErrors` caps the number of validation errors. If another error occurs,
the shim appends a message reporting that validation stopped.
Suggestions are omitted regardless of `hideSuggestions`. Custom validation
rules can read `allowEmptySelectionSets`. Enabling it turns off reuse of
completed checks.

[Source](https://github.com/kitten/gqqql/blob/main/packages/graphql-js/src/validation.ts)
