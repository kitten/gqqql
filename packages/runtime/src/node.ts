import type { Runner, HTTPOptions } from './runner';
import { Buffer } from 'node:buffer';
import type { IncomingMessage, OutgoingHttpHeader, ServerResponse } from 'node:http';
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

const utf8 = new TextDecoder('utf-8', { fatal: true });

function decodeNodeUtf8(chunk: Buffer | Uint8Array): string {
  if (chunk.byteLength === 0) return '';
  if (!Buffer.isBuffer(chunk) || chunk[0] === 0xef) return utf8.decode(chunk);
  const text = chunk.toString('utf8');
  return text.includes('\ufffd') ? utf8.decode(chunk) : text;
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
    const field = raw[i];
    if (field.length === 14) {
      if (field === 'content-length' || field.toLowerCase() === 'content-length') {
        if (found || Number(raw[i + 1]) !== length) return false;
        found = true;
      }
    } else if (field.length === 17) {
      if (field === 'transfer-encoding' || field.toLowerCase() === 'transfer-encoding') {
        return false;
      }
    }
  }

  return found;
}

function detachBody(
  incoming: IncomingMessage,
  onData: (chunk: Buffer) => void,
  onEnd: () => void,
  onFail: (cause?: Error) => void,
): void {
  incoming.off('data', onData);
  incoming.off('end', onEnd);
  incoming.off('error', onFail);
  incoming.off('close', onFail);
}

function readBody(incoming: IncomingMessage, maxBytes: number, framed: boolean): Promise<string> {
  if (incoming.readableFlowing !== null || incoming.readableEnded || incoming.destroyed) {
    return readBodyIterator(incoming, maxBytes, framed);
  }
  return new Promise((resolve, reject) => {
    let first: Buffer | undefined;
    let chunks: Buffer[] | undefined;
    let bytes = 0;
    const onData = (chunk: Buffer) => {
      if (!framed && (bytes += chunk.byteLength) > maxBytes) {
        detachBody(incoming, onData, onEnd, onFail);
        first = chunks = undefined;
        incoming.resume();
        reject(new PayloadTooLarge());
        return;
      }
      if (!first) first = chunk;
      else (chunks ??= [first]).push(chunk);
    };
    const onEnd = () => {
      detachBody(incoming, onData, onEnd, onFail);
      const single = first;
      const list = chunks;
      first = chunks = undefined;
      try {
        resolve(
          list
            ? decodeNodeUtf8(Buffer.concat(list, framed ? undefined : bytes))
            : single
              ? decodeNodeUtf8(single)
              : '',
        );
      } catch (cause) {
        reject(cause);
      }
    };
    const onFail = (cause?: Error) => {
      detachBody(incoming, onData, onEnd, onFail);
      first = chunks = undefined;
      reject(cause ?? new Error('The request closed before the body was read.'));
    };
    incoming.on('end', onEnd);
    incoming.on('close', onFail);
    incoming.on('error', onFail);
    incoming.on('data', onData);
  });
}

async function readBodyIterator(
  incoming: IncomingMessage,
  maxBytes: number,
  framed: boolean,
): Promise<string> {
  let first: Buffer | undefined;
  let chunks: Buffer[] | undefined;
  let bytes = 0;
  for await (const chunk of incoming.iterator({ destroyOnReturn: false })) {
    if (!framed && (bytes += chunk.byteLength) > maxBytes) throw new PayloadTooLarge();
    if (!first) first = chunk;
    else (chunks ??= [first]).push(chunk);
  }

  return chunks
    ? decodeNodeUtf8(Buffer.concat(chunks, framed ? undefined : bytes))
    : first
      ? decodeNodeUtf8(first)
      : '';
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

class NodeRunnerRequest implements RunnerRequest, AbortWatcher {
  readonly headers = this;
  readonly cancellation = this;
  private controller?: AbortController;
  private closeListener?: () => void;
  private abortListeners?: (() => void) | Set<() => void>;
  private abortedState = false;

  constructor(
    private readonly incoming: IncomingMessage,
    private readonly outgoing: ServerResponse,
    private readonly stream: Http2ServerRequest['stream'] | undefined,
    readonly method: string,
    readonly bodyBytes: number,
    private readonly framedBody: boolean,
    private readonly target: string | URL,
    private readonly origin: string | undefined,
    readonly targetBytes: number,
  ) {}

  get(name: string): string | null {
    const headers = this.incoming.headers;
    const value = headers[name] ?? headers[name.toLowerCase()];
    if (value === undefined) return null;
    if (typeof value === 'string') return normalizeHeader(value);
    return value.length ? value.map(normalizeHeader).join(', ') : null;
  }

  private get closed(): boolean {
    return this.stream ? this.stream.destroyed || this.stream.closed : this.outgoing.destroyed;
  }

  get aborted(): boolean {
    return (
      this.abortedState ||
      (this.closed && (!this.outgoing.writableEnded || !this.outgoing.writableFinished))
    );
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
    if (this.closed) {
      this.abortIfIncomplete();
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
    return this.origin === undefined ? this.target : this.origin + this.target;
  }

  readBody(maxBytes: number): Promise<string> {
    if (!this.framedBody) return Promise.resolve('');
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

const simpleDomain = /^(?:[a-z0-9-]+\.)*[a-z][a-z0-9-]*$/i;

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

// NOTE(@kitten): Leave non-canonical IPv4, non-loopback IPv6, IDNA labels and empty, leading-zero or invalid ports to URL.
function isSimpleHost(host: string): boolean {
  if (!host) return false;

  if (host.startsWith('[::1]')) {
    return host.length === 5 || (host.charCodeAt(5) === 58 && isSimplePort(host, 6));
  }

  const colon = host.indexOf(':');
  const end = colon < 0 ? host.length : colon;
  if (end === 0 || (colon >= 0 && !isSimplePort(host, colon + 1))) return false;

  const first = host.charCodeAt(0);
  if (first >= 48 && first <= 57 && isSimpleIPv4(host, end)) return true;

  const name = colon < 0 ? host : host.slice(0, end);
  return simpleDomain.test(name) && !/xn--/i.test(name);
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

interface NodeReply {
  readonly status: number;
  readonly fields: readonly string[];
  readonly body: RunnerBody;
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
  return { status, fields, body };
};

async function writeStream(
  outgoing: ServerResponse,
  body: Exclude<NodeReply['body'], string | null>,
  signal: AbortSignal,
): Promise<void> {
  const iterator = body[Symbol.asyncIterator]();
  let done = false;
  const close = () => {
    if (done) return;
    done = true;
    void iterator.return?.().catch(() => {});
  };
  let resume: (() => void) | undefined;
  const abort = () => {
    close();
    resume?.();
  };
  if (signal.aborted) abort();
  else signal.addEventListener('abort', abort, { once: true });
  try {
    outgoing.flushHeaders();
    let writes = 0;
    while (!done) {
      const chunk = await iterator.next();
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
          if (!outgoing.write(chunk.value, written)) outgoing.once('drain', resolve);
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
    close();
    throw cause;
  } finally {
    signal.removeEventListener('abort', abort);
  }
}

// @ref LLP 0016#shape
type MetadataArgs<M> = undefined extends M ? [metadata?: M] : [metadata: M];

/** HTTP/1.1 and HTTP/2 listeners for the same endpoint. */
export interface NodeHandler<M = undefined> {
  (incoming: IncomingMessage, outgoing: ServerResponse, ...args: MetadataArgs<M>): void;
  (incoming: Http2ServerRequest, outgoing: Http2ServerResponse, ...args: MetadataArgs<M>): void;
}

/** Bind a native Node HTTP endpoint to a prepared runner. */
export function createNodeHandler<M>(runner: Runner<M>, options?: HTTPOptions): NodeHandler<M> {
  const direct = transportFor(runner, options);
  return (async (incoming: IncomingMessage, outgoing: ServerResponse, metadata: M) => {
    const http2 =
      incoming.httpVersionMajor === 2
        ? (incoming as IncomingMessage & Http2ServerRequest)
        : undefined;
    let native: NodeRunnerRequest | undefined;
    let body: RunnerBody | null = null;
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
      const prefix = !originForm
        ? undefined
        : simple
          ? protocol + host
          : new URL(protocol + host).origin;
      if (!originForm && !simple && !URL.canParse(protocol + host)) {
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
        http2?.stream,
        method,
        bodyBytes,
        framedBody,
        url,
        prefix,
        targetBytes(rawTarget),
      );
      const response = await direct.run(native, nodeReply, metadata);
      body = response.body;
      const closed = http2 ? http2.stream.destroyed || http2.stream.closed : outgoing.destroyed;
      if (closed) native.abortIfIncomplete();
      if (native.aborted || closed) return;

      outgoing.writeHead(response.status, response.fields as OutgoingHttpHeader[]);

      if (method === 'HEAD' || body === null) outgoing.end();
      else if (typeof body === 'string') outgoing.end(body);
      else {
        const stream = body;
        body = null;
        await writeStream(outgoing, stream, native.signal);
      }
    } catch (cause) {
      const closed = http2 ? http2.stream.destroyed || http2.stream.closed : outgoing.destroyed;
      if (!closed) {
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
      native?.unwatchClose();
      if (body && typeof body !== 'string') {
        void body[Symbol.asyncIterator]()
          .return?.()
          .catch(() => {});
      }
      if (!incoming.readableEnded && !incoming.destroyed) incoming.resume();
    }
  }) as unknown as NodeHandler<M>;
}
