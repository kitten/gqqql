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

export type ASTNode =
  | NameNode | DocumentNode | DefinitionNode | VariableDefinitionNode
  | SelectionSetNode | SelectionNode | ArgumentNode | FragmentArgumentNode
  | ValueNode | ObjectFieldNode | DirectiveNode | TypeNode
  | OperationTypeDefinitionNode | FieldDefinitionNode | InputValueDefinitionNode
  | EnumValueDefinitionNode | SchemaCoordinateNode;

export type ASTKindToNode = {
  [NodeT in ASTNode as NodeT['kind']]: NodeT;
};

export interface NameNode extends ScalarNode<Kind.NAME, string> {}

export interface DocumentNode extends Node<Kind.DOCUMENT> {
  readonly definitions: ReadonlyArray<DefinitionNode>;
  readonly tokenCount?: number | undefined;
}

export type DefinitionNode = ExecutableDefinitionNode | TypeSystemDefinitionNode | TypeSystemExtensionNode;
export type ExecutableDefinitionNode = OperationDefinitionNode | FragmentDefinitionNode;

interface ExecutableDefinition<K extends Kind> extends Node<K> {
  readonly description?: StringValueNode | undefined;
  readonly variableDefinitions?: ReadonlyArray<VariableDefinitionNode> | undefined;
  readonly directives?: ReadonlyArray<DirectiveNode> | undefined;
  readonly selectionSet: SelectionSetNode;
}

export interface OperationDefinitionNode extends ExecutableDefinition<Kind.OPERATION_DEFINITION> {
  readonly operation: OperationTypeNode;
  readonly name?: NameNode | undefined;
}

export interface SubscriptionOperationDefinitionNode extends OperationDefinitionNode {
  readonly operation: (typeof OperationTypeNode)['SUBSCRIPTION'];
}

export const OperationTypeNode = { QUERY: 'query', MUTATION: 'mutation', SUBSCRIPTION: 'subscription' } as const;
export type OperationTypeNode = (typeof OperationTypeNode)[keyof typeof OperationTypeNode];

export interface VariableDefinitionNode extends Node<Kind.VARIABLE_DEFINITION> {
  readonly description?: StringValueNode | undefined;
  readonly variable: VariableNode;
  readonly type: TypeNode;
  readonly defaultValue?: ConstValueNode | undefined;
  readonly directives?: ReadonlyArray<ConstDirectiveNode> | undefined;
}

export interface VariableNode extends NamedNode<Kind.VARIABLE> {}

export interface SelectionSetNode extends ASTLocation {
  kind: Kind.SELECTION_SET;
  selections: ReadonlyArray<SelectionNode>;
}

export type SelectionNode = FieldNode | FragmentSpreadNode | InlineFragmentNode;

export interface FieldNode extends NamedNode<Kind.FIELD> {
  readonly alias?: NameNode | undefined;
  readonly arguments?: ReadonlyArray<ArgumentNode> | undefined;
  readonly directives?: ReadonlyArray<DirectiveNode> | undefined;
  readonly selectionSet?: SelectionSetNode | undefined;
}

export interface ArgumentNode extends ValueEntry<Kind.ARGUMENT, ValueNode> {}
export interface ConstArgumentNode extends ValueEntry<Kind.ARGUMENT, ConstValueNode> {}
export interface FragmentArgumentNode extends ValueEntry<Kind.FRAGMENT_ARGUMENT, ValueNode> {}

export interface FragmentSpreadNode extends NamedNode<Kind.FRAGMENT_SPREAD> {
  readonly arguments?: ReadonlyArray<FragmentArgumentNode> | undefined;
  readonly directives?: ReadonlyArray<DirectiveNode> | undefined;
}

export interface InlineFragmentNode extends Node<Kind.INLINE_FRAGMENT> {
  readonly typeCondition?: NamedTypeNode | undefined;
  readonly directives?: ReadonlyArray<DirectiveNode> | undefined;
  readonly selectionSet: SelectionSetNode;
}

export interface FragmentDefinitionNode extends ExecutableDefinition<Kind.FRAGMENT_DEFINITION> {
  readonly name: NameNode;
  readonly typeCondition: NamedTypeNode;
}

type ScalarValueNode = IntValueNode | FloatValueNode | StringValueNode | BooleanValueNode | NullValueNode | EnumValueNode;
export type ValueNode = VariableNode | ScalarValueNode | ListValueNode | ObjectValueNode;
export type ConstValueNode = ScalarValueNode | ConstListValueNode | ConstObjectValueNode;

interface ScalarNode<K extends Kind, V> extends Node<K> {
  readonly value: V;
}

export interface IntValueNode extends ScalarNode<Kind.INT, string> {}
export interface FloatValueNode extends ScalarNode<Kind.FLOAT, string> {}
export interface StringValueNode extends ScalarNode<Kind.STRING, string> {
  readonly block?: boolean | undefined;
}
export interface BooleanValueNode extends ScalarNode<Kind.BOOLEAN, boolean> {}
export interface NullValueNode extends Node<Kind.NULL> {}
export interface EnumValueNode extends ScalarNode<Kind.ENUM, string> {}

interface ListValue<V> extends Node<Kind.LIST> {
  readonly values: ReadonlyArray<V>;
}
export interface ListValueNode extends ListValue<ValueNode> {}
export interface ConstListValueNode extends ListValue<ConstValueNode> {}

interface ObjectValue<F> extends Node<Kind.OBJECT> {
  readonly fields: ReadonlyArray<F>;
}
export interface ObjectValueNode extends ObjectValue<ObjectFieldNode> {}
export interface ConstObjectValueNode extends ObjectValue<ConstObjectFieldNode> {}
export interface ObjectFieldNode extends ValueEntry<Kind.OBJECT_FIELD, ValueNode> {}
export interface ConstObjectFieldNode extends ValueEntry<Kind.OBJECT_FIELD, ConstValueNode> {}

interface Directive<A> extends NamedNode<Kind.DIRECTIVE> {
  readonly arguments?: ReadonlyArray<A> | undefined;
}
export interface DirectiveNode extends Directive<ArgumentNode> {}
export interface ConstDirectiveNode extends Directive<ConstArgumentNode> {}

export type TypeNode = NamedTypeNode | ListTypeNode | NonNullTypeNode;
export interface NamedTypeNode extends NamedNode<Kind.NAMED_TYPE> {}
export interface ListTypeNode extends Node<Kind.LIST_TYPE> {
  readonly type: TypeNode;
}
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

export type TypeSystemDefinitionNode = SchemaDefinitionNode | TypeDefinitionNode | DirectiveDefinitionNode;
export type TypeDefinitionNode =
  | ScalarTypeDefinitionNode | ObjectTypeDefinitionNode | InterfaceTypeDefinitionNode
  | UnionTypeDefinitionNode | EnumTypeDefinitionNode | InputObjectTypeDefinitionNode;

export interface SchemaDefinitionNode extends TypeSystemNode<Kind.SCHEMA_DEFINITION>, WithDescription {
  readonly operationTypes: ReadonlyArray<OperationTypeDefinitionNode>;
}

export interface OperationTypeDefinitionNode extends Node<Kind.OPERATION_TYPE_DEFINITION> {
  readonly operation: OperationTypeNode;
  readonly type: NamedTypeNode;
}

export interface ScalarTypeDefinitionNode extends NamedTypeSystemNode<Kind.SCALAR_TYPE_DEFINITION>, WithDescription {}
export interface ObjectTypeDefinitionNode extends CompositeTypeNode<Kind.OBJECT_TYPE_DEFINITION>, WithDescription {}
export interface InterfaceTypeDefinitionNode extends CompositeTypeNode<Kind.INTERFACE_TYPE_DEFINITION>, WithDescription {}
export interface UnionTypeDefinitionNode extends UnionType<Kind.UNION_TYPE_DEFINITION>, WithDescription {}
export interface EnumTypeDefinitionNode extends EnumType<Kind.ENUM_TYPE_DEFINITION>, WithDescription {}
export interface InputObjectTypeDefinitionNode extends InputObjectType<Kind.INPUT_OBJECT_TYPE_DEFINITION>, WithDescription {}

export interface FieldDefinitionNode extends NamedTypeSystemNode<Kind.FIELD_DEFINITION>, WithDescription {
  readonly arguments?: ReadonlyArray<InputValueDefinitionNode> | undefined;
  readonly type: TypeNode;
}

export interface InputValueDefinitionNode extends NamedTypeSystemNode<Kind.INPUT_VALUE_DEFINITION>, WithDescription {
  readonly type: TypeNode;
  readonly defaultValue?: ConstValueNode | undefined;
}

export interface EnumValueDefinitionNode extends NamedTypeSystemNode<Kind.ENUM_VALUE_DEFINITION>, WithDescription {}

export interface DirectiveDefinitionNode extends NamedTypeSystemNode<Kind.DIRECTIVE_DEFINITION>, WithDescription {
  readonly arguments?: ReadonlyArray<InputValueDefinitionNode> | undefined;
  readonly repeatable: boolean;
  readonly locations: ReadonlyArray<NameNode>;
}

export type TypeSystemExtensionNode = SchemaExtensionNode | TypeExtensionNode | DirectiveExtensionNode;
export type TypeExtensionNode =
  | ScalarTypeExtensionNode | ObjectTypeExtensionNode | InterfaceTypeExtensionNode
  | UnionTypeExtensionNode | EnumTypeExtensionNode | InputObjectTypeExtensionNode;

export interface SchemaExtensionNode extends TypeSystemNode<Kind.SCHEMA_EXTENSION> {
  readonly operationTypes?: ReadonlyArray<OperationTypeDefinitionNode> | undefined;
}

export interface ScalarTypeExtensionNode extends NamedTypeSystemNode<Kind.SCALAR_TYPE_EXTENSION> {}
export interface ObjectTypeExtensionNode extends CompositeTypeNode<Kind.OBJECT_TYPE_EXTENSION> {}
export interface InterfaceTypeExtensionNode extends CompositeTypeNode<Kind.INTERFACE_TYPE_EXTENSION> {}
export interface UnionTypeExtensionNode extends UnionType<Kind.UNION_TYPE_EXTENSION> {}
export interface EnumTypeExtensionNode extends EnumType<Kind.ENUM_TYPE_EXTENSION> {}
export interface InputObjectTypeExtensionNode extends InputObjectType<Kind.INPUT_OBJECT_TYPE_EXTENSION> {}
export interface DirectiveExtensionNode extends NamedTypeSystemNode<Kind.DIRECTIVE_EXTENSION> {}

export type SchemaCoordinateNode =
  | TypeCoordinateNode | MemberCoordinateNode | ArgumentCoordinateNode | DirectiveCoordinateNode | DirectiveArgumentCoordinateNode;

export interface TypeCoordinateNode extends NamedNode<Kind.TYPE_COORDINATE> {}
export interface MemberCoordinateNode extends NamedNode<Kind.MEMBER_COORDINATE> {
  readonly memberName: NameNode;
}
export interface ArgumentCoordinateNode extends NamedNode<Kind.ARGUMENT_COORDINATE> {
  readonly fieldName: NameNode;
  readonly argumentName: NameNode;
}
export interface DirectiveCoordinateNode extends NamedNode<Kind.DIRECTIVE_COORDINATE> {}
export interface DirectiveArgumentCoordinateNode extends NamedNode<Kind.DIRECTIVE_ARGUMENT_COORDINATE> {
  readonly argumentName: NameNode;
}

export interface TypedQueryDocumentNode<TResponseData = Record<string, any>, TRequestVariables = Record<string, any>>
  extends DocumentNode {
  readonly definitions: readonly ExecutableDefinitionNode[];
  __ensureTypesOfVariablesAndResultMatching?: (variables: TRequestVariables) => TResponseData;
}

export { Location, Token } from './source';
