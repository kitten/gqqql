// @ref LLP 0003#ast-shape
export type { FeatureSettings } from './features';

export { Kind } from './kind';
import { Kind } from './kind';
import { sharedArray } from './internal';
/** A query, mutation or subscription. */
export type OperationKind = 'query' | 'mutation' | 'subscription';
/** The shared empty list for AST fields. */
export const EMPTY: readonly never[] = sharedArray([]);

/** Definitions in source order, limited to operations and fragments by default. */
export interface Document<
  Definition extends ExecutableDefinition | TypeSystemDefinition = ExecutableDefinition,
> {
  readonly kind: typeof Kind.Document;
  readonly definitions: readonly Definition[];
}

/** An operation or named fragment definition. */
export type ExecutableDefinition = Operation | Fragment;

/** A query, mutation or subscription with its variables and root selections. */
export interface Operation {
  readonly kind: typeof Kind.Operation;
  readonly operation: OperationKind;
  readonly name: string | null;
  readonly description: StringValue | null;
  readonly variables: readonly VariableDefinition[];
  readonly directives: readonly Directive[];
  readonly selectionSet: SelectionSet;
}

/** A named selection set with a type condition. */
export interface Fragment {
  readonly kind: typeof Kind.Fragment;
  readonly name: string;
  readonly description: StringValue | null;
  readonly variables: readonly VariableDefinition[];
  readonly typeCondition: string;
  readonly directives: readonly Directive[];
  readonly selectionSet: SelectionSet;
}

/** A variable declaration with a type and optional default value. */
export interface VariableDefinition {
  readonly kind: typeof Kind.VariableDefinition;
  readonly name: string;
  readonly description: StringValue | null;
  readonly type: TypeRef;
  readonly defaultValue: ConstValue | null;
  readonly directives: readonly Directive<ConstValue>[];
}

/** An ordered group of selections inside braces. */
export interface SelectionSet {
  readonly kind: typeof Kind.SelectionSet;
  readonly selections: readonly Selection[];
}

/** A field, fragment spread or inline fragment in a selection set. */
export type Selection = Field | FragmentSpread | InlineFragment;

/** A field selection with an optional alias, arguments and nested selections. */
export interface Field {
  readonly kind: typeof Kind.Field;
  readonly name: string;
  readonly alias: string | null;
  readonly arguments: readonly Argument[];
  readonly directives: readonly Directive[];
  readonly selectionSet: SelectionSet | null;
}

/** A spread of a named fragment with optional arguments and directives. */
export interface FragmentSpread {
  readonly kind: typeof Kind.FragmentSpread;
  readonly name: string;
  readonly arguments: readonly Argument[];
  readonly directives: readonly Directive[];
}

/** A group of selections with an optional type condition. */
export interface InlineFragment {
  readonly kind: typeof Kind.InlineFragment;
  readonly typeCondition: string | null;
  readonly directives: readonly Directive[];
  readonly selectionSet: SelectionSet;
}

/** A named input supplied to a field, directive or fragment spread. */
export interface Argument<T extends Value = Value> {
  readonly kind: typeof Kind.Argument;
  readonly name: string;
  readonly value: T;
}

/** A directive application and its arguments. */
export interface Directive<T extends Value = Value> {
  readonly kind: typeof Kind.Directive;
  readonly name: string;
  readonly arguments: readonly Argument<T>[];
}

/** A decoded string with a flag for block string syntax. */
export interface StringValue {
  readonly kind: typeof Kind.String;
  readonly value: string;
  readonly block: boolean;
}

/** A scalar, enum or null literal. Numbers retain their original spelling. */
export type LeafValue =
  | StringValue
  | { readonly kind: typeof Kind.Int; readonly value: string }
  | { readonly kind: typeof Kind.Float; readonly value: string }
  | { readonly kind: typeof Kind.Boolean; readonly value: boolean }
  | { readonly kind: typeof Kind.Null }
  | { readonly kind: typeof Kind.Enum; readonly value: string };

/** A variable reference whose name omits the leading `$`. */
export interface Variable {
  readonly kind: typeof Kind.Variable;
  readonly name: string;
}

/** An ordered list of input values. */
export interface ListValue<T = Value> {
  readonly kind: typeof Kind.List;
  readonly items: readonly T[];
}

/** An input object literal with its fields in source order. */
export interface ObjectValue<T = Value> {
  readonly kind: typeof Kind.Object;
  readonly fields: readonly ObjectField<T>[];
}

/** A named entry in an input object literal. */
export interface ObjectField<T = Value> {
  readonly kind: typeof Kind.ObjectField;
  readonly name: string;
  readonly value: T;
}

/** An input expression that can contain variable references. */
export type Value = LeafValue | Variable | ListValue | ObjectValue;
/** An input literal with no variable references at any depth. */
export type ConstValue = LeafValue | ListValue<ConstValue> | ObjectValue<ConstValue>;

/** A reference to a schema type by name. */
export interface NamedType {
  readonly kind: typeof Kind.NamedType;
  readonly name: string;
}

/** A list type wrapping its element type. */
export interface ListType {
  readonly kind: typeof Kind.ListType;
  readonly type: TypeRef;
}

/** A non-null wrapper around a named type or list. */
export interface NonNullType {
  readonly kind: typeof Kind.NonNullType;
  readonly type: NamedType | ListType;
}

/** A named type reference with any list and non-null wrappers. */
export type TypeRef = NamedType | ListType | NonNullType;

/** A parsed schema coordinate such as `Query.user(id:)`. */
export type SchemaCoordinate =
  | { readonly kind: typeof Kind.TypeCoordinate; readonly name: string }
  | { readonly kind: typeof Kind.MemberCoordinate; readonly type: string; readonly member: string }
  | {
      readonly kind: typeof Kind.ArgumentCoordinate;
      readonly type: string;
      readonly member: string;
      readonly argument: string;
    }
  | { readonly kind: typeof Kind.DirectiveCoordinate; readonly name: string }
  | {
      readonly kind: typeof Kind.DirectiveArgumentCoordinate;
      readonly name: string;
      readonly argument: string;
    };

/** An SDL document containing type system definitions and extensions. */
export interface SchemaDocument {
  readonly kind: typeof Kind.SchemaDocument;
  readonly definitions: readonly TypeSystemDefinition[];
}

interface Described {
  readonly description: StringValue | null;
}

interface WithConstDirectives {
  readonly directives: readonly Directive<ConstValue>[];
}

interface TypeDefinition extends Described, WithConstDirectives {
  readonly name: string;
  readonly extension: boolean;
}

/** The root object type name for an operation kind. */
export interface RootOperation {
  readonly kind: typeof Kind.RootOperation;
  readonly operation: OperationKind;
  readonly type: string;
}

/** A schema definition or extension declaring root operations and directives. */
export interface SchemaDefinition extends Described, WithConstDirectives {
  readonly kind: typeof Kind.Schema;
  readonly extension: boolean;
  readonly operations: readonly RootOperation[];
}

/** A scalar definition or extension in SDL. */
export interface ScalarType extends TypeDefinition {
  readonly kind: typeof Kind.ScalarType;
}

/** An object definition or extension with fields and implemented interfaces. */
export interface ObjectType extends TypeDefinition {
  readonly kind: typeof Kind.ObjectType;
  readonly interfaces: readonly string[];
  readonly fields: readonly FieldDefinition[];
}

/** An interface definition or extension with fields and inherited interfaces. */
export interface InterfaceType extends TypeDefinition {
  readonly kind: typeof Kind.InterfaceType;
  readonly interfaces: readonly string[];
  readonly fields: readonly FieldDefinition[];
}

/** A union definition or extension listing member type names. */
export interface UnionType extends TypeDefinition {
  readonly kind: typeof Kind.UnionType;
  readonly members: readonly string[];
}

/** An enum definition or extension listing its values. */
export interface EnumType extends TypeDefinition {
  readonly kind: typeof Kind.EnumType;
  readonly values: readonly EnumValueDefinition[];
}

/** An input object definition or extension and its fields. */
export interface InputObjectType extends TypeDefinition {
  readonly kind: typeof Kind.InputObjectType;
  readonly fields: readonly InputValueDefinition[];
}

/** A field declaration on an object or interface, including its arguments and result type. */
export interface FieldDefinition extends Described, WithConstDirectives {
  readonly kind: typeof Kind.FieldDefinition;
  readonly name: string;
  readonly arguments: readonly InputValueDefinition[];
  readonly type: TypeRef;
}

/** An argument or input field declaration with a type and optional default. */
export interface InputValueDefinition extends Described, WithConstDirectives {
  readonly kind: typeof Kind.InputValueDefinition;
  readonly name: string;
  readonly type: TypeRef;
  readonly defaultValue: ConstValue | null;
}

/** A named value declared in an enum. */
export interface EnumValueDefinition extends Described, WithConstDirectives {
  readonly kind: typeof Kind.EnumValueDefinition;
  readonly name: string;
}

/** A directive definition or extension with its arguments, repeatability and locations. */
export interface DirectiveDefinition extends TypeDefinition {
  readonly kind: typeof Kind.DirectiveDefinition;
  readonly arguments: readonly InputValueDefinition[];
  readonly repeatable: boolean;
  readonly locations: readonly string[];
}

/** An SDL definition or extension of a schema, type or directive. */
export type TypeSystemDefinition =
  | SchemaDefinition
  | ScalarType
  | ObjectType
  | InterfaceType
  | UnionType
  | EnumType
  | InputObjectType
  | DirectiveDefinition;

/** Any node in a native GraphQL syntax tree. */
export type Node =
  | Document<ExecutableDefinition | TypeSystemDefinition>
  | ExecutableDefinition
  | VariableDefinition
  | SelectionSet
  | Selection
  | Argument
  | Directive
  | Value
  | ObjectField
  | TypeRef
  | SchemaCoordinate
  | SchemaDocument
  | TypeSystemDefinition
  | RootOperation
  | FieldDefinition
  | InputValueDefinition
  | EnumValueDefinition;

/** Checks whether a node defines an operation or named fragment. */
export function isExecutableDefinition(node: Node): node is ExecutableDefinition {
  return node.kind === Kind.Operation || node.kind === Kind.Fragment;
}

/** Checks whether a node is a field selection, fragment spread or inline fragment. */
export function isSelection(node: Node): node is Selection {
  return (
    node.kind === Kind.Field ||
    node.kind === Kind.FragmentSpread ||
    node.kind === Kind.InlineFragment
  );
}
