import type { Runner, HTTPOptions } from './runner';
// @ref LLP 0016#shape
export { yieldToHost } from '@gqqql/execution/internal';

export const modernContentType = 'application/graphql-response+json; charset=utf-8';
export const legacyContentType = 'application/json; charset=utf-8';

export const framesPerTurn = 256;

export interface AbortWatcher {
  readonly aborted: boolean;
  readonly reason: unknown;
  addEventListener(type: 'abort', abort: () => void, options?: { once?: boolean }): void;
  removeEventListener(type: 'abort', abort: () => void): void;
}

export interface RunnerRequest {
  readonly method: string;
  readonly url: string | URL;
  readonly headers: Pick<Headers, 'get'>;
  readonly signal: AbortSignal;
  readonly cancellation?: AbortWatcher;
  readonly targetBytes?: number;
  readonly bodyBytes?: number;
  readBody(maxBytes: number): Promise<string | AllowSharedBufferSource>;
  checkBody(maxBytes: number): void | Promise<void>;
  executionSignal?(): AbortSignal;
  watchClose?(): void;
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
  signal?: AbortSignal,
  allowed?: string,
) => Output;

type Bind<M> = (options: HTTPOptions) => {
  readonly maxBodyBytes: number;
  readonly run: <Output>(
    request: RunnerRequest | Request,
    reply: Reply<Output>,
    metadata: M,
  ) => Promise<Output>;
};

const transport = Symbol.for('@gqqql/runtime/transport/v2');

export function attachTransport<M>(runner: Runner<M>, bind: Bind<M>): Runner<M> {
  Object.defineProperty(runner, transport, { value: { runner, bind } });
  return runner;
}

export function transportFor<M>(runner: Runner<M>, options: HTTPOptions = {}): ReturnType<Bind<M>> {
  const entry = Object.getOwnPropertyDescriptor(runner, transport)?.value;
  if (!entry || entry.runner !== runner || typeof entry.bind !== 'function') {
    throw new TypeError('Expected a compatible GraphQL runner.');
  }
  return entry.bind(options);
}
