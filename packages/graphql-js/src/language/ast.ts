import type { Kind } from './kinds';
import type { Location } from './source';

interface ASTLocation {
  readonly loc?: Location | undefined;
}

interface Node<K extends Kind> extends ASTLocation {
  readonly kind: K;
}

interface NamedNode<K extends Kind> extends Node<K> {
  readonly name: NameNode;
}

interface ValueEntry<K extends Kind, V> extends NamedNode<K> {
  readonly value: V;
}

/** A node in the GraphQL syntax tree. */
export type ASTNode =
  | NameNode
  | DocumentNode
  | DefinitionNode
  | VariableDefinitionNode
  | SelectionSetNode
  | SelectionNode
  | ArgumentNode
  | FragmentArgumentNode
  | ValueNode
  | ObjectFieldNode
  | DirectiveNode
  | TypeNode
  | OperationTypeDefinitionNode
  | FieldDefinitionNode
  | InputValueDefinitionNode
  | EnumValueDefinitionNode
  | SchemaCoordinateNode;

/** Maps each syntax kind to its corresponding node type. */
export type ASTKindToNode = {
  [NodeT in ASTNode as NodeT['kind']]: NodeT;
};

/** A GraphQL identifier. */
export interface NameNode extends ScalarNode<Kind.NAME, string> {}

/** The ordered definitions of a GraphQL document. */
export interface DocumentNode extends Node<Kind.DOCUMENT> {
  readonly definitions: ReadonlyArray<DefinitionNode>;
  readonly tokenCount?: number | undefined;
}

/** A top-level definition or extension in a document. */
export type DefinitionNode =
  | ExecutableDefinitionNode
  | TypeSystemDefinitionNode
  | TypeSystemExtensionNode;
/** An operation or named fragment definition. */
export type ExecutableDefinitionNode = OperationDefinitionNode | FragmentDefinitionNode;

interface ExecutableDefinition<K extends Kind> extends Node<K> {
  readonly description?: StringValueNode | undefined;
  readonly variableDefinitions?: ReadonlyArray<VariableDefinitionNode> | undefined;
  readonly directives?: ReadonlyArray<DirectiveNode> | undefined;
  readonly selectionSet: SelectionSetNode;
}

/** A query, mutation or subscription with its selections. */
export interface OperationDefinitionNode extends ExecutableDefinition<Kind.OPERATION_DEFINITION> {
  readonly operation: OperationTypeNode;
  readonly name?: NameNode | undefined;
}

/** A subscription and its selections. */
export interface SubscriptionOperationDefinitionNode extends OperationDefinitionNode {
  readonly operation: (typeof OperationTypeNode)['SUBSCRIPTION'];
}

/** The GraphQL operation kinds `query`, `mutation` and `subscription`. */
export const OperationTypeNode = {
  QUERY: 'query',
  MUTATION: 'mutation',
  SUBSCRIPTION: 'subscription',
} as const;
export type OperationTypeNode = (typeof OperationTypeNode)[keyof typeof OperationTypeNode];

/** A variable declaration with its type and optional default. */
export interface VariableDefinitionNode extends Node<Kind.VARIABLE_DEFINITION> {
  readonly description?: StringValueNode | undefined;
  readonly variable: VariableNode;
  readonly type: TypeNode;
  readonly defaultValue?: ConstValueNode | undefined;
  readonly directives?: ReadonlyArray<ConstDirectiveNode> | undefined;
}

/** A variable reference such as `$id`. */
export interface VariableNode extends NamedNode<Kind.VARIABLE> {}

/** An ordered group of selections enclosed in braces. */
export interface SelectionSetNode extends ASTLocation {
  kind: Kind.SELECTION_SET;
  selections: ReadonlyArray<SelectionNode>;
}

/** A field, fragment spread or inline fragment. */
export type SelectionNode = FieldNode | FragmentSpreadNode | InlineFragmentNode;

/** A selected field with optional alias, arguments, directives and nested selections. */
export interface FieldNode extends NamedNode<Kind.FIELD> {
  readonly alias?: NameNode | undefined;
  readonly arguments?: ReadonlyArray<ArgumentNode> | undefined;
  readonly directives?: ReadonlyArray<DirectiveNode> | undefined;
  readonly selectionSet?: SelectionSetNode | undefined;
}

/** A named value supplied to a field or directive. */
export interface ArgumentNode extends ValueEntry<Kind.ARGUMENT, ValueNode> {}
/** An argument whose value contains no variables. */
export interface ConstArgumentNode extends ValueEntry<Kind.ARGUMENT, ConstValueNode> {}
/** A named value passed to a fragment spread. */
export interface FragmentArgumentNode extends ValueEntry<Kind.FRAGMENT_ARGUMENT, ValueNode> {}

/** A reference to a named fragment with optional arguments and directives. */
export interface FragmentSpreadNode extends NamedNode<Kind.FRAGMENT_SPREAD> {
  readonly arguments?: ReadonlyArray<FragmentArgumentNode> | undefined;
  readonly directives?: ReadonlyArray<DirectiveNode> | undefined;
}

/** A group of selections with an optional type condition. */
export interface InlineFragmentNode extends Node<Kind.INLINE_FRAGMENT> {
  readonly typeCondition?: NamedTypeNode | undefined;
  readonly directives?: ReadonlyArray<DirectiveNode> | undefined;
  readonly selectionSet: SelectionSetNode;
}

/** A reusable named selection set on a type. */
export interface FragmentDefinitionNode extends ExecutableDefinition<Kind.FRAGMENT_DEFINITION> {
  readonly name: NameNode;
  readonly typeCondition: NamedTypeNode;
}

type ScalarValueNode =
  | IntValueNode
  | FloatValueNode
  | StringValueNode
  | BooleanValueNode
  | NullValueNode
  | EnumValueNode;
/** A GraphQL input expression, including literals and variable references. */
export type ValueNode = VariableNode | ScalarValueNode | ListValueNode | ObjectValueNode;
/** A literal with no variable references at any depth. */
export type ConstValueNode = ScalarValueNode | ConstListValueNode | ConstObjectValueNode;

interface ScalarNode<K extends Kind, V> extends Node<K> {
  readonly value: V;
}

/** An integer literal with its original numeric text. */
export interface IntValueNode extends ScalarNode<Kind.INT, string> {}
/** A floating-point literal with its original numeric text. */
export interface FloatValueNode extends ScalarNode<Kind.FLOAT, string> {}
/** A decoded string literal with an optional block string marker. */
export interface StringValueNode extends ScalarNode<Kind.STRING, string> {
  readonly block?: boolean | undefined;
}
/** A `true` or `false` literal. */
export interface BooleanValueNode extends ScalarNode<Kind.BOOLEAN, boolean> {}
/** The null literal. */
export interface NullValueNode extends Node<Kind.NULL> {}
/** An unquoted enum value name. */
export interface EnumValueNode extends ScalarNode<Kind.ENUM, string> {}

interface ListValue<V> extends Node<Kind.LIST> {
  readonly values: ReadonlyArray<V>;
}
/** An ordered list of input expressions. */
export interface ListValueNode extends ListValue<ValueNode> {}
/** A list literal containing only constant values. */
export interface ConstListValueNode extends ListValue<ConstValueNode> {}

interface ObjectValue<F> extends Node<Kind.OBJECT> {
  readonly fields: ReadonlyArray<F>;
}
/** An input object literal with named fields. */
export interface ObjectValueNode extends ObjectValue<ObjectFieldNode> {}
/** An input object literal containing only constant fields. */
export interface ConstObjectValueNode extends ObjectValue<ConstObjectFieldNode> {}
/** A name and value in an input object literal. */
export interface ObjectFieldNode extends ValueEntry<Kind.OBJECT_FIELD, ValueNode> {}
/** A field with a constant value in an input object literal. */
export interface ConstObjectFieldNode extends ValueEntry<Kind.OBJECT_FIELD, ConstValueNode> {}

interface Directive<A> extends NamedNode<Kind.DIRECTIVE> {
  readonly arguments?: ReadonlyArray<A> | undefined;
}
/** A directive application with its arguments. */
export interface DirectiveNode extends Directive<ArgumentNode> {}
/** A directive application with constant arguments. */
export interface ConstDirectiveNode extends Directive<ConstArgumentNode> {}

/** A named, list or non-null type reference. */
export type TypeNode = NamedTypeNode | ListTypeNode | NonNullTypeNode;
/** A reference to a schema type by name. */
export interface NamedTypeNode extends NamedNode<Kind.NAMED_TYPE> {}
/** A list type reference enclosing its item type. */
export interface ListTypeNode extends Node<Kind.LIST_TYPE> {
  readonly type: TypeNode;
}
/** A type reference marked non-null with an exclamation point. */
export interface NonNullTypeNode extends Node<Kind.NON_NULL_TYPE> {
  readonly type: NamedTypeNode | ListTypeNode;
}

interface WithDescription {
  readonly description?: StringValueNode | undefined;
}

interface TypeSystemNode<K extends Kind> extends Node<K> {
  readonly directives?: ReadonlyArray<ConstDirectiveNode> | undefined;
}

interface NamedTypeSystemNode<K extends Kind> extends TypeSystemNode<K> {
  readonly name: NameNode;
}

interface CompositeTypeNode<K extends Kind> extends NamedTypeSystemNode<K> {
  readonly interfaces?: ReadonlyArray<NamedTypeNode> | undefined;
  readonly fields?: ReadonlyArray<FieldDefinitionNode> | undefined;
}

interface UnionType<K extends Kind> extends NamedTypeSystemNode<K> {
  readonly types?: ReadonlyArray<NamedTypeNode> | undefined;
}

interface EnumType<K extends Kind> extends NamedTypeSystemNode<K> {
  readonly values?: ReadonlyArray<EnumValueDefinitionNode> | undefined;
}

interface InputObjectType<K extends Kind> extends NamedTypeSystemNode<K> {
  readonly fields?: ReadonlyArray<InputValueDefinitionNode> | undefined;
}

/** A schema, type or directive definition in SDL. */
export type TypeSystemDefinitionNode =
  | SchemaDefinitionNode
  | TypeDefinitionNode
  | DirectiveDefinitionNode;
/** An SDL definition of a named type. */
export type TypeDefinitionNode =
  | ScalarTypeDefinitionNode
  | ObjectTypeDefinitionNode
  | InterfaceTypeDefinitionNode
  | UnionTypeDefinitionNode
  | EnumTypeDefinitionNode
  | InputObjectTypeDefinitionNode;

/** An SDL schema definition with its operation roots. */
export interface SchemaDefinitionNode
  extends TypeSystemNode<Kind.SCHEMA_DEFINITION>, WithDescription {
  readonly operationTypes: ReadonlyArray<OperationTypeDefinitionNode>;
}

/** The root object type assigned to an operation kind. */
export interface OperationTypeDefinitionNode extends Node<Kind.OPERATION_TYPE_DEFINITION> {
  readonly operation: OperationTypeNode;
  readonly type: NamedTypeNode;
}

/** An SDL declaration of a scalar type. */
export interface ScalarTypeDefinitionNode
  extends NamedTypeSystemNode<Kind.SCALAR_TYPE_DEFINITION>, WithDescription {}
/** An SDL object definition with fields and implemented interfaces. */
export interface ObjectTypeDefinitionNode
  extends CompositeTypeNode<Kind.OBJECT_TYPE_DEFINITION>, WithDescription {}
/** An SDL interface definition describing shared fields. */
export interface InterfaceTypeDefinitionNode
  extends CompositeTypeNode<Kind.INTERFACE_TYPE_DEFINITION>, WithDescription {}
/** An SDL union definition listing member types. */
export interface UnionTypeDefinitionNode
  extends UnionType<Kind.UNION_TYPE_DEFINITION>, WithDescription {}
/** An SDL enum definition listing its values. */
export interface EnumTypeDefinitionNode
  extends EnumType<Kind.ENUM_TYPE_DEFINITION>, WithDescription {}
/** An SDL input object definition with its input fields. */
export interface InputObjectTypeDefinitionNode
  extends InputObjectType<Kind.INPUT_OBJECT_TYPE_DEFINITION>, WithDescription {}

/** An object or interface field declaration with its arguments and return type. */
export interface FieldDefinitionNode
  extends NamedTypeSystemNode<Kind.FIELD_DEFINITION>, WithDescription {
  readonly arguments?: ReadonlyArray<InputValueDefinitionNode> | undefined;
  readonly type: TypeNode;
}

/** An argument or input field declaration with an optional default. */
export interface InputValueDefinitionNode
  extends NamedTypeSystemNode<Kind.INPUT_VALUE_DEFINITION>, WithDescription {
  readonly type: TypeNode;
  readonly defaultValue?: ConstValueNode | undefined;
}

/** A value declared in an SDL enum definition or extension. */
export interface EnumValueDefinitionNode
  extends NamedTypeSystemNode<Kind.ENUM_VALUE_DEFINITION>, WithDescription {}

/** An SDL directive declaration with arguments, repeatability and locations. */
export interface DirectiveDefinitionNode
  extends NamedTypeSystemNode<Kind.DIRECTIVE_DEFINITION>, WithDescription {
  readonly arguments?: ReadonlyArray<InputValueDefinitionNode> | undefined;
  readonly repeatable: boolean;
  readonly locations: ReadonlyArray<NameNode>;
}

/** An SDL extension of a schema, type or directive. */
export type TypeSystemExtensionNode =
  | SchemaExtensionNode
  | TypeExtensionNode
  | DirectiveExtensionNode;
/** An SDL extension of a named type. */
export type TypeExtensionNode =
  | ScalarTypeExtensionNode
  | ObjectTypeExtensionNode
  | InterfaceTypeExtensionNode
  | UnionTypeExtensionNode
  | EnumTypeExtensionNode
  | InputObjectTypeExtensionNode;

/** Additional root operations or directives for a schema. */
export interface SchemaExtensionNode extends TypeSystemNode<Kind.SCHEMA_EXTENSION> {
  readonly operationTypes?: ReadonlyArray<OperationTypeDefinitionNode> | undefined;
}

/** Additional directives on a scalar type. */
export interface ScalarTypeExtensionNode extends NamedTypeSystemNode<Kind.SCALAR_TYPE_EXTENSION> {}
/** Additional fields, interfaces or directives on an object type. */
export interface ObjectTypeExtensionNode extends CompositeTypeNode<Kind.OBJECT_TYPE_EXTENSION> {}
/** Additional fields, interfaces or directives on an interface. */
export interface InterfaceTypeExtensionNode extends CompositeTypeNode<Kind.INTERFACE_TYPE_EXTENSION> {}
/** Additional members or directives on a union. */
export interface UnionTypeExtensionNode extends UnionType<Kind.UNION_TYPE_EXTENSION> {}
/** Additional values or directives on an enum. */
export interface EnumTypeExtensionNode extends EnumType<Kind.ENUM_TYPE_EXTENSION> {}
/** Additional input fields or directives on an input object. */
export interface InputObjectTypeExtensionNode extends InputObjectType<Kind.INPUT_OBJECT_TYPE_EXTENSION> {}
/** Additional directives on a directive definition. */
export interface DirectiveExtensionNode extends NamedTypeSystemNode<Kind.DIRECTIVE_EXTENSION> {}

/** A reference to a schema element by its coordinate. */
export type SchemaCoordinateNode =
  | TypeCoordinateNode
  | MemberCoordinateNode
  | ArgumentCoordinateNode
  | DirectiveCoordinateNode
  | DirectiveArgumentCoordinateNode;

/** A type coordinate such as `User`. */
export interface TypeCoordinateNode extends NamedNode<Kind.TYPE_COORDINATE> {}
/** A field, input field or enum value coordinate such as `User.name`. */
export interface MemberCoordinateNode extends NamedNode<Kind.MEMBER_COORDINATE> {
  readonly memberName: NameNode;
}
/** A field argument coordinate such as `Query.user(id:)`. */
export interface ArgumentCoordinateNode extends NamedNode<Kind.ARGUMENT_COORDINATE> {
  readonly fieldName: NameNode;
  readonly argumentName: NameNode;
}
/** A directive coordinate such as `@skip`. */
export interface DirectiveCoordinateNode extends NamedNode<Kind.DIRECTIVE_COORDINATE> {}
/** A directive argument coordinate such as `@skip(if:)`. */
export interface DirectiveArgumentCoordinateNode extends NamedNode<Kind.DIRECTIVE_ARGUMENT_COORDINATE> {
  readonly argumentName: NameNode;
}

/** An executable document with typed variables and results. */
export interface TypedQueryDocumentNode<
  TResponseData = Record<string, any>,
  TRequestVariables = Record<string, any>,
> extends DocumentNode {
  readonly definitions: readonly ExecutableDefinitionNode[];
  __ensureTypesOfVariablesAndResultMatching?: (variables: TRequestVariables) => TResponseData;
}

export { Location, Token } from './source';
