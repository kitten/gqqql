import { Buffer } from 'node:buffer';
import type { IncomingMessage, RequestListener, ServerResponse } from 'node:http';
import { transportFor, type Reply, type RunnerBody } from './transport';

const empty = new Uint8Array(0);

function requestBody(incoming: IncomingMessage): ReadableStream<Uint8Array> {
  const chunks = incoming.iterator({ destroyOnReturn: false });
  return new ReadableStream({
    async pull(controller) {
      const chunk = await chunks.next();
      if (chunk.done) controller.close();
      else controller.enqueue(chunk.value);
    },
    cancel() {
      incoming.resume();
      void chunks.return?.().catch(() => {});
    },
  }, { highWaterMark: 0 });
}

function readBody(incoming: IncomingMessage): Promise<AllowSharedBufferSource> {
  if (incoming.readableFlowing !== null || incoming.readableEnded || incoming.destroyed) {
    return readBodyIterator(incoming);
  }
  return new Promise((resolve, reject) => {
    let first: Buffer | undefined;
    let chunks: Buffer[] | undefined;
    const collect = (chunk: Buffer) => {
      if (!first) first = chunk;
      else (chunks ??= [first]).push(chunk);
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
        resolve(chunks ? Buffer.concat(chunks) : first ?? empty);
      } catch (cause) {
        reject(cause);
      }
    };
    const fail = (cause: Error) => {
      cleanup();
      reject(cause);
    };
    const close = () => fail(new Error('The request closed before the body was read.'));
    incoming.once('end', end);
    incoming.once('close', close);
    incoming.once('error', fail);
    incoming.on('data', collect);
  });
}

async function readBodyIterator(incoming: IncomingMessage): Promise<AllowSharedBufferSource> {
  let first: Buffer | undefined;
  let chunks: Buffer[] | undefined;
  for await (const chunk of incoming.iterator({ destroyOnReturn: false })) {
    if (!first) first = chunk;
    else (chunks ??= [first]).push(chunk);
  }
  return chunks ? Buffer.concat(chunks) : first ?? empty;
}

function requestTarget(incoming: IncomingMessage & { originalUrl?: string }): string {
  const target = incoming.originalUrl ?? incoming.url ?? '/';
  const protocol = 'encrypted' in incoming.socket && incoming.socket.encrypted
    ? 'https' : 'http';
  const origin = new URL(`${protocol}://${incoming.headers.host ?? 'localhost'}`).origin;
  return target === '*' ? `${origin}/*` : target.startsWith('/') ? origin + target : target;
}

const methodToken = /^[!#$%&'*+.^_`|~0-9a-z-]+$/i;
const httpWhitespace = /^[\t\n\r ]+|[\t\n\r ]+$/g;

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
  return upper === 'DELETE' || upper === 'OPTIONS' || upper === 'POST' || upper === 'PUT' ? upper : method;
}

function normalizeHeader(value: string): string {
  return value.charCodeAt(0) <= 32 || value.charCodeAt(value.length - 1) <= 32
    ? value.replace(httpWhitespace, '') : value;
}

function fetchRequest(
  incoming: IncomingMessage, url: string | URL, method: string, signal: AbortSignal, hasBody: boolean,
  consumed = false,
): Request {
  const headers = new Headers();
  for (const [name, values] of Object.entries(incoming.headers)) {
    if (Array.isArray(values)) {
      for (const value of values) headers.append(name, value);
    } else if (values !== undefined) {
      headers.set(name, values);
    }
  }
  const init: RequestInit & { duplex?: 'half' } = { method, headers, signal };
  if (hasBody) {
    init.body = consumed ? new ReadableStream({ start: controller => controller.close() }) : requestBody(incoming);
    init.duplex = 'half';
  }
  return new Request(url, init);
}

interface NodeReply {
  readonly status: number;
  readonly statusText: string;
  readonly fields: string[];
  readonly body: RunnerBody | Response['body'];
}

const nodeReply: Reply<NodeReply> = (status, contentType, body, _signal, allowed) => {
  const fields = allowed === undefined ? [] : ['allow', allowed];
  fields.push('cache-control', 'no-store', 'content-type', contentType, 'vary', 'Accept');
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
    void body[Symbol.asyncIterator]().return?.().catch(() => {});
  }
}

function writeChunk(outgoing: ServerResponse, chunk: Uint8Array, signal: AbortSignal, borrowed: boolean): Promise<void> {
  return new Promise((resolve, reject) => {
    const finish = (error?: unknown) => {
      outgoing.off('drain', drain);
      signal.removeEventListener('abort', abort);
      if (error == null) resolve();
      else reject(error);
    };
    const drain = () => finish();
    const abort = () => finish(signal.reason);
    if (signal.aborted) {
      abort();
      return;
    }
    signal.addEventListener('abort', abort, { once: true });
    // NOTE(@kitten): A corked write can flush without emitting drain.
    try {
      if (!outgoing.write(chunk, finish) && !borrowed) outgoing.once('drain', drain);
    } catch (cause) {
      finish(cause);
    }
  });
}

async function writeStream(
  outgoing: ServerResponse, body: Exclude<NodeReply['body'], string | null>, signal: AbortSignal,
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
  const abort = () => close(signal.reason);
  if (signal.aborted) abort();
  else signal.addEventListener('abort', abort, { once: true });
  try {
    outgoing.flushHeaders();
    while (!signal.aborted) {
      const chunk = await (reader ? reader.read() : iterator!.next());
      if (signal.aborted) return;
      if (chunk.done) {
        done = true;
        outgoing.end();
        return;
      }
      await writeChunk(outgoing, chunk.value, signal, reader !== undefined);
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
export function createNodeHandler(
  handle: (request: Request) => Response | Promise<Response>,
): RequestListener {
  const direct = transportFor(handle);
  return async (incoming, outgoing) => {
    const controller = new AbortController();
    const { signal } = controller;
    const abortIfIncomplete = () => {
      if (!outgoing.writableFinished) controller.abort();
    };
    outgoing.once('close', abortIfIncomplete);

    let body: NodeReply['body'] = null;
    let errorStatus = 400;
    let method = incoming.method ?? 'GET';
    try {
      const target = requestTarget(incoming);
      const hasBody = method !== 'GET' && method !== 'HEAD' &&
        (Number(incoming.headers['content-length']) > 0 || Boolean(incoming.headers['transfer-encoding']));
      let response: NodeReply;
      if (direct) {
        const url = new URL(target);
        if (url.username || url.password) throw new TypeError('Credentials in request URL.');
        method = nativeMethod(method, hasBody);
        errorStatus = 500;
        const headers = incoming.headers;
        response = await direct({
          method, url, signal,
          headers: {
            get(name) {
              const value = headers[name.toLowerCase()];
              if (Array.isArray(value)) return value.length ? value.map(normalizeHeader).join(', ') : null;
              return value === undefined ? null : normalizeHeader(value);
            },
          },
          arrayBuffer: () => hasBody ? readBody(incoming) : Promise.resolve(empty),
        }, nodeReply, async () => {
          const consumed = hasBody && method === 'POST';
          const request = fetchRequest(incoming, url, method, signal, hasBody, consumed);
          if (consumed) await request.arrayBuffer();
          return request;
        });
      } else {
        const request = fetchRequest(incoming, target, method, signal, hasBody);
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

      outgoing.statusMessage = response.statusText;
      outgoing.writeHead(response.status, response.fields);

      if (method === 'HEAD' || body === null) outgoing.end();
      else if (typeof body === 'string') outgoing.end(body);
      else {
        const stream = body;
        body = null;
        await writeStream(outgoing, stream, signal);
      }
    } catch {
      if (!outgoing.destroyed) {
        if (outgoing.headersSent) outgoing.destroy();
        else {
          outgoing.statusMessage = '';
          outgoing.writeHead(errorStatus).end();
        }
      }
    } finally {
      discard(body, signal.reason);
      incoming.resume();
    }
  };
}
