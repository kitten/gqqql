// @ref LLP 0016#scope
import type { GraphQLResult } from '@gqqql/execution';
import { jsonOffers, legacy, modern, negotiateMediaType } from './accept';

export { negotiateMediaType, type MediaOffer } from './accept';
export {
  encodeIncrementalEventStream,
  encodeMultipart,
  encodeSubscriptionEventStream,
} from './encode-incremental';

/** Encodes a GraphQL result as a JSON string. */
export function serialize(result: GraphQLResult): string {
  return JSON.stringify(result);
}

/** Maps a GraphQL result to an HTTP status based on its data and errors. */
export function httpStatus(result: GraphQLResult, requestErrorStatus: 400 | 422 = 422): number {
  if (!Object.hasOwn(result, 'data')) return requestErrorStatus;
  return result.errors?.length ? 294 : 200;
}

/** A supported JSON media type for GraphQL responses. */
export type GraphQLMediaType = typeof modern | typeof legacy;

/** Selects a GraphQL JSON media type from an `Accept` header, or returns `null`. */
export function mediaType(accept?: string): GraphQLMediaType | null {
  return negotiateMediaType(accept, jsonOffers);
}
