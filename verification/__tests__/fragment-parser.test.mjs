import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { isSyntaxError } from '@gqqql/errors';
import { parse } from '@gqqql/query-parser';
import { parseWithFragmentArguments } from '@gqqql/query-parser/internal';
import { parseSchema, parseSchemaExtension } from '@gqqql/schema-parser';
import { parseDocument, parseDocumentWithFragmentArguments } from '../mixed-document.mjs';
import { kitRoot } from '../kit-metadata.mjs';

const oracle = readFileSync(new URL('specs/Parser.tla', kitRoot), 'utf8');
const vectors = oracle.split('FragmentArgumentVectors == <<\n')[1].split('\n>>')[0];
const sourceLiteral = /^(Not)?Proposed\(\s*"([^"]+)",\s*("(?:[^"\\]|\\.)*")/gm;
const cases = [...vectors.split('\n').map(line => line.trim()).join('\n').matchAll(sourceLiteral)].map(
  ([, negative, grammar, source]) => ({ grammar, source: JSON.parse(source), ok: !negative }),
);
if (cases.length !== 33) throw new Error('Expected all 33 pinned proposal parser vectors.');

const parsers = {
  executable: [parse, parseWithFragmentArguments],
  document: [parseDocument, parseDocumentWithFragmentArguments],
  typeSystem: [parseSchema],
  typeSystemExtension: [parseSchemaExtension],
};

function accepted(read, source) {
  try {
    read(source);
    return true;
  } catch (cause) {
    if (!isSyntaxError(cause)) throw cause;
    return false;
  }
}

it.each(cases)('matches the proposal parser vector $grammar $source', ({ grammar, source, ok }) => {
  const [ordinary, experimental] = parsers[grammar];
  expect(accepted(ordinary, source)).toBe(false);
  if (experimental) expect(accepted(experimental, source)).toBe(ok);
  else expect(ok).toBe(false);
});
