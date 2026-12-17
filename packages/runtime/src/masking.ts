// @ref LLP 0018#execution-and-delivery
import { formatError, responseErrorCause, type ResponseError } from '@gqqql/errors';
import { hasResponseErrorCause, safeError } from '@gqqql/errors/internal';
import type { GraphQLResult, IncrementalPayload } from '@gqqql/execution';

export { markSafeError } from '@gqqql/errors';

export function maskResult<Result extends GraphQLResult>(
  result: Result,
  phase?: string,
  original?: GraphQLResult,
): Result {
  const errors = result.errors;
  if (!errors?.length) return result;

  const prior = original?.errors;
  let identities: Set<ResponseError> | undefined;
  let replaced: ResponseError[] | undefined;
  for (let index = 0; index < errors.length; index++) {
    const error = errors[index];
    const hasCause = hasResponseErrorCause(error);
    const cause = hasCause ? responseErrorCause(error) : undefined;
    const fresh =
      original &&
      prior !== errors &&
      prior?.[index] !== error &&
      !(
        prior &&
        (prior.length < 16 ? prior.includes(error) : (identities ??= new Set(prior)).has(error))
      );
    const safe = safeError(error) ?? (fresh ? undefined : safeError(cause));
    if (safe) {
      (replaced ??= errors.slice())[index] = formatError({
        message: safe.message,
        path: error.path,
        locations: error.locations,
        extensions: safe.extensions,
        ...(hasCause && { cause }),
      });
    } else if (hasCause || fresh) {
      (replaced ??= errors.slice())[index] = formatError({
        message:
          phase === 'validation' || phase === 'input'
            ? 'Invalid GraphQL input.'
            : 'Internal server error.',
        path: error.path,
        locations: error.locations,
        extensions: { code: 'INTERNAL_SERVER_ERROR' },
        cause: hasCause ? cause : error,
      });
    }
  }

  return replaced ? { ...result, errors: replaced } : result;
}

function maskEntries<Entry extends { readonly errors?: readonly ResponseError[] }>(
  entries: readonly Entry[] | undefined,
): readonly Entry[] | undefined {
  let masked: Entry[] | undefined;
  if (entries) {
    for (let index = 0; index < entries.length; index++) {
      const entry = entries[index];
      if (!entry.errors?.length) continue;
      const errors = maskResult({ errors: entry.errors }).errors;
      if (errors !== entry.errors) (masked ??= entries.slice())[index] = { ...entry, errors };
    }
  }
  return masked ?? entries;
}

export function maskDelivery(
  payload: GraphQLResult | IncrementalPayload,
): GraphQLResult | IncrementalPayload {
  if (!('hasNext' in payload) || payload.errors) return maskResult(payload);
  if (!payload.incremental && !payload.completed) return payload;
  const incremental = maskEntries(payload.incremental);
  const completed = maskEntries(payload.completed);
  return incremental === payload.incremental && completed === payload.completed
    ? payload
    : { ...payload, incremental, completed };
}
