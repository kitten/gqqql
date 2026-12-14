// @ref LLP 0016#decoded-operations
import type { Document, Operation } from '@gqqql/ast';
import { execute, executeIncrementally, type ExecutionRequest } from '@gqqql/execution';
import { executeValidated } from '@gqqql/execution/internal';
import { ParserLimitError } from '@gqqql/query-parser';
import { parseBounded } from '@gqqql/query-parser/internal';
import { schemaForUse, schemaProfile, schemaValidationRequired, validateSchema, withoutIncrementalDirectives, type Schema } from '@gqqql/schema/internal';
import { validateAdditional, validateAdmission } from './admission';
import { CachedDocument, checkScalarDocument } from './document';
import { HTTPRequestError, type RequestParameters } from './request';
import type { RunnerOptions, RunnerPhase } from './runner';
import { resolveSecurity } from './security';
import { registerTrustedDocuments } from './trusted-documents';

export const preparedScalars = Symbol();
export interface OperationParameters extends RequestParameters {
  [preparedScalars]?: ExecutionRequest['scalars'];
}

export class HostCallbackFailure {
  constructor(readonly cause: unknown) {}
}

function callHost<T>(call: () => T): T {
  try {
    return call();
  } catch (cause) {
    throw new HostCallbackFailure(cause);
  }
}

const unlimited = { maxSourceCodeUnits: Infinity, maxTokens: Infinity, maxSyntaxNesting: Infinity };

export function prepareRunner<Context>(options: RunnerOptions<Context>,
  http?: Pick<RunnerOptions<Context>, 'onPhase' | 'validationRules'>) {
  const active = schemaForUse(options.schema, options.validateSchema);
  const onPhase = http?.onPhase;
  const profile = schemaProfile(active);
  const incremental = profile?.incrementalDelivery === true;
  if (options.validateSchema !== false && schemaValidationRequired(active)) {
    const errors = validateSchema(active);
    if (errors.length) throw new TypeError('Invalid GraphQL schema: ' + errors[0].message);
  }
  const schema = withoutIncrementalDirectives(active);
  const security = resolveSecurity(schema, options.security, options.trustedDocuments !== undefined);

  const limits = options.trustedDocuments === undefined ? security.limits : unlimited;
  const trackBounds = security.validation.admission !== undefined;
  const parseQuery = (source: string) => parseBounded(source, limits, profile?.fragmentArguments === true, trackBounds);
  const configured = http ?? options;
  const extraRules = configured.validationRules?.length ? { rules: [...configured.validationRules] } : undefined;
  const trusted = options.trustedDocuments === undefined ? undefined :
    registerTrustedDocuments(options.trustedDocuments, schema, active, incremental, parseQuery, extraRules, options.scalars,
      security.introspection.mode === 'deny');
  const configuredParseCache = http ? options.parseCache : undefined;
  const useValidatedSelection = http !== undefined && !trusted && !extraRules && !options.scalars;
  const allowRecipe = configuredParseCache === undefined && !incremental && useValidatedSelection;
  const parseCachePrefix = ((profile?.fragmentArguments ? 1 : 0) |
    (profile?.oneOf !== false ? 2 : 0) | (incremental ? 4 : 0)) + ':';
  const { queryMs, mutationMs } = security.deadlines;
  function deadlineAt(operation: Operation): number | undefined {
    const milliseconds = operation.operation === 'query' ? queryMs :
      operation.operation === 'mutation' ? mutationMs : Infinity;
    if (milliseconds !== Infinity) return performance.now() + milliseconds;
  }

  function measured<T>(phase: RunnerPhase, call: () => T): T {
    if (!onPhase) return call();
    const start = performance.now();
    try {
      return call();
    } finally {
      callHost(() => onPhase(phase, performance.now() - start));
    }
  }

  const read = configuredParseCache === undefined
    ? CachedDocument.createParseFIFO(parseQuery, security)
    : configuredParseCache === false || trusted ? parseQuery
    : (source: string) => {
      if (source.length > security.limits.maxSourceCodeUnits) throw new ParserLimitError('maxSourceCodeUnits', source, 0);
      const key = parseCachePrefix + source;
      const candidate = callHost(() => configuredParseCache.get(key));
      if (candidate && CachedDocument.provenDocument(candidate, source, security)) return candidate;
      const document = new CachedDocument(parseQuery(source), source, security);
      callHost(() => configuredParseCache.set(key, document));
      return document;
    };

  const readDocument = onPhase ? (source: string) => measured('parse', () => read(source)) : read;

  function validate(schema: Schema, document: Document, parameters: OperationParameters, hasScalars: boolean) {
    const checked = hasScalars ? checkScalarDocument(schema, document, parameters.documentKey, options.scalars!, security) : undefined;
    if (checked) parameters[preparedScalars] = checked.scalars;
    const issues = checked?.issues ?? (extraRules ? validateAdmission(schema, document, security)
      : CachedDocument.validateStandard(schema, document, security, allowRecipe));
    return issues.length || !extraRules ? issues : validateAdditional(schema, document, security, extraRules);
  }

  function checkDocument(schema: Schema, document: Document, parameters: OperationParameters) {
    if (trusted) return;
    const hasScalars = Boolean(options.scalars?.size);
    return onPhase ? measured('validate', () => validate(schema, document, parameters, hasScalars))
      : validate(schema, document, parameters, hasScalars);
  }

  function registeredDocument(id: string): Document {
    const source = trusted!.sources.get(id);
    if (source === undefined) throw new HTTPRequestError(422, 'Unknown documentId.');
    return readDocument(source);
  }

  const ordinary = useValidatedSelection ? executeValidated<Context> : execute<Context>;
  const inline = incremental ? (request: ExecutionRequest<Context>) => executeIncrementally(request, { inline: true }) : ordinary;
  const streaming = incremental ? (request: ExecutionRequest<Context>) => executeIncrementally(request) : ordinary;
  return { active, schema, incremental, trusted, security, measured, deadlineAt, checkDocument,
    readDocument: trusted ? registeredDocument : readDocument, inline, streaming };
}
