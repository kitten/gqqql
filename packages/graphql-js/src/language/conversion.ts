import { EMPTY, Kind as NativeKind } from '@gqqql/ast';
import type {
  ConstValue, Document, ExecutableDefinition, Node, SchemaCoordinate, SchemaDocument,
  TypeRef, TypeSystemDefinition, Value, VariableDefinition as NativeVariable,
} from '@gqqql/ast';
import type { ASTNode, ConstValueNode, DocumentNode, NameNode, SchemaCoordinateNode, TypeNode, ValueNode, VariableDefinitionNode } from './ast';
import { Kind } from './kinds';

export type NativeDocument = Document<ExecutableDefinition | TypeSystemDefinition>;

type Shape = 'scalar' | 'node' | 'nodes' | 'name' | 'namedType' | 'names' | 'namedTypes' | 'variable' | 'fragmentArguments';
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
  [Kind.OPERATION_DEFINITION]: [NativeKind.Operation, [description, operation, name, variables, directives, selectionSet]],
  [Kind.FRAGMENT_DEFINITION]: [NativeKind.Fragment, [description, name, variables, ['typeCondition', 'namedType'], directives, selectionSet]],
  [Kind.VARIABLE_DEFINITION]: [NativeKind.VariableDefinition, [description, ['variable', 'variable', 'name'], type, defaultValue, directives]],
  [Kind.VARIABLE]: [NativeKind.Variable, [name]],
  [Kind.SELECTION_SET]: [NativeKind.SelectionSet, [['selections', 'nodes']]],
  [Kind.FIELD]: [NativeKind.Field, [['alias', 'name'], name, args, directives, selectionSet]],
  [Kind.FRAGMENT_SPREAD]: [NativeKind.FragmentSpread, [name, ['arguments', 'fragmentArguments'], directives]],
  [Kind.INLINE_FRAGMENT]: [NativeKind.InlineFragment, [['typeCondition', 'namedType'], directives, selectionSet]],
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
  [Kind.SCHEMA_DEFINITION]: [NativeKind.Schema, [description, directives, rootOperations], definition],
  [Kind.SCHEMA_EXTENSION]: [NativeKind.Schema, [directives, rootOperations], extension],
  [Kind.OPERATION_TYPE_DEFINITION]: [NativeKind.RootOperation, [operation, ['type', 'namedType']]],
  [Kind.SCALAR_TYPE_DEFINITION]: [NativeKind.ScalarType, [description, name, directives], definition],
  [Kind.SCALAR_TYPE_EXTENSION]: [NativeKind.ScalarType, [name, directives], extension],
  [Kind.OBJECT_TYPE_DEFINITION]: [NativeKind.ObjectType, [description, name, interfaces, directives, fields], definition],
  [Kind.OBJECT_TYPE_EXTENSION]: [NativeKind.ObjectType, [name, interfaces, directives, fields], extension],
  [Kind.INTERFACE_TYPE_DEFINITION]: [NativeKind.InterfaceType, [description, name, interfaces, directives, fields], definition],
  [Kind.INTERFACE_TYPE_EXTENSION]: [NativeKind.InterfaceType, [name, interfaces, directives, fields], extension],
  [Kind.UNION_TYPE_DEFINITION]: [NativeKind.UnionType, [description, name, directives, members], definition],
  [Kind.UNION_TYPE_EXTENSION]: [NativeKind.UnionType, [name, directives, members], extension],
  [Kind.ENUM_TYPE_DEFINITION]: [NativeKind.EnumType, [description, name, directives, values], definition],
  [Kind.ENUM_TYPE_EXTENSION]: [NativeKind.EnumType, [name, directives, values], extension],
  [Kind.INPUT_OBJECT_TYPE_DEFINITION]: [NativeKind.InputObjectType, [description, name, directives, fields], definition],
  [Kind.INPUT_OBJECT_TYPE_EXTENSION]: [NativeKind.InputObjectType, [name, directives, fields], extension],
  [Kind.FIELD_DEFINITION]: [NativeKind.FieldDefinition, [description, name, args, type, directives]],
  [Kind.INPUT_VALUE_DEFINITION]: [NativeKind.InputValueDefinition, [description, name, type, defaultValue, directives]],
  [Kind.ENUM_VALUE_DEFINITION]: [NativeKind.EnumValueDefinition, [description, name, directives]],
  [Kind.DIRECTIVE_DEFINITION]: [NativeKind.DirectiveDefinition, [description, name, args, directives, ['repeatable', 'scalar'], ['locations', 'names']], definition],
  [Kind.DIRECTIVE_EXTENSION]: [NativeKind.DirectiveDefinition, [name, directives], { ...extension, arguments: EMPTY, repeatable: false, locations: EMPTY }],
  [Kind.TYPE_COORDINATE]: [NativeKind.TypeCoordinate, [name]],
  [Kind.MEMBER_COORDINATE]: [NativeKind.MemberCoordinate, [['name', 'name', 'type'], ['memberName', 'name', 'member']]],
  [Kind.ARGUMENT_COORDINATE]: [NativeKind.ArgumentCoordinate, [['name', 'name', 'type'], ['fieldName', 'name', 'member'], ['argumentName', 'name', 'argument']]],
  [Kind.DIRECTIVE_COORDINATE]: [NativeKind.DirectiveCoordinate, [name]],
  [Kind.DIRECTIVE_ARGUMENT_COORDINATE]: [NativeKind.DirectiveArgumentCoordinate, [name, ['argumentName', 'name', 'argument']]],
};

type ViewKind = keyof typeof layouts;
const nativeKinds: Partial<Record<NativeKind, ViewKind>> = { [NativeKind.SchemaDocument]: Kind.DOCUMENT };
const extensions: Partial<Record<NativeKind, ViewKind>> = {};
const visitorKeys: Record<string, readonly string[]> = { [Kind.NAME]: EMPTY };
for (const key of Object.keys(layouts) as ViewKind[]) {
  const [nativeKind, fields, defaults] = layouts[key];
  if (defaults && 'extension' in defaults && defaults.extension) {
    extensions[nativeKind] = key;
  } else if (key !== Kind.FRAGMENT_ARGUMENT) {
    nativeKinds[nativeKind] = key;
  }
  visitorKeys[key] = Object.freeze(fields.filter(([, shape]) => shape !== 'scalar').map(([key]) => key));
}

export const QueryDocumentKeys = Object.freeze(visitorKeys) as {
  [N in ASTNode as N['kind']]: ReadonlyArray<keyof N>;
};

export function isNode(value: unknown): value is ASTNode {
  return value !== null && typeof value === 'object' && 'kind' in value &&
    typeof value.kind === 'string' && Object.hasOwn(QueryDocumentKeys, value.kind);
}

const nativeByView = new WeakMap<ASTNode, Node>();
const viewByNative = new WeakMap<Node, ASTNode>();
const fragmentArgumentViewByNative = new WeakMap<Node, ASTNode>();
const nativeVariableLists = new WeakMap<readonly unknown[], readonly NativeVariable[]>();

export function nativeVariableDefinitions(nodes: readonly VariableDefinitionNode[]): readonly NativeVariable[] | undefined {
  return nativeVariableLists.get(nodes);
}

function defineLazy(target: object, key: string | number, compute: () => unknown): void {
  let pending: (() => unknown) | undefined = compute;
  let value: unknown;
  Object.defineProperty(target, key, {
    enumerable: true,
    get() {
      if (pending) {
        value = pending();
        pending = undefined;
      }
      return value;
    },
  });
}

function list<T>(items: readonly T[], project: (item: T) => unknown, lazy: boolean): readonly unknown[] {
  if (!lazy) return items.map(project);
  if (!items.length) return EMPTY;
  const result = new Array(items.length);
  for (let index = 0; index < items.length; index++) {
    defineLazy(result, index, () => project(items[index]));
  }
  return Object.freeze(result);
}

function publicName(value: string, lazy: boolean): NameNode {
  const node = { kind: Kind.NAME, value } as const;
  return lazy ? Object.freeze(node) : node;
}

function publicWrapper(kind: typeof Kind.NAMED_TYPE | typeof Kind.VARIABLE, name: string, lazy: boolean): object {
  if (!lazy) return { kind, name: publicName(name, false) };
  const node = { kind };
  defineLazy(node, 'name', () => publicName(name, true));
  return Object.freeze(node);
}

function fromField(value: NonNullable<unknown>, shape: Shape, lazy: boolean): unknown {
  switch (shape) {
    case 'scalar': return value;
    case 'node': return fromNative(value as Node, lazy);
    case 'nodes': return list(value as readonly Node[], node => fromNative(node, lazy), lazy);
    case 'fragmentArguments':
      return list(value as readonly Node[], node => fromNative(node, lazy, Kind.FRAGMENT_ARGUMENT), lazy);
    case 'name': return publicName(value as string, lazy);
    case 'namedType': return publicWrapper(Kind.NAMED_TYPE, value as string, lazy);
    case 'variable': return publicWrapper(Kind.VARIABLE, value as string, lazy);
    case 'names': return list(value as readonly string[], name => publicName(name, lazy), lazy);
    case 'namedTypes': return list(value as readonly string[], name => publicWrapper(Kind.NAMED_TYPE, name, lazy), lazy);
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

function fromNative(native: Node, lazy: boolean, override?: ViewKind, tokenCount?: number): ASTNode {
  const views = override === Kind.FRAGMENT_ARGUMENT ? fragmentArgumentViewByNative : viewByNative;
  const existing = lazy ? views.get(native) : undefined;
  if (existing) return existing;

  const kind = override ?? ('extension' in native && native.extension ? extensions[native.kind] : nativeKinds[native.kind]);
  if (kind === undefined) throw new TypeError('Unknown native AST kind: ' + native.kind);
  const node: Record<string, unknown> = { kind };
  const source = native as unknown as Record<string, unknown>;
  for (const [key, shape, nativeKey = key] of layouts[kind][1]) {
    const stored = source[nativeKey];
    const field = Array.isArray(stored) && !stored.length && isOptionalList(kind, key) ? undefined : stored;
    if (field == null) {
      node[key] = undefined;
    } else if (lazy && shape !== 'scalar') {
      defineLazy(node, key, () => {
        const value = fromField(field, shape, true);
        if (key === 'variableDefinitions') {
          nativeVariableLists.set(value as readonly VariableDefinitionNode[], field as readonly NativeVariable[]);
        }
        return value;
      });
    } else {
      node[key] = fromField(field, shape, false);
    }
  }
  if (tokenCount !== undefined) node.tokenCount = tokenCount;
  const result = node as unknown as ASTNode;
  if (lazy) {
    Object.freeze(result);
    nativeByView.set(result, native);
    views.set(native, result);
  }
  return result;
}

function toField(value: unknown, shape: Shape): unknown {
  switch (shape) {
    case 'scalar': return value;
    case 'node': return value == null ? null : toNativeNode(value as ASTNode);
    case 'nodes':
    case 'fragmentArguments':
      return value == null ? EMPTY : (value as readonly ASTNode[]).map(toNativeNode);
    case 'name': return (value as NameNode | undefined)?.value ?? null;
    case 'namedType':
    case 'variable':
      return (value as { name: NameNode } | undefined)?.name.value ?? null;
    case 'names': return value == null ? EMPTY : (value as readonly NameNode[]).map(name => name.value);
    case 'namedTypes':
      return value == null ? EMPTY : (value as readonly { name: NameNode }[]).map(type => type.name.value);
  }
}

export function fromNativeNode(native: ConstValue): ConstValueNode;
export function fromNativeNode(native: Value): ValueNode;
export function fromNativeNode(native: TypeRef): TypeNode;
export function fromNativeNode(native: SchemaCoordinate): SchemaCoordinateNode;
export function fromNativeNode(native: NativeDocument | SchemaDocument): DocumentNode;
export function fromNativeNode(native: string): NameNode;
export function fromNativeNode(native: Node | string): ASTNode;
export function fromNativeNode(native: Node | string): ASTNode {
  return typeof native === 'string' ? publicName(native, false) : fromNative(native, false);
}

export function toNativeNode(node: NameNode): string;
export function toNativeNode(node: ConstValueNode): ConstValue;
export function toNativeNode(node: ValueNode): Value;
export function toNativeNode(node: TypeNode): TypeRef;
export function toNativeNode(node: SchemaCoordinateNode): SchemaCoordinate;
export function toNativeNode(node: DocumentNode): NativeDocument;
export function toNativeNode(node: Exclude<ASTNode, NameNode>): Node;
export function toNativeNode(node: ASTNode): Node | string;
export function toNativeNode(node: ASTNode): Node | string {
  if (node.kind === Kind.NAME) return node.value;
  if (node.kind === Kind.DOCUMENT) return toNativeDocument(node);
  const original = nativeByView.get(node);
  if (original) return original;

  switch (node.kind) {
    case Kind.SELECTION_SET:
      return { kind: NativeKind.SelectionSet, selections: toField(node.selections, 'nodes') } as Node;
    case Kind.FIELD:
      return {
        kind: NativeKind.Field,
        alias: node.alias?.value ?? null,
        name: node.name?.value ?? null,
        arguments: toField(node.arguments, 'nodes'),
        directives: toField(node.directives, 'nodes'),
        selectionSet: toField(node.selectionSet, 'node'),
      } as Node;
    case Kind.INLINE_FRAGMENT:
      return {
        kind: NativeKind.InlineFragment,
        typeCondition: node.typeCondition?.name.value ?? null,
        directives: toField(node.directives, 'nodes'),
        selectionSet: toField(node.selectionSet, 'node'),
      } as Node;
    case Kind.DIRECTIVE:
      return {
        kind: NativeKind.Directive,
        name: node.name?.value ?? null,
        arguments: toField(node.arguments, 'nodes'),
      } as Node;
  }

  const [kind, fields, defaults] = layouts[node.kind];
  const result: Record<string, unknown> = { kind, ...defaults };
  const source = node as unknown as Record<string, unknown>;
  for (const [key, shape, nativeKey = key] of fields) {
    const value = source[key];
    if (value === undefined && defaults && Object.hasOwn(defaults, nativeKey)) continue;
    result[nativeKey] = toField(value, shape);
  }
  return result as unknown as Node;
}

export function fromNativeDocument(native: NativeDocument | SchemaDocument): DocumentNode {
  return fromNative(native, false) as DocumentNode;
}

export function nativeDocumentView(document: DocumentNode): NativeDocument | undefined {
  const original = nativeByView.get(document);
  if (original?.kind === NativeKind.Document) return original;
}

export function toNativeDocument(document: DocumentNode): NativeDocument {
  const original = nativeDocumentView(document);
  if (original) return original;
  return {
    kind: NativeKind.Document,
    definitions: document.definitions.map(toNativeNode) as NativeDocument['definitions'],
  };
}

interface Projection {
  reusable: boolean;
  compared: number;
}

const arrayMap = Array.prototype.map;

function projectList(source: readonly ASTNode[], projection: Projection): readonly (Node | string)[] {
  const map = source.map;
  if (!projection.reusable || !Array.isArray(source) || map !== arrayMap ||
      Object.getPrototypeOf(source) !== Array.prototype || Object.hasOwn(source, 'constructor')) {
    projection.reusable = false;
    return Reflect.apply(map, source, [toNativeNode]);
  }
  const result = Reflect.apply(map, source, [(child: ASTNode) => projectNode(child, projection)]);
  if (!Array.isArray(result) || Object.getPrototypeOf(result) !== Array.prototype) projection.reusable = false;
  return result;
}

function projectValue(value: unknown, shape: Shape, projection: Projection): unknown {
  switch (shape) {
    case 'nodes':
    case 'fragmentArguments':
      return value == null ? EMPTY : projectList(value as readonly ASTNode[], projection);
    case 'node':
      return value == null ? null : projectNode(value as ASTNode, projection);
    case 'names':
    case 'namedTypes':
      projection.reusable = false;
      return toField(value, shape);
    default: {
      const scalar = toField(value, shape);
      if (scalar !== null && (typeof scalar === 'object' || typeof scalar === 'function')) projection.reusable = false;
      return scalar;
    }
  }
}

function projectNode(node: ASTNode, projection: Projection): Node | string {
  if (!projection.reusable) return toNativeNode(node);
  const kind = node.kind;
  if (kind === Kind.NAME || kind === Kind.DOCUMENT || nativeByView.has(node)) {
    projection.reusable = false;
    return toNativeNode(node);
  }
  const [nativeKind, fields, defaults] = layouts[kind];
  const projected: Record<string, unknown> = { kind: nativeKind, ...defaults };
  const source = node as unknown as Record<string, unknown>;
  for (const [key, shape, nativeKey = key] of fields) {
    const value = source[key];
    if (value === undefined && defaults && Object.hasOwn(defaults, nativeKey)) continue;
    projected[nativeKey] = projectValue(value, shape, projection);
  }
  return projected as unknown as Node;
}

const builtinArraySpecies = Object.getOwnPropertyDescriptor(Array, Symbol.species)?.get;
interface Snapshot {
  readonly document: NativeDocument;
  readonly keys: readonly (readonly string[])[];
}

const executableSnapshots = new WeakMap<DocumentNode, Snapshot | null>();

function freezeSnapshot(value: unknown, keys: (readonly string[])[]): unknown {
  if (value === null || typeof value !== 'object' || value === EMPTY) return value;
  const slot = keys.length;
  keys.push(EMPTY);
  let copy: unknown[] | Record<string, unknown>;
  if (Array.isArray(value)) {
    copy = new Array(value.length);
    for (let index = 0; index < value.length; index++) {
      if (Object.hasOwn(value, index)) copy[index] = freezeSnapshot(value[index], keys);
    }
  } else {
    copy = {};
    for (const [key, child] of Object.entries(value)) copy[key] = freezeSnapshot(child, keys);
  }
  keys[slot] = Object.keys(copy);
  return Object.freeze(copy);
}

function equalSnapshot(left: unknown, right: unknown, keys: Snapshot['keys'], state: Projection): boolean {
  if (right === EMPTY && left === EMPTY) return true;
  if (right === null || typeof right !== 'object') return Object.is(left, right);
  if (!left || typeof left !== 'object') return false;
  if (Array.isArray(left) !== Array.isArray(right)) return false;
  if (Array.isArray(left) && left.length !== (right as unknown[]).length) return false;
  const a = left as Record<string, unknown>;
  const b = right as Record<string, unknown>;
  const fields = Object.keys(a);
  const prior = right === EMPTY ? EMPTY : keys[state.compared++];
  if (fields.length !== prior.length) return false;
  for (let index = 0; index < fields.length; index++) {
    const key = fields[index];
    if (key !== prior[index] || !equalSnapshot(a[key], b[key], keys, state)) return false;
  }
  return true;
}

function compareExecutionDocument(document: DocumentNode, previous: Snapshot | null): NativeDocument {
  if (Array.prototype.constructor !== Array ||
      Object.getOwnPropertyDescriptor(Array, Symbol.species)?.get !== builtinArraySpecies) {
    return toNativeDocument(document);
  }
  const projection = { reusable: true, compared: 0 };
  const native = {
    kind: NativeKind.Document,
    definitions: projectList(document.definitions, projection) as NativeDocument['definitions'],
  } as const;
  if (!projection.reusable) {
    executableSnapshots.set(document, null);
    return native;
  }
  if (previous && equalSnapshot(native, previous.document, previous.keys, projection)) return previous.document;
  const keys: (readonly string[])[] = [];
  const result = freezeSnapshot(native, keys) as NativeDocument;
  executableSnapshots.set(document, { document: result, keys });
  return result;
}

export function executionDocument(document: DocumentNode): NativeDocument {
  const previous = executableSnapshots.get(document);
  if (previous !== undefined) return compareExecutionDocument(document, previous);
  const native = toNativeDocument(document);
  executableSnapshots.set(document, null);
  return native;
}

export function viewNativeDocument(document: NativeDocument, tokenCount?: number): DocumentNode {
  return fromNative(document, true, undefined, tokenCount) as DocumentNode;
}

export function viewNativeNode(native: Node): ASTNode {
  return fromNative(native, true);
}
