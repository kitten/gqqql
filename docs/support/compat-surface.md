# graphql-js compatibility surface (shim only)

Snapshot taken 2026-11-27. Scope: what the `graphql-js` shim package must export
so that libraries expecting `graphql` keep working. This file is the only place
gqqql uses graphql-js as input; it says nothing about how gqqql works
internally (see [requirements.md](../../llp/0000-boundaries.explainer.md#sources-of-correctness)).

Decided 2026-11-27: the shim need not export everything listed here. It
provides the exports of graphql-yoga (with envelop) and apollo-server first;
other consumers' exports are added when those consumers are tried. Names
not implemented are omitted, so imports fail at build time (LLP 0011). The
full list stays as the map of what each consumer would need.

## Method

Static scan of named `import { … } from 'graphql'` / `'graphql/…'` and
`const { … } = require('graphql')` in non-test source of each consumer
(shallow clones, default branch, commit and date below). Excluded:
`node_modules`, `dist`, `test(s)`, `__tests__`, `examples`, `website`,
`benchmark`, `*.test.*`, `*.spec.*`. Counts are import sites, not call sites.
"Kind" is how graphql 17.1.0 (`graphql/graphql-js@32e9bf1`, `src/index.ts`)
exports the name: a runtime `value` or a TypeScript-only `type`.

Limits (`UNVERIFIED` beyond this): namespace imports (`import * as graphql`) and
`require('graphql').x` property access are not counted (mercurius uses these, so
its row undercounts); re-exports and dynamic imports are not traced; plugins in
envelop are counted together with yoga.

| Consumer | Path scanned | Commit |
|---|---|---|
| graphql-yoga + envelop | `graphql-hive/graphql-yoga/packages` | d450b6e (2026-11-24) |
| graphql-tools | `ardatan/graphql-tools/packages` | feb5c4b (2026-11-25) |
| apollo-server | `apollographql/apollo-server/packages` | 89486b2 (2026-11-20) |
| graphql-ws | `enisdenjo/graphql-ws/src` | 98b3e23 (2026-11-17) |
| graphql-http | `graphql/graphql-http/src` | 2c70d95 (2026-09-28) |
| mercurius | `mercurius-js/mercurius/lib` | 757b24d (2026-11-27) |
| urql core / exchanges | `urql-graphql/urql/packages`, `/exchanges` | 70626db (2026-11-20) |
| graphql-jit | `zalando-incubator/graphql-jit/src` | 87963a6 (2026-11-20) |
| graphql-breadth | `gmac/graphql-breadth-js/src` | 5e6dd02 (2026-06-29) |

195 distinct names: 97 runtime values, 95 types, 3 not in the 17.1.0 root
index (`Parser` via the deep import `graphql/language/parser`,
`SubscriptionArgs` from graphql 16, and `GraphQLHTTPErrorExtensions`, which
yoga declares by module augmentation of `graphql`).

## Deep imports seen

- `graphql/language/parser` and `graphql/language/parser.js` (`Parser` class, `ParseOptions`): envelop `fragment-arguments` plugin, which subclasses the parser.
- `graphql/language/lexer.js` (`Lexer` type): same plugin.
- `graphql/language/visitor`: graphql-tools.

graphql-web-lite keeps graphql's folder layout (`language/`, `execution/`,
`type/`, `utilities/`, `validation/`, `error/`, `subscription/`) so deep
imports resolve; the shim should do the same
([references/graphql-web-lite.md](references/graphql-web-lite.md)).

## Table

Ordered by number of consumers, then name.

| Export | Kind in graphql 17.1.0 root index | Consumers (import sites) |
|---|---|---|
| `GraphQLSchema` | value | apollo-server (11), graphql-breadth (3), graphql-http (1), graphql-jit (10), graphql-tools (44), graphql-ws (1), mercurius (1), urql (1), urql-exchanges (2), yoga+envelop (15) |
| `parse` | value | apollo-server (1), graphql-breadth (1), graphql-http (1), graphql-jit (6), graphql-tools (14), graphql-ws (1), mercurius (2), urql (1), yoga+envelop (3) |
| `GraphQLError` | value | apollo-server (16), graphql-breadth (2), graphql-http (1), graphql-jit (9), graphql-tools (10), graphql-ws (2), mercurius (1), yoga+envelop (38) |
| `DocumentNode` | type | apollo-server (7), graphql-breadth (1), graphql-http (1), graphql-jit (3), graphql-tools (37), urql (1), yoga+envelop (21) |
| `Kind` | value | apollo-server (2), graphql-breadth (3), graphql-jit (5), graphql-tools (39), mercurius (1), urql-exchanges (4), yoga+envelop (10) |
| `execute` | value | apollo-server (1), graphql-http (1), graphql-jit (2), graphql-ws (1), urql (1), urql-exchanges (1), yoga+envelop (1) |
| `getOperationAST` | value | apollo-server (2), graphql-breadth (1), graphql-http (1), graphql-tools (2), graphql-ws (1), mercurius (2), yoga+envelop (10) |
| `FieldNode` | type | apollo-server (1), graphql-breadth (4), graphql-jit (7), graphql-tools (6), urql-exchanges (1), yoga+envelop (5) |
| `GraphQLFieldResolver` | type | apollo-server (3), graphql-breadth (1), graphql-jit (1), graphql-tools (5), urql-exchanges (1), yoga+envelop (3) |
| `GraphQLObjectType` | value | apollo-server (3), graphql-breadth (6), graphql-jit (8), graphql-tools (20), urql-exchanges (1), yoga+envelop (3) |
| `print` | value | apollo-server (1), graphql-breadth (1), graphql-jit (2), graphql-tools (10), mercurius (1), yoga+envelop (10) |
| `validate` | value | apollo-server (2), graphql-breadth (1), graphql-http (1), graphql-tools (1), graphql-ws (1), yoga+envelop (2) |
| `ASTNode` | type | graphql-breadth (1), graphql-jit (3), graphql-tools (11), urql-exchanges (1), yoga+envelop (1) |
| `DirectiveNode` | type | apollo-server (1), graphql-breadth (1), graphql-jit (2), graphql-tools (7), yoga+envelop (3) |
| `ExecutionArgs` | type | apollo-server (4), graphql-http (1), graphql-ws (1), urql-exchanges (1), yoga+envelop (9) |
| `FragmentDefinitionNode` | type | graphql-breadth (2), graphql-jit (2), graphql-tools (8), urql-exchanges (2), yoga+envelop (4) |
| `GraphQLField` | type | apollo-server (2), graphql-breadth (2), graphql-jit (2), graphql-tools (6), yoga+envelop (4) |
| `GraphQLNonNull` | value | apollo-server (1), graphql-breadth (1), graphql-jit (4), graphql-tools (6), yoga+envelop (2) |
| `GraphQLOutputType` | type | graphql-breadth (5), graphql-jit (2), graphql-tools (5), urql-exchanges (1), yoga+envelop (2) |
| `GraphQLResolveInfo` | type | apollo-server (3), graphql-breadth (1), graphql-jit (2), graphql-tools (1), yoga+envelop (3) |
| `InlineFragmentNode` | type | graphql-breadth (2), graphql-jit (1), graphql-tools (4), urql-exchanges (1), yoga+envelop (2) |
| `OperationDefinitionNode` | type | apollo-server (2), graphql-breadth (1), graphql-jit (4), graphql-tools (7), yoga+envelop (5) |
| `buildSchema` | value | apollo-server (1), graphql-jit (1), graphql-tools (3), urql (1), urql-exchanges (1) |
| `isAbstractType` | value | graphql-breadth (5), graphql-jit (5), graphql-tools (4), urql-exchanges (2), yoga+envelop (2) |
| `isNonNullType` | value | apollo-server (1), graphql-breadth (5), graphql-jit (7), graphql-tools (8), yoga+envelop (2) |
| `isObjectType` | value | apollo-server (2), graphql-breadth (3), graphql-jit (4), graphql-tools (15), yoga+envelop (5) |
| `isScalarType` | value | apollo-server (1), graphql-breadth (1), graphql-jit (3), graphql-tools (10), yoga+envelop (1) |
| `ArgumentNode` | type | graphql-jit (1), graphql-tools (7), urql-exchanges (1), yoga+envelop (1) |
| `ExecutionResult` | type | apollo-server (5), graphql-http (4), graphql-jit (2), yoga+envelop (19) |
| `FragmentSpreadNode` | type | graphql-breadth (2), graphql-tools (3), urql-exchanges (2), yoga+envelop (1) |
| `GraphQLFormattedError` | type | apollo-server (7), graphql-jit (1), graphql-tools (1), graphql-ws (3) |
| `GraphQLInt` | value | apollo-server (1), graphql-jit (5), graphql-tools (1), yoga+envelop (1) |
| `GraphQLInterfaceType` | value | graphql-jit (1), graphql-tools (11), urql-exchanges (1), yoga+envelop (1) |
| `GraphQLList` | value | graphql-breadth (1), graphql-jit (6), graphql-tools (6), yoga+envelop (1) |
| `GraphQLNamedType` | type | graphql-breadth (1), graphql-jit (1), graphql-tools (10), yoga+envelop (1) |
| `GraphQLScalarType` | value | apollo-server (2), graphql-jit (3), graphql-tools (10), urql-exchanges (1) |
| `GraphQLType` | type | graphql-breadth (1), graphql-jit (3), graphql-tools (8), yoga+envelop (4) |
| `OperationTypeNode` | value | graphql-http (1), graphql-tools (6), graphql-ws (1), yoga+envelop (2) |
| `SelectionNode` | type | graphql-breadth (3), graphql-jit (2), graphql-tools (5), urql-exchanges (2) |
| `ValueNode` | type | graphql-breadth (1), graphql-jit (1), graphql-tools (7), yoga+envelop (2) |
| `getNamedType` | value | apollo-server (2), graphql-jit (1), graphql-tools (6), yoga+envelop (5) |
| `getVariableValues` | value | graphql-breadth (1), graphql-jit (1), graphql-tools (1), yoga+envelop (1) |
| `isCompositeType` | value | apollo-server (1), graphql-breadth (1), graphql-jit (1), graphql-tools (2) |
| `isInterfaceType` | value | apollo-server (1), graphql-breadth (1), graphql-tools (10), yoga+envelop (3) |
| `isLeafType` | value | graphql-breadth (2), graphql-jit (2), graphql-tools (5), yoga+envelop (1) |
| `isListType` | value | graphql-breadth (4), graphql-jit (7), graphql-tools (10), yoga+envelop (6) |
| `isUnionType` | value | graphql-breadth (1), graphql-jit (1), graphql-tools (10), yoga+envelop (3) |
| `specifiedRules` | value | apollo-server (1), graphql-http (1), graphql-tools (1), yoga+envelop (1) |
| `subscribe` | value | apollo-server (1), graphql-ws (1), mercurius (1), urql-exchanges (1) |
| `versionInfo` | value | graphql-jit (1), graphql-tools (3), graphql-ws (1), mercurius (1) |
| `ASTVisitor` | type | apollo-server (1), graphql-tools (2), yoga+envelop (6) |
| `GraphQLAbstractType` | type | graphql-breadth (5), graphql-jit (1), graphql-tools (1) |
| `GraphQLArgument` | type | graphql-breadth (1), graphql-jit (1), graphql-tools (4) |
| `GraphQLCompositeType` | type | apollo-server (2), graphql-breadth (2), graphql-jit (1) |
| `GraphQLDirective` | value | graphql-jit (1), graphql-tools (9), yoga+envelop (3) |
| `GraphQLInputObjectType` | value | graphql-jit (2), graphql-tools (10), yoga+envelop (1) |
| `GraphQLInputType` | type | graphql-jit (4), graphql-tools (8), yoga+envelop (1) |
| `GraphQLLeafType` | type | graphql-breadth (1), graphql-jit (1), graphql-tools (1) |
| `GraphQLString` | value | apollo-server (2), graphql-jit (5), graphql-tools (3) |
| `GraphQLTypeResolver` | type | graphql-jit (1), graphql-tools (3), urql-exchanges (1) |
| `IntrospectionQuery` | type | graphql-tools (2), urql (2), urql-exchanges (1) |
| `Location` | value | graphql-jit (1), graphql-tools (1), yoga+envelop (1) |
| `ParseOptions` | type | apollo-server (2), graphql-tools (3), yoga+envelop (2) |
| `SchemaMetaFieldDef` | value | graphql-breadth (1), graphql-jit (1), graphql-tools (2) |
| `SelectionSetNode` | type | graphql-jit (2), graphql-tools (6), yoga+envelop (2) |
| `TypeMetaFieldDef` | value | graphql-breadth (1), graphql-jit (1), graphql-tools (2) |
| `TypeNameMetaFieldDef` | value | graphql-breadth (1), graphql-jit (2), graphql-tools (2) |
| `ValidationContext` | value | apollo-server (4), graphql-tools (1), yoga+envelop (7) |
| `ValidationRule` | type | apollo-server (4), graphql-http (1), yoga+envelop (4) |
| `defaultFieldResolver` | value | apollo-server (1), graphql-tools (3), yoga+envelop (2) |
| `getArgumentValues` | value | graphql-breadth (1), graphql-tools (3), yoga+envelop (3) |
| `getIntrospectionQuery` | value | apollo-server (1), graphql-jit (1), urql (1) |
| `isEnumType` | value | graphql-breadth (1), graphql-jit (3), graphql-tools (10) |
| `isInputObjectType` | value | graphql-breadth (1), graphql-jit (3), graphql-tools (10) |
| `isWrappingType` | value | graphql-breadth (1), urql-exchanges (1), yoga+envelop (1) |
| `responsePathAsArray` | value | apollo-server (1), graphql-jit (1), yoga+envelop (2) |
| `typeFromAST` | value | graphql-jit (2), graphql-tools (1), yoga+envelop (1) |
| `valueFromASTUntyped` | value | graphql-jit (1), graphql-tools (4), urql-exchanges (1) |
| `BREAK` | value | apollo-server (1), yoga+envelop (2) |
| `DefinitionNode` | type | graphql-tools (12), urql-exchanges (1) |
| `FormattedExecutionResult` | type | apollo-server (6), graphql-ws (1) |
| `GraphQLBoolean` | value | graphql-jit (4), graphql-tools (1) |
| `GraphQLEnumType` | value | graphql-jit (3), graphql-tools (10) |
| `GraphQLErrorExtensions` | type | apollo-server (1), yoga+envelop (1) |
| `GraphQLErrorOptions` | type | apollo-server (1), yoga+envelop (1) |
| `GraphQLFieldMap` | type | graphql-tools (1), urql-exchanges (1) |
| `GraphQLIncludeDirective` | value | graphql-jit (1), graphql-tools (1) |
| `GraphQLInputField` | type | graphql-breadth (1), graphql-tools (3) |
| `GraphQLIsTypeOfFn` | type | graphql-jit (1), graphql-tools (1) |
| `GraphQLScalarSerializer` | type | graphql-jit (1), graphql-tools (1) |
| `GraphQLSkipDirective` | value | graphql-jit (1), graphql-tools (1) |
| `NameNode` | type | graphql-tools (5), urql-exchanges (1) |
| `ObjectFieldNode` | type | graphql-tools (2), yoga+envelop (1) |
| `ResponsePath` | type | apollo-server (1), yoga+envelop (2) |
| `Source` | value | graphql-tools (5), yoga+envelop (3) |
| `TokenKind` | value | graphql-tools (1), yoga+envelop (1) |
| `TypeNode` | type | graphql-jit (1), graphql-tools (7) |
| `VariableDefinitionNode` | type | graphql-jit (1), graphql-tools (3) |
| `assertValidSchema` | value | apollo-server (1), graphql-tools (1) |
| `buildClientSchema` | value | graphql-tools (2), urql-exchanges (1) |
| `doTypesOverlap` | value | graphql-jit (1), graphql-tools (1) |
| `isIntrospectionType` | value | graphql-tools (1), yoga+envelop (3) |
| `isSpecifiedScalarType` | value | graphql-jit (1), graphql-tools (5) |
| `locatedError` | value | graphql-jit (1), graphql-tools (1) |
| `printSchema` | value | apollo-server (4), yoga+envelop (2) |
| `visit` | value | graphql-tools (8), yoga+envelop (6) |
| `BuildSchemaOptions` | type | graphql-tools (4) |
| `ConstValueNode` | type | graphql-jit (2) |
| `DirectiveDefinitionNode` | type | graphql-tools (14) |
| `DirectiveLocation` | value | graphql-tools (1) |
| `EnumTypeDefinitionNode` | type | graphql-tools (5) |
| `EnumTypeExtensionNode` | type | graphql-tools (3) |
| `EnumValueDefinitionNode` | type | graphql-tools (3) |
| `FieldDefinitionNode` | type | graphql-tools (6) |
| `GraphQLArgumentConfig` | type | graphql-tools (1) |
| `GraphQLDeferDirective` | value | mercurius (1) |
| `GraphQLDeprecatedDirective` | value | graphql-tools (1) |
| `GraphQLEnumValue` | type | graphql-tools (2) |
| `GraphQLEnumValueConfig` | type | graphql-tools (1) |
| `GraphQLFieldConfig` | type | graphql-tools (5) |
| `GraphQLFieldConfigArgumentMap` | type | graphql-tools (1) |
| `GraphQLFieldConfigMap` | type | graphql-tools (2) |
| `GraphQLFloat` | value | graphql-jit (1) |
| `GraphQLHTTPErrorExtensions` | absent from 17 root index | yoga+envelop (1) |
| `GraphQLID` | value | graphql-jit (4) |
| `GraphQLInputFieldConfig` | type | graphql-tools (2) |
| `GraphQLInputFieldConfigMap` | type | graphql-tools (1) |
| `GraphQLInputObjectTypeConfig` | type | graphql-tools (1) |
| `GraphQLInterfaceTypeConfig` | type | graphql-tools (1) |
| `GraphQLNamedOutputType` | type | yoga+envelop (1) |
| `GraphQLObjectTypeConfig` | type | graphql-tools (1) |
| `GraphQLScalarLiteralParser` | type | graphql-tools (1) |
| `GraphQLScalarTypeConfig` | type | graphql-tools (1) |
| `GraphQLScalarValueParser` | type | graphql-tools (1) |
| `GraphQLUnionType` | value | graphql-tools (9) |
| `GraphQLWrappingType` | type | urql-exchanges (1) |
| `InputObjectTypeDefinitionNode` | type | graphql-tools (6) |
| `InputObjectTypeExtensionNode` | type | graphql-tools (4) |
| `InputValueDefinitionNode` | type | graphql-tools (6) |
| `InterfaceTypeDefinitionNode` | type | graphql-tools (5) |
| `InterfaceTypeExtensionNode` | type | graphql-tools (3) |
| `IntrospectionDirective` | type | urql (1) |
| `IntrospectionInputValue` | type | urql (1) |
| `IntrospectionOptions` | type | graphql-tools (1) |
| `IntrospectionType` | type | urql (1) |
| `IntrospectionTypeRef` | type | urql (1) |
| `Lexer` | value | yoga+envelop (1) |
| `ListTypeNode` | type | graphql-tools (3) |
| `ListValueNode` | type | graphql-tools (2) |
| `NamedTypeNode` | type | graphql-tools (6) |
| `NoSchemaIntrospectionCustomRule` | value | yoga+envelop (2) |
| `NonNullTypeNode` | type | graphql-tools (3) |
| `ObjectTypeDefinitionNode` | type | graphql-tools (7) |
| `ObjectTypeExtensionNode` | type | graphql-tools (4) |
| `ObjectValueNode` | type | yoga+envelop (1) |
| `OperationTypeDefinitionNode` | type | graphql-tools (4) |
| `Parser` | absent from 17 root index | yoga+envelop (1) |
| `ScalarTypeDefinitionNode` | type | graphql-tools (5) |
| `ScalarTypeExtensionNode` | type | graphql-tools (3) |
| `SchemaDefinitionNode` | type | graphql-tools (4) |
| `SchemaExtensionNode` | type | graphql-tools (4) |
| `SourceLocation` | type | graphql-jit (2) |
| `StringValueNode` | type | graphql-tools (5) |
| `SubscriptionArgs` | absent from 17 root index | urql-exchanges (1) |
| `Token` | value | yoga+envelop (1) |
| `TypeInfo` | value | yoga+envelop (5) |
| `TypedQueryDocumentNode` | type | apollo-server (1) |
| `UnionTypeDefinitionNode` | type | graphql-tools (5) |
| `UnionTypeExtensionNode` | type | graphql-tools (3) |
| `VariableNode` | type | graphql-jit (2) |
| `astFromValue` | value | graphql-breadth (1) |
| `buildASTSchema` | value | graphql-tools (3) |
| `concatAST` | value | graphql-tools (3) |
| `createSourceEventStream` | value | yoga+envelop (1) |
| `defaultTypeResolver` | value | graphql-tools (1) |
| `getDirectiveValues` | value | graphql-tools (1) |
| `getNullableType` | value | graphql-tools (3) |
| `graphql` | value | graphql-tools (1) |
| `introspectionFromSchema` | value | yoga+envelop (1) |
| `isDefinitionNode` | value | graphql-tools (1) |
| `isDirective` | value | graphql-tools (1) |
| `isExecutableDefinitionNode` | value | graphql-tools (1) |
| `isInputType` | value | graphql-jit (1) |
| `isNamedType` | value | graphql-tools (4) |
| `isSchema` | value | graphql-tools (8) |
| `isSpecifiedDirective` | value | graphql-tools (2) |
| `isTypeSystemDefinitionNode` | value | graphql-tools (1) |
| `legacyExecuteIncrementally` | value | mercurius (1) |
| `lexicographicSortSchema` | value | graphql-tools (1) |
| `specifiedDirectives` | value | graphql-tools (1) |
| `specifiedScalarTypes` | value | graphql-tools (1) |
| `validateSchema` | value | apollo-server (1) |
| `valueFromAST` | value | graphql-tools (1) |
| `visitInParallel` | value | yoga+envelop (1) |
| `visitWithTypeInfo` | value | yoga+envelop (4) |
