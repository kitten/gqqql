import { Buffer } from 'node:buffer';
import type {
  IncomingMessage,
  OutgoingHttpHeader,
  RequestListener,
  ServerResponse,
} from 'node:http';
import type { Http2ServerRequest, Http2ServerResponse } from 'node:http2';
import { setImmediate } from 'node:timers/promises';
import {
  framesPerTurn,
  legacyContentType,
  modernContentType,
  isPayloadTooLarge,
  PayloadTooLarge,
  transportFor,
  type Reply,
  type RunnerBody,
} from './transport';

const empty = new Uint8Array(0);

function requestBody(incoming: IncomingMessage): ReadableStream<Uint8Array> {
  const chunks = incoming.iterator({ destroyOnReturn: false });
  return new ReadableStream(
    {
      async pull(controller) {
        const chunk = await chunks.next();
        if (chunk.done) controller.close();
        else controller.enqueue(chunk.value);
      },
      cancel() {
        incoming.resume();
        void chunks.return?.().catch(() => {});
      },
    },
    { highWaterMark: 0 },
  );
}

function hasFixedBodyFrame(incoming: IncomingMessage, length: number): boolean {
  if (incoming.httpVersionMajor !== 1 || !Number.isSafeInteger(length)) return false;

  const socket = incoming.socket;
  const server: unknown = socket && 'server' in socket ? socket.server : undefined;
  if (!server || typeof server !== 'object' || !('maxHeadersCount' in server)) return false;

  const raw = incoming.rawHeaders;
  const maxHeaderEntries =
    (typeof server.maxHeadersCount === 'number' ? server.maxHeadersCount : 1_000) << 1;
  if (maxHeaderEntries > 0 && raw.length >= maxHeaderEntries) return false;

  let found = false;
  for (let i = 0; i < raw.length; i += 2) {
    if (raw[i].length !== 'transfer-encoding'.length && raw[i].length !== 'content-length'.length) {
      continue;
    }
    const name = raw[i].toLowerCase();
    if (name === 'transfer-encoding') return false;
    if (name === 'content-length') {
      if (found || Number(raw[i + 1]) !== length) return false;
      found = true;
    }
  }

  return found;
}

function readBody(
  incoming: IncomingMessage,
  maxBytes: number,
  framed: boolean,
): Promise<AllowSharedBufferSource> {
  if (incoming.readableFlowing !== null || incoming.readableEnded || incoming.destroyed) {
    return readBodyIterator(incoming, maxBytes, framed);
  }
  return new Promise((resolve, reject) => {
    let first: Buffer | undefined;
    let chunks: Buffer[] | undefined;
    let bytes = 0;
    const append = (chunk: Buffer) => {
      if (!first) first = chunk;
      else (chunks ??= [first]).push(chunk);
    };
    const collect = framed
      ? append
      : (chunk: Buffer) => {
          if ((bytes += chunk.byteLength) > maxBytes) {
            fail(new PayloadTooLarge());
            incoming.resume();
            return;
          }
          append(chunk);
        };
    const cleanup = () => {
      incoming.off('data', collect);
      incoming.off('end', end);
      incoming.off('error', fail);
      incoming.off('close', close);
    };
    const end = () => {
      cleanup();
      try {
        resolve(chunks ? Buffer.concat(chunks, framed ? undefined : bytes) : (first ?? empty));
      } catch (cause) {
        reject(cause);
      }
    };
    const fail = (cause: Error) => {
      cleanup();
      reject(cause);
    };
    const close = () => fail(new Error('The request closed before the body was read.'));
    incoming.on('end', end);
    incoming.on('close', close);
    incoming.on('error', fail);
    incoming.on('data', collect);
  });
}

async function readBodyIterator(
  incoming: IncomingMessage,
  maxBytes: number,
  framed: boolean,
): Promise<AllowSharedBufferSource> {
  let first: Buffer | undefined;
  let chunks: Buffer[] | undefined;
  let bytes = 0;
  for await (const chunk of incoming.iterator({ destroyOnReturn: false })) {
    if (!framed && (bytes += chunk.byteLength) > maxBytes) throw new PayloadTooLarge();
    if (!first) first = chunk;
    else (chunks ??= [first]).push(chunk);
  }
  return chunks ? Buffer.concat(chunks, framed ? undefined : bytes) : (first ?? empty);
}

async function countUnreadBody(incoming: IncomingMessage, maxBytes: number): Promise<void> {
  let bytes = 0;
  for await (const chunk of incoming.iterator({ destroyOnReturn: false })) {
    if ((bytes += chunk.byteLength) > maxBytes) throw new PayloadTooLarge();
  }
}

function checkNodeBody(
  incoming: IncomingMessage,
  length: number,
  framedBody: boolean,
  maxBytes: number,
): void | Promise<void> {
  if (length > maxBytes) throw new PayloadTooLarge();
  if (maxBytes !== Infinity && framedBody && !hasFixedBodyFrame(incoming, length)) {
    return countUnreadBody(incoming, maxBytes);
  }
}

class NodeHeaders {
  constructor(private readonly headers: IncomingMessage['headers']) {}

  get(name: string): string | null {
    const value = this.headers[name.toLowerCase()];
    if (Array.isArray(value)) return value.length ? value.map(normalizeHeader).join(', ') : null;
    return value === undefined ? null : normalizeHeader(value);
  }
}

class NodeRunnerRequest {
  readonly headers: NodeHeaders;

  constructor(
    private readonly incoming: IncomingMessage,
    readonly method: string,
    readonly signal: AbortSignal,
    readonly bodyBytes: number,
    private readonly framedBody: boolean,
    private readonly target: string | URL,
    private readonly origin: string | undefined,
    readonly targetBytes: number,
  ) {
    this.headers = new NodeHeaders(incoming.headers);
  }

  get url(): string | URL {
    return this.origin === undefined ? this.target : this.origin + this.target;
  }

  readBody(maxBytes: number) {
    if (!this.framedBody) return Promise.resolve(empty);
    return readBody(
      this.incoming,
      maxBytes,
      maxBytes === Infinity ||
        (this.bodyBytes <= maxBytes && hasFixedBodyFrame(this.incoming, this.bodyBytes)),
    );
  }

  checkBody(maxBytes: number) {
    return checkNodeBody(this.incoming, this.bodyBytes, this.framedBody, maxBytes);
  }
}

// NOTE(@kitten): Leave numeric endings, IDNA labels and potentially out-of-range ports to URL.
const simpleHost = /^(?:[a-z0-9-]+\.)*[a-z][a-z0-9-]*(?::[0-9]{1,4})?$/i;

function targetBytes(target: string): number {
  for (let i = 0; i < target.length; i++) {
    if (target.charCodeAt(i) > 127) return Buffer.byteLength(target);
  }
  return target.length;
}

const methodToken = /^[!#$%&'*+.^_`|~0-9a-z-]+$/i;

function nativeMethod(method: string, hasBody: boolean): string {
  if (method === 'GET' || method === 'HEAD' || method === 'POST') return method;
  const upper = method.toUpperCase();
  if (upper === 'CONNECT' || upper === 'TRACE' || upper === 'TRACK' || !methodToken.test(method)) {
    throw new TypeError('Forbidden request method.');
  }
  if (upper === 'GET' || upper === 'HEAD') {
    if (hasBody) throw new TypeError('Body on a GET or HEAD request.');
    return upper;
  }
  return upper === 'DELETE' || upper === 'OPTIONS' || upper === 'POST' || upper === 'PUT'
    ? upper
    : method;
}

function isHttpWhitespace(code: number): boolean {
  return code === 32 || code === 9 || code === 10 || code === 13;
}

function normalizeHeader(value: string): string {
  let start = 0;
  let end = value.length;
  while (start < end && isHttpWhitespace(value.charCodeAt(start))) start++;
  while (end > start && isHttpWhitespace(value.charCodeAt(end - 1))) end--;
  return value.slice(start, end);
}

function fetchRequest(
  incoming: IncomingMessage,
  url: string | URL,
  method: string,
  signal: AbortSignal,
  hasBody: boolean,
  consumed = false,
): Request {
  const headers = new Headers();
  for (const [name, values] of Object.entries(incoming.headers)) {
    if (name.startsWith(':')) continue;
    if (Array.isArray(values)) {
      for (const value of values) headers.append(name, value);
    } else if (values !== undefined) {
      headers.set(name, values);
    }
  }
  const init: RequestInit & { duplex?: 'half' } = { method, headers, signal };
  if (hasBody) {
    init.body = consumed
      ? new ReadableStream({ start: controller => controller.close() })
      : requestBody(incoming);
    init.duplex = 'half';
  }
  return new Request(url, init);
}

interface NodeReply {
  readonly status: number;
  readonly statusText: string;
  readonly fields: readonly string[];
  readonly body: RunnerBody | Response['body'];
}

function responseFields(contentType: string, allowed?: string): readonly string[] {
  const fields = allowed === undefined ? [] : ['allow', allowed];
  fields.push('cache-control', 'no-store', 'content-type', contentType, 'vary', 'Accept');
  return fields;
}

const modernFields = responseFields(modernContentType);
const legacyFields = responseFields(legacyContentType);

const nodeReply: Reply<NodeReply> = (status, contentType, body, _signal, allowed) => {
  const fields =
    allowed === undefined && contentType === modernContentType
      ? modernFields
      : allowed === undefined && contentType === legacyContentType
        ? legacyFields
        : responseFields(contentType, allowed);
  return { status, statusText: '', fields, body };
};

function fetchReply(response: Response, body: Response['body']): NodeReply {
  const fields: string[] = [];
  response.headers.forEach((value, name) => {
    if (name !== 'set-cookie') fields.push(name, value);
  });
  for (const cookie of response.headers.getSetCookie()) fields.push('set-cookie', cookie);
  return { status: response.status, statusText: response.statusText, fields, body };
}

function discard(body: NodeReply['body'], reason: unknown): void {
  if (typeof body === 'string' || !body) return;
  if ('getReader' in body) {
    if (!body.locked) void body.cancel(reason).catch(() => {});
  } else {
    void body[Symbol.asyncIterator]()
      .return?.()
      .catch(() => {});
  }
}

async function writeStream(
  outgoing: ServerResponse,
  body: Exclude<NodeReply['body'], string | null>,
  signal: AbortSignal,
): Promise<void> {
  const fetchBody = 'getReader' in body;
  const reader = fetchBody ? body.getReader() : undefined;
  const iterator = fetchBody ? undefined : body[Symbol.asyncIterator]();
  let done = false;
  const close = (reason: unknown) => {
    if (done) return;
    done = true;
    if (reader) void reader.cancel(reason).catch(() => {});
    else void iterator!.return?.().catch(() => {});
  };
  let resume: (() => void) | undefined;
  const abort = () => {
    close(signal.reason);
    resume?.();
  };
  if (signal.aborted) abort();
  else signal.addEventListener('abort', abort, { once: true });
  try {
    outgoing.flushHeaders();
    let writes = 0;
    while (!done) {
      const chunk = await (reader ? reader.read() : iterator!.next());
      if (done) return;
      if (chunk.done) {
        done = true;
        outgoing.end();
        return;
      }
      try {
        await new Promise<void>((resolve, reject) => {
          resume = resolve;
          const written = (error?: Error | null) => (error == null ? resolve() : reject(error));
          // NOTE(@kitten): A corked write can flush without drain.
          if (!outgoing.write(chunk.value, written) && !reader) outgoing.once('drain', resolve);
        });
      } finally {
        outgoing.off('drain', resume!);
        resume = undefined;
      }
      if (++writes === framesPerTurn) {
        writes = 0;
        await setImmediate();
      }
    }
  } catch (cause) {
    close(cause);
    throw cause;
  } finally {
    signal.removeEventListener('abort', abort);
    reader?.releaseLock();
  }
}

// @ref LLP 0016#shape
/** Turns a Fetch handler into a Node request listener for HTTP/1.1 and HTTP/2. */
export function createNodeHandler(
  handle: (request: Request) => Response | Promise<Response>,
): RequestListener & ((incoming: Http2ServerRequest, outgoing: Http2ServerResponse) => void);
export function createNodeHandler(
  handle: (request: Request) => Response | Promise<Response>,
): RequestListener {
  const direct = transportFor(handle);
  return async (incoming, outgoing) => {
    const http2 =
      incoming.httpVersionMajor === 2
        ? (incoming as IncomingMessage & Http2ServerRequest)
        : undefined;
    const controller = new AbortController();
    const { signal } = controller;
    const abortIfIncomplete = () => {
      if (!outgoing.writableEnded || !outgoing.writableFinished) controller.abort();
    };
    outgoing.once('close', abortIfIncomplete);

    let body: NodeReply['body'] = null;
    let errorStatus = 400;
    let method = incoming.method ?? 'GET';
    try {
      const rawTarget =
        (incoming as IncomingMessage & { originalUrl?: string }).originalUrl ?? incoming.url ?? '/';
      const originForm = rawTarget === '*' || rawTarget.startsWith('/');
      const headers = incoming.headers;
      const protocol =
        incoming.socket && 'encrypted' in incoming.socket && incoming.socket.encrypted
          ? 'https://'
          : 'http://';
      const host = headers[':authority'] ?? headers.host ?? 'localhost';
      const origin = protocol + host;
      const target = rawTarget === '*' ? '/*' : rawTarget;
      const prefix = !originForm
        ? undefined
        : typeof host === 'string' && simpleHost.test(host) && !/xn--/i.test(host)
          ? origin
          : new URL(origin).origin;
      if (!originForm && !URL.canParse(origin)) throw new TypeError('Invalid Host.');

      const bodyBytes = Number(headers['content-length']);
      const declaredBody = bodyBytes > 0 || Boolean(headers['transfer-encoding']);
      const framedBody = http2 ? !http2.stream.endAfterHeaders : declaredBody;
      // NOTE(@kitten): A trailing HTTP/2 DATA frame can be empty. Count it independently of Fetch body eligibility.
      const hasBody =
        framedBody &&
        (declaredBody
          ? method !== 'GET' && method !== 'HEAD'
          : bodyBytes !== 0 && !/^(?:get|head)$/i.test(method));
      let response: NodeReply;
      if (direct) {
        if (method !== 'POST') {
          const checked = checkNodeBody(incoming, bodyBytes, framedBody, direct.maxBodyBytes);
          if (checked) await checked;
        }
        const url = originForm ? target : new URL(target);
        if (typeof url !== 'string' && (url.username || url.password)) {
          throw new TypeError('Credentials in request URL.');
        }
        method = nativeMethod(method, hasBody);
        errorStatus = 500;
        const native = new NodeRunnerRequest(
          incoming,
          method,
          signal,
          bodyBytes,
          framedBody,
          url,
          prefix,
          targetBytes(rawTarget),
        );
        response = await direct.run(native, nodeReply, async () => {
          const consumed = hasBody && method === 'POST';
          const request = fetchRequest(incoming, native.url, method, signal, hasBody, consumed);
          if (consumed) await request.arrayBuffer();
          return request;
        });
      } else {
        const request = fetchRequest(
          incoming,
          prefix === undefined ? target : prefix + target,
          method,
          signal,
          hasBody,
        );
        errorStatus = 500;
        const result = await handle(request);
        const fetchBody = result.body;
        body = fetchBody;
        if (outgoing.destroyed) abortIfIncomplete();
        if (signal.aborted || outgoing.destroyed) return;
        response = fetchReply(result, fetchBody);
      }

      body = response.body;
      if (outgoing.destroyed) abortIfIncomplete();
      if (signal.aborted || outgoing.destroyed) return;

      if (!http2) outgoing.statusMessage = response.statusText;
      outgoing.writeHead(response.status, response.fields as OutgoingHttpHeader[]);

      if (method === 'HEAD' || body === null) outgoing.end();
      else if (typeof body === 'string') outgoing.end(body);
      else {
        const stream = body;
        body = null;
        await writeStream(outgoing, stream, signal);
      }
    } catch (cause) {
      if (!outgoing.destroyed) {
        if (outgoing.headersSent) outgoing.destroy();
        else if (isPayloadTooLarge(cause)) {
          const response = nodeReply(
            413,
            'text/plain; charset=utf-8',
            'The request body is too large.',
            signal,
          );
          outgoing.writeHead(response.status, response.fields as OutgoingHttpHeader[]);
          outgoing.end(method === 'HEAD' ? undefined : (response.body as string));
        } else {
          if (!http2) outgoing.statusMessage = '';
          outgoing.writeHead(errorStatus).end();
        }
      }
    } finally {
      if (outgoing.writableFinished) outgoing.off('close', abortIfIncomplete);
      discard(body, signal.reason);
      incoming.resume();
    }
  };
}
