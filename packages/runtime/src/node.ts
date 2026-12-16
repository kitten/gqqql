import { Buffer } from 'node:buffer';
import type {
  IncomingMessage,
  OutgoingHttpHeader,
  RequestListener,
  ServerResponse,
} from 'node:http';
import type { Http2ServerRequest, Http2ServerResponse } from 'node:http2';
import {
  framesPerTurn,
  legacyContentType,
  modernContentType,
  isPayloadTooLarge,
  PayloadTooLarge,
  transportFor,
  yieldToHost,
  type AbortWatcher,
  type Reply,
  type RunnerBody,
  type RunnerRequest,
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

class NodeRunnerRequest implements RunnerRequest, AbortWatcher {
  readonly headers: NodeHeaders;
  private controller?: AbortController;
  private closeListener?: () => void;
  private abortListeners?: (() => void) | Set<() => void>;
  private abortedState = false;

  constructor(
    private readonly incoming: IncomingMessage,
    private readonly outgoing: ServerResponse,
    readonly method: string,
    readonly bodyBytes: number,
    private readonly framedBody: boolean,
    private readonly target: string | URL,
    private readonly origin: string | undefined,
    private readonly host: string | undefined,
    readonly targetBytes: number,
  ) {
    this.headers = new NodeHeaders(incoming.headers);
  }

  get cancellation(): AbortWatcher {
    return this;
  }

  get aborted(): boolean {
    return this.abortedState || this.outgoing.destroyed;
  }

  get reason(): unknown {
    return this.aborted ? this.signal.reason : undefined;
  }

  get signal(): AbortSignal {
    this.watchClose();
    return this.executionSignal();
  }

  executionSignal(): AbortSignal {
    if (!this.controller) {
      this.controller = new AbortController();
      if (this.aborted) this.controller.abort();
    }
    return this.controller.signal;
  }

  watchClose(): void {
    if (this.abortedState) return;
    if (this.outgoing.destroyed) {
      this.triggerAbort();
      return;
    }
    if (this.closeListener) return;

    const abortIfIncomplete = () => this.abortIfIncomplete();
    this.closeListener = abortIfIncomplete;
    this.outgoing.once('close', abortIfIncomplete);
  }

  abortIfIncomplete(): void {
    if (!this.outgoing.writableEnded || !this.outgoing.writableFinished) {
      this.triggerAbort();
    }
  }

  unwatchClose(): void {
    if (this.closeListener && this.outgoing.writableFinished) {
      this.outgoing.off('close', this.closeListener);
      this.closeListener = undefined;
    }
  }

  addEventListener(_type: 'abort', abort: () => void): void {
    const listeners = this.abortListeners;
    if (!listeners) this.abortListeners = abort;
    else if (typeof listeners !== 'function') listeners.add(abort);
    else if (listeners !== abort) this.abortListeners = new Set([listeners, abort]);
  }

  removeEventListener(_type: 'abort', abort: () => void): void {
    const listeners = this.abortListeners;
    if (listeners === abort) this.abortListeners = undefined;
    else if (listeners && typeof listeners !== 'function') listeners.delete(abort);
  }

  private triggerAbort(): void {
    if (this.abortedState) return;
    this.abortedState = true;
    this.controller?.abort();
    const listeners = this.abortListeners;
    this.abortListeners = undefined;
    if (typeof listeners === 'function') listeners();
    else if (listeners) for (const listener of listeners) listener();
  }

  get url(): string | URL {
    if (this.origin === undefined) return this.target;
    return this.host === undefined
      ? this.origin + this.target
      : this.origin + this.host + this.target;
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

function isAsciiAlpha(code: number): boolean {
  const lower = code | 32;
  return lower >= 97 && lower <= 122;
}

function isSimplePort(host: string, start: number): boolean {
  const length = host.length - start;
  if (length < 1 || length > 5 || (length > 1 && host.charCodeAt(start) === 48)) return false;

  let port = 0;
  for (let i = start; i < host.length; i++) {
    const digit = host.charCodeAt(i) - 48;
    if (digit < 0 || digit > 9) return false;
    port = port * 10 + digit;
  }

  return port <= 65535;
}

function isSimpleIPv4(host: string, end: number): boolean {
  if (end < 7 || end > 15) return false;

  let dots = 0;
  let octet = 0;
  let digits = 0;
  for (let i = 0; i < end; i++) {
    const code = host.charCodeAt(i);
    if (code === 46) {
      if (digits === 0 || dots === 3) return false;
      dots++;
      octet = 0;
      digits = 0;
    } else {
      const digit = code - 48;
      if (digit < 0 || digit > 9 || (digits === 1 && octet === 0)) return false;
      octet = octet * 10 + digit;
      if (octet > 255) return false;
      digits++;
    }
  }

  return dots === 3 && digits > 0;
}

function isSimpleDomain(host: string, end: number): boolean {
  let labelStart = 0;
  for (let i = 0; i < end; i++) {
    const code = host.charCodeAt(i);
    if (code === 46) {
      if (i === labelStart) return false;
      labelStart = i + 1;
    } else {
      const lower = code | 32;
      if (!((lower >= 97 && lower <= 122) || (code >= 48 && code <= 57) || code === 45)) {
        return false;
      }
      if (
        i === labelStart &&
        i + 3 < end &&
        lower === 120 &&
        (host.charCodeAt(i + 1) | 32) === 110 &&
        host.charCodeAt(i + 2) === 45 &&
        host.charCodeAt(i + 3) === 45
      ) {
        return false;
      }
    }
  }

  return labelStart < end && isAsciiAlpha(host.charCodeAt(labelStart));
}

// NOTE(@kitten): Leave non-canonical IPv4/IPv6, IDNA labels and non-standard ports to URL.
function isSimpleHost(host: string): boolean {
  if (!host) return false;

  const first = host.charCodeAt(0);
  if (first === 91) {
    if (
      host.length >= 5 &&
      host.charCodeAt(1) === 58 &&
      host.charCodeAt(2) === 58 &&
      host.charCodeAt(3) === 49 &&
      host.charCodeAt(4) === 93
    ) {
      return host.length === 5 || (host.charCodeAt(5) === 58 && isSimplePort(host, 6));
    }
    return false;
  }

  const colon = host.indexOf(':');
  const end = colon < 0 ? host.length : colon;
  if (end === 0 || (colon >= 0 && !isSimplePort(host, colon + 1))) return false;
  if (first >= 48 && first <= 57 && isSimpleIPv4(host, end)) return true;
  return isSimpleDomain(host, end);
}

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
        await yieldToHost();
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
    let controller: AbortController | undefined;
    let abortIfIncomplete: (() => void) | undefined;
    if (!direct) {
      const owned = new AbortController();
      controller = owned;
      abortIfIncomplete = () => {
        if (!outgoing.writableEnded || !outgoing.writableFinished) owned.abort();
      };
      outgoing.once('close', abortIfIncomplete);
    }

    let native: NodeRunnerRequest | undefined;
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
      const simple = typeof host === 'string' && isSimpleHost(host);
      const target = rawTarget === '*' ? '/*' : rawTarget;
      let prefix: string | undefined;
      let simpleHostName: string | undefined;
      if (originForm) {
        if (simple) {
          prefix = protocol;
          simpleHostName = host;
        } else {
          prefix = new URL(protocol + host).origin;
        }
      } else if (!simple && !URL.canParse(protocol + host)) {
        throw new TypeError('Invalid Host.');
      }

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
        native = new NodeRunnerRequest(
          incoming,
          outgoing,
          method,
          bodyBytes,
          framedBody,
          url,
          prefix,
          simpleHostName,
          targetBytes(rawTarget),
        );
        const current = native;
        response = await direct.run(current, nodeReply, async () => {
          const consumed = hasBody && method === 'POST';
          const request = fetchRequest(
            incoming,
            current.url,
            method,
            current.signal,
            hasBody,
            consumed,
          );
          if (consumed) await request.arrayBuffer();
          return request;
        });
      } else {
        const signal = controller!.signal;
        const request = fetchRequest(
          incoming,
          prefix === undefined
            ? target
            : simpleHostName === undefined
              ? prefix + target
              : prefix + simpleHostName + target,
          method,
          signal,
          hasBody,
        );
        errorStatus = 500;
        const result = await handle(request);
        const fetchBody = result.body;
        body = fetchBody;
        if (outgoing.destroyed) abortIfIncomplete!();
        if (signal.aborted || outgoing.destroyed) return;
        response = fetchReply(result, fetchBody);
      }

      body = response.body;
      if (outgoing.destroyed) {
        if (native) native.abortIfIncomplete();
        else abortIfIncomplete!();
      }
      if ((native ? native.aborted : controller!.signal.aborted) || outgoing.destroyed) return;

      if (!http2) outgoing.statusMessage = response.statusText;
      outgoing.writeHead(response.status, response.fields as OutgoingHttpHeader[]);

      if (method === 'HEAD' || body === null) outgoing.end();
      else if (typeof body === 'string') outgoing.end(body);
      else {
        const stream = body;
        body = null;
        await writeStream(outgoing, stream, native ? native.signal : controller!.signal);
      }
    } catch (cause) {
      if (!outgoing.destroyed) {
        if (outgoing.headersSent) outgoing.destroy();
        else if (isPayloadTooLarge(cause)) {
          const response = nodeReply(
            413,
            'text/plain; charset=utf-8',
            'The request body is too large.',
          );
          outgoing.writeHead(response.status, response.fields as OutgoingHttpHeader[]);
          outgoing.end(method === 'HEAD' ? undefined : (response.body as string));
        } else {
          if (!http2) outgoing.statusMessage = '';
          outgoing.writeHead(errorStatus).end();
        }
      }
    } finally {
      if (native) native.unwatchClose();
      else if (abortIfIncomplete && outgoing.writableFinished) {
        outgoing.off('close', abortIfIncomplete);
      }
      if (body && typeof body !== 'string') {
        discard(body, native ? native.reason : controller!.signal.reason);
      }
      incoming.resume();
    }
  };
}
