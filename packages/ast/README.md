# @gqqql/ast

Native GraphQL AST records and numeric kind tags. Use these types when consuming parser results or building transforms without graphql-js node wrappers.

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

[LLP 0003](../../llp/0003-package-architecture.explainer.md#ast-shape) defines native AST shapes. Names are strings, kinds are numeric, absent subtrees are `null`, and lists are always present. Numeric values retain their source spelling; nodes carry no source positions. Readonly TypeScript fields do not imply that every node is runtime-frozen. Feature helpers are internal profile plumbing governed by [LLP 0017](../../llp/0017-feature-profiles.guide.md).

The SDL interfaces below inherit these non-exported structural bases:

```ts
interface Described { readonly description: StringValue | null }
interface WithConstDirectives { readonly directives: readonly Directive<ConstValue>[] }
interface TypeDefinition extends Described, WithConstDirectives {
  readonly name: string;
  readonly extension: boolean;
}
```

## API Reference

All exports below are available from the package root. Entries marked internal
are exported for workspace integration and described here to show the complete surface.

### `EMPTY`

Shared frozen empty list. Its `never` element type makes it assignable to readonly AST lists.

```ts
declare const EMPTY: readonly never[];
```


### `Kind`

Both the numeric tag object and the union of its numeric values. The fixed members below discriminate every native node variant.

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


- Each named constant is the numeric `kind` discriminant of its corresponding node.

### `fragmentArgumentsOption`

Internal export. Internal property-name constant for the fragment-arguments option.

```ts
declare const fragmentArgumentsOption = "fragmentArguments";
```


### `isExecutableDefinition(node: Node): node is ExecutableDefinition`

```ts
declare function isExecutableDefinition(node: Node): node is ExecutableDefinition;
```

- `node`: Native node to inspect.

Returns a type predicate for an operation or named fragment.

### `isSelection(node: Node): node is Selection`

```ts
declare function isSelection(node: Node): node is Selection;
```

- `node`: Native node to inspect.

Returns a type predicate for field, fragment-spread, or inline-fragment selections.

### `requiresFragmentArguments(document: FeatureDocument): boolean`

Internal export.

```ts
type FeatureDocument = Document<ExecutableDefinition | TypeSystemDefinition>;
declare function requiresFragmentArguments(document: FeatureDocument): boolean;
```

- `document`: Executable or mixed document to inspect.

Returns whether a fragment defines variables or a spread supplies arguments. Internal helper; it inspects syntax, not feature validity.

### `requiresIncrementalDelivery(document: FeatureDocument): boolean`

Internal export.

```ts
type FeatureDocument = Document<ExecutableDefinition | TypeSystemDefinition>;
declare function requiresIncrementalDelivery(document: FeatureDocument): boolean;
```

- `document`: Executable or mixed document to inspect.

Returns whether a selection uses `@defer` or `@stream`. Internal helper; it does not validate those directives.

### `resolveFeatures(settings?: FeatureSettings): FeatureProfile`

Internal export.

```ts
declare function resolveFeatures(settings?: FeatureSettings): FeatureProfile;
```

- `settings`: Optional feature switches.

Returns one of the shared frozen resolved profiles; omitted OneOf is enabled, while fragment arguments and incremental delivery are disabled.

### `interface Argument`

A named argument. The generic parameter distinguishes ordinary from constant values.

```ts
interface Argument<T extends Value = Value> {
    readonly kind: typeof Kind.Argument;
    readonly name: string;
    readonly value: T;
}
```

- `kind`: Numeric discriminant identifying the node variant.
- `name`: Plain name without GraphQL punctuation.
- `value`: Represented literal payload.

### `type ConstValue`

A recursively variable-free value node.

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

- `kind`: Numeric discriminant identifying the node variant.
- `name`: Plain name without GraphQL punctuation.
- `arguments`: Arguments or argument definitions in source order.

### `interface DirectiveDefinition`

An SDL directive definition or extension with arguments, locations and repeatability.

```ts
interface DirectiveDefinition extends TypeDefinition {
    readonly kind: typeof Kind.DirectiveDefinition;
    readonly arguments: readonly InputValueDefinition[];
    readonly repeatable: boolean;
    readonly locations: readonly string[];
}
```

- `kind`: Numeric discriminant identifying the node variant.
- `arguments`: Arguments or argument definitions in source order.
- `repeatable`: Whether a directive is repeatable.
- `locations`: Allowed uppercase directive-location names.
- Inherited `name`, `extension`, `description`, `directives`: Definition identity, extension marker, optional description and constant directives.

### `interface Document`

Root of an executable or mixed document. Its generic definition parameter defaults to executable definitions.

```ts
interface Document<Definition extends ExecutableDefinition | TypeSystemDefinition = ExecutableDefinition> {
    readonly kind: typeof Kind.Document;
    readonly definitions: readonly Definition[];
}
```

- `kind`: Numeric discriminant identifying the node variant.
- `definitions`: Definitions in source order.

### `interface EnumType`

An enum definition or extension and value definitions.

```ts
interface EnumType extends TypeDefinition {
    readonly kind: typeof Kind.EnumType;
    readonly values: readonly EnumValueDefinition[];
}
```

- `kind`: Numeric discriminant identifying the node variant.
- `values`: Enum value definitions.
- Inherited `name`, `extension`, `description`, `directives`: Definition identity, extension marker, optional description and constant directives.

### `interface EnumValueDefinition`

An enum value definition.

```ts
interface EnumValueDefinition extends Described, WithConstDirectives {
    readonly kind: typeof Kind.EnumValueDefinition;
    readonly name: string;
}
```

- `kind`: Numeric discriminant identifying the node variant.
- `name`: Plain name without GraphQL punctuation.
- Inherited `description`, `directives`: Optional description and constant directives.

### `type ExecutableDefinition`

An operation or named fragment.

```ts
type ExecutableDefinition = Operation | Fragment;
```


### `interface FeatureProfile`

Internal export. Resolved internal feature booleans.

```ts
interface FeatureProfile {
    readonly fragmentArguments: boolean;
    readonly oneOf: boolean;
    readonly incrementalDelivery: boolean;
}
```

- `fragmentArguments`: Whether fragment-argument grammar is enabled.
- `oneOf`: Whether OneOf inputs are enabled.
- `incrementalDelivery`: Whether incremental delivery is enabled.

### `interface FeatureSettings`

Internal export. Optional feature switches. Resolution enables OneOf unless explicitly false; fragment arguments and incremental delivery require true.

```ts
interface FeatureSettings {
    readonly [fragmentArgumentsOption]?: boolean;
    readonly oneOf?: boolean;
    readonly incrementalDelivery?: boolean;
}
```

- `[fragmentArgumentsOption]` (`fragmentArguments`): Whether fragment-argument syntax is enabled.
- `oneOf`: Whether OneOf inputs are enabled.
- `incrementalDelivery`: Whether incremental delivery is enabled.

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

- `kind`: Numeric discriminant identifying the node variant.
- `name`: Plain name without GraphQL punctuation.
- `alias`: Response alias, or `null`.
- `arguments`: Arguments or argument definitions in source order.
- `directives`: Directive invocations in source order.
- `selectionSet`: Nested selections; nullable where the grammar permits no selection set.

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

- `kind`: Numeric discriminant identifying the node variant.
- `name`: Plain name without GraphQL punctuation.
- `arguments`: Arguments or argument definitions in source order.
- `type`: Referenced type or nested type wrapper.
- Inherited `description`, `directives`: Optional description and constant directives.

### `interface Fragment`

A named fragment definition, including proposal variable definitions when parsed with fragment arguments.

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

- `kind`: Numeric discriminant identifying the node variant.
- `name`: Plain name without GraphQL punctuation.
- `description`: Decoded description node, or `null` when absent.
- `variables`: Variable definitions in source order.
- `typeCondition`: Named type condition.
- `directives`: Directive invocations in source order.
- `selectionSet`: Nested selections; nullable where the grammar permits no selection set.

### `interface FragmentSpread`

A named fragment reference. `arguments` holds proposal fragment arguments when present.

```ts
interface FragmentSpread {
    readonly kind: typeof Kind.FragmentSpread;
    readonly name: string;
    readonly arguments: readonly Argument[];
    readonly directives: readonly Directive[];
}
```

- `kind`: Numeric discriminant identifying the node variant.
- `name`: Plain name without GraphQL punctuation.
- `arguments`: Arguments or argument definitions in source order.
- `directives`: Directive invocations in source order.

### `interface InlineFragment`

An inline fragment; `typeCondition` is `null` when omitted.

```ts
interface InlineFragment {
    readonly kind: typeof Kind.InlineFragment;
    readonly typeCondition: string | null;
    readonly directives: readonly Directive[];
    readonly selectionSet: SelectionSet;
}
```

- `kind`: Numeric discriminant identifying the node variant.
- `typeCondition`: Named type condition.
- `directives`: Directive invocations in source order.
- `selectionSet`: Nested selections; nullable where the grammar permits no selection set.

### `interface InputObjectType`

An input-object definition or extension.

```ts
interface InputObjectType extends TypeDefinition {
    readonly kind: typeof Kind.InputObjectType;
    readonly fields: readonly InputValueDefinition[];
}
```

- `kind`: Numeric discriminant identifying the node variant.
- `fields`: Ordered field nodes.
- Inherited `name`, `extension`, `description`, `directives`: Definition identity, extension marker, optional description and constant directives.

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

- `kind`: Numeric discriminant identifying the node variant.
- `name`: Plain name without GraphQL punctuation.
- `type`: Referenced type or nested type wrapper.
- `defaultValue`: Constant default value, or `null`.
- Inherited `description`, `directives`: Optional description and constant directives.

### `interface InterfaceType`

An interface definition or extension with parent interfaces and fields.

```ts
interface InterfaceType extends TypeDefinition {
    readonly kind: typeof Kind.InterfaceType;
    readonly interfaces: readonly string[];
    readonly fields: readonly FieldDefinition[];
}
```

- `kind`: Numeric discriminant identifying the node variant.
- `interfaces`: Implemented interface names.
- `fields`: Ordered field nodes.
- Inherited `name`, `extension`, `description`, `directives`: Definition identity, extension marker, optional description and constant directives.

### `type LeafValue`

Scalar literal variants. Integer and float values retain source text; null has no value payload.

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

- `kind`: Numeric discriminant identifying the node variant.
- `value`: Represented literal payload.

### `interface ListType`

A list wrapper around another type reference.

```ts
interface ListType {
    readonly kind: typeof Kind.ListType;
    readonly type: TypeRef;
}
```

- `kind`: Numeric discriminant identifying the node variant.
- `type`: Referenced type or nested type wrapper.

### `interface ListValue`

An ordered list literal.

```ts
interface ListValue<T = Value> {
    readonly kind: typeof Kind.List;
    readonly items: readonly T[];
}
```

- `kind`: Numeric discriminant identifying the node variant.
- `items`: Ordered list items.

### `interface NamedType`

A named type reference.

```ts
interface NamedType {
    readonly kind: typeof Kind.NamedType;
    readonly name: string;
}
```

- `kind`: Numeric discriminant identifying the node variant.
- `name`: Plain name without GraphQL punctuation.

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

- `kind`: Numeric discriminant identifying the node variant.
- `type`: Referenced type or nested type wrapper.

### `interface ObjectField`

A named object-literal field.

```ts
interface ObjectField<T = Value> {
    readonly kind: typeof Kind.ObjectField;
    readonly name: string;
    readonly value: T;
}
```

- `kind`: Numeric discriminant identifying the node variant.
- `name`: Plain name without GraphQL punctuation.
- `value`: Represented literal payload.

### `interface ObjectType`

An object definition or extension with implemented interfaces and fields.

```ts
interface ObjectType extends TypeDefinition {
    readonly kind: typeof Kind.ObjectType;
    readonly interfaces: readonly string[];
    readonly fields: readonly FieldDefinition[];
}
```

- `kind`: Numeric discriminant identifying the node variant.
- `interfaces`: Implemented interface names.
- `fields`: Ordered field nodes.
- Inherited `name`, `extension`, `description`, `directives`: Definition identity, extension marker, optional description and constant directives.

### `interface ObjectValue`

An ordered object literal.

```ts
interface ObjectValue<T = Value> {
    readonly kind: typeof Kind.Object;
    readonly fields: readonly ObjectField<T>[];
}
```

- `kind`: Numeric discriminant identifying the node variant.
- `fields`: Ordered field nodes.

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

- `kind`: Numeric discriminant identifying the node variant.
- `operation`: Operation category.
- `name`: Plain name without GraphQL punctuation.
- `description`: Decoded description node, or `null` when absent.
- `variables`: Variable definitions in source order.
- `directives`: Directive invocations in source order.
- `selectionSet`: Nested selections; nullable where the grammar permits no selection set.

### `type OperationKind`

The three GraphQL operation categories.

```ts
type OperationKind = 'query' | 'mutation' | 'subscription';
```


### `interface RootOperation`

A root operation category and its type name.

```ts
interface RootOperation {
    readonly kind: typeof Kind.RootOperation;
    readonly operation: OperationKind;
    readonly type: string;
}
```

- `kind`: Numeric discriminant identifying the node variant.
- `operation`: Operation category.
- `type`: Referenced type or nested type wrapper.

### `interface ScalarType`

A scalar definition or extension.

```ts
interface ScalarType extends TypeDefinition {
    readonly kind: typeof Kind.ScalarType;
}
```

- `kind`: Numeric discriminant identifying the node variant.
- Inherited `name`, `extension`, `description`, `directives`: Definition identity, extension marker, optional description and constant directives.

### `type SchemaCoordinate`

Discriminated records for type, member, argument, directive, and directive-argument coordinates.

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

- `kind`: Numeric discriminant identifying the node variant.
- `name`: Plain name without GraphQL punctuation.
- `type`: Referenced type or nested type wrapper.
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

- `kind`: Numeric discriminant identifying the node variant.
- `extension`: Whether this node is an SDL extension.
- `operations`: Explicit root operation mappings.
- Inherited `description`, `directives`: Optional description and constant directives.

### `interface SchemaDocument`

An SDL document containing type-system definitions in source order.

```ts
interface SchemaDocument {
    readonly kind: typeof Kind.SchemaDocument;
    readonly definitions: readonly TypeSystemDefinition[];
}
```

- `kind`: Numeric discriminant identifying the node variant.
- `definitions`: Definitions in source order.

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

- `kind`: Numeric discriminant identifying the node variant.
- `selections`: Field, fragment-spread and inline-fragment nodes in source order.

### `interface StringValue`

Decoded string contents and whether the source used block-string syntax.

```ts
interface StringValue {
    readonly kind: typeof Kind.String;
    readonly value: string;
    readonly block: boolean;
}
```

- `kind`: Numeric discriminant identifying the node variant.
- `value`: Represented literal payload.
- `block`: Whether the source string used block syntax.

### `type TypeRef`

A named, list, or non-null type reference.

```ts
type TypeRef = NamedType | ListType | NonNullType;
```


### `type TypeSystemDefinition`

Any supported SDL definition or extension variant.

```ts
type TypeSystemDefinition = SchemaDefinition | ScalarType | ObjectType | InterfaceType | UnionType | EnumType | InputObjectType | DirectiveDefinition;
```


### `interface UnionType`

A union definition or extension and member type names.

```ts
interface UnionType extends TypeDefinition {
    readonly kind: typeof Kind.UnionType;
    readonly members: readonly string[];
}
```

- `kind`: Numeric discriminant identifying the node variant.
- `members`: Union member type names.
- Inherited `name`, `extension`, `description`, `directives`: Definition identity, extension marker, optional description and constant directives.

### `type Value`

Any literal or variable value node.

```ts
type Value = LeafValue | Variable | ListValue | ObjectValue;
```


### `interface Variable`

A variable reference, with the name stored without `$`.

```ts
interface Variable {
    readonly kind: typeof Kind.Variable;
    readonly name: string;
}
```

- `kind`: Numeric discriminant identifying the node variant.
- `name`: Plain name without GraphQL punctuation.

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

- `kind`: Numeric discriminant identifying the node variant.
- `name`: Plain name without GraphQL punctuation.
- `description`: Decoded description node, or `null` when absent.
- `type`: Referenced type or nested type wrapper.
- `defaultValue`: Constant default value, or `null`.
- `directives`: Directive invocations in source order.
