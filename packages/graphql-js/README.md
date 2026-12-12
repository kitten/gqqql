# @gqqql/graphql-js

GraphQL.js-compatible schema classes, AST shapes and execution functions backed by
gqqql. Use this package for libraries that expect the GraphQL.js 17.1 API surface.
The supported exports and compatibility differences are listed below.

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

## Implementation

Stable schema wrappers and lazy AST/resolver views adapt the native engine at this
package boundary. ESM, CommonJS and supported deep imports share constructors and
function identities. The shim does not generate JavaScript at runtime. It targets
the implemented GraphQL.js 17.1 surface, rather than every internal module or API.
Native runner security ceilings and masking do not apply to standalone shim calls.

[LLP 0011](../../llp/0011-graphql-js-shim.guide.md) describes the compatibility
surface; [LLP 0017](../../llp/0017-feature-profiles.guide.md) describes feature-bound
schemas. The [consumer inventory](../../docs/support/compat-surface.md) records
integration coverage.

## Differences from GraphQL.js 17.1

[LLP 0011](../../llp/0011-graphql-js-shim.guide.md#scope-decided) governs the compatibility boundary.

| Surface | GraphQL.js 17.1 | gqqql shim |
|---|---|---|
| Parsed documents | Ordinary AST objects with locations by default | Lazy read-only AST views always omit `loc`. Use `fromNativeDocument` for an editable public AST or `toNativeDocument` to convert back. |
| Errors | Validation and execution can refer to AST nodes and source locations | Results still carry `GraphQLError` instances. Parser locations are computed on access. Source-backed custom scalar literal validation errors include locations. Other validation and execution errors omit source locations and include `extensions.coordinate` when available. Diagnostics can differ in wording. |
| Schemas | Type classes directly hold configuration and resolvers | Stable type wrappers expose writable field resolvers over immutable native schema metadata. |
| Execution | The stock executor consumes GraphQL.js ASTs and schema objects. Resolver info has own data properties. | Execution maps requests to native plans. Resolvers receive the original context and arguments in the same order. Resolver info reads use [shared prototype getters](../../llp/0011-graphql-js-shim.guide.md#lazy-resolver-info), which are absent from own-key enumeration and object spread. Ordinary native resolvers use the [native per-object info interface](../../llp/0009-execution.guide.md#per-object-resolver-info). |
| Writable field resolver hooks | Read when resolving each field position | See the [execution-entry hook binding](../../llp/0011-graphql-js-shim.guide.md#resolver-routing-by-coordinate). |
| Null conditional directive variable | Coercing a null variable for `@include(if:)` or `@skip(if:)` raises an execution error, even when a non-null variable default makes the use valid. | Field collection reads the coerced variable directly. Null excludes the selection for `@include` and keeps it for `@skip`. See [LLP 0009](../../llp/0009-execution.guide.md#field-plans). |
| Async iterable list results | Ordinary `execute` can consume an async iterable for a list field. | Ordinary `execute` supports synchronous iterables for list fields. The incremental executor accepts async iterables, including streamed enum values and objects with `isTypeOf`. |
| Validation | Standard rule visitors and custom rules use the GraphQL.js traversal | Standard rules use gqqql validation; custom visitors use the shim's `ValidationContext` and `TypeInfo`. |
| Extra validation rule errors | Extra and specified rule errors are interleaved in document traversal order. | Specified rule errors come first. `maxErrors` can retain a different diagnostic. See [the pinned shim tests](src/shim.test.ts#L957). |
| Directive and alias-conflict errors below a leaf | An alias conflict in the invalid selection set is reported before an unknown directive on one of the fields. | Directive validation runs before document-exit field merging. At `maxErrors: 2`, the shim keeps the leaf error and the directive error before truncation. GraphQL.js keeps the leaf error and the alias conflict. See [the pinned shim test](src/shim.test.ts#L987). |
| Split subscription execution | Exposes standalone source and selected-event execution | See [the subscription boundary](../../llp/0011-graphql-js-shim.guide.md#subscription-boundary). |
| Incremental delivery | GraphQL.js exposes current and legacy incremental APIs | `experimentalExecuteIncrementally` adapts the current format. Legacy incremental execution is outside the supported surface. |
| Feature profiles | GraphQL.js exposes standalone fragment argument and incremental entry points. | The standalone shim translates those entry points. For wrapped runtime schemas, see [LLP 0017](../../llp/0017-feature-profiles.guide.md#profile-boundaries). |
| Exports and identity | GraphQL.js ships its full public surface and internal module layout | Supported names and deep imports are listed in [the export map](package.json). Unsupported imports fail during resolution. ESM and CommonJS share constructors and function identities. |


## API Reference

Declarations below cover every unique export from the root and supported subpaths.
An export available from several entry points is documented once. Signature types
use the names in the linked source; unexported support types remain source-defined.

| Import path | Surface |
|---|---|
| `@gqqql/graphql-js`, `/index`, `/index.js` | Complete root surface |
| `/language/ast` | AST types, kind tags and conversion helpers |
| `/language/parser`, `/language/parser.js` | Parser functions, options and `Parser` |
| `/language/lexer`, `/language/lexer.js` | Lexer, tokens and lexer helpers |
| `/validation/validate`, `/validation/validate.js` | Validation functions and context types |
| `/type`, `/type.js` | Schema/type classes and helpers |
| `/execution`, `/execution/execute`, `/execution/execute.js` | Execution functions and types |
| `/execution/values`, `/execution/values.js` | Argument and variable coercion helpers |
| `/jsutils/isObjectLike`, `/jsutils/isObjectLike.js` | `isObjectLike` |

### `graphql(args: GraphQLArgs) => Promise<ExecutionResult>`

Validates the schema, parses the source, validates the document and asynchronously executes it. Parse, validation and execution request errors are returned as GraphQL errors.

```ts
export declare function graphql(args: GraphQLArgs): Promise<ExecutionResult>;
```

- `args`: Arguments for this operation or resolver call.
- Returns: `Promise<ExecutionResult>`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/index.ts).

### `graphqlSync(args: GraphQLArgs) => ExecutionResult`

Performs the same preparation as `graphql` and executes synchronously. Asynchronous resolver work is rejected by synchronous execution.

```ts
export declare function graphqlSync(args: GraphQLArgs): ExecutionResult;
```

- `args`: Arguments for this operation or resolver call.
- Returns: `ExecutionResult`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/index.ts).

### `astFromValue(value: unknown, type: GraphQLInputType) => ValueNode | null`

Converts a runtime input value to a public AST value using the supplied GraphQL input type. Returns null when no AST value can be produced.

```ts
export declare function astFromValue(value: unknown, type: GraphQLInputType): ValueNode | null;
```

- `value`: Value to inspect or convert.
- `type`: GraphQL type used for this operation.
- Returns: `ValueNode | null`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/value.ts).

### `getArgumentValues(definition: GraphQLField<any, any> | GraphQLDirective, node: FieldNode | DirectiveNode, variableValues?: VariableValues | ObjMap | null, _fragmentVariables?: unknown, _hideSuggestions?: boolean) => Record<string, unknown>`

Coerces the arguments on a field or directive node against its definition and supplied variables. Returns the argument record or throws a GraphQL error.

```ts
export declare function getArgumentValues(definition: GraphQLField<any, any> | GraphQLDirective, node: FieldNode | DirectiveNode, variableValues?: VariableValues | ObjMap | null, _fragmentVariables?: unknown, _hideSuggestions?: boolean): Record<string, unknown>;
```

- `definition`: Schema field/directive definition used for coercion.
- `node`: AST node to inspect, convert or coerce.
- `variableValues`: Coerced variable values used by the operation.
- `_fragmentVariables`: Compatibility argument; unused by this implementation.
- `_hideSuggestions`: Compatibility argument; this implementation does not produce suggestions.
- Returns: `Record<string, unknown>`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/execution/values`, `@gqqql/graphql-js/execution/values.js`. [Source](src/value.ts).

### `getDirectiveValues(definition: GraphQLDirective, node: { readonly directives?: readonly DirectiveNode[]; }, variableValues?: VariableValues | ObjMap | null) => Record<string, unknown> | undefined`

Finds the named directive on the node and coerces its arguments. Returns undefined when that directive is absent.

```ts
export declare function getDirectiveValues(definition: GraphQLDirective, node: {
    readonly directives?: readonly DirectiveNode[];
}, variableValues?: VariableValues | ObjMap | null): Record<string, unknown> | undefined;
```

- `definition`: Schema field/directive definition used for coercion.
- `node`: AST node to inspect, convert or coerce.
- `variableValues`: Coerced variable values used by the operation.
- Returns: `Record<string, unknown> | undefined`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/execution/values`, `@gqqql/graphql-js/execution/values.js`. [Source](src/value.ts).

### `getVariableValues(schema: GraphQLSchema, nodes: readonly VariableDefinitionNode[], inputs: ObjMap, _options?: { maxErrors?: number; hideSuggestions?: boolean; }) => VariableResult`

Coerces raw variable inputs against the variable definitions. Returns `{ variableValues: { sources, coerced } }` or `{ errors }`; the compatibility _options argument is unused.

```ts
export declare function getVariableValues(schema: GraphQLSchema, nodes: readonly VariableDefinitionNode[], inputs: ObjMap, _options?: {
    maxErrors?: number;
    hideSuggestions?: boolean;
}): VariableResult;
```

- `schema`: Schema used for type lookup, validation or execution.
- `nodes`: AST nodes associated with definitions or diagnostics.
- `inputs`: Raw variable input values.
- `_options`: Compatibility options accepted by this entry point.
- Returns: `VariableResult`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/execution/values`, `@gqqql/graphql-js/execution/values.js`. [Source](src/value.ts).

### `typeFromAST(schema: GraphQLSchema, node: TypeNode) => GraphQLType | undefined`

Resolves a public type AST through the schema, including list and non-null wrappers. Returns undefined for an unknown named type.

```ts
export declare function typeFromAST(schema: GraphQLSchema, node: TypeNode): GraphQLType | undefined;
```

- `schema`: Schema used for type lookup, validation or execution.
- `node`: AST node to inspect, convert or coerce.
- Returns: `GraphQLType | undefined`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/value.ts).

### `valueFromAST(node: ValueNode | null | undefined, type: GraphQLInputType, variables?: ObjMap | null) => unknown`

Coerces a public value AST against an input type using optional variables.

```ts
export declare function valueFromAST(node: ValueNode | null | undefined, type: GraphQLInputType, variables?: ObjMap | null): unknown;
```

- `node`: AST node to inspect, convert or coerce.
- `type`: GraphQL type used for this operation.
- `variables`: Variables referenced by a value or operation.
- Returns: `unknown`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/value.ts).

### `valueFromASTUntyped(node: ValueNode, variables?: ObjMap | null) => unknown`

Converts a public value AST to JavaScript values without a schema type.

```ts
export declare function valueFromASTUntyped(node: ValueNode, variables?: ObjMap | null): unknown;
```

- `node`: AST node to inspect, convert or coerce.
- `variables`: Variables referenced by a value or operation.
- Returns: `unknown`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/value.ts).

### `interface VariableValues`

VariableValues fields and callback signatures are defined below. Inherited fields retain the contract of the extended interface.

```ts
export interface VariableValues {
    readonly sources: Readonly<Record<string, {
        readonly signature: VariableSignature;
        readonly value?: unknown;
    }>>;
    readonly coerced: ObjMap;
}
```

- `sources`: sources: Readonly<Record<string, { readonly signature: VariableSignature; readonly value?: unknown; }>>.
- `coerced`: coerced: ObjMap.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/execution/values`, `@gqqql/graphql-js/execution/values.js`. [Source](src/value.ts).

### `version`

Compatibility version string: `17.1.0`.

```ts
export declare const version = "17.1.0";
```

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/index.ts).

### `versionInfo`

Frozen compatibility version components, including a null prerelease tag.

```ts
export declare const versionInfo: Readonly<{
    major: 17;
    minor: 1;
    patch: 0;
    preReleaseTag: null;
}>;
```

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/index.ts).

### `interface GraphQLArgs`

GraphQLArgs fields and callback signatures are defined below. Inherited fields retain the contract of the extended interface.

```ts
export interface GraphQLArgs extends Omit<ExecutionArgs, 'document'> {
    source: string | Source;
}
```

- `source`: GraphQL source wrapper.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/index.ts).

### `printSourceLocation(source: Source, location: SourceLocation) => string`

Formats the source excerpt around a one-based line/column location.

```ts
export declare function printSourceLocation(source: Source, location: SourceLocation): string;
```

- `source`: GraphQL source, source wrapper, or resolver parent as indicated by its type.
- `location`: Source location or offset as indicated by its type.
- Returns: `string`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/error.ts).

### `printLocation(loc: NonNullable<ASTNode["loc"]>) => string`

Formats the source excerpt at an AST location.

```ts
export declare function printLocation(loc: NonNullable<ASTNode['loc']>): string;
```

- `loc`: AST location with source and start offset.
- Returns: `string`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/error.ts).

### `syntaxError(source: Source, position: number, description: string) => GraphQLError`

Constructs a GraphQL syntax error from a source, zero-based offset and description.

```ts
export declare function syntaxError(source: Source, position: number, description: string): GraphQLError;
```

- `source`: GraphQL source, source wrapper, or resolver parent as indicated by its type.
- `position`: Zero-based UTF-16 source offset.
- `description`: Diagnostic text.
- Returns: `GraphQLError`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/error.ts).

### `locatedError(cause: unknown, nodes?: ASTNode | readonly ASTNode[] | null, path?: readonly (string | number)[] | null) => GraphQLError`

Converts a thrown cause to a GraphQL error with the supplied nodes and response path.

```ts
export declare function locatedError(cause: unknown, nodes?: ASTNode | readonly ASTNode[] | null, path?: readonly (string | number)[] | null): GraphQLError;
```

- `cause`: Original thrown value or field failure cause.
- `nodes`: AST nodes associated with definitions or diagnostics.
- `path`: Response path associated with the result or error.
- Returns: `GraphQLError`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/error.ts).

### `fromErrorRecord(error: ErrorRecord, source?: Source) => GraphQLError`

Wraps a native error record as a GraphQL error, optionally using source text for location reporting.

```ts
export declare function fromErrorRecord(error: ErrorRecord, source?: Source): GraphQLError;
```

- `error`: Error value to inspect or wrap.
- `source`: GraphQL source, source wrapper, or resolver parent as indicated by its type.
- Returns: `GraphQLError`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/error.ts).

### `fromResponseError(error: ResponseError, cause?: unknown) => GraphQLError`

Wraps a native response error as a GraphQL error and retains an optional original cause.

```ts
export declare function fromResponseError(error: ResponseError, cause?: unknown): GraphQLError;
```

- `error`: Error value to inspect or wrap.
- `cause`: Original thrown value or field failure cause.
- Returns: `GraphQLError`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/error.ts).

### `interface GraphQLErrorExtensions`

GraphQLErrorExtensions fields and callback signatures are defined below. Inherited fields retain the contract of the extended interface.

```ts
export interface GraphQLErrorExtensions {
    [attributeName: string]: unknown;
}
```

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/error.ts).

### `interface GraphQLFormattedErrorExtensions`

GraphQLFormattedErrorExtensions fields and callback signatures are defined below. Inherited fields retain the contract of the extended interface.

```ts
export interface GraphQLFormattedErrorExtensions {
    [attributeName: string]: unknown;
}
```

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/error.ts).

### `interface GraphQLFormattedError`

GraphQLFormattedError fields and callback signatures are defined below. Inherited fields retain the contract of the extended interface.

```ts
export interface GraphQLFormattedError {
    readonly message: string;
    readonly locations?: readonly SourceLocation[];
    readonly path?: readonly (string | number)[];
    readonly extensions?: GraphQLFormattedErrorExtensions;
}
```

- `message`: Human-readable error message.
- `locations`: Error locations or allowed directive locations, as declared.
- `path`: Root-to-field response path or linked path component, as declared.
- `extensions`: Application metadata associated with the value or result.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/error.ts).

### `interface GraphQLErrorOptions`

GraphQLErrorOptions fields and callback signatures are defined below. Inherited fields retain the contract of the extended interface.

```ts
export interface GraphQLErrorOptions {
    readonly nodes?: ASTNode | readonly ASTNode[] | null;
    readonly source?: Source | null;
    readonly positions?: readonly number[] | null;
    readonly path?: readonly (string | number)[] | null;
    readonly originalError?: (Error & {
        readonly extensions?: unknown;
    }) | null;
    readonly cause?: unknown;
    readonly extensions?: GraphQLErrorExtensions | null;
}
```

- `nodes`: AST nodes associated with the error.
- `source`: GraphQL source wrapper.
- `positions`: Zero-based source offsets attached to the error.
- `path`: Root-to-field response path or linked path component, as declared.
- `originalError`: Original Error value retained by the public error.
- `cause`: Original error cause.
- `extensions`: Application metadata associated with the value or result.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/error.ts).

### `class GraphQLError`

Public Error subclass retaining message, nodes, source positions, response path, original cause and extensions; formatted output exposes the GraphQL response error fields.

```ts
export declare class GraphQLError extends Error {
    readonly locations: readonly SourceLocation[] | undefined;
    readonly path: readonly (string | number)[] | undefined;
    readonly nodes: readonly ASTNode[] | undefined;
    readonly source: Source | undefined;
    readonly positions: readonly number[] | undefined;
    readonly originalError: Error | undefined;
    readonly extensions: GraphQLErrorExtensions;
    constructor(message: string, options?: GraphQLErrorOptions);
    get [Symbol.toStringTag](): string;
    toString(): string;
    toJSON(): GraphQLFormattedError;
}
```

- `locations`: Error locations or allowed directive locations, as declared.
- `path`: Root-to-field response path or linked path component, as declared.
- `nodes`: AST nodes associated with the error.
- `source`: GraphQL source wrapper.
- `positions`: Zero-based source offsets attached to the error.
- `originalError`: Original Error value retained by the public error.
- `extensions`: Application metadata associated with the value or result.
- Constructor `message`: Configuration input shown in the constructor signature.
- Constructor `options`: Optional settings shown in the declaration.
- `[Symbol.toStringTag]`: [symbol.to string tag]: string.
- `toString`: Returns the public textual representation.
- `toJSON`: Returns the public JSON representation.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/error.ts).

### `responsePathAsArray(path: ResponsePath | undefined) => (string | number)[]`

Expands the linked response path into root-to-leaf response names and list indices.

```ts
export declare function responsePathAsArray(path: ResponsePath | undefined): (string | number)[];
```

- `path`: Response path associated with the result or error.
- Returns: `(string | number)[]`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/execution.ts).

### `defaultFieldResolver(source: unknown, args: Record<string, unknown>, context: unknown, info: GraphQLResolveInfo) => unknown`

Reads the named property from the source. A function-valued property is called with the source as `this`, followed by arguments, context and resolver info.

```ts
export declare function defaultFieldResolver(source: unknown, args: Record<string, unknown>, context: unknown, info: GraphQLResolveInfo): unknown;
```

- `source`: GraphQL source, source wrapper, or resolver parent as indicated by its type.
- `args`: Arguments for this operation or resolver call.
- `context`: Caller-supplied context passed to resolver hooks.
- `info`: Field metadata supplied to the resolver.
- Returns: `unknown`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/execution`, `@gqqql/graphql-js/execution/execute`, `@gqqql/graphql-js/execution/execute.js`. [Source](src/execution.ts).

### `execute(args: ExecutionArgs) => PromiseOrValue<ExecutionResult>`

Executes a prepared public document using the native engine and returns an ordinary GraphQL.js-shaped result. This entry does not perform document validation.

```ts
export declare function execute(args: ExecutionArgs): PromiseOrValue<ExecutionResult>;
```

- `args`: Arguments for this operation or resolver call.
- Returns: `PromiseOrValue<ExecutionResult>`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/execution`, `@gqqql/graphql-js/execution/execute`, `@gqqql/graphql-js/execution/execute.js`. [Source](src/execution.ts).

### `executeSync(args: ExecutionArgs) => ExecutionResult`

Executes a prepared document synchronously and throws when execution requires asynchronous work.

```ts
export declare function executeSync(args: ExecutionArgs): ExecutionResult;
```

- `args`: Arguments for this operation or resolver call.
- Returns: `ExecutionResult`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/execution.ts).

### `subscribe(args: ExecutionArgs) => PromiseOrValue<AsyncGenerator<ExecutionResult, void, void> | ExecutionResult>`

Creates a subscription and returns an async generator of public execution results, or an error result when preparation fails.

```ts
export declare function subscribe(args: ExecutionArgs): PromiseOrValue<AsyncGenerator<ExecutionResult, void, void> | ExecutionResult>;
```

- `args`: Arguments for this operation or resolver call.
- Returns: `PromiseOrValue<AsyncGenerator<ExecutionResult, void, void> | ExecutionResult>`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/execution.ts).

### `validateExecutionArgs(args: ExecutionArgs) => readonly GraphQLError[] | ValidatedExecutionArgs`

Validates/prepares execution inputs, selects the operation and coerces variables. Returns normalized execution arguments or errors.

```ts
export declare function validateExecutionArgs(args: ExecutionArgs): readonly GraphQLError[] | ValidatedExecutionArgs;
```

- `args`: Arguments for this operation or resolver call.
- Returns: `readonly GraphQLError[] | ValidatedExecutionArgs`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/execution`, `@gqqql/graphql-js/execution/execute`, `@gqqql/graphql-js/execution/execute.js`. [Source](src/execution.ts).

### `experimentalExecuteIncrementally(args: ExecutionArgs) => PromiseOrValue<ExecutionResult | ExperimentalIncrementalExecutionResults>`

Adapts incremental native execution to the current public incremental result shape. Successful staged execution returns initial and subsequent result streams.

```ts
export declare function experimentalExecuteIncrementally(args: ExecutionArgs): PromiseOrValue<ExecutionResult | ExperimentalIncrementalExecutionResults>;
```

- `args`: Arguments for this operation or resolver call.
- Returns: `PromiseOrValue<ExecutionResult | ExperimentalIncrementalExecutionResults>`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/execution.ts).

### `interface ResponsePath`

response path shape used by public execution and response delivery. The declared fields distinguish the supported result variants.

```ts
export interface ResponsePath {
    readonly prev: ResponsePath | undefined;
    readonly key: string | number;
    readonly typename: string | undefined;
}
```

- `prev`: Previous linked token or path component.
- `key`: Lazy loader key or linked response-path component.
- `typename`: typename: string | undefined.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/execution.ts).

### `type GraphQLFieldResolver`

GraphQLFieldResolver is the type alias below; its alternatives and generic defaults define the accepted shape.

```ts
export type GraphQLFieldResolver<TSource, TContext, TArgs = any, TResult = unknown> = (source: TSource, args: ValueMap<TArgs>, context: TContext, info: GraphQLResolveInfo) => TResult;
```

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/execution.ts).

### `type GraphQLTypeResolver`

GraphQLTypeResolver is the type alias below; its alternatives and generic defaults define the accepted shape.

```ts
export type GraphQLTypeResolver<TSource, TContext> = (value: TSource, context: TContext, info: GraphQLResolveInfo, abstractType: GraphQLAbstractType) => PromiseOrValue<string | undefined>;
```

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/execution.ts).

### `type GraphQLIsTypeOfFn`

GraphQLIsTypeOfFn is the type alias below; its alternatives and generic defaults define the accepted shape.

```ts
export type GraphQLIsTypeOfFn<TValue, TContext> = (value: TValue, context: TContext, info: GraphQLResolveInfo) => PromiseOrValue<boolean>;
```

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/execution.ts).

### `interface GraphQLResolveInfoHelpers`

GraphQLResolveInfoHelpers fields and callback signatures are defined below. Inherited fields retain the contract of the extended interface.

```ts
export interface GraphQLResolveInfoHelpers {
    readonly promiseAll: <T>(values: readonly (T | PromiseLike<T>)[]) => Promise<Awaited<T>[]>;
    readonly track: (promises: readonly unknown[]) => void;
}
```

- `promiseAll`: Promise-all helper preserving the resolved element types.
- `track`: Registers pending asynchronous work with execution.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/execution.ts).

### `interface GraphQLResolveInfo`

GraphQLResolveInfo fields and callback signatures are defined below. Inherited fields retain the contract of the extended interface.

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

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/execution.ts).

### `interface ExecutionArgs`

ExecutionArgs fields and callback signatures are defined below. Inherited fields retain the contract of the extended interface.

```ts
export interface ExecutionArgs {
    readonly [validatedLiteralHooks]?: ReadonlyMap<string, ScalarHooks>;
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

- `[validatedLiteralHooks]`: Internal native scalar-hook integration metadata.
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
- `options`: Nested coercion/execution settings.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/execution.ts).

### `interface ExecutionHooks`

ExecutionHooks fields and callback signatures are defined below. Inherited fields retain the contract of the extended interface.

```ts
export interface ExecutionHooks {
    readonly asyncWorkFinished?: (info: AsyncWorkFinishedInfo) => void;
}
```

- `asyncWorkFinished`: Callback when tracked asynchronous work finishes.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/execution.ts).

### `interface AsyncWorkFinishedInfo`

AsyncWorkFinishedInfo fields and callback signatures are defined below. Inherited fields retain the contract of the extended interface.

```ts
export interface AsyncWorkFinishedInfo {
    readonly validatedExecutionArgs: ValidatedExecutionArgs;
}
```

- `validatedExecutionArgs`: Prepared execution inputs supplied to the lifecycle callback.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/execution.ts).

### `interface ExecutionResult`

execution result shape used by public execution and response delivery. The declared fields distinguish the supported result variants.

```ts
export interface ExecutionResult<TData = Record<string, unknown>, TExtensions = Record<string, unknown>> {
    data?: TData | null;
    errors?: readonly GraphQLError[];
    extensions?: TExtensions;
}
```

- `data`: Response data; nullability and presence depend on the result variant.
- `errors`: GraphQL error collection.
- `extensions`: Application metadata associated with the value or result.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/execution.ts).

### `interface FormattedExecutionResult`

formatted execution result shape used by public execution and response delivery. The declared fields distinguish the supported result variants.

```ts
export interface FormattedExecutionResult<TData = Record<string, unknown>, TExtensions = Record<string, unknown>> {
    data?: TData | null;
    errors?: readonly GraphQLFormattedError[];
    extensions?: TExtensions;
}
```

- `data`: Response data; nullability and presence depend on the result variant.
- `errors`: GraphQL error collection.
- `extensions`: Application metadata associated with the value or result.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/execution.ts).

### `interface ValidatedExecutionArgs`

ValidatedExecutionArgs fields and callback signatures are defined below. Inherited fields retain the contract of the extended interface.

```ts
export interface ValidatedExecutionArgs extends Omit<ExecutionArgs, 'variableValues'> {
    readonly operation: OperationDefinitionNode;
    readonly fragmentDefinitions: Record<string, FragmentDefinitionNode>;
    readonly fragments: Record<string, {
        readonly definition: FragmentDefinitionNode;
    }>;
    readonly rawVariableValues: ExecutionArgs['variableValues'];
    readonly variableValues: VariableValues;
    readonly externalAbortSignal?: AbortSignal;
}
```

- `operation`: Selected query, mutation or subscription operation.
- `fragmentDefinitions`: Public fragment definitions indexed by name.
- `fragments`: Named fragment definitions or prepared fragment records.
- `rawVariableValues`: Variable inputs before coercion.
- `variableValues`: Public operation variable values.
- `externalAbortSignal`: Caller signal retained in validated execution inputs.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/execution.ts).

### `defaultTypeResolver`

Uses `__typename` when present, otherwise checks possible object types through their `isTypeOf` hooks.

```ts
export declare const defaultTypeResolver: GraphQLTypeResolver<unknown, unknown>;
```

- `value`: Value to inspect or convert.
- `context`: Caller-supplied context passed to resolver hooks.
- `info`: Field metadata supplied to the resolver.
- `abstractType`: Interface or union whose concrete type is being resolved.
- Returns: `PromiseOrValue<string | undefined>`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/execution.ts).

### `type InitialIncrementalExecutionResult`

initial incremental execution result shape used by public execution and response delivery. The declared fields distinguish the supported result variants.

```ts
export type InitialIncrementalExecutionResult = IncrementalWithErrors<InitialIncrementalPayload>;
```

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/execution.ts).

### `type SubsequentIncrementalExecutionResult`

subsequent incremental execution result shape used by public execution and response delivery. The declared fields distinguish the supported result variants.

```ts
export type SubsequentIncrementalExecutionResult = IncrementalWithErrors<SubsequentIncrementalPayload>;
```

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/execution.ts).

### `interface ExperimentalIncrementalExecutionResults`

ExperimentalIncrementalExecutionResults fields and callback signatures are defined below. Inherited fields retain the contract of the extended interface.

```ts
export interface ExperimentalIncrementalExecutionResults {
    readonly initialResult: InitialIncrementalExecutionResult;
    readonly subsequentResults: AsyncGenerator<SubsequentIncrementalExecutionResult, void, void>;
}
```

- `initialResult`: Initial incremental response.
- `subsequentResults`: Async iterable of subsequent incremental responses.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/execution.ts).

### `print(node: ASTNode) => string`

Prints a public AST through its native representation.

```ts
export declare function print(node: ASTNode): string;
```

- `node`: AST node to inspect, convert or coerce.
- Returns: `string`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/index.ts).

### `stripIgnoredCharacters(source: string | Source) => string`

Removes ignored input while preserving token boundaries and block-string normalization.

```ts
export declare function stripIgnoredCharacters(source: string | Source): string;
```

- `source`: GraphQL source, source wrapper, or resolver parent as indicated by its type.
- Returns: `string`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/index.ts).

### `getOperationAST(document: DocumentNode, operationName?: string | null) => OperationDefinitionNode | null`

Returns the named operation, or the sole operation when no name is supplied; returns null when selection is ambiguous or absent.

```ts
export declare function getOperationAST(document: DocumentNode, operationName?: string | null): OperationDefinitionNode | null;
```

- `document`: Parsed GraphQL document.
- `operationName`: Optional operation name; null/undefined selects the sole operation.
- Returns: `OperationDefinitionNode | null`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/index.ts).

### `separateOperations(document: DocumentNode) => Record<string, DocumentNode>`

Builds one document per operation, including each operation’s transitively referenced fragments.

```ts
export declare function separateOperations(document: DocumentNode): Record<string, DocumentNode>;
```

- `document`: Parsed GraphQL document.
- Returns: `Record<string, DocumentNode>`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/index.ts).

### `fromNativeDocument(native: NativeDocument | SchemaDocument) => DocumentNode`

Creates an editable public AST document from native executable or schema AST data.

```ts
export declare function fromNativeDocument(native: NativeDocument | SchemaDocument): DocumentNode;
```

- `native`: Native gqqql object to wrap or convert.
- Returns: `DocumentNode`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/conversion.ts).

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
- Returns: `ConstValueNode`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/conversion.ts).

### `isNode(value: unknown) => value is ASTNode`

Type guard for node. Returns a boolean and narrows the input when true.

```ts
export declare function isNode(value: unknown): value is ASTNode;
```

- `value`: Value to inspect or convert.
- Returns: `value is ASTNode`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/conversion.ts).

### `QueryDocumentKeys`

AST child-key table used by the public visitor.

```ts
export declare const QueryDocumentKeys: {
    [N in ASTNode as N["kind"]]: ReadonlyArray<keyof N>;
};
```

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/conversion.ts).

### `toNativeDocument(document: DocumentNode) => NativeDocument`

Converts or recovers a native document from a public document AST.

```ts
export declare function toNativeDocument(document: DocumentNode): NativeDocument;
```

- `document`: Parsed GraphQL document.
- Returns: `NativeDocument`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/conversion.ts).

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
- Returns: `string`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/conversion.ts).

### `type NativeDocument`

NativeDocument is the type alias below; its alternatives and generic defaults define the accepted shape.

```ts
export type NativeDocument = Document<ExecutableDefinition | TypeSystemDefinition>;
```

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/conversion.ts).

### `Kind`

Public AST kind string constants.

```ts
export declare const Kind: {
    readonly NAME: "Name";
    readonly DOCUMENT: "Document";
    readonly OPERATION_DEFINITION: "OperationDefinition";
    readonly VARIABLE_DEFINITION: "VariableDefinition";
    readonly SELECTION_SET: "SelectionSet";
    readonly FIELD: "Field";
    readonly ARGUMENT: "Argument";
    readonly FRAGMENT_ARGUMENT: "FragmentArgument";
    readonly FRAGMENT_SPREAD: "FragmentSpread";
    readonly INLINE_FRAGMENT: "InlineFragment";
    readonly FRAGMENT_DEFINITION: "FragmentDefinition";
    readonly VARIABLE: "Variable";
    readonly INT: "IntValue";
    readonly FLOAT: "FloatValue";
    readonly STRING: "StringValue";
    readonly BOOLEAN: "BooleanValue";
    readonly NULL: "NullValue";
    readonly ENUM: "EnumValue";
    readonly LIST: "ListValue";
    readonly OBJECT: "ObjectValue";
    readonly OBJECT_FIELD: "ObjectField";
    readonly DIRECTIVE: "Directive";
    readonly NAMED_TYPE: "NamedType";
    readonly LIST_TYPE: "ListType";
    readonly NON_NULL_TYPE: "NonNullType";
    readonly SCHEMA_DEFINITION: "SchemaDefinition";
    readonly OPERATION_TYPE_DEFINITION: "OperationTypeDefinition";
    readonly SCALAR_TYPE_DEFINITION: "ScalarTypeDefinition";
    readonly OBJECT_TYPE_DEFINITION: "ObjectTypeDefinition";
    readonly FIELD_DEFINITION: "FieldDefinition";
    readonly INPUT_VALUE_DEFINITION: "InputValueDefinition";
    readonly INTERFACE_TYPE_DEFINITION: "InterfaceTypeDefinition";
    readonly UNION_TYPE_DEFINITION: "UnionTypeDefinition";
    readonly ENUM_TYPE_DEFINITION: "EnumTypeDefinition";
    readonly ENUM_VALUE_DEFINITION: "EnumValueDefinition";
    readonly INPUT_OBJECT_TYPE_DEFINITION: "InputObjectTypeDefinition";
    readonly DIRECTIVE_DEFINITION: "DirectiveDefinition";
    readonly SCHEMA_EXTENSION: "SchemaExtension";
    readonly DIRECTIVE_EXTENSION: "DirectiveExtension";
    readonly SCALAR_TYPE_EXTENSION: "ScalarTypeExtension";
    readonly OBJECT_TYPE_EXTENSION: "ObjectTypeExtension";
    readonly INTERFACE_TYPE_EXTENSION: "InterfaceTypeExtension";
    readonly UNION_TYPE_EXTENSION: "UnionTypeExtension";
    readonly ENUM_TYPE_EXTENSION: "EnumTypeExtension";
    readonly INPUT_OBJECT_TYPE_EXTENSION: "InputObjectTypeExtension";
    readonly TYPE_COORDINATE: "TypeCoordinate";
    readonly MEMBER_COORDINATE: "MemberCoordinate";
    readonly ARGUMENT_COORDINATE: "ArgumentCoordinate";
    readonly DIRECTIVE_COORDINATE: "DirectiveCoordinate";
    readonly DIRECTIVE_ARGUMENT_COORDINATE: "DirectiveArgumentCoordinate";
};
export type Kind = (typeof Kind)[keyof typeof Kind];
export declare namespace Kind {
    type NAME = (typeof Kind)['NAME'];
    type DOCUMENT = (typeof Kind)['DOCUMENT'];
    type OPERATION_DEFINITION = (typeof Kind)['OPERATION_DEFINITION'];
    type VARIABLE_DEFINITION = (typeof Kind)['VARIABLE_DEFINITION'];
    type SELECTION_SET = (typeof Kind)['SELECTION_SET'];
    type FIELD = (typeof Kind)['FIELD'];
    type ARGUMENT = (typeof Kind)['ARGUMENT'];
    type FRAGMENT_ARGUMENT = (typeof Kind)['FRAGMENT_ARGUMENT'];
    type FRAGMENT_SPREAD = (typeof Kind)['FRAGMENT_SPREAD'];
    type INLINE_FRAGMENT = (typeof Kind)['INLINE_FRAGMENT'];
    type FRAGMENT_DEFINITION = (typeof Kind)['FRAGMENT_DEFINITION'];
    type VARIABLE = (typeof Kind)['VARIABLE'];
    type INT = (typeof Kind)['INT'];
    type FLOAT = (typeof Kind)['FLOAT'];
    type STRING = (typeof Kind)['STRING'];
    type BOOLEAN = (typeof Kind)['BOOLEAN'];
    type NULL = (typeof Kind)['NULL'];
    type ENUM = (typeof Kind)['ENUM'];
    type LIST = (typeof Kind)['LIST'];
    type OBJECT = (typeof Kind)['OBJECT'];
    type OBJECT_FIELD = (typeof Kind)['OBJECT_FIELD'];
    type DIRECTIVE = (typeof Kind)['DIRECTIVE'];
    type NAMED_TYPE = (typeof Kind)['NAMED_TYPE'];
    type LIST_TYPE = (typeof Kind)['LIST_TYPE'];
    type NON_NULL_TYPE = (typeof Kind)['NON_NULL_TYPE'];
    type SCHEMA_DEFINITION = (typeof Kind)['SCHEMA_DEFINITION'];
    type OPERATION_TYPE_DEFINITION = (typeof Kind)['OPERATION_TYPE_DEFINITION'];
    type SCALAR_TYPE_DEFINITION = (typeof Kind)['SCALAR_TYPE_DEFINITION'];
    type OBJECT_TYPE_DEFINITION = (typeof Kind)['OBJECT_TYPE_DEFINITION'];
    type FIELD_DEFINITION = (typeof Kind)['FIELD_DEFINITION'];
    type INPUT_VALUE_DEFINITION = (typeof Kind)['INPUT_VALUE_DEFINITION'];
    type INTERFACE_TYPE_DEFINITION = (typeof Kind)['INTERFACE_TYPE_DEFINITION'];
    type UNION_TYPE_DEFINITION = (typeof Kind)['UNION_TYPE_DEFINITION'];
    type ENUM_TYPE_DEFINITION = (typeof Kind)['ENUM_TYPE_DEFINITION'];
    type ENUM_VALUE_DEFINITION = (typeof Kind)['ENUM_VALUE_DEFINITION'];
    type INPUT_OBJECT_TYPE_DEFINITION = (typeof Kind)['INPUT_OBJECT_TYPE_DEFINITION'];
    type DIRECTIVE_DEFINITION = (typeof Kind)['DIRECTIVE_DEFINITION'];
    type SCHEMA_EXTENSION = (typeof Kind)['SCHEMA_EXTENSION'];
    type DIRECTIVE_EXTENSION = (typeof Kind)['DIRECTIVE_EXTENSION'];
    type SCALAR_TYPE_EXTENSION = (typeof Kind)['SCALAR_TYPE_EXTENSION'];
    type OBJECT_TYPE_EXTENSION = (typeof Kind)['OBJECT_TYPE_EXTENSION'];
    type INTERFACE_TYPE_EXTENSION = (typeof Kind)['INTERFACE_TYPE_EXTENSION'];
    type UNION_TYPE_EXTENSION = (typeof Kind)['UNION_TYPE_EXTENSION'];
    type ENUM_TYPE_EXTENSION = (typeof Kind)['ENUM_TYPE_EXTENSION'];
    type INPUT_OBJECT_TYPE_EXTENSION = (typeof Kind)['INPUT_OBJECT_TYPE_EXTENSION'];
    type TYPE_COORDINATE = (typeof Kind)['TYPE_COORDINATE'];
    type MEMBER_COORDINATE = (typeof Kind)['MEMBER_COORDINATE'];
    type ARGUMENT_COORDINATE = (typeof Kind)['ARGUMENT_COORDINATE'];
    type DIRECTIVE_COORDINATE = (typeof Kind)['DIRECTIVE_COORDINATE'];
    type DIRECTIVE_ARGUMENT_COORDINATE = (typeof Kind)['DIRECTIVE_ARGUMENT_COORDINATE'];
}
```

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/kinds.ts).

### `class Lexer`

Stateful public lexer over a Source. advance consumes the next significant token; lookahead inspects it without consuming it. Token links retain comments while significant-token traversal skips them.

```ts
export declare class Lexer implements LexerInterface {
    readonly source: Source;
    lastToken: Token;
    token: Token;
    line: number;
    lineStart: number;
    _maxComments: number | undefined;
    _commentCount: number;
    constructor(source: Source);
    get [Symbol.toStringTag](): string;
    advance(): Token;
    lookahead(): Token;
    private readToken;
}
```

- `source`: GraphQL source wrapper.
- `lastToken`: Previously consumed lexer token.
- `token`: Current lexer token.
- `line`: One-based source line.
- `lineStart`: Zero-based source offset at the current line start.
- `_maxComments`: Lexer comment ceiling state.
- `_commentCount`: Lexer comment count state.
- Constructor `source`: GraphQL source, source wrapper, or resolver parent as indicated by its type.
- `[Symbol.toStringTag]`: [symbol.to string tag]: string.
- `advance`: Moves the lexer to the next significant token.
- `lookahead`: Returns the next significant token without consuming it.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/language/lexer`, `@gqqql/graphql-js/language/lexer.js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/lexer.ts).

### `interface LexerInterface`

LexerInterface fields and callback signatures are defined below. Inherited fields retain the contract of the extended interface.

```ts
export interface LexerInterface {
    source: Source;
    lastToken: Token;
    token: Token;
    line: number;
    lineStart: number;
    _maxComments?: number | undefined;
    _commentCount?: number | undefined;
    advance(): Token;
    lookahead(): Token;
}
```

- `source`: GraphQL source wrapper.
- `lastToken`: Previously consumed lexer token.
- `token`: Current lexer token.
- `line`: One-based source line.
- `lineStart`: Zero-based source offset at the current line start.
- `_maxComments`: Lexer comment ceiling state.
- `_commentCount`: Lexer comment count state.
- `advance`: Moves the lexer to the next significant token.
- `lookahead`: Returns the next significant token without consuming it.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/language/lexer`, `@gqqql/graphql-js/language/lexer.js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/lexer.ts).

### `parse(source: string | Source, options?: ParseOptions) => DocumentNode`

Parses a public executable/type-system document. Parsed nodes are lazy public views; `loc` is omitted.

```ts
export declare function parse(source: string | Source, options?: ParseOptions): DocumentNode;
```

- `source`: GraphQL source, source wrapper, or resolver parent as indicated by its type.
- `options`: Optional settings shown in the declaration.
- Returns: `DocumentNode`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/language/parser`, `@gqqql/graphql-js/language/parser.js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/parser.ts).

### `parseConstValue(source: string | Source, options?: ParseOptions) => ConstValueNode`

Parses one constant value; variable nodes are not accepted.

```ts
export declare function parseConstValue(source: string | Source, options?: ParseOptions): ConstValueNode;
```

- `source`: GraphQL source, source wrapper, or resolver parent as indicated by its type.
- `options`: Optional settings shown in the declaration.
- Returns: `ConstValueNode`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/language/parser`, `@gqqql/graphql-js/language/parser.js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/parser.ts).

### `parseSchemaCoordinate(source: string | Source) => SchemaCoordinateNode`

Parses one schema coordinate into its public coordinate-node form.

```ts
export declare function parseSchemaCoordinate(source: string | Source): SchemaCoordinateNode;
```

- `source`: GraphQL source, source wrapper, or resolver parent as indicated by its type.
- Returns: `SchemaCoordinateNode`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/language/parser`, `@gqqql/graphql-js/language/parser.js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/parser.ts).

### `parseType(source: string | Source, options?: ParseOptions) => TypeNode`

Parses one GraphQL type reference.

```ts
export declare function parseType(source: string | Source, options?: ParseOptions): TypeNode;
```

- `source`: GraphQL source, source wrapper, or resolver parent as indicated by its type.
- `options`: Optional settings shown in the declaration.
- Returns: `TypeNode`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/language/parser`, `@gqqql/graphql-js/language/parser.js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/parser.ts).

### `parseValue(source: string | Source, options?: ParseOptions) => ValueNode`

Parses one GraphQL value, including variables.

```ts
export declare function parseValue(source: string | Source, options?: ParseOptions): ValueNode;
```

- `source`: GraphQL source, source wrapper, or resolver parent as indicated by its type.
- `options`: Optional settings shown in the declaration.
- Returns: `ValueNode`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/language/parser`, `@gqqql/graphql-js/language/parser.js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/parser.ts).

### `interface ParseOptions`

ParseOptions fields and callback signatures are defined below. Inherited fields retain the contract of the extended interface.

```ts
export interface ParseOptions {
    noLocation?: boolean | undefined;
    maxLexicalTokens?: number | undefined;
    maxTokens?: number | undefined;
    maxComments?: number | undefined;
    maxSourceLength?: number | undefined;
    [fragmentArgumentsOption]?: boolean | undefined;
    allowEmptySelectionSets?: boolean | undefined;
    lexer?: LexerInterface | undefined;
}
```

- `noLocation`: Parser compatibility flag; parsed views omit loc.
- `maxLexicalTokens`: Alias token ceiling accepted by parser options.
- `maxTokens`: Maximum significant lexical tokens accepted.
- `maxComments`: Maximum comment tokens accepted by the lexer.
- `maxSourceLength`: Maximum source length in UTF-16 code units.
- `[fragmentArgumentsOption]`: Fragment-argument parser feature setting.
- `allowEmptySelectionSets`: Optional parser extension for empty selection sets.
- `lexer`: Optional caller-provided lexer state.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/language/parser`, `@gqqql/graphql-js/language/parser.js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/parser.ts).

### `getLocation(source: Source, position: number) => SourceLocation`

Converts a zero-based source offset to a one-based line and column.

```ts
export declare function getLocation(source: Source, position: number): SourceLocation;
```

- `source`: GraphQL source, source wrapper, or resolver parent as indicated by its type.
- `position`: Zero-based UTF-16 source offset.
- Returns: `SourceLocation`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/source.ts).

### `isSource(value: unknown) => value is Source`

Tests whether the supplied value is a shim Source instance.

```ts
export declare function isSource(value: unknown): value is Source;
```

- `value`: Value to inspect or convert.
- Returns: `value is Source`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/source.ts).

### `class Source`

GraphQL source text with a diagnostic name and one-based starting location offset.

```ts
export declare class Source {
    body: string;
    name: string;
    locationOffset: SourceLocation;
    constructor(body: string, name?: string, locationOffset?: SourceLocation);
    get [Symbol.toStringTag](): string;
}
```

- `body`: GraphQL source text.
- `name`: GraphQL name or field name.
- `locationOffset`: One-based starting line and column for a source.
- Constructor `body`: Configuration input shown in the constructor signature.
- Constructor `name`: Configuration input shown in the constructor signature.
- Constructor `locationOffset`: Configuration input shown in the constructor signature.
- `[Symbol.toStringTag]`: [symbol.to string tag]: string.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/source.ts).

### `interface SourceLocation`

SourceLocation fields and callback signatures are defined below. Inherited fields retain the contract of the extended interface.

```ts
export interface SourceLocation {
    line: number;
    column: number;
}
```

- `line`: One-based source line.
- `column`: One-based source column.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/source.ts).

### `TokenKind`

Public lexer token-kind string constants.

```ts
export declare const TokenKind: {
    readonly SOF: "<SOF>";
    readonly EOF: "<EOF>";
    readonly BANG: "!";
    readonly DOLLAR: "$";
    readonly AMP: "&";
    readonly PAREN_L: "(";
    readonly PAREN_R: ")";
    readonly DOT: ".";
    readonly SPREAD: "...";
    readonly COLON: ":";
    readonly EQUALS: "=";
    readonly AT: "@";
    readonly BRACKET_L: "[";
    readonly BRACKET_R: "]";
    readonly BRACE_L: "{";
    readonly PIPE: "|";
    readonly BRACE_R: "}";
    readonly NAME: "Name";
    readonly INT: "Int";
    readonly FLOAT: "Float";
    readonly STRING: "String";
    readonly BLOCK_STRING: "BlockString";
    readonly COMMENT: "Comment";
};
export type TokenKind = (typeof TokenKind)[keyof typeof TokenKind];
```

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/language/lexer`, `@gqqql/graphql-js/language/lexer.js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/tokenKind.ts).

### `type ASTNode`

Public AST representation of ast. The declaration records its kind, fields and child-node types.

```ts
export type ASTNode = NameNode | DocumentNode | OperationDefinitionNode | VariableDefinitionNode | VariableNode | SelectionSetNode | FieldNode | ArgumentNode | FragmentArgumentNode | FragmentSpreadNode | InlineFragmentNode | FragmentDefinitionNode | IntValueNode | FloatValueNode | StringValueNode | BooleanValueNode | NullValueNode | EnumValueNode | ListValueNode | ObjectValueNode | ObjectFieldNode | DirectiveNode | NamedTypeNode | ListTypeNode | NonNullTypeNode | SchemaDefinitionNode | OperationTypeDefinitionNode | ScalarTypeDefinitionNode | ObjectTypeDefinitionNode | FieldDefinitionNode | InputValueDefinitionNode | InterfaceTypeDefinitionNode | UnionTypeDefinitionNode | EnumTypeDefinitionNode | EnumValueDefinitionNode | InputObjectTypeDefinitionNode | DirectiveDefinitionNode | SchemaExtensionNode | ScalarTypeExtensionNode | ObjectTypeExtensionNode | InterfaceTypeExtensionNode | UnionTypeExtensionNode | EnumTypeExtensionNode | InputObjectTypeExtensionNode | DirectiveExtensionNode | TypeCoordinateNode | MemberCoordinateNode | ArgumentCoordinateNode | DirectiveCoordinateNode | DirectiveArgumentCoordinateNode;
```

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/language/ast`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/ast.ts).

### `type ASTKindToNode`

Public AST representation of astkind to. The declaration records its kind, fields and child-node types.

```ts
export type ASTKindToNode = {
    [NodeT in ASTNode as NodeT['kind']]: NodeT;
};
```

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/language/ast`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/ast.ts).

### `interface NameNode`

Public AST representation of name. The declaration records its kind, fields and child-node types.

```ts
export interface NameNode extends ASTLocation {
    readonly kind: typeof Kind.NAME;
    readonly value: string;
}
```

- `kind`: Discriminant identifying the node, type or request-problem kind.
- `value`: Literal value or configured runtime value.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/language/ast`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/ast.ts).

### `interface DocumentNode`

Public AST representation of document. The declaration records its kind, fields and child-node types.

```ts
export interface DocumentNode extends ASTLocation {
    readonly kind: typeof Kind.DOCUMENT;
    readonly definitions: ReadonlyArray<DefinitionNode>;
    readonly tokenCount?: number | undefined;
}
```

- `kind`: Discriminant identifying the node, type or request-problem kind.
- `definitions`: definitions: ReadonlyArray<DefinitionNode>.
- `tokenCount`: Number of significant tokens consumed by parsing.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/language/ast`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/ast.ts).

### `type DefinitionNode`

Public AST representation of definition. The declaration records its kind, fields and child-node types.

```ts
export type DefinitionNode = ExecutableDefinitionNode | TypeSystemDefinitionNode | TypeSystemExtensionNode;
```

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/language/ast`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/ast.ts).

### `type ExecutableDefinitionNode`

Public AST representation of executable definition. The declaration records its kind, fields and child-node types.

```ts
export type ExecutableDefinitionNode = OperationDefinitionNode | FragmentDefinitionNode;
```

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/language/ast`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/ast.ts).

### `interface OperationDefinitionNode`

Public AST representation of operation definition. The declaration records its kind, fields and child-node types.

```ts
export interface OperationDefinitionNode extends ASTLocation {
    readonly kind: typeof Kind.OPERATION_DEFINITION;
    readonly description?: StringValueNode | undefined;
    readonly operation: OperationTypeNode;
    readonly name?: NameNode | undefined;
    readonly variableDefinitions?: ReadonlyArray<VariableDefinitionNode> | undefined;
    readonly directives?: ReadonlyArray<DirectiveNode> | undefined;
    readonly selectionSet: SelectionSetNode;
}
```

- `kind`: Discriminant identifying the node, type or request-problem kind.
- `description`: description: StringValueNode | undefined.
- `operation`: Selected query, mutation or subscription operation.
- `name`: GraphQL name or field name.
- `variableDefinitions`: variable definitions: ReadonlyArray<VariableDefinitionNode> | undefined.
- `directives`: directives: ReadonlyArray<DirectiveNode> | undefined.
- `selectionSet`: selection set: SelectionSetNode.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/language/ast`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/ast.ts).

### `interface SubscriptionOperationDefinitionNode`

Public AST representation of subscription operation definition. The declaration records its kind, fields and child-node types.

```ts
export interface SubscriptionOperationDefinitionNode extends OperationDefinitionNode {
    readonly operation: (typeof OperationTypeNode)['SUBSCRIPTION'];
}
```

- `operation`: Selected query, mutation or subscription operation.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/language/ast`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/ast.ts).

### `OperationTypeNode`

Public AST representation of operation type. The declaration records its kind, fields and child-node types.

```ts
export declare const OperationTypeNode: {
    readonly QUERY: "query";
    readonly MUTATION: "mutation";
    readonly SUBSCRIPTION: "subscription";
};
export type OperationTypeNode = (typeof OperationTypeNode)[keyof typeof OperationTypeNode];
```

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/language/ast`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/ast.ts).

### `interface VariableDefinitionNode`

Public AST representation of variable definition. The declaration records its kind, fields and child-node types.

```ts
export interface VariableDefinitionNode extends ASTLocation {
    readonly kind: typeof Kind.VARIABLE_DEFINITION;
    readonly description?: StringValueNode | undefined;
    readonly variable: VariableNode;
    readonly type: TypeNode;
    readonly defaultValue?: ConstValueNode | undefined;
    readonly directives?: ReadonlyArray<ConstDirectiveNode> | undefined;
}
```

- `kind`: Discriminant identifying the node, type or request-problem kind.
- `description`: description: StringValueNode | undefined.
- `variable`: variable: VariableNode.
- `type`: type: TypeNode.
- `defaultValue`: default value: ConstValueNode | undefined.
- `directives`: directives: ReadonlyArray<ConstDirectiveNode> | undefined.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/language/ast`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/ast.ts).

### `interface VariableNode`

Public AST representation of variable. The declaration records its kind, fields and child-node types.

```ts
export interface VariableNode extends ASTLocation {
    readonly kind: typeof Kind.VARIABLE;
    readonly name: NameNode;
}
```

- `kind`: Discriminant identifying the node, type or request-problem kind.
- `name`: GraphQL name or field name.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/language/ast`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/ast.ts).

### `interface SelectionSetNode`

Public AST representation of selection set. The declaration records its kind, fields and child-node types.

```ts
export interface SelectionSetNode extends ASTLocation {
    kind: typeof Kind.SELECTION_SET;
    selections: ReadonlyArray<SelectionNode>;
}
```

- `kind`: Discriminant identifying the node, type or request-problem kind.
- `selections`: selections: ReadonlyArray<SelectionNode>.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/language/ast`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/ast.ts).

### `type SelectionNode`

Public AST representation of selection. The declaration records its kind, fields and child-node types.

```ts
export type SelectionNode = FieldNode | FragmentSpreadNode | InlineFragmentNode;
```

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/language/ast`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/ast.ts).

### `interface FieldNode`

Public AST representation of field. The declaration records its kind, fields and child-node types.

```ts
export interface FieldNode extends ASTLocation {
    readonly kind: typeof Kind.FIELD;
    readonly alias?: NameNode | undefined;
    readonly name: NameNode;
    readonly arguments?: ReadonlyArray<ArgumentNode> | undefined;
    readonly directives?: ReadonlyArray<DirectiveNode> | undefined;
    readonly selectionSet?: SelectionSetNode | undefined;
}
```

- `kind`: Discriminant identifying the node, type or request-problem kind.
- `alias`: alias: NameNode | undefined.
- `name`: GraphQL name or field name.
- `arguments`: arguments: ReadonlyArray<ArgumentNode> | undefined.
- `directives`: directives: ReadonlyArray<DirectiveNode> | undefined.
- `selectionSet`: selection set: SelectionSetNode | undefined.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/language/ast`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/ast.ts).

### `interface ArgumentNode`

Public AST representation of argument. The declaration records its kind, fields and child-node types.

```ts
export interface ArgumentNode extends ASTLocation {
    readonly kind: typeof Kind.ARGUMENT;
    readonly name: NameNode;
    readonly value: ValueNode;
}
```

- `kind`: Discriminant identifying the node, type or request-problem kind.
- `name`: GraphQL name or field name.
- `value`: Literal value or configured runtime value.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/language/ast`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/ast.ts).

### `interface ConstArgumentNode`

Public AST representation of const argument. The declaration records its kind, fields and child-node types.

```ts
export interface ConstArgumentNode extends ASTLocation {
    readonly kind: typeof Kind.ARGUMENT;
    readonly name: NameNode;
    readonly value: ConstValueNode;
}
```

- `kind`: Discriminant identifying the node, type or request-problem kind.
- `name`: GraphQL name or field name.
- `value`: Literal value or configured runtime value.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/language/ast`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/ast.ts).

### `interface FragmentArgumentNode`

Public AST representation of fragment argument. The declaration records its kind, fields and child-node types.

```ts
export interface FragmentArgumentNode extends ASTLocation {
    readonly kind: typeof Kind.FRAGMENT_ARGUMENT;
    readonly name: NameNode;
    readonly value: ValueNode;
}
```

- `kind`: Discriminant identifying the node, type or request-problem kind.
- `name`: GraphQL name or field name.
- `value`: Literal value or configured runtime value.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/language/ast`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/ast.ts).

### `interface FragmentSpreadNode`

Public AST representation of fragment spread. The declaration records its kind, fields and child-node types.

```ts
export interface FragmentSpreadNode extends ASTLocation {
    readonly kind: typeof Kind.FRAGMENT_SPREAD;
    readonly name: NameNode;
    readonly arguments?: ReadonlyArray<FragmentArgumentNode> | undefined;
    readonly directives?: ReadonlyArray<DirectiveNode> | undefined;
}
```

- `kind`: Discriminant identifying the node, type or request-problem kind.
- `name`: GraphQL name or field name.
- `arguments`: arguments: ReadonlyArray<FragmentArgumentNode> | undefined.
- `directives`: directives: ReadonlyArray<DirectiveNode> | undefined.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/language/ast`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/ast.ts).

### `interface InlineFragmentNode`

Public AST representation of inline fragment. The declaration records its kind, fields and child-node types.

```ts
export interface InlineFragmentNode extends ASTLocation {
    readonly kind: typeof Kind.INLINE_FRAGMENT;
    readonly typeCondition?: NamedTypeNode | undefined;
    readonly directives?: ReadonlyArray<DirectiveNode> | undefined;
    readonly selectionSet: SelectionSetNode;
}
```

- `kind`: Discriminant identifying the node, type or request-problem kind.
- `typeCondition`: type condition: NamedTypeNode | undefined.
- `directives`: directives: ReadonlyArray<DirectiveNode> | undefined.
- `selectionSet`: selection set: SelectionSetNode.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/language/ast`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/ast.ts).

### `interface FragmentDefinitionNode`

Public AST representation of fragment definition. The declaration records its kind, fields and child-node types.

```ts
export interface FragmentDefinitionNode extends ASTLocation {
    readonly kind: typeof Kind.FRAGMENT_DEFINITION;
    readonly description?: StringValueNode | undefined;
    readonly name: NameNode;
    readonly variableDefinitions?: ReadonlyArray<VariableDefinitionNode> | undefined;
    readonly typeCondition: NamedTypeNode;
    readonly directives?: ReadonlyArray<DirectiveNode> | undefined;
    readonly selectionSet: SelectionSetNode;
}
```

- `kind`: Discriminant identifying the node, type or request-problem kind.
- `description`: description: StringValueNode | undefined.
- `name`: GraphQL name or field name.
- `variableDefinitions`: variable definitions: ReadonlyArray<VariableDefinitionNode> | undefined.
- `typeCondition`: type condition: NamedTypeNode.
- `directives`: directives: ReadonlyArray<DirectiveNode> | undefined.
- `selectionSet`: selection set: SelectionSetNode.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/language/ast`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/ast.ts).

### `type ValueNode`

Public AST representation of value. The declaration records its kind, fields and child-node types.

```ts
export type ValueNode = VariableNode | IntValueNode | FloatValueNode | StringValueNode | BooleanValueNode | NullValueNode | EnumValueNode | ListValueNode | ObjectValueNode;
```

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/language/ast`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/ast.ts).

### `type ConstValueNode`

Public AST representation of const value. The declaration records its kind, fields and child-node types.

```ts
export type ConstValueNode = IntValueNode | FloatValueNode | StringValueNode | BooleanValueNode | NullValueNode | EnumValueNode | ConstListValueNode | ConstObjectValueNode;
```

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/language/ast`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/ast.ts).

### `interface IntValueNode`

Public AST representation of int value. The declaration records its kind, fields and child-node types.

```ts
export interface IntValueNode extends ASTLocation {
    readonly kind: typeof Kind.INT;
    readonly value: string;
}
```

- `kind`: Discriminant identifying the node, type or request-problem kind.
- `value`: Literal value or configured runtime value.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/language/ast`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/ast.ts).

### `interface FloatValueNode`

Public AST representation of float value. The declaration records its kind, fields and child-node types.

```ts
export interface FloatValueNode extends ASTLocation {
    readonly kind: typeof Kind.FLOAT;
    readonly value: string;
}
```

- `kind`: Discriminant identifying the node, type or request-problem kind.
- `value`: Literal value or configured runtime value.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/language/ast`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/ast.ts).

### `interface StringValueNode`

Public AST representation of string value. The declaration records its kind, fields and child-node types.

```ts
export interface StringValueNode extends ASTLocation {
    readonly kind: typeof Kind.STRING;
    readonly value: string;
    readonly block?: boolean | undefined;
}
```

- `kind`: Discriminant identifying the node, type or request-problem kind.
- `value`: Literal value or configured runtime value.
- `block`: block: boolean | undefined.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/language/ast`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/ast.ts).

### `interface BooleanValueNode`

Public AST representation of boolean value. The declaration records its kind, fields and child-node types.

```ts
export interface BooleanValueNode extends ASTLocation {
    readonly kind: typeof Kind.BOOLEAN;
    readonly value: boolean;
}
```

- `kind`: Discriminant identifying the node, type or request-problem kind.
- `value`: Literal value or configured runtime value.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/language/ast`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/ast.ts).

### `interface NullValueNode`

Public AST representation of null value. The declaration records its kind, fields and child-node types.

```ts
export interface NullValueNode extends ASTLocation {
    readonly kind: typeof Kind.NULL;
}
```

- `kind`: Discriminant identifying the node, type or request-problem kind.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/language/ast`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/ast.ts).

### `interface EnumValueNode`

Public AST representation of enum value. The declaration records its kind, fields and child-node types.

```ts
export interface EnumValueNode extends ASTLocation {
    readonly kind: typeof Kind.ENUM;
    readonly value: string;
}
```

- `kind`: Discriminant identifying the node, type or request-problem kind.
- `value`: Literal value or configured runtime value.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/language/ast`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/ast.ts).

### `interface ListValueNode`

Public AST representation of list value. The declaration records its kind, fields and child-node types.

```ts
export interface ListValueNode extends ASTLocation {
    readonly kind: typeof Kind.LIST;
    readonly values: ReadonlyArray<ValueNode>;
}
```

- `kind`: Discriminant identifying the node, type or request-problem kind.
- `values`: values: ReadonlyArray<ValueNode>.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/language/ast`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/ast.ts).

### `interface ConstListValueNode`

Public AST representation of const list value. The declaration records its kind, fields and child-node types.

```ts
export interface ConstListValueNode extends ASTLocation {
    readonly kind: typeof Kind.LIST;
    readonly values: ReadonlyArray<ConstValueNode>;
}
```

- `kind`: Discriminant identifying the node, type or request-problem kind.
- `values`: values: ReadonlyArray<ConstValueNode>.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/language/ast`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/ast.ts).

### `interface ObjectValueNode`

Public AST representation of object value. The declaration records its kind, fields and child-node types.

```ts
export interface ObjectValueNode extends ASTLocation {
    readonly kind: typeof Kind.OBJECT;
    readonly fields: ReadonlyArray<ObjectFieldNode>;
}
```

- `kind`: Discriminant identifying the node, type or request-problem kind.
- `fields`: fields: ReadonlyArray<ObjectFieldNode>.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/language/ast`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/ast.ts).

### `interface ConstObjectValueNode`

Public AST representation of const object value. The declaration records its kind, fields and child-node types.

```ts
export interface ConstObjectValueNode extends ASTLocation {
    readonly kind: typeof Kind.OBJECT;
    readonly fields: ReadonlyArray<ConstObjectFieldNode>;
}
```

- `kind`: Discriminant identifying the node, type or request-problem kind.
- `fields`: fields: ReadonlyArray<ConstObjectFieldNode>.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/language/ast`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/ast.ts).

### `interface ObjectFieldNode`

Public AST representation of object field. The declaration records its kind, fields and child-node types.

```ts
export interface ObjectFieldNode extends ASTLocation {
    readonly kind: typeof Kind.OBJECT_FIELD;
    readonly name: NameNode;
    readonly value: ValueNode;
}
```

- `kind`: Discriminant identifying the node, type or request-problem kind.
- `name`: GraphQL name or field name.
- `value`: Literal value or configured runtime value.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/language/ast`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/ast.ts).

### `interface ConstObjectFieldNode`

Public AST representation of const object field. The declaration records its kind, fields and child-node types.

```ts
export interface ConstObjectFieldNode extends ASTLocation {
    readonly kind: typeof Kind.OBJECT_FIELD;
    readonly name: NameNode;
    readonly value: ConstValueNode;
}
```

- `kind`: Discriminant identifying the node, type or request-problem kind.
- `name`: GraphQL name or field name.
- `value`: Literal value or configured runtime value.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/language/ast`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/ast.ts).

### `interface DirectiveNode`

Public AST representation of directive. The declaration records its kind, fields and child-node types.

```ts
export interface DirectiveNode extends ASTLocation {
    readonly kind: typeof Kind.DIRECTIVE;
    readonly name: NameNode;
    readonly arguments?: ReadonlyArray<ArgumentNode> | undefined;
}
```

- `kind`: Discriminant identifying the node, type or request-problem kind.
- `name`: GraphQL name or field name.
- `arguments`: arguments: ReadonlyArray<ArgumentNode> | undefined.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/language/ast`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/ast.ts).

### `interface ConstDirectiveNode`

Public AST representation of const directive. The declaration records its kind, fields and child-node types.

```ts
export interface ConstDirectiveNode extends ASTLocation {
    readonly kind: typeof Kind.DIRECTIVE;
    readonly name: NameNode;
    readonly arguments?: ReadonlyArray<ConstArgumentNode> | undefined;
}
```

- `kind`: Discriminant identifying the node, type or request-problem kind.
- `name`: GraphQL name or field name.
- `arguments`: arguments: ReadonlyArray<ConstArgumentNode> | undefined.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/language/ast`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/ast.ts).

### `type TypeNode`

Public AST representation of type. The declaration records its kind, fields and child-node types.

```ts
export type TypeNode = NamedTypeNode | ListTypeNode | NonNullTypeNode;
```

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/language/ast`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/ast.ts).

### `interface NamedTypeNode`

Public AST representation of named type. The declaration records its kind, fields and child-node types.

```ts
export interface NamedTypeNode extends ASTLocation {
    readonly kind: typeof Kind.NAMED_TYPE;
    readonly name: NameNode;
}
```

- `kind`: Discriminant identifying the node, type or request-problem kind.
- `name`: GraphQL name or field name.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/language/ast`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/ast.ts).

### `interface ListTypeNode`

Public AST representation of list type. The declaration records its kind, fields and child-node types.

```ts
export interface ListTypeNode extends ASTLocation {
    readonly kind: typeof Kind.LIST_TYPE;
    readonly type: TypeNode;
}
```

- `kind`: Discriminant identifying the node, type or request-problem kind.
- `type`: type: TypeNode.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/language/ast`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/ast.ts).

### `interface NonNullTypeNode`

Public AST representation of non null type. The declaration records its kind, fields and child-node types.

```ts
export interface NonNullTypeNode extends ASTLocation {
    readonly kind: typeof Kind.NON_NULL_TYPE;
    readonly type: NamedTypeNode | ListTypeNode;
}
```

- `kind`: Discriminant identifying the node, type or request-problem kind.
- `type`: type: NamedTypeNode | ListTypeNode.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/language/ast`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/ast.ts).

### `type TypeSystemDefinitionNode`

Public AST representation of type system definition. The declaration records its kind, fields and child-node types.

```ts
export type TypeSystemDefinitionNode = SchemaDefinitionNode | TypeDefinitionNode | DirectiveDefinitionNode;
```

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/language/ast`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/ast.ts).

### `interface SchemaDefinitionNode`

Public AST representation of schema definition. The declaration records its kind, fields and child-node types.

```ts
export interface SchemaDefinitionNode extends ASTLocation {
    readonly kind: typeof Kind.SCHEMA_DEFINITION;
    readonly description?: StringValueNode | undefined;
    readonly directives?: ReadonlyArray<ConstDirectiveNode> | undefined;
    readonly operationTypes: ReadonlyArray<OperationTypeDefinitionNode>;
}
```

- `kind`: Discriminant identifying the node, type or request-problem kind.
- `description`: description: StringValueNode | undefined.
- `directives`: directives: ReadonlyArray<ConstDirectiveNode> | undefined.
- `operationTypes`: operation types: ReadonlyArray<OperationTypeDefinitionNode>.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/language/ast`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/ast.ts).

### `interface OperationTypeDefinitionNode`

Public AST representation of operation type definition. The declaration records its kind, fields and child-node types.

```ts
export interface OperationTypeDefinitionNode extends ASTLocation {
    readonly kind: typeof Kind.OPERATION_TYPE_DEFINITION;
    readonly operation: OperationTypeNode;
    readonly type: NamedTypeNode;
}
```

- `kind`: Discriminant identifying the node, type or request-problem kind.
- `operation`: Selected query, mutation or subscription operation.
- `type`: type: NamedTypeNode.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/language/ast`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/ast.ts).

### `type TypeDefinitionNode`

Public AST representation of type definition. The declaration records its kind, fields and child-node types.

```ts
export type TypeDefinitionNode = ScalarTypeDefinitionNode | ObjectTypeDefinitionNode | InterfaceTypeDefinitionNode | UnionTypeDefinitionNode | EnumTypeDefinitionNode | InputObjectTypeDefinitionNode;
```

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/language/ast`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/ast.ts).

### `interface ScalarTypeDefinitionNode`

Public AST representation of scalar type definition. The declaration records its kind, fields and child-node types.

```ts
export interface ScalarTypeDefinitionNode extends ASTLocation {
    readonly kind: typeof Kind.SCALAR_TYPE_DEFINITION;
    readonly description?: StringValueNode | undefined;
    readonly name: NameNode;
    readonly directives?: ReadonlyArray<ConstDirectiveNode> | undefined;
}
```

- `kind`: Discriminant identifying the node, type or request-problem kind.
- `description`: description: StringValueNode | undefined.
- `name`: GraphQL name or field name.
- `directives`: directives: ReadonlyArray<ConstDirectiveNode> | undefined.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/language/ast`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/ast.ts).

### `interface ObjectTypeDefinitionNode`

Public AST representation of object type definition. The declaration records its kind, fields and child-node types.

```ts
export interface ObjectTypeDefinitionNode extends ASTLocation {
    readonly kind: typeof Kind.OBJECT_TYPE_DEFINITION;
    readonly description?: StringValueNode | undefined;
    readonly name: NameNode;
    readonly interfaces?: ReadonlyArray<NamedTypeNode> | undefined;
    readonly directives?: ReadonlyArray<ConstDirectiveNode> | undefined;
    readonly fields?: ReadonlyArray<FieldDefinitionNode> | undefined;
}
```

- `kind`: Discriminant identifying the node, type or request-problem kind.
- `description`: description: StringValueNode | undefined.
- `name`: GraphQL name or field name.
- `interfaces`: interfaces: ReadonlyArray<NamedTypeNode> | undefined.
- `directives`: directives: ReadonlyArray<ConstDirectiveNode> | undefined.
- `fields`: fields: ReadonlyArray<FieldDefinitionNode> | undefined.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/language/ast`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/ast.ts).

### `interface FieldDefinitionNode`

Public AST representation of field definition. The declaration records its kind, fields and child-node types.

```ts
export interface FieldDefinitionNode extends ASTLocation {
    readonly kind: typeof Kind.FIELD_DEFINITION;
    readonly description?: StringValueNode | undefined;
    readonly name: NameNode;
    readonly arguments?: ReadonlyArray<InputValueDefinitionNode> | undefined;
    readonly type: TypeNode;
    readonly directives?: ReadonlyArray<ConstDirectiveNode> | undefined;
}
```

- `kind`: Discriminant identifying the node, type or request-problem kind.
- `description`: description: StringValueNode | undefined.
- `name`: GraphQL name or field name.
- `arguments`: arguments: ReadonlyArray<InputValueDefinitionNode> | undefined.
- `type`: type: TypeNode.
- `directives`: directives: ReadonlyArray<ConstDirectiveNode> | undefined.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/language/ast`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/ast.ts).

### `interface InputValueDefinitionNode`

Public AST representation of input value definition. The declaration records its kind, fields and child-node types.

```ts
export interface InputValueDefinitionNode extends ASTLocation {
    readonly kind: typeof Kind.INPUT_VALUE_DEFINITION;
    readonly description?: StringValueNode | undefined;
    readonly name: NameNode;
    readonly type: TypeNode;
    readonly defaultValue?: ConstValueNode | undefined;
    readonly directives?: ReadonlyArray<ConstDirectiveNode> | undefined;
}
```

- `kind`: Discriminant identifying the node, type or request-problem kind.
- `description`: description: StringValueNode | undefined.
- `name`: GraphQL name or field name.
- `type`: type: TypeNode.
- `defaultValue`: default value: ConstValueNode | undefined.
- `directives`: directives: ReadonlyArray<ConstDirectiveNode> | undefined.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/language/ast`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/ast.ts).

### `interface InterfaceTypeDefinitionNode`

Public AST representation of interface type definition. The declaration records its kind, fields and child-node types.

```ts
export interface InterfaceTypeDefinitionNode extends ASTLocation {
    readonly kind: typeof Kind.INTERFACE_TYPE_DEFINITION;
    readonly description?: StringValueNode | undefined;
    readonly name: NameNode;
    readonly interfaces?: ReadonlyArray<NamedTypeNode> | undefined;
    readonly directives?: ReadonlyArray<ConstDirectiveNode> | undefined;
    readonly fields?: ReadonlyArray<FieldDefinitionNode> | undefined;
}
```

- `kind`: Discriminant identifying the node, type or request-problem kind.
- `description`: description: StringValueNode | undefined.
- `name`: GraphQL name or field name.
- `interfaces`: interfaces: ReadonlyArray<NamedTypeNode> | undefined.
- `directives`: directives: ReadonlyArray<ConstDirectiveNode> | undefined.
- `fields`: fields: ReadonlyArray<FieldDefinitionNode> | undefined.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/language/ast`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/ast.ts).

### `interface UnionTypeDefinitionNode`

Public AST representation of union type definition. The declaration records its kind, fields and child-node types.

```ts
export interface UnionTypeDefinitionNode extends ASTLocation {
    readonly kind: typeof Kind.UNION_TYPE_DEFINITION;
    readonly description?: StringValueNode | undefined;
    readonly name: NameNode;
    readonly directives?: ReadonlyArray<ConstDirectiveNode> | undefined;
    readonly types?: ReadonlyArray<NamedTypeNode> | undefined;
}
```

- `kind`: Discriminant identifying the node, type or request-problem kind.
- `description`: description: StringValueNode | undefined.
- `name`: GraphQL name or field name.
- `directives`: directives: ReadonlyArray<ConstDirectiveNode> | undefined.
- `types`: types: ReadonlyArray<NamedTypeNode> | undefined.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/language/ast`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/ast.ts).

### `interface EnumTypeDefinitionNode`

Public AST representation of enum type definition. The declaration records its kind, fields and child-node types.

```ts
export interface EnumTypeDefinitionNode extends ASTLocation {
    readonly kind: typeof Kind.ENUM_TYPE_DEFINITION;
    readonly description?: StringValueNode | undefined;
    readonly name: NameNode;
    readonly directives?: ReadonlyArray<ConstDirectiveNode> | undefined;
    readonly values?: ReadonlyArray<EnumValueDefinitionNode> | undefined;
}
```

- `kind`: Discriminant identifying the node, type or request-problem kind.
- `description`: description: StringValueNode | undefined.
- `name`: GraphQL name or field name.
- `directives`: directives: ReadonlyArray<ConstDirectiveNode> | undefined.
- `values`: values: ReadonlyArray<EnumValueDefinitionNode> | undefined.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/language/ast`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/ast.ts).

### `interface EnumValueDefinitionNode`

Public AST representation of enum value definition. The declaration records its kind, fields and child-node types.

```ts
export interface EnumValueDefinitionNode extends ASTLocation {
    readonly kind: typeof Kind.ENUM_VALUE_DEFINITION;
    readonly description?: StringValueNode | undefined;
    readonly name: NameNode;
    readonly directives?: ReadonlyArray<ConstDirectiveNode> | undefined;
}
```

- `kind`: Discriminant identifying the node, type or request-problem kind.
- `description`: description: StringValueNode | undefined.
- `name`: GraphQL name or field name.
- `directives`: directives: ReadonlyArray<ConstDirectiveNode> | undefined.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/language/ast`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/ast.ts).

### `interface InputObjectTypeDefinitionNode`

Public AST representation of input object type definition. The declaration records its kind, fields and child-node types.

```ts
export interface InputObjectTypeDefinitionNode extends ASTLocation {
    readonly kind: typeof Kind.INPUT_OBJECT_TYPE_DEFINITION;
    readonly description?: StringValueNode | undefined;
    readonly name: NameNode;
    readonly directives?: ReadonlyArray<ConstDirectiveNode> | undefined;
    readonly fields?: ReadonlyArray<InputValueDefinitionNode> | undefined;
}
```

- `kind`: Discriminant identifying the node, type or request-problem kind.
- `description`: description: StringValueNode | undefined.
- `name`: GraphQL name or field name.
- `directives`: directives: ReadonlyArray<ConstDirectiveNode> | undefined.
- `fields`: fields: ReadonlyArray<InputValueDefinitionNode> | undefined.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/language/ast`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/ast.ts).

### `interface DirectiveDefinitionNode`

Public AST representation of directive definition. The declaration records its kind, fields and child-node types.

```ts
export interface DirectiveDefinitionNode extends ASTLocation {
    readonly kind: typeof Kind.DIRECTIVE_DEFINITION;
    readonly description?: StringValueNode | undefined;
    readonly name: NameNode;
    readonly arguments?: ReadonlyArray<InputValueDefinitionNode> | undefined;
    readonly directives?: ReadonlyArray<ConstDirectiveNode> | undefined;
    readonly repeatable: boolean;
    readonly locations: ReadonlyArray<NameNode>;
}
```

- `kind`: Discriminant identifying the node, type or request-problem kind.
- `description`: description: StringValueNode | undefined.
- `name`: GraphQL name or field name.
- `arguments`: arguments: ReadonlyArray<InputValueDefinitionNode> | undefined.
- `directives`: directives: ReadonlyArray<ConstDirectiveNode> | undefined.
- `repeatable`: repeatable: boolean.
- `locations`: Error locations or allowed directive locations, as declared.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/language/ast`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/ast.ts).

### `type TypeSystemExtensionNode`

Public AST representation of type system extension. The declaration records its kind, fields and child-node types.

```ts
export type TypeSystemExtensionNode = SchemaExtensionNode | TypeExtensionNode | DirectiveExtensionNode;
```

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/language/ast`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/ast.ts).

### `interface SchemaExtensionNode`

Public AST representation of schema extension. The declaration records its kind, fields and child-node types.

```ts
export interface SchemaExtensionNode extends ASTLocation {
    readonly kind: typeof Kind.SCHEMA_EXTENSION;
    readonly directives?: ReadonlyArray<ConstDirectiveNode> | undefined;
    readonly operationTypes?: ReadonlyArray<OperationTypeDefinitionNode> | undefined;
}
```

- `kind`: Discriminant identifying the node, type or request-problem kind.
- `directives`: directives: ReadonlyArray<ConstDirectiveNode> | undefined.
- `operationTypes`: operation types: ReadonlyArray<OperationTypeDefinitionNode> | undefined.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/language/ast`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/ast.ts).

### `type TypeExtensionNode`

Public AST representation of type extension. The declaration records its kind, fields and child-node types.

```ts
export type TypeExtensionNode = ScalarTypeExtensionNode | ObjectTypeExtensionNode | InterfaceTypeExtensionNode | UnionTypeExtensionNode | EnumTypeExtensionNode | InputObjectTypeExtensionNode;
```

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/language/ast`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/ast.ts).

### `interface ScalarTypeExtensionNode`

Public AST representation of scalar type extension. The declaration records its kind, fields and child-node types.

```ts
export interface ScalarTypeExtensionNode extends ASTLocation {
    readonly kind: typeof Kind.SCALAR_TYPE_EXTENSION;
    readonly name: NameNode;
    readonly directives?: ReadonlyArray<ConstDirectiveNode> | undefined;
}
```

- `kind`: Discriminant identifying the node, type or request-problem kind.
- `name`: GraphQL name or field name.
- `directives`: directives: ReadonlyArray<ConstDirectiveNode> | undefined.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/language/ast`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/ast.ts).

### `interface ObjectTypeExtensionNode`

Public AST representation of object type extension. The declaration records its kind, fields and child-node types.

```ts
export interface ObjectTypeExtensionNode extends ASTLocation {
    readonly kind: typeof Kind.OBJECT_TYPE_EXTENSION;
    readonly name: NameNode;
    readonly interfaces?: ReadonlyArray<NamedTypeNode> | undefined;
    readonly directives?: ReadonlyArray<ConstDirectiveNode> | undefined;
    readonly fields?: ReadonlyArray<FieldDefinitionNode> | undefined;
}
```

- `kind`: Discriminant identifying the node, type or request-problem kind.
- `name`: GraphQL name or field name.
- `interfaces`: interfaces: ReadonlyArray<NamedTypeNode> | undefined.
- `directives`: directives: ReadonlyArray<ConstDirectiveNode> | undefined.
- `fields`: fields: ReadonlyArray<FieldDefinitionNode> | undefined.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/language/ast`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/ast.ts).

### `interface InterfaceTypeExtensionNode`

Public AST representation of interface type extension. The declaration records its kind, fields and child-node types.

```ts
export interface InterfaceTypeExtensionNode extends ASTLocation {
    readonly kind: typeof Kind.INTERFACE_TYPE_EXTENSION;
    readonly name: NameNode;
    readonly interfaces?: ReadonlyArray<NamedTypeNode> | undefined;
    readonly directives?: ReadonlyArray<ConstDirectiveNode> | undefined;
    readonly fields?: ReadonlyArray<FieldDefinitionNode> | undefined;
}
```

- `kind`: Discriminant identifying the node, type or request-problem kind.
- `name`: GraphQL name or field name.
- `interfaces`: interfaces: ReadonlyArray<NamedTypeNode> | undefined.
- `directives`: directives: ReadonlyArray<ConstDirectiveNode> | undefined.
- `fields`: fields: ReadonlyArray<FieldDefinitionNode> | undefined.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/language/ast`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/ast.ts).

### `interface UnionTypeExtensionNode`

Public AST representation of union type extension. The declaration records its kind, fields and child-node types.

```ts
export interface UnionTypeExtensionNode extends ASTLocation {
    readonly kind: typeof Kind.UNION_TYPE_EXTENSION;
    readonly name: NameNode;
    readonly directives?: ReadonlyArray<ConstDirectiveNode> | undefined;
    readonly types?: ReadonlyArray<NamedTypeNode> | undefined;
}
```

- `kind`: Discriminant identifying the node, type or request-problem kind.
- `name`: GraphQL name or field name.
- `directives`: directives: ReadonlyArray<ConstDirectiveNode> | undefined.
- `types`: types: ReadonlyArray<NamedTypeNode> | undefined.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/language/ast`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/ast.ts).

### `interface EnumTypeExtensionNode`

Public AST representation of enum type extension. The declaration records its kind, fields and child-node types.

```ts
export interface EnumTypeExtensionNode extends ASTLocation {
    readonly kind: typeof Kind.ENUM_TYPE_EXTENSION;
    readonly name: NameNode;
    readonly directives?: ReadonlyArray<ConstDirectiveNode> | undefined;
    readonly values?: ReadonlyArray<EnumValueDefinitionNode> | undefined;
}
```

- `kind`: Discriminant identifying the node, type or request-problem kind.
- `name`: GraphQL name or field name.
- `directives`: directives: ReadonlyArray<ConstDirectiveNode> | undefined.
- `values`: values: ReadonlyArray<EnumValueDefinitionNode> | undefined.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/language/ast`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/ast.ts).

### `interface InputObjectTypeExtensionNode`

Public AST representation of input object type extension. The declaration records its kind, fields and child-node types.

```ts
export interface InputObjectTypeExtensionNode extends ASTLocation {
    readonly kind: typeof Kind.INPUT_OBJECT_TYPE_EXTENSION;
    readonly name: NameNode;
    readonly directives?: ReadonlyArray<ConstDirectiveNode> | undefined;
    readonly fields?: ReadonlyArray<InputValueDefinitionNode> | undefined;
}
```

- `kind`: Discriminant identifying the node, type or request-problem kind.
- `name`: GraphQL name or field name.
- `directives`: directives: ReadonlyArray<ConstDirectiveNode> | undefined.
- `fields`: fields: ReadonlyArray<InputValueDefinitionNode> | undefined.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/language/ast`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/ast.ts).

### `interface DirectiveExtensionNode`

Public AST representation of directive extension. The declaration records its kind, fields and child-node types.

```ts
export interface DirectiveExtensionNode extends ASTLocation {
    readonly kind: typeof Kind.DIRECTIVE_EXTENSION;
    readonly name: NameNode;
    readonly directives?: ReadonlyArray<ConstDirectiveNode> | undefined;
}
```

- `kind`: Discriminant identifying the node, type or request-problem kind.
- `name`: GraphQL name or field name.
- `directives`: directives: ReadonlyArray<ConstDirectiveNode> | undefined.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/language/ast`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/ast.ts).

### `type SchemaCoordinateNode`

Public AST representation of schema coordinate. The declaration records its kind, fields and child-node types.

```ts
export type SchemaCoordinateNode = TypeCoordinateNode | MemberCoordinateNode | ArgumentCoordinateNode | DirectiveCoordinateNode | DirectiveArgumentCoordinateNode;
```

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/language/ast`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/ast.ts).

### `interface TypeCoordinateNode`

Public AST representation of type coordinate. The declaration records its kind, fields and child-node types.

```ts
export interface TypeCoordinateNode extends ASTLocation {
    readonly kind: typeof Kind.TYPE_COORDINATE;
    readonly name: NameNode;
}
```

- `kind`: Discriminant identifying the node, type or request-problem kind.
- `name`: GraphQL name or field name.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/language/ast`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/ast.ts).

### `interface MemberCoordinateNode`

Public AST representation of member coordinate. The declaration records its kind, fields and child-node types.

```ts
export interface MemberCoordinateNode extends ASTLocation {
    readonly kind: typeof Kind.MEMBER_COORDINATE;
    readonly name: NameNode;
    readonly memberName: NameNode;
}
```

- `kind`: Discriminant identifying the node, type or request-problem kind.
- `name`: GraphQL name or field name.
- `memberName`: member name: NameNode.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/language/ast`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/ast.ts).

### `interface ArgumentCoordinateNode`

Public AST representation of argument coordinate. The declaration records its kind, fields and child-node types.

```ts
export interface ArgumentCoordinateNode extends ASTLocation {
    readonly kind: typeof Kind.ARGUMENT_COORDINATE;
    readonly name: NameNode;
    readonly fieldName: NameNode;
    readonly argumentName: NameNode;
}
```

- `kind`: Discriminant identifying the node, type or request-problem kind.
- `name`: GraphQL name or field name.
- `fieldName`: Current field name without an alias.
- `argumentName`: argument name: NameNode.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/language/ast`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/ast.ts).

### `interface DirectiveCoordinateNode`

Public AST representation of directive coordinate. The declaration records its kind, fields and child-node types.

```ts
export interface DirectiveCoordinateNode extends ASTLocation {
    readonly kind: typeof Kind.DIRECTIVE_COORDINATE;
    readonly name: NameNode;
}
```

- `kind`: Discriminant identifying the node, type or request-problem kind.
- `name`: GraphQL name or field name.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/language/ast`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/ast.ts).

### `interface DirectiveArgumentCoordinateNode`

Public AST representation of directive argument coordinate. The declaration records its kind, fields and child-node types.

```ts
export interface DirectiveArgumentCoordinateNode extends ASTLocation {
    readonly kind: typeof Kind.DIRECTIVE_ARGUMENT_COORDINATE;
    readonly name: NameNode;
    readonly argumentName: NameNode;
}
```

- `kind`: Discriminant identifying the node, type or request-problem kind.
- `name`: GraphQL name or field name.
- `argumentName`: argument name: NameNode.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/language/ast`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/ast.ts).

### `interface TypedQueryDocumentNode`

Public AST representation of typed query document. The declaration records its kind, fields and child-node types.

```ts
export interface TypedQueryDocumentNode<TResponseData = Record<string, any>, TRequestVariables = Record<string, any>> extends DocumentNode {
    readonly definitions: readonly ExecutableDefinitionNode[];
    __ensureTypesOfVariablesAndResultMatching?: (variables: TRequestVariables) => TResponseData;
}
```

- `definitions`: definitions: readonly ExecutableDefinitionNode[].
- `__ensureTypesOfVariablesAndResultMatching`: Phantom type witness for typed-document variables and results.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/language/ast`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/ast.ts).

### `class Location`

Public AST span with start/end offsets, boundary tokens and source.

```ts
export declare class Location {
    readonly startToken: Token;
    readonly endToken: Token;
    readonly source: Source;
    readonly start: number;
    readonly end: number;
    constructor(startToken: Token, endToken: Token, source: Source);
    get [Symbol.toStringTag](): string;
    toJSON(): {
        start: number;
        end: number;
    };
}
```

- `startToken`: First token covering the AST node.
- `endToken`: Last token covering the AST node.
- `source`: GraphQL source wrapper.
- `start`: Inclusive zero-based source offset.
- `end`: Exclusive zero-based source offset.
- Constructor `startToken`: Configuration input shown in the constructor signature.
- Constructor `endToken`: Configuration input shown in the constructor signature.
- Constructor `source`: GraphQL source, source wrapper, or resolver parent as indicated by its type.
- `[Symbol.toStringTag]`: [symbol.to string tag]: string.
- `toJSON`: Returns the public JSON representation.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/language/ast`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/source.ts).

### `class Token`

Linked public lexer token with kind, source offsets, line/column and optional value.

```ts
export declare class Token {
    readonly kind: TokenKind;
    readonly start: number;
    readonly end: number;
    readonly line: number;
    readonly column: number;
    prev: Token | null;
    next: Token | null;
    readonly value: string;
    constructor(kind: TokenKind, start: number, end: number, line: number, column: number, value?: string);
    get [Symbol.toStringTag](): string;
    toJSON(): {
        kind: TokenKind;
        value?: string;
        line: number;
        column: number;
    };
}
```

- `kind`: Discriminant identifying the node, type or request-problem kind.
- `start`: Inclusive zero-based source offset.
- `end`: Exclusive zero-based source offset.
- `line`: One-based source line.
- `column`: One-based source column.
- `prev`: Previous linked token or path component.
- `next`: Next linked token.
- `value`: Literal value or configured runtime value.
- Constructor `kind`: AST/token kind to inspect.
- Constructor `start`: Inclusive token start offset.
- Constructor `end`: Exclusive token end offset.
- Constructor `line`: Configuration input shown in the constructor signature.
- Constructor `column`: Configuration input shown in the constructor signature.
- Constructor `value`: Value to inspect or convert.
- `[Symbol.toStringTag]`: [symbol.to string tag]: string.
- `toJSON`: Returns the public JSON representation.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/language/ast`, `@gqqql/graphql-js/language/lexer`, `@gqqql/graphql-js/language/lexer.js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/source.ts).

### `getEnterLeaveForKind(visitor: ASTVisitor, kind: Kind) => EnterLeaveVisitor<ASTNode>`

Looks up the enter/leave callbacks for an AST kind on a visitor.

```ts
export declare function getEnterLeaveForKind(visitor: ASTVisitor, kind: Kind): EnterLeaveVisitor<ASTNode>;
```

- `visitor`: Visitor callbacks for the traversal.
- `kind`: AST/token kind to inspect.
- Returns: `EnterLeaveVisitor<ASTNode>`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/visitor.ts).

### `visit`

Walks a public AST with enter/leave callbacks, supporting replacement, removal, skipping and BREAK.

```ts
export declare function visit<N extends ASTNode>(root: N, visitor: ASTVisitor, visitorKeys?: ASTVisitorKeyMap): N;
export declare function visit<R>(root: ASTNode, visitor: ASTReducer<R>, visitorKeys?: ASTVisitorKeyMap): R;
```

- `root`: AST traversal root.
- `visitor`: Visitor callbacks for the traversal.
- `visitorKeys`: Optional AST child-key map.
- Returns: `N`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/visitor.ts).

### `visitInParallel(visitors: readonly ASTVisitor[]) => ASTVisitor`

Combines visitor callbacks while tracking each visitor’s skip and break state independently.

```ts
export declare function visitInParallel(visitors: readonly ASTVisitor[]): ASTVisitor;
```

- `visitors`: Visitors to combine.
- Returns: `ASTVisitor`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/visitor.ts).

### `type ASTVisitFn`

ASTVisitFn is the type alias below; its alternatives and generic defaults define the accepted shape.

```ts
export type ASTVisitFn<N extends ASTNode> = (node: N, key: Key | undefined, parent: Parent | undefined, path: readonly Key[], ancestors: readonly Parent[]) => any;
```

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/visitor.ts).

### `type ASTVisitor`

ASTVisitor is the type alias below; its alternatives and generic defaults define the accepted shape.

```ts
export type ASTVisitor = EnterLeaveVisitor<ASTNode> | KindVisitor;
```

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/visitor.ts).

### `type ASTReducer`

ASTReducer is the type alias below; its alternatives and generic defaults define the accepted shape.

```ts
export type ASTReducer<R> = {
    readonly [N in ASTNode as N['kind']]?: {
        readonly enter?: ASTVisitFn<N>;
        readonly leave: (node: {
            [K in keyof N]: ReducedField<N[K], R>;
        }, key: Key | undefined, parent: Parent | undefined, path: readonly Key[], ancestors: readonly Parent[]) => R;
    };
};
```

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/visitor.ts).

### `type ASTVisitorKeyMap`

ASTVisitorKeyMap is the type alias below; its alternatives and generic defaults define the accepted shape.

```ts
export type ASTVisitorKeyMap = {
    [N in ASTNode as N['kind']]?: ReadonlyArray<keyof N>;
};
```

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/visitor.ts).

### `BREAK`

Visitor sentinel that stops the traversal.

```ts
export declare const BREAK: Readonly<{}>;
```

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/visitor.ts).

### `isExecutableDefinitionNode(node: ASTNode) => node is ExecutableDefinitionNode`

Type guard for executable definition node. Returns a boolean and narrows the input when true.

```ts
export declare function isExecutableDefinitionNode(node: ASTNode): node is ExecutableDefinitionNode;
```

- `node`: AST node to inspect, convert or coerce.
- Returns: `node is ExecutableDefinitionNode`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/predicates.ts).

### `isTypeSystemDefinitionNode(node: ASTNode) => node is TypeSystemDefinitionNode`

Type guard for type system definition node. Returns a boolean and narrows the input when true.

```ts
export declare function isTypeSystemDefinitionNode(node: ASTNode): node is TypeSystemDefinitionNode;
```

- `node`: AST node to inspect, convert or coerce.
- Returns: `node is TypeSystemDefinitionNode`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/predicates.ts).

### `isTypeDefinitionNode(node: ASTNode) => node is TypeDefinitionNode`

Type guard for type definition node. Returns a boolean and narrows the input when true.

```ts
export declare function isTypeDefinitionNode(node: ASTNode): node is TypeDefinitionNode;
```

- `node`: AST node to inspect, convert or coerce.
- Returns: `node is TypeDefinitionNode`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/predicates.ts).

### `isTypeSystemExtensionNode(node: ASTNode) => node is TypeSystemExtensionNode`

Type guard for type system extension node. Returns a boolean and narrows the input when true.

```ts
export declare function isTypeSystemExtensionNode(node: ASTNode): node is TypeSystemExtensionNode;
```

- `node`: AST node to inspect, convert or coerce.
- Returns: `node is TypeSystemExtensionNode`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/predicates.ts).

### `isDefinitionNode(node: ASTNode) => node is DefinitionNode`

Type guard for definition node. Returns a boolean and narrows the input when true.

```ts
export declare function isDefinitionNode(node: ASTNode): node is DefinitionNode;
```

- `node`: AST node to inspect, convert or coerce.
- Returns: `node is DefinitionNode`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/predicates.ts).

### `concatAST(documents: readonly DocumentNode[]) => DocumentNode`

Concatenates document definitions into one document.

```ts
export declare function concatAST(documents: readonly DocumentNode[]): DocumentNode;
```

- `documents`: Documents whose definitions are concatenated.
- Returns: `DocumentNode`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/language/predicates.ts).

### `buildSchema(source: string | Source | { readonly body: string; }, options?: BuildSchemaOptions) => GraphQLSchema`

Parses SDL and builds a public schema wrapper. The assumeValid/assumeValidSDL flags suppress schema build-error checks.

```ts
export declare function buildSchema(source: string | Source | {
    readonly body: string;
}, options?: BuildSchemaOptions): GraphQLSchema;
```

- `source`: GraphQL source, source wrapper, or resolver parent as indicated by its type.
- `options`: Optional settings shown in the declaration.
- Returns: `GraphQLSchema`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/index.ts).

### `buildASTSchema(document: DocumentNode, options?: BuildSchemaOptions) => GraphQLSchema`

Builds a public schema wrapper from a public SDL document.

```ts
export declare function buildASTSchema(document: DocumentNode, options?: BuildSchemaOptions): GraphQLSchema;
```

- `document`: Parsed GraphQL document.
- `options`: Optional settings shown in the declaration.
- Returns: `GraphQLSchema`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/index.ts).

### `extendSchema(schema: GraphQLSchema, document: DocumentNode, options?: BuildSchemaOptions) => GraphQLSchema`

Builds a schema with the supplied SDL extension document, retaining compatible resolver/scalar configuration.

```ts
export declare function extendSchema(schema: GraphQLSchema, document: DocumentNode, options?: BuildSchemaOptions): GraphQLSchema;
```

- `schema`: Schema used for type lookup, validation or execution.
- `document`: Parsed GraphQL document.
- `options`: Optional settings shown in the declaration.
- Returns: `GraphQLSchema`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/index.ts).

### `printSchema(schema: GraphQLSchema) => string`

Prints schema SDL from the native schema model.

```ts
export declare function printSchema(schema: GraphQLSchema): string;
```

- `schema`: Schema used for type lookup, validation or execution.
- Returns: `string`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/index.ts).

### `buildClientSchema(introspection: IntrospectionQuery, options?: BuildSchemaOptions) => GraphQLSchema`

Builds a schema wrapper from an introspection result.

```ts
export declare function buildClientSchema(introspection: IntrospectionQuery, options?: BuildSchemaOptions): GraphQLSchema;
```

- `introspection`: Introspection result used to construct schema metadata.
- `options`: Optional settings shown in the declaration.
- Returns: `GraphQLSchema`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/index.ts).

### `introspectionFromSchema(schema: GraphQLSchema, options?: IntrospectionOptions) => IntrospectionQuery`

Produces the supported introspection result for the schema and metadata options.

```ts
export declare function introspectionFromSchema(schema: GraphQLSchema, options?: IntrospectionOptions): IntrospectionQuery;
```

- `schema`: Schema used for type lookup, validation or execution.
- `options`: Optional settings shown in the declaration.
- Returns: `IntrospectionQuery`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/index.ts).

### `validateSchema(schema: GraphQLSchema) => GraphQLError[]`

Returns schema validation errors, reusing the wrapper’s native schema validation.

```ts
export declare function validateSchema(schema: GraphQLSchema): GraphQLError[];
```

- `schema`: Schema used for type lookup, validation or execution.
- Returns: `GraphQLError[]`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/index.ts).

### `validateSDL(document: DocumentNode, schema?: GraphQLSchema | null) => readonly GraphQLError[]`

Returns SDL document errors, optionally validating against an existing schema.

```ts
export declare function validateSDL(document: DocumentNode, schema?: GraphQLSchema | null): readonly GraphQLError[];
```

- `document`: Parsed GraphQL document.
- `schema`: Schema used for type lookup, validation or execution.
- Returns: `readonly GraphQLError[]`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/validation/validate`, `@gqqql/graphql-js/validation/validate.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/index.ts).

### `assertValidSDL(document: DocumentNode) => void`

Throws a combined error when SDL validation fails.

```ts
export declare function assertValidSDL(document: DocumentNode): void;
```

- `document`: Parsed GraphQL document.
- Returns: `void`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/validation/validate`, `@gqqql/graphql-js/validation/validate.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/index.ts).

### `assertValidSDLExtension(document: DocumentNode, schema: GraphQLSchema) => void`

Throws when the SDL document is not a valid extension of the schema.

```ts
export declare function assertValidSDLExtension(document: DocumentNode, schema: GraphQLSchema): void;
```

- `document`: Parsed GraphQL document.
- `schema`: Schema used for type lookup, validation or execution.
- Returns: `void`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/validation/validate`, `@gqqql/graphql-js/validation/validate.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/index.ts).

### `assertValidSchema(schema: GraphQLSchema) => void`

Throws a combined error when schema validation fails.

```ts
export declare function assertValidSchema(schema: GraphQLSchema): void;
```

- `schema`: Schema used for type lookup, validation or execution.
- Returns: `void`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/index.ts).

### `class GraphQLSchema`

Stable public schema wrapper exposing type maps, operation roots, directives, subtype relationships and a configuration round trip over native schema metadata.

```ts
export declare class GraphQLSchema {
    #private;
    private readonly config;
    get [Symbol.toStringTag](): string;
    extensions: Extensions;
    constructor(config: GraphQLSchemaConfig);
    get description(): string | null | undefined;
    get astNode(): SchemaDefinitionNode | null | undefined;
    get extensionASTNodes(): readonly SchemaExtensionNode[];
    getRootType(operation: OperationKind): GraphQLObjectType | undefined;
    getQueryType(): GraphQLObjectType<any, any> | undefined;
    getMutationType(): GraphQLObjectType<any, any> | undefined;
    getSubscriptionType(): GraphQLObjectType<any, any> | undefined;
    getType(name: string): GraphQLNamedType | undefined;
    getTypeMap(): TypeMap;
    getField(parentType: GraphQLCompositeType, name: string): GraphQLField | undefined;
    getDirectives(): readonly GraphQLDirective[];
    getDirective(name: string): GraphQLDirective | undefined;
    getPossibleTypes(type: GraphQLAbstractType): readonly GraphQLObjectType[];
    getImplementations(type: GraphQLInterfaceType): {
        objects: readonly GraphQLObjectType[];
        interfaces: readonly GraphQLInterfaceType[];
    };
    isSubType(abstractType: GraphQLAbstractType, type: GraphQLObjectType | GraphQLInterfaceType): boolean;
    toConfig(): {
        description: string | null | undefined;
        query: GraphQLObjectType<any, any> | undefined;
        mutation: GraphQLObjectType<any, any> | undefined;
        subscription: GraphQLObjectType<any, any> | undefined;
        types: GraphQLNamedType[];
        directives: readonly GraphQLDirective[];
        extensions: Readonly<Record<string | symbol, unknown>>;
        astNode: SchemaDefinitionNode | null | undefined;
        extensionASTNodes: readonly SchemaExtensionNode[];
        assumeValid: boolean;
    };
    static native(schema: GraphQLSchema): Schema;
}
```

- `[Symbol.toStringTag]`: [symbol.to string tag]: string.
- `extensions`: Application metadata associated with the value or result.
- Constructor `config`: Configuration input shown in the constructor signature.
- `description`: description: string | null | undefined.
- `astNode`: ast node: SchemaDefinitionNode | null | undefined.
- `extensionASTNodes`: extension astnodes: readonly SchemaExtensionNode[].
- `getRootType`: Returns root type for the current schema or traversal position.
- `getQueryType`: Returns query type for the current schema or traversal position.
- `getMutationType`: Returns mutation type for the current schema or traversal position.
- `getSubscriptionType`: Returns subscription type for the current schema or traversal position.
- `getType`: Returns type for the current schema or traversal position.
- `getTypeMap`: Returns type map for the current schema or traversal position.
- `getField`: Returns field for the current schema or traversal position.
- `getDirectives`: Returns directives for the current schema or traversal position.
- `getDirective`: Returns directive for the current schema or traversal position.
- `getPossibleTypes`: Returns possible types for the current schema or traversal position.
- `getImplementations`: Returns implementations for the current schema or traversal position.
- `isSubType`: Checks whether the object type is a possible member of an abstract type.
- `toConfig`: Returns configuration suitable for recreating the wrapper.
- `native`: Returns the underlying native schema/type metadata.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/schema.ts).

### `isSchema`

Tests whether a value is a shim GraphQLSchema instance.

```ts
export declare const isSchema: (value: unknown) => value is GraphQLSchema;
```

- `value`: Value to inspect or convert.
- Returns: `value is GraphQLSchema`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/schema.ts).

### `toNativeSchema(schema: GraphQLSchema) => Schema`

Returns the native schema underlying a public schema wrapper.

```ts
export declare function toNativeSchema(schema: GraphQLSchema): Schema;
```

- `schema`: Schema used for type lookup, validation or execution.
- Returns: `Schema`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/schema.ts).

### `wrapSchema(native: Schema) => GraphQLSchema`

Returns a stable public wrapper for a native schema.

```ts
export declare function wrapSchema(native: Schema): GraphQLSchema;
```

- `native`: Native gqqql object to wrap or convert.
- Returns: `GraphQLSchema`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/schema.ts).

### `doTypesOverlap(schema: GraphQLSchema, first: GraphQLObjectType | GraphQLAbstractType, second: GraphQLObjectType | GraphQLAbstractType) => boolean`

Tests whether the types share a possible concrete object type.

```ts
export declare function doTypesOverlap(schema: GraphQLSchema, first: GraphQLObjectType | GraphQLAbstractType, second: GraphQLObjectType | GraphQLAbstractType): boolean;
```

- `schema`: Schema used for type lookup, validation or execution.
- `first`: First type to compare.
- `second`: Second type to compare.
- Returns: `boolean`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/schema.ts).

### `interface GraphQLSchemaConfig`

GraphQLSchemaConfig fields and callback signatures are defined below. Inherited fields retain the contract of the extended interface.

```ts
export interface GraphQLSchemaConfig {
    description?: string | null;
    query?: GraphQLObjectType | null;
    mutation?: GraphQLObjectType | null;
    subscription?: GraphQLObjectType | null;
    types?: readonly GraphQLNamedType[] | null;
    directives?: readonly GraphQLDirective[] | null;
    extensions?: Extensions | null;
    astNode?: SchemaDefinitionNode | null;
    extensionASTNodes?: readonly SchemaExtensionNode[] | null;
    assumeValid?: boolean;
}
```

- `description`: description: string | null.
- `query`: query: GraphQLObjectType | null.
- `mutation`: mutation: GraphQLObjectType | null.
- `subscription`: subscription: GraphQLObjectType | null.
- `types`: types: readonly GraphQLNamedType[] | null.
- `directives`: directives: readonly GraphQLDirective[] | null.
- `extensions`: Application metadata associated with the value or result.
- `astNode`: ast node: SchemaDefinitionNode | null.
- `extensionASTNodes`: extension astnodes: readonly SchemaExtensionNode[] | null.
- `assumeValid`: assume valid: boolean.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/schema.ts).

### `type TypeMap`

TypeMap is the type alias below; its alternatives and generic defaults define the accepted shape.

```ts
export type TypeMap = Record<string, GraphQLNamedType>;
```

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/schema.ts).

### `type DirectiveLocation`

Supported directive-location string constants.

```ts
export declare const DirectiveLocation: {
    [K in DirectiveLocation]: K;
};
```

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/types.ts).

### `class GraphQLDirective`

Public directive definition with arguments, locations, repeatability, extensions and optional AST metadata.

```ts
export declare class GraphQLDirective extends Named<DirectiveDefinitionNode> {
    #private;
    private readonly config;
    readonly locations: readonly DirectiveLocation[];
    readonly isRepeatable: boolean;
    readonly deprecationReason: Maybe<string>;
    constructor(config: GraphQLDirectiveConfig);
    get args(): readonly GraphQLArgument[];
    toString(): string;
    toConfig(): {
        locations: readonly ("QUERY" | "MUTATION" | "SUBSCRIPTION" | "FIELD" | "FRAGMENT_DEFINITION" | "FRAGMENT_SPREAD" | "INLINE_FRAGMENT" | "VARIABLE_DEFINITION" | "SCHEMA" | "SCALAR" | "OBJECT" | "FIELD_DEFINITION" | "ARGUMENT_DEFINITION" | "INTERFACE" | "UNION" | "ENUM" | "ENUM_VALUE" | "INPUT_OBJECT" | "INPUT_FIELD_DEFINITION" | "DIRECTIVE_DEFINITION")[];
        isRepeatable: boolean;
        deprecationReason: Maybe<string>;
        args: GraphQLFieldConfigArgumentMap;
        name: string;
        description: Maybe<string>;
        extensions: Readonly<Record<string | symbol, unknown>>;
        astNode: Maybe<DirectiveDefinitionNode>;
        extensionASTNodes: readonly never[];
    };
}
```

- `locations`: Error locations or allowed directive locations, as declared.
- `isRepeatable`: is repeatable: boolean.
- `deprecationReason`: deprecation reason: Maybe<string>.
- Constructor `config`: Configuration input shown in the constructor signature.
- `args`: Coerced argument values or argument definitions as indicated by the declared type.
- `toString`: Returns the public textual representation.
- `toConfig`: Returns configuration suitable for recreating the wrapper.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/types.ts).

### `class GraphQLEnumType`

Named enum wrapper with configured public values and input/output coercion.

```ts
export declare class GraphQLEnumType extends Named<EnumTypeDefinitionNode, EnumTypeExtensionNode> {
    #private;
    private readonly config;
    constructor(config: GraphQLEnumTypeConfig);
    getValues(): readonly GraphQLEnumValue[];
    getValue(name: string): GraphQLEnumValue | undefined;
    coerceOutputValue(value: unknown): string;
    coerceInputValue(value: unknown): any;
    coerceInputLiteral(node: ConstValueNode): any;
    serialize(value: unknown): string;
    parseValue(value: unknown): any;
    parseLiteral(node: ValueNode): any;
    toConfig(): {
        values: Record<string, {
            value: any;
            extensions: Extensions;
            deprecationReason?: Maybe<string>;
            description?: Maybe<string>;
            astNode?: Maybe<EnumValueDefinitionNode>;
        }>;
        name: string;
        description: Maybe<string>;
        extensions: Readonly<Record<string | symbol, unknown>>;
        astNode: Maybe<EnumTypeDefinitionNode>;
        extensionASTNodes: readonly EnumTypeExtensionNode[];
    };
}
```

- Constructor `config`: Configuration input shown in the constructor signature.
- `getValues`: Returns values for the current schema or traversal position.
- `getValue`: Returns value for the current schema or traversal position.
- `coerceOutputValue`: Coerces a resolver result using the configured scalar hook.
- `coerceInputValue`: Coerces a runtime input value using the configured scalar hook.
- `coerceInputLiteral`: Coerces a typed input literal using the configured scalar hook.
- `serialize`: Serializes a scalar result value.
- `parseValue`: Parses a scalar runtime input value.
- `parseLiteral`: Parses a scalar AST literal.
- `toConfig`: Returns configuration suitable for recreating the wrapper.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/types.ts).

### `class GraphQLInputObjectType`

Named input-object wrapper exposing configured fields and oneOf metadata.

```ts
export declare class GraphQLInputObjectType extends Named<InputObjectTypeDefinitionNode, InputObjectTypeExtensionNode> {
    #private;
    private readonly config;
    readonly isOneOf: boolean;
    constructor(config: GraphQLInputObjectTypeConfig);
    getFields(): GraphQLInputFieldMap;
    toConfig(): {
        fields: GraphQLFieldConfigArgumentMap;
        isOneOf: boolean;
        name: string;
        description: Maybe<string>;
        extensions: Readonly<Record<string | symbol, unknown>>;
        astNode: Maybe<InputObjectTypeDefinitionNode>;
        extensionASTNodes: readonly InputObjectTypeExtensionNode[];
    };
}
```

- `isOneOf`: is one of: boolean.
- Constructor `config`: Configuration input shown in the constructor signature.
- `getFields`: Returns fields for the current schema or traversal position.
- `toConfig`: Returns configuration suitable for recreating the wrapper.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/types.ts).

### `class GraphQLInterfaceType`

Named interface wrapper exposing fields, implemented interfaces and optional resolveType hook.

```ts
export declare class GraphQLInterfaceType<TSource = any, TContext = any> extends Named<InterfaceTypeDefinitionNode, InterfaceTypeExtensionNode> {
    #private;
    private readonly config;
    resolveType: GraphQLTypeResolver<TSource, TContext> | undefined;
    constructor(config: GraphQLInterfaceTypeConfig<TSource, TContext>);
    getFields(): GraphQLFieldMap<TSource, TContext>;
    getInterfaces(): readonly GraphQLInterfaceType[];
    toConfig(): {
        fields: GraphQLFieldConfigMap<TSource, TContext>;
        interfaces: readonly GraphQLInterfaceType<any, any>[];
        resolveType: GraphQLTypeResolver<TSource, TContext> | undefined;
        name: string;
        description: Maybe<string>;
        extensions: Readonly<Record<string | symbol, unknown>>;
        astNode: Maybe<InterfaceTypeDefinitionNode>;
        extensionASTNodes: readonly InterfaceTypeExtensionNode[];
    };
}
```

- `resolveType`: resolve type: GraphQLTypeResolver<TSource, TContext> | undefined.
- Constructor `config`: Configuration input shown in the constructor signature.
- `getFields`: Returns fields for the current schema or traversal position.
- `getInterfaces`: Returns interfaces for the current schema or traversal position.
- `toConfig`: Returns configuration suitable for recreating the wrapper.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/types.ts).

### `class GraphQLList`

List type wrapper retaining its wrapped type in ofType.

```ts
export declare class GraphQLList<T extends GraphQLType> {
    readonly ofType: T;
    constructor(ofType: T);
    toString(): string;
    toJSON(): string;
}
```

- `ofType`: of type: T.
- Constructor `ofType`: Configuration input shown in the constructor signature.
- `toString`: Returns the public textual representation.
- `toJSON`: Returns the public JSON representation.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/types.ts).

### `class GraphQLNonNull`

Non-null type wrapper retaining its nullable wrapped type in ofType.

```ts
export declare class GraphQLNonNull<T extends GraphQLNullableType> {
    readonly ofType: T;
    constructor(ofType: T);
    toString(): string;
    toJSON(): string;
}
```

- `ofType`: of type: T.
- Constructor `ofType`: Configuration input shown in the constructor signature.
- `toString`: Returns the public textual representation.
- `toJSON`: Returns the public JSON representation.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/types.ts).

### `class GraphQLObjectType`

Named object wrapper exposing fields, implemented interfaces and optional isTypeOf hook.

```ts
export declare class GraphQLObjectType<TSource = any, TContext = any> extends Named<ObjectTypeDefinitionNode, ObjectTypeExtensionNode> {
    #private;
    private readonly config;
    isTypeOf: GraphQLIsTypeOfFn<TSource, TContext> | undefined;
    constructor(config: GraphQLObjectTypeConfig<TSource, TContext>);
    getFields(): GraphQLFieldMap<TSource, TContext>;
    getInterfaces(): readonly GraphQLInterfaceType[];
    toConfig(): {
        fields: GraphQLFieldConfigMap<TSource, TContext>;
        interfaces: readonly GraphQLInterfaceType<any, any>[];
        isTypeOf: GraphQLIsTypeOfFn<TSource, TContext> | undefined;
        name: string;
        description: Maybe<string>;
        extensions: Readonly<Record<string | symbol, unknown>>;
        astNode: Maybe<ObjectTypeDefinitionNode>;
        extensionASTNodes: readonly ObjectTypeExtensionNode[];
    };
}
```

- `isTypeOf`: is type of: GraphQLIsTypeOfFn<TSource, TContext> | undefined.
- Constructor `config`: Configuration input shown in the constructor signature.
- `getFields`: Returns fields for the current schema or traversal position.
- `getInterfaces`: Returns interfaces for the current schema or traversal position.
- `toConfig`: Returns configuration suitable for recreating the wrapper.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/types.ts).

### `class GraphQLScalarType`

Named scalar wrapper retaining configured input-literal, input-value and output-value coercion hooks.

```ts
export declare class GraphQLScalarType<TInternal = any, TExternal = any> extends Named<ScalarTypeDefinitionNode, ScalarTypeExtensionNode> {
    specifiedByURL: Maybe<string>;
    coerceOutputValue: GraphQLScalarOutputValueCoercer<TExternal>;
    coerceInputValue: GraphQLScalarInputValueCoercer<TInternal>;
    coerceInputLiteral: GraphQLScalarInputLiteralCoercer<TInternal> | undefined;
    parseLiteral: GraphQLScalarLiteralParser<TInternal>;
    valueToLiteral: GraphQLScalarValueToLiteral | undefined;
    constructor(config: GraphQLScalarTypeConfig<TInternal, TExternal>);
    get serialize(): GraphQLScalarSerializer<TExternal>;
    set serialize(coerce: GraphQLScalarSerializer<TExternal>);
    get parseValue(): GraphQLScalarValueParser<TInternal>;
    set parseValue(coerce: GraphQLScalarValueParser<TInternal>);
    toConfig(): {
        specifiedByURL: Maybe<string>;
        serialize: GraphQLScalarSerializer<TExternal>;
        parseValue: GraphQLScalarValueParser<TInternal>;
        parseLiteral: GraphQLScalarLiteralParser<TInternal>;
        coerceOutputValue: GraphQLScalarOutputValueCoercer<TExternal>;
        coerceInputValue: GraphQLScalarInputValueCoercer<TInternal>;
        coerceInputLiteral: GraphQLScalarInputLiteralCoercer<TInternal> | undefined;
        valueToLiteral: GraphQLScalarValueToLiteral | undefined;
        name: string;
        description: Maybe<string>;
        extensions: Readonly<Record<string | symbol, unknown>>;
        astNode: Maybe<ScalarTypeDefinitionNode>;
        extensionASTNodes: readonly ScalarTypeExtensionNode[];
    };
}
```

- `specifiedByURL`: specified by url: Maybe<string>.
- `coerceOutputValue`: coerce output value: GraphQLScalarOutputValueCoercer<TExternal>.
- `coerceInputValue`: coerce input value: GraphQLScalarInputValueCoercer<TInternal>.
- `coerceInputLiteral`: coerce input literal: GraphQLScalarInputLiteralCoercer<TInternal> | undefined.
- `parseLiteral`: parse literal: GraphQLScalarLiteralParser<TInternal>.
- `valueToLiteral`: value to literal: GraphQLScalarValueToLiteral | undefined.
- Constructor `config`: Configuration input shown in the constructor signature.
- `serialize`: serialize: GraphQLScalarSerializer<TExternal>.
- `serialize`: serialize: read-only accessor.
- `parseValue`: parse value: GraphQLScalarValueParser<TInternal>.
- `parseValue`: parse value: read-only accessor.
- `toConfig`: Returns configuration suitable for recreating the wrapper.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/types.ts).

### `class GraphQLUnionType`

Named union wrapper exposing possible object types and optional resolveType hook.

```ts
export declare class GraphQLUnionType<TSource = any, TContext = any> extends Named<UnionTypeDefinitionNode, UnionTypeExtensionNode> {
    #private;
    private readonly config;
    resolveType: GraphQLTypeResolver<TSource, TContext> | undefined;
    constructor(config: GraphQLUnionTypeConfig<TSource, TContext>);
    getTypes(): readonly GraphQLObjectType[];
    toConfig(): {
        types: readonly GraphQLObjectType<any, any>[];
        resolveType: GraphQLTypeResolver<TSource, TContext> | undefined;
        name: string;
        description: Maybe<string>;
        extensions: Readonly<Record<string | symbol, unknown>>;
        astNode: Maybe<UnionTypeDefinitionNode>;
        extensionASTNodes: readonly UnionTypeExtensionNode[];
    };
}
```

- `resolveType`: resolve type: GraphQLTypeResolver<TSource, TContext> | undefined.
- Constructor `config`: Configuration input shown in the constructor signature.
- `getTypes`: Returns types for the current schema or traversal position.
- `toConfig`: Returns configuration suitable for recreating the wrapper.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/types.ts).

### `getNamedType`

Unwraps list and non-null wrappers to the named type.

```ts
export declare function getNamedType(type: GraphQLType): GraphQLNamedType;
export declare function getNamedType(type: Maybe<GraphQLType>): GraphQLNamedType | undefined;
```

- `type`: GraphQL type used for this operation.
- Returns: `GraphQLNamedType`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/types.ts).

### `getNullableType`

Removes one non-null wrapper; nullable inputs are returned unchanged.

```ts
export declare function getNullableType(type: GraphQLType): GraphQLNullableType;
export declare function getNullableType(type: Maybe<GraphQLType>): GraphQLNullableType | undefined;
```

- `type`: GraphQL type used for this operation.
- Returns: `GraphQLNullableType`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/types.ts).

### `isAbstractType`

Type guard for abstract type. Returns a boolean and narrows the input when true.

```ts
export declare const isAbstractType: (type: unknown) => type is GraphQLAbstractType;
```

- `type`: GraphQL type used for this operation.
- Returns: `type is GraphQLAbstractType`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/types.ts).

### `isCompositeType`

Type guard for composite type. Returns a boolean and narrows the input when true.

```ts
export declare const isCompositeType: (type: unknown) => type is GraphQLCompositeType;
```

- `type`: GraphQL type used for this operation.
- Returns: `type is GraphQLCompositeType`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/types.ts).

### `isDirective`

Type guard for directive. Returns a boolean and narrows the input when true.

```ts
export declare const isDirective: (value: unknown) => value is GraphQLDirective;
```

- `value`: Value to inspect or convert.
- Returns: `value is GraphQLDirective`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/types.ts).

### `isEnumType`

Type guard for enum type. Returns a boolean and narrows the input when true.

```ts
export declare const isEnumType: (type: unknown) => type is GraphQLEnumType;
```

- `type`: GraphQL type used for this operation.
- Returns: `type is GraphQLEnumType`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/types.ts).

### `isInputObjectType`

Type guard for input object type. Returns a boolean and narrows the input when true.

```ts
export declare const isInputObjectType: (type: unknown) => type is GraphQLInputObjectType;
```

- `type`: GraphQL type used for this operation.
- Returns: `type is GraphQLInputObjectType`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/types.ts).

### `isInputType(type: unknown) => type is GraphQLInputType`

Type guard for input type. Returns a boolean and narrows the input when true.

```ts
export declare function isInputType(type: unknown): type is GraphQLInputType;
```

- `type`: GraphQL type used for this operation.
- Returns: `type is GraphQLInputType`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/types.ts).

### `isInterfaceType`

Type guard for interface type. Returns a boolean and narrows the input when true.

```ts
export declare const isInterfaceType: (type: unknown) => type is GraphQLInterfaceType;
```

- `type`: GraphQL type used for this operation.
- Returns: `type is GraphQLInterfaceType`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/types.ts).

### `isIntrospectionType(type: GraphQLNamedType) => boolean`

Type guard for introspection type. Returns a boolean and narrows the input when true.

```ts
export declare function isIntrospectionType(type: GraphQLNamedType): boolean;
```

- `type`: GraphQL type used for this operation.
- Returns: `boolean`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/types.ts).

### `isLeafType`

Type guard for leaf type. Returns a boolean and narrows the input when true.

```ts
export declare const isLeafType: (type: unknown) => type is GraphQLLeafType;
```

- `type`: GraphQL type used for this operation.
- Returns: `type is GraphQLLeafType`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/types.ts).

### `isListType`

Type guard for list type. Returns a boolean and narrows the input when true.

```ts
export declare function isListType(type: GraphQLInputType): type is GraphQLList<GraphQLInputType>;
export declare function isListType(type: GraphQLOutputType): type is GraphQLList<GraphQLOutputType>;
export declare function isListType(type: unknown): type is GraphQLList<GraphQLType>;
```

- `type`: GraphQL type used for this operation.
- Returns: `type is GraphQLList<GraphQLInputType>`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/types.ts).

### `isNamedType`

Type guard for named type. Returns a boolean and narrows the input when true.

```ts
export declare const isNamedType: (type: unknown) => type is GraphQLNamedType;
```

- `type`: GraphQL type used for this operation.
- Returns: `type is GraphQLNamedType`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/types.ts).

### `isNonNullType`

Type guard for non null type. Returns a boolean and narrows the input when true.

```ts
export declare const isNonNullType: (type: unknown) => type is GraphQLNonNull<GraphQLNullableType>;
```

- `type`: GraphQL type used for this operation.
- Returns: `type is GraphQLNonNull<GraphQLNullableType>`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/types.ts).

### `isNullableType`

Type guard for nullable type. Returns a boolean and narrows the input when true.

```ts
export declare const isNullableType: (type: unknown) => type is GraphQLNullableType;
```

- `type`: GraphQL type used for this operation.
- Returns: `type is GraphQLNullableType`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/types.ts).

### `isObjectType`

Type guard for object type. Returns a boolean and narrows the input when true.

```ts
export declare const isObjectType: (type: unknown) => type is GraphQLObjectType;
```

- `type`: GraphQL type used for this operation.
- Returns: `type is GraphQLObjectType`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/types.ts).

### `isOutputType(type: unknown) => type is GraphQLOutputType`

Type guard for output type. Returns a boolean and narrows the input when true.

```ts
export declare function isOutputType(type: unknown): type is GraphQLOutputType;
```

- `type`: GraphQL type used for this operation.
- Returns: `type is GraphQLOutputType`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/types.ts).

### `isScalarType`

Type guard for scalar type. Returns a boolean and narrows the input when true.

```ts
export declare const isScalarType: (type: unknown) => type is GraphQLScalarType;
```

- `type`: GraphQL type used for this operation.
- Returns: `type is GraphQLScalarType`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/types.ts).

### `isType`

Type guard for type. Returns a boolean and narrows the input when true.

```ts
export declare const isType: (type: unknown) => type is GraphQLType;
```

- `type`: GraphQL type used for this operation.
- Returns: `type is GraphQLType`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/types.ts).

### `isUnionType`

Type guard for union type. Returns a boolean and narrows the input when true.

```ts
export declare const isUnionType: (type: unknown) => type is GraphQLUnionType;
```

- `type`: GraphQL type used for this operation.
- Returns: `type is GraphQLUnionType`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/types.ts).

### `isWrappingType`

Type guard for wrapping type. Returns a boolean and narrows the input when true.

```ts
export declare const isWrappingType: (type: unknown) => type is GraphQLWrappingType;
```

- `type`: GraphQL type used for this operation.
- Returns: `type is GraphQLWrappingType`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/types.ts).

### `type Extensions`

Extensions is the type alias below; its alternatives and generic defaults define the accepted shape.

```ts
export type Extensions = Readonly<Record<string | symbol, unknown>>;
```

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/types.ts).

### `type GraphQLAbstractType`

GraphQLAbstractType is the type alias below; its alternatives and generic defaults define the accepted shape.

```ts
export type GraphQLAbstractType = GraphQLInterfaceType | GraphQLUnionType;
```

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/types.ts).

### `interface GraphQLArgument`

GraphQLArgument fields and callback signatures are defined below. Inherited fields retain the contract of the extended interface.

```ts
export interface GraphQLArgument extends GraphQLArgumentConfig {
    name: string;
    extensions: Extensions;
    defaultValue: unknown;
}
```

- `name`: GraphQL name or field name.
- `extensions`: Application metadata associated with the value or result.
- `defaultValue`: default value: unknown.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/types.ts).

### `interface GraphQLArgumentConfig`

GraphQLArgumentConfig fields and callback signatures are defined below. Inherited fields retain the contract of the extended interface.

```ts
export interface GraphQLArgumentConfig extends Metadata<InputValueDefinitionNode> {
    type: GraphQLInputType;
    default?: GraphQLDefaultInput;
    defaultValue?: unknown;
    deprecationReason?: Maybe<string>;
}
```

- `type`: type: GraphQLInputType.
- `default`: default: GraphQLDefaultInput.
- `defaultValue`: default value: unknown.
- `deprecationReason`: deprecation reason: Maybe<string>.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/types.ts).

### `type GraphQLCompositeType`

GraphQLCompositeType is the type alias below; its alternatives and generic defaults define the accepted shape.

```ts
export type GraphQLCompositeType = GraphQLObjectType | GraphQLAbstractType;
```

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/types.ts).

### `type GraphQLDefaultInput`

GraphQLDefaultInput is the type alias below; its alternatives and generic defaults define the accepted shape.

```ts
export type GraphQLDefaultInput = {
    value: unknown;
    literal?: never;
} | {
    literal: ConstValueNode;
    value?: never;
};
```

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/types.ts).

### `interface GraphQLDirectiveConfig`

GraphQLDirectiveConfig fields and callback signatures are defined below. Inherited fields retain the contract of the extended interface.

```ts
export interface GraphQLDirectiveConfig extends Metadata<DirectiveDefinitionNode> {
    name: string;
    locations: readonly DirectiveLocation[];
    args?: GraphQLFieldConfigArgumentMap;
    isRepeatable?: boolean;
    deprecationReason?: Maybe<string>;
}
```

- `name`: GraphQL name or field name.
- `locations`: Error locations or allowed directive locations, as declared.
- `args`: Coerced argument values or argument definitions as indicated by the declared type.
- `isRepeatable`: is repeatable: boolean.
- `deprecationReason`: deprecation reason: Maybe<string>.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/types.ts).

### `interface GraphQLEnumTypeConfig`

GraphQLEnumTypeConfig fields and callback signatures are defined below. Inherited fields retain the contract of the extended interface.

```ts
export interface GraphQLEnumTypeConfig extends NamedConfig<EnumTypeDefinitionNode, EnumTypeExtensionNode> {
    values: ThunkObjMap<GraphQLEnumValueConfig>;
}
```

- `values`: values: ThunkObjMap<GraphQLEnumValueConfig>.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/types.ts).

### `interface GraphQLEnumValue`

GraphQLEnumValue fields and callback signatures are defined below. Inherited fields retain the contract of the extended interface.

```ts
export interface GraphQLEnumValue extends GraphQLEnumValueConfig {
    name: string;
    value: any;
    extensions: Extensions;
}
```

- `name`: GraphQL name or field name.
- `value`: Literal value or configured runtime value.
- `extensions`: Application metadata associated with the value or result.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/types.ts).

### `interface GraphQLEnumValueConfig`

GraphQLEnumValueConfig fields and callback signatures are defined below. Inherited fields retain the contract of the extended interface.

```ts
export interface GraphQLEnumValueConfig extends Metadata<EnumValueDefinitionNode> {
    value?: any;
    deprecationReason?: Maybe<string>;
}
```

- `value`: Literal value or configured runtime value.
- `deprecationReason`: deprecation reason: Maybe<string>.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/types.ts).

### `type GraphQLEnumValueConfigMap`

GraphQLEnumValueConfigMap is the type alias below; its alternatives and generic defaults define the accepted shape.

```ts
export type GraphQLEnumValueConfigMap = Record<string, GraphQLEnumValueConfig>;
```

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/types.ts).

### `interface GraphQLField`

GraphQLField fields and callback signatures are defined below. Inherited fields retain the contract of the extended interface.

```ts
export interface GraphQLField<TSource = any, TContext = any, TArgs = any> extends Omit<GraphQLFieldConfig<TSource, TContext, TArgs>, 'args'> {
    name: string;
    args: readonly GraphQLArgument[];
    extensions: Extensions;
}
```

- `name`: GraphQL name or field name.
- `args`: Coerced argument values or argument definitions as indicated by the declared type.
- `extensions`: Application metadata associated with the value or result.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/types.ts).

### `interface GraphQLFieldConfig`

GraphQLFieldConfig fields and callback signatures are defined below. Inherited fields retain the contract of the extended interface.

```ts
export interface GraphQLFieldConfig<TSource, TContext, TArgs = any> extends Metadata<FieldDefinitionNode> {
    type: GraphQLOutputType;
    args?: GraphQLFieldConfigArgumentMap;
    resolve?: GraphQLFieldResolver<TSource, TContext, TArgs>;
    subscribe?: GraphQLFieldResolver<TSource, TContext, TArgs>;
    deprecationReason?: Maybe<string>;
}
```

- `type`: type: GraphQLOutputType.
- `args`: Coerced argument values or argument definitions as indicated by the declared type.
- `resolve`: resolve: GraphQLFieldResolver<TSource, TContext, TArgs>.
- `subscribe`: subscribe: GraphQLFieldResolver<TSource, TContext, TArgs>.
- `deprecationReason`: deprecation reason: Maybe<string>.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/types.ts).

### `type GraphQLFieldConfigArgumentMap`

GraphQLFieldConfigArgumentMap is the type alias below; its alternatives and generic defaults define the accepted shape.

```ts
export type GraphQLFieldConfigArgumentMap = Record<string, GraphQLArgumentConfig>;
```

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/types.ts).

### `type GraphQLFieldConfigMap`

GraphQLFieldConfigMap is the type alias below; its alternatives and generic defaults define the accepted shape.

```ts
export type GraphQLFieldConfigMap<TSource, TContext> = Record<string, GraphQLFieldConfig<TSource, TContext>>;
```

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/types.ts).

### `type GraphQLFieldMap`

GraphQLFieldMap is the type alias below; its alternatives and generic defaults define the accepted shape.

```ts
export type GraphQLFieldMap<TSource, TContext> = Record<string, GraphQLField<TSource, TContext>>;
```

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/types.ts).

### `type GraphQLInputField`

GraphQLInputField is the type alias below; its alternatives and generic defaults define the accepted shape.

```ts
export type GraphQLInputField = GraphQLArgument;
```

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/types.ts).

### `type GraphQLInputFieldConfig`

GraphQLInputFieldConfig is the type alias below; its alternatives and generic defaults define the accepted shape.

```ts
export type GraphQLInputFieldConfig = GraphQLArgumentConfig;
```

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/types.ts).

### `type GraphQLInputFieldConfigMap`

GraphQLInputFieldConfigMap is the type alias below; its alternatives and generic defaults define the accepted shape.

```ts
export type GraphQLInputFieldConfigMap = Record<string, GraphQLInputFieldConfig>;
```

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/types.ts).

### `type GraphQLInputFieldMap`

GraphQLInputFieldMap is the type alias below; its alternatives and generic defaults define the accepted shape.

```ts
export type GraphQLInputFieldMap = Record<string, GraphQLInputField>;
```

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/types.ts).

### `interface GraphQLInputObjectTypeConfig`

GraphQLInputObjectTypeConfig fields and callback signatures are defined below. Inherited fields retain the contract of the extended interface.

```ts
export interface GraphQLInputObjectTypeConfig extends NamedConfig<InputObjectTypeDefinitionNode, InputObjectTypeExtensionNode> {
    fields: ThunkObjMap<GraphQLInputFieldConfig>;
    isOneOf?: boolean;
}
```

- `fields`: fields: ThunkObjMap<GraphQLInputFieldConfig>.
- `isOneOf`: is one of: boolean.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/types.ts).

### `type GraphQLInputType`

GraphQLInputType is the type alias below; its alternatives and generic defaults define the accepted shape.

```ts
export type GraphQLInputType = GraphQLNullableInputType | GraphQLNonNull<GraphQLNullableInputType>;
```

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/types.ts).

### `interface GraphQLInterfaceTypeConfig`

GraphQLInterfaceTypeConfig fields and callback signatures are defined below. Inherited fields retain the contract of the extended interface.

```ts
export interface GraphQLInterfaceTypeConfig<TSource, TContext> extends NamedConfig<InterfaceTypeDefinitionNode, InterfaceTypeExtensionNode> {
    fields: ThunkObjMap<GraphQLFieldConfig<TSource, TContext>>;
    interfaces?: ThunkReadonlyArray<GraphQLInterfaceType>;
    resolveType?: GraphQLTypeResolver<TSource, TContext>;
}
```

- `fields`: fields: ThunkObjMap<GraphQLFieldConfig<TSource, TContext>>.
- `interfaces`: interfaces: ThunkReadonlyArray<GraphQLInterfaceType>.
- `resolveType`: resolve type: GraphQLTypeResolver<TSource, TContext>.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/types.ts).

### `type GraphQLLeafType`

GraphQLLeafType is the type alias below; its alternatives and generic defaults define the accepted shape.

```ts
export type GraphQLLeafType = GraphQLScalarType | GraphQLEnumType;
```

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/types.ts).

### `type GraphQLNamedInputType`

GraphQLNamedInputType is the type alias below; its alternatives and generic defaults define the accepted shape.

```ts
export type GraphQLNamedInputType = GraphQLLeafType | GraphQLInputObjectType;
```

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/types.ts).

### `type GraphQLNamedOutputType`

GraphQLNamedOutputType is the type alias below; its alternatives and generic defaults define the accepted shape.

```ts
export type GraphQLNamedOutputType = GraphQLLeafType | GraphQLCompositeType;
```

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/types.ts).

### `type GraphQLNamedType`

GraphQLNamedType is the type alias below; its alternatives and generic defaults define the accepted shape.

```ts
export type GraphQLNamedType = GraphQLNamedInputType | GraphQLNamedOutputType;
```

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/types.ts).

### `type GraphQLNullableInputType`

GraphQLNullableInputType is the type alias below; its alternatives and generic defaults define the accepted shape.

```ts
export type GraphQLNullableInputType = GraphQLNamedInputType | GraphQLList<GraphQLInputType>;
```

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/types.ts).

### `type GraphQLNullableOutputType`

GraphQLNullableOutputType is the type alias below; its alternatives and generic defaults define the accepted shape.

```ts
export type GraphQLNullableOutputType = GraphQLNamedOutputType | GraphQLList<GraphQLOutputType>;
```

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/types.ts).

### `type GraphQLNullableType`

GraphQLNullableType is the type alias below; its alternatives and generic defaults define the accepted shape.

```ts
export type GraphQLNullableType = GraphQLNamedType | GraphQLList<GraphQLType>;
```

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/types.ts).

### `interface GraphQLObjectTypeConfig`

GraphQLObjectTypeConfig fields and callback signatures are defined below. Inherited fields retain the contract of the extended interface.

```ts
export interface GraphQLObjectTypeConfig<TSource, TContext> extends NamedConfig<ObjectTypeDefinitionNode, ObjectTypeExtensionNode> {
    fields: ThunkObjMap<GraphQLFieldConfig<TSource, TContext>>;
    interfaces?: ThunkReadonlyArray<GraphQLInterfaceType>;
    isTypeOf?: GraphQLIsTypeOfFn<TSource, TContext>;
}
```

- `fields`: fields: ThunkObjMap<GraphQLFieldConfig<TSource, TContext>>.
- `interfaces`: interfaces: ThunkReadonlyArray<GraphQLInterfaceType>.
- `isTypeOf`: is type of: GraphQLIsTypeOfFn<TSource, TContext>.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/types.ts).

### `type GraphQLOutputType`

GraphQLOutputType is the type alias below; its alternatives and generic defaults define the accepted shape.

```ts
export type GraphQLOutputType = GraphQLNullableOutputType | GraphQLNonNull<GraphQLNullableOutputType>;
```

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/types.ts).

### `type GraphQLScalarInputLiteralCoercer`

GraphQLScalarInputLiteralCoercer is the type alias below; its alternatives and generic defaults define the accepted shape.

```ts
export type GraphQLScalarInputLiteralCoercer<T> = (node: ConstValueNode) => Maybe<T>;
```

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/types.ts).

### `type GraphQLScalarInputValueCoercer`

GraphQLScalarInputValueCoercer is the type alias below; its alternatives and generic defaults define the accepted shape.

```ts
export type GraphQLScalarInputValueCoercer<T> = GraphQLScalarValueParser<T>;
```

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/types.ts).

### `type GraphQLScalarLiteralParser`

GraphQLScalarLiteralParser is the type alias below; its alternatives and generic defaults define the accepted shape.

```ts
export type GraphQLScalarLiteralParser<T> = (node: ValueNode, variables?: Maybe<Readonly<Record<string, unknown>>>) => Maybe<T>;
```

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/types.ts).

### `type GraphQLScalarOutputValueCoercer`

GraphQLScalarOutputValueCoercer is the type alias below; its alternatives and generic defaults define the accepted shape.

```ts
export type GraphQLScalarOutputValueCoercer<T> = GraphQLScalarSerializer<T>;
```

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/types.ts).

### `type GraphQLScalarSerializer`

GraphQLScalarSerializer is the type alias below; its alternatives and generic defaults define the accepted shape.

```ts
export type GraphQLScalarSerializer<T> = (value: unknown) => Maybe<T>;
```

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/types.ts).

### `interface GraphQLScalarTypeConfig`

GraphQLScalarTypeConfig fields and callback signatures are defined below. Inherited fields retain the contract of the extended interface.

```ts
export interface GraphQLScalarTypeConfig<TInternal = any, TExternal = any> extends NamedConfig<ScalarTypeDefinitionNode, ScalarTypeExtensionNode> {
    specifiedByURL?: Maybe<string>;
    serialize?: GraphQLScalarSerializer<TExternal>;
    parseValue?: GraphQLScalarValueParser<TInternal>;
    parseLiteral?: GraphQLScalarLiteralParser<TInternal>;
    coerceOutputValue?: GraphQLScalarOutputValueCoercer<TExternal>;
    coerceInputValue?: GraphQLScalarInputValueCoercer<TInternal>;
    coerceInputLiteral?: GraphQLScalarInputLiteralCoercer<TInternal>;
    valueToLiteral?: GraphQLScalarValueToLiteral;
}
```

- `specifiedByURL`: specified by url: Maybe<string>.
- `serialize`: serialize: GraphQLScalarSerializer<TExternal>.
- `parseValue`: parse value: GraphQLScalarValueParser<TInternal>.
- `parseLiteral`: parse literal: GraphQLScalarLiteralParser<TInternal>.
- `coerceOutputValue`: coerce output value: GraphQLScalarOutputValueCoercer<TExternal>.
- `coerceInputValue`: coerce input value: GraphQLScalarInputValueCoercer<TInternal>.
- `coerceInputLiteral`: coerce input literal: GraphQLScalarInputLiteralCoercer<TInternal>.
- `valueToLiteral`: value to literal: GraphQLScalarValueToLiteral.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/types.ts).

### `type GraphQLScalarValueParser`

GraphQLScalarValueParser is the type alias below; its alternatives and generic defaults define the accepted shape.

```ts
export type GraphQLScalarValueParser<T> = (value: unknown) => Maybe<T>;
```

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/types.ts).

### `type GraphQLScalarValueToLiteral`

GraphQLScalarValueToLiteral is the type alias below; its alternatives and generic defaults define the accepted shape.

```ts
export type GraphQLScalarValueToLiteral = (value: unknown) => ConstValueNode | undefined;
```

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/types.ts).

### `type GraphQLType`

GraphQLType is the type alias below; its alternatives and generic defaults define the accepted shape.

```ts
export type GraphQLType = GraphQLNamedType | GraphQLWrappingType;
```

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/types.ts).

### `interface GraphQLUnionTypeConfig`

GraphQLUnionTypeConfig fields and callback signatures are defined below. Inherited fields retain the contract of the extended interface.

```ts
export interface GraphQLUnionTypeConfig<TSource, TContext> extends NamedConfig<UnionTypeDefinitionNode, UnionTypeExtensionNode> {
    types: ThunkReadonlyArray<GraphQLObjectType>;
    resolveType?: GraphQLTypeResolver<TSource, TContext>;
}
```

- `types`: types: ThunkReadonlyArray<GraphQLObjectType>.
- `resolveType`: resolve type: GraphQLTypeResolver<TSource, TContext>.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/types.ts).

### `type GraphQLWrappingType`

GraphQLWrappingType is the type alias below; its alternatives and generic defaults define the accepted shape.

```ts
export type GraphQLWrappingType = GraphQLList<GraphQLType> | GraphQLNonNull<GraphQLNullableType>;
```

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/types.ts).

### `type Thunk`

Thunk is the type alias below; its alternatives and generic defaults define the accepted shape.

```ts
export type Thunk<T> = T | (() => T);
```

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/types.ts).

### `type ThunkObjMap`

ThunkObjMap is the type alias below; its alternatives and generic defaults define the accepted shape.

```ts
export type ThunkObjMap<T> = Thunk<Record<string, T>>;
```

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/types.ts).

### `type ThunkReadonlyArray`

ThunkReadonlyArray is the type alias below; its alternatives and generic defaults define the accepted shape.

```ts
export type ThunkReadonlyArray<T> = Thunk<readonly T[]>;
```

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/types.ts).

### `scalarHooks(schema: GraphQLSchema) => ReadonlyMap<string, ScalarHooks>`

Collects configured scalar coercion hooks from the public schema for the native engine.

```ts
export declare function scalarHooks(schema: GraphQLSchema): ReadonlyMap<string, ScalarHooks>;
```

- `schema`: Schema used for type lookup, validation or execution.
- Returns: `ReadonlyMap<string, ScalarHooks>`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/scalar-hooks.ts).

### `DEFAULT_DEPRECATION_REASON`

Default deprecation reason string used by the specified deprecated directive.

```ts
export declare const DEFAULT_DEPRECATION_REASON = "No longer supported";
```

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/builtins.ts).

### `GraphQLBoolean`

Public graph qlboolean definition backed by the native schema model.

```ts
export declare const GraphQLBoolean: GraphQLScalarType<any, any>;
```

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/builtins.ts).

### `GraphQLDeprecatedDirective`

Public graph qldeprecated directive definition backed by the native schema model.

```ts
export declare const GraphQLDeprecatedDirective: GraphQLDirective;
```

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/builtins.ts).

### `GraphQLFloat`

Public graph qlfloat definition backed by the native schema model.

```ts
export declare const GraphQLFloat: GraphQLScalarType<any, any>;
```

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/builtins.ts).

### `GraphQLID`

Public graph qlid definition backed by the native schema model.

```ts
export declare const GraphQLID: GraphQLScalarType<any, any>;
```

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/builtins.ts).

### `GraphQLIncludeDirective`

Public graph qlinclude directive definition backed by the native schema model.

```ts
export declare const GraphQLIncludeDirective: GraphQLDirective;
```

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/builtins.ts).

### `GraphQLInt`

Public graph qlint definition backed by the native schema model.

```ts
export declare const GraphQLInt: GraphQLScalarType<any, any>;
```

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/builtins.ts).

### `GraphQLOneOfDirective`

Public graph qlone of directive definition backed by the native schema model.

```ts
export declare const GraphQLOneOfDirective: GraphQLDirective;
```

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/builtins.ts).

### `GraphQLSkipDirective`

Public graph qlskip directive definition backed by the native schema model.

```ts
export declare const GraphQLSkipDirective: GraphQLDirective;
```

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/builtins.ts).

### `GraphQLSpecifiedByDirective`

Public graph qlspecified by directive definition backed by the native schema model.

```ts
export declare const GraphQLSpecifiedByDirective: GraphQLDirective;
```

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/builtins.ts).

### `GraphQLString`

Public graph qlstring definition backed by the native schema model.

```ts
export declare const GraphQLString: GraphQLScalarType<any, any>;
```

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/builtins.ts).

### `isSpecifiedDirective(directive: GraphQLDirective) => boolean`

Tests membership by name in the supported specified directives.

```ts
export declare function isSpecifiedDirective(directive: GraphQLDirective): boolean;
```

- `directive`: Directive definition to inspect.
- Returns: `boolean`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/builtins.ts).

### `isSpecifiedScalarType(type: unknown) => type is GraphQLScalarType`

Tests for a supported specified scalar type.

```ts
export declare function isSpecifiedScalarType(type: unknown): type is GraphQLScalarType;
```

- `type`: GraphQL type used for this operation.
- Returns: `type is GraphQLScalarType`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/builtins.ts).

### `specifiedDirectives`

Specified public directive definitions.

```ts
export declare const specifiedDirectives: readonly [
    GraphQLDirective,
    GraphQLDirective,
    GraphQLDirective,
    GraphQLDirective,
    GraphQLDirective
];
```

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/builtins.ts).

### `specifiedScalarTypes`

Specified public built-in scalar definitions.

```ts
export declare const specifiedScalarTypes: readonly [
    GraphQLScalarType<any, any>,
    GraphQLScalarType<any, any>,
    GraphQLScalarType<any, any>,
    GraphQLScalarType<any, any>,
    GraphQLScalarType<any, any>
];
```

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/builtins.ts).

### `interface BuildSchemaOptions`

BuildSchemaOptions fields and callback signatures are defined below. Inherited fields retain the contract of the extended interface.

```ts
export interface BuildSchemaOptions {
    assumeValid?: boolean;
    assumeValidSDL?: boolean;
    noLocation?: boolean;
}
```

- `assumeValid`: assume valid: boolean.
- `assumeValidSDL`: assume valid sdl: boolean.
- `noLocation`: Parser compatibility flag; parsed views omit loc.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/index.ts).

### `type IntrospectionQuery`

IntrospectionQuery is the type alias below; its alternatives and generic defaults define the accepted shape.

```ts
export type IntrospectionQuery = IntrospectionResult;
```

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/index.ts).

### `interface IntrospectionDirective`

IntrospectionDirective fields and callback signatures are defined below. Inherited fields retain the contract of the extended interface.

```ts
export interface IntrospectionDirective extends Name, Description, Deprecation {
    readonly args?: readonly IntrospectionInput[];
    readonly locations: readonly string[];
    readonly isRepeatable?: boolean;
}
```

- `args`: Coerced argument values or argument definitions as indicated by the declared type.
- `locations`: Error locations or allowed directive locations, as declared.
- `isRepeatable`: is repeatable: boolean.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](../schema/src/from-introspection.ts).

### `interface IntrospectionType`

IntrospectionType fields and callback signatures are defined below. Inherited fields retain the contract of the extended interface.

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

- `kind`: Discriminant identifying the node, type or request-problem kind.
- `fields`: fields: readonly IntrospectionField[] | null.
- `interfaces`: interfaces: readonly Name[] | null.
- `possibleTypes`: possible types: readonly Name[] | null.
- `enumValues`: enum values: readonly (Name & Description & Deprecation)[] | null.
- `inputFields`: input fields: readonly IntrospectionInput[] | null.
- `isOneOf`: is one of: boolean | null.
- `specifiedByURL`: specified by url: string | null.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](../schema/src/from-introspection.ts).

### `interface IntrospectionInputValue`

IntrospectionInputValue fields and callback signatures are defined below. Inherited fields retain the contract of the extended interface.

```ts
export interface IntrospectionInput extends Name, Description, Deprecation {
    readonly type: IntrospectionTypeRef;
    readonly defaultValue?: string | null;
}
```

- `type`: type: IntrospectionTypeRef.
- `defaultValue`: default value: string | null.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](../schema/src/from-introspection.ts).

### `interface IntrospectionTypeRef`

IntrospectionTypeRef fields and callback signatures are defined below. Inherited fields retain the contract of the extended interface.

```ts
export interface IntrospectionTypeRef {
    readonly kind: string;
    readonly name?: string | null;
    readonly ofType?: IntrospectionTypeRef | null;
}
```

- `kind`: Discriminant identifying the node, type or request-problem kind.
- `name`: GraphQL name or field name.
- `ofType`: of type: IntrospectionTypeRef | null.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](../schema/src/from-introspection.ts).

### `interface IntrospectionOptions`

IntrospectionOptions fields and callback signatures are defined below. Inherited fields retain the contract of the extended interface.

```ts
export interface IntrospectionOptions {
    descriptions?: boolean;
    specifiedByUrl?: boolean;
    directiveIsRepeatable?: boolean;
    schemaDescription?: boolean;
    inputValueDeprecation?: boolean;
    oneOf?: boolean;
    directiveDeprecation?: boolean;
}
```

- `descriptions`: descriptions: boolean.
- `specifiedByUrl`: specified by url: boolean.
- `directiveIsRepeatable`: directive is repeatable: boolean.
- `schemaDescription`: schema description: boolean.
- `inputValueDeprecation`: input value deprecation: boolean.
- `oneOf`: one of: boolean.
- `directiveDeprecation`: directive deprecation: boolean.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/index.ts).

### `getIntrospectionQuery(options?: IntrospectionOptions) => string`

Returns the tooling introspection query with optional descriptions and metadata fields.

```ts
export declare function getIntrospectionQuery(options?: IntrospectionOptions): string;
```

- `options`: Optional settings shown in the declaration.
- Returns: `string`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/utilities.ts).

### `lexicographicSortSchema(schema: GraphQLSchema) => GraphQLSchema`

Returns a schema with lexicographically sorted type, field, argument, enum and directive metadata.

```ts
export declare function lexicographicSortSchema(schema: GraphQLSchema): GraphQLSchema;
```

- `schema`: Schema used for type lookup, validation or execution.
- Returns: `GraphQLSchema`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/utilities.ts).

### `SchemaMetaFieldDef`

SchemaMetaFieldDef has the constant type shown below.

```ts
export declare const SchemaMetaFieldDef: GraphQLField;
```

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/meta-fields.ts).

### `TypeMetaFieldDef`

TypeMetaFieldDef has the constant type shown below.

```ts
export declare const TypeMetaFieldDef: GraphQLField;
```

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/meta-fields.ts).

### `TypeNameMetaFieldDef`

TypeNameMetaFieldDef has the constant type shown below.

```ts
export declare const TypeNameMetaFieldDef: GraphQLField;
```

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/type`, `@gqqql/graphql-js/type.js`. [Source](src/schema/meta-fields.ts).

### `visitWithTypeInfo(typeInfo: TypeInfo, visitor: ASTVisitor) => ASTVisitor`

Wraps a visitor so type information is entered and left with the AST traversal.

```ts
export declare function visitWithTypeInfo(typeInfo: TypeInfo, visitor: ASTVisitor): ASTVisitor;
```

- `typeInfo`: Type-tracking state paired with traversal.
- `visitor`: Visitor callbacks for the traversal.
- Returns: `ASTVisitor`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/validation.ts).

### `MaxIntrospectionDepthRule(context: ValidationContext) => ASTVisitor`

Validation visitor for max introspection depth. It reports matching document violations through the supplied validation context.

```ts
export declare function MaxIntrospectionDepthRule(context: ValidationContext): ASTVisitor;
```

- `context`: Caller-supplied context passed to resolver hooks.
- Returns: `ASTVisitor`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/validation/validate`, `@gqqql/graphql-js/validation/validate.js`. [Source](src/validation.ts).

### `validate(schema: GraphQLSchema, documentAST: DocumentNode, rules?: readonly ValidationRule[], options?: ValidationOptions) => readonly GraphQLError[]`

Validates a public document with specified rules or an explicit rule list. Native standard-rule errors precede extra custom-rule errors; maxErrors truncates the collected diagnostics.

```ts
export declare function validate(schema: GraphQLSchema, documentAST: DocumentNode, rules?: readonly ValidationRule[], options?: ValidationOptions): readonly GraphQLError[];
```

- `schema`: Schema used for type lookup, validation or execution.
- `documentAST`: Public parsed GraphQL document.
- `rules`: Explicit validation visitors; omission selects specifiedRules.
- `options`: Optional settings shown in the declaration.
- Returns: `readonly GraphQLError[]`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/validation/validate`, `@gqqql/graphql-js/validation/validate.js`. [Source](src/validation.ts).

### `interface FragmentSignature`

FragmentSignature fields and callback signatures are defined below. Inherited fields retain the contract of the extended interface.

```ts
export interface FragmentSignature {
    readonly definition: FragmentDefinitionNode;
    readonly variableDefinitions: Map<string, VariableDefinitionNode>;
}
```

- `definition`: Schema or AST definition associated with the value.
- `variableDefinitions`: variable definitions: Map<string, VariableDefinitionNode>.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/validation.ts).

### `class TypeInfo`

Traversal-local schema/type stack used by custom public AST visitors and validation rules.

```ts
export declare class TypeInfo {
    private readonly schema;
    private readonly fragments?;
    private readonly frames;
    constructor(schema: GraphQLSchema, initialType?: GraphQLType | null, fragments?: ((name: string) => FragmentSignature | null | undefined) | null | undefined);
    private get current();
    get [Symbol.toStringTag](): string;
    getType(): GraphQLOutputType | undefined;
    getParentType(): GraphQLCompositeType | undefined;
    getInputType(): GraphQLInputType | undefined;
    getParentInputType(): GraphQLInputType | undefined;
    getFieldDef(): GraphQLField<any, any, any> | undefined;
    getDirective(): GraphQLDirective | undefined;
    getArgument(): GraphQLArgument | undefined;
    getDefaultValue(): unknown;
    getEnumValue(): GraphQLEnumValue | undefined;
    getFragmentSignature(): FragmentSignature | undefined;
    getFragmentSignatureByName(): (name: string) => FragmentSignature | null | undefined;
    getFragmentArgument(): VariableDefinitionNode | undefined;
    enter(node: ASTNode): void;
    leave(_node: ASTNode): void;
}
```

- Constructor `schema`: Schema used for type lookup, validation or execution.
- Constructor `initialType`: Configuration input shown in the constructor signature.
- Constructor `fragments`: Configuration input shown in the constructor signature.
- `[Symbol.toStringTag]`: [symbol.to string tag]: string.
- `getType`: Returns type for the current schema or traversal position.
- `getParentType`: Returns parent type for the current schema or traversal position.
- `getInputType`: Returns input type for the current schema or traversal position.
- `getParentInputType`: Returns parent input type for the current schema or traversal position.
- `getFieldDef`: Returns field def for the current schema or traversal position.
- `getDirective`: Returns directive for the current schema or traversal position.
- `getArgument`: Returns argument for the current schema or traversal position.
- `getDefaultValue`: Returns default value for the current schema or traversal position.
- `getEnumValue`: Returns enum value for the current schema or traversal position.
- `getFragmentSignature`: Returns fragment signature for the current schema or traversal position.
- `getFragmentSignatureByName`: Returns fragment signature by name for the current schema or traversal position.
- `getFragmentArgument`: Returns fragment argument for the current schema or traversal position.
- `enter`: Updates traversal type/context state on entering a node.
- `leave`: Restores traversal type/context state on leaving a node.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/validation.ts).

### `interface ValidationOptions`

ValidationOptions fields and callback signatures are defined below. Inherited fields retain the contract of the extended interface.

```ts
export interface ValidationOptions {
    readonly maxErrors?: number;
    readonly hideSuggestions?: boolean | null;
    readonly allowEmptySelectionSets?: boolean;
    readonly [literalValidation]?: ReturnType<typeof prepareLiteralCoercion>;
}
```

- `maxErrors`: Maximum diagnostics collected by validation.
- `hideSuggestions`: Compatibility option; diagnostic suggestions are omitted.
- `allowEmptySelectionSets`: Optional parser extension for empty selection sets.
- `[literalValidation]`: Internal native literal-validation integration metadata.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/validation/validate`, `@gqqql/graphql-js/validation/validate.js`. [Source](src/validation.ts).

### `class ValidationContext`

Public custom-rule context with schema/document access, type information, fragment/variable-usage lookup and diagnostic collection.

```ts
export declare class ValidationContext {
    private readonly schema;
    private readonly document;
    private readonly info;
    private readonly onError;
    private readonly signatures;
    private readonly variableUsages;
    readonly hideSuggestions: boolean;
    readonly allowEmptySelectionSets: boolean;
    constructor(schema: GraphQLSchema, document: DocumentNode, info: TypeInfo, onError: (error: GraphQLError) => void, options?: ValidationOptions | boolean | null);
    get [Symbol.toStringTag](): string;
    getSchema(): GraphQLSchema;
    getDocument(): DocumentNode;
    reportError(error: GraphQLError): void;
    getType(): GraphQLOutputType | undefined;
    getParentType(): GraphQLCompositeType | undefined;
    getInputType(): GraphQLInputType | undefined;
    getParentInputType(): GraphQLInputType | undefined;
    getFieldDef(): GraphQLField<any, any, any> | undefined;
    getDirective(): GraphQLDirective | undefined;
    getArgument(): GraphQLArgument | undefined;
    getEnumValue(): GraphQLEnumValue | undefined;
    getFragment(name: string): FragmentDefinitionNode | undefined;
    getFragmentSignature(): FragmentSignature | undefined;
    getFragmentSignatureByName(): (name: string) => FragmentSignature | undefined;
    getFragmentSpreads(set: SelectionSetNode): readonly FragmentSpreadNode[];
    getRecursivelyReferencedFragments(operation: OperationDefinitionNode): readonly FragmentDefinitionNode[];
    getRecursivelyReferencedFragmentsForOperations(operations: readonly OperationDefinitionNode[]): readonly FragmentDefinitionNode[];
    getVariableUsages(node: NodeWithSelectionSet): readonly VariableUsage[];
    getRecursiveVariableUsages(operation: OperationDefinitionNode): readonly VariableUsage[];
}
```

- `hideSuggestions`: Compatibility option; diagnostic suggestions are omitted.
- `allowEmptySelectionSets`: Optional parser extension for empty selection sets.
- Constructor `schema`: Schema used for type lookup, validation or execution.
- Constructor `document`: Parsed GraphQL document.
- Constructor `info`: Field metadata supplied to the resolver.
- Constructor `onError`: Configuration input shown in the constructor signature.
- Constructor `options`: Optional settings shown in the declaration.
- `[Symbol.toStringTag]`: [symbol.to string tag]: string.
- `getSchema`: Returns schema for the current schema or traversal position.
- `getDocument`: Returns document for the current schema or traversal position.
- `reportError`: Adds a GraphQL validation error to the context.
- `getType`: Returns type for the current schema or traversal position.
- `getParentType`: Returns parent type for the current schema or traversal position.
- `getInputType`: Returns input type for the current schema or traversal position.
- `getParentInputType`: Returns parent input type for the current schema or traversal position.
- `getFieldDef`: Returns field def for the current schema or traversal position.
- `getDirective`: Returns directive for the current schema or traversal position.
- `getArgument`: Returns argument for the current schema or traversal position.
- `getEnumValue`: Returns enum value for the current schema or traversal position.
- `getFragment`: Returns fragment for the current schema or traversal position.
- `getFragmentSignature`: Returns fragment signature for the current schema or traversal position.
- `getFragmentSignatureByName`: Returns fragment signature by name for the current schema or traversal position.
- `getFragmentSpreads`: Returns fragment spreads for the current schema or traversal position.
- `getRecursivelyReferencedFragments`: Returns recursively referenced fragments for the current schema or traversal position.
- `getRecursivelyReferencedFragmentsForOperations`: Returns recursively referenced fragments for operations for the current schema or traversal position.
- `getVariableUsages`: Returns variable usages for the current schema or traversal position.
- `getRecursiveVariableUsages`: Returns recursive variable usages for the current schema or traversal position.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/validation.ts).

### `type ValidationRule`

Validation visitor for validation. It reports matching document violations through the supplied validation context.

```ts
export type ValidationRule = (context: ValidationContext) => ASTVisitor;
```

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/validation/validate`, `@gqqql/graphql-js/validation/validate.js`. [Source](src/validation.ts).

### `ExecutableDefinitionsRule`

Validation visitor for executable definitions. It reports matching document violations through the supplied validation context.

```ts
export declare const ExecutableDefinitionsRule: ValidationRule;
```

- `context`: Caller-supplied context passed to resolver hooks.
- Returns: `ASTVisitor`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/validation.ts).

### `KnownOperationTypesRule`

Validation visitor for known operation types. It reports matching document violations through the supplied validation context.

```ts
export declare const KnownOperationTypesRule: ValidationRule;
```

- `context`: Caller-supplied context passed to resolver hooks.
- Returns: `ASTVisitor`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/validation.ts).

### `UniqueOperationNamesRule`

Validation visitor for unique operation names. It reports matching document violations through the supplied validation context.

```ts
export declare const UniqueOperationNamesRule: ValidationRule;
```

- `context`: Caller-supplied context passed to resolver hooks.
- Returns: `ASTVisitor`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/validation.ts).

### `LoneAnonymousOperationRule`

Validation visitor for lone anonymous operation. It reports matching document violations through the supplied validation context.

```ts
export declare const LoneAnonymousOperationRule: ValidationRule;
```

- `context`: Caller-supplied context passed to resolver hooks.
- Returns: `ASTVisitor`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/validation.ts).

### `SingleFieldSubscriptionsRule`

Validation visitor for single field subscriptions. It reports matching document violations through the supplied validation context.

```ts
export declare const SingleFieldSubscriptionsRule: ValidationRule;
```

- `context`: Caller-supplied context passed to resolver hooks.
- Returns: `ASTVisitor`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/validation.ts).

### `FieldsOnCorrectTypeRule`

Validation visitor for fields on correct type. It reports matching document violations through the supplied validation context.

```ts
export declare const FieldsOnCorrectTypeRule: ValidationRule;
```

- `context`: Caller-supplied context passed to resolver hooks.
- Returns: `ASTVisitor`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/validation.ts).

### `OverlappingFieldsCanBeMergedRule`

Validation visitor for overlapping fields can be merged. It reports matching document violations through the supplied validation context.

```ts
export declare const OverlappingFieldsCanBeMergedRule: ValidationRule;
```

- `context`: Caller-supplied context passed to resolver hooks.
- Returns: `ASTVisitor`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/validation.ts).

### `ScalarLeafsRule`

Validation visitor for scalar leafs. It reports matching document violations through the supplied validation context.

```ts
export declare const ScalarLeafsRule: ValidationRule;
```

- `context`: Caller-supplied context passed to resolver hooks.
- Returns: `ASTVisitor`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/validation.ts).

### `KnownArgumentNamesRule`

Validation visitor for known argument names. It reports matching document violations through the supplied validation context.

```ts
export declare const KnownArgumentNamesRule: ValidationRule;
```

- `context`: Caller-supplied context passed to resolver hooks.
- Returns: `ASTVisitor`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/validation.ts).

### `UniqueArgumentNamesRule`

Validation visitor for unique argument names. It reports matching document violations through the supplied validation context.

```ts
export declare const UniqueArgumentNamesRule: ValidationRule;
```

- `context`: Caller-supplied context passed to resolver hooks.
- Returns: `ASTVisitor`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/validation.ts).

### `ProvidedRequiredArgumentsRule`

Validation visitor for provided required arguments. It reports matching document violations through the supplied validation context.

```ts
export declare const ProvidedRequiredArgumentsRule: ValidationRule;
```

- `context`: Caller-supplied context passed to resolver hooks.
- Returns: `ASTVisitor`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/validation.ts).

### `UniqueFragmentNamesRule`

Validation visitor for unique fragment names. It reports matching document violations through the supplied validation context.

```ts
export declare const UniqueFragmentNamesRule: ValidationRule;
```

- `context`: Caller-supplied context passed to resolver hooks.
- Returns: `ASTVisitor`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/validation.ts).

### `KnownTypeNamesRule`

Validation visitor for known type names. It reports matching document violations through the supplied validation context.

```ts
export declare const KnownTypeNamesRule: ValidationRule;
```

- `context`: Caller-supplied context passed to resolver hooks.
- Returns: `ASTVisitor`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/validation.ts).

### `FragmentsOnCompositeTypesRule`

Validation visitor for fragments on composite types. It reports matching document violations through the supplied validation context.

```ts
export declare const FragmentsOnCompositeTypesRule: ValidationRule;
```

- `context`: Caller-supplied context passed to resolver hooks.
- Returns: `ASTVisitor`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/validation.ts).

### `NoUnusedFragmentsRule`

Validation visitor for no unused fragments. It reports matching document violations through the supplied validation context.

```ts
export declare const NoUnusedFragmentsRule: ValidationRule;
```

- `context`: Caller-supplied context passed to resolver hooks.
- Returns: `ASTVisitor`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/validation.ts).

### `KnownFragmentNamesRule`

Validation visitor for known fragment names. It reports matching document violations through the supplied validation context.

```ts
export declare const KnownFragmentNamesRule: ValidationRule;
```

- `context`: Caller-supplied context passed to resolver hooks.
- Returns: `ASTVisitor`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/validation.ts).

### `NoFragmentCyclesRule`

Validation visitor for no fragment cycles. It reports matching document violations through the supplied validation context.

```ts
export declare const NoFragmentCyclesRule: ValidationRule;
```

- `context`: Caller-supplied context passed to resolver hooks.
- Returns: `ASTVisitor`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/validation.ts).

### `PossibleFragmentSpreadsRule`

Validation visitor for possible fragment spreads. It reports matching document violations through the supplied validation context.

```ts
export declare const PossibleFragmentSpreadsRule: ValidationRule;
```

- `context`: Caller-supplied context passed to resolver hooks.
- Returns: `ASTVisitor`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/validation.ts).

### `ValuesOfCorrectTypeRule`

Validation visitor for values of correct type. It reports matching document violations through the supplied validation context.

```ts
export declare const ValuesOfCorrectTypeRule: ValidationRule;
```

- `context`: Caller-supplied context passed to resolver hooks.
- Returns: `ASTVisitor`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/validation.ts).

### `UniqueInputFieldNamesRule`

Validation visitor for unique input field names. It reports matching document violations through the supplied validation context.

```ts
export declare const UniqueInputFieldNamesRule: ValidationRule;
```

- `context`: Caller-supplied context passed to resolver hooks.
- Returns: `ASTVisitor`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/validation.ts).

### `KnownDirectivesRule`

Validation visitor for known directives. It reports matching document violations through the supplied validation context.

```ts
export declare const KnownDirectivesRule: ValidationRule;
```

- `context`: Caller-supplied context passed to resolver hooks.
- Returns: `ASTVisitor`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/validation.ts).

### `UniqueDirectivesPerLocationRule`

Validation visitor for unique directives per location. It reports matching document violations through the supplied validation context.

```ts
export declare const UniqueDirectivesPerLocationRule: ValidationRule;
```

- `context`: Caller-supplied context passed to resolver hooks.
- Returns: `ASTVisitor`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/validation.ts).

### `UniqueVariableNamesRule`

Validation visitor for unique variable names. It reports matching document violations through the supplied validation context.

```ts
export declare const UniqueVariableNamesRule: ValidationRule;
```

- `context`: Caller-supplied context passed to resolver hooks.
- Returns: `ASTVisitor`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/validation.ts).

### `VariablesAreInputTypesRule`

Validation visitor for variables are input types. It reports matching document violations through the supplied validation context.

```ts
export declare const VariablesAreInputTypesRule: ValidationRule;
```

- `context`: Caller-supplied context passed to resolver hooks.
- Returns: `ASTVisitor`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/validation.ts).

### `NoUndefinedVariablesRule`

Validation visitor for no undefined variables. It reports matching document violations through the supplied validation context.

```ts
export declare const NoUndefinedVariablesRule: ValidationRule;
```

- `context`: Caller-supplied context passed to resolver hooks.
- Returns: `ASTVisitor`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/validation.ts).

### `NoUnusedVariablesRule`

Validation visitor for no unused variables. It reports matching document violations through the supplied validation context.

```ts
export declare const NoUnusedVariablesRule: ValidationRule;
```

- `context`: Caller-supplied context passed to resolver hooks.
- Returns: `ASTVisitor`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/validation.ts).

### `VariablesInAllowedPositionRule`

Validation visitor for variables in allowed position. It reports matching document violations through the supplied validation context.

```ts
export declare const VariablesInAllowedPositionRule: ValidationRule;
```

- `context`: Caller-supplied context passed to resolver hooks.
- Returns: `ASTVisitor`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/validation.ts).

### `specifiedRules`

Ordered standard validation-rule list, including MaxIntrospectionDepthRule.

```ts
export declare const specifiedRules: readonly ValidationRule[];
```

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`, `@gqqql/graphql-js/validation/validate`, `@gqqql/graphql-js/validation/validate.js`. [Source](src/validation.ts).

### `NoSchemaIntrospectionCustomRule`

Validation visitor for no schema introspection custom. It reports matching document violations through the supplied validation context.

```ts
export declare const NoSchemaIntrospectionCustomRule: ValidationRule;
```

- `context`: Caller-supplied context passed to resolver hooks.
- Returns: `ASTVisitor`.

Import from `@gqqql/graphql-js`, `@gqqql/graphql-js/index`, `@gqqql/graphql-js/index.js`. [Source](src/validation.ts).

### `class Parser`

Public parser extension surface over a lexer. Methods parse individual grammar productions; token consumption enforces configured ceilings.

```ts
export declare class Parser {
    protected _options: Omit<ParseOptions, 'lexer'>;
    protected _lexer: LexerInterface;
    protected _tokenCounter: number;
    constructor(source: string | Source, { lexer, ...options }?: ParseOptions);
    get tokenCount(): number;
    parseDocument(): DocumentNode;
    parseDefinition(): DefinitionNode;
    parseOperationDefinition(): OperationDefinitionNode;
    parseOperationType(): OperationTypeNode;
    parseName(): NameNode;
    parseVariableDefinitions(): VariableDefinitionNode[] | undefined;
    parseVariableDefinition(): VariableDefinitionNode;
    parseVariable(): VariableNode;
    parseSelectionSet(): SelectionSetNode;
    parseSelection(): SelectionNode;
    parseField(): FieldNode;
    parseArguments(isConst: true): ConstArgumentNode[] | undefined;
    parseArguments(isConst?: boolean): ArgumentNode[] | undefined;
    parseArgument(isConst: true): ConstArgumentNode;
    parseArgument(isConst?: boolean): ArgumentNode;
    parseConstArgument(): ConstArgumentNode;
    parseFragmentArguments(): FragmentArgumentNode[] | undefined;
    parseFragmentArgument(): FragmentArgumentNode;
    parseFragment(): FragmentSpreadNode | InlineFragmentNode;
    parseFragmentDefinition(): FragmentDefinitionNode;
    parseFragmentName(): NameNode;
    parseValueLiteral(isConst: true): ConstValueNode;
    parseValueLiteral(isConst: boolean): ValueNode;
    parseConstValueLiteral(): ConstValueNode;
    parseStringLiteral(): StringValueNode;
    parseDirectives(isConst: true): ConstDirectiveNode[] | undefined;
    parseDirectives(isConst?: boolean): DirectiveNode[] | undefined;
    parseConstDirectives(): ConstDirectiveNode[] | undefined;
    parseDirective(isConst: true): ConstDirectiveNode;
    parseDirective(isConst: boolean): DirectiveNode;
    parseNamedType(): NamedTypeNode;
    parseTypeReference(): TypeNode;
    peekDescription(): boolean;
    parseDescription(): StringValueNode | undefined;
    node<T extends {
        loc?: Location | undefined;
    }>(_startToken: Token, node: T): T;
    peek(kind: TokenKind): boolean;
    expectToken(kind: TokenKind): Token;
    expectOptionalToken(kind: TokenKind): boolean;
    private peekKeyword;
    expectKeyword(value: string): void;
    expectOptionalKeyword(value: string): boolean;
    unexpected(atToken?: Token | null): import("..").GraphQLError;
    any<T>(openKind: TokenKind, read: () => T, closeKind: TokenKind): T[];
    optionalMany<T>(openKind: TokenKind, read: () => T, closeKind: TokenKind): T[] | undefined;
    many<T>(openKind: TokenKind, read: () => T, closeKind: TokenKind): T[];
    delimitedMany<T>(delimiter: TokenKind, read: () => T): T[];
    advanceLexer(): void;
    private readTypeSystemDefinition;
    private skipBody;
}
```

- Constructor `source`: GraphQL source, source wrapper, or resolver parent as indicated by its type.
- Constructor `{ lexer, ...options }`: Configuration input shown in the constructor signature.
- `tokenCount`: Number of significant tokens consumed by parsing.
- `parseDocument`: Parses document.
- `parseDefinition`: Parses definition.
- `parseOperationDefinition`: Parses operation definition.
- `parseOperationType`: Parses operation type.
- `parseName`: Parses name.
- `parseVariableDefinitions`: Parses variable definitions.
- `parseVariableDefinition`: Parses variable definition.
- `parseVariable`: Parses variable.
- `parseSelectionSet`: Parses selection set.
- `parseSelection`: Parses selection.
- `parseField`: Parses field.
- `parseArguments`: Parses arguments.
- `parseArguments`: Parses arguments.
- `parseArgument`: Parses argument.
- `parseArgument`: Parses argument.
- `parseConstArgument`: Parses const argument.
- `parseFragmentArguments`: Parses fragment arguments.
- `parseFragmentArgument`: Parses fragment argument.
- `parseFragment`: Parses fragment.
- `parseFragmentDefinition`: Parses fragment definition.
- `parseFragmentName`: Parses fragment name.
- `parseValueLiteral`: Parses value literal.
- `parseValueLiteral`: Parses value literal.
- `parseConstValueLiteral`: Parses const value literal.
- `parseStringLiteral`: Parses string literal.
- `parseDirectives`: Parses directives.
- `parseDirectives`: Parses directives.
- `parseConstDirectives`: Parses const directives.
- `parseDirective`: Parses directive.
- `parseDirective`: Parses directive.
- `parseNamedType`: Parses named type.
- `parseTypeReference`: Parses type reference.
- `peekDescription`: Checks whether the current token starts a description.
- `parseDescription`: Parses description.
- `node`: Builds a public AST node with the parser’s configured node shape.
- `peek`: Checks the current token kind without consuming it.
- `expectToken`: Consumes the expected token or throws a syntax error.
- `expectOptionalToken`: Consumes a matching token and reports whether it matched.
- `expectKeyword`: Consumes the expected name keyword or throws.
- `expectOptionalKeyword`: Consumes a matching name keyword and reports whether it matched.
- `unexpected`: Constructs a syntax error for an unexpected token.
- `any`: Parses zero or more values between opening and closing delimiters.
- `optionalMany`: Parses a delimited nonempty group when its opening delimiter is present.
- `many`: Parses one or more values between opening and closing delimiters.
- `delimitedMany`: Parses values separated by the supplied delimiter.
- `advanceLexer`: Consumes one token and checks the configured token ceiling.

Import from `@gqqql/graphql-js/language/parser`, `@gqqql/graphql-js/language/parser.js`. [Source](src/language/parser.ts).

### `isPunctuatorTokenKind(kind: TokenKind) => boolean`

Tests whether a token kind is a GraphQL punctuator.

```ts
export declare function isPunctuatorTokenKind(kind: TokenKind): boolean;
```

- `kind`: AST/token kind to inspect.
- Returns: `boolean`.

Import from `@gqqql/graphql-js/language/lexer`, `@gqqql/graphql-js/language/lexer.js`. [Source](src/language/lexer.ts).

### `createToken(lexer: LexerInterface, kind: TokenKind, start: number, end: number, value?: string) => Token`

Constructs a token using the lexer source and location state.

```ts
export declare function createToken(lexer: LexerInterface, kind: TokenKind, start: number, end: number, value?: string): Token;
```

- `lexer`: Lexer state carrying the source and current location.
- `kind`: AST/token kind to inspect.
- `start`: Inclusive token start offset.
- `end`: Exclusive token end offset.
- `value`: Value to inspect or convert.
- Returns: `Token`.

Import from `@gqqql/graphql-js/language/lexer`, `@gqqql/graphql-js/language/lexer.js`. [Source](src/language/lexer.ts).

### `printCodePointAt(lexer: LexerInterface, location: number) => string`

Formats the code point at a source offset for lexer diagnostics.

```ts
export declare function printCodePointAt(lexer: LexerInterface, location: number): string;
```

- `lexer`: Lexer state carrying the source and current location.
- `location`: Source location or offset as indicated by its type.
- Returns: `string`.

Import from `@gqqql/graphql-js/language/lexer`, `@gqqql/graphql-js/language/lexer.js`. [Source](src/language/lexer.ts).

### `readName(lexer: LexerInterface, start: number) => Token`

Reads a GraphQL name token starting at the supplied source offset.

```ts
export declare function readName(lexer: LexerInterface, start: number): Token;
```

- `lexer`: Lexer state carrying the source and current location.
- `start`: Inclusive token start offset.
- Returns: `Token`.

Import from `@gqqql/graphql-js/language/lexer`, `@gqqql/graphql-js/language/lexer.js`. [Source](src/language/lexer.ts).

### `isObjectLike(value: unknown) => value is Record<PropertyKey, unknown>`

Returns true for a non-null object; functions are excluded.

```ts
export declare function isObjectLike(value: unknown): value is Record<PropertyKey, unknown>;
```

- `value`: Value to inspect or convert.
- Returns: `value is Record<PropertyKey, unknown>`.

Import from `@gqqql/graphql-js/jsutils/isObjectLike`, `@gqqql/graphql-js/jsutils/isObjectLike.js`. [Source](src/compat/isObjectLike.ts).
