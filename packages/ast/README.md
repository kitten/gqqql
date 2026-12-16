# @gqqql/ast

`@gqqql/ast` defines the native abstract syntax tree (AST) for [GraphQL operations](https://spec.graphql.org/September2026/#sec-Language) and [schema definitions](https://spec.graphql.org/September2026/#sec-Type-System).

## Implementation

A query inspector can read the same records the parser passes to validation
and execution. Each node has a numeric `kind` that narrows its TypeScript type.
Names are strings, so reading a field name takes one property lookup.
You can also construct nodes directly without loading a parser.

The tree preserves child order and the spelling of numbers. It omits comments
and source positions. [LLP 0003](https://github.com/kitten/gqqql/blob/main/llp/0003-package-architecture.explainer.md#ast-shape)
explains the representation.

## Quick start

```sh
pnpm add @gqqql/ast @gqqql/query-parser
```

In an ESM project on Node.js 24, save the example as `example.ts` and run
`pnpm exec node example.ts`.

Which keys will appear in `data`? For each field selected directly on the
query, use its alias if it has one.

```ts
import { Kind } from '@gqqql/ast';
import { parse } from '@gqqql/query-parser';

const document = parse('query Home { me: viewer { id } unreadCount }');

for (const definition of document.definitions) {
  if (definition.kind !== Kind.Operation) continue;
  for (const selection of definition.selectionSet.selections) {
    if (selection.kind === Kind.Field) {
      console.log(selection.alias ?? selection.name);
    }
  }
}
```

```text
me
unreadCount
```

If you're [building from source](https://github.com/kitten/gqqql/blob/main/README.md#building-from-source),
use `verification/example.ts` and run
`pnpm exec node verification/example.ts` from the repository root.

## Behavior

### Shared nodes

Two occurrences of `true`, `false` or `null` can refer to the same object.
To distinguish them, use the path from the document root. Nodes and their
arrays are readonly. For edits, [`fold`](https://github.com/kitten/gqqql/blob/main/packages/visitor/README.md)
returns a tree that shares unchanged branches with the original.

### Missing values

An absent child is `null`. A child list with no entries is `[]`.
A GraphQL `null` literal is a node with `kind: Kind.Null`. For example,
`$n: Int` has no default, while `$n: Int = null` has a default node.

## API Reference

The [node declarations](https://github.com/kitten/gqqql/blob/main/packages/ast/src/index.ts)
give the full readonly field types. The parsers return a `Document` for
operations and a `SchemaDocument` for schema definition language (SDL).

### `Kind`

The [`Kind` object](https://github.com/kitten/gqqql/blob/main/packages/ast/src/kind.ts)
maps node names to numeric tags. Its type alias
`Kind = (typeof Kind)[keyof typeof Kind]` is the union of those tags.

### `const EMPTY: readonly never[]`

A shared empty array you can use for any readonly child list.

### `type Node`

The union of all native nodes. Use it for a function that accepts any
subtree, including a standalone value, type reference or schema coordinate.

### `isExecutableDefinition(node: Node): node is ExecutableDefinition`

Narrows a definition to an operation or named fragment by its tag. Both
guards expect an existing node and check only `kind`.

### `isSelection(node: Node): node is Selection`

Matches fields, fragment spreads and inline fragments. The enclosing
`SelectionSet` has its own tag.

### `interface Document<Definition extends ExecutableDefinition | TypeSystemDefinition = ExecutableDefinition>`

`definitions` holds the top-level nodes in source order. Its default element
type covers executable documents. A mixed tree can also include SDL nodes.

### `type ExecutableDefinition = Operation | Fragment`

A fragment definition appears alongside the operations that use it.
The spread inside a selection set refers to that fragment by name.

### `interface Operation`

An anonymous operation has `name: null`. The shorthand `{ viewer { id } }`
still has `operation: 'query'`. Its root selections are in `selectionSet`.

### `type OperationKind = 'query' | 'mutation' | 'subscription'`

The same strings identify the operation in an executable document and its
root type mapping in SDL.

### `interface VariableDefinition`

In `$limit: Int = 10`, `name` is `'limit'`, `type` points to `Int` and
`defaultValue` holds the integer literal. Directives here take constants.

### `interface Fragment`

`typeCondition` is the name after `on`. With fragment arguments enabled,
`variables` holds the parameter declarations.

### `interface SelectionSet`

`selections` keeps the entries between braces in source order. Repeated
fields remain separate until execution groups them.

### `type Selection = Field | FragmentSpread | InlineFragment`

A spread points elsewhere in the document. Fields and inline fragments can
carry their own nested selections.

### `interface Field`

In `me: viewer`, `name` is `'viewer'` and `alias` is `'me'`.

```ts
import type { Argument, Directive, Kind, SelectionSet } from '@gqqql/ast';

interface Field {
  readonly kind: typeof Kind.Field;
  readonly name: string;
  readonly alias: string | null;
  readonly arguments: readonly Argument[];
  readonly directives: readonly Directive[];
  readonly selectionSet: SelectionSet | null;
}
```

### `interface FragmentSpread`

For `...Profile`, `name` is `'Profile'`. A spread can supply `arguments`
when the fragment arguments feature is enabled.

### `interface InlineFragment`

`typeCondition` is `null` in a fragment such as `... @include(if: $show) { id }`.
The fragment still has its own selection set.

### `interface Argument<T extends Value = Value>`

A name and a value of type `T`. Use `Argument<ConstValue>` where variables
aren't allowed.

### `interface Directive<T extends Value = Value>`

An application of a directive. The name omits the leading `@`, and the
arguments have type `readonly Argument<T>[]`.

### `type Value = LeafValue | Variable | ListValue | ObjectValue`

An input expression can contain variables anywhere in a list or object.

### `type ConstValue = LeafValue | ListValue<ConstValue> | ObjectValue<ConstValue>`

Use this type for defaults. It excludes variables at every depth.

### `type LeafValue`

Integers and floats retain their source text, so `1e3` survives parsing
without rounding or normalization. The `value` property is a boolean for
`Kind.Boolean`, a name for `Kind.Enum` and absent for `Kind.Null`.

### `interface StringValue`

`value` contains the decoded text. `block` tells you whether the source
used triple quotes.

### `interface Variable`

The reference `$id` has `name: 'id'`. Its type belongs to the declaration.

### `interface ListValue<T = Value>`

`items` holds the elements in order. A list literal uses `Kind.List`.

### `interface ObjectValue<T = Value>`

`fields` is a list, so duplicate input names remain visible to validation.

### `interface ObjectField<T = Value>`

A single entry in an input object. For `{ limit: 5 }`, the field has
`name: 'limit'` and an integer node as its value.

### `type TypeRef = NamedType | ListType | NonNullType`

Read wrappers from the outside in. For `[ID!]!`, the outer node is
`NonNullType`, followed by a list, another non-null wrapper and `ID`.

### `interface NamedType`

`name` is the lookup key for the underlying type in a schema.

### `interface ListType`

`type` points to the element type, which can itself be a list.

### `interface NonNullType`

`type` can be a named type or a list. The union excludes consecutive
non-null wrappers.

### `type SchemaCoordinate`

The tag determines which parts of a [coordinate](https://spec.graphql.org/September2026/#sec-Schema-Coordinates)
you can read.

| Coordinate | Kind | Properties besides `kind` |
| --- | --- | --- |
| `Query` | `TypeCoordinate` | `name` |
| `Query.user` | `MemberCoordinate` | `type`, `member` |
| `Query.user(id:)` | `ArgumentCoordinate` | `type`, `member`, `argument` |
| `@skip` | `DirectiveCoordinate` | `name` |
| `@skip(if:)` | `DirectiveArgumentCoordinate` | `name`, `argument` |

### `interface SchemaDocument`

`definitions` preserves the order of declarations and extensions, even
when several entries refer to the same type.

### `type TypeSystemDefinition`

A schema, type or directive declaration. The same node shapes represent
extensions, with `extension: true`.

### `interface SchemaDefinition`

An explicit `schema` declaration or extension. Its `operations` array
contains the root mappings.

### `interface RootOperation`

For `query: Storefront`, `operation` is `'query'` and `type` is the string
`'Storefront'`.

### `interface ScalarType`

A scalar declaration carries its description and directives, including
any `@specifiedBy` application. Coercion functions live outside the tree.

### `interface ObjectType`

`interfaces` contains the names after `implements`. Each entry in `fields`
is a `FieldDefinition`.

### `interface InterfaceType`

An interface can implement other interfaces. Their names appear in
`interfaces`, separate from the interface's own fields.

### `interface FieldDefinition`

`arguments` holds the input declarations, and `type` describes the return
type. A field selection in a query uses `Field` instead.

### `interface UnionType`

`members` lists type names in declaration order. Resolving them requires
a schema.

### `interface EnumType`

The entries in `values` have their own descriptions and directives.

### `interface EnumValueDefinition`

For `RED @deprecated`, the name is `'RED'` and the directive belongs to
that value alone.

### `interface InputObjectType`

`fields` contains input declarations, each of which can have a default.

### `interface InputValueDefinition`

The same shape describes an input field, a field argument and a directive
argument. Each `defaultValue` is a constant or `null` when absent.

### `interface DirectiveDefinition`

`repeatable` records the optional keyword. The `locations` array contains
names such as `FIELD` and `QUERY`.

### `interface FeatureSettings`

Pass these optional booleans as `features` to `createGraphQL` or
`createBuilder`. [LLP 0017](https://github.com/kitten/gqqql/blob/main/llp/0017-feature-profiles.guide.md#control-surface)
describes which phases each option affects.

| Setting | Purpose | Default |
| --- | --- | --- |
| `oneOf` | Support input objects marked `@oneOf` | `true` |
| `fragmentArguments` | Allow parameters on fragments and arguments on spreads | `false` |
| `incrementalDelivery` | Enable staged results with `@defer` and `@stream` | `false` |
