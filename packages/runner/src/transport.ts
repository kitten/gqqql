// @ref LLP 0016#shape
export interface RunnerRequest {
  readonly method: string;
  readonly url: string | URL;
  readonly headers: Pick<Headers, 'get'>;
  readonly signal: AbortSignal;
  arrayBuffer(): Promise<AllowSharedBufferSource>;
}

export type RunnerBody = string | AsyncIterable<Uint8Array<ArrayBuffer>>;
export type Reply<Output> = (
  status: number, contentType: string, body: RunnerBody, signal: AbortSignal, allowed?: string,
) => Output;

type FetchHandler = (request: Request) => Response | Promise<Response>;

type Run = <Output>(request: RunnerRequest, reply: Reply<Output>, fetchRequest: () => Promise<Request>) => Promise<Output>;

const transport = Symbol.for('@gqqql/runner/transport');

export function attachTransport<Handler extends FetchHandler>(handler: Handler, run: Run): Handler {
  Object.defineProperty(handler, transport, { value: { handler, run } });
  return handler;
}

export function transportFor(handler: FetchHandler): Run | undefined {
  // NOTE(@kitten): The Node and Fetch builds share this symbol.
  try {
    const entry = Object.getOwnPropertyDescriptor(handler, transport)?.value;
    if (entry?.handler === handler) return entry.run;
  } catch {
  }
}
