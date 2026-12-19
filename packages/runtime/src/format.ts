// @ref LLP 0016#decoded-operations
import { formatError, markSafeError, responseErrorCause, type ResponseError } from '@gqqql/errors';
import { hasResponseErrorCause, safeError } from '@gqqql/errors/internal';
import type { OperationContext, OperationResult } from './runner';
import type { GraphQLResult, IncrementalPatch, IncrementalPayload } from '@gqqql/execution';

export type ResultFormatter = (result: GraphQLResult) => GraphQLResult;

export type ErrorFormatter<Context, Metadata> = (
  error: ResponseError,
  info: Pick<OperationResult, 'phase' | 'operation'> &
    OperationContext<Context | undefined, Metadata> & {
      readonly cause: unknown;
      readonly errors: readonly ResponseError[];
      readonly errorIndex: number;
    },
) => ResponseError;

export function errorFormatter<Context, Metadata>(
  format: ErrorFormatter<Context, Metadata>,
  maskErrors: boolean,
): (
  outcome: OperationResult,
  host: OperationContext<Context | undefined, Metadata>,
) => GraphQLResult {
  return ({ result, phase, operation }, host) => {
    if (!result.errors?.length) return result;
    const { signal } = host;
    const errors = result.errors.map((error, errorIndex, errors) => {
      const cause = responseErrorCause(error);
      const next = format(error, { ...host, cause, phase, operation, errorIndex, errors });
      if (next === error || (signal?.aborted && next === signal.reason)) return error;
      if (!next || typeof next.message !== 'string') {
        throw new TypeError('formatError must return a response error.');
      }

      const safe = maskErrors ? safeError(next) : undefined;
      const source = hasResponseErrorCause(error) ? error : next;
      const copy = formatError({
        message: safe ? safe.message : next.message,
        path: next.path ?? error.path,
        locations: next.locations ?? error.locations,
        extensions: safe ? safe.extensions : next.extensions,
        ...(hasResponseErrorCause(source) && { cause: responseErrorCause(source) }),
      });
      return safe ? markSafeError(copy) : copy;
    });
    return { ...result, errors };
  };
}

function formatPatch(patch: IncrementalPatch, format: ResultFormatter): IncrementalPatch {
  if (patch.data !== undefined) {
    const { data, errors, extensions, ...placement } = patch;
    const formatted = format({ data, errors, extensions });
    return {
      ...placement,
      data: formatted.data ?? {},
      errors: formatted.errors,
      extensions: formatted.extensions,
    };
  }
  if (!patch.errors?.length) return patch;
  const { errors, extensions, ...placement } = patch;
  const formatted = format({ errors, extensions });
  return { ...placement, errors: formatted.errors, extensions: formatted.extensions };
}

export function formatIncremental(
  source: AsyncIterableIterator<IncrementalPayload>,
  format: ResultFormatter,
): AsyncIterableIterator<IncrementalPayload> {
  return {
    [Symbol.asyncIterator]() {
      return this;
    },
    async next() {
      const item = await source.next();
      if (item.done) return item;
      const { data, errors, incremental, completed, ...frame } = item.value;
      if (!incremental && !completed) return item;
      return {
        done: false,
        value: {
          ...frame,
          ...(incremental && { incremental: incremental.map(patch => formatPatch(patch, format)) }),
          ...(completed && {
            completed: completed.map(entry =>
              entry.errors?.length
                ? { id: entry.id, errors: format({ errors: entry.errors }).errors }
                : entry,
            ),
          }),
        },
      };
    },
    return: source.return?.bind(source),
  };
}
