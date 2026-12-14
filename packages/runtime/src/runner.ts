// @ref LLP 0016#shape
import type { Document, Operation } from '@gqqql/ast';
import { formatError, isSyntaxError, type ErrorRecord } from '@gqqql/errors';
import { getOperation, isRequestProblem } from '@gqqql/execution';
import { deadlineError, deadlineExceeded, ExecutionDeadline, inputDeadlineExceeded, operationCost, operationDeadline, subscriptionEventDeadline, subscribeWithEventSchema, type ExecutionIntegrationOptions } from '@gqqql/execution/internal';
import type { ExecutionRequest, GraphQLResult, IncrementalPayload, InitialIncrementalPayload, PromiseOrValue } from '@gqqql/execution';
import { ParserLimitError } from '@gqqql/query-parser';
import type { Schema } from '@gqqql/schema/internal';
import type { ValidationRule } from '@gqqql/validation';
import { inputPlan } from '@gqqql/values/internal';
import { jsonOffers, legacy, modern, negotiateMediaType, type MediaOffer } from './accept';
import { standardValidationHit } from './document';
import { callHost, HostCallbackFailure, prepareRunner, type OperationParameters } from './operation';
import { formatIncremental, type ResultFormatter } from './format';
import { encodeEventStreamReply, encodeMultipartReply } from './encode-incremental';
import { maskResult } from './masking';
import { assertParameters, checkRequestBody, HTTPRequestError, readParameters } from './request';
import { encodeMultipart, httpStatus, mediaType, serialize, type GraphQLMediaType } from './response';
import { prepend, streamBody, subscriptionEvents } from './stream';
import type { RunnerSecurityPolicy } from './security';
import { attachTransport, legacyContentType, modernContentType, isPayloadTooLarge, type Reply, type RunnerRequest } from './transport';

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
  /** @ref LLP 0016#startup-schema-validation */
  readonly validateSchema?: boolean;
  readonly security?: RunnerSecurityPolicy;
}

const sse = 'text/event-stream';
const multipart = 'multipart/mixed';
const boundary = 'gqqql';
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

const okLegacyJSON = { status: 200, headers: headers(legacyContentType) };
const okJSON = { status: 200, headers: headers(modernContentType) };

const fetchReply: Reply<Response> = (status, type, body, signal, allowed) =>
  new Response(typeof body === 'string' ? body : streamBody(body, signal),
    status === 200 && type === modernContentType && allowed === undefined
      ? okJSON : status === 200 && type === legacyContentType && allowed === undefined
      ? okLegacyJSON : { status, headers: headers(type, allowed) });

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

function requestProblem(phase: OperationPhase, cause: unknown): cause is ErrorRecord {
  return (phase === 'request' && cause instanceof HTTPRequestError) ||
    (phase === 'parse' && (isSyntaxError(cause) || cause instanceof ParserLimitError)) ||
    (phase === 'operation' && isRequestProblem(cause));
}

export function createRunner<Context = unknown>(options: RunnerOptions<Context>): FetchHandler & {
  readonly runOperation: (parsedBody: unknown, host: OperationContext<Context>) => Promise<OperationResult>;
} {
  const { context, onPhase, formatResult, validationRules } = options;
  const { active, schema, incremental, trusted, security, measured, deadlineAt, checkDocument, readDocument, inline, streaming } =
    prepareRunner(options, { onPhase, validationRules });
  const offers: readonly MediaOffer<Representation>[] = incremental ? incrementalOffers : ordinaryOffers;
  const deadlines = security.deadlines;
  const enforceInputPolicies = active.fieldPolicies !== undefined || security.limits.maxOperationCost !== Infinity;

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
    const formatted = formatResult!(outcome, host);
    return formatted.errors?.length && security.maskErrors
      ? maskResult(formatted, outcome.phase, outcome.result) : formatted;
  }

  function executionFormatter(operation: Operation, value: Context | undefined, signal: AbortSignal): ResultFormatter {
    const host = { context: value as Context, signal };
    return result => formatOutcome({ phase: 'execution', operation, result }, host);
  }

  function executionRequest(
    schema: Schema, document: Document, parameters: OperationParameters, context: Context | undefined, signal?: AbortSignal,
    deadline?: number | ExecutionDeadline,
  ): ExecutionIntegrationOptions<Context> {
    return {
      schema, document, operationName: parameters.operationName, variables: parameters.variables, context,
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
      [inputPlan]: parameters[inputPlan],
      signal,
      [operationDeadline]: deadline,
      [operationCost]: enforceInputPolicies ? security.limits.maxOperationCost : undefined,
      validate: false,
    };
  }

  async function runOperation(parsedBody: unknown, host: OperationContext<Context>): Promise<OperationResult> {
    let phase: OperationPhase = 'request';
    let operation: Operation | undefined;
    let deadline: ExecutionDeadline | undefined;
    try {
      const parameters: OperationParameters = assertParameters(parsedBody, trusted !== undefined);
      if (trusted?.ready) await trusted.ready;
      phase = trusted ? 'request' : 'parse';
      const document = readDocument(parameters.documentKey);
      phase = 'operation';
      const start = onPhase ? performance.now() : 0;
      operation = getOperation(document, parameters.operationName);
      const selection = onPhase ? performance.now() - start : 0;
      if (operation.operation === 'subscription') {
        return { phase, operation, result: errorResult('Subscriptions require a streaming transport.') };
      }
      phase = 'validation';
      const issues = checkDocument(active, document, parameters);
      if (issues?.length) {
        const result = { errors: issues.map(formatError) };
        return { phase, operation, result: security.maskErrors && !formatResult ? maskResult(result, phase) : result };
      }
      phase = 'input';
      const expires = deadlineAt(operation);
      if (incremental && expires !== undefined) deadline = new ExecutionDeadline(host.signal, expires);
      if (onPhase) callHost(() => onPhase('plan', selection));
      const execution = executionRequest(active, document, parameters, host.context, host.signal, deadline ?? expires);
      const executeStart = onPhase ? performance.now() : 0;
      phase = 'execution';
      const work = inline(execution, issues === standardValidationHit, operation);
      const result = 'then' in work ? await work : work;
      onPhase?.('execute', performance.now() - executeStart);
      if (!result.errors?.length) return { phase, operation, result };
      phase = resultPhase(result);
      return { phase, operation, result: security.maskErrors && !formatResult ? maskResult(result, phase) : result };
    } catch (cause) {
      if (cause instanceof HostCallbackFailure) throw cause.cause;
      if (cause === inputDeadlineExceeded || cause === deadlineExceeded) {
        return { phase: 'input', operation, result: { errors: [deadlineError] } };
      }
      if (requestProblem(phase, cause)) {
        return { phase, operation, result: { errors: [formatError(cause)] } };
      }
      throw cause;
    } finally {
      deadline?.stop();
    }
  }

  async function produceContext(request: RunnerRequest | Request, fetchRequest?: () => Promise<Request>) {
    return context!(fetchRequest ? await fetchRequest() : request as Request);
  }

  function events<Output>(reply: Reply<Output>, signal: AbortSignal, source: AsyncIterator<GraphQLResult>, format?: ResultFormatter) {
    return measured('serialise', () =>
      reply(200, sse + '; charset=utf-8', subscriptionEvents(source, format, security.maskErrors && !formatResult), signal));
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
    const accept = request.headers.get('accept') ?? undefined;
    const choice = negotiateMediaType(accept, offers);
    if (!choice) {
      const message = 'No acceptable GraphQL response media type.';
      return method === 'POST' ? rejectPost(request, reply, security.http.maxBodyBytes, 406, message) : plain(reply, 406, message, signal);
    }
    let selected: Representation = choice;

    function single(raw: GraphQLResult, status = httpStatus(raw), allowed?: string): Output {
      const media = choice === legacy || choice === modern ? choice : mediaType(accept) ?? selected;
      const result = raw.errors?.length && security.maskErrors && !formatResult ? maskResult(raw, phase) : raw;
      return measured('serialise', () => {
        if (media === sse && (status < 300 || status === 400 || status === 422)) {
          return reply(200, sse + '; charset=utf-8', subscriptionEvents(prepend(result)), signal);
        }
        if (media === multipart) {
          return reply(status, multipart + '; boundary="' + boundary + '"',
            encodeMultipart(prepend(result), boundary), signal, allowed);
        }
        if (media === sse) return plain(reply, status, result.errors?.[0]?.message ?? 'Request failed.', signal, allowed);
        const legacyFailure = media === legacy && status >= 400 &&
          !negotiateMediaType(accept, [jsonOffers[0]]);
        return reply(status, (legacyFailure ? modern : media) + '; charset=utf-8', serialize(result), signal, allowed);
      });
    }

    let operation: Operation | undefined;
    let phase: OperationPhase = 'request';
    let deadline: ExecutionDeadline | undefined;
    let streamOwnsDeadline = false;

    try {
      const parameters: OperationParameters = await readParameters(request, trusted !== undefined, security.http.maxBodyBytes);
      if (trusted?.ready) await trusted.ready;
      phase = trusted ? 'request' : 'parse';
      const document = readDocument(parameters.documentKey);
      phase = 'operation';
      const start = onPhase ? performance.now() : 0;
      operation = getOperation(document, parameters.operationName);
      const selection = onPhase ? performance.now() - start : 0;
      if (operation.operation === 'mutation' && method !== 'POST') {
        const result = errorResult('A mutation requires POST.');
        return formatResult
          ? formatHTTP(request, fetchRequest, reply, { phase, operation, result }, formatted => single(formatted, 405, 'POST'))
          : single(result, 405, 'POST');
      }
      const subscription = operation.operation === 'subscription';
      if (subscription) {
        if (method === 'HEAD' || (choice !== sse && !negotiateMediaType(accept, sseOffers))) {
          return plain(reply, 406, 'Subscriptions require Accept: text/event-stream.', signal);
        }
        selected = sse;
      }
      const activeSchema = subscription ? schema : active;
      phase = 'validation';
      const issues = checkDocument(activeSchema, document, parameters);
      if (issues?.length) {
        const result = { errors: issues.map(formatError) };
        if (formatResult) {
          return formatHTTP(request, fetchRequest, reply, { phase, operation, result },
            subscription ? formatted => events(reply, signal, prepend(formatted)) : single);
        }
        return subscription ? events(reply, signal, prepend(result)) : single(result);
      }

      phase = 'input';
      const expires = deadlineAt(operation);
      if (expires !== undefined && (context || incremental)) deadline = new ExecutionDeadline(signal, expires);
      if (onPhase) callHost(() => onPhase('plan', selection));
      const pending = context && produceContext(request, fetchRequest);
      const value = pending && await (deadline ? deadline.wait(pending) : pending);
      const execution = executionRequest(activeSchema, document, parameters, value, signal, deadline ?? expires);
      phase = 'execution';
      const executeStart = onPhase ? performance.now() : 0;
      if (subscription) {
        const result = await subscribeWithEventSchema({ ...execution, [subscriptionEventDeadline]: deadlines.subscriptionEventMs } as ExecutionRequest<Context>, active);
        onPhase?.('execute', performance.now() - executeStart);
        if (!formatResult) return events(reply, signal, 'next' in result ? result : prepend(result));
        if ('next' in result) return events(reply, signal, result, executionFormatter(operation, value, signal));
        return events(reply, signal, prepend(formatOutcome({ phase: resultPhase(result), operation, result }, { context: value as Context, signal })));
      }

      const stream = selected === sse || selected === multipart ? selected : undefined;
      const work = (stream ? streaming : inline)(execution, issues === standardValidationHit, operation);
      const result = 'then' in work ? await work : work;
      onPhase?.('execute', performance.now() - executeStart);
      if (!('next' in result)) {
        if (formatResult) return single(formatOutcome({ phase: resultPhase(result), operation, result }, { context: value as Context, signal }));
        if (!onPhase && (selected === modern || selected === legacy) && Object.hasOwn(result, 'data') && !result.errors?.length) {
          return reply(200, selected === modern ? modernContentType : legacyContentType, serialize(result), signal);
        }
        return single(result);
      }
      const initial = await result.next();
      if (initial.done || !initial.value.hasNext || !('data' in initial.value)) {
        await result.return?.();
        return plain(reply, 500, 'Unable to produce a GraphQL response.', signal);
      }
      let payload = initial.value as InitialIncrementalPayload;
      let subsequent = result;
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
      if (cause === inputDeadlineExceeded || cause === deadlineExceeded) {
        phase = 'input';
        return single({ errors: [deadlineError] }, 408);
      }
      if (requestProblem(phase, cause)) {
        const status = phase === 'parse' ? 400 : phase === 'request' && cause instanceof HTTPRequestError ? cause.status : undefined;
        const result = phase === 'request' ? errorResult(cause.message) : { errors: [formatError(cause)] };
        return formatResult
          ? formatHTTP(request, fetchRequest, reply, { phase, operation, result }, formatted => single(formatted, status))
          : single(result, status);
      }
      return plain(reply, 500, 'Unable to produce a GraphQL response.', signal);
    } finally {
      if (!streamOwnsDeadline) deadline?.stop();
    }
  }

  async function stripHeadBody(response: Response) {
    await response.body?.cancel();
    return new Response(null, { status: response.status, headers: response.headers });
  }

  const handler = attachTransport((request: Request) => {
    const response = handle(request, fetchReply);
    return request.method === 'HEAD' ? response.then(stripHeadBody) : response;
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
