// @ref LLP 0016#shape
import type { Document, Operation } from '@gqqql/ast';
import { formatError, isSyntaxError, type ErrorRecord } from '@gqqql/errors';
import { execute, executeIncrementally, getOperation, isRequestProblem, plan, subscribe } from '@gqqql/execution';
import type { ExecutionRequest, GraphQLResult, IncrementalPayload, InitialIncrementalPayload, PromiseOrValue } from '@gqqql/execution';
import { parse, parseWithFragmentArguments } from '@gqqql/query-parser';
import { schemaProfile, validateSchema, withoutIncrementalDirectives, type Schema } from '@gqqql/schema';
import { validate, type ValidationRule } from '@gqqql/validation';
import { cacheableDocument, checkScalarDocument, createParseFIFO, recipeOwner, standardValidationHit, validateStandard, type RecipeStamp } from './document';
import { formatIncremental, type ResultFormatter } from './format';
import { assertParameters, HTTPRequestError, readParameters, type RequestParameters } from './request';
import {
  encodeEventStream, encodeMultipart, httpStatus, mediaType, negotiateMediaType, serialize,
  type GraphQLMediaType, type MediaOffer,
} from './response';
import { prepend, streamBody, subscriptionEvents } from './stream';
import { registerTrustedDocuments } from './trusted-documents';
import { attachTransport, type Reply, type RunnerRequest } from './transport';

export type RunnerPhase = 'parse' | 'validate' | 'plan' | 'execute' | 'serialise';
export type FetchHandler = (request: Request) => Promise<Response>;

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

function errorResult(message: string): GraphQLResult {
  return { errors: [{ message }] };
}

const recipeExecutor = Symbol.for('gqqql.execution.withOperationRecipe');
const executeWithRecipe = (execute as typeof execute & {
  [recipeExecutor]<Context>(request: ExecutionRequest<Context>, owner: RecipeStamp): ReturnType<typeof execute>;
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

  const extraRules = validationRules?.length ? { rules: [...validationRules] } : undefined;
  const trusted = options.trustedDocuments === undefined ? undefined :
    registerTrustedDocuments(options.trustedDocuments, schema, active, incremental, parseQuery, extraRules, options.scalars);
  const configuredParseCache = options.parseCache;
  const allowRecipe = configuredParseCache === undefined && !incremental && !trusted && !extraRules && !options.scalars;
  const parseCachePrefix = ((profile?.fragmentArguments ? 1 : 0) |
    (profile?.oneOf !== false ? 2 : 0) | (incremental ? 4 : 0)) + ':';
  const offers: readonly MediaOffer<Representation>[] = incremental ? incrementalOffers : ordinaryOffers;

  function measured<T>(phase: RunnerPhase, call: () => T): T {
    if (!onPhase) return call();
    const start = performance.now();
    try {
      return call();
    } finally {
      onPhase(phase, performance.now() - start);
    }
  }

  function cacheDocument(source: string, key: string, cache: Map<string, Document>): Document {
    const document = cacheableDocument(parseQuery(source));
    cache.set(key, document);
    return document;
  }

  const parseDocument = configuredParseCache === undefined ? createParseFIFO(parseQuery)
    : configuredParseCache === false ? parseQuery
    : (source: string) => {
      const key = parseCachePrefix + source;
      return configuredParseCache.get(key) ?? cacheDocument(source, key, configuredParseCache);
    };

  const readDocument = onPhase ? (source: string) => measured('parse', () => parseDocument(source)) : parseDocument;

  const validateDocument = extraRules
    ? (activeSchema: Schema, document: Document) => {
      const issues = validate(activeSchema, document);
      if (issues.length) return issues;
      return validate(activeSchema, document, extraRules);
    }
    : validateStandard;
  const checkDocument = onPhase
    ? (schema: Schema, document: Document, recipes: boolean) => measured('validate', () => validateDocument(schema, document, recipes))
    : validateDocument;

  function checkWithScalars(activeSchema: Schema, document: Document, source: string) {
    return measured('validate', () => {
      const result = checkScalarDocument(activeSchema, document, source, options.scalars!);
      if (!result.issues.length && extraRules) result.issues = validate(activeSchema, document, extraRules);
      return result;
    });
  }

  async function formatHTTP<Output>(
    request: RunnerRequest, fetchRequest: (() => Promise<Request>) | undefined, reply: Reply<Output>,
    outcome: OperationResult, send: (result: GraphQLResult) => Output,
  ): Promise<Output> {
    const { signal } = request;
    try {
      const value = context && await context(fetchRequest ? await fetchRequest() : request as Request);
      return send(formatResult!(outcome, { context: value as Context, signal }));
    } catch {
      return plain(reply, 500, 'Unable to produce a GraphQL response.', signal);
    }
  }

  function executionFormatter(operation: Operation, value: Context | undefined, signal: AbortSignal): ResultFormatter {
    const host = { context: value as Context, signal };
    return result => formatResult!({ phase: 'execution', operation, result }, host);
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
    scalars = options.scalars,
  ): ExecutionRequest<Context> {
    return {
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
      signal,
      validate: false,
    };
  }

  const executeDecoded = incremental
    ? (execution: ExecutionRequest<Context>) => executeIncrementally(execution, { inline: true })
    : execute;
  async function runOperation(parsedBody: unknown, host: OperationContext<Context>): Promise<OperationResult> {
    let phase: OperationPhase = 'request';
    let operation: Operation | undefined;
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
      const activeSchema = incremental ? active : schema;
      phase = 'validation';
      const checked = !trusted && options.scalars?.size ? checkWithScalars(activeSchema, document, parameters.documentKey) : undefined;
      const issues = trusted ? undefined : checked?.issues ?? checkDocument(activeSchema, document, allowRecipe);
      if (issues?.length) return { phase, operation, result: { errors: issues.map(formatError) } };
      phase = 'input';
      if (onPhase) measured('plan', () => plan(activeSchema, document, parameters.operationName));
      const execution = executionRequest(activeSchema, document, parameters, host.context, host.signal, checked?.scalars);
      const executeStart = onPhase ? performance.now() : 0;
      const result = await (issues === standardValidationHit
        ? executeWithRecipe(execution, recipeOwner(document)) : executeDecoded(execution));
      onPhase?.('execute', performance.now() - executeStart);
      return { phase: resultPhase(result), operation, result };
    } catch (cause) {
      if ((phase === 'request' && cause instanceof HTTPRequestError) ||
          (phase === 'parse' && isSyntaxError(cause)) ||
          ((phase === 'operation' || phase === 'input') && isRequestProblem(cause))) {
        return { phase, operation, result: { errors: [formatError(cause)] } };
      }
      throw cause;
    }
  }

  async function handle<Output>(
    request: RunnerRequest, reply: Reply<Output>, fetchRequest?: () => Promise<Request>,
  ): Promise<Output> {
    const { method, signal } = request;
    if (method !== 'GET' && method !== 'HEAD' && method !== 'POST') return plain(reply, 405, 'Method not allowed.', signal, allow);
    const accept = request.headers.get('Accept') ?? undefined;
    const choice = accept === legacy ? legacy
      : accept === modern || accept === undefined ? modern : negotiateMediaType(accept, offers);
    if (!choice) return plain(reply, 406, 'No acceptable GraphQL response media type.', signal);
    let selected: Representation = choice;
    const json = selected === legacy || selected === modern ? selected : mediaType(accept);

    function single(result: GraphQLResult, status = httpStatus(result), allowed?: string): Output {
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

    try {
      const parameters = await readParameters(request, trusted !== undefined);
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
        reply(200, sse + '; charset=utf-8', subscriptionEvents(source, format), signal));
      if (issues?.length) {
        const result = { errors: issues.map(formatError) };
        if (formatResult) {
          return formatHTTP(request, fetchRequest, reply, { phase, operation, result },
            subscription ? formatted => events(prepend(formatted)) : single);
        }
        return subscription ? events(prepend(result)) : single(result);
      }

      phase = 'input';
      if (onPhase) measured('plan', () => plan(activeSchema, document, parameters.operationName));
      const value = context && await context(fetchRequest ? await fetchRequest() : request as Request);
      const execution = executionRequest(activeSchema, document, parameters, value, signal, checked?.scalars);
      phase = 'execution';
      const executeStart = onPhase ? performance.now() : 0;
      if (subscription) {
        const result = await subscribe(execution);
        onPhase?.('execute', performance.now() - executeStart);
        if (!formatResult) return events('next' in result ? result : prepend(result));
        if ('next' in result) return events(result, executionFormatter(operation, value, signal));
        return events(prepend(formatResult({ phase: resultPhase(result), operation, result }, { context: value as Context, signal })));
      }

      const stream = selected === sse || selected === multipart ? selected : undefined;
      const result = useIncremental ? await executeIncrementally(execution, { inline: !stream })
        : await (issues === standardValidationHit
          ? executeWithRecipe(execution, recipeOwner(document)) : execute(execution));
      onPhase?.('execute', performance.now() - executeStart);
      if (!('next' in result)) {
        if (formatResult) return single(formatResult({ phase: resultPhase(result), operation, result }, { context: value as Context, signal }));
        if (!onPhase && selected === modern && Object.hasOwn(result, 'data') && !result.errors?.length) {
          return reply(200, modernContentType, serialize(result), signal);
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
        subsequent = formatIncremental(result, format);
      }
      const payloads = prepend<IncrementalPayload>(payload, subsequent);
      const chunks = stream === multipart ? encodeMultipart(payloads, boundary) : encodeEventStream(payloads);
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
      onPhase?.('serialise', performance.now() - serialiseStart);
      return response;
    } catch (cause) {
      if ((phase === 'request' || !formatResult) && cause instanceof HTTPRequestError) {
        const result = errorResult(cause.message);
        return formatResult
          ? formatHTTP(request, fetchRequest, reply, { phase, operation, result }, formatted => single(formatted, cause.status))
          : single(result, cause.status);
      }
      if ((phase === 'parse' || !formatResult) && isSyntaxError(cause)) {
        const result = { errors: [formatError(cause)] };
        return formatResult
          ? formatHTTP(request, fetchRequest, reply, { phase, operation, result }, formatted => single(formatted, 400))
          : single(result, 400);
      }
      if ((phase === 'operation' || phase === 'input' || !formatResult) && isRequestProblem(cause)) {
        const result = { errors: [formatError(cause)] };
        return formatResult ? formatHTTP(request, fetchRequest, reply, { phase, operation, result }, single) : single(result);
      }
      return plain(reply, 500, 'Unable to produce a GraphQL response.', signal);
    }
  }

  const handler = attachTransport(async (request: Request) => {
    const response = await handle(request, fetchReply);
    if (request.method !== 'HEAD') return response;
    await response.body?.cancel();
    return new Response(null, { status: response.status, headers: response.headers });
  }, handle);
  return Object.assign(handler, {
    runOperation: formatResult
      ? async (parsedBody: unknown, host: OperationContext<Context>) => {
        const outcome = await runOperation(parsedBody, host);
        return { ...outcome, result: formatResult(outcome, host) };
      }
      : runOperation,
  });
}

function resultPhase(result: GraphQLResult): 'input' | 'execution' {
  return Object.hasOwn(result, 'data') ? 'execution' : 'input';
}
