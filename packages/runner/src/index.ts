// @ref LLP 0016#shape
import type { Document, Operation } from '@gqqql/ast';
import { formatError, isSyntaxError, type ErrorRecord } from '@gqqql/errors';
import { deadlineError, deadlineExceeded, execute, executeIncrementally, ExecutionDeadline, getOperation, isRequestProblem, operationDeadline, plan, subscribe } from '@gqqql/execution';
import type { ExecutionRequest, GraphQLResult, IncrementalPayload, InitialIncrementalPayload, PromiseOrValue } from '@gqqql/execution';
import { parse, ParserLimitError, parseWithFragmentArguments } from '@gqqql/query-parser';
import { schemaProfile, validateSchema, withoutIncrementalDirectives, type Schema } from '@gqqql/schema';
import type { ValidationRule } from '@gqqql/validation';
import { validateAdditional, validateAdmission } from './admission';
import { operationCost, subscriptionEventDeadline, timedDelivery } from './deadline';
import { cacheableDocument, checkScalarDocument, createParseFIFO, openParser, provenDocument, recipeOwner, standardValidationHit, validateStandard, type RecipeStamp } from './document';
import { formatIncremental, type ResultFormatter } from './format';
import { encodeEventStreamReply, encodeMultipartReply } from './encode-incremental';
import { maskResult } from './masking';
import { assertParameters, checkRequestBody, HTTPRequestError, readParameters, type RequestParameters } from './request';
import {
  encodeMultipart, httpStatus, mediaType, negotiateMediaType, serialize,
  type GraphQLMediaType, type MediaOffer,
} from './response';
import { prepend, streamBody, subscriptionEvents } from './stream';
import { resolveSecurity, type RunnerSecurityPolicy } from './security';
import { registerTrustedDocuments } from './trusted-documents';
import { attachTransport, isPayloadTooLarge, type Reply, type RunnerRequest } from './transport';

export type RunnerPhase = 'parse' | 'validate' | 'plan' | 'execute' | 'serialise';
export type FetchHandler = (request: Request) => Promise<Response>;
export type { RunnerSecurityPolicy } from './security';
export { markSafeError } from './masking';

type OperationPhase = 'request' | 'parse' | 'operation' | 'validation' | 'input' | 'execution';

interface OperationContext<Context> {
  readonly context: Context;
  readonly signal?: AbortSignal;
}

interface OperationResult {
  readonly phase: OperationPhase;
  readonly operation?: Operation;
  readonly result: GraphQLResult;
}

export interface RunnerOptions<Context = unknown> extends Omit<ExecutionRequest<Context>,
  'document' | 'operationName' | 'variables' | 'validate' | 'signal' | 'context'> {
  readonly context?: (request: Request) => PromiseOrValue<Context>;
  readonly trustedDocuments?: ReadonlyMap<string, string>;
  readonly parseCache?: Map<string, Document> | false;
  readonly onPhase?: (phase: RunnerPhase, durationMs: number) => void;
  readonly validationRules?: readonly ValidationRule[];
  readonly formatResult?: (outcome: OperationResult, host: OperationContext<Context>) => GraphQLResult;
  readonly security?: RunnerSecurityPolicy;
}

const modern = 'application/graphql-response+json';
const legacy = 'application/json';
const sse = 'text/event-stream';
const multipart = 'multipart/mixed';
const boundary = 'gqqql';
const jsonOffers = [
  { mediaType: modern, parameters: { charset: 'utf-8' } },
  { mediaType: legacy, parameters: { charset: 'utf-8' } },
] as const;
const sseOffers = [{ mediaType: sse, parameters: { charset: 'utf-8' }, explicit: true }] as const;
const multipartOffer = { mediaType: multipart, parameters: { boundary }, explicit: true } as const;
const ordinaryOffers = [...jsonOffers, ...sseOffers];
const incrementalOffers = [...ordinaryOffers, multipartOffer];
const allow = 'GET, HEAD, POST';

type Representation = GraphQLMediaType | typeof sse | typeof multipart;

function headers(contentType: string, allowed?: string): HeadersInit {
  const fields: Record<string, string> = { 'Content-Type': contentType, Vary: 'Accept', 'Cache-Control': 'no-store' };
  if (allowed !== undefined) fields.Allow = allowed;
  return fields;
}

const modernContentType = modern + '; charset=utf-8';
const okJSON = { status: 200, headers: headers(modernContentType) };

const fetchReply: Reply<Response> = (status, type, body, signal, allowed) =>
  new Response(typeof body === 'string' ? body : streamBody(body, signal),
    status === 200 && type === modernContentType && allowed === undefined
      ? okJSON : { status, headers: headers(type, allowed) });

function plain<Output>(reply: Reply<Output>, status: number, message: string, signal: AbortSignal, allowed?: string): Output {
  return reply(status, 'text/plain; charset=utf-8', message, signal, allowed);
}

async function rejectPost<Output>(
  request: RunnerRequest | Request, reply: Reply<Output>, maxBytes: number, status: number, message: string,
): Promise<Output> {
  try {
    await checkRequestBody(request, maxBytes);
  } catch (cause) {
    if (isPayloadTooLarge(cause)) return plain(reply, 413, 'The request body is too large.', request.signal);
    return plain(reply, 400, 'Unable to read the request body.', request.signal);
  }
  return plain(reply, status, message, request.signal);
}

function errorResult(message: string): GraphQLResult {
  return { errors: [{ message }] };
}

function requestTargetBytes(request: RunnerRequest | Request): number {
  if ('targetBytes' in request && request.targetBytes !== undefined) return request.targetBytes;
  const href = typeof request.url === 'string' ? request.url : request.url.href;
  const start = href.startsWith('https://') ? href.indexOf('/', 8) :
    href.startsWith('http://') ? href.indexOf('/', 7) : -1;
  if (start < 0) {
    const url = new URL(href);
    return new TextEncoder().encode(url.pathname + url.search).byteLength;
  }
  const fragment = href.indexOf('#', start);
  return (fragment < 0 ? href.length : fragment) - start;
}

class HostCallbackFailure {
  constructor(readonly cause: unknown) {}
}

function callHost<T>(call: () => T): T {
  try {
    return call();
  } catch (cause) {
    throw new HostCallbackFailure(cause);
  }
}

const recipeExecutor = Symbol.for('gqqql.execution.withOperationRecipe');
const executeValidated = (execute as typeof execute & {
  [recipeExecutor]<Context>(request: ExecutionRequest<Context>, owner: RecipeStamp | undefined, operation: Operation): ReturnType<typeof execute>;
})[recipeExecutor];

export function createRunner<Context = unknown>(options: RunnerOptions<Context>): FetchHandler & {
  readonly runOperation: (parsedBody: unknown, host: OperationContext<Context>) => Promise<OperationResult>;
} {
  const { schema: active, context, onPhase, formatResult, validationRules } = options;
  const profile = schemaProfile(active);
  const incremental = profile?.incrementalDelivery === true;
  const parseQuery = profile?.fragmentArguments ? parseWithFragmentArguments : parse;
  const schema = withoutIncrementalDirectives(active);
  const errors = validateSchema(schema);
  if (errors.length) throw new TypeError('Invalid GraphQL schema: ' + errors[0].message);
  const security = resolveSecurity(schema, options.security, options.trustedDocuments !== undefined);

  const extraRules = validationRules?.length ? { rules: [...validationRules] } : undefined;
  const trusted = options.trustedDocuments === undefined ? undefined :
    registerTrustedDocuments(options.trustedDocuments, schema, active, incremental, parseQuery, extraRules, options.scalars,
      security.introspection.mode === 'deny');
  const configuredParseCache = options.parseCache;
  const useValidatedSelection = !trusted && !extraRules && !options.scalars;
  const allowRecipe = configuredParseCache === undefined && !incremental && useValidatedSelection;
  const parseCachePrefix = ((profile?.fragmentArguments ? 1 : 0) |
    (profile?.oneOf !== false ? 2 : 0) | (incremental ? 4 : 0)) + ':';
  const offers: readonly MediaOffer<Representation>[] = incremental ? incrementalOffers : ordinaryOffers;
  const deadlines = security.deadlines;
  const { queryMs, mutationMs } = deadlines;
  const decodedSchema = incremental ? active : schema;
  const enforceInputPolicies = active.fieldPolicies !== undefined || security.limits.maxOperationCost !== Infinity;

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

  function cacheDocument(source: string, key: string, cache: Map<string, Document>): Document {
    const document = cacheableDocument(parseOpenSource(source), source, security);
    callHost(() => cache.set(key, document));
    return document;
  }

  const parseOpenSource = openParser(security, profile?.fragmentArguments === true);
  const parseDocument = configuredParseCache === undefined
    ? createParseFIFO(trusted ? parseQuery : parseOpenSource, security)
    : configuredParseCache === false ? (trusted ? parseQuery : parseOpenSource)
    : (source: string) => {
      if (source.length > security.limits.maxSourceCodeUnits) throw new ParserLimitError('maxSourceCodeUnits', source, 0);
      const key = parseCachePrefix + source;
      const candidate = callHost(() => configuredParseCache.get(key));
      return candidate && provenDocument(candidate, source, security)
        ? candidate : cacheDocument(source, key, configuredParseCache);
    };

  const readDocument = onPhase ? (source: string) => measured('parse', () => parseDocument(source)) : parseDocument;

  const validateDocument = extraRules
    ? (activeSchema: Schema, document: Document) => {
      const issues = validateAdmission(activeSchema, document, security);
      if (issues.length) return issues;
      return validateAdditional(activeSchema, document, security, extraRules);
    }
    : (schema: Schema, document: Document, recipes: boolean) => validateStandard(schema, document, security, recipes);
  const checkDocument = onPhase
    ? (schema: Schema, document: Document, recipes: boolean) => measured('validate', () => validateDocument(schema, document, recipes))
    : validateDocument;

  function checkWithScalars(activeSchema: Schema, document: Document, source: string) {
    return measured('validate', () => {
      const result = checkScalarDocument(activeSchema, document, source, options.scalars!, security);
      if (!result.issues.length && extraRules) result.issues = validateAdditional(activeSchema, document, security, extraRules);
      return result;
    });
  }

  async function formatHTTP<Output>(
    request: RunnerRequest | Request, fetchRequest: (() => Promise<Request>) | undefined, reply: Reply<Output>,
    outcome: OperationResult, send: (result: GraphQLResult) => Output,
  ): Promise<Output> {
    const { signal } = request;
    try {
      const value = context && await context(fetchRequest ? await fetchRequest() : request as Request);
      return send(formatOutcome(outcome, { context: value as Context, signal }));
    } catch {
      return plain(reply, 500, 'Unable to produce a GraphQL response.', signal);
    }
  }

  function formatOutcome(outcome: OperationResult, host: OperationContext<Context>): GraphQLResult {
    const errors = security.maskErrors ? outcome.result.errors?.slice() : undefined;
    const formatted = formatResult!(outcome, host);
    return formatted.errors?.length && security.maskErrors
      ? maskResult(formatted, outcome.phase, { errors: errors ?? [] }) : formatted;
  }

  function executionFormatter(operation: Operation, value: Context | undefined, signal: AbortSignal): ResultFormatter {
    const host = { context: value as Context, signal };
    return result => formatOutcome({ phase: 'execution', operation, result }, host);
  }

  function registeredDocument(id: string): Document {
    const source = trusted!.sources.get(id);
    if (source === undefined) throw new HTTPRequestError(422, 'Unknown documentId.');
    return configuredParseCache
      ? measured('parse', () => parseQuery(source))
      : readDocument(source);
  }

  function executionRequest(
    schema: Schema, document: Document, parameters: RequestParameters, context: Context | undefined, signal?: AbortSignal,
    scalars = options.scalars, deadline?: number | ExecutionDeadline, useIncremental = false,
  ): ExecutionRequest<Context> & { [operationDeadline]?: number | ExecutionDeadline } {
    const request: ExecutionRequest<Context> & { [operationDeadline]?: number | ExecutionDeadline; [operationCost]?: number } = {
      schema, document, operationName: parameters.operationName, variables: parameters.variables, context,
      root: options.root,
      resolvers: options.resolvers,
      plainResolvers: options.plainResolvers,
      batchResolvers: options.batchResolvers,
      abstractResolvers: options.abstractResolvers,
      subscribeResolvers: options.subscribeResolvers,
      fallbackResolver: options.fallbackResolver,
      fallbackSubscribeResolver: options.fallbackSubscribeResolver,
      scalars,
      signal: useIncremental && typeof deadline === 'object' ? deadline.signal : signal,
      [operationDeadline]: useIncremental ? undefined : deadline,
      validate: false,
    };
    if (enforceInputPolicies) request[operationCost] = security.limits.maxOperationCost;
    return request;
  }

  const executeDecoded = incremental
    ? (execution: ExecutionRequest<Context>) => executeIncrementally(execution, { inline: true })
    : execute;
  async function runOperation(parsedBody: unknown, host: OperationContext<Context>): Promise<OperationResult> {
    let phase: OperationPhase = 'request';
    let operation: Operation | undefined;
    let deadline: ExecutionDeadline | undefined;
    try {
      const parameters = assertParameters(parsedBody, trusted !== undefined);
      let document: Document;
      if (trusted) {
        if (trusted.ready) await trusted.ready;
        document = registeredDocument(parameters.documentKey);
      } else {
        phase = 'parse';
        document = readDocument(parameters.documentKey);
      }
      phase = 'operation';
      operation = getOperation(document, parameters.operationName);
      if (operation.operation === 'subscription') {
        return { phase, operation, result: errorResult('Subscriptions require a streaming transport.') };
      }
      phase = 'validation';
      const checked = !trusted && options.scalars?.size ? checkWithScalars(decodedSchema, document, parameters.documentKey) : undefined;
      const issues = trusted ? undefined : checked?.issues ?? checkDocument(decodedSchema, document, allowRecipe);
      if (issues?.length) {
        const result = { errors: issues.map(formatError) };
        return { phase, operation, result: security.maskErrors && !formatResult ? maskResult(result, phase) : result };
      }
      phase = 'input';
      const duration = operation.operation === 'query' ? queryMs : mutationMs;
      const clock = duration === Infinity ? undefined : performance;
      const expires = clock && clock.now() + duration;
      if (incremental && expires !== undefined) deadline = new ExecutionDeadline(host.signal, expires);
      if (onPhase) measured('plan', () => plan(decodedSchema, document, parameters.operationName));
      const execution = executionRequest(decodedSchema, document, parameters, host.context, host.signal, checked?.scalars,
        deadline ?? expires, incremental);
      const executeStart = onPhase ? performance.now() : 0;
      phase = 'execution';
      const work = !incremental && useValidatedSelection
        ? executeValidated(execution, issues === standardValidationHit ? recipeOwner(document) : undefined, operation)
        : executeDecoded(execution);
      let result: GraphQLResult;
      if ('then' in work) {
        const activeDeadline = execution[operationDeadline];
        if (expires !== undefined) deadline ??=
          typeof activeDeadline === 'object' ? activeDeadline : new ExecutionDeadline(host.signal, expires);
        result = await (deadline ? deadline.wait(work) : work);
      } else {
        if (expires !== undefined && clock!.now() >= expires) throw deadlineExceeded;
        result = work;
      }
      onPhase?.('execute', performance.now() - executeStart);
      if (!result.errors?.length) return { phase, operation, result };
      phase = resultPhase(result);
      return { phase, operation, result: security.maskErrors && !formatResult ? maskResult(result, phase) : result };
    } catch (cause) {
      if (cause instanceof HostCallbackFailure) throw cause.cause;
      if (cause === deadlineExceeded) {
        return { phase, operation, result: phase === 'execution'
          ? { data: null, errors: [deadlineError] } : { errors: [deadlineError] } };
      }
      if ((phase === 'request' && cause instanceof HTTPRequestError) ||
          (phase === 'parse' && (isSyntaxError(cause) || cause instanceof ParserLimitError)) ||
          (phase === 'operation' && isRequestProblem(cause))) {
        return { phase, operation, result: { errors: [formatError(cause)] } };
      }
      throw cause;
    } finally {
      deadline?.stop();
    }
  }

  async function handle<Output>(
    request: RunnerRequest | Request, reply: Reply<Output>, fetchRequest?: () => Promise<Request>,
  ): Promise<Output> {
    const { method, signal } = request;
    if (method !== 'POST' && !('readBody' in request)) {
      try {
        const checked = checkRequestBody(request, security.http.maxBodyBytes);
        if (checked) await checked;
      } catch (cause) {
        if (isPayloadTooLarge(cause)) return plain(reply, 413, 'The request body is too large.', signal);
        return plain(reply, 400, 'Unable to read the request body.', signal);
      }
    }
    if (method !== 'GET' && method !== 'HEAD' && method !== 'POST') return plain(reply, 405, 'Method not allowed.', signal, allow);
    if (security.http.maxRequestTargetBytes !== Infinity && requestTargetBytes(request) > security.http.maxRequestTargetBytes) {
      const message = 'The request target is too large.';
      return method === 'POST' ? rejectPost(request, reply, security.http.maxBodyBytes, 414, message) : plain(reply, 414, message, signal);
    }
    if (method !== 'POST' && !request.headers.get(security.http.preflightHeader)?.trim()) {
      return plain(reply, 400, 'The GraphQL preflight header is required.', signal);
    }
    const accept = request.headers.get('Accept') ?? undefined;
    const choice = accept === legacy ? legacy
      : accept === modern || accept === undefined ? modern : negotiateMediaType(accept, offers);
    if (!choice) {
      const message = 'No acceptable GraphQL response media type.';
      return method === 'POST' ? rejectPost(request, reply, security.http.maxBodyBytes, 406, message) : plain(reply, 406, message, signal);
    }
    let selected: Representation = choice;
    const json = selected === legacy || selected === modern ? selected : mediaType(accept);

    function single(raw: GraphQLResult, status = httpStatus(raw), allowed?: string): Output {
      const result = raw.errors?.length && security.maskErrors && !formatResult ? maskResult(raw, phase) : raw;
      return measured('serialise', () => {
        const media = json ?? selected;
        if (media === sse && (status < 300 || status === 400 || status === 422)) {
          return reply(200, sse + '; charset=utf-8', subscriptionEvents(prepend(result)), signal);
        }
        if (media === multipart) {
          return reply(status, multipart + '; boundary="' + boundary + '"',
            encodeMultipart(prepend(result), boundary), signal, allowed);
        }
        if (media === sse) return plain(reply, status, result.errors?.[0]?.message ?? 'Request failed.', signal, allowed);
        const legacyFailure = media === legacy && status >= 400 &&
          (accept === legacy || !negotiateMediaType(accept, [jsonOffers[0]]));
        return reply(status, (legacyFailure ? modern : media) + '; charset=utf-8', serialize(result), signal, allowed);
      });
    }

    let operation: Operation | undefined;
    let phase: OperationPhase = 'request';
    let deadline: ExecutionDeadline | undefined;
    let streamOwnsDeadline = false;

    try {
      const parameters = await readParameters(request, trusted !== undefined, security.http.maxBodyBytes);
      let document: Document;
      if (trusted) {
        if (trusted.ready) await trusted.ready;
        document = registeredDocument(parameters.documentKey);
      } else {
        phase = 'parse';
        document = readDocument(parameters.documentKey);
      }
      phase = 'operation';
      operation = getOperation(document, parameters.operationName);
      if (operation.operation === 'mutation' && method !== 'POST') {
        const result = errorResult('A mutation requires POST.');
        return formatResult
          ? formatHTTP(request, fetchRequest, reply, { phase, operation, result }, formatted => single(formatted, 405, 'POST'))
          : single(result, 405, 'POST');
      }
      const subscription = operation.operation === 'subscription';
      if (subscription) {
        if (method === 'HEAD' || !negotiateMediaType(accept, sseOffers)) {
          return plain(reply, 406, 'Subscriptions require Accept: text/event-stream.', signal);
        }
        selected = sse;
      }
      const useIncremental = incremental && !subscription;
      const activeSchema = useIncremental ? active : schema;
      phase = 'validation';
      const checked = !trusted && options.scalars?.size ? checkWithScalars(activeSchema, document, parameters.documentKey) : undefined;
      const issues = trusted ? undefined : checked?.issues ?? checkDocument(activeSchema, document, allowRecipe);
      const events = (source: AsyncIterator<GraphQLResult>, format?: ResultFormatter) => measured('serialise', () =>
        reply(200, sse + '; charset=utf-8', subscriptionEvents(source, format, security.maskErrors && !formatResult), signal));
      if (issues?.length) {
        const result = { errors: issues.map(formatError) };
        if (formatResult) {
          return formatHTTP(request, fetchRequest, reply, { phase, operation, result },
            subscription ? formatted => events(prepend(formatted)) : single);
        }
        return subscription ? events(prepend(result)) : single(result);
      }

      phase = 'input';
      const expires = deadlineAt(operation);
      if (expires !== undefined && (context || useIncremental)) deadline = new ExecutionDeadline(signal, expires);
      if (onPhase) measured('plan', () => plan(activeSchema, document, parameters.operationName));
      const produceContext = async () => context!(fetchRequest ? await fetchRequest() : request as Request);
      const value = context && await (deadline ? deadline.wait(produceContext()) : produceContext());
      const execution = executionRequest(activeSchema, document, parameters, value, signal, checked?.scalars, deadline ?? expires, useIncremental);
      phase = 'execution';
      const executeStart = onPhase ? performance.now() : 0;
      if (subscription) {
        const result = await subscribe({ ...execution, [subscriptionEventDeadline]: deadlines.subscriptionEventMs } as ExecutionRequest<Context>);
        onPhase?.('execute', performance.now() - executeStart);
        if (!formatResult) return events('next' in result ? result : prepend(result));
        if ('next' in result) return events(result, executionFormatter(operation, value, signal));
        return events(prepend(formatOutcome({ phase: resultPhase(result), operation, result }, { context: value as Context, signal })));
      }

      const stream = selected === sse || selected === multipart ? selected : undefined;
      const work = useIncremental ? executeIncrementally(execution, { inline: !stream })
        : useValidatedSelection
          ? executeValidated(execution, issues === standardValidationHit ? recipeOwner(document) : undefined, operation)
          : execute(execution);
      let result: GraphQLResult | AsyncIterableIterator<IncrementalPayload>;
      if ('then' in work) {
        const activeDeadline = execution[operationDeadline];
        if (expires !== undefined) deadline ??=
          typeof activeDeadline === 'object' ? activeDeadline : new ExecutionDeadline(signal, expires);
        result = await (deadline ? deadline.wait(work) : work);
      } else if (deadline) {
        result = await deadline.wait(work);
      } else {
        if (expires !== undefined && performance.now() >= expires) throw deadlineExceeded;
        result = work;
      }
      onPhase?.('execute', performance.now() - executeStart);
      if (!('next' in result)) {
        if (formatResult) return single(formatOutcome({ phase: resultPhase(result), operation, result }, { context: value as Context, signal }));
        if (!onPhase && selected === modern && Object.hasOwn(result, 'data') && !result.errors?.length) {
          return reply(200, modernContentType, serialize(result), signal);
        }
        return single(result);
      }
      const firstPayload = result.next();
      const initial = await (deadline ? deadline.wait(firstPayload) : firstPayload);
      if (initial.done || !initial.value.hasNext || !('data' in initial.value)) {
        await result.return?.();
        return plain(reply, 500, 'Unable to produce a GraphQL response.', signal);
      }
      let payload = initial.value as InitialIncrementalPayload;
      let subsequent = deadline ? timedDelivery(result, deadline, payload) : result;
      if (formatResult) {
        const format = executionFormatter(operation, value, signal);
        const { pending, hasNext, ...initialResult } = payload;
        let formatted: GraphQLResult;
        try {
          formatted = format(initialResult);
        } catch (cause) {
          await result.return?.();
          throw cause;
        }
        if (!Object.hasOwn(formatted, 'data')) {
          await result.return?.();
          return single(formatted);
        }
        payload = { ...formatted, pending, hasNext };
        subsequent = formatIncremental(subsequent, format);
      }
      const payloads = prepend<IncrementalPayload>(payload, subsequent);
      const mask = security.maskErrors && !formatResult;
      const chunks = stream === multipart ? encodeMultipartReply(payloads, boundary, mask) : encodeEventStreamReply(payloads, mask);
      const serialiseStart = onPhase ? performance.now() : 0;
      let first: IteratorResult<Uint8Array<ArrayBuffer>>;
      try {
        first = await chunks.next();
      } catch (error) {
        await chunks.return?.();
        throw error;
      }
      if (first.done) return plain(reply, 500, 'Unable to produce a GraphQL response.', signal);
      const response = reply(httpStatus(payload),
        stream === multipart ? multipart + '; boundary="' + boundary + '"' : sse + '; charset=utf-8',
        prepend(first.value, chunks), signal);
      streamOwnsDeadline = deadline !== undefined;
      onPhase?.('serialise', performance.now() - serialiseStart);
      return response;
    } catch (cause) {
      if (phase === 'request' && isPayloadTooLarge(cause)) return plain(reply, 413, 'The request body is too large.', signal);
      if (cause === deadlineExceeded) {
        const result: GraphQLResult = phase === 'execution'
          ? { data: null, errors: [deadlineError] } : { errors: [deadlineError] };
        return single(result, phase === 'execution' ? 294 : 408);
      }
      if (phase === 'request' && cause instanceof HTTPRequestError) {
        const result = errorResult(cause.message);
        return formatResult
          ? formatHTTP(request, fetchRequest, reply, { phase, operation, result }, formatted => single(formatted, cause.status))
          : single(result, cause.status);
      }
      if (phase === 'parse' && (isSyntaxError(cause) || cause instanceof ParserLimitError)) {
        const result = { errors: [formatError(cause)] };
        return formatResult
          ? formatHTTP(request, fetchRequest, reply, { phase, operation, result }, formatted => single(formatted, 400))
          : single(result, 400);
      }
      if (phase === 'operation' && isRequestProblem(cause)) {
        const result = { errors: [formatError(cause)] };
        return formatResult ? formatHTTP(request, fetchRequest, reply, { phase, operation, result }, single) : single(result);
      }
      return plain(reply, 500, 'Unable to produce a GraphQL response.', signal);
    } finally {
      if (!streamOwnsDeadline) deadline?.stop();
    }
  }

  const handler = attachTransport(async (request: Request) => {
    const response = await handle(request, fetchReply);
    if (request.method !== 'HEAD') return response;
    await response.body?.cancel();
    return new Response(null, { status: response.status, headers: response.headers });
  }, handle, security.http.maxBodyBytes);
  return Object.assign(handler, {
    runOperation: formatResult
      ? async (parsedBody: unknown, host: OperationContext<Context>) => {
        const outcome = await runOperation(parsedBody, host);
        return { ...outcome, result: formatOutcome(outcome, host) };
      }
      : runOperation,
  });
}

function resultPhase(result: GraphQLResult): 'input' | 'execution' {
  return Object.hasOwn(result, 'data') ? 'execution' : 'input';
}
