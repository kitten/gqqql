// @ref LLP 0016#http-batching
import { assertParameters, ParameterError, type RequestParameters } from './parameters';
import { yieldToHost } from './transport';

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

/** The batch could not be admitted. No member was dispatched. */
export class BatchRequestError extends Error {
  constructor(
    readonly reason: 'disabled' | 'size' | 'member',
    message: string,
    readonly batchIndex?: number,
  ) {
    super(message);
    this.name = 'BatchRequestError';
  }
}

export function admitBatch(
  values: readonly unknown[],
  batching: Required<Batching>,
  trusted: boolean,
) {
  const size = values.length;
  if (!size || size > batching.maxOperations) {
    throw new BatchRequestError('size', 'Invalid GraphQL batch size.');
  }
  const members = new Array<RequestParameters>(size);
  for (let index = 0; index < size; index++) {
    try {
      members[index] = assertParameters(
        Object.hasOwn(values, index) ? values[index] : undefined,
        trusted,
      );
    } catch (cause) {
      if (cause instanceof ParameterError) {
        throw new BatchRequestError('member', cause.message, index);
      }
      throw cause;
    }
  }
  return members;
}

export async function runBatch<Result>(
  parameters: RequestParameters[],
  maxConcurrency: number,
  signal: AbortSignal,
  reuseSignal: boolean,
  execute: (parameters: RequestParameters, index: number, signal: AbortSignal) => Promise<Result>,
): Promise<Result[]> {
  const results = new Array<Result>(parameters.length);
  const failure = new AbortController();
  let next = 0;
  function canStart() {
    return next < parameters.length && !signal.aborted && !failure.signal.aborted;
  }

  async function worker() {
    let member: AbortSignal | undefined;
    while (canStart()) {
      const index = next++;
      if (!member || !reuseSignal) member = AbortSignal.any([signal, failure.signal]);
      try {
        results[index] = await execute(parameters[index], index, member);
      } catch (cause) {
        failure.abort();
        throw cause;
      }
    }
  }

  const workers = [worker()];
  if (maxConcurrency > 1 && canStart()) {
    await Promise.race([workers[0], yieldToHost()]);
    while (workers.length < maxConcurrency && canStart()) workers.push(worker());
  }

  await Promise.all(workers);
  signal.throwIfAborted();
  return results;
}
