import { defaultMethod, preparedVariables, returnedErrors } from '@gqqql/execution/internal';
// @ref LLP 0011#shapes-at-the-boundary-decided
import { Kind, type Field as NativeField, type Fragment, type Operation as NativeOperation, type SelectionSet } from '@gqqql/ast';
import { rootType, unwrapType, type Object as NativeObject, type Schema } from '@gqqql/schema';
import {
  fieldFailure, getOperation, isRequestProblem, execute as executeNative, executeIncrementally as executeNativeIncrementally, subscribe as subscribeNative,
  type ExecutionRequest, type FieldResolver, type PlainFieldResolver, type PromiseOrValue, type ResolverField,
} from '@gqqql/execution';
import type { GraphQLResult, IncrementalPayload, InitialIncrementalPayload, SubsequentIncrementalPayload } from '@gqqql/execution';
import type { ValueMap } from '@gqqql/values';
import { createValueMap, inputPlan, type InputPlan } from '@gqqql/values/internal';
import { compatibilitySchema } from './feature-schema';
import { GraphQLError, fromResponseError, type GraphQLFormattedError } from './error';
import {
  getOperationAST, toNativeDocument, type DocumentNode, type NativeDocument,
  type FieldNode, type FragmentDefinitionNode, type OperationDefinitionNode,
} from './language/index';
import { parsedDocument, viewNativeNode } from './language/conversion';
import {
  GraphQLEnumType, GraphQLList, GraphQLNonNull, GraphQLScalarType, GraphQLObjectType, GraphQLInterfaceType, GraphQLUnionType,
  getNamedType, scalarHooks, toNativeSchema,
  type GraphQLAbstractType, type GraphQLField, type GraphQLOutputType, type GraphQLSchema,
} from './schema/index';
import { getVariableValues, InputProjection, variableMetadata, type VariableValues } from './value';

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
  /** @internal */
  readonly [inputPlan]?: InputPlan;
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

function defaultResolver(types?: readonly GraphQLObjectType[]): GraphQLTypeResolver<unknown, unknown> {
  const hooks = types?.map(type => type.isTypeOf);
  return (value, context, info, abstract) => {
    const name = typeof value === 'object' && value !== null && '__typename' in value ? value.__typename : undefined;
    if (typeof name === 'string') return name;
    const possible = types ?? info.schema.getPossibleTypes(abstract);
    const checks = possible.map((type, i) =>
      (hooks ? hooks[i] : type.isTypeOf)?.call(type, value, context, info) ?? false);
    const find = (success: readonly boolean[]) => possible[success.indexOf(true)]?.name;
    return checks.some(pending) ? Promise.all(checks).then(find) : find(checks as boolean[]);
  };
}

export const defaultTypeResolver = defaultResolver();

function adaptedResult(
  type: GraphQLOutputType, value: unknown, context: unknown, info: () => GraphQLResolveInfo,
  check: GraphQLIsTypeOfFn<unknown, unknown> | undefined,
): unknown {
  if (type instanceof GraphQLNonNull) return adaptedResult(type.ofType, value, context, info, check);
  if (value == null) return value;
  if (type instanceof GraphQLEnumType) {
    return map(value, result => result == null || result instanceof Error ? result : type.serialize(result));
  }
  if (type instanceof GraphQLObjectType && check) {
    return map(value, object => object == null || object instanceof Error ? object : map(check(object, context, info()), matches => {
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
      if (entries === null || typeof entries !== 'object' || entries instanceof Error) return entries;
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
const emptyCoercedValues: Readonly<Record<string, unknown>> = Object.create(null);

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
  children?: Map<string, PathRecipe>;
}

interface OperationRouting {
  readonly operation?: NativeOperation;
  readonly paths?: PathRecipe;
  readonly abstract?: ReadonlySet<GraphQLAbstractType>;
  readonly fields: readonly FieldRouting[];
  readonly scalarRoot?: ScalarRoot;
}

interface ScalarRoot {
  readonly route: FieldRouting;
  readonly node: NativeField;
  readonly operation: NativeOperation;
}

interface BoundField {
  readonly route: FieldRouting;
  readonly definition: GraphQLField;
  readonly hook: ExecutionArgs['fieldResolver'];
  readonly subscribe: ExecutionArgs['subscribeFieldResolver'];
  readonly check: GraphQLIsTypeOfFn<unknown, unknown> | undefined;
}

interface ResolverBindings {
  readonly resolvers?: Record<string, FieldResolver<ExecutionAdapter>>;
  readonly subscribeResolvers?: Record<string, FieldResolver<ExecutionAdapter>>;
}

interface DocumentRouting {
  readonly operations: Map<string | null, OperationRouting>;
  fragments?: Map<string, Fragment>;
  ordinary?: Schema;
  incremental?: Schema;
}

interface SchemaRouting {
  readonly inputs: InputProjection;
  readonly fields: Record<string, FieldRouting | undefined>;
  readonly authored: WeakMap<NativeDocument, DocumentRouting>;
}
const routingBySchema = new WeakMap<GraphQLSchema, SchemaRouting>();

function routing(schema: GraphQLSchema, native: Schema): SchemaRouting {
  let result = routingBySchema.get(schema);
  if (!result) {
    result = { inputs: new InputProjection(native), fields: Object.create(null), authored: new WeakMap() };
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

// @ref LLP 0011#resolver-routing-by-coordinate
function operationRouting(
  schema: GraphQLSchema, native: Schema, document: NativeDocument, routes: SchemaRouting,
  owner: DocumentRouting, name: string | null,
): OperationRouting {
  let operation: NativeOperation;
  try {
    operation = getOperation(document, name);
  } catch (error) {
    if (!isRequestProblem(error)) throw error;
    return { fields: [] };
  }
  const root = rootType(native, operation.operation);
  if (!root) return { fields: [] };
  const fields = new Set<FieldRouting>();
  let abstract: Set<GraphQLAbstractType> | undefined;
  let visited: Map<SelectionSet, Set<NativeObject>> | undefined;
  let paths: PathRecipe | undefined = { typename: root.name };
  const work: { parent: NativeObject; set: SelectionSet; path?: PathRecipe }[] = [
    { parent: root, set: operation.selectionSet, path: paths },
  ];

  function expand(parent: NativeObject, set: SelectionSet) {
    paths = undefined;
    const expanded = visited ??= new Map();
    let types = expanded.get(set);
    if (!types) expanded.set(set, types = new Set());
    if (types.has(parent)) return;
    types.add(parent);
    work.push({ parent, set });
  }

  let scalarRoot: ScalarRoot | undefined;
  for (const { parent, set, path } of work) {
    for (const node of set.selections) {
      if (node.kind !== Kind.Field) {
        if (node.kind === Kind.FragmentSpread && !owner.fragments) {
          owner.fragments = new Map();
          for (const def of document.definitions) {
            if (def.kind === Kind.Fragment && !owner.fragments.has(def.name)) owner.fragments.set(def.name, def);
          }
        }
        const target = node.kind === Kind.InlineFragment ? node : owner.fragments!.get(node.name);
        if (!target) continue;
        const condition = target.typeCondition;
        if (!condition || condition === parent.name || native.possibleTypes.get(condition)?.includes(parent)) {
          expand(parent, target.selectionSet);
        }
        continue;
      }
      const field = parent.fieldMap.get(node.name);
      if (!field) continue;
      const route = fieldRouting(schema, routes, parent.name + '.' + node.name);
      fields.add(route);
      const type = native.types.get(unwrapType(field.type));
      if (type?.kind === Kind.InterfaceType || type?.kind === Kind.UnionType) {
        (abstract ??= new Set()).add(schema.getType(type.name) as GraphQLAbstractType);
        if (node.selectionSet) for (const possible of native.possibleTypes.get(type.name) ?? []) {
          expand(possible, node.selectionSet);
        }
      } else if (type?.kind === Kind.ObjectType && node.selectionSet) {
        const key = node.alias ?? node.name;
        if (paths && path && !path.children?.has(key)) {
          const child = { typename: type.name };
          (path.children ??= new Map()).set(key, child);
          work.push({ parent: type, set: node.selectionSet, path: child });
        } else expand(type, node.selectionSet);
      } else if (type?.kind === Kind.ScalarType && set === operation.selectionSet && set.selections.length === 1 &&
          operation.operation === 'query' && !operation.variables.length && !operation.directives.length &&
          !node.arguments.length && !node.directives.length && !node.selectionSet && !field.arguments.length &&
          (field.type.kind === Kind.NonNullType ? field.type.type : field.type).kind === Kind.NamedType) {
        scalarRoot = { route, node, operation };
      }
    }
  }
  const plan = { operation, paths, fields: [...fields], abstract, scalarRoot };
  owner.operations.set(name, plan);
  return plan;
}

function bindScalarRoot(root: ScalarRoot, fallback: ExecutionArgs['fieldResolver'], signalled: boolean) {
  const { route } = root;
  const definition = route.fields[route.name];
  const hook = definition.resolve ?? fallback;
  if (!hook) return;
  if (signalled) {
    const resolvers: Record<string, FieldResolver<ExecutionAdapter>> = Object.create(null);
    resolvers[route.coordinate] = (source, _args, adapter, field) =>
      adapter.resolveScalarRoot(source, root, definition, hook, field);
    return { resolvers };
  }
  const plainResolvers: Record<string, PlainFieldResolver<ExecutionAdapter>> = Object.create(null);
  plainResolvers[route.coordinate] = (source, _args, adapter) => adapter.resolveScalarRoot(source, root, definition, hook);
  return { plainResolvers };
}

function bindResolvers(
  plan: OperationRouting, concrete: boolean, subscriptionType: GraphQLObjectType | undefined,
  fallback: ExecutionArgs['fieldResolver'], subscribeFallback: ExecutionArgs['subscribeFieldResolver'],
): ResolverBindings {
  let resolvers: ResolverBindings['resolvers'];
  let subscribeResolvers: ResolverBindings['subscribeResolvers'];
  for (const route of plan.fields) {
    const definition = route.fields[route.name];
    const isSource = route.parent === subscriptionType;
    const binding = {
      route, definition, hook: definition.resolve ?? fallback, check: route.object?.isTypeOf,
      subscribe: isSource ? definition.subscribe ?? subscribeFallback : undefined,
    };
    if (binding.hook || binding.check || route.enumOutput || route.composite && !concrete) {
      const hook = binding.hook;
      const bound: FieldResolver<ExecutionAdapter> = hook && !route.composite && !route.enumOutput
        ? (source, args, resolve, field) => resolve.resolveScalar(source, args, field, route, definition, hook)
        : (source, args, resolve, field) => resolve.resolve(source, args, field, binding);
      (resolvers ??= Object.create(null))[route.coordinate] = bound;
    }
    if (isSource) {
      const bound: FieldResolver<ExecutionAdapter> = (source, args, resolve, field) =>
        resolve.resolve(source, args, field, binding, true);
      (subscribeResolvers ??= Object.create(null))[route.coordinate] = bound;
    }
  }
  return { resolvers, subscribeResolvers };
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
      : [viewNativeNode(source.node) as FieldNode];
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
  get operation() { return 'path' in this.#source ? this.#adapter.readOperation() : viewNativeNode(this.#source.operation) as OperationDefinitionNode; }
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
  private argumentLayout: ArgumentLayout | undefined;
  private paths: PathScope | undefined;
  private tracked: Set<Promise<unknown>> | undefined;
  private helpers: GraphQLResolveInfoHelpers | undefined;
  private asyncHelpers: GraphQLResolveInfo['getAsyncHelpers'] | undefined;

  constructor(
    private readonly args: ExecutionArgs,
    private readonly routes: SchemaRouting,
    private readonly plan: OperationRouting,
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
    const terminal = this.compactPaths && this.plan.paths && field.children === undefined ? keys[last] : undefined;
    const end = terminal === undefined ? last : last - 1;
    let prev: ResponsePath | undefined;
    let entries = scope.index ??= new Map();
    let recipe = this.plan.paths;
    for (let index = 0; index <= end; index++) {
      const key = keys[index];
      const isField = typeof key === 'string';
      const recipeType = recipe?.typename;
      if (isField) recipe = recipe?.children?.get(key);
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
    return (this.operation ??= this.plan.operation
      ? viewNativeNode(this.plan.operation) as OperationDefinitionNode
      : getOperationAST(this.document, this.args.operationName))!;
  }

  variableInfo(operation: OperationDefinitionNode, coerced: Readonly<Record<string, unknown>>): VariableValues {
    if (this.variables) return this.variables;
    const definitions = operation.variableDefinitions;
    if (!definitions?.length) return this.variables = { sources: Object.create(null), coerced: Object.create(null) };
    let values: VariableValues | undefined;
    const read = () => values ??= variableMetadata(this.schema, definitions, this.variableValues, coerced,
      this.routes.inputs);
    return this.variables = {
      get sources() { return read().sources; },
      get coerced() { return read().coerced; },
    };
  }

  resolveScalar(
    source: unknown, coerced: ValueMap, field: ResolverField, route: FieldRouting, definition: GraphQLField,
    hook: GraphQLFieldResolver<unknown, unknown>,
  ): unknown {
    const type = definition.type;
    const args = field.definition.arguments.length ? this.adaptArguments(definition.args, coerced, field)
      : createValueMap();
    return hook(source, args, this.contextValue, this.info(field, route.parent, type, undefined));
  }

  resolveScalarRoot(
    source: unknown, root: ScalarRoot, definition: GraphQLField, hook: GraphQLFieldResolver<unknown, unknown>,
    field?: ResolverField,
  ): unknown {
    const info = new LazyResolverInfo(this, field ?? root, root.route.parent, definition.type);
    return hook(source, createValueMap(), this.contextValue, info);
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
    const path = composite && !this.plan.paths ? this.recordPath(field, parent) : undefined;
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
    const argsMap = nativeArgs.length ? this.adaptArguments(definition.args, coerced, field) : createValueMap();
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
      if (layout.scalar) return this.writeArguments(publicArgs, coerced, layout.scalar);
    }
    const args = Object.assign(createValueMap(), coerced);
    for (const argument of publicArgs) {
      const name = argument.name;
      if (Object.hasOwn(args, name)) args[name] = this.routes.inputs.adapt(argument.type, args[name]);
    }
    return args;
  }

  private writeArguments(
    publicArgs: GraphQLField['args'], coerced: ValueMap, scalar: readonly boolean[],
  ): Record<string, unknown> {
    const args = createValueMap();
    for (let index = 0; index < publicArgs.length; index++) {
      const argument = publicArgs[index];
      const name = argument.name;
      const value = coerced[name];
      if (value === undefined) continue;
      args[name] = scalar[index] ? value : this.routes.inputs.adapt(argument.type, value);
    }
    return args;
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
  const parsed = parsedDocument(document);
  const nativeDocument = parsed ?? toNativeDocument(document);
  const native = toNativeSchema(schema);
  const routes = routing(schema, native);
  let owner = parsed && routes.authored.get(parsed);
  if (!owner) {
    owner = { operations: new Map() };
    if (parsed) routes.authored.set(parsed, owner);
  }
  const nativeSchema = mode === 'incremental'
    ? owner.incremental ??= compatibilitySchema(native, nativeDocument, true)
    : owner.ordinary ??= compatibilitySchema(native, nativeDocument);
  const name = args.operationName ?? null;
  const planned = owner.operations.get(name) ?? operationRouting(schema, native, nativeDocument, routes, owner, name);
  const concrete = planned.paths;
  const adapter = new ExecutionAdapter(
    args, routes, planned, mode === 'execute', mode === 'subscribe' ? new PathScope() : undefined,
    schema, document, contextValue, rootValue, variableValues,
  );
  const onPrepared = args.hooks?.asyncWorkFinished
    ? (values: ValueMap) => { adapter.preparedInputs = values; }
    : undefined;
  const plan = args[inputPlan];
  const scalars = plan?.scalars ?? scalarHooks(schema);
  const scalarRoot = mode === 'execute' ? planned.scalarRoot : undefined;
  if (scalarRoot) {
    const binding = bindScalarRoot(scalarRoot, args.fieldResolver, abortSignal !== undefined);
    return {
      adapter,
      request: {
        schema: nativeSchema, document: nativeDocument, operationName: args.operationName,
        root: rootValue, context: adapter, variables: variableValues ?? undefined,
        scalars: scalars.size ? scalars : undefined,
        [inputPlan]: plan,
        signal: abortSignal,
        plainResolvers: binding?.plainResolvers,
        resolvers: binding?.resolvers,
        [defaultMethod]: adaptMethod,
        [returnedErrors]: true,
        [preparedVariables]: onPrepared,
      } as ExecutionRequest<ExecutionAdapter>,
    };
  }
  const { resolvers, subscribeResolvers } = bindResolvers(planned, !!concrete,
    mode === 'subscribe' ? schema.getSubscriptionType() : undefined, args.fieldResolver,
    mode === 'subscribe' ? args.subscribeFieldResolver : undefined);
  const abstractResolvers: Record<string, NonNullable<ExecutionRequest<ExecutionAdapter>['abstractResolvers']>[string]> | undefined =
    planned.abstract ? Object.create(null) : undefined;
  if (abstractResolvers) for (const type of planned.abstract!) {
    const hook = type.resolveType ?? args.typeResolver ?? defaultTypeResolver;
    const resolveType = hook === defaultTypeResolver ? defaultResolver(schema.getPossibleTypes(type)) : hook;
    abstractResolvers[type.name] = (value, _resolve, field) => {
      const parent = schema.getType(field.parentType.name) as GraphQLObjectType;
      return resolveType(value, contextValue, adapter.info(field, parent, parent.getFields()[field.name].type, undefined), type);
    };
  }

  return {
    adapter,
    request: {
      schema: nativeSchema, document: nativeDocument, operationName: args.operationName,
      root: rootValue, context: adapter, variables: variableValues ?? undefined,
      scalars: scalars.size ? scalars : undefined, signal: abortSignal,
      [inputPlan]: plan,
      resolvers, subscribeResolvers, abstractResolvers,
      validate: false,
      [defaultMethod]: adaptMethod,
      [returnedErrors]: true,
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
  return result;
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
