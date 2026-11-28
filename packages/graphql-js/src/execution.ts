// @ref LLP 0011#shapes-at-the-boundary-decided
import { Kind, type Field as NativeField, type SelectionSet } from '@gqqql/ast';
import { rootType, unwrapType, type Object as NativeObject, type Schema } from '@gqqql/schema';
import {
  fieldFailure, execute as executeNative, executeIncrementally as executeNativeIncrementally, subscribe as subscribeNative,
  type ExecutionRequest, type FieldResolver, type PromiseOrValue, type ResolverField,
} from '@gqqql/execution';
import type { GraphQLResult, IncrementalPayload, InitialIncrementalPayload, SubsequentIncrementalPayload } from '@gqqql/response';
import { compatibilitySchema } from './feature-schema';
import { GraphQLError, fromResponseError, type GraphQLFormattedError } from './error';
import {
  getOperationAST, toNativeDocument, type DocumentNode, type NativeDocument,
  type FieldNode, type FragmentDefinitionNode, type OperationDefinitionNode,
} from './language/index';
import { viewNativeNode } from './language/conversion';
import {
  GraphQLEnumType, GraphQLList, GraphQLNonNull, isInputType, GraphQLObjectType, GraphQLInterfaceType, GraphQLUnionType,
  getNamedType, type GraphQLAbstractType, type GraphQLField, type GraphQLOutputType, type GraphQLSchema,
} from './schema/index';
import { scalarHooks, toNativeSchema } from './schema/index';
import { getVariableValues, inputValue, typeFromAST, type VariableValues } from './value';

export interface ResponsePath {
  readonly prev: ResponsePath | undefined;
  readonly key: string | number;
  readonly typename: string | undefined;
}

export type GraphQLFieldResolver<TSource, TContext, TArgs = any, TResult = unknown> =
  (source: TSource, args: TArgs, context: TContext, info: GraphQLResolveInfo) => TResult;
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
  readonly fragments: Record<string, FragmentDefinitionNode>;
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
  if (typeof value === 'object' && value !== null && '__typename' in value && typeof value.__typename === 'string') {
    return value.__typename;
  }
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
interface PathScope { roots?: PathIndex }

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
  readonly children?: ReadonlyMap<string, PathRecipe>;
}

interface OperationRouting {
  readonly paths?: ReadonlyMap<string, PathRecipe>;
  readonly fields: readonly FieldRouting[];
  bindings?: ResolverBindings;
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
}
const routingBySchema = new WeakMap<GraphQLSchema, SchemaRouting>();
const defaultMethod = Symbol.for('gqqql.execution.defaultMethod');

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
    const composite = named instanceof GraphQLObjectType || named instanceof GraphQLInterfaceType || named instanceof GraphQLUnionType;
    route = routes.fields[coordinate] = {
      coordinate, parent, name, fields, composite,
      object: named instanceof GraphQLObjectType ? named : undefined, enumOutput: named instanceof GraphQLEnumType,
    };
  }
  return route;
}

interface InfoState {
  readonly field: ResolverField;
  readonly adapter: ExecutionAdapter;
  readonly scope: PathScope;
  readonly parent: GraphQLObjectType;
  path: ResponsePath | undefined;
  nodes?: readonly FieldNode[];
}

const infoState = Symbol('resolver info state');
type StatefulInfo = GraphQLResolveInfo & { readonly [infoState]: InfoState };

const infoAccessors = {
  [infoState]: { enumerable: false, writable: false, configurable: false },
  fieldNodes: {
    enumerable: true, configurable: true,
    get(this: StatefulInfo) {
      const state = this[infoState];
      return state.nodes ??= (state.field.mergedNodes ?? [state.field.node]).map((node: NativeField) => viewNativeNode(node) as FieldNode);
    },
  },
  path: {
    enumerable: true, configurable: true,
    get(this: StatefulInfo) {
      const state = this[infoState];
      return state.path ??= state.adapter.recordPath(state.field, state.parent, state.scope.roots ??= new Map());
    },
  },
  fragments: {
    enumerable: true, configurable: true,
    get(this: StatefulInfo) { return this[infoState].adapter.readFragments(); },
  },
  operation: {
    enumerable: true, configurable: true,
    get(this: StatefulInfo) { return this[infoState].adapter.readOperation(); },
  },
  variableValues: {
    enumerable: true, configurable: true,
    get(this: StatefulInfo) {
      const state = this[infoState];
      return state.adapter.readVariables(this, state.field);
    },
  },
};

function operationRouting(
  schema: GraphQLSchema, native: Schema, document: NativeDocument, routes: SchemaRouting,
): OperationRouting {
  const existing = routes.documents.get(document);
  if (existing) return existing;

  const byCoordinate = new Map<string, FieldRouting>();
  function add(parent: NativeObject, name: string) {
    const coordinate = parent.name + '.' + name;
    if (!byCoordinate.has(coordinate)) byCoordinate.set(coordinate, fieldRouting(schema, routes, coordinate));
  }

  function concretePaths(parent: NativeObject, set: SelectionSet): ReadonlyMap<string, PathRecipe> | undefined {
    const paths = new Map<string, PathRecipe>();
    for (const node of set.selections) {
      if (node.kind !== Kind.Field || node.directives.length !== 0) return;
      const definition = parent.fieldMap.get(node.name);
      const key = node.alias ?? node.name;
      if (!definition || paths.has(key)) return;
      const type = native.types.get(unwrapType(definition.type));
      if (!type || type.kind === Kind.InterfaceType || type.kind === Kind.UnionType) return;
      const children = node.selectionSet && type.kind === Kind.ObjectType ? concretePaths(type, node.selectionSet) : undefined;
      if (node.selectionSet && !children) return;
      paths.set(key, { typename: parent.name, children });
      add(parent, node.name);
    }
    return paths;
  }

  const operation = document.definitions[0];
  const root = document.definitions.length === 1 && operation?.kind === Kind.Operation && operation.directives.length === 0
    ? rootType(native, operation.operation) : undefined;
  const paths = root && operation?.kind === Kind.Operation ? concretePaths(root, operation.selectionSet) : undefined;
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
  const routing = { paths, fields: [...byCoordinate.values()] };
  routes.documents.set(document, routing);
  return routing;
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

class ExecutionAdapter {
  private operation: OperationDefinitionNode | null | undefined;
  private fragments: Record<string, FragmentDefinitionNode> | undefined;
  private variables: VariableValues | undefined;
  private paths: PathScope | undefined;
  private tracked: Set<Promise<unknown>> | undefined;
  private helpers: GraphQLResolveInfoHelpers | undefined;
  private asyncHelpers: GraphQLResolveInfo['getAsyncHelpers'] | undefined;

  constructor(
    private readonly args: ExecutionArgs,
    private readonly routes: SchemaRouting,
    private readonly concrete: OperationRouting['paths'],
    private readonly schema: GraphQLSchema,
    private readonly document: DocumentNode,
    private readonly contextValue: unknown,
    private readonly rootValue: unknown,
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

  recordPath(field: ResolverField, parent: GraphQLObjectType, roots: PathIndex): ResponsePath {
    const keys = field.path();
    const last = keys.length - 1;
    let prev: ResponsePath | undefined;
    let entries = roots;
    let recipe = this.concrete;
    for (let index = 0; index <= last; index++) {
      const key = keys[index];
      const step = typeof key === 'string' ? recipe?.get(key) : undefined;
      if (typeof key === 'string') recipe = step?.children;
      let entry = entries.get(key);
      if (!entry) {
        const typename = typeof key === 'number' ? undefined
          : step?.typename ?? (index === last ? parent.name : index === 0 ? this.schema.getQueryType()?.name : undefined);
        entry = { path: { prev, key, typename }, children: undefined };
        entries.set(key, entry);
      }
      prev = entry.path;
      if (index < last) entries = entry.children ??= new Map();
    }
    return prev!;
  }

  readFragments(): Record<string, FragmentDefinitionNode> {
    return this.fragments ??= fragmentsOf(this.document);
  }

  readOperation(): OperationDefinitionNode {
    return (this.operation ??= getOperationAST(this.document, this.args.operationName))!;
  }

  readVariables(target: GraphQLResolveInfo, field: ResolverField): VariableValues {
    return this.variables ??= variableMetadata(target.operation, this.variableValues, field.variables, this.schema);
  }

  info(
    field: ResolverField, parent: GraphQLObjectType, type: GraphQLOutputType, path: ResponsePath | undefined,
  ): GraphQLResolveInfo {
    const state: InfoState = { field, adapter: this, scope: this.paths ??= {}, parent, path };
    return Object.defineProperties({
      fieldName: field.name,
      fieldNodes: undefined,
      returnType: type,
      parentType: parent,
      path: undefined,
      schema: this.schema,
      rootValue: this.rootValue,
      fragments: undefined,
      operation: undefined,
      variableValues: undefined,
      getAbortSignal: () => field.signal,
      getAsyncHelpers: this.asyncHelpers ??= this.getAsyncHelpers.bind(this),
      [infoState]: state,
    }, infoAccessors) as unknown as GraphQLResolveInfo;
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
    const path = composite && !this.concrete ? this.recordPath(field, parent, (this.paths ??= {}).roots ??= new Map()) : undefined;
    let value: unknown = method;
    if (!resolver && !method && source !== null && (typeof source === 'object' || typeof source === 'function')) {
      value = (source as Record<string, unknown>)[name];
    }
    if (!resolver && typeof value !== 'function') {
      if (!adaptOutput) return value;
      let resolverInfo: GraphQLResolveInfo | undefined;
      return adaptedResult(type, value, this.contextValue, () => resolverInfo ??= this.info(field, parent, type, path), check);
    }

    const argsMap = Object.create(null) as Record<string, unknown>;
    if (field.definition.arguments.length) {
      Object.assign(argsMap, coerced);
      if (definition) for (const argument of definition.args) {
        if (Object.hasOwn(argsMap, argument.name)) argsMap[argument.name] = inputValue(argument.type, argsMap[argument.name]);
      }
    }
    const resolverInfo = this.info(field, parent, type, path);
    if (resolver) value = resolver(source, argsMap, this.contextValue, resolverInfo);
    else if (typeof value === 'function') value = value.call(source, argsMap, this.contextValue, resolverInfo);
    return adaptOutput ? adaptedResult(type, value, this.contextValue, () => resolverInfo, check) : value;
  }

  resetPaths(): void {
    this.paths = undefined;
  }

  finish(): void {
    const callback = this.args.hooks?.asyncWorkFinished;
    if (!callback) return;
    const notify = () => {
      const validated = validateExecutionArgs(this.args);
      if ('operation' in validated) callback({ validatedExecutionArgs: validated });
    };
    const tracked = this.tracked;
    if (tracked?.size) void Promise.allSettled([...tracked]).then(notify);
    else queueMicrotask(notify);
  }
}

function adapt(args: ExecutionArgs, mode: 'execute' | 'subscribe' | 'incremental' = 'execute'): Adapted {
  const { schema, document, contextValue, rootValue, variableValues } = args;
  const nativeDocument = toNativeDocument(document);
  const native = toNativeSchema(schema);
  const nativeSchema = compatibilitySchema(native, nativeDocument, mode === 'incremental');
  const routes = routing(schema, native);
  const planned = operationRouting(schema, native, nativeDocument, routes);
  const concrete = mode !== 'incremental' ? planned.paths : undefined;
  const adapter = new ExecutionAdapter(args, routes, concrete, schema, document, contextValue, rootValue, variableValues);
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

  return {
    adapter,
    request: {
      schema: nativeSchema, document: nativeDocument, operationName: args.operationName,
      root: rootValue, context: adapter, variables: variableValues ?? undefined,
      scalars: scalarHooks(schema), signal: args.abortSignal ?? undefined,
      resolvers, subscribeResolvers, abstractResolvers,
      [defaultMethod]: adaptMethod,
    } as ExecutionRequest<ExecutionAdapter>,
  };
}

function resultView(result: GraphQLResult): ExecutionResult {
  if (!result.errors) return result as ExecutionResult;
  const { errors: records, ...data } = result;
  const requestFailed = !('data' in result);
  return records ? {
    ...data,
    errors: records.map(record => {
      const error = fromResponseError(record);
      if (requestFailed && Array.isArray(error.extensions.inputPath) && error.extensions.code == null) {
        error.extensions.code = 'BAD_USER_INPUT';
      }
      return error;
    }),
  } : data;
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

function variableMetadata(operation: OperationDefinitionNode, raw: ExecutionArgs['variableValues'],
  coerced: Readonly<Record<string, unknown>>, schema: GraphQLSchema): VariableValues {
  const sources = Object.create(null) as Record<string, VariableValues['sources'][string]>;
  const values = Object.create(null) as Record<string, unknown>;
  for (const node of operation.variableDefinitions ?? []) {
    const name = node.variable.name.value;
    const type = typeFromAST(schema, node.type);
    if (!isInputType(type)) continue;
    sources[name] = { signature: { name, type, default: node.defaultValue && { literal: node.defaultValue } },
      ...(raw && Object.hasOwn(raw, name) && { value: raw[name] }) };
    if (Object.hasOwn(coerced, name)) values[name] = inputValue(type, coerced[name]);
  }
  return { sources, coerced: values };
}


export function validateExecutionArgs(args: ExecutionArgs): readonly GraphQLError[] | ValidatedExecutionArgs {
  const operation = getOperationAST(args.document, args.operationName);
  if (!operation) return [new GraphQLError('The operation could not be determined.')];
  const values = getVariableValues(args.schema, operation.variableDefinitions ?? [], args.variableValues ?? {});
  if (values.errors) return values.errors;
  const fragmentDefinitions = fragmentsOf(args.document);
  const fragments = Object.fromEntries(Object.entries(fragmentDefinitions).map(([name, definition]) => [name, { definition }]));
  return {
    ...args, operation, fragmentDefinitions, fragments, variableValues: values.variableValues,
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

function incrementalView(payload: IncrementalPayload) {
  const mapErrors = (records: NonNullable<GraphQLResult['errors']>) =>
    records.map(record => fromResponseError(record));
  return {
    ...payload,
    ...(payload.errors && { errors: mapErrors(payload.errors) }),
    ...(payload.incremental && { incremental: payload.incremental.map(patch => ({
      ...patch, ...(patch.errors && { errors: mapErrors(patch.errors) }),
    })) }),
    ...(payload.completed && { completed: payload.completed.map(entry => ({
      ...entry, ...(entry.errors && { errors: mapErrors(entry.errors) }),
    })) }),
  };
}

export function experimentalExecuteIncrementally(args: ExecutionArgs): PromiseOrValue<ExecutionResult | ExperimentalIncrementalExecutionResults> {
  const adapted = adapt(args, 'incremental');
  const { request } = adapted;
  return map(executeNativeIncrementally({ ...request, validate: false }), result => {
    if (!('next' in result)) { adapted.adapter.finish(); return resultView(result); }
    return result.next().then(initial => ({
      initialResult: incrementalView(initial.value) as InitialIncrementalExecutionResult,
      subsequentResults: mapStream(result, item => {
        if (!item.hasNext) adapted.adapter.finish();
        return incrementalView(item) as SubsequentIncrementalExecutionResult;
      }),
    }));
  });
}
