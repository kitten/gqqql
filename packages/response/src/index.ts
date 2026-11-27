// @ref LLP 0009#scope
import type { ResponseError } from '@gqqql/errors';
import { negotiateMediaType } from './accept';

export { negotiateMediaType, type MediaOffer } from './accept';

export {
  encodeEventStream, encodeMultipart,
  type CompletedResult, type DeferredResult, type IncrementalPatch, type IncrementalPath, type IncrementalPayload,
  type InitialIncrementalPayload, type PendingResult, type StreamedResult,
  type SubsequentIncrementalPayload,
} from './incremental';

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

export function serialize(result: GraphQLResult): string {
  return JSON.stringify(result);
}

export function httpStatus(result: GraphQLResult, requestErrorStatus: 400 | 422 = 422): number {
  if (!Object.hasOwn(result, 'data')) return requestErrorStatus;
  return result.errors?.length ? 294 : 200;
}

const graphqlJSON = 'application/graphql-response+json';
const legacyJSON = 'application/json';
export type GraphQLMediaType = typeof graphqlJSON | typeof legacyJSON;

export function mediaType(accept?: string): GraphQLMediaType | null {
  return negotiateMediaType(accept, [
    { mediaType: graphqlJSON, parameters: { charset: 'utf-8' } },
    { mediaType: legacyJSON, parameters: { charset: 'utf-8' } },
  ]);
}
