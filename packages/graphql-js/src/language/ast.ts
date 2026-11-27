import { Kind } from './kinds';
import type { Location } from './source';

interface ASTLocation {
  readonly loc?: Location | undefined;
}
export type ASTNode =
  | NameNode
  | DocumentNode
  | OperationDefinitionNode
  | VariableDefinitionNode
  | VariableNode
  | SelectionSetNode
  | FieldNode
  | ArgumentNode
  | FragmentArgumentNode
  | FragmentSpreadNode
  | InlineFragmentNode
  | FragmentDefinitionNode
  | IntValueNode
  | FloatValueNode
  | StringValueNode
  | BooleanValueNode
  | NullValueNode
  | EnumValueNode
  | ListValueNode
  | ObjectValueNode
  | ObjectFieldNode
  | DirectiveNode
  | NamedTypeNode
  | ListTypeNode
  | NonNullTypeNode
  | SchemaDefinitionNode
  | OperationTypeDefinitionNode
  | ScalarTypeDefinitionNode
  | ObjectTypeDefinitionNode
  | FieldDefinitionNode
  | InputValueDefinitionNode
  | InterfaceTypeDefinitionNode
  | UnionTypeDefinitionNode
  | EnumTypeDefinitionNode
  | EnumValueDefinitionNode
  | InputObjectTypeDefinitionNode
  | DirectiveDefinitionNode
  | SchemaExtensionNode
  | ScalarTypeExtensionNode
  | ObjectTypeExtensionNode
  | InterfaceTypeExtensionNode
  | UnionTypeExtensionNode
  | EnumTypeExtensionNode
  | InputObjectTypeExtensionNode
  | DirectiveExtensionNode
  | TypeCoordinateNode
  | MemberCoordinateNode
  | ArgumentCoordinateNode
  | DirectiveCoordinateNode
  | DirectiveArgumentCoordinateNode;

export type ASTKindToNode = {
  [NodeT in ASTNode as NodeT['kind']]: NodeT;
};

export interface NameNode extends ASTLocation {
  readonly kind: typeof Kind.NAME;
  readonly value: string;
}

export interface DocumentNode extends ASTLocation {
  readonly kind: typeof Kind.DOCUMENT;
  readonly definitions: ReadonlyArray<DefinitionNode>;
  readonly tokenCount?: number | undefined;
}

export type DefinitionNode = ExecutableDefinitionNode | TypeSystemDefinitionNode | TypeSystemExtensionNode;

export type ExecutableDefinitionNode = OperationDefinitionNode | FragmentDefinitionNode;

export interface OperationDefinitionNode extends ASTLocation {
  readonly kind: typeof Kind.OPERATION_DEFINITION;
  readonly description?: StringValueNode | undefined;
  readonly operation: OperationTypeNode;
  readonly name?: NameNode | undefined;
  readonly variableDefinitions?: ReadonlyArray<VariableDefinitionNode> | undefined;
  readonly directives?: ReadonlyArray<DirectiveNode> | undefined;
  readonly selectionSet: SelectionSetNode;
}

export interface SubscriptionOperationDefinitionNode extends OperationDefinitionNode {
  readonly operation: (typeof OperationTypeNode)['SUBSCRIPTION'];
}

export const OperationTypeNode = { QUERY: 'query', MUTATION: 'mutation', SUBSCRIPTION: 'subscription' } as const;

export type OperationTypeNode = (typeof OperationTypeNode)[keyof typeof OperationTypeNode];

export interface VariableDefinitionNode extends ASTLocation {
  readonly kind: typeof Kind.VARIABLE_DEFINITION;
  readonly description?: StringValueNode | undefined;
  readonly variable: VariableNode;
  readonly type: TypeNode;
  readonly defaultValue?: ConstValueNode | undefined;
  readonly directives?: ReadonlyArray<ConstDirectiveNode> | undefined;
}

export interface VariableNode extends ASTLocation {
  readonly kind: typeof Kind.VARIABLE;
  readonly name: NameNode;
}

export interface SelectionSetNode extends ASTLocation {
  kind: typeof Kind.SELECTION_SET;
  selections: ReadonlyArray<SelectionNode>;
}

export type SelectionNode = FieldNode | FragmentSpreadNode | InlineFragmentNode;

export interface FieldNode extends ASTLocation {
  readonly kind: typeof Kind.FIELD;
  readonly alias?: NameNode | undefined;
  readonly name: NameNode;
  readonly arguments?: ReadonlyArray<ArgumentNode> | undefined;
  readonly directives?: ReadonlyArray<DirectiveNode> | undefined;
  readonly selectionSet?: SelectionSetNode | undefined;
}

export interface ArgumentNode extends ASTLocation {
  readonly kind: typeof Kind.ARGUMENT;
  readonly name: NameNode;
  readonly value: ValueNode;
}

export interface ConstArgumentNode extends ASTLocation {
  readonly kind: typeof Kind.ARGUMENT;
  readonly name: NameNode;
  readonly value: ConstValueNode;
}

export interface FragmentArgumentNode extends ASTLocation {
  readonly kind: typeof Kind.FRAGMENT_ARGUMENT;
  readonly name: NameNode;
  readonly value: ValueNode;
}

export interface FragmentSpreadNode extends ASTLocation {
  readonly kind: typeof Kind.FRAGMENT_SPREAD;
  readonly name: NameNode;
  readonly arguments?: ReadonlyArray<FragmentArgumentNode> | undefined;
  readonly directives?: ReadonlyArray<DirectiveNode> | undefined;
}

export interface InlineFragmentNode extends ASTLocation {
  readonly kind: typeof Kind.INLINE_FRAGMENT;
  readonly typeCondition?: NamedTypeNode | undefined;
  readonly directives?: ReadonlyArray<DirectiveNode> | undefined;
  readonly selectionSet: SelectionSetNode;
}

export interface FragmentDefinitionNode extends ASTLocation {
  readonly kind: typeof Kind.FRAGMENT_DEFINITION;
  readonly description?: StringValueNode | undefined;
  readonly name: NameNode;
  readonly variableDefinitions?: ReadonlyArray<VariableDefinitionNode> | undefined;
  readonly typeCondition: NamedTypeNode;
  readonly directives?: ReadonlyArray<DirectiveNode> | undefined;
  readonly selectionSet: SelectionSetNode;
}

export type ValueNode =
  | VariableNode
  | IntValueNode
  | FloatValueNode
  | StringValueNode
  | BooleanValueNode
  | NullValueNode
  | EnumValueNode
  | ListValueNode
  | ObjectValueNode;

export type ConstValueNode =
  | IntValueNode
  | FloatValueNode
  | StringValueNode
  | BooleanValueNode
  | NullValueNode
  | EnumValueNode
  | ConstListValueNode
  | ConstObjectValueNode;

export interface IntValueNode extends ASTLocation {
  readonly kind: typeof Kind.INT;
  readonly value: string;
}

export interface FloatValueNode extends ASTLocation {
  readonly kind: typeof Kind.FLOAT;
  readonly value: string;
}

export interface StringValueNode extends ASTLocation {
  readonly kind: typeof Kind.STRING;
  readonly value: string;
  readonly block?: boolean | undefined;
}

export interface BooleanValueNode extends ASTLocation {
  readonly kind: typeof Kind.BOOLEAN;
  readonly value: boolean;
}

export interface NullValueNode extends ASTLocation {
  readonly kind: typeof Kind.NULL;
}

export interface EnumValueNode extends ASTLocation {
  readonly kind: typeof Kind.ENUM;
  readonly value: string;
}

export interface ListValueNode extends ASTLocation {
  readonly kind: typeof Kind.LIST;
  readonly values: ReadonlyArray<ValueNode>;
}

export interface ConstListValueNode extends ASTLocation {
  readonly kind: typeof Kind.LIST;
  readonly values: ReadonlyArray<ConstValueNode>;
}

export interface ObjectValueNode extends ASTLocation {
  readonly kind: typeof Kind.OBJECT;
  readonly fields: ReadonlyArray<ObjectFieldNode>;
}

export interface ConstObjectValueNode extends ASTLocation {
  readonly kind: typeof Kind.OBJECT;
  readonly fields: ReadonlyArray<ConstObjectFieldNode>;
}

export interface ObjectFieldNode extends ASTLocation {
  readonly kind: typeof Kind.OBJECT_FIELD;
  readonly name: NameNode;
  readonly value: ValueNode;
}

export interface ConstObjectFieldNode extends ASTLocation {
  readonly kind: typeof Kind.OBJECT_FIELD;
  readonly name: NameNode;
  readonly value: ConstValueNode;
}

export interface DirectiveNode extends ASTLocation {
  readonly kind: typeof Kind.DIRECTIVE;
  readonly name: NameNode;
  readonly arguments?: ReadonlyArray<ArgumentNode> | undefined;
}

export interface ConstDirectiveNode extends ASTLocation {
  readonly kind: typeof Kind.DIRECTIVE;
  readonly name: NameNode;
  readonly arguments?: ReadonlyArray<ConstArgumentNode> | undefined;
}

export type TypeNode = NamedTypeNode | ListTypeNode | NonNullTypeNode;

export interface NamedTypeNode extends ASTLocation {
  readonly kind: typeof Kind.NAMED_TYPE;
  readonly name: NameNode;
}

export interface ListTypeNode extends ASTLocation {
  readonly kind: typeof Kind.LIST_TYPE;
  readonly type: TypeNode;
}

export interface NonNullTypeNode extends ASTLocation {
  readonly kind: typeof Kind.NON_NULL_TYPE;
  readonly type: NamedTypeNode | ListTypeNode;
}

export type TypeSystemDefinitionNode = SchemaDefinitionNode | TypeDefinitionNode | DirectiveDefinitionNode;

export interface SchemaDefinitionNode extends ASTLocation {
  readonly kind: typeof Kind.SCHEMA_DEFINITION;
  readonly description?: StringValueNode | undefined;
  readonly directives?: ReadonlyArray<ConstDirectiveNode> | undefined;
  readonly operationTypes: ReadonlyArray<OperationTypeDefinitionNode>;
}

export interface OperationTypeDefinitionNode extends ASTLocation {
  readonly kind: typeof Kind.OPERATION_TYPE_DEFINITION;
  readonly operation: OperationTypeNode;
  readonly type: NamedTypeNode;
}

export type TypeDefinitionNode =
  | ScalarTypeDefinitionNode
  | ObjectTypeDefinitionNode
  | InterfaceTypeDefinitionNode
  | UnionTypeDefinitionNode
  | EnumTypeDefinitionNode
  | InputObjectTypeDefinitionNode;

export interface ScalarTypeDefinitionNode extends ASTLocation {
  readonly kind: typeof Kind.SCALAR_TYPE_DEFINITION;
  readonly description?: StringValueNode | undefined;
  readonly name: NameNode;
  readonly directives?: ReadonlyArray<ConstDirectiveNode> | undefined;
}

export interface ObjectTypeDefinitionNode extends ASTLocation {
  readonly kind: typeof Kind.OBJECT_TYPE_DEFINITION;
  readonly description?: StringValueNode | undefined;
  readonly name: NameNode;
  readonly interfaces?: ReadonlyArray<NamedTypeNode> | undefined;
  readonly directives?: ReadonlyArray<ConstDirectiveNode> | undefined;
  readonly fields?: ReadonlyArray<FieldDefinitionNode> | undefined;
}

export interface FieldDefinitionNode extends ASTLocation {
  readonly kind: typeof Kind.FIELD_DEFINITION;
  readonly description?: StringValueNode | undefined;
  readonly name: NameNode;
  readonly arguments?: ReadonlyArray<InputValueDefinitionNode> | undefined;
  readonly type: TypeNode;
  readonly directives?: ReadonlyArray<ConstDirectiveNode> | undefined;
}

export interface InputValueDefinitionNode extends ASTLocation {
  readonly kind: typeof Kind.INPUT_VALUE_DEFINITION;
  readonly description?: StringValueNode | undefined;
  readonly name: NameNode;
  readonly type: TypeNode;
  readonly defaultValue?: ConstValueNode | undefined;
  readonly directives?: ReadonlyArray<ConstDirectiveNode> | undefined;
}

export interface InterfaceTypeDefinitionNode extends ASTLocation {
  readonly kind: typeof Kind.INTERFACE_TYPE_DEFINITION;
  readonly description?: StringValueNode | undefined;
  readonly name: NameNode;
  readonly interfaces?: ReadonlyArray<NamedTypeNode> | undefined;
  readonly directives?: ReadonlyArray<ConstDirectiveNode> | undefined;
  readonly fields?: ReadonlyArray<FieldDefinitionNode> | undefined;
}

export interface UnionTypeDefinitionNode extends ASTLocation {
  readonly kind: typeof Kind.UNION_TYPE_DEFINITION;
  readonly description?: StringValueNode | undefined;
  readonly name: NameNode;
  readonly directives?: ReadonlyArray<ConstDirectiveNode> | undefined;
  readonly types?: ReadonlyArray<NamedTypeNode> | undefined;
}

export interface EnumTypeDefinitionNode extends ASTLocation {
  readonly kind: typeof Kind.ENUM_TYPE_DEFINITION;
  readonly description?: StringValueNode | undefined;
  readonly name: NameNode;
  readonly directives?: ReadonlyArray<ConstDirectiveNode> | undefined;
  readonly values?: ReadonlyArray<EnumValueDefinitionNode> | undefined;
}

export interface EnumValueDefinitionNode extends ASTLocation {
  readonly kind: typeof Kind.ENUM_VALUE_DEFINITION;
  readonly description?: StringValueNode | undefined;
  readonly name: NameNode;
  readonly directives?: ReadonlyArray<ConstDirectiveNode> | undefined;
}

export interface InputObjectTypeDefinitionNode extends ASTLocation {
  readonly kind: typeof Kind.INPUT_OBJECT_TYPE_DEFINITION;
  readonly description?: StringValueNode | undefined;
  readonly name: NameNode;
  readonly directives?: ReadonlyArray<ConstDirectiveNode> | undefined;
  readonly fields?: ReadonlyArray<InputValueDefinitionNode> | undefined;
}

export interface DirectiveDefinitionNode extends ASTLocation {
  readonly kind: typeof Kind.DIRECTIVE_DEFINITION;
  readonly description?: StringValueNode | undefined;
  readonly name: NameNode;
  readonly arguments?: ReadonlyArray<InputValueDefinitionNode> | undefined;
  readonly directives?: ReadonlyArray<ConstDirectiveNode> | undefined;
  readonly repeatable: boolean;
  readonly locations: ReadonlyArray<NameNode>;
}

export type TypeSystemExtensionNode = SchemaExtensionNode | TypeExtensionNode | DirectiveExtensionNode;

export interface SchemaExtensionNode extends ASTLocation {
  readonly kind: typeof Kind.SCHEMA_EXTENSION;
  readonly directives?: ReadonlyArray<ConstDirectiveNode> | undefined;
  readonly operationTypes?: ReadonlyArray<OperationTypeDefinitionNode> | undefined;
}

export type TypeExtensionNode =
  | ScalarTypeExtensionNode
  | ObjectTypeExtensionNode
  | InterfaceTypeExtensionNode
  | UnionTypeExtensionNode
  | EnumTypeExtensionNode
  | InputObjectTypeExtensionNode;

export interface ScalarTypeExtensionNode extends ASTLocation {
  readonly kind: typeof Kind.SCALAR_TYPE_EXTENSION;
  readonly name: NameNode;
  readonly directives?: ReadonlyArray<ConstDirectiveNode> | undefined;
}

export interface ObjectTypeExtensionNode extends ASTLocation {
  readonly kind: typeof Kind.OBJECT_TYPE_EXTENSION;
  readonly name: NameNode;
  readonly interfaces?: ReadonlyArray<NamedTypeNode> | undefined;
  readonly directives?: ReadonlyArray<ConstDirectiveNode> | undefined;
  readonly fields?: ReadonlyArray<FieldDefinitionNode> | undefined;
}

export interface InterfaceTypeExtensionNode extends ASTLocation {
  readonly kind: typeof Kind.INTERFACE_TYPE_EXTENSION;
  readonly name: NameNode;
  readonly interfaces?: ReadonlyArray<NamedTypeNode> | undefined;
  readonly directives?: ReadonlyArray<ConstDirectiveNode> | undefined;
  readonly fields?: ReadonlyArray<FieldDefinitionNode> | undefined;
}

export interface UnionTypeExtensionNode extends ASTLocation {
  readonly kind: typeof Kind.UNION_TYPE_EXTENSION;
  readonly name: NameNode;
  readonly directives?: ReadonlyArray<ConstDirectiveNode> | undefined;
  readonly types?: ReadonlyArray<NamedTypeNode> | undefined;
}

export interface EnumTypeExtensionNode extends ASTLocation {
  readonly kind: typeof Kind.ENUM_TYPE_EXTENSION;
  readonly name: NameNode;
  readonly directives?: ReadonlyArray<ConstDirectiveNode> | undefined;
  readonly values?: ReadonlyArray<EnumValueDefinitionNode> | undefined;
}

export interface InputObjectTypeExtensionNode extends ASTLocation {
  readonly kind: typeof Kind.INPUT_OBJECT_TYPE_EXTENSION;
  readonly name: NameNode;
  readonly directives?: ReadonlyArray<ConstDirectiveNode> | undefined;
  readonly fields?: ReadonlyArray<InputValueDefinitionNode> | undefined;
}

export interface DirectiveExtensionNode extends ASTLocation {
  readonly kind: typeof Kind.DIRECTIVE_EXTENSION;
  readonly name: NameNode;
  readonly directives?: ReadonlyArray<ConstDirectiveNode> | undefined;
}

export type SchemaCoordinateNode =
  | TypeCoordinateNode
  | MemberCoordinateNode
  | ArgumentCoordinateNode
  | DirectiveCoordinateNode
  | DirectiveArgumentCoordinateNode;

export interface TypeCoordinateNode extends ASTLocation {
  readonly kind: typeof Kind.TYPE_COORDINATE;
  readonly name: NameNode;
}

export interface MemberCoordinateNode extends ASTLocation {
  readonly kind: typeof Kind.MEMBER_COORDINATE;
  readonly name: NameNode;
  readonly memberName: NameNode;
}

export interface ArgumentCoordinateNode extends ASTLocation {
  readonly kind: typeof Kind.ARGUMENT_COORDINATE;
  readonly name: NameNode;
  readonly fieldName: NameNode;
  readonly argumentName: NameNode;
}

export interface DirectiveCoordinateNode extends ASTLocation {
  readonly kind: typeof Kind.DIRECTIVE_COORDINATE;
  readonly name: NameNode;
}

export interface DirectiveArgumentCoordinateNode extends ASTLocation {
  readonly kind: typeof Kind.DIRECTIVE_ARGUMENT_COORDINATE;
  readonly name: NameNode;
  readonly argumentName: NameNode;
}

export interface TypedQueryDocumentNode<TResponseData = Record<string, any>, TRequestVariables = Record<string, any>>
  extends DocumentNode {
  readonly definitions: readonly ExecutableDefinitionNode[];
  __ensureTypesOfVariablesAndResultMatching?: (variables: TRequestVariables) => TResponseData;
}

export { Location, Token } from './source';
