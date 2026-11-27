import { resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { stringifyLine } from '@0no-co/graphql-tla/ndjson';
import { formatError } from '@gqqql/errors';
import { parseDocument } from '@gqqql/schema-parser';
import { validate } from '@gqqql/validation';
import { executable } from './parser-binding.mjs';
import { errorMessage, parseExecutable } from './parser-adapter.mjs';
import { coordinateAnswer, introspectionAnswer, parseSDL, schemaAnswer, schemaFor } from './schema-adapter.mjs';

export const capabilities = Object.freeze(['parse', 'parse-sdl', 'coordinate', 'schema', 'schema-extensions', 'introspect', 'custom-directives', 'validate', 'custom-scalar-literals']);

export function answer(request, binding = executable) {
  const { id, type, source, grammar } = request;
  try {
    switch (type) {
      case 'parse': {
        if (typeof source !== 'string') throw new TypeError('Expected a source string.');
        const ok = grammar === undefined || grammar === 'executable' ?
          parseExecutable(binding, source).ok : parseSDL(grammar, source);
        return { type: 'result', id, ok };
      }
      case 'schema': return { type: 'result', id, ...schemaAnswer(request) };
      case 'coordinate': return { type: 'result', id, ...coordinateAnswer(request) };
      case 'validate': {
        const errors = validate(schemaFor(request.schema), parseDocument(request.document));
        return { type: 'result', id, valid: errors.length === 0, errors: errors.map(formatError) };
      }
      case 'introspect': return { type: 'result', id, response: introspectionAnswer(request) };
      default: throw new TypeError('Unexpected kit request.');
    }
  } catch (error) {
    return { type: 'error', id, message: errorMessage(error) };
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.stdout.write(stringifyLine({ type: 'hello', protocol: 1, name: 'gqqql', capabilities }));

  const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
  input.on('line', line => {
    try {
      const request = JSON.parse(line);
      if (!Number.isSafeInteger(request?.id) || request.id < 1) {
        throw new TypeError('Expected a request with a positive integer id.');
      }
      process.stdout.write(stringifyLine(answer(request)));
    } catch (error) {
      console.error(errorMessage(error));
      input.close();
      process.stdin.destroy();
      process.exitCode = 1;
    }
  });
}
