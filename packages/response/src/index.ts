// @ref LLP 0009#scope
import type { ResponseError } from '@gqqql/errors';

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
  if (accept === undefined || accept.trim() === '') return graphqlJSON;
  const matches = new Map<string, { quality: number; order: number }>();
  for (const [order, token] of accept.split(',').entries()) {
    const [range, ...parameters] = token.trim().toLowerCase().split(';');
    const qualityParam = parameters.find(parameter => parameter.trim().startsWith('q='));
    const qualityText = qualityParam?.trim().slice(2);
    const quality = qualityText === undefined ? 1 :
      /^(?:0(?:\.\d{0,3})?|1(?:\.0{0,3})?)$/.test(qualityText) ? Number(qualityText) : 0;
    if (!matches.has(range.trim())) matches.set(range.trim(), { quality, order });
  }
  function preference(type: GraphQLMediaType) {
    return matches.get(type) ?? matches.get('application/*') ?? matches.get('*/*') ?? { quality: 0, order: Infinity };
  }
  const modern = preference(graphqlJSON);
  const legacy = preference(legacyJSON);
  if (modern.quality === 0 && legacy.quality === 0) return null;
  return legacy.quality > modern.quality ||
    (legacy.quality === modern.quality && legacy.order < modern.order) ? legacyJSON : graphqlJSON;
}
