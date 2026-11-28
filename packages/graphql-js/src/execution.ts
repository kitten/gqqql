// @ref LLP 0011#shapes-at-the-boundary-decided
import { Kind, type Field as NativeField, type SelectionSet } from '@gqqql/ast';
import type { Schema } from '@gqqql/schema';
import {
  fieldFailure, execute as executeNative, executeIncrementally as executeNativeIncrementally, openSubscription, subscribe as subscribeNative,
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
  getNamedType, type GraphQLAbstractType, type GraphQLField, type GraphQLOutputType, type GraphQLSchema, type GraphQLType,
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
export type ValidatedSubscriptionArgs = ValidatedExecutionArgs;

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

function adaptedResult(type: GraphQLOutputType, value: unknown, context: unknown, info: () => GraphQLResolveInfo): unknown {
  if (type instanceof GraphQLNonNull) return adaptedResult(type.ofType, value, context, info);
  if (value == null) return value;
  if (type instanceof GraphQLEnumType) return map(value, result => result == null ? result : type.serialize(result));
  if (type instanceof GraphQLObjectType && type.isTypeOf) {
    const check = type.isTypeOf;
    return map(value, object => object == null ? object : map(check(object, context, info()), matches => {
      if (!matches) throw new GraphQLError('Expected value to resolve to type "' + type.name + '".');
      return object;
    }));
  }
  if (type instanceof GraphQLList) {
    let itemType = type.ofType;
    while (itemType instanceof GraphQLList || itemType instanceof GraphQLNonNull) itemType = itemType.ofType;
    if (!(itemType instanceof GraphQLEnumType) && !(itemType instanceof GraphQLObjectType && itemType.isTypeOf)) return value;
    const adaptItem = (entry: unknown) => {
      try {
        return adaptedResult(type.ofType, entry, context, info);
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

function needsOutputAdapter(type: GraphQLType | undefined): boolean {
  return type instanceof GraphQLEnumType || type instanceof GraphQLObjectType && !!type.isTypeOf;
}

interface Adapted {
  readonly request: ExecutionRequest;
  readonly finish: () => void;
  readonly resetPaths: () => void;
}

interface PathEntry {
  readonly path: ResponsePath;
  children: PathIndex | undefined;
}
type PathIndex = Map<string | number, PathEntry>;
interface PathScope { roots?: PathIndex }

interface FieldRouting {
  readonly parent: GraphQLObjectType;
  readonly name: string;
  readonly fields: ReturnType<GraphQLObjectType['getFields']>;
  readonly named: ReturnType<typeof getNamedType>;
  readonly composite: boolean;
}

interface SchemaRouting {
  readonly abstract: readonly string[];
  readonly fields: Record<string, FieldRouting | undefined>;
}
const routingBySchema = new WeakMap<GraphQLSchema, SchemaRouting>();
const defaultMethod = Symbol.for('gqqql.execution.defaultMethod');
const routedCoordinate = { configurable: true };

function routing(schema: GraphQLSchema, native: Schema): SchemaRouting {
  let result = routingBySchema.get(schema);
  if (!result) {
    const abstract: string[] = [];
    for (const type of native.types.values()) {
      if (type.kind === Kind.InterfaceType || type.kind === Kind.UnionType) abstract.push(type.name);
    }
    result = { abstract, fields: Object.create(null) };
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
    route = routes.fields[coordinate] = { parent, name, fields, named, composite };
  }
  return route;
}

interface InfoState {
  readonly field: ResolverField;
  readonly readPath: () => ResponsePath;
  readonly readFragments: () => Record<string, FragmentDefinitionNode>;
  readonly readOperation: () => OperationDefinitionNode;
  readonly readVariables: (info: GraphQLResolveInfo, field: ResolverField) => VariableValues;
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
    get(this: StatefulInfo) { return this[infoState].readPath(); },
  },
  fragments: {
    enumerable: true, configurable: true,
    get(this: StatefulInfo) { return this[infoState].readFragments(); },
  },
  operation: {
    enumerable: true, configurable: true,
    get(this: StatefulInfo) { return this[infoState].readOperation(); },
  },
  variableValues: {
    enumerable: true, configurable: true,
    get(this: StatefulInfo) {
      const state = this[infoState];
      return state.readVariables(this, state.field);
    },
  },
};

const introspectionDocuments = new WeakMap<NativeDocument, boolean>();

function hasIntrospectionSelection(set: SelectionSet): boolean {
  for (const selection of set.selections) {
    if (selection.kind === Kind.FragmentSpread) continue;
    if (selection.kind === Kind.Field && (selection.name === '__schema' || selection.name === '__type')) return true;
    if (selection.selectionSet && hasIntrospectionSelection(selection.selectionSet)) return true;
  }
  return false;
}

function usesIntrospection(document: NativeDocument): boolean {
  const cached = introspectionDocuments.get(document);
  if (cached !== undefined) return cached;
  let found = false;
  for (const definition of document.definitions) {
    if (definition.kind !== Kind.Operation && definition.kind !== Kind.Fragment) continue;
    if (hasIntrospectionSelection(definition.selectionSet)) {
      found = true;
      break;
    }
  }
  introspectionDocuments.set(document, found);
  return found;
}

function adapt(args: ExecutionArgs, incremental = false): Adapted {
  const { schema, document, contextValue, rootValue, variableValues } = args;
  const nativeDocument = toNativeDocument(document);
  const native = toNativeSchema(schema);
  const nativeSchema = compatibilitySchema(native, nativeDocument, incremental);
  let operation: OperationDefinitionNode | null | undefined;
  let fragments: Record<string, FragmentDefinitionNode> | undefined;
  let variables: VariableValues | undefined;
  let paths: PathScope | undefined;
  let tracked: Set<Promise<unknown>> | undefined;
  let helpers: GraphQLResolveInfoHelpers | undefined;

  function getAsyncHelpers(): GraphQLResolveInfoHelpers {
    return helpers ??= {
      promiseAll(values) {
        const result = Promise.all(values);
        if (args.hooks?.asyncWorkFinished) getAsyncHelpers().track(values);
        return result;
      },
      track(promises) {
        for (const task of promises) {
          if (!pending(task)) continue;
          const work = Promise.resolve(task);
          const active = tracked ??= new Set();
          active.add(work);
          void work.then(() => active.delete(work), () => active.delete(work));
        }
      },
    };
  }

  function recordPath(field: ResolverField, parent: GraphQLObjectType, roots: PathIndex): ResponsePath {
    const keys = field.path();
    const last = keys.length - 1;
    let prev: ResponsePath | undefined;
    let entries = roots;
    for (let index = 0; index <= last; index++) {
      const key = keys[index];
      let entry = entries.get(key);
      if (!entry) {
        const typename = typeof key === 'number' ? undefined
          : index === last ? parent.name
          : index === 0 ? schema.getQueryType()?.name : undefined;
        entry = { path: { prev, key, typename }, children: undefined };
        entries.set(key, entry);
      }
      prev = entry.path;
      if (index < last) entries = entry.children ??= new Map();
    }
    return prev!;
  }

  const readFragments = () => fragments ??= fragmentsOf(document);
  const readOperation = () => (operation ??= getOperationAST(document, args.operationName))!;
  const readVariables = (target: GraphQLResolveInfo, field: ResolverField) =>
    variables ??= variableMetadata(target.operation, variableValues, field.variables, schema);

  function info(
    field: ResolverField, parent: GraphQLObjectType, type: GraphQLOutputType, path: ResponsePath | undefined,
  ): GraphQLResolveInfo {
    const scope = paths ??= {};
    const state: InfoState = {
      field,
      readPath: () => path ??= recordPath(field, parent, scope.roots ??= new Map()),
      readFragments,
      readOperation,
      readVariables,
    };
    return Object.defineProperties({
      fieldName: field.name,
      fieldNodes: undefined,
      returnType: type,
      parentType: parent,
      path: undefined,
      schema,
      rootValue,
      fragments: undefined,
      operation: undefined,
      variableValues: undefined,
      getAbortSignal: () => field.signal,
      getAsyncHelpers,
      [infoState]: state,
    }, infoAccessors) as unknown as GraphQLResolveInfo;
  }

  function resolve(
    route: FieldRouting, source: unknown, coerced: Readonly<Record<string, unknown>>, context: unknown,
    field: ResolverField, fallback: GraphQLFieldResolver<unknown, unknown> | null | undefined,
    subscription = false, method?: Function,
  ): unknown {
    const { parent, fields, name, composite, named } = route;
    const definition: GraphQLField | undefined = fields[name];
    const resolver = method ? undefined : (subscription ? definition?.subscribe : definition?.resolve) ?? fallback;
    const type = definition?.type;
    const path = composite ? recordPath(field, parent, (paths ??= {}).roots ??= new Map()) : undefined;
    let value: unknown = method;
    if (!resolver && !method && source !== null && (typeof source === 'object' || typeof source === 'function')) {
      value = (source as Record<string, unknown>)[name];
    }
    if (!resolver && typeof value !== 'function') {
      if (subscription || !type || !needsOutputAdapter(named)) return value;
      let resolverInfo: GraphQLResolveInfo | undefined;
      return adaptedResult(type, value, context, () => resolverInfo ??= info(field, parent, type, path));
    }

    const argsMap = Object.create(null) as Record<string, unknown>;
    if (field.definition.arguments.length) {
      Object.assign(argsMap, coerced);
      if (definition) for (const argument of definition.args) {
        if (Object.hasOwn(argsMap, argument.name)) argsMap[argument.name] = inputValue(argument.type, argsMap[argument.name]);
      }
    }
    const resolverInfo = info(field, parent, type, path);
    if (resolver) value = resolver(source, argsMap, context, resolverInfo);
    else if (typeof value === 'function') value = value.call(source, argsMap, context, resolverInfo);
    return !subscription && type && needsOutputAdapter(named)
      ? adaptedResult(type, value, context, () => resolverInfo)
      : value;
  }

  const routes = routing(schema, native);
  const abstractResolvers: Record<string, NonNullable<ExecutionRequest['abstractResolvers']>[string]> | undefined =
    routes.abstract.length ? Object.create(null) : undefined;
  const introspection = usesIntrospection(nativeDocument);
  const fallback = args.fieldResolver;
  const resolvers = new Proxy(Object.create(null) as Record<string, FieldResolver | undefined>, {
    getOwnPropertyDescriptor: (_, coordinate) => typeof coordinate === 'string' ? routedCoordinate : undefined,
    get: (_, coordinate) => {
      if (typeof coordinate !== 'string' || (!introspection && coordinate.startsWith('__'))) return;
      const route = fieldRouting(schema, routes, coordinate);
      if (!route.parent.name.startsWith('__') && !route.composite && !(route.named instanceof GraphQLEnumType) &&
        !route.fields[route.name]?.resolve && !fallback) return;
      return (source: unknown, coerced: Readonly<Record<string, unknown>>, context: unknown, field: ResolverField) =>
        resolve(route, source, coerced, context, field, fallback);
    },
  });
  for (const name of routes.abstract) {
    abstractResolvers![name] = (value, context, field) => {
      const type = schema.getType(name) as GraphQLAbstractType;
      const parent = schema.getType(field.parentType.name) as GraphQLObjectType;
      return (type.resolveType ?? args.typeResolver ?? defaultTypeResolver)(
        value, context, info(field, parent, parent.getFields()[field.name].type, undefined), type,
      );
    };
  }

  return {
    resetPaths: () => { paths = undefined; },
    finish() {
      const callback = args.hooks?.asyncWorkFinished;
      if (!callback) return;
      const notify = () => {
        const validated = validateExecutionArgs(args);
        if ('operation' in validated) callback({ validatedExecutionArgs: validated });
      };
      if (tracked?.size) void Promise.allSettled([...tracked]).then(notify);
      else queueMicrotask(notify);
    },
    request: {
      schema: nativeSchema, document: nativeDocument, operationName: args.operationName,
      root: rootValue, context: contextValue, variables: variableValues ?? undefined,
      scalars: scalarHooks(schema), signal: args.abortSignal ?? undefined,
      resolvers,
      [defaultMethod]: (method: Function, source: unknown, coerced: Readonly<Record<string, unknown>>, context: unknown, field: ResolverField) =>
        resolve(fieldRouting(schema, routes, field.coordinate!), source, coerced, context, field, undefined, false, method),
      fallbackSubscribeResolver: (source, coerced, context, field) =>
        resolve(fieldRouting(schema, routes, field.coordinate!), source, coerced, context, field, args.subscribeFieldResolver, true),
      abstractResolvers,
    } as ExecutionRequest,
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
  return map(executeNative(adapted.request, { allowSubscriptionEvent: true }), result => {
    adapted.finish();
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
  const adapted = adapt(args);
  return map(subscribeNative(adapted.request), result => 'next' in result
    ? mapStream(result, event => {
      adapted.finish();
      adapted.resetPaths();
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

export function validateSubscriptionArgs(args: ExecutionArgs): readonly GraphQLError[] | ValidatedSubscriptionArgs {
  const result = validateExecutionArgs(args);
  return 'operation' in result && result.operation.operation !== 'subscription'
    ? [new GraphQLError('Expected a subscription operation.')] : result;
}

export function createSourceEventStream(args: ExecutionArgs | ValidatedSubscriptionArgs): PromiseOrValue<AsyncIterable<unknown> | ExecutionResult> {
  const adapted = adapt('rawVariableValues' in args ? { ...args, variableValues: args.rawVariableValues } : args);
  return map(openSubscription(adapted.request), result => Symbol.asyncIterator in result ? result : resultView(result));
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
  const adapted = adapt(args, true);
  const { request } = adapted;
  return map(executeNativeIncrementally({ ...request, validate: false }), result => {
    if (!('next' in result)) { adapted.finish(); return resultView(result); }
    return result.next().then(initial => ({
      initialResult: incrementalView(initial.value) as InitialIncrementalExecutionResult,
      subsequentResults: mapStream(result, item => {
        if (!item.hasNext) adapted.finish();
        return incrementalView(item) as SubsequentIncrementalExecutionResult;
      }),
    }));
  });
}
