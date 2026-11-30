// @ref LLP 0011#shapes-at-the-boundary-decided
import { Kind, type Field as NativeField, type SelectionSet } from '@gqqql/ast';
import { rootType, unwrapType, type Object as NativeObject, type Schema } from '@gqqql/schema';
import {
  fieldFailure, execute as executeNative, executeIncrementally as executeNativeIncrementally, subscribe as subscribeNative,
  type ExecutionRequest, type FieldResolver, type PlainFieldResolver, type PromiseOrValue, type ResolverField,
} from '@gqqql/execution';
import type { GraphQLResult, IncrementalPayload, InitialIncrementalPayload, SubsequentIncrementalPayload } from '@gqqql/execution';
import type { ValueMap } from '@gqqql/values';
import { compatibilitySchema } from './feature-schema';
import { GraphQLError, fromResponseError, type GraphQLFormattedError } from './error';
import {
  getOperationAST, type DocumentNode, type NativeDocument,
  type FieldNode, type FragmentDefinitionNode, type OperationDefinitionNode, type VariableDefinitionNode,
} from './language/index';
import { executionDocument, nativeDocumentView, viewNativeNode } from './language/conversion';
import {
  GraphQLEnumType, GraphQLList, GraphQLNonNull, GraphQLScalarType, GraphQLObjectType, GraphQLInterfaceType, GraphQLUnionType,
  getNamedType, type GraphQLAbstractType, type GraphQLArgument, type GraphQLField, type GraphQLOutputType, type GraphQLSchema,
} from './schema/index';
import { scalarHooks, toNativeSchema } from './schema/index';
import { getVariableValues, inputValue, prepareVariableInputs, variableMetadata, type VariableValues } from './value';

export interface ResponsePath {
  readonly prev: ResponsePath | undefined;
  readonly key: string | number;
  readonly typename: string | undefined;
}

export type GraphQLFieldResolver<TSource, TContext, TArgs = any, TResult = unknown> =
  (source: TSource, args: ValueMap<TArgs>, context: TContext, info: GraphQLResolveInfo) => TResult;
export type GraphQLTypeResolver<TSource, TContext> =
  (value: TSource, context: TContext, info: GraphQLResolveInfo, abstractType: GraphQLAbstractType) => PromiseOrValue<string | undefined>;
export type GraphQLIsTypeOfFn<TValue, TContext> =
  (value: TValue, context: TContext, info: GraphQLResolveInfo) => PromiseOrValue<boolean>;

export interface GraphQLResolveInfoHelpers {
  readonly promiseAll: <T>(values: readonly (T | PromiseLike<T>)[]) => Promise<Awaited<T>[]>;
  readonly track: (promises: readonly unknown[]) => void;
}

export interface GraphQLResolveInfo {
  readonly fieldName: string;
  readonly fieldNodes: readonly FieldNode[];
  readonly returnType: GraphQLOutputType;
  readonly parentType: GraphQLObjectType;
  readonly path: ResponsePath;
  readonly schema: GraphQLSchema;
  readonly fragments: Readonly<Record<string, FragmentDefinitionNode>>;
  readonly rootValue: unknown;
  readonly operation: OperationDefinitionNode;
  readonly variableValues: VariableValues;
  readonly getAbortSignal: () => AbortSignal | undefined;
  readonly getAsyncHelpers: () => GraphQLResolveInfoHelpers;
}

export interface ExecutionArgs {
  schema: GraphQLSchema;
  document: DocumentNode;
  rootValue?: unknown;
  contextValue?: unknown;
  variableValues?: Readonly<Record<string, unknown>> | null;
  operationName?: string | null;
  fieldResolver?: GraphQLFieldResolver<any, any> | null;
  typeResolver?: GraphQLTypeResolver<any, any> | null;
  subscribeFieldResolver?: GraphQLFieldResolver<any, any> | null;
  hideSuggestions?: boolean | null;
  abortSignal?: AbortSignal | null;
  enableEarlyExecution?: boolean | null;
  hooks?: ExecutionHooks | null;
  options?: { readonly maxCoercionErrors?: number };
}

export interface ExecutionHooks {
  readonly asyncWorkFinished?: (info: AsyncWorkFinishedInfo) => void;
}
export interface AsyncWorkFinishedInfo { readonly validatedExecutionArgs: ValidatedExecutionArgs }

export interface ExecutionResult<TData = Record<string, unknown>, TExtensions = Record<string, unknown>> {
  data?: TData | null;
  errors?: readonly GraphQLError[];
  extensions?: TExtensions;
}

export interface FormattedExecutionResult<TData = Record<string, unknown>, TExtensions = Record<string, unknown>> {
  data?: TData | null;
  errors?: readonly GraphQLFormattedError[];
  extensions?: TExtensions;
}

export interface ValidatedExecutionArgs extends Omit<ExecutionArgs, 'variableValues'> {
  readonly operation: OperationDefinitionNode;
  readonly fragmentDefinitions: Record<string, FragmentDefinitionNode>;
  readonly fragments: Record<string, { readonly definition: FragmentDefinitionNode }>;
  readonly rawVariableValues: ExecutionArgs['variableValues'];
  readonly variableValues: VariableValues;
  readonly externalAbortSignal?: AbortSignal;
}

export function responsePathAsArray(path: ResponsePath | undefined): (string | number)[] {
  const keys: (string | number)[] = [];
  for (let part = path; part; part = part.prev) keys.push(part.key);
  return keys.reverse();
}

function pending<T>(value: PromiseOrValue<T>): value is PromiseLike<T> {
  return (typeof value === 'object' && value !== null || typeof value === 'function') &&
    typeof (value as PromiseLike<T>).then === 'function';
}

function map<T, U>(value: PromiseOrValue<T>, convert: (value: T) => PromiseOrValue<U>): PromiseOrValue<U> {
  return pending(value) ? Promise.resolve(value).then(convert) : convert(value);
}

function fragmentsOf(document: DocumentNode): Record<string, FragmentDefinitionNode> {
  const fragments = Object.create(null) as Record<string, FragmentDefinitionNode>;
  for (const node of document.definitions) if (node.kind === 'FragmentDefinition') fragments[node.name.value] = node;
  return fragments;
}

export function defaultFieldResolver(
  source: unknown, args: Record<string, unknown>, context: unknown, info: GraphQLResolveInfo,
): unknown {
  if (source !== null && (typeof source === 'object' || typeof source === 'function')) {
    const value = (source as Record<string, unknown>)[info.fieldName];
    return typeof value === 'function' ? value.call(source, args, context, info) : value;
  }
}

export const defaultTypeResolver: GraphQLTypeResolver<unknown, unknown> = (value, context, info, abstract) => {
  const name = typeof value === 'object' && value !== null && '__typename' in value ? value.__typename : undefined;
  if (typeof name === 'string') return name;
  const possible = info.schema.getPossibleTypes(abstract);
  const checks = possible.map(type => type.isTypeOf?.(value, context, info) ?? false);
  const find = (success: readonly boolean[]) => possible[success.indexOf(true)]?.name;
  return checks.some(pending) ? Promise.all(checks).then(find) : find(checks as boolean[]);
};

function adaptedResult(
  type: GraphQLOutputType, value: unknown, context: unknown, info: () => GraphQLResolveInfo,
  check: GraphQLIsTypeOfFn<unknown, unknown> | undefined,
): unknown {
  if (type instanceof GraphQLNonNull) return adaptedResult(type.ofType, value, context, info, check);
  if (value == null) return value;
  if (type instanceof GraphQLEnumType) return map(value, result => result == null ? result : type.serialize(result));
  if (type instanceof GraphQLObjectType && check) {
    return map(value, object => object == null ? object : map(check(object, context, info()), matches => {
      if (!matches) throw new GraphQLError('Expected value to resolve to type "' + type.name + '".');
      return object;
    }));
  }
  if (type instanceof GraphQLList) {
    const adaptItem = (entry: unknown) => {
      try {
        return adaptedResult(type.ofType, entry, context, info, check);
      } catch (cause) {
        return fieldFailure(cause);
      }
    };
    return map(value, entries => {
      if (entries === null || typeof entries !== 'object') return entries;
      if (Symbol.asyncIterator in entries && typeof entries[Symbol.asyncIterator] === 'function') {
        return {
          [Symbol.asyncIterator]() {
            const iterator = (entries as AsyncIterable<unknown>)[Symbol.asyncIterator]();
            return {
              async next() {
                const step = await iterator.next();
                return step.done ? step : { done: false, value: adaptItem(step.value) };
              },
              async return() {
                return await iterator.return?.() ?? { done: true, value: undefined };
              },
            } satisfies AsyncIterator<unknown>;
          },
        };
      }
      return Symbol.iterator in entries ? Array.from(entries as Iterable<unknown>, adaptItem) : entries;
    });
  }
  return value;
}

interface Adapted {
  readonly request: ExecutionRequest<ExecutionAdapter>;
  readonly adapter: ExecutionAdapter;
}

interface PathEntry {
  readonly path: ResponsePath;
  children: PathIndex | undefined;
}
type PathIndex = Map<string | number, PathEntry>;
class PathScope { index: PathIndex | undefined; }
const emptyCoercedValues: Readonly<Record<string, unknown>> = Object.freeze(Object.create(null));

interface FieldRouting {
  readonly coordinate: string;
  readonly parent: GraphQLObjectType;
  readonly name: string;
  readonly fields: ReturnType<GraphQLObjectType['getFields']>;
  readonly object: GraphQLObjectType | undefined;
  readonly enumOutput: boolean;
  readonly composite: boolean;
}

interface PathRecipe {
  readonly typename: string;
  readonly children: Map<string, PathRecipe | null>;
}

interface OperationRouting {
  readonly paths?: PathRecipe;
  readonly fields: readonly FieldRouting[];
  readonly scalarRoot?: ScalarRoot;
  bindings?: ResolverBindings;
}

interface ScalarRoot {
  readonly route: FieldRouting;
  readonly node: NativeField;
  readonly operation: OperationDefinitionNode;
  publicNode?: FieldNode;
  binding?: {
    readonly definition: GraphQLField;
    readonly hook: GraphQLFieldResolver<unknown, unknown>;
    plainResolvers?: Record<string, PlainFieldResolver<ExecutionAdapter>>;
    resolvers?: Record<string, FieldResolver<ExecutionAdapter>>;
  };
}

interface BoundField {
  readonly route: FieldRouting;
  readonly definition: GraphQLField;
  readonly hook: ExecutionArgs['fieldResolver'];
  readonly subscribe: ExecutionArgs['subscribeFieldResolver'];
  readonly check: GraphQLIsTypeOfFn<unknown, unknown> | undefined;
}

interface ResolverBindings {
  readonly fields: readonly BoundField[];
  readonly subscriptionType: GraphQLObjectType | undefined;
  readonly concrete: boolean;
  readonly resolvers?: Record<string, FieldResolver<ExecutionAdapter>>;
  readonly subscribeResolvers?: Record<string, FieldResolver<ExecutionAdapter>>;
}

interface SchemaRouting {
  readonly abstract: readonly string[];
  readonly fields: Record<string, FieldRouting | undefined>;
  readonly documents: WeakMap<NativeDocument, OperationRouting>;
  stagedDocuments?: WeakMap<NativeDocument, OperationRouting>;
}
const routingBySchema = new WeakMap<GraphQLSchema, SchemaRouting>();
const defaultMethod = Symbol.for('gqqql.execution.defaultMethod');
const preparedVariables = Symbol.for('gqqql.execution.preparedVariables');

function routing(schema: GraphQLSchema, native: Schema): SchemaRouting {
  let result = routingBySchema.get(schema);
  if (!result) {
    const abstract: string[] = [];
    for (const type of native.types.values()) {
      if (type.kind === Kind.InterfaceType || type.kind === Kind.UnionType) abstract.push(type.name);
    }
    result = { abstract, fields: Object.create(null), documents: new WeakMap() };
    routingBySchema.set(schema, result);
  }
  return result;
}

function fieldRouting(schema: GraphQLSchema, routes: SchemaRouting, coordinate: string): FieldRouting {
  let route = routes.fields[coordinate];
  if (!route) {
    const dot = coordinate.indexOf('.');
    const parent = schema.getType(coordinate.slice(0, dot)) as GraphQLObjectType;
    const name = coordinate.slice(dot + 1);
    const fields = parent.getFields();
    const named = getNamedType(fields[name]?.type);
    const object = named instanceof GraphQLObjectType ? named : undefined;
    const composite = !!object || named instanceof GraphQLInterfaceType || named instanceof GraphQLUnionType;
    route = routes.fields[coordinate] = {
      coordinate, parent, name, fields, composite,
      object, enumOutput: named instanceof GraphQLEnumType,
    };
  }
  return route;
}

function operationRouting(
  schema: GraphQLSchema, native: Schema, document: NativeDocument, routes: SchemaRouting, owned: boolean,
  staged: boolean,
): OperationRouting {
  const cache = staged ? routes.stagedDocuments ??= new WeakMap() : routes.documents;
  const existing = cache?.get(document);
  if (existing) return existing;

  const byCoordinate = new Map<string, FieldRouting>();
  function add(parent: NativeObject, name: string) {
    const coordinate = parent.name + '.' + name;
    if (!byCoordinate.has(coordinate)) byCoordinate.set(coordinate, fieldRouting(schema, routes, coordinate));
  }

  function concretePaths(
    parent: NativeObject, set: SelectionSet, paths: PathRecipe = { typename: parent.name, children: new Map() },
  ): PathRecipe | undefined {
    for (const node of set.selections) {
      if (staged && node.kind === Kind.InlineFragment) {
        if ((node.typeCondition !== null && node.typeCondition !== parent.name) ||
          !concretePaths(parent, node.selectionSet, paths)) return;
        continue;
      }
      if (node.kind !== Kind.Field || (!staged && node.directives.length !== 0)) return;
      const definition = parent.fieldMap.get(node.name);
      const key = node.alias ?? node.name;
      if (!definition || paths.children.has(key)) return;
      const type = native.types.get(unwrapType(definition.type));
      if (!type || type.kind === Kind.InterfaceType || type.kind === Kind.UnionType) return;
      const children = node.selectionSet && type.kind === Kind.ObjectType ? concretePaths(type, node.selectionSet) : undefined;
      if (node.selectionSet && !children) return;
      paths.children.set(key, children ?? null);
      add(parent, node.name);
    }
    return paths;
  }

  const operation = document.definitions[0];
  let paths: OperationRouting['paths'];
  let scalarRoot: ScalarRoot | undefined;
  if (document.definitions.length === 1 && operation?.kind === Kind.Operation && operation.directives.length === 0) {
    const root = rootType(native, operation.operation);
    if (root) {
      paths = concretePaths(root, operation.selectionSet);
      const selections = operation.selectionSet.selections;
      const node = selections[0];
      if (!staged && owned && paths && operation.operation === 'query' && operation.variables.length === 0 &&
          selections.length === 1 && node.kind === Kind.Field && node.arguments.length === 0) {
        const field = root.fieldMap.get(node.name);
        const type = field?.type.kind === Kind.NonNullType ? field.type.type : field?.type;
        if (field?.arguments.length === 0 && type?.kind === Kind.NamedType &&
            native.types.get(type.name)?.kind === Kind.ScalarType) {
          const route = byCoordinate.get(root.name + '.' + node.name);
          if (route) scalarRoot = { route, node, operation: viewNativeNode(operation) as OperationDefinitionNode };
        }
      }
    }
  }
  if (!paths) {
    byCoordinate.clear();
    const names = new Set<string>();
    const selections: SelectionSet[] = [];
    for (const definition of document.definitions) {
      if (definition.kind === Kind.Operation || definition.kind === Kind.Fragment) selections.push(definition.selectionSet);
    }
    while (selections.length) {
      for (const node of selections.pop()!.selections) {
        if (node.kind === Kind.FragmentSpread) continue;
        if (node.kind === Kind.Field && !node.name.startsWith('__')) names.add(node.name);
        if (node.selectionSet) selections.push(node.selectionSet);
      }
    }
    for (const type of native.types.values()) {
      if (type.kind !== Kind.ObjectType || type.name.startsWith('__')) continue;
      for (const name of names) if (type.fieldMap.has(name)) add(type, name);
    }
  }
  const routing = { paths, fields: [...byCoordinate.values()], scalarRoot };
  cache?.set(document, routing);
  return routing;
}

function bindScalarRoot(root: ScalarRoot, fallback: ExecutionArgs['fieldResolver'], signalled: boolean) {
  const { route } = root;
  const definition = route.fields[route.name];
  const hook = definition.resolve ?? fallback;
  if (!hook) return;
  let binding = root.binding;
  if (binding?.definition !== definition || binding.hook !== hook) {
    binding = { definition, hook };
    if (!fallback) root.binding = binding;
  }
  if (signalled) {
    if (!binding.resolvers) {
      const table: Record<string, FieldResolver<ExecutionAdapter>> = Object.create(null);
      table[route.coordinate] = (source, _args, adapter, field) =>
        adapter.resolveScalarRoot(source, root, definition, hook, field);
      binding.resolvers = table;
    }
  } else if (!binding.plainResolvers) {
    const table: Record<string, PlainFieldResolver<ExecutionAdapter>> = Object.create(null);
    table[route.coordinate] = (source, _args, adapter) => adapter.resolveScalarRoot(source, root, definition, hook);
    binding.plainResolvers = table;
  }
  return binding;
}

function bindResolvers(
  plan: OperationRouting, concrete: boolean, subscriptionType: GraphQLObjectType | undefined,
  fallback: ExecutionArgs['fieldResolver'], subscribeFallback: ExecutionArgs['subscribeFieldResolver'],
): ResolverBindings {
  const cacheable = !fallback && !subscribeFallback;
  const prior = cacheable ? plan.bindings : undefined;
  if (prior?.concrete === concrete && prior.subscriptionType === subscriptionType) {
    let same = true;
    for (const { route, definition, hook, subscribe, check } of prior.fields) {
      const current = route.fields[route.name];
      if (current !== definition || current.resolve !== hook || route.object?.isTypeOf !== check ||
        (route.parent === subscriptionType && current.subscribe !== subscribe)) {
        same = false;
        break;
      }
    }
    if (same) return prior;
  }

  const fields: BoundField[] = [];
  let resolvers: ResolverBindings['resolvers'];
  let subscribeResolvers: ResolverBindings['subscribeResolvers'];
  for (const route of plan.fields) {
    const definition = route.fields[route.name];
    const isSource = route.parent === subscriptionType;
    const binding = {
      route, definition, hook: definition.resolve ?? fallback, check: route.object?.isTypeOf,
      subscribe: isSource ? definition.subscribe ?? subscribeFallback : undefined,
    };
    fields.push(binding);
    if (binding.hook || binding.check || route.enumOutput || route.composite && !concrete) {
      const bound: FieldResolver<ExecutionAdapter> = (source, args, resolve, field) =>
        resolve.resolve(source, args, field, binding);
      (resolvers ??= Object.create(null))[route.coordinate] = bound;
    }
    if (isSource) {
      const bound: FieldResolver<ExecutionAdapter> = (source, args, resolve, field) =>
        resolve.resolve(source, args, field, binding, true);
      (subscribeResolvers ??= Object.create(null))[route.coordinate] = bound;
    }
  }
  const result = { fields, subscriptionType, concrete, resolvers, subscribeResolvers };
  if (cacheable) plan.bindings = result;
  return result;
}

function adaptMethod(
  method: Function, source: unknown, args: Readonly<Record<string, unknown>>, resolve: ExecutionAdapter, field: ResolverField,
): unknown {
  return resolve.resolve(source, args, field, undefined, false, method);
}

class LazyResolverInfo implements GraphQLResolveInfo {
  readonly #adapter: ExecutionAdapter;
  readonly #source: ResolverField | ScalarRoot;
  readonly #parent: GraphQLObjectType;
  readonly #type: GraphQLOutputType;
  #path: ResponsePath | PathScope | undefined;
  #nodes: readonly FieldNode[] | undefined;
  #signal: GraphQLResolveInfo['getAbortSignal'] | undefined;

  constructor(
    adapter: ExecutionAdapter, source: ResolverField | ScalarRoot, parent: GraphQLObjectType,
    type: GraphQLOutputType, path?: ResponsePath | PathScope,
  ) {
    this.#adapter = adapter;
    this.#source = source;
    this.#parent = parent;
    this.#type = type;
    this.#path = path;
  }

  get fieldName() { return this.#source.node.name; }
  get fieldNodes() {
    const source = this.#source;
    return this.#nodes ??= 'path' in source ? publicFieldNodes(source)
      : [source.publicNode ??= viewNativeNode(source.node) as FieldNode];
  }
  get returnType() { return this.#type; }
  get parentType() { return this.#parent; }
  get path() {
    const source = this.#source;
    const path = this.#path;
    if (path && !(path instanceof PathScope)) return path;
    return this.#path = 'path' in source
      ? this.#adapter.recordPath(source, this.#parent, path)
      : { prev: undefined, key: source.node.alias ?? source.node.name, typename: this.#parent.name };
  }
  get schema() { return this.#adapter.schema; }
  get fragments() { return this.#adapter.readFragments(); }
  get rootValue() { return this.#adapter.rootValue; }
  get operation() { return 'path' in this.#source ? this.#adapter.readOperation() : this.#source.operation; }
  get variableValues() {
    const values = 'path' in this.#source ? this.#source.variables : emptyCoercedValues;
    return this.#adapter.variableInfo(this.operation, values);
  }
  get getAbortSignal() {
    if (!this.#signal) {
      const source = this.#source;
      if ('path' in source) {
        this.#signal = () => source.signal;
      } else {
        let signal: AbortSignal | undefined;
        this.#signal = () => signal ??= new AbortController().signal;
      }
    }
    return this.#signal;
  }
  get getAsyncHelpers() { return this.#adapter.readAsyncHelpers(); }
}

function publicFieldNodes(field: ResolverField): readonly FieldNode[] {
  return field.mergedNodes
    ? field.mergedNodes.map(node => viewNativeNode(node) as FieldNode)
    : [viewNativeNode(field.node) as FieldNode];
}

interface ArgumentLayout {
  readonly native: ResolverField['definition']['arguments'];
  readonly public: GraphQLField['args'];
  readonly scalar: readonly boolean[] | undefined;
}

class ExecutionAdapter {
  private operation: OperationDefinitionNode | null | undefined;
  private fragments: Record<string, FragmentDefinitionNode> | undefined;
  private variables: VariableValues | undefined;
  preparedInputs: ValueMap | undefined;
  private editableDefinitions: readonly VariableDefinitionNode[] | undefined;
  private inputAdaptation: ReturnType<typeof prepareVariableInputs> | undefined;
  private argumentLayout: ArgumentLayout | undefined;
  private paths: PathScope | undefined;
  private tracked: Set<Promise<unknown>> | undefined;
  private helpers: GraphQLResolveInfoHelpers | undefined;
  private asyncHelpers: GraphQLResolveInfo['getAsyncHelpers'] | undefined;

  constructor(
    private readonly args: ExecutionArgs,
    private readonly routes: SchemaRouting,
    private readonly concrete: OperationRouting['paths'],
    private readonly compactPaths: boolean,
    private subscriptionPaths: PathScope | undefined,
    readonly schema: GraphQLSchema,
    private readonly document: DocumentNode,
    private readonly contextValue: unknown,
    readonly rootValue: unknown,
    private readonly variableValues: ExecutionArgs['variableValues'],
  ) {}

  private getAsyncHelpers(): GraphQLResolveInfoHelpers {
    return this.helpers ??= {
      promiseAll: values => {
        const result = Promise.all(values);
        if (this.args.hooks?.asyncWorkFinished) this.getAsyncHelpers().track(values);
        return result;
      },
      track: promises => {
        for (const task of promises) {
          if (!pending(task)) continue;
          const work = Promise.resolve(task);
          const active = this.tracked ??= new Set();
          active.add(work);
          void work.then(() => active.delete(work), () => active.delete(work));
        }
      },
    };
  }

  private readPathScope(): PathScope { return this.subscriptionPaths ?? (this.paths ??= new PathScope()); }

  recordPath(field: ResolverField, parent: GraphQLObjectType, scope = this.readPathScope()): ResponsePath {
    const keys = field.path();
    const last = keys.length - 1;
    const terminal = this.compactPaths && this.concrete && field.children === undefined ? keys[last] : undefined;
    const end = terminal === undefined ? last : last - 1;
    let prev: ResponsePath | undefined;
    let entries = scope.index ??= new Map();
    let recipe = this.concrete;
    for (let index = 0; index <= end; index++) {
      const key = keys[index];
      const isField = typeof key === 'string';
      const step: PathRecipe | null | undefined = isField ? recipe?.children.get(key) : undefined;
      const recipeType = step === undefined ? undefined : recipe?.typename;
      if (isField) recipe = step ?? undefined;
      let entry = entries.get(key);
      if (!entry) {
        const typename = isField
          ? recipeType ?? (index === last ? parent.name : index === 0 ? this.schema.getQueryType()?.name : undefined)
          : undefined;
        entry = { path: { prev, key, typename }, children: undefined };
        entries.set(key, entry);
      }
      prev = entry.path;
      if (index < end) entries = entry.children ??= new Map();
    }
    return terminal === undefined ? prev! : { prev, key: terminal, typename: field.parentType.name };
  }

  readAsyncHelpers(): GraphQLResolveInfo['getAsyncHelpers'] {
    return this.asyncHelpers ??= this.getAsyncHelpers.bind(this);
  }

  readFragments(): Record<string, FragmentDefinitionNode> {
    return this.fragments ??= fragmentsOf(this.document);
  }

  readOperation(): OperationDefinitionNode {
    return (this.operation ??= getOperationAST(this.document, this.args.operationName))!;
  }

  captureEditableInfo(): void {
    this.editableDefinitions = this.readOperation()?.variableDefinitions ?? [];
    this.readFragments();
  }

  variableInfo(operation: OperationDefinitionNode, coerced: Readonly<Record<string, unknown>>): VariableValues {
    if (this.variables) return this.variables;
    const definitions = this.editableDefinitions ?? operation.variableDefinitions;
    if (!definitions?.length) return this.variables = { sources: Object.create(null), coerced: Object.create(null) };
    let values: VariableValues | undefined;
    const read = () => values ??= variableMetadata(this.schema, definitions, this.variableValues, coerced,
      this.inputAdaptation ??= prepareVariableInputs(this.schema, definitions, coerced));
    return this.variables = {
      get sources() { return read().sources; },
      get coerced() { return read().coerced; },
    };
  }

  resolveScalarRoot(
    source: unknown, root: ScalarRoot, definition: GraphQLField, hook: GraphQLFieldResolver<unknown, unknown>,
    field?: ResolverField,
  ): unknown {
    const info = new LazyResolverInfo(this, field ?? root, root.route.parent, definition.type);
    return hook(source, Object.create(null), this.contextValue, info);
  }

  info(
    field: ResolverField, parent: GraphQLObjectType, type: GraphQLOutputType, path: ResponsePath | undefined,
  ): GraphQLResolveInfo {
    return new LazyResolverInfo(this, field, parent, type, path ?? this.subscriptionPaths);
  }

  resolve(
    source: unknown, coerced: Readonly<Record<string, unknown>>, field: ResolverField,
    binding?: BoundField, subscription = false, method?: Function,
  ): unknown {
    const route = binding?.route ?? this.routes.fields[field.coordinate!]!;
    const definition = binding?.definition ?? route.fields[route.name];
    const resolver = subscription ? binding?.subscribe : binding?.hook;
    const check = binding?.check;
    const { parent, name, composite, enumOutput } = route;
    const adaptOutput = !subscription && (enumOutput || !!check);
    const type = definition.type;
    const path = composite && !this.concrete ? this.recordPath(field, parent) : undefined;
    let callback = resolver || method;
    let property: unknown;
    if (!callback && source !== null && (typeof source === 'object' || typeof source === 'function')) {
      property = (source as Record<string, unknown>)[name];
      if (typeof property === 'function') callback = property;
    }
    if (!callback) {
      if (!adaptOutput) return property;
      let resolverInfo: GraphQLResolveInfo | undefined;
      return adaptedResult(type, property, this.contextValue, () => resolverInfo ??= this.info(field, parent, type, path), check);
    }

    const nativeArgs = field.definition.arguments;
    const argsMap = nativeArgs.length ? this.adaptArguments(definition.args, coerced, field) : Object.create(null);
    const resolverInfo = this.info(field, parent, type, path);
    const value: unknown = resolver ? resolver(source, argsMap, this.contextValue, resolverInfo)
      : callback.call(source, argsMap, this.contextValue, resolverInfo);
    return adaptOutput ? adaptedResult(type, value, this.contextValue, () => resolverInfo, check) : value;
  }

  private adaptArguments(
    publicArgs: GraphQLField['args'], coerced: ValueMap, field: ResolverField,
  ): Record<string, unknown> {
    const nativeArgs = field.definition.arguments;
    if (nativeArgs.length > 1) {
      let layout = this.argumentLayout;
      if (layout?.native !== nativeArgs || layout.public !== publicArgs) {
        const ordered = nativeArgs.length === publicArgs.length &&
          nativeArgs.every((argument, index) => argument.name === publicArgs[index].name);
        layout = this.argumentLayout = {
          native: nativeArgs, public: publicArgs,
          scalar: ordered ? publicArgs.map(argument => {
            const type: unknown = Object.getOwnPropertyDescriptor(argument, 'type')?.value;
            const nullable: unknown = type instanceof GraphQLNonNull
              ? Object.getOwnPropertyDescriptor(type, 'ofType')?.value : type;
            return nullable instanceof GraphQLScalarType;
          }) : undefined,
        };
      }
      if (layout.scalar) return this.writeArguments(publicArgs, coerced, field, layout.scalar);
    }
    const args = Object.assign(Object.create(null), coerced);
    for (const argument of publicArgs) {
      const name = argument.name;
      if (Object.hasOwn(args, name)) args[name] = this.adaptInput(argument.type, args[name], field);
    }
    return args;
  }

  private writeArguments(
    publicArgs: GraphQLField['args'], coerced: ValueMap, field: ResolverField, scalar: readonly boolean[],
  ): Record<string, unknown> {
    const args = Object.setPrototypeOf({}, null);
    for (let index = 0; index < publicArgs.length; index++) {
      const argument = publicArgs[index];
      const name = argument.name;
      const value = coerced[name];
      if (value === undefined) continue;
      args[name] = scalar[index] ? value : this.adaptInput(argument.type, value, field);
    }
    return args;
  }

  private adaptInput(type: GraphQLArgument['type'], value: unknown, field: ResolverField): unknown {
    if (this.inputAdaptation === undefined && value !== null && typeof value === 'object') {
      this.inputAdaptation = prepareVariableInputs(this.schema, this.readOperation().variableDefinitions, field.variables);
    }
    return inputValue(type, value, this.inputAdaptation);
  }

  resetPaths(): void {
    this.subscriptionPaths = new PathScope();
  }

  finish(): void {
    const callback = this.args.hooks?.asyncWorkFinished;
    if (!callback) return;
    const notify = () => {
      const operation = this.readOperation();
      if (!operation) return;
      const inputs = this.preparedInputs ?? (!operation.variableDefinitions?.length ? emptyCoercedValues : undefined);
      if (!inputs) return;
      const { sources, coerced } = this.variableInfo(operation, inputs);
      callback({ validatedExecutionArgs: validatedArgs(this.args, operation, this.readFragments(), { sources, coerced }) });
    };
    const tracked = this.tracked;
    if (tracked?.size) void Promise.allSettled([...tracked]).then(notify);
    else queueMicrotask(notify);
  }
}

function adapt(args: ExecutionArgs, mode: 'execute' | 'subscribe' | 'incremental' = 'execute'): Adapted {
  const { schema, document, contextValue, rootValue, variableValues } = args;
  const abortSignal = args.abortSignal ?? undefined;
  const owned = nativeDocumentView(document);
  const nativeDocument = owned ?? executionDocument(document);
  const native = toNativeSchema(schema);
  const nativeSchema = compatibilitySchema(native, nativeDocument, mode === 'incremental');
  const routes = routing(schema, native);
  const planned = operationRouting(schema, native, nativeDocument, routes, owned !== undefined, mode === 'incremental');
  const concrete = planned.paths;
  const adapter = new ExecutionAdapter(
    args, routes, concrete, mode === 'execute', mode === 'subscribe' ? new PathScope() : undefined,
    schema, document, contextValue, rootValue, variableValues,
  );
  if (!owned) adapter.captureEditableInfo();
  const onPrepared = args.hooks?.asyncWorkFinished
    ? (values: ValueMap) => { adapter.preparedInputs = values; }
    : undefined;
  const scalarRoot = mode === 'execute' ? planned.scalarRoot : undefined;
  if (scalarRoot) {
    const scalars = scalarHooks(schema);
    const binding = bindScalarRoot(scalarRoot, args.fieldResolver, abortSignal !== undefined);
    return {
      adapter,
      request: {
        schema: nativeSchema, document: nativeDocument, operationName: args.operationName,
        root: rootValue, context: adapter, variables: variableValues ?? undefined,
        scalars: scalars.size ? scalars : undefined,
        signal: abortSignal,
        plainResolvers: abortSignal ? undefined : binding?.plainResolvers,
        resolvers: abortSignal ? binding?.resolvers : undefined,
        [defaultMethod]: adaptMethod,
        [preparedVariables]: onPrepared,
      } as ExecutionRequest<ExecutionAdapter>,
    };
  }
  const { resolvers, subscribeResolvers } = bindResolvers(planned, !!concrete,
    mode === 'subscribe' ? schema.getSubscriptionType() : undefined, args.fieldResolver,
    mode === 'subscribe' ? args.subscribeFieldResolver : undefined);
  const abstractResolvers: Record<string, NonNullable<ExecutionRequest<ExecutionAdapter>['abstractResolvers']>[string]> | undefined =
    !concrete && routes.abstract.length ? Object.create(null) : undefined;
  if (abstractResolvers) for (const name of routes.abstract) {
    const type = schema.getType(name) as GraphQLAbstractType;
    const resolveType = type.resolveType ?? args.typeResolver ?? defaultTypeResolver;
    abstractResolvers[name] = (value, _resolve, field) => {
      const parent = schema.getType(field.parentType.name) as GraphQLObjectType;
      return resolveType(value, contextValue, adapter.info(field, parent, parent.getFields()[field.name].type, undefined), type);
    };
  }

  const scalars = scalarHooks(schema);
  return {
    adapter,
    request: {
      schema: nativeSchema, document: nativeDocument, operationName: args.operationName,
      root: rootValue, context: adapter, variables: variableValues ?? undefined,
      scalars: scalars.size ? scalars : undefined, signal: abortSignal,
      resolvers, subscribeResolvers, abstractResolvers,
      validate: false,
      [defaultMethod]: adaptMethod,
      [preparedVariables]: onPrepared,
    } as ExecutionRequest<ExecutionAdapter>,
  };
}

function resultView(result: GraphQLResult): ExecutionResult {
  if (!result.errors) return result as ExecutionResult;
  const { errors: records, ...data } = result;
  const requestFailed = !('data' in result);
  return {
    ...data,
    errors: records.map(record => {
      const error = fromResponseError(record);
      if (requestFailed && Array.isArray(error.extensions.inputPath) && error.extensions.code == null) {
        error.extensions.code = 'BAD_USER_INPUT';
      }
      return error;
    }),
  };
}

export function execute(args: ExecutionArgs): PromiseOrValue<ExecutionResult> {
  const adapted = adapt(args);
  return map(executeNative(adapted.request), result => {
    adapted.adapter.finish();
    return resultView(result);
  });
}

export function executeSync(args: ExecutionArgs): ExecutionResult {
  const result = execute(args);
  if (pending(result)) throw new Error('GraphQL execution did not complete synchronously.');
  return result;
}

function mapStream<T, U>(
  source: AsyncIterableIterator<T>, convert: (value: T) => U, serial = false,
): AsyncGenerator<U, void, void> {
  let previous: Promise<unknown> = Promise.resolve();
  async function next() {
    const step = await source.next();
    return step.done ? { done: true, value: undefined } as const : { done: false, value: convert(step.value) } as const;
  }
  const result = {
    [Symbol.asyncIterator]() { return this; },
    next() {
      if (!serial) return next();
      const step = previous.then(next);
      previous = step.then(() => undefined, () => undefined);
      return step;
    },
    async return() {
      await source.return?.();
      return { done: true, value: undefined } as const;
    },
    async throw(cause: unknown) {
      await source.return?.();
      throw cause;
    },
    async [Symbol.asyncDispose]() { await result.return(); },
  };
  return result as AsyncGenerator<U, void, void>;
}

export function subscribe(args: ExecutionArgs): PromiseOrValue<AsyncGenerator<ExecutionResult, void, void> | ExecutionResult> {
  const adapted = adapt(args, 'subscribe');
  return map(subscribeNative(adapted.request), result => 'next' in result
    ? mapStream(result, event => {
      adapted.adapter.finish();
      adapted.adapter.resetPaths();
      return resultView(event);
    }, true)
    : resultView(result));
}

export function validateExecutionArgs(args: ExecutionArgs): readonly GraphQLError[] | ValidatedExecutionArgs {
  const operation = getOperationAST(args.document, args.operationName);
  if (!operation) return [new GraphQLError('The operation could not be determined.')];
  const values = getVariableValues(args.schema, operation.variableDefinitions ?? [], args.variableValues ?? {});
  if (values.errors) return values.errors;
  return validatedArgs(args, operation, fragmentsOf(args.document), values.variableValues);
}

function validatedArgs(
  args: ExecutionArgs, operation: OperationDefinitionNode,
  fragmentDefinitions: Record<string, FragmentDefinitionNode>, variableValues: VariableValues,
): ValidatedExecutionArgs {
  const fragments = Object.fromEntries(Object.entries(fragmentDefinitions).map(([name, definition]) => [name, { definition }]));
  return {
    ...args, operation, fragmentDefinitions, fragments, variableValues,
    rawVariableValues: args.variableValues, externalAbortSignal: args.abortSignal ?? undefined,
  };
}

type IncrementalWithErrors<T extends object> = Omit<T, 'errors'> & { readonly errors?: readonly GraphQLError[] };
export type InitialIncrementalExecutionResult = IncrementalWithErrors<InitialIncrementalPayload>;
export type SubsequentIncrementalExecutionResult = IncrementalWithErrors<SubsequentIncrementalPayload>;
export interface ExperimentalIncrementalExecutionResults {
  readonly initialResult: InitialIncrementalExecutionResult;
  readonly subsequentResults: AsyncGenerator<SubsequentIncrementalExecutionResult, void, void>;
}

function incrementalEntries<T extends { readonly errors?: GraphQLResult['errors'] }>(entries: readonly T[] | undefined) {
  let mapped: (T | IncrementalWithErrors<T>)[] | undefined;
  if (entries) for (let index = 0; index < entries.length; index++) {
    const entry = entries[index];
    if (entry.errors) {
      mapped ??= entries.slice();
      mapped[index] = { ...entry, errors: entry.errors.map(error => fromResponseError(error)) };
    }
  }
  return mapped;
}

function incrementalView(payload: IncrementalPayload) {
  const errors = payload.errors?.map(error => fromResponseError(error));
  const incremental = incrementalEntries(payload.incremental);
  const completed = incrementalEntries(payload.completed);
  if (!errors && !incremental && !completed) return payload;
  return {
    ...payload,
    ...(errors && { errors }),
    ...(incremental && { incremental }),
    ...(completed && { completed }),
  };
}

class SubsequentResults implements AsyncGenerator<SubsequentIncrementalExecutionResult, void, void> {
  readonly #source: AsyncIterableIterator<IncrementalPayload>;
  readonly #adapter: ExecutionAdapter;

  constructor(source: AsyncIterableIterator<IncrementalPayload>, adapter: ExecutionAdapter) {
    this.#source = source;
    this.#adapter = adapter;
  }

  readonly #view = (step: IteratorResult<IncrementalPayload>): IteratorResult<SubsequentIncrementalExecutionResult, void> => {
    if (step.done) return { done: true, value: undefined };
    const payload = step.value;
    if (!payload.hasNext) this.#adapter.finish();
    const value = incrementalView(payload) as SubsequentIncrementalExecutionResult;
    return value === payload
      ? step as IteratorYieldResult<SubsequentIncrementalExecutionResult>
      : { done: false, value };
  };

  [Symbol.asyncIterator](): this { return this; }

  next(): Promise<IteratorResult<SubsequentIncrementalExecutionResult, void>> {
    return this.#source.next().then(this.#view);
  }

  async return(): Promise<IteratorResult<SubsequentIncrementalExecutionResult, void>> {
    await this.#source.return?.();
    return { done: true, value: undefined };
  }

  async throw(cause: unknown): Promise<never> {
    await this.#source.return?.();
    throw cause;
  }

  async [Symbol.asyncDispose](): Promise<void> { await this.return(); }
}

export function experimentalExecuteIncrementally(args: ExecutionArgs): PromiseOrValue<ExecutionResult | ExperimentalIncrementalExecutionResults> {
  const adapted = adapt(args, 'incremental');
  const { request } = adapted;
  return map(executeNativeIncrementally(request), result => {
    if (!('next' in result)) { adapted.adapter.finish(); return resultView(result); }
    return result.next().then(initial => ({
      initialResult: incrementalView(initial.value) as InitialIncrementalExecutionResult,
      subsequentResults: new SubsequentResults(result, adapted.adapter),
    }));
  });
}
