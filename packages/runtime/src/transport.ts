// @ref LLP 0016#shape
export const modernContentType = 'application/graphql-response+json; charset=utf-8';
export const legacyContentType = 'application/json; charset=utf-8';

export const framesPerTurn = 256;

export function yieldToHost(): Promise<void> {
  return new Promise(resolve => {
    if (typeof setImmediate === 'function') setImmediate(resolve);
    else setTimeout(resolve, 0);
  });
}

export interface RunnerRequest {
  readonly method: string;
  readonly url: string | URL;
  readonly headers: Pick<Headers, 'get'>;
  readonly signal: AbortSignal;
  readonly targetBytes?: number;
  readonly bodyBytes?: number;
  readBody(maxBytes: number): Promise<AllowSharedBufferSource>;
  checkBody(maxBytes: number): void | Promise<void>;
}

const bodyLimitTag = Symbol.for('@gqqql/runtime/bodyLimit');

export class PayloadTooLarge extends Error {
  readonly [bodyLimitTag] = true;
  constructor() {
    super('The request body is too large.');
  }
}

export function isPayloadTooLarge(cause: unknown): cause is PayloadTooLarge {
  return typeof cause === 'object' && cause !== null && bodyLimitTag in cause;
}

export type RunnerBody = string | AsyncIterable<Uint8Array<ArrayBuffer>>;
export type Reply<Output> = (
  status: number,
  contentType: string,
  body: RunnerBody,
  signal: AbortSignal,
  allowed?: string,
) => Output;

type FetchHandler = (request: Request) => Response | Promise<Response>;

type Run = <Output>(
  request: RunnerRequest,
  reply: Reply<Output>,
  fetchRequest: () => Promise<Request>,
) => Promise<Output>;

const transport = Symbol.for('@gqqql/runtime/transport');

export function attachTransport<Handler extends FetchHandler>(
  handler: Handler,
  run: Run,
  maxBodyBytes: number,
): Handler {
  Object.defineProperty(handler, transport, { value: { handler, run, maxBodyBytes } });
  return handler;
}

export function transportFor(
  handler: FetchHandler,
): { readonly run: Run; readonly maxBodyBytes: number } | undefined {
  // NOTE(@kitten): The Node and Fetch builds share this symbol.
  try {
    const entry = Object.getOwnPropertyDescriptor(handler, transport)?.value;
    if (entry?.handler === handler) return entry;
  } catch {}
}
