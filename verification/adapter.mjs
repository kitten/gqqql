import { resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { stringifyLine } from '@0no-co/graphql-tla/ndjson';
import { executable } from './parser-binding.mjs';
import { errorMessage, parseExecutable } from './parser-adapter.mjs';

export const capabilities = Object.freeze(executable === null ? [] : ['parse']);

export function answer(request, binding = executable) {
  const { id, type, source, grammar } = request;
  try {
    if (type !== 'parse' || binding === null || typeof source !== 'string' ||
        (grammar !== undefined && grammar !== 'executable')) {
      throw new TypeError('Expected an executable parse request for an enabled parser.');
    }
    const { ok } = parseExecutable(binding, source);
    return { type: 'result', id, ok };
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
      if (!Number.isSafeInteger(request?.id) || request.id < 0) {
        throw new TypeError('Expected a request with a nonnegative integer id.');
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
