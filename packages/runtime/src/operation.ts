// @ref LLP 0016#decoded-operations
import type { Document, Operation } from '@gqqql/ast';
import type { ExecutionRequest } from '@gqqql/execution';
import {
  executeValidated,
  normalizeIncrementalOptions,
  responseLimits,
  operationCost,
  operationDeadline,
  subscriptionEventDeadline,
  validatedDocument,
  createHostRecipeCache,
  type ExecutionDeadline,
  type StreamCancellation,
  type ExecutionIntegrationOptions,
} from '@gqqql/execution/internal';
import { ParserLimitError } from '@gqqql/query-parser';
import { parseBounded } from '@gqqql/query-parser/internal';
import {
  schemaForUse,
  schemaProfile,
  schemaValidationRequired,
  validateSchema,
  withoutIncrementalDirectives,
  type Schema,
} from '@gqqql/schema/internal';
import { resolveEnumValues, inputPlan, InputPlan } from '@gqqql/values/internal';
import { CachedDocument, maxDocuments, standardValidationHit } from './document';
import type { RequestParameters } from './parameters';
import type { RunnerSettings } from './options';
import type { RunnerPhase } from './runner';
import { resolveSecurity } from './security';
import { registerTrustedDocuments } from './trusted-documents';

export interface OperationParameters extends RequestParameters {
  [inputPlan]?: InputPlan;
}

export class UnknownDocument extends Error {
  constructor() {
    super('Unknown documentId.');
  }
}

export class HostCallbackFailure {
  constructor(readonly cause: unknown) {}
}

export function callHost<T>(call: () => T): T {
  try {
    return call();
  } catch (cause) {
    throw new HostCallbackFailure(cause);
  }
}

const unlimited = { maxSourceCodeUnits: Infinity, maxTokens: Infinity, maxSyntaxNesting: Infinity };

export function prepareRunner<Context, Metadata = undefined>(
  options: RunnerSettings<Context, Metadata>,
  formatting = false,
) {
  if (options.scalars !== undefined && !(options.scalars instanceof Map)) {
    throw new TypeError('scalars must be a Map of scalar names to hooks.');
  }

  const active = schemaForUse(options.schema);
  const { onPhase, onOperation, additionalRules, parseCache: suppliedCache } = options;
  const profile = schemaProfile(active);
  const incremental = profile?.incrementalDelivery === true;
  if (options.validateSchema !== false && schemaValidationRequired(active)) {
    const errors = validateSchema(active);
    if (errors.length) throw new TypeError('Invalid GraphQL schema: ' + errors[0].message);
  }
  const enums = resolveEnumValues(active, options.enumValues);
  const schema = incremental ? withoutIncrementalDirectives(active) : active;
  const security = resolveSecurity(
    schema,
    options.security,
    options.trustedDocuments !== undefined,
    incremental,
  );
  if (options.incremental !== undefined) {
    if (
      options.incremental === null ||
      typeof options.incremental !== 'object' ||
      Array.isArray(options.incremental)
    ) {
      throw new TypeError('Expected incremental to be an object.');
    }
    for (const key of Object.keys(options.incremental)) {
      if (key !== 'flushWindowMs') {
        throw new TypeError('Unknown incremental option: ' + key + '.');
      }
    }
  }
  const incrementalOptions = incremental
    ? normalizeIncrementalOptions({
        maxPending:
          options.trustedDocuments === undefined ? security.limits.maxPendingIncremental : Infinity,
        flushWindowMs: options.incremental?.flushWindowMs,
      })
    : options.incremental
      ? normalizeIncrementalOptions({ flushWindowMs: options.incremental.flushWindowMs })
      : undefined;

  const limits = options.trustedDocuments === undefined ? security.limits : unlimited;
  const trackBounds = security.validation.admission !== undefined;
  const parseQuery = (source: string) =>
    parseBounded(source, limits, profile?.fragmentArguments === true, trackBounds);
  const extraRules = additionalRules?.length ? additionalRules : undefined;
  const configuredParseCache =
    options.trustedDocuments !== undefined && suppliedCache !== false ? undefined : suppliedCache;
  const fifo =
    configuredParseCache === undefined
      ? CachedDocument.createParseFIFO(parseQuery, security)
      : undefined;
  const allowRecipe = configuredParseCache !== false;
  const hostRecipes = configuredParseCache ? createHostRecipeCache(maxDocuments) : undefined;
  const trusted =
    options.trustedDocuments === undefined
      ? undefined
      : registerTrustedDocuments(
          options.trustedDocuments,
          schema,
          active,
          incremental,
          parseQuery,
          extraRules,
          options.scalars,
          security.denyIntrospection,
          fifo?.prepare,
        );
  const parseCachePrefix =
    ((profile?.fragmentArguments ? 1 : 0) |
      (profile?.oneOf !== false ? 2 : 0) |
      (incremental ? 4 : 0)) +
    ':';
  const { queryMs, mutationMs } = security.deadlines;
  function deadlineAt(operation: Operation): number | undefined {
    const milliseconds =
      operation.operation === 'query'
        ? queryMs
        : operation.operation === 'mutation'
          ? mutationMs
          : Infinity;
    if (milliseconds !== Infinity) return performance.now() + milliseconds;
  }

  const alwaysCheckInputs =
    security.limits.maxOperationCost !== Infinity ||
    (active.fieldPolicies !== undefined &&
      Object.values(active.fieldPolicies).some(
        policy => 'pagination' in policy || 'bulkIds' in policy,
      ));

  const expansion =
    security.limits.maxResponseNodes === Infinity &&
    security.limits.maxNestedListExpansion === Infinity &&
    security.introspectionExpansion === Infinity
      ? undefined
      : {
          total: security.limits.maxResponseNodes,
          ordinary: security.limits.maxNestedListExpansion,
          introspection: security.introspectionExpansion,
        };

  function executionRequest(
    schema: Schema,
    document: Document,
    parameters: OperationParameters,
    context: Context | undefined,
    signal?: AbortSignal,
    deadline?: number | ExecutionDeadline,
    subscription = false,
  ): ExecutionIntegrationOptions<Context> {
    return {
      schema,
      document,
      operationName: parameters.operationName,
      variables: parameters.variables,
      context,
      root: options.root,
      resolvers: options.resolvers,
      plainResolvers: options.plainResolvers,
      batchResolvers: options.batchResolvers,
      abstractResolvers: options.abstractResolvers,
      objectLoaders: options.objectLoaders,
      subscribeResolvers: options.subscribeResolvers,
      fallbackResolver: options.fallbackResolver,
      fallbackSubscribeResolver: options.fallbackSubscribeResolver,
      scalars: options.scalars,
      [inputPlan]: parameters[inputPlan] ?? (enums && new InputPlan(options.scalars, enums)),
      signal,
      [operationDeadline]: deadline,
      [subscriptionEventDeadline]: security.deadlines.subscriptionEventMs,
      [operationCost]:
        alwaysCheckInputs ||
        (active.fieldPolicies !== undefined &&
          (deadline !== undefined ||
            (subscription && security.deadlines.subscriptionEventMs !== Infinity)))
          ? security.limits.maxOperationCost
          : undefined,
      [responseLimits]: expansion,
      maxFieldErrors: security.limits.maxFieldErrors,
      [validatedDocument]: true,
      validate: false,
    };
  }

  function measured<T>(
    phase: RunnerPhase,
    call: () => T,
    metadata: Metadata,
    batchIndex?: number,
    operationId?: string,
  ): T {
    if (!onPhase) return call();
    const start = performance.now();
    try {
      return call();
    } finally {
      callHost(() => onPhase(phase, performance.now() - start, metadata, batchIndex, operationId));
    }
  }

  const read =
    configuredParseCache === undefined
      ? fifo!
      : configuredParseCache === false
        ? parseQuery
        : (source: string) => {
            if (source.length > security.limits.maxSourceCodeUnits) {
              throw new ParserLimitError('maxSourceCodeUnits', source, 0);
            }

            const key = parseCachePrefix + source;
            const candidate = callHost(() => configuredParseCache.get(key));
            if (candidate && CachedDocument.provenDocument(candidate, source, security)) {
              return candidate;
            }

            const document = new CachedDocument(parseQuery(source), source, security);
            callHost(() => configuredParseCache.set(key, document));
            return document;
          };

  function readDocument(
    key: string,
    metadata: Metadata,
    batchIndex?: number,
    operationId?: string,
  ) {
    const source = trusted ? trusted.sources.get(key) : key;
    if (source === undefined) throw new UnknownDocument();
    return onPhase
      ? measured('parse', () => read(source), metadata, batchIndex, operationId)
      : read(source);
  }
  const notifyOperation = onOperation
    ? (
        operation: Operation,
        metadata: Metadata,
        documentId?: string,
        batchIndex?: number,
        operationId?: string,
      ) =>
        callHost(() =>
          onOperation({
            name: operation.name,
            kind: operation.operation,
            metadata,
            documentId,
            batchIndex,
            operationId,
          }),
        )
    : undefined;

  function validate(schema: Schema, document: Document, parameters: OperationParameters) {
    return CachedDocument.validateStandard(
      schema,
      document,
      security,
      allowRecipe,
      extraRules,
      parameters,
      options.scalars,
      security.maskErrors && !formatting,
      enums,
    );
  }

  function checkDocument(
    schema: Schema,
    document: Document,
    parameters: OperationParameters,
    metadata: Metadata,
    batchIndex?: number,
    operationId?: string,
  ) {
    if (trusted) return;
    return onPhase
      ? measured(
          'validate',
          () => validate(schema, document, parameters),
          metadata,
          batchIndex,
          operationId,
        )
      : validate(schema, document, parameters);
  }

  function canReuse(
    document: Document,
    parameters: OperationParameters,
    issues: ReturnType<typeof checkDocument>,
  ) {
    if (!trusted) return issues === standardValidationHit;
    return (
      allowRecipe &&
      CachedDocument.provenDocument(
        document,
        trusted.sources.get(parameters.documentKey)!,
        security,
      )
    );
  }

  function inline(
    request: ExecutionRequest<Context>,
    reuse: boolean,
    selected: Operation,
    cancellation?: Parameters<typeof executeValidated>[3],
  ) {
    return executeValidated(request, reuse, selected, cancellation, hostRecipes);
  }
  function staged(
    request: ExecutionRequest<Context>,
    reuse: boolean,
    selected: Operation,
    cancellation?: StreamCancellation,
  ) {
    return executeValidated(
      request,
      reuse,
      selected,
      cancellation,
      hostRecipes,
      false,
      incrementalOptions,
    );
  }
  return {
    active,
    schema,
    incremental,
    trusted,
    security,
    measured,
    notifyOperation,
    deadlineAt,
    executionRequest,
    checkDocument,
    readDocument,
    canReuse,
    inline,
    streaming: incremental ? staged : inline,
  };
}
