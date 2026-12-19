// @ref LLP 0016#scope
import { isPayloadTooLarge, PayloadTooLarge, type RunnerRequest } from './transport';

export interface RequestParameters {
  readonly documentKey: string;
  readonly operationName?: string;
  readonly variables?: Readonly<Record<string, unknown>>;
}

export class HTTPRequestError extends Error {
  constructor(
    readonly status: 400 | 415 | 422,
    message: string,
  ) {
    super(message);
  }
}

const mediaParameter =
  /\s*;\s*([!#$%&'*+.^_`|~0-9a-z-]+)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([!#$%&'*+.^_`|~0-9a-z-]+))/iy;
let utf8: TextDecoder | undefined;

function acceptsJSON(header: string): boolean {
  if (header === 'application/json') return true;

  const contentType = header.trim();
  const parameters = contentType.indexOf(';');
  const type = parameters < 0 ? contentType : contentType.slice(0, parameters).trimEnd();
  if (type.toLowerCase() !== 'application/json') return false;
  if (parameters < 0) return true;

  mediaParameter.lastIndex = parameters;
  while (mediaParameter.lastIndex < contentType.length) {
    const match = mediaParameter.exec(contentType);
    if (!match) return false;
    const [, key, quoted, token] = match;
    if (
      key.toLowerCase() === 'charset' &&
      (token ?? quoted.replace(/\\(.)/g, '$1')).toLowerCase() !== 'utf-8'
    ) {
      return false;
    }
  }

  return true;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function assertParameters(value: unknown, trusted: boolean): RequestParameters {
  if (!isObject(value)) throw new HTTPRequestError(422, 'Expected a GraphQL request object.');

  const documentKey = trusted ? value.documentId : value.query;
  const { operationName, variables, extensions } = value;
  if (
    typeof documentKey !== 'string' ||
    (trusted && (!documentKey || Object.hasOwn(value, 'query')))
  ) {
    throw new HTTPRequestError(
      422,
      trusted ? 'Expected a nonempty documentId and no query.' : 'Expected a query string.',
    );
  }
  if (operationName != null && typeof operationName !== 'string') {
    throw new HTTPRequestError(422, 'The operationName parameter must be a string or null.');
  }
  if (variables != null && !isObject(variables)) {
    throw new HTTPRequestError(422, 'The variables parameter must be an object or null.');
  }
  if (extensions != null && !isObject(extensions)) {
    throw new HTTPRequestError(422, 'The extensions parameter must be an object or null.');
  }
  return {
    documentKey,
    operationName: operationName ?? undefined,
    variables: variables ?? undefined,
  };
}

function getObject(search: URLSearchParams, key: string): Record<string, unknown> | undefined {
  const text = search.get(key);
  if (!text) return undefined;

  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new HTTPRequestError(422, 'Invalid JSON in the ' + key + ' parameter.');
  }
  if (!isObject(value)) {
    throw new HTTPRequestError(422, 'The ' + key + ' parameter must be an object.');
  }
  return value;
}

const isBun =
  typeof (globalThis as { Bun?: unknown }).Bun === 'object' &&
  (globalThis as { Bun?: unknown }).Bun !== null;

function isFixedContentLength(header: string | null): boolean {
  if (!header || header.length > 16) return false;
  let value = 0;
  for (let i = 0; i < header.length; i++) {
    const digit = header.charCodeAt(i) - 48;
    if (digit < 0 || digit > 9) return false;
    value = value * 10 + digit;
  }
  return Number.isSafeInteger(value);
}

// @ref LLP 0018#adapter
function hasBunFixedBodyFrame(
  request: Request,
  contentLength: string | null,
  host: unknown,
): boolean {
  if (!isBun || typeof host !== 'object' || host === null || !isFixedContentLength(contentLength)) {
    return false;
  }
  const server = host as {
    readonly [Symbol.toStringTag]?: unknown;
    requestIP?: (request: Request) => unknown;
  };
  try {
    const tag = server[Symbol.toStringTag];
    if (
      (tag !== 'HTTPServer' &&
        tag !== 'HTTPSServer' &&
        tag !== 'DebugHTTPServer' &&
        tag !== 'DebugHTTPSServer') ||
      typeof server.requestIP !== 'function' ||
      request.headers.get('transfer-encoding') !== null
    ) {
      return false;
    }
    // NOTE(@kitten): requestIP is non-null only for direct Bun.serve wire requests, not synthetic or cloned Requests.
    return server.requestIP(request) != null;
  } catch {
    return false;
  }
}

async function readFetchBody(
  request: Request,
  maxBytes: number,
  discard = false,
): Promise<ArrayBuffer | Uint8Array<ArrayBufferLike> | undefined> {
  const reader = request.body?.getReader();
  if (!reader) return;

  let first: Uint8Array | undefined;
  let chunks: Uint8Array[] | undefined;
  let bytes = 0;
  try {
    for (;;) {
      const step = await reader.read();
      if (step.done) break;
      if ((bytes += step.value.byteLength) > maxBytes) {
        void reader.cancel().catch(() => {});
        throw new PayloadTooLarge();
      }
      if (discard) continue;
      if (!first) first = step.value;
      else (chunks ??= [first]).push(step.value);
    }
  } finally {
    reader.releaseLock();
  }
  if (!chunks) return first;

  const body = new Uint8Array(bytes);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }

  return body.buffer;
}

export function checkRequestBody(
  request: RunnerRequest | Request,
  maxBytes: number,
  host?: unknown,
): void | Promise<unknown> {
  if ('readBody' in request) return request.checkBody(maxBytes);
  const contentLength = request.headers.get('content-length');
  if (Number(contentLength) > maxBytes) throw new PayloadTooLarge();
  if (maxBytes === Infinity || hasBunFixedBodyFrame(request, contentLength, host)) return;
  if (request.body !== null) return readFetchBody(request, maxBytes, true);
}

function searchParams(url: string | URL): URLSearchParams {
  if (typeof url !== 'string') return url.searchParams;

  const start = url.indexOf('?');
  const end = url.indexOf('#');
  if (start < 0 || (end >= 0 && end < start)) return new URLSearchParams();

  const query = url.slice(start, end < 0 ? undefined : end);
  // NOTE(@kitten): Preserve URL normalization of raw whitespace and non-ASCII request targets.
  return /[^!-~]/.test(query) ? new URL(url).searchParams : new URLSearchParams(query);
}

export async function readParameters(
  request: RunnerRequest | Request,
  trusted: boolean,
  maxBodyBytes: number,
  host?: unknown,
  batching = false,
): Promise<RequestParameters | unknown[]> {
  if (request.method !== 'POST') {
    const search = searchParams(request.url);
    if (trusted && (search.has('query') || search.getAll('documentId').length !== 1)) {
      throw new HTTPRequestError(422, 'Expected one documentId and no query.');
    }

    const documentKey = search.get(trusted ? 'documentId' : 'query');
    const operationName = search.get('operationName') || undefined;
    const variables = getObject(search, 'variables');
    getObject(search, 'extensions');
    if (documentKey === null || (trusted && !documentKey)) {
      throw new HTTPRequestError(
        422,
        trusted ? 'Expected a nonempty documentId.' : 'Expected a query string.',
      );
    }
    return { documentKey, operationName, variables };
  }

  const encoding = request.headers.get('content-encoding');
  if (
    !acceptsJSON(request.headers.get('content-type') ?? '') ||
    (encoding !== null && encoding.toLowerCase() !== 'identity')
  ) {
    await checkRequestBody(request, maxBodyBytes, host);
    throw new HTTPRequestError(415, 'Expected a UTF-8 application/json request body.');
  }
  let value: unknown;
  const direct = 'readBody' in request;
  let contentLength: string | null = null;
  if (direct) {
    if ((request.bodyBytes ?? Number(request.headers.get('content-length'))) > maxBodyBytes) {
      throw new PayloadTooLarge();
    }
  } else {
    contentLength = request.headers.get('content-length');
    if (Number(contentLength) > maxBodyBytes) throw new PayloadTooLarge();
  }
  const framed =
    !direct && maxBodyBytes !== Infinity && hasBunFixedBodyFrame(request, contentLength, host);
  try {
    const raw = await (direct
      ? request.readBody(maxBodyBytes)
      : maxBodyBytes === Infinity || framed
        ? request.arrayBuffer()
        : readFetchBody(request, maxBodyBytes));
    if (framed && typeof raw !== 'string' && raw && raw.byteLength > maxBodyBytes) {
      throw new PayloadTooLarge();
    }
    value = JSON.parse(
      typeof raw === 'string'
        ? raw
        : (utf8 ??= new TextDecoder('utf-8', { fatal: true })).decode(raw),
    );
  } catch (cause) {
    if (isPayloadTooLarge(cause)) throw cause;
    throw new HTTPRequestError(400, 'The request body is not valid UTF-8 JSON.');
  }
  return batching && Array.isArray(value) ? value : assertParameters(value, trusted);
}
