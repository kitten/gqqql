# @gqqql/ast

The native GraphQL abstract syntax tree (AST) uses plain records. You can
inspect the nodes a parser returns or build them directly, as in this field
selection.

```sh
pnpm add @gqqql/ast
```

```ts
import { EMPTY, Kind, isSelection, type Field } from '@gqqql/ast';

const field: Field = {
  kind: Kind.Field, name: 'hello', alias: null,
  arguments: EMPTY, directives: EMPTY, selectionSet: null,
};
console.log(isSelection(field)); // true
```

## Implementation

Each node has a numeric `kind`. Names are strings, missing subtrees are
`null`, and child arrays follow source order. Nodes and arrays are readonly.
The tree preserves the spelling of numbers and omits source positions.
See [LLP 0003](https://github.com/kitten/gqqql/blob/main/llp/0003-package-architecture.explainer.md#ast-shape).

The schema definition language (SDL) interfaces below share these private
base types.

```ts
interface Described { readonly description: StringValue | null }
interface WithConstDirectives { readonly directives: readonly Directive<ConstValue>[] }
interface TypeDefinition extends Described, WithConstDirectives {
  readonly name: string;
  readonly extension: boolean;
}
```

## API Reference

[Package entry point](https://github.com/kitten/gqqql/blob/main/packages/ast/src/index.ts)

### `EMPTY`

A shared empty array that fits any readonly AST list.

```ts
declare const EMPTY: readonly never[];
```

### `Kind`

The `Kind` object maps node names to numeric tags. The `Kind` type is the union of those tags.

```ts
declare const Kind: {
    readonly Document: 0;
    readonly Operation: 1;
    readonly Fragment: 2;
    readonly VariableDefinition: 3;
    readonly SelectionSet: 4;
    readonly Field: 5;
    readonly FragmentSpread: 6;
    readonly InlineFragment: 7;
    readonly Argument: 8;
    readonly Directive: 9;
    readonly Variable: 10;
    readonly Int: 11;
    readonly Float: 12;
    readonly String: 13;
    readonly Boolean: 14;
    readonly Null: 15;
    readonly Enum: 16;
    readonly List: 17;
    readonly Object: 18;
    readonly ObjectField: 19;
    readonly NamedType: 20;
    readonly ListType: 21;
    readonly NonNullType: 22;
    readonly TypeCoordinate: 23;
    readonly MemberCoordinate: 24;
    readonly ArgumentCoordinate: 25;
    readonly DirectiveCoordinate: 26;
    readonly DirectiveArgumentCoordinate: 27;
    readonly SchemaDocument: 28;
    readonly Schema: 29;
    readonly RootOperation: 30;
    readonly ScalarType: 31;
    readonly ObjectType: 32;
    readonly InterfaceType: 33;
    readonly UnionType: 34;
    readonly EnumType: 35;
    readonly InputObjectType: 36;
    readonly FieldDefinition: 37;
    readonly InputValueDefinition: 38;
    readonly EnumValueDefinition: 39;
    readonly DirectiveDefinition: 40;
};
type Kind = (typeof Kind)[keyof typeof Kind];
```

### `isExecutableDefinition(node: Node): node is ExecutableDefinition`

Checks whether the node is an operation or a named fragment.

### `isSelection(node: Node): node is Selection`

Checks whether the node is a field, fragment spread or inline fragment.

### `interface Argument`

A named argument. The generic parameter distinguishes ordinary from constant values.

```ts
interface Argument<T extends Value = Value> {
    readonly kind: typeof Kind.Argument;
    readonly name: string;
    readonly value: T;
}
```

### `type ConstValue`

A value with no variable references, even in nested lists and objects.

```ts
type ConstValue = LeafValue | ListValue<ConstValue> | ObjectValue<ConstValue>;
```

### `interface Directive`

A directive invocation and its ordered arguments.

```ts
interface Directive<T extends Value = Value> {
    readonly kind: typeof Kind.Directive;
    readonly name: string;
    readonly arguments: readonly Argument<T>[];
}
```

### `interface DirectiveDefinition`

An SDL directive definition or extension. The `locations` array lists uppercase names such as `FIELD` and `QUERY`.

```ts
interface DirectiveDefinition extends TypeDefinition {
    readonly kind: typeof Kind.DirectiveDefinition;
    readonly arguments: readonly InputValueDefinition[];
    readonly repeatable: boolean;
    readonly locations: readonly string[];
}
```

### `interface Document`

A document contains operations and fragments by default. Its type parameter can also include SDL definitions.

```ts
interface Document<Definition extends ExecutableDefinition | TypeSystemDefinition = ExecutableDefinition> {
    readonly kind: typeof Kind.Document;
    readonly definitions: readonly Definition[];
}
```

### `interface EnumType`

An enum definition or extension with its values in declaration order.

```ts
interface EnumType extends TypeDefinition {
    readonly kind: typeof Kind.EnumType;
    readonly values: readonly EnumValueDefinition[];
}
```

### `interface EnumValueDefinition`

A named enum member with an optional description and directives.

```ts
interface EnumValueDefinition extends Described, WithConstDirectives {
    readonly kind: typeof Kind.EnumValueDefinition;
    readonly name: string;
}
```

### `type ExecutableDefinition`

An operation or named fragment.

```ts
type ExecutableDefinition = Operation | Fragment;
```

### `interface FeatureSettings`

Settings for `createGraphQL` and `createBuilder`. By default, OneOf inputs
are enabled and fragment arguments and incremental delivery are disabled.
See [LLP 0017](https://github.com/kitten/gqqql/blob/main/llp/0017-feature-profiles.guide.md).

```ts
interface FeatureSettings {
    readonly fragmentArguments?: boolean;
    readonly oneOf?: boolean;
    readonly incrementalDelivery?: boolean;
}
```

### `interface Field`

An executable field selection. `alias` and `selectionSet` are `null` when absent.

```ts
interface Field {
    readonly kind: typeof Kind.Field;
    readonly name: string;
    readonly alias: string | null;
    readonly arguments: readonly Argument[];
    readonly directives: readonly Directive[];
    readonly selectionSet: SelectionSet | null;
}
```

### `interface FieldDefinition`

An SDL output field, its argument definitions and output type.

```ts
interface FieldDefinition extends Described, WithConstDirectives {
    readonly kind: typeof Kind.FieldDefinition;
    readonly name: string;
    readonly arguments: readonly InputValueDefinition[];
    readonly type: TypeRef;
}
```

### `interface Fragment`

A named fragment. With fragment arguments enabled, `variables` holds its parameter declarations.

```ts
interface Fragment {
    readonly kind: typeof Kind.Fragment;
    readonly name: string;
    readonly description: StringValue | null;
    readonly variables: readonly VariableDefinition[];
    readonly typeCondition: string;
    readonly directives: readonly Directive[];
    readonly selectionSet: SelectionSet;
}
```

### `interface FragmentSpread`

A spread such as `...UserDetails`. Its `arguments` array holds any values passed to the fragment.

```ts
interface FragmentSpread {
    readonly kind: typeof Kind.FragmentSpread;
    readonly name: string;
    readonly arguments: readonly Argument[];
    readonly directives: readonly Directive[];
}
```

### `interface InlineFragment`

An inline fragment with an optional type condition. An omitted condition appears as `null`.

```ts
interface InlineFragment {
    readonly kind: typeof Kind.InlineFragment;
    readonly typeCondition: string | null;
    readonly directives: readonly Directive[];
    readonly selectionSet: SelectionSet;
}
```

### `interface InputObjectType`

An input object definition or extension.

```ts
interface InputObjectType extends TypeDefinition {
    readonly kind: typeof Kind.InputObjectType;
    readonly fields: readonly InputValueDefinition[];
}
```

### `interface InputValueDefinition`

An SDL argument or input field, its type and optional constant default.

```ts
interface InputValueDefinition extends Described, WithConstDirectives {
    readonly kind: typeof Kind.InputValueDefinition;
    readonly name: string;
    readonly type: TypeRef;
    readonly defaultValue: ConstValue | null;
}
```

### `interface InterfaceType`

An interface definition or extension with parent interfaces and fields.

```ts
interface InterfaceType extends TypeDefinition {
    readonly kind: typeof Kind.InterfaceType;
    readonly interfaces: readonly string[];
    readonly fields: readonly FieldDefinition[];
}
```

### `type LeafValue`

A scalar, enum or null literal. Integers and floats retain their source text. The null literal has no `value` field.

```ts
type LeafValue = StringValue | {
    readonly kind: typeof Kind.Int;
    readonly value: string;
} | {
    readonly kind: typeof Kind.Float;
    readonly value: string;
} | {
    readonly kind: typeof Kind.Boolean;
    readonly value: boolean;
} | {
    readonly kind: typeof Kind.Null;
} | {
    readonly kind: typeof Kind.Enum;
    readonly value: string;
};
```

### `interface ListType`

A list wrapper around another type reference.

```ts
interface ListType {
    readonly kind: typeof Kind.ListType;
    readonly type: TypeRef;
}
```

### `interface ListValue`

An ordered list literal.

```ts
interface ListValue<T = Value> {
    readonly kind: typeof Kind.List;
    readonly items: readonly T[];
}
```

### `interface NamedType`

A named type reference.

```ts
interface NamedType {
    readonly kind: typeof Kind.NamedType;
    readonly name: string;
}
```

### `type Node`

The union of traversable native AST nodes.

```ts
type Node = Document<ExecutableDefinition | TypeSystemDefinition> | ExecutableDefinition | VariableDefinition | SelectionSet | Selection | Argument | Directive | Value | ObjectField | TypeRef | SchemaCoordinate | SchemaDocument | TypeSystemDefinition | RootOperation | FieldDefinition | InputValueDefinition | EnumValueDefinition;
```

### `interface NonNullType`

A non-null wrapper around a named or list type.

```ts
interface NonNullType {
    readonly kind: typeof Kind.NonNullType;
    readonly type: NamedType | ListType;
}
```

### `interface ObjectField`

A named field in an input object literal.

```ts
interface ObjectField<T = Value> {
    readonly kind: typeof Kind.ObjectField;
    readonly name: string;
    readonly value: T;
}
```

### `interface ObjectType`

An object definition or extension with implemented interfaces and fields.

```ts
interface ObjectType extends TypeDefinition {
    readonly kind: typeof Kind.ObjectType;
    readonly interfaces: readonly string[];
    readonly fields: readonly FieldDefinition[];
}
```

### `interface ObjectValue`

An ordered object literal.

```ts
interface ObjectValue<T = Value> {
    readonly kind: typeof Kind.Object;
    readonly fields: readonly ObjectField<T>[];
}
```

### `interface Operation`

A query, mutation, or subscription definition.

```ts
interface Operation {
    readonly kind: typeof Kind.Operation;
    readonly operation: OperationKind;
    readonly name: string | null;
    readonly description: StringValue | null;
    readonly variables: readonly VariableDefinition[];
    readonly directives: readonly Directive[];
    readonly selectionSet: SelectionSet;
}
```

### `type OperationKind`

The three GraphQL operation categories.

```ts
type OperationKind = 'query' | 'mutation' | 'subscription';
```

### `interface RootOperation`

The object type assigned to a root operation, such as `query: Query`.

```ts
interface RootOperation {
    readonly kind: typeof Kind.RootOperation;
    readonly operation: OperationKind;
    readonly type: string;
}
```

### `interface ScalarType`

A scalar definition or extension.

```ts
interface ScalarType extends TypeDefinition {
    readonly kind: typeof Kind.ScalarType;
}
```

### `type SchemaCoordinate`

A parsed reference to a schema element, such as `Query.hello` or `@skip(if:)`.

```ts
type SchemaCoordinate = {
    readonly kind: typeof Kind.TypeCoordinate;
    readonly name: string;
} | {
    readonly kind: typeof Kind.MemberCoordinate;
    readonly type: string;
    readonly member: string;
} | {
    readonly kind: typeof Kind.ArgumentCoordinate;
    readonly type: string;
    readonly member: string;
    readonly argument: string;
} | {
    readonly kind: typeof Kind.DirectiveCoordinate;
    readonly name: string;
} | {
    readonly kind: typeof Kind.DirectiveArgumentCoordinate;
    readonly name: string;
    readonly argument: string;
};
```

- `member`: Field, enum value, or input-field name within the named type.
- `argument`: Argument name within the field or directive.

### `interface SchemaDefinition`

An explicit schema definition or extension and its root operation mappings.

```ts
interface SchemaDefinition extends Described, WithConstDirectives {
    readonly kind: typeof Kind.Schema;
    readonly extension: boolean;
    readonly operations: readonly RootOperation[];
}
```

### `interface SchemaDocument`

An SDL document with definitions and extensions in source order.

```ts
interface SchemaDocument {
    readonly kind: typeof Kind.SchemaDocument;
    readonly definitions: readonly TypeSystemDefinition[];
}
```

### `type Selection`

A field, named fragment spread, or inline fragment.

```ts
type Selection = Field | FragmentSpread | InlineFragment;
```

### `interface SelectionSet`

Ordered selections under an operation, fragment, or composite field.

```ts
interface SelectionSet {
    readonly kind: typeof Kind.SelectionSet;
    readonly selections: readonly Selection[];
}
```

### `interface StringValue`

Decoded string contents and whether the source used block-string syntax.

```ts
interface StringValue {
    readonly kind: typeof Kind.String;
    readonly value: string;
    readonly block: boolean;
}
```

### `type TypeRef`

A named, list, or non-null type reference.

```ts
type TypeRef = NamedType | ListType | NonNullType;
```

### `type TypeSystemDefinition`

A schema, type or directive definition or extension.

```ts
type TypeSystemDefinition = SchemaDefinition | ScalarType | ObjectType | InterfaceType | UnionType | EnumType | InputObjectType | DirectiveDefinition;
```

### `interface UnionType`

A union definition or extension with the names of its member types.

```ts
interface UnionType extends TypeDefinition {
    readonly kind: typeof Kind.UnionType;
    readonly members: readonly string[];
}
```

### `type Value`

A literal or variable reference.

```ts
type Value = LeafValue | Variable | ListValue | ObjectValue;
```

### `interface Variable`

The reference `$id` has the name `id`.

```ts
interface Variable {
    readonly kind: typeof Kind.Variable;
    readonly name: string;
}
```

### `interface VariableDefinition`

A variable declaration with a type, optional constant default, and constant directives.

```ts
interface VariableDefinition {
    readonly kind: typeof Kind.VariableDefinition;
    readonly name: string;
    readonly description: StringValue | null;
    readonly type: TypeRef;
    readonly defaultValue: ConstValue | null;
    readonly directives: readonly Directive<ConstValue>[];
}
```
