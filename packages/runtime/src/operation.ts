// @ref LLP 0016#decoded-operations
import type { Document, Operation } from '@gqqql/ast';
import { execute, executeIncrementally, type ExecutionRequest } from '@gqqql/execution';
import { executeValidated } from '@gqqql/execution/internal';
import { parse, ParserLimitError } from '@gqqql/query-parser';
import { parseWithFragmentArguments } from '@gqqql/query-parser/internal';
import { importSchema, schemaForUse, schemaProfile, schemaValidationRequired, validateSchema, withoutIncrementalDirectives, type Schema } from '@gqqql/schema/internal';
import { validateAdditional, validateAdmission } from './admission';
import { cacheableDocument, checkScalarDocument, createParseFIFO, openParser, provenDocument, validateStandard } from './document';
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

export function prepareRunner<Context>(options: RunnerOptions<Context>,
  http?: Pick<RunnerOptions<Context>, 'onPhase' | 'validationRules'>) {
  const active = options.validateSchema === false ? importSchema(options.schema) : schemaForUse(options.schema);
  const onPhase = http?.onPhase;
  const profile = schemaProfile(active);
  const incremental = profile?.incrementalDelivery === true;
  const parseQuery = profile?.fragmentArguments ? parseWithFragmentArguments : parse;
  if (options.validateSchema !== false && schemaValidationRequired(active)) {
    const errors = validateSchema(active);
    if (errors.length) throw new TypeError('Invalid GraphQL schema: ' + errors[0].message);
  }
  const schema = withoutIncrementalDirectives(active);
  const security = resolveSecurity(schema, options.security, options.trustedDocuments !== undefined);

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

  const parseOpenSource = openParser(security, profile?.fragmentArguments === true);
  const parseDocument = configuredParseCache === undefined
    ? createParseFIFO(trusted ? parseQuery : parseOpenSource, security)
    : configuredParseCache === false ? (trusted ? parseQuery : parseOpenSource)
    : (source: string) => {
      if (source.length > security.limits.maxSourceCodeUnits) throw new ParserLimitError('maxSourceCodeUnits', source, 0);
      const key = parseCachePrefix + source;
      const candidate = callHost(() => configuredParseCache.get(key));
      if (candidate && provenDocument(candidate, source, security)) return candidate;
      const document = cacheableDocument(parseOpenSource(source), source, security);
      callHost(() => configuredParseCache.set(key, document));
      return document;
    };

  const read = trusted && configuredParseCache ? parseQuery : parseDocument;
  const readDocument = onPhase ? (source: string) => measured('parse', () => read(source)) : read;

  function validate(schema: Schema, document: Document, parameters: OperationParameters, hasScalars: boolean) {
    const checked = hasScalars ? checkScalarDocument(schema, document, parameters.documentKey, options.scalars!, security) : undefined;
    if (checked) parameters[preparedScalars] = checked.scalars;
    const issues = checked?.issues ?? (extraRules ? validateAdmission(schema, document, security)
      : validateStandard(schema, document, security, allowRecipe));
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
