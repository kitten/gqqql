// @ref LLP 0016#shape
import type { Document } from '@gqqql/ast';
import { formatError, isSyntaxError, type ErrorRecord } from '@gqqql/errors';
import { execute, executeIncrementally, getOperation, isRequestProblem, plan, subscribe } from '@gqqql/execution';
import type { ExecutionRequest, PromiseOrValue } from '@gqqql/execution';
import { parse } from '@gqqql/query-parser';
import {
  encodeEventStream, encodeMultipart, httpStatus, mediaType, negotiateMediaType, serialize,
  type GraphQLMediaType, type GraphQLResult, type IncrementalPayload, type InitialIncrementalPayload, type MediaOffer,
} from '@gqqql/response';
import { validateSchema, withIncrementalDirectives, type Schema } from '@gqqql/schema';
import { validate } from '@gqqql/validation';
import { HTTPRequestError, readParameters } from './request';
import { prepend, streamBody, subscriptionEvents } from './stream';
import { registerTrustedDocuments } from './trusted-documents';

export type RunnerPhase = 'parse' | 'validate' | 'plan' | 'execute' | 'serialise';
export type FetchHandler = (request: Request) => Promise<Response>;
export type ValidationCache = WeakMap<Schema, WeakMap<Document, ValidationProfiles>>;

type ValidationProfiles = Partial<Record<'standard' | 'incremental', readonly ErrorRecord[]>>;

export interface RunnerOptions<Context = unknown> extends Omit<ExecutionRequest<Context>,
  'document' | 'operationName' | 'variables' | 'validate' | 'signal' | 'context'> {
  readonly context?: (request: Request) => PromiseOrValue<Context>;
  readonly incremental?: boolean;
  readonly trustedDocuments?: ReadonlyMap<string, string>;
  readonly parseCache?: Map<string, Document> | false;
  readonly validationCache?: ValidationCache | false;
  readonly onPhase?: (phase: RunnerPhase, durationMs: number) => void;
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

function plain(status: number, message: string, allowed?: string): Response {
  return new Response(message, { status, headers: headers('text/plain; charset=utf-8', allowed) });
}

function errorResult(message: string): GraphQLResult {
  return { errors: [{ message }] };
}

export function createRunner<Context = unknown>(options: RunnerOptions<Context>): FetchHandler {
  const { schema, context, onPhase } = options;
  const incremental = options.incremental === true;
  const errors = validateSchema(schema);
  if (errors.length) throw new TypeError('Invalid GraphQL schema: ' + errors[0].message);

  const incrementalSchema = incremental ? withIncrementalDirectives(schema) : schema;
  const trusted = options.trustedDocuments === undefined ? undefined :
    registerTrustedDocuments(options.trustedDocuments, schema, incrementalSchema, incremental);
  const parseCache = options.parseCache ?? new Map<string, Document>();
  const ownParseCache = options.parseCache === undefined;
  const validationCache = options.validationCache ?? new WeakMap<Schema, WeakMap<Document, ValidationProfiles>>();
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

  function parseDocument(source: string): Document {
    if (!parseCache) return parse(source);
    const cached = parseCache.get(source);
    if (cached) return cached;
    const document = parse(source);
    if (ownParseCache && parseCache.size >= 256) parseCache.delete(parseCache.keys().next().value!);
    parseCache.set(source, document);
    return document;
  }

  function validateDocument(document: Document, activeSchema: Schema, incremental: boolean): readonly ErrorRecord[] {
    if (!validationCache) return validate(activeSchema, document, { incremental });
    let documents = validationCache.get(activeSchema);
    if (!documents) validationCache.set(activeSchema, documents = new WeakMap());
    const profiles = documents.get(document);
    const profile = incremental ? 'incremental' : 'standard';
    const result = profiles?.[profile];
    if (result) return result;
    const issues = validate(activeSchema, document, { incremental });
    documents.set(document, { ...profiles, [profile]: issues });
    return issues;
  }

  async function handle(request: Request): Promise<Response> {
    const { method, signal } = request;
    if (method !== 'GET' && method !== 'HEAD' && method !== 'POST') return plain(405, 'Method not allowed.', allow);
    const accept = request.headers.get('Accept') ?? undefined;
    const choice = accept === modern || accept === undefined ? modern : negotiateMediaType(accept, offers);
    if (!choice) return plain(406, 'No acceptable GraphQL response media type.');
    let selected: Representation = choice;
    const json = selected === legacy || selected === modern ? selected : mediaType(accept);

    function single(result: GraphQLResult, status = httpStatus(result), allowed?: string): Response {
      return measured('serialise', () => {
        const media = json ?? selected;
        if (media === sse && (status < 300 || status === 400 || status === 422)) {
          return new Response(streamBody(subscriptionEvents(prepend(result)), signal), {
            status: 200, headers: headers(sse + '; charset=utf-8'),
          });
        }
        if (media === multipart) {
          return new Response(streamBody(encodeMultipart(prepend(result), boundary), signal), {
            status, headers: headers(multipart + '; boundary="' + boundary + '"', allowed),
          });
        }
        if (media === sse) return plain(status, result.errors?.[0]?.message ?? 'Request failed.', allowed);
        const legacyFailure = media === legacy && status >= 400 && !negotiateMediaType(accept, [jsonOffers[0]]);
        return new Response(serialize(result), {
          status,
          headers: headers((legacyFailure ? modern : media) + '; charset=utf-8', allowed),
        });
      });
    }

    try {
      const parameters = await readParameters(request, trusted !== undefined);
      let document: Document;
      if (trusted) {
        if (trusted.ready) await trusted.ready;
        const registered = trusted.documents.get(parameters.documentKey);
        if (!registered) throw new HTTPRequestError(422, 'Unknown documentId.');
        document = registered;
      } else {
        document = measured('parse', () => parseDocument(parameters.documentKey));
      }
      const operation = getOperation(document, parameters.operationName);
      if (operation.operation === 'mutation' && method !== 'POST') {
        return single(errorResult('A mutation requires POST.'), 405, 'POST');
      }
      const subscription = operation.operation === 'subscription';
      if (subscription) {
        if (method === 'HEAD' || !negotiateMediaType(accept, sseOffers)) {
          return plain(406, 'Subscriptions require Accept: text/event-stream.');
        }
        selected = sse;
      }
      const useIncremental = incremental && !subscription;
      const activeSchema = useIncremental ? incrementalSchema : schema;
      const issues = trusted ? undefined : measured('validate', () => validateDocument(document, activeSchema, useIncremental));
      const events = (source: AsyncIterator<GraphQLResult>) => measured('serialise', () =>
        new Response(streamBody(subscriptionEvents(source), signal), {
          headers: headers(sse + '; charset=utf-8'),
        }));
      if (issues?.length) {
        const result = { errors: issues.map(formatError) };
        return subscription ? events(prepend(result)) : single(result);
      }

      if (onPhase) measured('plan', () => plan(activeSchema, document, parameters.operationName));
      const execution: ExecutionRequest<Context> = {
        schema: activeSchema,
        document,
        operationName: parameters.operationName,
        variables: parameters.variables,
        context: context && await context(request),
        root: options.root,
        resolvers: options.resolvers,
        batchResolvers: options.batchResolvers,
        abstractResolvers: options.abstractResolvers,
        subscribeResolvers: options.subscribeResolvers,
        scalars: options.scalars,
        signal,
        validate: false,
      };
      const executeStart = onPhase ? performance.now() : 0;
      if (subscription) {
        const result = await subscribe(execution);
        onPhase?.('execute', performance.now() - executeStart);
        return events('next' in result ? result : prepend(result));
      }

      const stream = selected === sse || selected === multipart ? selected : undefined;
      const result = useIncremental ? await executeIncrementally(execution, { inline: !stream }) : await execute(execution);
      onPhase?.('execute', performance.now() - executeStart);
      if (!('next' in result)) return single(result);
      const initial = await result.next();
      if (initial.done || !initial.value.hasNext || !('data' in initial.value)) {
        await result.return?.();
        return plain(500, 'Unable to produce a GraphQL response.');
      }
      const payload = initial.value as InitialIncrementalPayload;
      const payloads = prepend<IncrementalPayload>(payload, result);
      const chunks = stream === multipart ? encodeMultipart(payloads, boundary) : encodeEventStream(payloads);
      const serialiseStart = onPhase ? performance.now() : 0;
      let first: IteratorResult<Uint8Array<ArrayBuffer>>;
      try {
        first = await chunks.next();
      } catch (error) {
        await chunks.return?.();
        throw error;
      }
      if (first.done) return plain(500, 'Unable to produce a GraphQL response.');
      const response = new Response(streamBody(prepend(first.value, chunks), signal), {
        status: httpStatus(payload),
        headers: headers(stream === multipart ? multipart + '; boundary="' + boundary + '"' : sse + '; charset=utf-8'),
      });
      onPhase?.('serialise', performance.now() - serialiseStart);
      return response;
    } catch (cause) {
      if (cause instanceof HTTPRequestError) return single(errorResult(cause.message), cause.status);
      if (isSyntaxError(cause)) return single({ errors: [formatError(cause)] }, 400);
      if (isRequestProblem(cause)) return single({ errors: [formatError(cause)] });
      return plain(500, 'Unable to produce a GraphQL response.');
    }
  }

  return async request => {
    const response = await handle(request);
    if (request.method !== 'HEAD') return response;
    await response.body?.cancel();
    return new Response(null, { status: response.status, headers: response.headers });
  };
}
