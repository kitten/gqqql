// @ref LLP 0016#scope
import type { RunnerRequest } from './transport';

export interface RequestParameters {
  readonly documentKey: string;
  readonly operationName?: string;
  readonly variables?: Readonly<Record<string, unknown>>;
}

export class HTTPRequestError extends Error {
  constructor(readonly status: 400 | 415 | 422, message: string) {
    super(message);
  }
}

const mediaParameter = /\s*;\s*([!#$%&'*+.^_`|~0-9a-z-]+)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([!#$%&'*+.^_`|~0-9a-z-]+))/iy;
const utf8 = new TextDecoder('utf-8', { fatal: true });

function acceptsJSON(header: string): boolean {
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
    if (key.toLowerCase() === 'charset' &&
        (token ?? quoted.replace(/\\(.)/g, '$1')).toLowerCase() !== 'utf-8') return false;
  }
  return true;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function assertParameters(value: unknown, trusted: boolean): RequestParameters {
  if (!isObject(value) ||
      (trusted
        ? Object.hasOwn(value, 'query') || typeof value.documentId !== 'string' || !value.documentId
        : typeof value.query !== 'string') ||
      (value.operationName != null && typeof value.operationName !== 'string') ||
      (value.variables != null && !isObject(value.variables)) ||
      (value.extensions != null && !isObject(value.extensions))) {
    throw new HTTPRequestError(422, 'Invalid GraphQL request parameters.');
  }
  return {
    documentKey: (trusted ? value.documentId : value.query) as string,
    operationName: value.operationName ?? undefined,
    variables: value.variables ?? undefined,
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
  if (!isObject(value)) throw new HTTPRequestError(422, 'The ' + key + ' parameter must be an object.');
  return value;
}

export async function readParameters(request: RunnerRequest, trusted = false): Promise<RequestParameters> {
  if (request.method !== 'POST') {
    const url = request.url;
    const search = (typeof url === 'string' ? new URL(url) : url).searchParams;
    if (trusted && (search.has('query') || search.getAll('documentId').length !== 1)) {
      throw new HTTPRequestError(422, 'Expected one documentId and no query.');
    }
    return assertParameters({
      ...(trusted ? { documentId: search.get('documentId') } : { query: search.get('query') }),
      operationName: search.get('operationName') || undefined,
      variables: getObject(search, 'variables'),
      extensions: getObject(search, 'extensions'),
    }, trusted);
  }

  const encoding = request.headers.get('Content-Encoding');
  if (!acceptsJSON(request.headers.get('Content-Type') ?? '') ||
      (encoding !== null && encoding.toLowerCase() !== 'identity')) {
    throw new HTTPRequestError(415, 'Expected a UTF-8 application/json request body.');
  }
  let value: unknown;
  try {
    value = JSON.parse(utf8.decode(await request.arrayBuffer()));
  } catch {
    throw new HTTPRequestError(400, 'The request body is not valid UTF-8 JSON.');
  }
  return assertParameters(value, trusted);
}
