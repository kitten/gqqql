// @ref LLP 0010#scope
import type { ResponseError } from '@gqqql/errors';
import type { GraphQLResult, ResponseData } from './index';

export type IncrementalPath = readonly (string | number)[];

export type PendingResult = {
  readonly id: string;
  readonly path: IncrementalPath;
  readonly label?: string;
};

type PatchFields = {
  readonly id: string;
  readonly subPath?: IncrementalPath;
  readonly errors?: readonly ResponseError[];
  readonly extensions?: Readonly<Record<string, unknown>>;
};

export type DeferredResult = PatchFields & {
  readonly data: ResponseData;
  readonly items?: never;
};

export type StreamedResult = PatchFields & {
  readonly items: readonly unknown[];
  readonly data?: never;
};

export type IncrementalPatch = DeferredResult | StreamedResult;

export type CompletedResult = {
  readonly id: string;
  readonly errors?: readonly ResponseError[];
};

export type InitialIncrementalPayload = GraphQLResult & {
  readonly hasNext: true;
  readonly pending: readonly PendingResult[];
  readonly incremental?: never;
  readonly completed?: never;
};

export type SubsequentIncrementalPayload = {
  readonly hasNext: boolean;
  readonly pending?: readonly PendingResult[];
  readonly incremental?: readonly IncrementalPatch[];
  readonly completed?: readonly CompletedResult[];
  readonly extensions?: Readonly<Record<string, unknown>>;
  readonly data?: never;
  readonly errors?: never;
};

export type IncrementalPayload = InitialIncrementalPayload | SubsequentIncrementalPayload;

export async function* encodeMultipart(
  payloads: AsyncIterable<IncrementalPayload>,
  boundary = '-',
): AsyncIterableIterator<Uint8Array<ArrayBuffer>> {
  if (!boundary || boundary.length > 70 || /[^a-zA-Z0-9'()+_,.\/:? -]/.test(boundary) ||
    boundary.endsWith(' ')) {
    throw new TypeError('Invalid multipart boundary');
  }
  const encoder = new TextEncoder();
  const delimiter = `--${boundary}`;
  const headers = '\r\nContent-Type: application/json; charset=utf-8\r\n\r\n';
  let first = true;
  for await (const payload of payloads) {
    const last = !payload.hasNext;
    // Include the following delimiter so the current part can be parsed immediately.
    yield encoder.encode(
      `${first ? delimiter : ''}${headers}${JSON.stringify(payload)}\r\n${delimiter}${last ? '--\r\n' : ''}`,
    );
    if (last) return;
    first = false;
  }
  if (!first) yield encoder.encode('--\r\n');
}

export async function* encodeEventStream(
  payloads: AsyncIterable<GraphQLResult | IncrementalPayload>,
): AsyncIterableIterator<Uint8Array<ArrayBuffer>> {
  const encoder = new TextEncoder();
  for await (const payload of payloads) {
    yield encoder.encode(`data: ${JSON.stringify(payload)}\n\n`);
  }
}
