// @ref LLP 0016#shape
export interface RunnerRequest {
  readonly method: string;
  readonly url: string | URL;
  readonly headers: Pick<Headers, 'get'>;
  readonly signal: AbortSignal;
  // A Node upload can provide a byte view instead of copying its buffer.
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
  // Separate ESM and CJS entry points share the key. Only the exact runner
  // handler can use its transport, including when a wrapper is a Proxy.
  try {
    const entry = Object.getOwnPropertyDescriptor(handler, transport)?.value;
    if (entry?.handler === handler) return entry.run;
  } catch {
    // A custom callable can restrict reflection.
  }
}
