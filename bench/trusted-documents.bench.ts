import { createRunner } from '@gqqql/runner';
import { schemaFromSDL } from '@gqqql/schema';
import { parseSchema } from '@gqqql/schema-parser';
import { bench, describe, expect } from 'vitest';
import { matrixOptions } from './execution-preflight.js';

const schema = schemaFromSDL(parseSchema('type Query { item: Item } type Item { id: ID title: String }'));
const root = { item: { id: '1', title: 'Document' } };
const query = `query Card($details: Boolean!) {
  item { ...Title ...Details @include(if: $details) }
}
fragment Title on Item { title }
fragment Details on Item { id }`;
const documentId = 'card';
const options = { schema, root };
const trusted = { ...options, trustedDocuments: new Map([[documentId, query]]) };
const endpoint = 'https://bench.test/graphql';

function request(parameters: { query: string } | { documentId: string }) {
  return new Request(endpoint, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ...parameters, variables: { details: true } }),
  });
}

const cases = [
  { name: 'ordinary warm caches', handle: createRunner(options), parameters: { query } },
  { name: 'ordinary uncached', handle: createRunner({ ...options, parseCache: false, validationCache: false }), parameters: { query } },
  { name: 'registered identifier', handle: createRunner(trusted), parameters: { documentId } },
];
for (const { handle, parameters } of cases) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const response = await handle(request(parameters));
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('{"data":{"item":{"title":"Document","id":"1"}}}');
  }
}

describe('repeated trusted document', () => {
  for (const { name, handle, parameters } of cases) {
    bench(name, async () => { await (await handle(request(parameters))).arrayBuffer(); }, matrixOptions);
  }
  bench('register one document', () => { createRunner(trusted); }, matrixOptions);
});
