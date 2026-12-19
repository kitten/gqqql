// @ref LLP 0016#shape
import { Kind, type Operation } from '@gqqql/ast';
import { formatError, isSyntaxError, type ErrorRecord } from '@gqqql/errors';
import { getOperation, isRequestProblem } from '@gqqql/execution';
import {
  deadlineError,
  deadlineExceeded,
  ExecutionDeadline,
  inputDeadlineExceeded,
  subscribeWithEventSchema,
} from '@gqqql/execution/internal';
import type {
  ExecutionResult,
  GraphQLResult,
  IncrementalPayload,
  InitialIncrementalPayload,
  PromiseOrValue,
} from '@gqqql/execution';
import { ParserLimitError } from '@gqqql/query-parser';
import {
  jsonOffers,
  legacy,
  modern,
  parseAccept,
  selectMediaType,
  type MediaOffer,
} from './accept';
import {
  callHost,
  UnknownDocument,
  HostCallbackFailure,
  prepareRunner,
  type OperationParameters,
} from './operation';
import {
  BatchRequestError,
  admitBatch,
  resolveBatching,
  runBatch,
  type Batching,
} from './batching';
import type { RunnerSettings } from './options';
import {
  errorFormatter,
  formatIncremental,
  type ErrorFormatter,
  type ResultFormatter,
} from './format';
import { encodeFrames } from './encode-incremental';
import { maskResult } from './masking';
import { assertParameters, ParameterError } from './parameters';
import { checkRequestBody, HTTPRequestError, readParameters } from './request';
import { encodeMultipart, httpStatus, serialize, type GraphQLMediaType } from './response';
import { prepend, streamBody, subscriptionEvents } from './stream';
import {
  attachTransport,
  legacyContentType,
  modernContentType,
  isPayloadTooLarge,
  type Reply,
  type RunnerRequest,
} from './transport';

/** A stage timed by the runner's `onPhase` callback. */
export type RunnerPhase = 'parse' | 'validate' | 'plan' | 'execute' | 'serialize';
/** Handles a Fetch request and returns a promise for its response. */
export type FetchHandler = (request: Request) => Promise<Response>;
export type {
  CoordinateOverrides,
  Deadlines,
  DepthLimits,
  DepthPolicy,
  HTTPPolicy,
  IntrospectionMode,
  IntrospectionPolicy,
  Limits,
  RunnerSecurityPolicy,
} from './security';
export { markSafeError } from './masking';

/** The processing stage that produced a decoded operation's result. */
export type OperationPhase =
  | 'request'
  | 'parse'
  | 'operation'
  | 'validation'
  | 'input'
  | 'execution';

type ContextOption<Context, Value> = undefined extends Context
  ? { readonly context?: Value }
  : { readonly context: Value };

/** Host context and optional cancellation signal for a decoded operation. */
export type OperationContext<Context = unknown> = ContextOption<Context, Context> & {
  readonly signal?: AbortSignal;
};

type ParsedBody = (
  | { readonly query: string; readonly documentId?: never }
  | { readonly documentId: string; readonly query?: never }
) & {
  readonly operationName?: string | null;
  readonly variables?: Readonly<Record<string, unknown>> | null;
  readonly extensions?: Readonly<Record<string, unknown>> | null;
};

/** A Fetch handler with `ready` for startup checks and `runOperation` for decoded requests. */
export type Runner<Context = unknown> = FetchHandler & {
  readonly ready: Promise<void>;
  readonly runOperation: (
    parsedBody: ParsedBody,
    host: OperationContext<Context>,
  ) => Promise<OperationResult>;
};

/** The GraphQL result, processing stage and selected operation when available. */
export interface OperationResult {
  readonly phase: OperationPhase;
  readonly operation?: Operation;
  readonly result: GraphQLResult;
}

interface HTTPSettings<Context> extends RunnerSettings<Context> {
  // @ref LLP 0016#http-batching
  readonly batching?: Batching;
  // @ref LLP 0016#decoded-operations
  readonly formatError?: ErrorFormatter<Context>;
  readonly formatResult?: (
    outcome: OperationResult,
    host: OperationContext<Context | undefined>,
  ) => GraphQLResult;
}

/** Schema, execution settings and request handling options for a runner. */
export type RunnerOptions<Context = unknown> = HTTPSettings<Context> &
  ContextOption<Context, (request: Request, batchIndex?: number) => PromiseOrValue<Context>>;

const sse = 'text/event-stream';
const multipart = 'multipart/mixed';
const boundary = 'gqqql';
const modernOffers = [jsonOffers[0]];
const legacyOffers = [jsonOffers[1]];
const sseOffers = [{ mediaType: sse, parameters: { charset: 'utf-8' }, explicit: true }] as const;
const multipartOffer = { mediaType: multipart, parameters: { boundary }, explicit: true } as const;
const ordinaryOffers = [...jsonOffers, ...sseOffers];
const incrementalOffers = [...ordinaryOffers, multipartOffer];
const allow = 'GET, HEAD, POST';

type Representation = GraphQLMediaType | typeof sse | typeof multipart;

function headers(contentType: string, allowed?: string): HeadersInit {
  const fields: Record<string, string> = {
    'Content-Type': contentType,
    Vary: 'Accept',
    'Cache-Control': 'no-store',
  };
  if (allowed !== undefined) fields.Allow = allowed;
  return fields;
}

const okLegacyJSON = { status: 200, headers: headers(legacyContentType) };
const okJSON = { status: 200, headers: headers(modernContentType) };

const fetchReply: Reply<Response> = (status, type, body, signal, allowed) =>
  new Response(
    typeof body === 'string' ? body : streamBody(body, signal!),
    status === 200 && type === modernContentType && allowed === undefined
      ? okJSON
      : status === 200 && type === legacyContentType && allowed === undefined
        ? okLegacyJSON
        : { status, headers: headers(type, allowed) },
  );

function plain<Output>(
  reply: Reply<Output>,
  status: number,
  message: string,
  allowed?: string,
): Output {
  return reply(status, 'text/plain; charset=utf-8', message, undefined, allowed);
}

async function rejectPost<Output>(
  request: RunnerRequest | Request,
  reply: Reply<Output>,
  maxBytes: number,
  status: number,
  message: string,
  host?: unknown,
): Promise<Output> {
  try {
    await checkRequestBody(request, maxBytes, host);
  } catch (cause) {
    if (isPayloadTooLarge(cause)) {
      return plain(reply, 413, 'The request body is too large.');
    }
    return plain(reply, 400, 'Unable to read the request body.');
  }
  return plain(reply, status, message);
}

function isPlainLeafQuery(operation: Operation): boolean {
  if (operation.operation !== 'query') return false;
  const selections = operation.selectionSet.selections;
  if (selections.length !== 1) return false;
  const first = selections[0];
  return first.kind === Kind.Field && first.selectionSet === null && first.arguments.length === 0;
}

function errorResult(message: string): GraphQLResult {
  return { errors: [{ message }] };
}

function requestTargetBytes(request: RunnerRequest | Request): number | undefined {
  if ('targetBytes' in request && request.targetBytes !== undefined) return request.targetBytes;

  const href = typeof request.url === 'string' ? request.url : request.url.href;
  const start = href.startsWith('https://')
    ? href.indexOf('/', 8)
    : href.startsWith('http://')
      ? href.indexOf('/', 7)
      : -1;
  if (start < 0) {
    const url = URL.parse(href);
    if (!url) return;
    return new TextEncoder().encode(url.pathname + url.search).byteLength;
  }
  const fragment = href.indexOf('#', start);
  return (fragment < 0 ? href.length : fragment) - start;
}

function requestProblem(phase: OperationPhase, cause: unknown): cause is ErrorRecord {
  return (
    (phase === 'request' &&
      (cause instanceof ParameterError ||
        cause instanceof HTTPRequestError ||
        cause instanceof UnknownDocument)) ||
    (phase === 'parse' && (isSyntaxError(cause) || cause instanceof ParserLimitError)) ||
    (phase === 'operation' && isRequestProblem(cause))
  );
}

/** Creates a runner for Fetch requests and decoded GraphQL operations. */
export function createRunner<Context = unknown>(options: RunnerOptions<Context>): Runner<Context> {
  const { context, onPhase, formatError: formatOne, formatResult: formatWhole } = options;
  if (formatOne && formatWhole) {
    throw new TypeError('Configure only one of formatError and formatResult.');
  }

  const batching = options.batching === undefined ? undefined : resolveBatching(options.batching);
  const {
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
    streaming,
  } = prepareRunner<Context>(options, !!(formatOne || formatWhole));
  const formatResult = formatOne
    ? errorFormatter<Context>(formatOne, security.maskErrors)
    : formatWhole;
  const offers: readonly MediaOffer<Representation>[] = incremental
    ? incrementalOffers
    : ordinaryOffers;
  const preflightHeader = security.http.preflightHeader.toLowerCase();

  async function formatHTTP<Output>(
    request: RunnerRequest | Request,
    fetchRequest: (() => Promise<Request>) | undefined,
    reply: Reply<Output>,
    outcome: OperationResult,
    send: (result: GraphQLResult) => Output,
  ): Promise<Output> {
    const { signal } = request;
    try {
      let value: Context | undefined;
      if (context) {
        const input = fetchRequest ? await fetchRequest() : (request as Request);
        try {
          value = await context(input);
        } catch (cause) {
          return send(contextFailure(cause, outcome.operation, signal));
        }
      }
      return send(formatOutcome(outcome, { context: value, signal }));
    } catch {
      return plain(reply, 500, 'Unable to produce a GraphQL response.');
    }
  }

  function contextError(cause: unknown, signal: AbortSignal): GraphQLResult {
    if (
      cause instanceof HostCallbackFailure ||
      cause === deadlineExceeded ||
      (signal.aborted && signal.reason === cause)
    ) {
      throw cause;
    }
    const message = cause instanceof Error ? cause.message : 'Request context creation failed.';
    return { errors: [formatError({ message, cause })] };
  }

  function contextFailure(
    cause: unknown,
    operation: Operation | undefined,
    signal: AbortSignal,
  ): GraphQLResult {
    const result = contextError(cause, signal);
    return formatResult
      ? formatOutcome({ phase: 'request', operation, result }, { signal })
      : result;
  }

  function formatOutcome(
    outcome: OperationResult,
    host: OperationContext<Context | undefined>,
  ): GraphQLResult {
    const formatted = formatResult!(outcome, host);
    return formatted.errors?.length && security.maskErrors
      ? maskResult(formatted, outcome.phase, outcome.result)
      : formatted;
  }

  function executionFormatter(
    operation: Operation,
    value: Context | undefined,
    signal: AbortSignal,
  ): ResultFormatter {
    const host = { context: value, signal };
    return result => formatOutcome({ phase: 'execution', operation, result }, host);
  }

  interface BatchMember {
    readonly parameters: OperationParameters;
    readonly request: Request | RunnerRequest;
    readonly index: number;
    readonly host: { readonly signal: AbortSignal; context?: Context };
    deadline?: ExecutionDeadline;
    contextStarted: boolean;
  }

  async function runInline(
    parsedBody: unknown,
    host: OperationContext<Context | undefined>,
    member?: BatchMember,
  ): Promise<OperationResult> {
    let phase: OperationPhase = 'request';
    let operation: Operation | undefined;
    try {
      const parameters: OperationParameters =
        member?.parameters ?? assertParameters(parsedBody, trusted !== undefined);
      if (trusted?.ready) await trusted.ready;
      phase = trusted ? 'request' : 'parse';
      const document = readDocument(parameters.documentKey);
      phase = 'operation';
      const start = onPhase ? performance.now() : 0;
      operation = getOperation(document, parameters.operationName);
      const selection = onPhase ? performance.now() - start : 0;
      if (operation.operation === 'subscription') {
        return {
          phase,
          operation,
          result: errorResult('Subscriptions require a streaming transport.'),
        };
      }
      phase = 'validation';
      const issues = checkDocument(active, document, parameters);
      if (issues?.length) {
        const result = { errors: issues.map(formatError) };
        return {
          phase,
          operation,
          result: security.maskErrors && !formatResult ? maskResult(result, phase) : result,
        };
      }
      phase = 'input';
      const expires = deadlineAt(operation);
      if (onPhase) callHost(() => onPhase('plan', selection));
      notifyOperation?.(operation);
      if (member && context) {
        const failure = await prepareBatchContext(member, expires);
        if (failure) return { phase: 'request', operation, result: failure };
      }
      const execution = executionRequest(
        active,
        document,
        parameters,
        host.context,
        host.signal,
        member?.deadline ?? expires,
      );
      const executeStart = onPhase ? performance.now() : 0;
      phase = 'execution';
      const work = inline(execution, canReuse(document, parameters, issues), operation);
      const result = 'then' in work ? await work : work;
      onPhase?.('execute', performance.now() - executeStart);
      if (!result.errors?.length) return { phase, operation, result };
      phase = resultPhase(result);
      return {
        phase,
        operation,
        result: security.maskErrors && !formatResult ? maskResult(result, phase) : result,
      };
    } catch (cause) {
      if (cause instanceof HostCallbackFailure) throw cause.cause;
      if (cause === inputDeadlineExceeded || cause === deadlineExceeded) {
        return { phase: 'input', operation, result: { errors: [deadlineError] } };
      }
      if (requestProblem(phase, cause)) {
        return { phase, operation, result: { errors: [formatError(cause)] } };
      }
      throw cause;
    }
  }

  async function handleBatch<Output>(
    values: unknown[],
    limits: Required<Batching>,
    request: RunnerRequest | Request,
    reply: Reply<Output>,
    fetchRequest?: () => Promise<Request>,
  ): Promise<Output> {
    let members: OperationParameters[];
    try {
      members = admitBatch(values, limits, trusted !== undefined);
    } catch (cause) {
      if (cause instanceof BatchRequestError) return plain(reply, 400, cause.message);
      throw cause;
    }
    try {
      if (trusted?.ready) await trusted.ready;
      const input = fetchRequest ? await fetchRequest() : request;
      const results = await runBatch(
        members,
        limits.maxConcurrency,
        request.signal,
        (member, index, signal) => batchMember(member, input, index, signal),
      );
      return measured('serialize', () => reply(200, legacyContentType, JSON.stringify(results)));
    } catch {
      return plain(reply, 500, 'Unable to produce a GraphQL response.');
    }
  }

  async function prepareBatchContext(member: BatchMember, expires?: number) {
    const { host, request, index } = member;
    const { signal } = host;
    member.contextStarted = true;
    signal.throwIfAborted();
    const deadline = new ExecutionDeadline(signal, expires ?? Infinity);
    if (expires !== undefined) member.deadline = deadline;
    try {
      host.context = await deadline.wait(produceContext(request, undefined, index));
    } catch (cause) {
      const result = contextError(cause, signal);
      return security.maskErrors && !formatResult ? maskResult(result, 'request') : result;
    }
  }

  async function batchMember(
    parameters: OperationParameters,
    request: Request | RunnerRequest,
    index: number,
    signal: AbortSignal,
  ): Promise<GraphQLResult> {
    const host = { signal };
    const member: BatchMember = { parameters, request, index, host, contextStarted: false };
    try {
      const outcome = await runInline(undefined, host, member);
      signal.throwIfAborted();
      if (!formatResult) return outcome.result;
      if (context && !member.contextStarted) {
        const failure = await prepareBatchContext(member);
        if (failure) {
          return formatOutcome(
            { phase: 'request', operation: outcome.operation, result: failure },
            { signal },
          );
        }
      }
      return formatOutcome(outcome, host);
    } finally {
      member.deadline?.stop();
    }
  }

  async function produceContext(
    request: RunnerRequest | Request,
    fetchRequest?: () => Promise<Request>,
    batchIndex?: number,
  ) {
    if (batchIndex !== undefined) return context!(request as Request, batchIndex);
    if (!fetchRequest) return context!(request as Request);
    let input: Request;
    try {
      input = await fetchRequest();
    } catch (cause) {
      throw new HostCallbackFailure(cause);
    }
    return context!(input);
  }

  function events<Output>(
    reply: Reply<Output>,
    signal: AbortSignal,
    source: AsyncIterator<GraphQLResult>,
    phase: OperationPhase,
    format?: ResultFormatter,
    abort?: () => void,
  ) {
    const maskPhase = security.maskErrors && !formatResult ? phase : undefined;
    return measured('serialize', () =>
      reply(
        200,
        sse + '; charset=utf-8',
        subscriptionEvents(source, format, maskPhase, abort),
        signal,
      ),
    );
  }

  async function handle<Output>(
    request: RunnerRequest | Request,
    reply: Reply<Output>,
    fetchRequest?: () => Promise<Request>,
    host?: unknown,
  ): Promise<Output> {
    const { method } = request;
    const direct = 'readBody' in request;
    if (method !== 'POST' && !direct) {
      try {
        const checked = checkRequestBody(request, security.http.maxBodyBytes, host);
        if (checked) await checked;
      } catch (cause) {
        if (isPayloadTooLarge(cause)) {
          return plain(reply, 413, 'The request body is too large.');
        }
        return plain(reply, 400, 'Unable to read the request body.');
      }
    }
    if (method !== 'GET' && method !== 'HEAD' && method !== 'POST') {
      return plain(reply, 405, 'Method not allowed.', allow);
    }

    const targetBytes = requestTargetBytes(request);
    if (targetBytes === undefined) {
      const message = 'Invalid request URL.';
      return method === 'POST'
        ? rejectPost(request, reply, security.http.maxBodyBytes, 400, message, host)
        : plain(reply, 400, message);
    }
    if (targetBytes > security.http.maxRequestTargetBytes) {
      const message = 'The request target is too large.';
      return method === 'POST'
        ? rejectPost(request, reply, security.http.maxBodyBytes, 414, message, host)
        : plain(reply, 414, message);
    }
    if (method !== 'POST' && !request.headers.get(preflightHeader)?.trim()) {
      return plain(
        reply,
        400,
        'The ' + security.http.preflightHeader + ' preflight header is required.',
      );
    }

    const accept = parseAccept(request.headers.get('accept') ?? undefined);
    const choice = selectMediaType(accept, offers);
    if (!choice) {
      const message = 'No acceptable GraphQL response media type.';
      return method === 'POST'
        ? rejectPost(request, reply, security.http.maxBodyBytes, 406, message, host)
        : plain(reply, 406, message);
    }
    let selected: Representation = choice;

    function single(raw: GraphQLResult, status = httpStatus(raw), allowed?: string): Output {
      const media =
        choice === legacy || choice === modern
          ? choice
          : (selectMediaType(accept, jsonOffers) ?? selected);
      const result =
        raw.errors?.length && security.maskErrors && !formatResult ? maskResult(raw, phase) : raw;
      return measured('serialize', () => {
        if (media === sse && (status < 300 || status === 400 || status === 422)) {
          return reply(
            200,
            sse + '; charset=utf-8',
            subscriptionEvents(prepend(result)),
            request.signal,
          );
        }
        if (media === multipart) {
          return reply(
            status,
            multipart + '; boundary="' + boundary + '"',
            encodeMultipart(prepend(result), boundary),
            request.signal,
            allowed,
          );
        }
        if (media === sse) {
          return plain(reply, status, result.errors?.[0]?.message ?? 'Request failed.', allowed);
        }
        const legacyFailure =
          media === legacy && status >= 400 && !selectMediaType(accept, modernOffers);
        return reply(
          status,
          (legacyFailure ? modern : media) + '; charset=utf-8',
          serialize(result),
          undefined,
          allowed,
        );
      });
    }

    let operation: Operation | undefined;
    let phase: OperationPhase = 'request';
    let deadline: ExecutionDeadline | undefined;
    let streamOwnsDeadline = false;

    try {
      const parameters = await readParameters(
        request,
        trusted !== undefined,
        security.http.maxBodyBytes,
        host,
        batching !== undefined,
      );
      if (Array.isArray(parameters)) {
        if (!selectMediaType(accept, legacyOffers)) {
          return plain(reply, 406, 'Batches require an application/json response.');
        }
        return handleBatch(parameters, batching!, request, reply, fetchRequest);
      }
      if (trusted?.ready) await trusted.ready;
      phase = trusted ? 'request' : 'parse';
      const document = readDocument(parameters.documentKey);
      phase = 'operation';
      const start = onPhase ? performance.now() : 0;
      operation = getOperation(document, parameters.operationName);
      const selection = onPhase ? performance.now() - start : 0;
      if (operation.operation === 'mutation' && method !== 'POST') {
        const result = errorResult('A mutation requires POST.');
        return formatWhole
          ? formatHTTP(request, fetchRequest, reply, { phase, operation, result }, formatted =>
              single(formatted, 405, 'POST'),
            )
          : single(result, 405, 'POST');
      }
      const subscription = operation.operation === 'subscription';
      if (subscription) {
        if (method === 'HEAD' || (choice !== sse && !selectMediaType(accept, sseOffers))) {
          return plain(reply, 406, 'Subscriptions require Accept: text/event-stream.');
        }
        selected = sse;
      }
      const activeSchema = subscription ? schema : active;
      phase = 'validation';
      const issues = checkDocument(activeSchema, document, parameters);
      if (issues?.length) {
        const result = { errors: issues.map(formatError) };
        if (formatResult) {
          return formatHTTP(
            request,
            fetchRequest,
            reply,
            { phase, operation, result },
            subscription
              ? formatted => events(reply, request.signal, prepend(formatted), phase)
              : single,
          );
        }
        return subscription
          ? events(reply, request.signal, prepend(result), phase)
          : single(result);
      }

      phase = 'input';
      const expires = deadlineAt(operation);
      if (expires !== undefined && context) {
        deadline = new ExecutionDeadline(request.signal, expires);
      }
      if (onPhase) callHost(() => onPhase('plan', selection));
      notifyOperation?.(operation);
      let value: Context | undefined;
      if (context) {
        const pending = produceContext(request, fetchRequest);
        try {
          value = await (deadline ? deadline.wait(pending) : pending);
        } catch (cause) {
          const failure = contextFailure(cause, operation, request.signal);
          phase = 'request';
          return subscription
            ? events(reply, request.signal, prepend(failure), phase)
            : single(failure);
        }
      }
      const controller = subscription ? new AbortController() : undefined;
      const stream =
        !subscription && (selected === sse || selected === multipart) ? selected : undefined;
      const needsSignal =
        !direct ||
        context !== undefined ||
        formatResult !== undefined ||
        subscription ||
        stream !== undefined;
      const plainLeaf =
        !needsSignal && options.plainResolvers !== undefined && isPlainLeafQuery(operation);
      const execution = executionRequest(
        activeSchema,
        document,
        parameters,
        value,
        controller
          ? controller.signal
          : needsSignal
            ? request.signal
            : plainLeaf
              ? (request.executionSignal?.() ?? request.signal)
              : undefined,
        deadline ?? expires,
      );
      const executeStart = onPhase ? performance.now() : 0;
      if (controller) {
        const signal = request.signal;
        const abort = () => controller.abort(signal.reason);
        if (signal.aborted) abort();
        else signal.addEventListener('abort', abort, { once: true });
        try {
          const result = await subscribeWithEventSchema(execution, active, () => {
            phase = 'execution';
          });
          onPhase?.('execute', performance.now() - executeStart);
          if ('next' in result) {
            const format = formatResult ? executionFormatter(operation, value, signal) : undefined;
            return events(reply, signal, result, phase, format, abort);
          }
          const failure = formatResult
            ? formatOutcome({ phase, operation, result }, { context: value, signal })
            : result;
          return events(reply, signal, prepend(failure), phase);
        } finally {
          signal.removeEventListener('abort', abort);
        }
      }

      phase = 'execution';
      const work = stream
        ? streaming(execution, canReuse(document, parameters, issues), operation)
        : inline(
            execution,
            canReuse(document, parameters, issues),
            operation,
            needsSignal || plainLeaf ? undefined : request.cancellation,
          );
      if ('then' in work && direct && !needsSignal) request.watchClose?.();
      const result = 'then' in work ? await work : work;
      onPhase?.('execute', performance.now() - executeStart);
      if (!('next' in result)) {
        if (formatResult) {
          return single(
            formatOutcome(
              { phase: resultPhase(result), operation, result },
              { context: value, signal: request.signal },
            ),
          );
        }
        if (
          !onPhase &&
          (selected === modern || selected === legacy) &&
          Object.hasOwn(result, 'data') &&
          !result.errors?.length
        ) {
          return reply(
            200,
            selected === modern ? modernContentType : legacyContentType,
            serialize(result),
          );
        }
        if (result.errors?.length) phase = resultPhase(result);
        return single(result);
      }
      const initial = await result.next();
      if (initial.done || !initial.value.hasNext || !('data' in initial.value)) {
        await result.return?.();
        return plain(reply, 500, 'Unable to produce a GraphQL response.');
      }
      let payload = initial.value as InitialIncrementalPayload;
      let subsequent = result;
      if (formatResult) {
        const format = executionFormatter(operation, value, request.signal);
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
        payload = { ...(formatted as ExecutionResult), pending, hasNext };
        subsequent = formatIncremental(subsequent, format);
      }
      const payloads = prepend<IncrementalPayload>(payload, subsequent);
      const mask = security.maskErrors && !formatResult;
      const chunks = encodeFrames(payloads, mask, stream === multipart ? boundary : undefined);
      const serializeStart = onPhase ? performance.now() : 0;
      let first: IteratorResult<Uint8Array<ArrayBuffer>>;
      try {
        first = await chunks.next();
      } catch (error) {
        await chunks.return?.();
        throw error;
      }
      if (first.done) return plain(reply, 500, 'Unable to produce a GraphQL response.');

      const response = reply(
        httpStatus(payload),
        stream === multipart
          ? multipart + '; boundary="' + boundary + '"'
          : sse + '; charset=utf-8',
        prepend(first.value, chunks),
        request.signal,
      );
      streamOwnsDeadline = deadline !== undefined;
      onPhase?.('serialize', performance.now() - serializeStart);
      return response;
    } catch (cause) {
      if (phase === 'request' && isPayloadTooLarge(cause)) {
        return plain(reply, 413, 'The request body is too large.');
      }
      if (cause === inputDeadlineExceeded || cause === deadlineExceeded) {
        phase = 'input';
        return single({ errors: [deadlineError] }, 408);
      }
      if (requestProblem(phase, cause)) {
        const status =
          phase === 'parse'
            ? 400
            : cause instanceof ParameterError
              ? 422
              : phase === 'request' && cause instanceof HTTPRequestError
                ? cause.status
                : undefined;
        const result =
          phase === 'request' ? errorResult(cause.message) : { errors: [formatError(cause)] };
        const transportFailure = phase === 'request' && (status === 400 || status === 415);
        return (transportFailure ? formatWhole : formatResult)
          ? formatHTTP(request, fetchRequest, reply, { phase, operation, result }, formatted =>
              single(formatted, status),
            )
          : single(result, status);
      }
      return plain(reply, 500, 'Unable to produce a GraphQL response.');
    } finally {
      if (!streamOwnsDeadline) deadline?.stop();
    }
  }

  async function stripHeadBody(response: Response) {
    await response.body?.cancel();
    return new Response(null, { status: response.status, headers: response.headers });
  }

  const handler = attachTransport(
    (request: Request, host?: unknown) => {
      const response = handle(request, fetchReply, undefined, host);
      return request.method === 'HEAD' ? response.then(stripHeadBody) : response;
    },
    handle,
    security.http.maxBodyBytes,
    context !== undefined,
  );
  return Object.assign(handler, {
    ready: trusted?.ready ?? Promise.resolve(),
    runOperation: formatResult
      ? async (parsedBody: unknown, host: OperationContext<Context>) => {
          const outcome = await runInline(parsedBody, host);
          return { ...outcome, result: formatOutcome(outcome, host) };
        }
      : (parsedBody: unknown, host: OperationContext<Context>) => runInline(parsedBody, host),
  });
}

function resultPhase(result: GraphQLResult): 'input' | 'execution' {
  return Object.hasOwn(result, 'data') ? 'execution' : 'input';
}
