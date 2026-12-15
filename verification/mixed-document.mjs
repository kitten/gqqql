import { fragmentArgumentsOption } from '@gqqql/ast/internal';
import { syntaxError } from '@gqqql/errors';
import { GraphQLError, parse, toNativeDocument } from '@gqqql/graphql-js';

export function parseDocument(source, fragmentArguments = false) {
  try {
    return toNativeDocument(parse(source, { [fragmentArgumentsOption]: fragmentArguments }));
  } catch (error) {
    if (!(error instanceof GraphQLError) || error.source?.body !== source || error.positions?.length !== 1 ||
        !Number.isSafeInteger(error.positions[0]) || error.positions[0] < 0 || error.positions[0] > source.length) throw error;
    throw syntaxError(source, error.positions[0], error.message.replace(/^Syntax Error: /, ''));
  }
}

export const parseDocumentWithFragmentArguments = source => parseDocument(source, true);
