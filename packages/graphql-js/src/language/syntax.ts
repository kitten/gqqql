import { isSyntaxError } from '@gqqql/errors';
import { GraphQLError } from '../error';
import type { Source } from './source';

export function languageSyntaxError(
  source: Source,
  position: number,
  detail: string,
): GraphQLError {
  return new GraphQLError('Syntax Error: ' + detail, { source, positions: [position] });
}

export function rethrowSyntaxError(error: unknown, source: Source, start = 0): never {
  if (!isSyntaxError(error)) throw error;
  throw languageSyntaxError(source, start + error.offset, error.message);
}
