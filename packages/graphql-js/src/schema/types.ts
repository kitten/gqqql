import type {
  ConstValueNode, DirectiveDefinitionNode, DirectiveExtensionNode, EnumTypeDefinitionNode, EnumTypeExtensionNode,
  EnumValueDefinitionNode, FieldDefinitionNode,
  InputObjectTypeDefinitionNode, InputObjectTypeExtensionNode, InputValueDefinitionNode,
  InterfaceTypeDefinitionNode, InterfaceTypeExtensionNode, ObjectTypeDefinitionNode,
  ObjectTypeExtensionNode, ScalarTypeDefinitionNode, ScalarTypeExtensionNode,
  UnionTypeDefinitionNode, UnionTypeExtensionNode, ValueNode,
} from '../language/index';
import { toNativeNode } from '../language/conversion';
import type { GraphQLFieldResolver, GraphQLIsTypeOfFn, GraphQLTypeResolver } from '../execution';
import { valueFromASTUntyped, replaceVariables } from './untyped';

type Maybe<T> = T | null | undefined;
export type Thunk<T> = T | (() => T);
export type ThunkReadonlyArray<T> = Thunk<readonly T[]>;
export type ThunkObjMap<T> = Thunk<Record<string, T>>;
export type Extensions = Readonly<Record<string | symbol, unknown>>;

function evaluate<T>(value: Thunk<T>): T {
  return typeof value === 'function' ? (value as () => T)() : value;
}

function mapEntries<T, U>(record: Record<string, T>, project: (value: T, name: string) => U): Record<string, U> {
  const result: Record<string, U> = Object.create(null);
  for (const [name, value] of Object.entries(record)) result[name] = project(value, name);
  return result;
}

interface Metadata<Node> {
  description?: Maybe<string>;
  extensions?: Maybe<Extensions>;
  astNode?: Maybe<Node>;
}
interface NamedConfig<Node, Extension> extends Metadata<Node> {
  name: string;
  extensionASTNodes?: Maybe<readonly Extension[]>;
}

class Named<Node, Extension = never> {
  readonly name: string;
  readonly description: Maybe<string>;
  extensions: Extensions;

  constructor(private readonly metadata: NamedConfig<Node, Extension>) {
    this.name = metadata.name;
    this.description = metadata.description;
    this.extensions = metadata.extensions ?? Object.create(null);
  }

  get astNode(): Maybe<Node> { return this.metadata.astNode; }
  get extensionASTNodes(): readonly Extension[] { return this.metadata.extensionASTNodes ?? []; }

  toString(): string { return this.name; }
  toJSON(): string { return this.name; }

  protected namedConfig() {
    return {
      name: this.name, description: this.description, extensions: this.extensions,
      astNode: this.astNode, extensionASTNodes: this.extensionASTNodes,
    };
  }
}

export type GraphQLDefaultInput = { value: unknown; literal?: never } | { literal: ConstValueNode; value?: never };

export interface GraphQLArgumentConfig extends Metadata<InputValueDefinitionNode> {
  type: GraphQLInputType;
  default?: GraphQLDefaultInput;
  defaultValue?: unknown;
  deprecationReason?: Maybe<string>;
}

export type GraphQLFieldConfigArgumentMap = Record<string, GraphQLArgumentConfig>;

export interface GraphQLArgument extends GraphQLArgumentConfig {
  name: string;
  extensions: Extensions;
  defaultValue: unknown;
}

export function makeArgument(config: GraphQLArgumentConfig, name: string): GraphQLArgument {
  return {
    name, type: config.type, description: config.description,
    get default() { return config.default; },
    set default(value) {
      Object.defineProperty(this, 'default', { value, writable: true, enumerable: true, configurable: true });
    },
    get defaultValue() { return config.defaultValue; },
    set defaultValue(value) {
      Object.defineProperty(this, 'defaultValue', { value, writable: true, enumerable: true, configurable: true });
    },
    deprecationReason: config.deprecationReason, extensions: config.extensions ?? Object.create(null),
    get astNode() { return config.astNode; },
  };
}

export interface GraphQLFieldConfig<TSource, TContext, TArgs = any> extends Metadata<FieldDefinitionNode> {
  type: GraphQLOutputType;
  args?: GraphQLFieldConfigArgumentMap;
  resolve?: GraphQLFieldResolver<TSource, TContext, TArgs>;
  subscribe?: GraphQLFieldResolver<TSource, TContext, TArgs>;
  deprecationReason?: Maybe<string>;
}

export type GraphQLFieldConfigMap<TSource, TContext> = Record<string, GraphQLFieldConfig<TSource, TContext>>;

export interface GraphQLField<TSource = any, TContext = any, TArgs = any>
  extends Omit<GraphQLFieldConfig<TSource, TContext, TArgs>, 'args'> {
  name: string;
  args: readonly GraphQLArgument[];
  extensions: Extensions;
}

export type GraphQLFieldMap<TSource, TContext> = Record<string, GraphQLField<TSource, TContext>>;

function argumentConfigs(args: readonly GraphQLArgument[]): GraphQLFieldConfigArgumentMap {
  return Object.fromEntries(args.map(({ name, ...config }) => [name, config]));
}

export const members = Symbol('materialized members');
export const defaultParser = Symbol('default literal parser');
const direct = Symbol('native fields');
export function viewFields(read: () => GraphQLFieldMap<any, any>) { return { [direct]: read }; }

function makeFields<TSource, TContext>(fields: GraphQLFieldConfigMap<TSource, TContext> &
  { [direct]?: () => GraphQLFieldMap<TSource, TContext> }): GraphQLFieldMap<TSource, TContext> {
  if (fields[direct]) return fields[direct]();
  return mapEntries(fields, (config, name) => ({
    name, type: config.type, description: config.description,
    args: Object.values(mapEntries(config.args ?? {}, makeArgument)),
    resolve: config.resolve, subscribe: config.subscribe, deprecationReason: config.deprecationReason,
    extensions: config.extensions ?? Object.create(null), get astNode() { return config.astNode; },
  }));
}

function fieldConfigs<TSource, TContext>(fields: GraphQLFieldMap<TSource, TContext>): GraphQLFieldConfigMap<TSource, TContext> {
  return mapEntries(fields, ({ name: _name, args, ...field }) => ({ ...field, args: argumentConfigs(args) }));
}

export interface GraphQLObjectTypeConfig<TSource, TContext>
  extends NamedConfig<ObjectTypeDefinitionNode, ObjectTypeExtensionNode> {
  fields: ThunkObjMap<GraphQLFieldConfig<TSource, TContext>>;
  interfaces?: ThunkReadonlyArray<GraphQLInterfaceType>;
  isTypeOf?: GraphQLIsTypeOfFn<TSource, TContext>;
}

export class GraphQLObjectType<TSource = any, TContext = any> extends Named<ObjectTypeDefinitionNode, ObjectTypeExtensionNode> {
  [members]?: GraphQLFieldMap<TSource, TContext>;
  #interfaces?: readonly GraphQLInterfaceType[];
  isTypeOf: GraphQLIsTypeOfFn<TSource, TContext> | undefined;

  constructor(private readonly config: GraphQLObjectTypeConfig<TSource, TContext>) {
    super(config);
    this.isTypeOf = config.isTypeOf;
  }

  getFields(): GraphQLFieldMap<TSource, TContext> { return this[members] ??= makeFields(evaluate(this.config.fields)); }
  getInterfaces(): readonly GraphQLInterfaceType[] { return this.#interfaces ??= evaluate(this.config.interfaces ?? []); }

  toConfig() {
    return { ...this.namedConfig(), fields: fieldConfigs(this.getFields()), interfaces: this.getInterfaces(), isTypeOf: this.isTypeOf };
  }
}

export interface GraphQLInterfaceTypeConfig<TSource, TContext>
  extends NamedConfig<InterfaceTypeDefinitionNode, InterfaceTypeExtensionNode> {
  fields: ThunkObjMap<GraphQLFieldConfig<TSource, TContext>>;
  interfaces?: ThunkReadonlyArray<GraphQLInterfaceType>;
  resolveType?: GraphQLTypeResolver<TSource, TContext>;
}

export class GraphQLInterfaceType<TSource = any, TContext = any> extends Named<InterfaceTypeDefinitionNode, InterfaceTypeExtensionNode> {
  [members]?: GraphQLFieldMap<TSource, TContext>;
  #interfaces?: readonly GraphQLInterfaceType[];
  resolveType: GraphQLTypeResolver<TSource, TContext> | undefined;

  constructor(private readonly config: GraphQLInterfaceTypeConfig<TSource, TContext>) {
    super(config);
    this.resolveType = config.resolveType;
  }

  getFields(): GraphQLFieldMap<TSource, TContext> { return this[members] ??= makeFields(evaluate(this.config.fields)); }
  getInterfaces(): readonly GraphQLInterfaceType[] { return this.#interfaces ??= evaluate(this.config.interfaces ?? []); }

  toConfig() {
    return { ...this.namedConfig(), fields: fieldConfigs(this.getFields()), interfaces: this.getInterfaces(), resolveType: this.resolveType };
  }
}

export interface GraphQLUnionTypeConfig<TSource, TContext> extends NamedConfig<UnionTypeDefinitionNode, UnionTypeExtensionNode> {
  types: ThunkReadonlyArray<GraphQLObjectType>;
  resolveType?: GraphQLTypeResolver<TSource, TContext>;
}

export class GraphQLUnionType<TSource = any, TContext = any> extends Named<UnionTypeDefinitionNode, UnionTypeExtensionNode> {
  #types?: readonly GraphQLObjectType[];
  resolveType: GraphQLTypeResolver<TSource, TContext> | undefined;

  constructor(private readonly config: GraphQLUnionTypeConfig<TSource, TContext>) {
    super(config);
    this.resolveType = config.resolveType;
  }

  getTypes(): readonly GraphQLObjectType[] { return this.#types ??= evaluate(this.config.types); }
  toConfig() { return { ...this.namedConfig(), types: this.getTypes(), resolveType: this.resolveType }; }
}

export type GraphQLInputFieldConfig = GraphQLArgumentConfig;
export type GraphQLInputField = GraphQLArgument;
export type GraphQLInputFieldConfigMap = Record<string, GraphQLInputFieldConfig>;
export type GraphQLInputFieldMap = Record<string, GraphQLInputField>;
export interface GraphQLInputObjectTypeConfig extends NamedConfig<InputObjectTypeDefinitionNode, InputObjectTypeExtensionNode> {
  fields: ThunkObjMap<GraphQLInputFieldConfig>;
  isOneOf?: boolean;
}

export class GraphQLInputObjectType extends Named<InputObjectTypeDefinitionNode, InputObjectTypeExtensionNode> {
  [members]?: GraphQLInputFieldMap;
  readonly isOneOf: boolean;

  constructor(private readonly config: GraphQLInputObjectTypeConfig) {
    super(config);
    this.isOneOf = config.isOneOf ?? false;
  }

  getFields(): GraphQLInputFieldMap { return this[members] ??= mapEntries(evaluate(this.config.fields), makeArgument); }

  toConfig() {
    return {
      ...this.namedConfig(), fields: argumentConfigs(Object.values(this.getFields())),
      isOneOf: this.isOneOf,
    };
  }
}

export interface GraphQLEnumValueConfig extends Metadata<EnumValueDefinitionNode> {
  value?: any;
  deprecationReason?: Maybe<string>;
}
export interface GraphQLEnumValue extends GraphQLEnumValueConfig {
  name: string;
  value: any;
  extensions: Extensions;
}
export type GraphQLEnumValueConfigMap = Record<string, GraphQLEnumValueConfig>;
export interface GraphQLEnumTypeConfig extends NamedConfig<EnumTypeDefinitionNode, EnumTypeExtensionNode> {
  values: ThunkObjMap<GraphQLEnumValueConfig>;
}

export class GraphQLEnumType extends Named<EnumTypeDefinitionNode, EnumTypeExtensionNode> {
  [members]?: Record<string, GraphQLEnumValue>;
  #valueList?: readonly GraphQLEnumValue[];

  constructor(private readonly config: GraphQLEnumTypeConfig) { super(config); }

  #valueMap() {
    return this[members] ??= mapEntries(evaluate(this.config.values), (value, name) => ({
      name, value: value.value === undefined ? name : value.value, description: value.description,
      deprecationReason: value.deprecationReason, extensions: value.extensions ?? Object.create(null),
      get astNode() { return value.astNode; },
    }));
  }

  getValues(): readonly GraphQLEnumValue[] { return this.#valueList ??= Object.values(this.#valueMap()); }
  getValue(name: string): GraphQLEnumValue | undefined { return this.#valueMap()[name]; }

  coerceOutputValue(value: unknown): string {
    const entry = this.getValues().find(entry => Object.is(entry.value, value) || entry.value === value);
    if (!entry) throw new TypeError(`Invalid output value for enum ${this.name}.`);
    return entry.name;
  }

  coerceInputValue(value: unknown): any {
    const entry = typeof value === 'string' ? this.getValue(value) : undefined;
    if (!entry) throw new TypeError(`Invalid input value for enum ${this.name}.`);
    return entry.value;
  }

  coerceInputLiteral(node: ConstValueNode): any {
    if (node.kind !== 'EnumValue') throw new TypeError(`Expected an enum literal for ${this.name}.`);
    return this.coerceInputValue(node.value);
  }

  serialize(value: unknown) { return this.coerceOutputValue(value); }
  parseValue(value: unknown) { return this.coerceInputValue(value); }
  parseLiteral(node: ValueNode) {
    if (node.kind !== 'EnumValue') throw new TypeError(`Expected an enum literal for ${this.name}.`);
    return this.coerceInputValue(node.value);
  }

  toConfig() {
    return { ...this.namedConfig(), values: mapEntries(this.#valueMap(), ({ name: _name, ...value }) => value) };
  }
}

export type GraphQLScalarSerializer<T> = (value: unknown) => Maybe<T>;
export type GraphQLScalarValueParser<T> = (value: unknown) => Maybe<T>;
export type GraphQLScalarLiteralParser<T> = (node: ValueNode, variables?: Maybe<Readonly<Record<string, unknown>>>) => Maybe<T>;
export type GraphQLScalarOutputValueCoercer<T> = GraphQLScalarSerializer<T>;
export type GraphQLScalarInputValueCoercer<T> = GraphQLScalarValueParser<T>;
export type GraphQLScalarInputLiteralCoercer<T> = (node: ConstValueNode) => Maybe<T>;
export type GraphQLScalarValueToLiteral = (value: unknown) => ConstValueNode | undefined;

export interface GraphQLScalarTypeConfig<TInternal = any, TExternal = any>
  extends NamedConfig<ScalarTypeDefinitionNode, ScalarTypeExtensionNode> {
  specifiedByURL?: Maybe<string>;
  serialize?: GraphQLScalarSerializer<TExternal>;
  parseValue?: GraphQLScalarValueParser<TInternal>;
  parseLiteral?: GraphQLScalarLiteralParser<TInternal>;
  coerceOutputValue?: GraphQLScalarOutputValueCoercer<TExternal>;
  coerceInputValue?: GraphQLScalarInputValueCoercer<TInternal>;
  coerceInputLiteral?: GraphQLScalarInputLiteralCoercer<TInternal>;
  valueToLiteral?: GraphQLScalarValueToLiteral;
}

const identity = <T>(value: unknown) => value as T;
export class GraphQLScalarType<TInternal = any, TExternal = any> extends Named<ScalarTypeDefinitionNode, ScalarTypeExtensionNode> {
  specifiedByURL: Maybe<string>;
  coerceOutputValue: GraphQLScalarOutputValueCoercer<TExternal>;
  coerceInputValue: GraphQLScalarInputValueCoercer<TInternal>;
  coerceInputLiteral: GraphQLScalarInputLiteralCoercer<TInternal> | undefined;
  parseLiteral: GraphQLScalarLiteralParser<TInternal>;
  valueToLiteral: GraphQLScalarValueToLiteral | undefined;

  constructor(config: GraphQLScalarTypeConfig<TInternal, TExternal>) {
    super(config);
    this.specifiedByURL = config.specifiedByURL;
    this.coerceOutputValue = config.coerceOutputValue ?? config.serialize ?? identity<TExternal>;
    this.coerceInputValue = config.coerceInputValue ?? config.parseValue ?? identity<TInternal>;
    this.coerceInputLiteral = config.coerceInputLiteral;
    this.valueToLiteral = config.valueToLiteral;
    this.parseLiteral = config.parseLiteral ?? ((node, variables) => {
      if (this.coerceInputLiteral) {
        const literal = replaceVariables(toNativeNode(node), variables);
        return literal === undefined ? undefined : this.coerceInputLiteral(literal);
      }
      return this.coerceInputValue(valueFromASTUntyped(node, variables));
    });
    if (!config.parseLiteral) Object.defineProperty(this.parseLiteral, defaultParser, { value: true });
  }

  get serialize(): GraphQLScalarSerializer<TExternal> { return this.coerceOutputValue; }
  set serialize(coerce: GraphQLScalarSerializer<TExternal>) { this.coerceOutputValue = coerce; }
  get parseValue(): GraphQLScalarValueParser<TInternal> { return this.coerceInputValue; }
  set parseValue(coerce: GraphQLScalarValueParser<TInternal>) { this.coerceInputValue = coerce; }

  toConfig() {
    return {
      ...this.namedConfig(), specifiedByURL: this.specifiedByURL,
      serialize: this.serialize, parseValue: this.parseValue, parseLiteral: this.parseLiteral,
      coerceOutputValue: this.coerceOutputValue, coerceInputValue: this.coerceInputValue,
      coerceInputLiteral: this.coerceInputLiteral, valueToLiteral: this.valueToLiteral,
    };
  }
}

function typeString(type: GraphQLType): string {
  let lists = 0, suffix = '';
  while (isWrappingType(type)) {
    if (isListType(type)) lists++;
    suffix = (isListType(type) ? ']' : '!') + suffix;
    type = type.ofType;
  }
  return '['.repeat(lists) + String(type) + suffix;
}

export class GraphQLList<T extends GraphQLType> {
  constructor(readonly ofType: T) {}
  toString(): string { return typeString(this); }
  toJSON(): string { return this.toString(); }
}

export class GraphQLNonNull<T extends GraphQLNullableType> {
  constructor(readonly ofType: T) {
    if (isNonNullType(ofType)) throw new TypeError('A non-null type cannot wrap a non-null type.');
  }
  toString(): string { return typeString(this); }
  toJSON(): string { return this.toString(); }
}

export type GraphQLLeafType = GraphQLScalarType | GraphQLEnumType;
export type GraphQLAbstractType = GraphQLInterfaceType | GraphQLUnionType;
export type GraphQLCompositeType = GraphQLObjectType | GraphQLAbstractType;
export type GraphQLNamedInputType = GraphQLLeafType | GraphQLInputObjectType;
export type GraphQLNamedOutputType = GraphQLLeafType | GraphQLCompositeType;
export type GraphQLNamedType = GraphQLNamedInputType | GraphQLNamedOutputType;
export type GraphQLNullableInputType = GraphQLNamedInputType | GraphQLList<GraphQLInputType>;
export type GraphQLNullableOutputType = GraphQLNamedOutputType | GraphQLList<GraphQLOutputType>;
export type GraphQLInputType = GraphQLNullableInputType | GraphQLNonNull<GraphQLNullableInputType>;
export type GraphQLOutputType = GraphQLNullableOutputType | GraphQLNonNull<GraphQLNullableOutputType>;
export type GraphQLNullableType = GraphQLNamedType | GraphQLList<GraphQLType>;
export type GraphQLWrappingType = GraphQLList<GraphQLType> | GraphQLNonNull<GraphQLNullableType>;
export type GraphQLType = GraphQLNamedType | GraphQLWrappingType;

export const isScalarType = (type: unknown): type is GraphQLScalarType => type instanceof GraphQLScalarType;
export const isObjectType = (type: unknown): type is GraphQLObjectType => type instanceof GraphQLObjectType;
export const isInterfaceType = (type: unknown): type is GraphQLInterfaceType => type instanceof GraphQLInterfaceType;
export const isUnionType = (type: unknown): type is GraphQLUnionType => type instanceof GraphQLUnionType;
export const isEnumType = (type: unknown): type is GraphQLEnumType => type instanceof GraphQLEnumType;
export const isInputObjectType = (type: unknown): type is GraphQLInputObjectType => type instanceof GraphQLInputObjectType;
export function isListType(type: GraphQLInputType): type is GraphQLList<GraphQLInputType>;
export function isListType(type: GraphQLOutputType): type is GraphQLList<GraphQLOutputType>;
export function isListType(type: unknown): type is GraphQLList<GraphQLType>;
export function isListType(type: unknown): boolean { return type instanceof GraphQLList; }
export const isNonNullType = (type: unknown): type is GraphQLNonNull<GraphQLNullableType> => type instanceof GraphQLNonNull;
export const isLeafType = (type: unknown): type is GraphQLLeafType => isScalarType(type) || isEnumType(type);
export const isAbstractType = (type: unknown): type is GraphQLAbstractType => isInterfaceType(type) || isUnionType(type);
export const isCompositeType = (type: unknown): type is GraphQLCompositeType => isObjectType(type) || isAbstractType(type);
export const isWrappingType = (type: unknown): type is GraphQLWrappingType => isListType(type) || isNonNullType(type);
export const isNamedType = (type: unknown): type is GraphQLNamedType =>
  isLeafType(type) || isCompositeType(type) || isInputObjectType(type);
export const isType = (type: unknown): type is GraphQLType => isNamedType(type) || isWrappingType(type);
export const isNullableType = (type: unknown): type is GraphQLNullableType => isNamedType(type) || isListType(type);

export function getNamedType(type: GraphQLType): GraphQLNamedType;
export function getNamedType(type: Maybe<GraphQLType>): GraphQLNamedType | undefined;
export function getNamedType(type: Maybe<GraphQLType>): GraphQLNamedType | undefined {
  while (isWrappingType(type)) type = type.ofType;
  return type ?? undefined;
}

export function getNullableType(type: GraphQLType): GraphQLNullableType;
export function getNullableType(type: Maybe<GraphQLType>): GraphQLNullableType | undefined;
export function getNullableType(type: Maybe<GraphQLType>): GraphQLNullableType | undefined {
  return isNonNullType(type) ? type.ofType : type ?? undefined;
}

export function isInputType(type: unknown): type is GraphQLInputType {
  return isType(type) && (isLeafType(getNamedType(type)) || isInputObjectType(getNamedType(type)));
}
export function isOutputType(type: unknown): type is GraphQLOutputType {
  return isType(type) && !isInputObjectType(getNamedType(type));
}
export function isIntrospectionType(type: GraphQLNamedType): boolean { return type.name.startsWith('__'); }

const locations = [
  'QUERY', 'MUTATION', 'SUBSCRIPTION', 'FIELD', 'FRAGMENT_DEFINITION', 'FRAGMENT_SPREAD', 'INLINE_FRAGMENT',
  'VARIABLE_DEFINITION', 'SCHEMA', 'SCALAR', 'OBJECT', 'FIELD_DEFINITION', 'ARGUMENT_DEFINITION', 'INTERFACE',
  'UNION', 'ENUM', 'ENUM_VALUE', 'INPUT_OBJECT', 'INPUT_FIELD_DEFINITION', 'DIRECTIVE_DEFINITION',
] as const;
export type DirectiveLocation = typeof locations[number];
export const DirectiveLocation = Object.fromEntries(locations.map(name => [name, name])) as { [K in DirectiveLocation]: K };

export interface GraphQLDirectiveConfig extends NamedConfig<DirectiveDefinitionNode, DirectiveExtensionNode> {
  locations: readonly DirectiveLocation[];
  args?: GraphQLFieldConfigArgumentMap;
  isRepeatable?: boolean;
  deprecationReason?: Maybe<string>;
}

export class GraphQLDirective extends Named<DirectiveDefinitionNode, DirectiveExtensionNode> {
  readonly locations: readonly DirectiveLocation[];
  readonly isRepeatable: boolean;
  readonly deprecationReason: Maybe<string>;
  [members]?: readonly GraphQLArgument[];

  constructor(private readonly config: GraphQLDirectiveConfig) {
    super(config);
    this.locations = config.locations;
    this.isRepeatable = config.isRepeatable ?? false;
    this.deprecationReason = config.deprecationReason;
  }

  get args() { return this[members] ??= Object.values(mapEntries(this.config.args ?? {}, makeArgument)); }
  toString(): string { return '@' + this.name; }

  toConfig() {
    return {
      ...this.namedConfig(), locations: this.locations, isRepeatable: this.isRepeatable,
      deprecationReason: this.deprecationReason, args: argumentConfigs(this.args),
    };
  }
}

export const isDirective = (value: unknown): value is GraphQLDirective => value instanceof GraphQLDirective;
