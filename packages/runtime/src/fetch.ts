// @ref LLP 0016#shape
import type { Runner, HTTPOptions } from './runner';
import { streamBody } from './stream';
import { modernContentType, legacyContentType, transportFor, type Reply } from './transport';
export type { HTTPOptions } from './runner';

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

async function stripHeadBody(response: Response) {
  await response.body?.cancel();
  return new Response(null, { status: response.status, headers: response.headers });
}

/** A Fetch handler accepting caller-owned metadata. */
export type FetchHandler<M = undefined> = (
  request: Request,
  ...args: undefined extends M ? [metadata?: M] : [metadata: M]
) => Promise<Response>;

/** Bind an HTTP endpoint to a prepared runner. */
export function createFetchHandler<M>(runner: Runner<M>, options?: HTTPOptions): FetchHandler<M> {
  const { run } = transportFor(runner, options);
  return ((request: Request, metadata: M) => {
    const response = run(request, fetchReply, metadata);
    return request.method === 'HEAD' ? response.then(stripHeadBody) : response;
  }) as FetchHandler<M>;
}
