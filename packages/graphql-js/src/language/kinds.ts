/** The string tags that identify GraphQL syntax nodes. */
export const Kind = {
  ARGUMENT: 'Argument',
  ARGUMENT_COORDINATE: 'ArgumentCoordinate',
  BOOLEAN: 'BooleanValue',
  DIRECTIVE: 'Directive',
  DIRECTIVE_ARGUMENT_COORDINATE: 'DirectiveArgumentCoordinate',
  DIRECTIVE_COORDINATE: 'DirectiveCoordinate',
  DIRECTIVE_DEFINITION: 'DirectiveDefinition',
  DIRECTIVE_EXTENSION: 'DirectiveExtension',
  DOCUMENT: 'Document',
  ENUM: 'EnumValue',
  ENUM_TYPE_DEFINITION: 'EnumTypeDefinition',
  ENUM_TYPE_EXTENSION: 'EnumTypeExtension',
  ENUM_VALUE_DEFINITION: 'EnumValueDefinition',
  FIELD: 'Field',
  FIELD_DEFINITION: 'FieldDefinition',
  FLOAT: 'FloatValue',
  FRAGMENT_ARGUMENT: 'FragmentArgument',
  FRAGMENT_DEFINITION: 'FragmentDefinition',
  FRAGMENT_SPREAD: 'FragmentSpread',
  INLINE_FRAGMENT: 'InlineFragment',
  INPUT_OBJECT_TYPE_DEFINITION: 'InputObjectTypeDefinition',
  INPUT_OBJECT_TYPE_EXTENSION: 'InputObjectTypeExtension',
  INPUT_VALUE_DEFINITION: 'InputValueDefinition',
  INT: 'IntValue',
  INTERFACE_TYPE_DEFINITION: 'InterfaceTypeDefinition',
  INTERFACE_TYPE_EXTENSION: 'InterfaceTypeExtension',
  LIST: 'ListValue',
  LIST_TYPE: 'ListType',
  MEMBER_COORDINATE: 'MemberCoordinate',
  NAME: 'Name',
  NAMED_TYPE: 'NamedType',
  NON_NULL_TYPE: 'NonNullType',
  NULL: 'NullValue',
  OBJECT: 'ObjectValue',
  OBJECT_FIELD: 'ObjectField',
  OBJECT_TYPE_DEFINITION: 'ObjectTypeDefinition',
  OBJECT_TYPE_EXTENSION: 'ObjectTypeExtension',
  OPERATION_DEFINITION: 'OperationDefinition',
  OPERATION_TYPE_DEFINITION: 'OperationTypeDefinition',
  SCALAR_TYPE_DEFINITION: 'ScalarTypeDefinition',
  SCALAR_TYPE_EXTENSION: 'ScalarTypeExtension',
  SCHEMA_DEFINITION: 'SchemaDefinition',
  SCHEMA_EXTENSION: 'SchemaExtension',
  SELECTION_SET: 'SelectionSet',
  STRING: 'StringValue',
  TYPE_COORDINATE: 'TypeCoordinate',
  UNION_TYPE_DEFINITION: 'UnionTypeDefinition',
  UNION_TYPE_EXTENSION: 'UnionTypeExtension',
  VARIABLE: 'Variable',
  VARIABLE_DEFINITION: 'VariableDefinition',
} as const;
export type Kind = (typeof Kind)[keyof typeof Kind];

export namespace Kind {
  export type NAME = (typeof Kind)['NAME'];
  export type DOCUMENT = (typeof Kind)['DOCUMENT'];
  export type OPERATION_DEFINITION = (typeof Kind)['OPERATION_DEFINITION'];
  export type VARIABLE_DEFINITION = (typeof Kind)['VARIABLE_DEFINITION'];
  export type SELECTION_SET = (typeof Kind)['SELECTION_SET'];
  export type FIELD = (typeof Kind)['FIELD'];
  export type ARGUMENT = (typeof Kind)['ARGUMENT'];
  export type FRAGMENT_ARGUMENT = (typeof Kind)['FRAGMENT_ARGUMENT'];
  export type FRAGMENT_SPREAD = (typeof Kind)['FRAGMENT_SPREAD'];
  export type INLINE_FRAGMENT = (typeof Kind)['INLINE_FRAGMENT'];
  export type FRAGMENT_DEFINITION = (typeof Kind)['FRAGMENT_DEFINITION'];
  export type VARIABLE = (typeof Kind)['VARIABLE'];
  export type INT = (typeof Kind)['INT'];
  export type FLOAT = (typeof Kind)['FLOAT'];
  export type STRING = (typeof Kind)['STRING'];
  export type BOOLEAN = (typeof Kind)['BOOLEAN'];
  export type NULL = (typeof Kind)['NULL'];
  export type ENUM = (typeof Kind)['ENUM'];
  export type LIST = (typeof Kind)['LIST'];
  export type OBJECT = (typeof Kind)['OBJECT'];
  export type OBJECT_FIELD = (typeof Kind)['OBJECT_FIELD'];
  export type DIRECTIVE = (typeof Kind)['DIRECTIVE'];
  export type NAMED_TYPE = (typeof Kind)['NAMED_TYPE'];
  export type LIST_TYPE = (typeof Kind)['LIST_TYPE'];
  export type NON_NULL_TYPE = (typeof Kind)['NON_NULL_TYPE'];
  export type SCHEMA_DEFINITION = (typeof Kind)['SCHEMA_DEFINITION'];
  export type OPERATION_TYPE_DEFINITION = (typeof Kind)['OPERATION_TYPE_DEFINITION'];
  export type SCALAR_TYPE_DEFINITION = (typeof Kind)['SCALAR_TYPE_DEFINITION'];
  export type OBJECT_TYPE_DEFINITION = (typeof Kind)['OBJECT_TYPE_DEFINITION'];
  export type FIELD_DEFINITION = (typeof Kind)['FIELD_DEFINITION'];
  export type INPUT_VALUE_DEFINITION = (typeof Kind)['INPUT_VALUE_DEFINITION'];
  export type INTERFACE_TYPE_DEFINITION = (typeof Kind)['INTERFACE_TYPE_DEFINITION'];
  export type UNION_TYPE_DEFINITION = (typeof Kind)['UNION_TYPE_DEFINITION'];
  export type ENUM_TYPE_DEFINITION = (typeof Kind)['ENUM_TYPE_DEFINITION'];
  export type ENUM_VALUE_DEFINITION = (typeof Kind)['ENUM_VALUE_DEFINITION'];
  export type INPUT_OBJECT_TYPE_DEFINITION = (typeof Kind)['INPUT_OBJECT_TYPE_DEFINITION'];
  export type DIRECTIVE_DEFINITION = (typeof Kind)['DIRECTIVE_DEFINITION'];
  export type SCHEMA_EXTENSION = (typeof Kind)['SCHEMA_EXTENSION'];
  export type DIRECTIVE_EXTENSION = (typeof Kind)['DIRECTIVE_EXTENSION'];
  export type SCALAR_TYPE_EXTENSION = (typeof Kind)['SCALAR_TYPE_EXTENSION'];
  export type OBJECT_TYPE_EXTENSION = (typeof Kind)['OBJECT_TYPE_EXTENSION'];
  export type INTERFACE_TYPE_EXTENSION = (typeof Kind)['INTERFACE_TYPE_EXTENSION'];
  export type UNION_TYPE_EXTENSION = (typeof Kind)['UNION_TYPE_EXTENSION'];
  export type ENUM_TYPE_EXTENSION = (typeof Kind)['ENUM_TYPE_EXTENSION'];
  export type INPUT_OBJECT_TYPE_EXTENSION = (typeof Kind)['INPUT_OBJECT_TYPE_EXTENSION'];
  export type TYPE_COORDINATE = (typeof Kind)['TYPE_COORDINATE'];
  export type MEMBER_COORDINATE = (typeof Kind)['MEMBER_COORDINATE'];
  export type ARGUMENT_COORDINATE = (typeof Kind)['ARGUMENT_COORDINATE'];
  export type DIRECTIVE_COORDINATE = (typeof Kind)['DIRECTIVE_COORDINATE'];
  export type DIRECTIVE_ARGUMENT_COORDINATE = (typeof Kind)['DIRECTIVE_ARGUMENT_COORDINATE'];
}
