// @ref LLP 0003#ast-shape
/** @internal */
export { fragmentArgumentsOption, requiresFragmentArguments, requiresIncrementalDelivery, resolveFeatures, type FeatureProfile, type FeatureSettings } from './features';

export { Kind } from './kind';
import { Kind } from './kind';
export type OperationKind = 'query' | 'mutation' | 'subscription';
export const EMPTY: readonly never[] = Object.freeze([]);

export interface Document<Definition extends ExecutableDefinition | TypeSystemDefinition = ExecutableDefinition> {
  readonly kind: typeof Kind.Document;
  readonly definitions: readonly Definition[];
}


class ExecutableRecord implements Document {
  declare readonly kind: typeof Kind.Document;
  declare readonly definitions: readonly ExecutableDefinition[];

  constructor(definitions: readonly ExecutableDefinition[]) {
    return { kind: Kind.Document, definitions };
  }
}

class ExecutableRoot extends ExecutableRecord {
  #seen = false;

  static observe(document: Document<ExecutableDefinition | TypeSystemDefinition>): boolean {
    if (!(#seen in document)) return false;
    if (document.#seen) return true;
    document.#seen = true;
    return false;
  }
}

Object.defineProperty(Kind, Symbol.for('gqqql.ast.executableRoot'), { value: ExecutableRoot });

export type ExecutableDefinition = Operation | Fragment;

export interface Operation {
  readonly kind: typeof Kind.Operation;
  readonly operation: OperationKind;
  readonly name: string | null;
  readonly description: StringValue | null;
  readonly variables: readonly VariableDefinition[];
  readonly directives: readonly Directive[];
  readonly selectionSet: SelectionSet;
}

export interface Fragment {
  readonly kind: typeof Kind.Fragment;
  readonly name: string;
  readonly description: StringValue | null;
  readonly variables: readonly VariableDefinition[];
  readonly typeCondition: string;
  readonly directives: readonly Directive[];
  readonly selectionSet: SelectionSet;
}

export interface VariableDefinition {
  readonly kind: typeof Kind.VariableDefinition;
  readonly name: string;
  readonly description: StringValue | null;
  readonly type: TypeRef;
  readonly defaultValue: ConstValue | null;
  readonly directives: readonly Directive<ConstValue>[];
}

export interface SelectionSet {
  readonly kind: typeof Kind.SelectionSet;
  readonly selections: readonly Selection[];
}

export type Selection = Field | FragmentSpread | InlineFragment;

export interface Field {
  readonly kind: typeof Kind.Field;
  readonly name: string;
  readonly alias: string | null;
  readonly arguments: readonly Argument[];
  readonly directives: readonly Directive[];
  readonly selectionSet: SelectionSet | null;
}

export interface FragmentSpread {
  readonly kind: typeof Kind.FragmentSpread;
  readonly name: string;
  readonly arguments: readonly Argument[];
  readonly directives: readonly Directive[];
}

export interface InlineFragment {
  readonly kind: typeof Kind.InlineFragment;
  readonly typeCondition: string | null;
  readonly directives: readonly Directive[];
  readonly selectionSet: SelectionSet;
}

export interface Argument<T extends Value = Value> {
  readonly kind: typeof Kind.Argument;
  readonly name: string;
  readonly value: T;
}

export interface Directive<T extends Value = Value> {
  readonly kind: typeof Kind.Directive;
  readonly name: string;
  readonly arguments: readonly Argument<T>[];
}

export interface StringValue {
  readonly kind: typeof Kind.String;
  readonly value: string;
  readonly block: boolean;
}

export type LeafValue =
  | StringValue
  | { readonly kind: typeof Kind.Int; readonly value: string }
  | { readonly kind: typeof Kind.Float; readonly value: string }
  | { readonly kind: typeof Kind.Boolean; readonly value: boolean }
  | { readonly kind: typeof Kind.Null }
  | { readonly kind: typeof Kind.Enum; readonly value: string };

export interface Variable {
  readonly kind: typeof Kind.Variable;
  readonly name: string;
}

export interface ListValue<T = Value> {
  readonly kind: typeof Kind.List;
  readonly items: readonly T[];
}

export interface ObjectValue<T = Value> {
  readonly kind: typeof Kind.Object;
  readonly fields: readonly ObjectField<T>[];
}

export interface ObjectField<T = Value> {
  readonly kind: typeof Kind.ObjectField;
  readonly name: string;
  readonly value: T;
}

export type Value = LeafValue | Variable | ListValue | ObjectValue;
export type ConstValue = LeafValue | ListValue<ConstValue> | ObjectValue<ConstValue>;

export interface NamedType {
  readonly kind: typeof Kind.NamedType;
  readonly name: string;
}

export interface ListType {
  readonly kind: typeof Kind.ListType;
  readonly type: TypeRef;
}

export interface NonNullType {
  readonly kind: typeof Kind.NonNullType;
  readonly type: NamedType | ListType;
}

export type TypeRef = NamedType | ListType | NonNullType;

export type SchemaCoordinate =
  | { readonly kind: typeof Kind.TypeCoordinate; readonly name: string }
  | { readonly kind: typeof Kind.MemberCoordinate; readonly type: string; readonly member: string }
  | { readonly kind: typeof Kind.ArgumentCoordinate; readonly type: string; readonly member: string; readonly argument: string }
  | { readonly kind: typeof Kind.DirectiveCoordinate; readonly name: string }
  | { readonly kind: typeof Kind.DirectiveArgumentCoordinate; readonly name: string; readonly argument: string };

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

export interface RootOperation {
  readonly kind: typeof Kind.RootOperation;
  readonly operation: OperationKind;
  readonly type: string;
}

export interface SchemaDefinition extends Described, WithConstDirectives {
  readonly kind: typeof Kind.Schema;
  readonly extension: boolean;
  readonly operations: readonly RootOperation[];
}

export interface ScalarType extends TypeDefinition {
  readonly kind: typeof Kind.ScalarType;
}

export interface ObjectType extends TypeDefinition {
  readonly kind: typeof Kind.ObjectType;
  readonly interfaces: readonly string[];
  readonly fields: readonly FieldDefinition[];
}

export interface InterfaceType extends TypeDefinition {
  readonly kind: typeof Kind.InterfaceType;
  readonly interfaces: readonly string[];
  readonly fields: readonly FieldDefinition[];
}

export interface UnionType extends TypeDefinition {
  readonly kind: typeof Kind.UnionType;
  readonly members: readonly string[];
}

export interface EnumType extends TypeDefinition {
  readonly kind: typeof Kind.EnumType;
  readonly values: readonly EnumValueDefinition[];
}

export interface InputObjectType extends TypeDefinition {
  readonly kind: typeof Kind.InputObjectType;
  readonly fields: readonly InputValueDefinition[];
}

export interface FieldDefinition extends Described, WithConstDirectives {
  readonly kind: typeof Kind.FieldDefinition;
  readonly name: string;
  readonly arguments: readonly InputValueDefinition[];
  readonly type: TypeRef;
}

export interface InputValueDefinition extends Described, WithConstDirectives {
  readonly kind: typeof Kind.InputValueDefinition;
  readonly name: string;
  readonly type: TypeRef;
  readonly defaultValue: ConstValue | null;
}

export interface EnumValueDefinition extends Described, WithConstDirectives {
  readonly kind: typeof Kind.EnumValueDefinition;
  readonly name: string;
}

export interface DirectiveDefinition extends TypeDefinition {
  readonly kind: typeof Kind.DirectiveDefinition;
  readonly arguments: readonly InputValueDefinition[];
  readonly repeatable: boolean;
  readonly locations: readonly string[];
}

export type TypeSystemDefinition = SchemaDefinition | ScalarType | ObjectType | InterfaceType |
  UnionType | EnumType | InputObjectType | DirectiveDefinition;

export type Node = Document<ExecutableDefinition | TypeSystemDefinition> | ExecutableDefinition | VariableDefinition | SelectionSet | Selection |
  Argument | Directive | Value | ObjectField | TypeRef | SchemaCoordinate | SchemaDocument |
  TypeSystemDefinition | RootOperation | FieldDefinition | InputValueDefinition | EnumValueDefinition;

export function isExecutableDefinition(node: Node): node is ExecutableDefinition {
  return node.kind === Kind.Operation || node.kind === Kind.Fragment;
}

export function isSelection(node: Node): node is Selection {
  return node.kind === Kind.Field || node.kind === Kind.FragmentSpread || node.kind === Kind.InlineFragment;
}
