import { observeDocument } from '@gqqql/ast/internal';
import { operationCost, preparedVariables, subscriptionEventDeadline, defaultMethod, type ExecutionIntegrationOptions } from './integration';
import { Kind, type Operation, type ScalarType } from '@gqqql/ast';
import { formatError, type ErrorRecord } from '@gqqql/errors';
import { schemaForUse, schemaProfile, type Enum, type Schema } from '@gqqql/schema/internal';
import type { ValidationDocument, ValidationOptions } from '@gqqql/validation';
import { validate } from '@gqqql/validation/internal';
import { EMPTY_VALUES, compileLeafResultCoercion, type LeafResultCoercionPlan, type ScalarHooks, type ValueMap } from '@gqqql/values';
import { builtinPropertyResultCoercers, coerceVariables, inputPlan, InputPlan } from '@gqqql/values/internal';
import { Engine, PreparedColumnEngine, PreparedEngine, type Coercion, type CollectedFields } from './engine';
import { prepareFieldPolicies } from './field-policies';
import { IncrementalDelivery } from './incremental';
import { appliesTo, bindFragmentArguments, collectFields, FragmentArgumentError, getOperation, isRequestProblem, planOperation, requestProblem, rootFieldSchedule, scopedVariables, type FieldPlan, type OperationPlan } from './plan';
import { bindArgumentRecipes, buildOperationRecipe, findOperationRecipe, rememberOperationRecipe, useOperationRecipe, type ArgumentRecipes } from './operation-recipe';
import {
  defaultField, fieldFailure, lookup, message, pending, type Arguments, type FieldResolver, type PromiseOrValue,
  type ResolverOptions, type ResolverRegistry,
} from './resolvers';
import type { ExecutionResult, GraphQLResult, IncrementalPayload, RequestError } from './response';
import { isSourceStream, responseStream } from './stream';
import { IndexedResolverView } from './indexed-resolver-view';
import { deadlinePassed, fieldTimeout, inputDeadlineExceeded, operationDeadline, type DeadlineOptions, type ExecutionDeadline } from './deadline';

export { getOperation, isRequestProblem, plan, type FieldPlan, type OperationPlan, type RequestProblem } from './plan';
export { createLoader, fieldFailure, lazy, orderResults, type AbstractResolver, type Arguments, type BatchResolver, type FieldFailure, type FieldResolver, type LazyValue,
  type Loader, type LoaderHandle, type LoaderOptions, type LoaderSource, type ObjectLoader, type PlainFieldResolver, type PromiseOrValue, type ResolverField, type ResolverOptions, type ResponsePath } from './resolvers';
export type {
  CompletedResult, DeferredResult, ExecutionResult, GraphQLResult, IncrementalPatch, IncrementalPath,
  IncrementalPayload, InitialIncrementalPayload, PendingResult, RequestError, ResponseData, StreamedResult,
  SubsequentIncrementalPayload,
} from './response';

export interface ExecutionRequest<Context = unknown> extends ResolverOptions<Context> {
  readonly schema: Schema;
  readonly document: ValidationDocument;
  readonly operationName?: string | null;
  readonly variables?: ValueMap;
  readonly root?: unknown;
  readonly scalars?: ReadonlyMap<string, ScalarHooks>;
  readonly validate?: boolean | ValidationOptions;
  readonly subscribeResolvers?: ResolverRegistry<FieldResolver<Context>>;
  readonly fallbackSubscribeResolver?: FieldResolver<Context>;
}

function inputsFor<Context>(request: ExecutionRequest<Context>) {
  if (!request.validate) return (request as ExecutionIntegrationOptions<Context>)[inputPlan];
  return request.scalars?.size ? new InputPlan(request.scalars) : undefined;
}

const emptyArguments = { ok: true, value: EMPTY_VALUES } as const;
const emptyResponse = {};
const quietSignal = new AbortController().signal;

function requestError(errors: readonly ErrorRecord[]): RequestError {
  return { errors: errors.map(formatError) };
}

function checkedPlan<Context>(
  request: ExecutionRequest<Context>, inputs?: InputPlan, indexed = false,
): OperationPlan | RequestError {
  const { schema, document } = request;
  const { definitions } = document;
  if (definitions.length === 1) {
    const definition = definitions[0];
    if (definition.kind === Kind.Operation && !request.validate) {
      const { operationName } = request;
      if (operationName == null || operationName === definition.name) return planOperation(schema, document, definition, false, indexed);
    }
  }
  if (definitions.some(definition => definition.kind !== Kind.Operation && definition.kind !== Kind.Fragment)) {
    throw requestProblem('A request document may contain only executable definitions.');
  }
  if (request.validate) {
    const options = request.validate === true ? undefined : request.validate;
    const errors = validate(schema, document, inputs ? { ...options, scalars: inputs.scalars, [inputPlan]: inputs } : options);
    if (errors.length) return requestError(errors);
  }
  return planOperation(schema, document, getOperation(document, request.operationName), false, indexed);
}

function prepareOperation<Context>(
  request: ExecutionRequest<Context>, template: OperationPlan, inputs?: InputPlan,
  fieldInputs?: ArgumentRecipes,
) {
  const { scalars } = request;
  const coerced = template.operation.variables.length
    ? coerceVariables(request.schema, template.operation.variables, request.variables, inputs ?? request)
    : emptyArguments;
  const deadline = (request as DeadlineOptions)[operationDeadline];
  if (template.operation.variables.length && deadlinePassed(deadline)) throw inputDeadlineExceeded;
  if (!coerced.ok) return requestError([coerced.error]);
  const variables = coerced.value;
  if (variables !== EMPTY_VALUES) (request as ExecutionIntegrationOptions<Context>)[preparedVariables]?.(variables);
  const cost = (request as ExecutionIntegrationOptions<Context>)[operationCost];
  const operation = template.hasFragmentArguments
    ? bindFragmentArguments(template, variables, inputs ??= new InputPlan(scalars), cost !== undefined) : template;
  let leaves: WeakMap<Enum | ScalarType, LeafResultCoercionPlan> | undefined;
  function coerceArguments(field: FieldPlan, values = variables) {
    return (inputs ??= new InputPlan(scalars)).arguments(request.schema, field.node, field.definition.arguments).coerce(values);
  }
  const coercion: Coercion = {
    arguments: template.hasFragmentArguments
      ? field => coerceArguments(field, scopedVariables(operation, field, variables))
      : fieldInputs ? bindArgumentRecipes(fieldInputs, variables, coerceArguments) : coerceArguments,
    leaf(type, value) {
      const builtin = type.kind === Kind.ScalarType ? primitiveCoercers.get(type.name) : undefined;
      if (builtin) return builtin(value);
      const plans = leaves ??= new WeakMap();
      let leaf = plans.get(type);
      if (!leaf) plans.set(type, leaf = compileLeafResultCoercion(type, request));
      const result = leaf.coerce(value);
      if (!result.ok) throw result.error;
      return result.value;
    },
  };
  if (cost === undefined) return { operation, variables, coercion };
  const prepared = prepareFieldPolicies(operation, variables, coercion, cost);
  if (deadlinePassed(deadline)) throw inputDeadlineExceeded;
  return 'message' in prepared ? requestError([prepared]) : { operation, variables, coercion: prepared };
}

function prepare<Context>(request: ExecutionRequest<Context>) {
  const inputs = inputsFor(request);
  const template = checkedPlan(request, inputs);
  return 'errors' in template ? template : prepareOperation(request, template, inputs);
}

type PlainRootEntry = <Context>(
  request: ExecutionRequest<Context>,
  prepared?: { readonly variables: Arguments; readonly coercion: Coercion },
) => PromiseOrValue<GraphQLResult> | undefined;

const primitiveCoercers = new Map<string, (value: unknown) => unknown>([
  ['Boolean', builtinPropertyResultCoercers.canonicalBooleanResult],
  ['ID', builtinPropertyResultCoercers.canonicalIDResult],
  ['Int', builtinPropertyResultCoercers.canonicalIntResult],
  ['String', builtinPropertyResultCoercers.canonicalStringResult],
]);

function bindPlainRoot(operation: OperationPlan, scalars: ExecutionRequest<unknown>['scalars']): PlainRootEntry | null {
  if (operation.hasFragmentArguments) return null;
  const field = rootFieldSchedule(operation);
  if (!field?.coordinate || field.definition.arguments.length !== 0) return null;
  const type = field.definition.type;
  const leaf = field.namedReturnType;
  if ((type.kind === Kind.NonNullType ? type.type : type).kind !== Kind.NamedType ||
    leaf?.kind !== Kind.ScalarType && leaf?.kind !== Kind.EnumType) return null;
  const { coordinate, responseKey } = field;
  let coerce: LeafResultCoercionPlan | undefined;
  const builtin = leaf.kind === Kind.ScalarType ? primitiveCoercers.get(leaf.name) : undefined;
  const empty = { ok: true, value: EMPTY_VALUES } as const;
  const defaultCoercion: Coercion = {
    arguments: () => empty,
    leaf(_type, value) {
      if (builtin) return builtin(value);
      const result = (coerce ??= compileLeafResultCoercion(leaf, scalars && { scalars })).coerce(value);
      if (!result.ok) throw result.error;
      return result.value;
    },
  };
  return (request, prepared) => {
    if ((request.batchResolvers || request.resolvers) &&
        (lookup(request.batchResolvers, coordinate) || lookup(request.resolvers, coordinate))) return;
    const resolver = lookup(request.plainResolvers, coordinate);
    if (!resolver) return;
    const coercion = prepared?.coercion ?? defaultCoercion;
    let value: unknown;
    try {
      value = resolver(request.root, EMPTY_VALUES, request.context!);
      if (value != null && typeof value !== 'object' && typeof value !== 'function') {
        const data: Record<string, unknown> = { ...emptyResponse, __proto__: null };
        data[responseKey] = !prepared && builtin ? builtin(value) : coercion.leaf(leaf, value);
        if (deadlinePassed((request as DeadlineOptions)[operationDeadline])) {
          data[responseKey] = null;
          return { data: field.nullable ? data : null, errors: [fieldTimeout([responseKey])] };
        }
        return { data };
      }
    } catch (cause) {
      value = fieldFailure(cause);
    }
    return new Engine(operation, request, prepared?.variables ?? EMPTY_VALUES, coercion).runRootValue(field, value);
  };
}

function plainRootEntry<Context>(request: ExecutionRequest<Context>, operation: OperationPlan): PlainRootEntry | null {
  if (!request.plainResolvers || request.signal?.aborted || operation.operation.operation !== 'query') return null;
  return bindPlainRoot(operation, request.scalars);
}

function executeTemplate<Context>(
  request: ExecutionRequest<Context>, template: OperationPlan, inputs: InputPlan | undefined,
  fieldInputs?: ArgumentRecipes, cursor?: boolean,
): PromiseOrValue<GraphQLResult> {
  const direct = template.operation.variables.length === 0 &&
    (request as ExecutionIntegrationOptions<Context>)[operationCost] === undefined;
  if (direct) {
    const result = plainRootEntry(request, template)?.(request);
    if (result !== undefined) return result;
  }
  const prepared = prepareOperation(request, template, inputs, fieldInputs);
  if ('errors' in prepared) return prepared;
  const { operation, variables, coercion } = prepared;
  if (operation.operation.operation === 'subscription') throw requestProblem('Subscriptions use subscribe().');
  const Scheduler = cursor === undefined || operation.operation.operation !== 'query' ? Engine
    : cursor && !request.objectLoaders ? PreparedEngine : PreparedColumnEngine;
  return (!direct && !operation.bindings ? plainRootEntry(request, operation)?.(request, prepared) : undefined) ??
    new Scheduler(operation, request, variables, coercion).run(request.root);
}

function executeInline<Context>(request: ExecutionRequest<Context>, selected?: Operation): PromiseOrValue<GraphQLResult> {
  const bound = selected ? { ...request, operationName: selected.name } : request;
  return deliver(bound.validate === undefined ? { ...bound, validate: false } : bound, true);
}

function executeOperation<Context>(
  request: ExecutionRequest<Context>, selected?: Operation,
): PromiseOrValue<GraphQLResult> {
  try {
    if (schemaProfile(request.schema)?.incrementalDelivery) return executeInline(request, selected);
    const inputs = inputsFor(request);
    const template = selected
      ? planOperation(request.schema, request.document, selected, true, true)
      : checkedPlan(request, inputs, true);
    return 'errors' in template ? template : executeTemplate(request, template, inputs);
  } catch (error) {
    if (!isRequestProblem(error)) throw error;
    return requestError([error]);
  }
}

function executeShared<Context>(
  request: ExecutionRequest<Context>, selected?: Operation, parserSeen = false,
): PromiseOrValue<GraphQLResult> {
  const { schema, document } = request;
  const selector = (selected ? selected.name : request.operationName) ?? null;
  const prior = findOperationRecipe(document, schema, selector, selected, parserSeen);
  if (prior === undefined) return executeOperation(request, selected);
  try {
    const inputs = inputsFor(request);
    if (prior && !request.validate) return executeTemplate(request, useOperationRecipe(schema, document, prior), inputs, prior.fieldInputs, prior.cursor);
    if (!prior && schemaProfile(schema)?.incrementalDelivery) return executeInline(request, selected);
    const template = selected ? planOperation(schema, document, selected, true) : checkedPlan(request, inputs);
    if ('errors' in template) return template;
    if (prior) return executeTemplate(request, useOperationRecipe(schema, document, prior), inputs, prior.fieldInputs, prior.cursor);
    const valid = selected || request.validate === true || !validate(schema, document).length;
    const recipe = rememberOperationRecipe(template, selector,
      valid ? buildOperationRecipe(template, collectFields, appliesTo) : undefined);
    return executeTemplate(request, recipe ? useOperationRecipe(schema, document, recipe) : template, inputs, recipe?.fieldInputs);
  } catch (error) {
    if (!isRequestProblem(error)) throw error;
    return requestError([error]);
  }
}

function withGraph<Context>(request: ExecutionRequest<Context>): ExecutionRequest<Context> {
  const schema = schemaForUse(request.schema);
  return schema === request.schema ? request : { ...request, schema };
}

export function execute<Context>(request: ExecutionRequest<Context>): PromiseOrValue<GraphQLResult> {
  request = withGraph(request);
  if ((request as ExecutionIntegrationOptions<Context>)[defaultMethod]) return executeOperation(request);
  const seen = observeDocument(request.document);
  return seen === false ? executeOperation(request) : executeShared(request, undefined, seen);
}

export function executeValidated<Context>(
  request: ExecutionRequest<Context>, reuse: boolean, selected: Operation,
): PromiseOrValue<GraphQLResult> {
  return reuse ? executeShared(request, selected) : executeOperation(request, selected);
}


export type IncrementalExecutionResult = GraphQLResult | AsyncIterableIterator<IncrementalPayload>;

export function executeIncrementally<Context>(
  request: ExecutionRequest<Context>, options: { readonly inline: true },
): PromiseOrValue<GraphQLResult>;
export function executeIncrementally<Context>(
  request: ExecutionRequest<Context>, options?: { readonly inline?: boolean },
): PromiseOrValue<IncrementalExecutionResult>;
export function executeIncrementally<Context>(
  request: ExecutionRequest<Context>,
  options?: { readonly inline?: boolean },
): PromiseOrValue<IncrementalExecutionResult> {
  return deliver(withGraph(request), options?.inline === true);
}

function deliver<Context>(request: ExecutionRequest<Context>, inline: true): PromiseOrValue<GraphQLResult>;
function deliver<Context>(request: ExecutionRequest<Context>, inline: boolean): PromiseOrValue<IncrementalExecutionResult>;
function deliver<Context>(request: ExecutionRequest<Context>, inline: boolean): PromiseOrValue<IncrementalExecutionResult> {
  const validation = typeof request.validate === 'object' ? request.validate : undefined;
  try {
    const profile = schemaProfile(request.schema);
    if (!profile?.incrementalDelivery) throw requestProblem('Incremental delivery is disabled.');
    const prepared = prepare({
      ...request,
      validate: request.validate === false ? false : validation ?? true,
    });
    if ('errors' in prepared) return prepared;
    const { operation, variables, coercion } = prepared;
    if (operation.operation.operation === 'subscription') throw requestProblem('Subscriptions use subscribe().');
    return new IncrementalDelivery(operation, request, variables, coercion, inline).run(request.root);
  } catch (error) {
    if (!isRequestProblem(error)) throw error;
    return requestError([error]);
  }
}

export type SubscriptionResult = AsyncIterableIterator<ExecutionResult> | RequestError;

function prepareSubscription<Context>(request: ExecutionRequest<Context>, inlineEvents: boolean): PromiseOrValue<RequestError | {
  source: AsyncIterable<unknown>;
  execute: (source: unknown, signal: AbortSignal, deadline?: ExecutionDeadline) => PromiseOrValue<ExecutionResult>;
}> {
  const sourceFailure = (cause: unknown): RequestError => requestError([{ message: message(cause), cause }]);
  let prepared: ReturnType<typeof prepare<Context>>;
  let fields: readonly FieldPlan[];
  try {
    prepared = prepare(request);
    if ('errors' in prepared) return prepared;
    const { operation, variables } = prepared;
    if (operation.operation.operation !== 'subscription') throw requestProblem('Expected a subscription operation.');
    fields = collectFields(operation, operation.root, operation.rootType, variables, true);
    if (fields.length !== 1 || fields[0].coordinate === undefined) {
      throw requestProblem('A subscription must select exactly one non-meta root field.');
    }
  } catch (error) {
    if (error instanceof FragmentArgumentError) return requestError([error.error]);
    if (!isRequestProblem(error)) throw error;
    return requestError([error]);
  }
  const { operation, variables, coercion } = prepared;
  const field = fields[0];
  const args = coercion.arguments(field);
  if (!args.ok) return requestError([args.error]);

  const signal = request.signal ?? quietSignal;
  const sourceField = new IndexedResolverView(
    field, args.value, variables, () => [field.responseKey], () => signal, 0,
  );
  const finish = (source: unknown) => {
    try {
      if (!isSourceStream(source)) throw new TypeError('The subscription source must return an async iterable.');
      let collected: CollectedFields | undefined = operation.bindings
        ? new Map([[operation.root, { type: operation.rootType, fields, others: undefined }]]) : undefined;
      return {
        source,
        execute: (event: unknown, signal: AbortSignal, deadline?: ExecutionDeadline) => {
          const options = { ...request, signal, [operationDeadline]: deadline };
          const fields = collected ??= new Map();
          return inlineEvents
            ? new IncrementalDelivery(operation, options, variables, coercion, true).runSubscriptionEvent(event, fields)
            : new Engine(operation, options, variables, coercion).runSubscriptionEvent(event, fields);
        },
      };
    } catch (cause) {
      return sourceFailure(cause);
    }
  };
  try {
    if (signal.aborted) return sourceFailure('Subscription was aborted.');
    const resolve = lookup(request.subscribeResolvers, field.coordinate!) ?? request.fallbackSubscribeResolver ?? defaultField;
    const source = resolve(request.root, args.value, request.context as Context, sourceField);
    return pending(source) ? Promise.resolve(source).then(finish, sourceFailure) : finish(source);
  } catch (cause) {
    return sourceFailure(cause);
  }
}

export function subscribe<Context>(request: ExecutionRequest<Context>): PromiseOrValue<SubscriptionResult> {
  request = withGraph(request);
  return subscribeWithEventSchema(request, request.schema);
}

export function subscribeWithEventSchema<Context>(
  request: ExecutionRequest<Context>, eventSchema: Schema,
): PromiseOrValue<SubscriptionResult> {
  const result = prepareSubscription(request, schemaProfile(eventSchema)?.incrementalDelivery === true);
  const finish = (outcome: Awaited<typeof result>) => {
    if ('errors' in outcome) return outcome;
    try {
      const eventDeadline = (request as ExecutionIntegrationOptions<Context>)[subscriptionEventDeadline];
      return responseStream(outcome.source, outcome.execute, request.signal, eventDeadline);
    } catch (cause) {
      return requestError([{ message: message(cause), cause }]);
    }
  };
  return pending(result) ? Promise.resolve(result).then(finish) : finish(result);
}
