import { resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { stringifyLine } from '@0no-co/graphql-tla/ndjson';

export const capabilities = Object.freeze([]);

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.stdout.write(stringifyLine({ type: 'hello', protocol: 1, name: 'gqqql', capabilities }));

  const input = createInterface({ input: process.stdin });
  input.on('line', () => {
    console.error('The gqqql adapter has no request handlers yet.');
    input.close();
    process.stdin.pause();
    process.exitCode = 1;
  });
}
