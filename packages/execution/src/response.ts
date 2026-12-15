// @ref LLP 0003#packages
import type { ResponseError } from '@gqqql/errors';

export type ResponseData = Readonly<Record<string, unknown>>;

export type ExecutionResult = {
  readonly data: ResponseData | null;
  readonly errors?: readonly ResponseError[];
  readonly extensions?: Readonly<Record<string, unknown>>;
};

export type RequestError = {
  readonly data?: never;
  readonly errors: readonly ResponseError[];
  readonly extensions?: Readonly<Record<string, unknown>>;
};

export type GraphQLResult = ExecutionResult | RequestError;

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

export type InitialIncrementalPayload = ExecutionResult & {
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
