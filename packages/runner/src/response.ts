// @ref LLP 0016#scope
import type { GraphQLResult } from '@gqqql/execution';
import { negotiateMediaType } from './accept';

export { negotiateMediaType, type MediaOffer } from './accept';
export { encodeEventStream, encodeMultipart } from './encode-incremental';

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
