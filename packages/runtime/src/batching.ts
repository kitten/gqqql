// @ref LLP 0016#http-batching
import type { GraphQLResult } from '@gqqql/execution';
import type { RequestParameters } from './request';

export interface Batching {
  readonly maxOperations: number;
  readonly maxConcurrency?: number;
}

export function resolveBatching(options: Batching): Required<Batching> {
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('Expected batching to be an object.');
  }
  for (const key of Object.keys(options)) {
    if (key !== 'maxOperations' && key !== 'maxConcurrency') {
      throw new TypeError('Unknown batching option: ' + key + '.');
    }
  }

  const { maxOperations, maxConcurrency = 1 } = options;
  if (!Number.isSafeInteger(maxOperations) || maxOperations < 1) {
    throw new RangeError('batching.maxOperations must be a positive safe integer.');
  }
  if (!Number.isSafeInteger(maxConcurrency) || maxConcurrency < 1) {
    throw new RangeError('batching.maxConcurrency must be a positive safe integer.');
  }
  return { maxOperations, maxConcurrency };
}

export async function runBatch(
  parameters: RequestParameters[],
  maxConcurrency: number,
  signal: AbortSignal,
  execute: (
    parameters: RequestParameters,
    index: number,
    signal: AbortSignal,
  ) => Promise<GraphQLResult>,
): Promise<GraphQLResult[]> {
  const results = new Array<GraphQLResult>(parameters.length);
  const failure = new AbortController();
  let next = 0;
  async function worker() {
    while (next < parameters.length && !signal.aborted && !failure.signal.aborted) {
      const index = next++;
      const member = AbortSignal.any([signal, failure.signal]);
      try {
        results[index] = await execute(parameters[index], index, member);
      } catch (cause) {
        failure.abort();
        throw cause;
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(maxConcurrency, parameters.length) }, worker));
  signal.throwIfAborted();
  return results;
}
