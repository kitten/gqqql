import { resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { stringifyLine } from '@0no-co/graphql-tla/ndjson';
import { formatError } from '@gqqql/errors';
import { parseDocument, parseDocumentWithFragmentArguments } from '@gqqql/schema-parser';
import { validate } from '@gqqql/validation';
import { coerceAnswer, coerceCapabilities } from './coerce-adapter.mjs';
import { executionActor, executionCapabilities, executionSchema } from './execution-adapter.mjs';
import { executable, fragmentExecutable } from './parser-binding.mjs';
import { errorMessage, parseExecutable } from './parser-adapter.mjs';
import { coordinateAnswer, introspectionAnswer, parseSDL, schemaAnswer, schemaFor } from './schema-adapter.mjs';

export const capabilities = Object.freeze(['parse', 'parse-sdl', 'coordinate', 'schema', 'schema-extensions', 'introspect', 'custom-directives', 'validate', 'custom-scalar-literals', ...coerceCapabilities, ...executionCapabilities]);

export function answer(request, binding = executable, { runtime, introspect = introspectionAnswer } = {}) {
  const { id, type, source, grammar, fragmentArguments } = request;
  try {
    switch (type) {
      case 'parse': {
        if (typeof source !== 'string') throw new TypeError('Expected a source string.');
        const ok = grammar === undefined || grammar === 'executable' ?
          parseExecutable(fragmentArguments ? fragmentExecutable : binding, source).ok : parseSDL(grammar, source, fragmentArguments);
        return { type: 'result', id, ok };
      }
      case 'schema': return { type: 'result', id, ...schemaAnswer(request) };
      case 'coordinate': return { type: 'result', id, ...coordinateAnswer(request) };
      case 'validate': {
        const document = (fragmentArguments ? parseDocumentWithFragmentArguments : parseDocument)(request.document);
        const schema = fragmentArguments ? executionSchema(request.schema, document, true) : schemaFor(request.schema);
        const errors = validate(schema, document);
        return { type: 'result', id, valid: errors.length === 0, errors: errors.map(formatError) };
      }
      case 'coerce':
        return coerceAnswer(request, runtime).then(
          fields => ({ type: 'result', id, ...fields }),
          error => ({ type: 'error', id, message: errorMessage(error) }),
        );
      case 'introspect':
        if (introspect === introspectionAnswer) return { type: 'result', id, response: introspect(request) };
        return Promise.resolve(introspect(request)).then(
          response => ({ type: 'result', id, response }),
          error => ({ type: 'error', id, message: errorMessage(error) }),
        );
      default: throw new TypeError('Unexpected kit request.');
    }
  } catch (error) {
    return { type: 'error', id, message: errorMessage(error) };
  }
}

export async function runAdapter({ runtime, introspect = introspectionAnswer } = {}) {
  const send = message => process.stdout.write(stringifyLine(message));
  send({ type: 'hello', protocol: 1, name: 'gqqql', capabilities });

  const act = executionActor(send, runtime);
  const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
  try {
    for await (const line of input) {
      const request = JSON.parse(line);
      if (!Number.isSafeInteger(request?.id) || request.id < 1) {
        throw new TypeError('Expected a request with a positive integer id.');
      }
      if (['execute', 'settle', 'source', 'cancel', 'end'].includes(request.type)) {
        try {
          await act(request);
        } catch (error) {
          send({ type: 'error', id: request.id, message: errorMessage(error) });
        }
      } else {
        send(await answer(request, executable, { runtime, introspect }));
      }
    }
  } catch (error) {
    console.error(errorMessage(error));
    input.close();
    process.stdin.destroy();
    process.exitCode = 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await runAdapter();
