// @ref LLP 0016#scope
import type { GraphQLResult } from '@gqqql/execution';
import { jsonOffers, legacy, modern, negotiateMediaType } from './accept';

export { negotiateMediaType, type MediaOffer } from './accept';
export { encodeIncrementalEventStream, encodeMultipart, encodeSubscriptionEventStream } from './encode-incremental';

export function serialize(result: GraphQLResult): string {
  return JSON.stringify(result);
}

export function httpStatus(result: GraphQLResult, requestErrorStatus: 400 | 422 = 422): number {
  if (!Object.hasOwn(result, 'data')) return requestErrorStatus;
  return result.errors?.length ? 294 : 200;
}

export type GraphQLMediaType = typeof modern | typeof legacy;

export function mediaType(accept?: string): GraphQLMediaType | null {
  return negotiateMediaType(accept, jsonOffers);
}
