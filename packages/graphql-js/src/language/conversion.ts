import { EMPTY, Kind as NativeKind } from '@gqqql/ast';
import { sharedArray } from '@gqqql/ast/internal';
import type {
  ConstValue,
  Document,
  ExecutableDefinition,
  Field as NativeField,
  Node,
  SchemaCoordinate,
  SchemaDocument,
  TypeRef,
  TypeSystemDefinition,
  Value,
  VariableDefinition as NativeVariable,
} from '@gqqql/ast';
import type {
  ASTNode,
  ConstValueNode,
  DocumentNode,
  ListValueNode,
  NameNode,
  SchemaCoordinateNode,
  SelectionNode,
  TypeNode,
  ValueNode,
  VariableDefinitionNode,
} from './ast';
import type { GraphQLSchema } from '../schema/index';
import type { validate as NativeValidation } from '@gqqql/validation/internal';
import type { ValidationRule } from '../validation';
import { Kind } from './kinds';
import { foldLists } from './lists';

/** A native document containing executable or type system definitions. */
export type NativeDocument = Document<ExecutableDefinition | TypeSystemDefinition>;

type Shape =
  | 'scalar'
  | 'node'
  | 'nodes'
  | 'name'
  | 'namedType'
  | 'names'
  | 'namedTypes'
  | 'variable'
  | 'fragmentArguments';
type Field = readonly [key: string, shape: Shape, nativeKey?: string];
type Layout = readonly [nativeKind: NativeKind, fields: readonly Field[], defaults?: object];

const name = ['name', 'name'] as const;
const description = ['description', 'node'] as const;
const directives = ['directives', 'nodes'] as const;
const args = ['arguments', 'nodes'] as const;
const variables = ['variableDefinitions', 'nodes', 'variables'] as const;
const selectionSet = ['selectionSet', 'node'] as const;
const operation = ['operation', 'scalar'] as const;
const type = ['type', 'node'] as const;
const defaultValue = ['defaultValue', 'node'] as const;
const value = ['value', 'scalar'] as const;
const fields = ['fields', 'nodes'] as const;
const interfaces = ['interfaces', 'namedTypes'] as const;
const members = ['types', 'namedTypes', 'members'] as const;
const values = ['values', 'nodes'] as const;
const rootOperations = ['operationTypes', 'nodes', 'operations'] as const;
const definition = { extension: false };
const extension = { extension: true, description: null };

const layouts: Record<Exclude<Kind, typeof Kind.NAME>, Layout> = {
  [Kind.DOCUMENT]: [NativeKind.Document, [['definitions', 'nodes']]],
  [Kind.OPERATION_DEFINITION]: [
    NativeKind.Operation,
    [description, operation, name, variables, directives, selectionSet],
  ],
  [Kind.FRAGMENT_DEFINITION]: [
    NativeKind.Fragment,
    [description, name, variables, ['typeCondition', 'namedType'], directives, selectionSet],
  ],
  [Kind.VARIABLE_DEFINITION]: [
    NativeKind.VariableDefinition,
    [description, ['variable', 'variable', 'name'], type, defaultValue, directives],
  ],
  [Kind.VARIABLE]: [NativeKind.Variable, [name]],
  [Kind.SELECTION_SET]: [NativeKind.SelectionSet, [['selections', 'nodes']]],
  [Kind.FIELD]: [NativeKind.Field, [['alias', 'name'], name, args, directives, selectionSet]],
  [Kind.FRAGMENT_SPREAD]: [
    NativeKind.FragmentSpread,
    [name, ['arguments', 'fragmentArguments'], directives],
  ],
  [Kind.INLINE_FRAGMENT]: [
    NativeKind.InlineFragment,
    [['typeCondition', 'namedType'], directives, selectionSet],
  ],
  [Kind.ARGUMENT]: [NativeKind.Argument, [name, ['value', 'node']]],
  [Kind.FRAGMENT_ARGUMENT]: [NativeKind.Argument, [name, ['value', 'node']]],
  [Kind.DIRECTIVE]: [NativeKind.Directive, [name, args]],
  [Kind.INT]: [NativeKind.Int, [value]],
  [Kind.FLOAT]: [NativeKind.Float, [value]],
  [Kind.STRING]: [NativeKind.String, [value, ['block', 'scalar']], { block: false }],
  [Kind.BOOLEAN]: [NativeKind.Boolean, [value]],
  [Kind.NULL]: [NativeKind.Null, []],
  [Kind.ENUM]: [NativeKind.Enum, [value]],
  [Kind.LIST]: [NativeKind.List, [['values', 'nodes', 'items']]],
  [Kind.OBJECT]: [NativeKind.Object, [fields]],
  [Kind.OBJECT_FIELD]: [NativeKind.ObjectField, [name, ['value', 'node']]],
  [Kind.NAMED_TYPE]: [NativeKind.NamedType, [name]],
  [Kind.LIST_TYPE]: [NativeKind.ListType, [type]],
  [Kind.NON_NULL_TYPE]: [NativeKind.NonNullType, [type]],
  [Kind.SCHEMA_DEFINITION]: [
    NativeKind.Schema,
    [description, directives, rootOperations],
    definition,
  ],
  [Kind.SCHEMA_EXTENSION]: [NativeKind.Schema, [directives, rootOperations], extension],
  [Kind.OPERATION_TYPE_DEFINITION]: [NativeKind.RootOperation, [operation, ['type', 'namedType']]],
  [Kind.SCALAR_TYPE_DEFINITION]: [
    NativeKind.ScalarType,
    [description, name, directives],
    definition,
  ],
  [Kind.SCALAR_TYPE_EXTENSION]: [NativeKind.ScalarType, [name, directives], extension],
  [Kind.OBJECT_TYPE_DEFINITION]: [
    NativeKind.ObjectType,
    [description, name, interfaces, directives, fields],
    definition,
  ],
  [Kind.OBJECT_TYPE_EXTENSION]: [
    NativeKind.ObjectType,
    [name, interfaces, directives, fields],
    extension,
  ],
  [Kind.INTERFACE_TYPE_DEFINITION]: [
    NativeKind.InterfaceType,
    [description, name, interfaces, directives, fields],
    definition,
  ],
  [Kind.INTERFACE_TYPE_EXTENSION]: [
    NativeKind.InterfaceType,
    [name, interfaces, directives, fields],
    extension,
  ],
  [Kind.UNION_TYPE_DEFINITION]: [
    NativeKind.UnionType,
    [description, name, directives, members],
    definition,
  ],
  [Kind.UNION_TYPE_EXTENSION]: [NativeKind.UnionType, [name, directives, members], extension],
  [Kind.ENUM_TYPE_DEFINITION]: [
    NativeKind.EnumType,
    [description, name, directives, values],
    definition,
  ],
  [Kind.ENUM_TYPE_EXTENSION]: [NativeKind.EnumType, [name, directives, values], extension],
  [Kind.INPUT_OBJECT_TYPE_DEFINITION]: [
    NativeKind.InputObjectType,
    [description, name, directives, fields],
    definition,
  ],
  [Kind.INPUT_OBJECT_TYPE_EXTENSION]: [
    NativeKind.InputObjectType,
    [name, directives, fields],
    extension,
  ],
  [Kind.FIELD_DEFINITION]: [
    NativeKind.FieldDefinition,
    [description, name, args, type, directives],
  ],
  [Kind.INPUT_VALUE_DEFINITION]: [
    NativeKind.InputValueDefinition,
    [description, name, type, defaultValue, directives],
  ],
  [Kind.ENUM_VALUE_DEFINITION]: [NativeKind.EnumValueDefinition, [description, name, directives]],
  [Kind.DIRECTIVE_DEFINITION]: [
    NativeKind.DirectiveDefinition,
    [description, name, args, directives, ['repeatable', 'scalar'], ['locations', 'names']],
    definition,
  ],
  [Kind.DIRECTIVE_EXTENSION]: [
    NativeKind.DirectiveDefinition,
    [name, directives],
    { ...extension, arguments: EMPTY, repeatable: false, locations: EMPTY },
  ],
  [Kind.TYPE_COORDINATE]: [NativeKind.TypeCoordinate, [name]],
  [Kind.MEMBER_COORDINATE]: [
    NativeKind.MemberCoordinate,
    [
      ['name', 'name', 'type'],
      ['memberName', 'name', 'member'],
    ],
  ],
  [Kind.ARGUMENT_COORDINATE]: [
    NativeKind.ArgumentCoordinate,
    [
      ['name', 'name', 'type'],
      ['fieldName', 'name', 'member'],
      ['argumentName', 'name', 'argument'],
    ],
  ],
  [Kind.DIRECTIVE_COORDINATE]: [NativeKind.DirectiveCoordinate, [name]],
  [Kind.DIRECTIVE_ARGUMENT_COORDINATE]: [
    NativeKind.DirectiveArgumentCoordinate,
    [name, ['argumentName', 'name', 'argument']],
  ],
};

type ViewKind = keyof typeof layouts;
const nativeKinds: Partial<Record<NativeKind, ViewKind>> = {
  [NativeKind.SchemaDocument]: Kind.DOCUMENT,
};
const extensions: Partial<Record<NativeKind, ViewKind>> = {};
const visitorKeys: Record<string, readonly string[]> = { [Kind.NAME]: EMPTY };
for (const key of Object.keys(layouts) as ViewKind[]) {
  const [nativeKind, fields, defaults] = layouts[key];
  if (defaults && 'extension' in defaults && defaults.extension) {
    extensions[nativeKind] = key;
  } else if (key !== Kind.FRAGMENT_ARGUMENT) {
    nativeKinds[nativeKind] = key;
  }
  visitorKeys[key] = fields.filter(([, shape]) => shape !== 'scalar').map(([key]) => key);
}

/** Child properties visited for each syntax node kind. */
export const QueryDocumentKeys = visitorKeys as {
  readonly [N in ASTNode as N['kind']]: ReadonlyArray<keyof N>;
};

/** Tests whether an object has a recognized GraphQL syntax kind. */
export function isNode(value: unknown): value is ASTNode {
  return (
    value !== null &&
    typeof value === 'object' &&
    'kind' in value &&
    typeof value.kind === 'string' &&
    Object.hasOwn(QueryDocumentKeys, value.kind)
  );
}

export interface ValidationPasses extends WeakSet<ValidationRule | readonly ValidationRule[]> {
  modes?: ValidationPasses[];
  literals?: readonly NativeValidation.LiteralCheck[] | null;
}

class DocumentView {
  passes?: WeakMap<GraphQLSchema, ValidationPasses>;
  constructor(readonly native: NativeDocument) {}
}

class BranchView {
  constructor(
    readonly native: Node,
    readonly parent: ASTNode,
  ) {}
}

const nativeByView = new WeakMap<ASTNode, Node | DocumentView | BranchView>();
const viewByNative = new WeakMap<Node, ASTNode>();
const fragmentArgumentViewByNative = new WeakMap<Node, ASTNode>();
const nativeVariableLists = new WeakMap<readonly unknown[], readonly NativeVariable[]>();

export function nativeVariableDefinitions(
  nodes: readonly VariableDefinitionNode[],
): readonly NativeVariable[] | undefined {
  return nativeVariableLists.get(nodes);
}

type Projection = Shape | 'fragmentArgument';

// @ref LLP 0011#resolver-routing-by-coordinate
function replaceSelections(this: ASTNode, selections: readonly SelectionNode[]) {
  Object.defineProperty(this, 'selections', {
    value: selections,
    writable: true,
    configurable: true,
    enumerable: true,
  });
  let node = this;
  for (;;) {
    const view = nativeByView.get(node);
    if (!view) break;
    nativeByView.delete(node);
    viewByNative.delete('kind' in view ? view : view.native);
    if (!(view instanceof BranchView)) break;
    node = view.parent;
  }
}

function defineLazy(
  target: object,
  key: string | number,
  field: NonNullable<unknown>,
  shape: Projection,
  parent?: ASTNode,
): void {
  let pending = true;
  Object.defineProperty(target, key, {
    enumerable: true,
    configurable: key === 'selections',
    set: key === 'selections' ? replaceSelections : undefined,
    get() {
      if (pending) {
        const owner =
          key === 'selectionSet' || key === 'selections' || key === 'definitions'
            ? (target as ASTNode)
            : parent;
        const value = fromField(field, shape, true, owner);
        if (key === 'variableDefinitions') {
          nativeVariableLists.set(
            value as readonly VariableDefinitionNode[],
            field as readonly NativeVariable[],
          );
        }
        field = value;
        pending = false;
      }
      return field;
    },
  });
}

function list(
  items: readonly (Node | string)[],
  shape: Projection,
  lazy: boolean,
  parent?: ASTNode,
): readonly unknown[] {
  if (!lazy) return items.map(item => fromField(item, shape, false));
  if (!items.length) return EMPTY;

  const selections = parent?.kind === Kind.SELECTION_SET;
  const result = new Array(items.length);
  for (let index = 0; index < items.length; index++) {
    const item = items[index];
    if (
      selections &&
      typeof item !== 'string' &&
      item.kind === NativeKind.Field &&
      !item.selectionSet &&
      !item.arguments.length &&
      !item.directives.length
    ) {
      result[index] = leafField(item);
    } else {
      defineLazy(result, index, item, shape, parent);
    }
  }

  return selections ? sharedArray(result) : result;
}

// @ref LLP 0011#resolver-routing-by-coordinate
class NodeRecord {
  constructor(record: Node | ASTNode) {
    return record;
  }
}

class NodeLink extends NodeRecord {
  readonly #peer: Node | ASTNode;

  constructor(record: Node | ASTNode, peer: Node | ASTNode) {
    super(record);
    this.#peer = peer;
  }

  static get(record: Node): ASTNode | undefined;
  static get(record: ASTNode): Node | undefined;
  static get(record: Node | ASTNode) {
    if (#peer in record) return record.#peer;
  }
}

class LiteralContainer extends NodeLink {
  #children?: readonly ASTNode[];

  static pendingItems(node: ListValueNode) {
    if (#children in node && !node.#children) {
      const native = NodeLink.get(node);
      if (native?.kind === NativeKind.List) return native.items;
    }
  }

  static readonly children = {
    enumerable: true,
    get(this: LiteralContainer & ASTNode) {
      if (this.#children) return this.#children;
      const native = NodeLink.get(this);
      if (native?.kind !== NativeKind.List && native?.kind !== NativeKind.Object) return;
      const items = native.kind === NativeKind.List ? native.items : native.fields;
      return (this.#children = items.length ? items.map(viewNativeNode) : EMPTY);
    },
  };
}

export const nativeList = LiteralContainer.pendingItems;

function literalView(native: Node): ASTNode | undefined {
  let view: ASTNode;
  switch (native.kind) {
    case NativeKind.List:
    case NativeKind.Object: {
      const list = native.kind === NativeKind.List;
      view = Object.defineProperty(
        { kind: list ? Kind.LIST : Kind.OBJECT },
        list ? 'values' : 'fields',
        LiteralContainer.children,
      ) as ASTNode;
      new LiteralContainer(view, native);
      new NodeLink(native, view);
      return view;
    }
    case NativeKind.ObjectField:
      view = {
        kind: Kind.OBJECT_FIELD,
        name: publicName(native.name),
        value: viewNativeNode(native.value) as ValueNode,
      };
      break;
    case NativeKind.Variable:
      view = { kind: Kind.VARIABLE, name: publicName(native.name) };
      break;
    case NativeKind.String:
      view = { kind: Kind.STRING, value: native.value, block: native.block };
      break;
    case NativeKind.Null:
      view = { kind: Kind.NULL };
      break;
    case NativeKind.Int:
    case NativeKind.Float:
    case NativeKind.Enum:
    case NativeKind.Boolean:
      view = { kind: nativeKinds[native.kind], value: native.value } as ValueNode;
      break;
    default:
      return;
  }
  new NodeLink(view, native);
  // @ref LLP 0011#shapes-at-the-boundary-decided
  if (native.kind !== NativeKind.Boolean && native.kind !== NativeKind.Null) {
    new NodeLink(native, view);
  }
  return view;
}

function leafField(native: NativeField): ASTNode {
  const existing = NodeLink.get(native) ?? viewByNative.get(native);
  if (existing) return existing;

  const field = {
    kind: Kind.FIELD,
    alias: native.alias === null ? undefined : publicName(native.alias),
    name: publicName(native.name),
    arguments: undefined,
    directives: undefined,
    selectionSet: undefined,
  };
  new NodeLink(field, native);
  new NodeLink(native, field);
  return field;
}

function publicName(value: string): NameNode {
  return { kind: Kind.NAME, value };
}

function publicWrapper(
  kind: typeof Kind.NAMED_TYPE | typeof Kind.VARIABLE,
  name: string,
  lazy: boolean,
): object {
  if (!lazy) return { kind, name: publicName(name) };
  const node = { kind };
  defineLazy(node, 'name', name, 'name');
  return node;
}

function fromField(
  value: NonNullable<unknown>,
  shape: Projection,
  lazy: boolean,
  parent?: ASTNode,
): NonNullable<unknown> {
  switch (shape) {
    case 'scalar':
      return value;
    case 'node':
      return fromNative(value as Node, lazy, undefined, undefined, parent);
    case 'nodes':
      return list(value as readonly Node[], 'node', lazy, parent);
    case 'fragmentArguments':
      return list(value as readonly Node[], 'fragmentArgument', lazy);
    case 'fragmentArgument':
      return fromNative(value as Node, lazy, Kind.FRAGMENT_ARGUMENT);
    case 'name':
      return publicName(value as string);
    case 'namedType':
      return publicWrapper(Kind.NAMED_TYPE, value as string, lazy);
    case 'variable':
      return publicWrapper(Kind.VARIABLE, value as string, lazy);
    case 'names':
      return list(value as readonly string[], 'name', lazy);
    case 'namedTypes':
      return list(value as readonly string[], 'namedType', lazy);
  }
}

function isOptionalList(kind: ViewKind, key: string): boolean {
  switch (key) {
    case 'definitions':
    case 'selections':
    case 'locations':
      return false;
    case 'values':
      return kind !== Kind.LIST;
    case 'fields':
      return kind !== Kind.OBJECT;
    case 'operationTypes':
      return kind !== Kind.SCHEMA_DEFINITION;
    default:
      return true;
  }
}

export function viewKind(native: Node) {
  return 'extension' in native && native.extension
    ? extensions[native.kind]
    : nativeKinds[native.kind];
}

function fromNative(
  native: Node,
  lazy: boolean,
  override?: ViewKind,
  tokenCount?: number,
  parent?: ASTNode,
): ASTNode {
  const views = override === Kind.FRAGMENT_ARGUMENT ? fragmentArgumentViewByNative : viewByNative;
  const existing = lazy ? (NodeLink.get(native) ?? views.get(native)) : undefined;
  if (existing) {
    if (parent && nativeByView.get(existing) === native) {
      nativeByView.set(existing, new BranchView(native, parent));
    }
    return existing;
  }

  if (lazy) {
    const literal = literalView(native);
    if (literal) return literal;
  }

  if (!lazy && native.kind === NativeKind.List) {
    return foldLists<Value, undefined, ValueNode>(
      native,
      undefined,
      item =>
        item.kind === NativeKind.List
          ? { items: item.items, context: undefined }
          : { value: fromNativeNode(item) },
      values => ({ kind: Kind.LIST, values }),
    )!;
  }
  if (!lazy && (native.kind === NativeKind.ListType || native.kind === NativeKind.NonNullType)) {
    const wrappers = [];
    while (native.kind !== NativeKind.NamedType) {
      wrappers.push(native.kind);
      native = native.type;
    }
    let result: TypeNode = { kind: Kind.NAMED_TYPE, name: publicName(native.name) };
    while (wrappers.length) {
      if (wrappers.pop() === NativeKind.ListType) result = { kind: Kind.LIST_TYPE, type: result };
      else result = { kind: Kind.NON_NULL_TYPE, type: result } as TypeNode;
    }
    return result;
  }

  const kind = override ?? viewKind(native);
  if (kind === undefined) throw new TypeError('Unknown native AST kind: ' + native.kind);

  const node: Record<string, unknown> = { kind };
  if (lazy && native.kind === NativeKind.Document) {
    defineLazy(node, 'definitions', native.definitions, 'nodes');
  } else if (lazy && native.kind === NativeKind.SelectionSet) {
    defineLazy(node, 'selections', native.selections, 'nodes');
  } else {
    const source = native as unknown as Record<string, unknown>;
    for (const [key, shape, nativeKey = key] of layouts[kind][1]) {
      const stored = source[nativeKey];
      const field =
        Array.isArray(stored) && !stored.length && isOptionalList(kind, key) ? undefined : stored;
      if (field == null) {
        node[key] = undefined;
      } else if (lazy && shape !== 'scalar') {
        defineLazy(node, key, field, shape);
      } else {
        node[key] = fromField(field, shape, false);
      }
    }
  }
  if (tokenCount !== undefined) node.tokenCount = tokenCount;
  const result = node as unknown as ASTNode;
  if (lazy) {
    nativeByView.set(
      result,
      native.kind === NativeKind.Document
        ? new DocumentView(native)
        : parent
          ? new BranchView(native, parent)
          : native,
    );
    views.set(native, result);
  }
  return result;
}

type Convert = (node: ASTNode) => Node | string;

function toField(value: unknown, shape: Shape, convert: Convert): unknown {
  switch (shape) {
    case 'scalar':
      return value;
    case 'node':
      return value == null ? null : convert(value as ASTNode);
    case 'nodes':
    case 'fragmentArguments':
      return value == null ? EMPTY : (value as readonly ASTNode[]).map(convert);
    case 'name':
      return (value as NameNode | undefined)?.value ?? null;
    case 'namedType':
    case 'variable':
      return (value as { name: NameNode } | undefined)?.name.value ?? null;
    case 'names':
      return value == null
        ? EMPTY
        : sharedArray(Array.from(value as readonly NameNode[], name => name.value));
    case 'namedTypes':
      return value == null
        ? EMPTY
        : (value as readonly { name: NameNode }[]).map(type => type.name.value);
  }
}

/** Converts a native node or name to a GraphQL.js AST node. */
export function fromNativeNode(native: ConstValue): ConstValueNode;
export function fromNativeNode(native: Value): ValueNode;
export function fromNativeNode(native: TypeRef): TypeNode;
export function fromNativeNode(native: SchemaCoordinate): SchemaCoordinateNode;
export function fromNativeNode(native: NativeDocument | SchemaDocument): DocumentNode;
export function fromNativeNode(native: string): NameNode;
export function fromNativeNode(native: Node | string): ASTNode;
export function fromNativeNode(native: Node | string): ASTNode {
  return typeof native === 'string' ? publicName(native) : fromNative(native, false);
}

/** Converts a GraphQL.js AST node to a native node or name string. */
export function toNativeNode(node: NameNode): string;
export function toNativeNode(node: ConstValueNode): ConstValue;
export function toNativeNode(node: ValueNode): Value;
export function toNativeNode(node: TypeNode): TypeRef;
export function toNativeNode(node: SchemaCoordinateNode): SchemaCoordinate;
export function toNativeNode(node: DocumentNode): NativeDocument;
export function toNativeNode(node: Exclude<ASTNode, NameNode>): Node;
export function toNativeNode(node: ASTNode): Node | string;
export function toNativeNode(node: ASTNode): Node | string {
  return convertNode(node, toNativeNode);
}

// @ref LLP 0011#resolver-routing-by-coordinate
function convertForeignNode(node: ASTNode): Node | string {
  const native = convertNode(node, convertForeignNode);
  if (
    typeof native !== 'string' &&
    (node.kind === Kind.FIELD ||
      node.kind === Kind.OPERATION_DEFINITION ||
      node.kind === Kind.FRAGMENT_DEFINITION ||
      'loc' in node)
  ) {
    viewByNative.set(native, node);
  }
  return native;
}

function convertNode(node: ASTNode, convert: Convert): Node | string {
  if (node.kind === Kind.NAME) return node.value;
  if (node.kind === Kind.DOCUMENT) return toNativeDocument(node);

  const linked = NodeLink.get(node);
  if (linked) return linked;

  const original = nativeByView.get(node);
  if (original) return 'kind' in original ? original : original.native;

  switch (node.kind) {
    case Kind.LIST:
      return foldLists<ValueNode, undefined, Value>(
        node,
        undefined,
        item =>
          item.kind === Kind.LIST && !NodeLink.get(item)
            ? { items: item.values, context: undefined }
            : { value: convert(item) as Value },
        (items, source) => {
          const result = { kind: NativeKind.List, items } as const;
          if (convert === convertForeignNode && 'loc' in source) viewByNative.set(result, source);
          return result;
        },
      )!;
    case Kind.LIST_TYPE:
    case Kind.NON_NULL_TYPE: {
      const wrappers = [];
      while (node.kind !== Kind.NAMED_TYPE && !nativeByView.has(node)) {
        wrappers.push(node);
        node = node.type;
      }
      let result = convert(node) as TypeRef;
      while (wrappers.length) {
        const wrapper = wrappers.pop()!;
        result = {
          kind: wrapper.kind === Kind.LIST_TYPE ? NativeKind.ListType : NativeKind.NonNullType,
          type: result,
        } as TypeRef;
        if (convert === convertForeignNode && 'loc' in wrapper) viewByNative.set(result, wrapper);
      }
      return result;
    }
    case Kind.SELECTION_SET:
      return {
        kind: NativeKind.SelectionSet,
        selections: toField(node.selections, 'nodes', convert),
      } as Node;
    case Kind.FIELD:
      return {
        kind: NativeKind.Field,
        alias: node.alias?.value ?? null,
        name: node.name?.value ?? null,
        arguments: toField(node.arguments, 'nodes', convert),
        directives: toField(node.directives, 'nodes', convert),
        selectionSet: toField(node.selectionSet, 'node', convert),
      } as Node;
    case Kind.INLINE_FRAGMENT:
      return {
        kind: NativeKind.InlineFragment,
        typeCondition: node.typeCondition?.name.value ?? null,
        directives: toField(node.directives, 'nodes', convert),
        selectionSet: toField(node.selectionSet, 'node', convert),
      } as Node;
    case Kind.DIRECTIVE:
      return {
        kind: NativeKind.Directive,
        name: node.name?.value ?? null,
        arguments: toField(node.arguments, 'nodes', convert),
      } as Node;
  }

  const [kind, fields, defaults] = layouts[node.kind];
  const result: Record<string, unknown> = { kind, ...defaults };
  const source = node as unknown as Record<string, unknown>;
  for (const [key, shape, nativeKey = key] of fields) {
    const value = source[key];
    if (value === undefined && defaults && Object.hasOwn(defaults, nativeKey)) continue;
    result[nativeKey] = toField(value, shape, convert);
  }

  return result as unknown as Node;
}

/** Converts a native document to a GraphQL.js document node. */
export function fromNativeDocument(native: NativeDocument | SchemaDocument): DocumentNode {
  return fromNative(native, false) as DocumentNode;
}

function convertDocument(document: DocumentNode, convert: Convert): NativeDocument {
  return {
    kind: NativeKind.Document,
    definitions: document.definitions.map(convert) as NativeDocument['definitions'],
  };
}

export function viewParsedDocument(document: DocumentNode, tokenCount?: number): DocumentNode {
  return viewNativeDocument(convertDocument(document, toNativeNode), tokenCount);
}

export function parsedDocument(document: DocumentNode): NativeDocument | undefined {
  const view = nativeByView.get(document);
  if (view instanceof DocumentView) return view.native;
}

export function validationPasses(
  document: DocumentNode,
  schema: GraphQLSchema,
  create = true,
  mode = 0,
) {
  const owner = nativeByView.get(document);
  if (!(owner instanceof DocumentView)) return;

  let rules = owner.passes?.get(schema);
  if (!create) return mode ? rules?.modes?.[mode] : rules;
  if (!rules) {
    const passes = (owner.passes ??= new WeakMap());
    passes.set(schema, (rules = new WeakSet()));
  }
  if (!mode) return rules;

  const modes = (rules.modes ??= []);
  return (modes[mode] ??= new WeakSet<ValidationRule | readonly ValidationRule[]>());
}

/** Returns the native representation of a GraphQL.js document. */
export function toNativeDocument(document: DocumentNode): NativeDocument {
  return parsedDocument(document) ?? convertDocument(document, convertForeignNode);
}

export function viewNativeDocument(document: NativeDocument, tokenCount?: number): DocumentNode {
  return fromNative(document, true, undefined, tokenCount) as DocumentNode;
}

export function viewNativeNode(native: Node): ASTNode {
  return fromNative(native, true);
}
