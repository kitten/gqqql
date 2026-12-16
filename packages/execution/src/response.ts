// @ref LLP 0003#packages
import type { ResponseError } from '@gqqql/errors';

/** Response data keyed by field name or alias. */
export type ResponseData = Readonly<Record<string, unknown>>;

/** The operation's data and any field errors. */
export type ExecutionResult = {
  readonly data: ResponseData | null;
  readonly errors?: readonly ResponseError[];
  readonly extensions?: Readonly<Record<string, unknown>>;
};

/** Errors that prevented execution, with no data field. */
export type RequestError = {
  readonly data?: never;
  readonly errors: readonly ResponseError[];
  readonly extensions?: Readonly<Record<string, unknown>>;
};

/** An execution result or a request error. */
export type GraphQLResult = ExecutionResult | RequestError;

/** A path to a pending result or patch through response keys and list indices. */
export type IncrementalPath = readonly (string | number)[];

/** Announces the ID and path of a deferred selection or streamed list. */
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

/** A patch containing fields from a deferred selection. */
export type DeferredResult = PatchFields & {
  readonly data: ResponseData;
  readonly items?: never;
};

/** A patch containing additional items from a streamed list. */
export type StreamedResult = PatchFields & {
  readonly items: readonly unknown[];
  readonly data?: never;
};

/** Deferred fields or streamed items for a pending result. */
export type IncrementalPatch = DeferredResult | StreamedResult;

/** Marks a pending result as complete and carries any terminal errors. */
export type CompletedResult = {
  readonly id: string;
  readonly errors?: readonly ResponseError[];
};

/** The first response with data and a list of pending results. */
export type InitialIncrementalPayload = ExecutionResult & {
  readonly hasNext: true;
  readonly pending: readonly PendingResult[];
  readonly incremental?: never;
  readonly completed?: never;
};

/** An update that announces new work, delivers patches or marks results complete. */
export type SubsequentIncrementalPayload = {
  readonly hasNext: boolean;
  readonly pending?: readonly PendingResult[];
  readonly incremental?: readonly IncrementalPatch[];
  readonly completed?: readonly CompletedResult[];
  readonly extensions?: Readonly<Record<string, unknown>>;
  readonly data?: never;
  readonly errors?: never;
};

/** An initial response or a subsequent incremental update. */
export type IncrementalPayload = InitialIncrementalPayload | SubsequentIncrementalPayload;
