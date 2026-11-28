import { Kind } from '@gqqql/ast';
import { formatError, isSyntaxError } from '@gqqql/errors';
import { execute, getOperation, isRequestProblem, subscribe } from '@gqqql/execution';
import { outputType, validateSchema } from '@gqqql/schema';
import { parseDocument } from '@gqqql/schema-parser';
import { validate } from '@gqqql/validation';
import { fieldResolvers, schemaFor } from './schema-adapter.mjs';

export const coerceCapabilities = Object.freeze([
  'coerce', 'absent-vs-null', 'unvalidated', 'nested-fields', 'subscription-source', 'request-extensions',
]);

export async function coerceAnswer({ schema: sdl, document: source, variables, operationName, subscribe: behavior, extensions }, runtime) {
  const calls = [];
  const sourceCalls = [];
  let document;
  try {
    document = parseDocument(source);
  } catch (error) {
    if (!isSyntaxError(error)) throw error;
    return { response: { errors: [formatError(error)] }, calls, sourceCalls };
  }

  const schema = schemaFor(sdl);
  if (extensions !== undefined) JSON.parse(extensions);
  const request = {
    schema,
    document,
    operationName,
    variables: JSON.parse(variables),
    resolvers: fieldResolvers(schema, (_parent, args, _context, field) => {
      calls.push({ path: field.path(), arguments: args });
      const type = outputType(schema, field.definition.type);
      if (type?.kind !== Kind.ObjectType) return 'ok';
      const wrapper = field.definition.type;
      const nullable = wrapper.kind === Kind.NonNullType ? wrapper.type : wrapper;
      return nullable.kind === Kind.ListType ? [{}, {}] : {};
    }),
    subscribeResolvers: fieldResolvers(schema, (_parent, args, _context, field) => {
      sourceCalls.push({ field: field.name, arguments: args });
      if (behavior === 'raise') throw new Error('The source stream could not be established.');
      return (async function* () { yield {}; })();
    }),
  };

  // Route subscriptions by the selected operation. Selection errors still go through
  // the executor’s normal request checks.
  let operation;
  try {
    operation = getOperation(document, operationName);
  } catch (error) {
    if (!isRequestProblem(error)) throw error;
  }

  // The kit also deliberately submits unvalidated input. Registration
  // rejects those documents, so keep those vectors on the unvalidated lane.
  const registered = runtime && validateSchema(schema).length === 0 &&
    document.definitions.some(definition => definition.kind === Kind.Operation) &&
    validate(schema, document).length === 0;
  let response;
  if (operation?.operation === 'subscription') {
    const stream = await (registered ? runtime.subscribe(request, source, { variables, extensions }) : subscribe(request));
    if (Symbol.asyncIterator in stream) {
      try {
        const first = await stream.next();
        if (first.done) throw new Error('Expected one subscription result.');
        response = first.value;
      } finally {
        await stream.return();
      }
    } else {
      response = stream;
    }
  } else {
    response = await (registered ? runtime.execute(request, source, { variables, extensions }) : execute(request));
  }
  return { response, calls, sourceCalls };
}
