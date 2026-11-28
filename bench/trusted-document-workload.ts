import { createHash } from 'node:crypto';
import { createRunner } from '@gqqql/runner';
import { schemaFromSDL } from '@gqqql/schema';
import { parseSchema } from '@gqqql/schema-parser';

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
const digestId = 'sha256:' + createHash('sha256').update(query).digest('hex');
const verified = { ...options, trustedDocuments: new Map([[digestId, query]]) };
const endpoint = 'https://bench.test/graphql';

function request(parameters: { query: string } | { documentId: string }) {
  return new Request(endpoint, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ...parameters, variables: { details: true } }),
  });
}

export function trustedDocumentCases() {
  const firstVerifiedResponse = () => createRunner(verified)(request({ documentId: digestId }));
  const variants = [
    { name: 'ordinary warm caches', handle: createRunner(options), parameters: { query } },
    { name: 'ordinary uncached', handle: createRunner({ ...options, parseCache: false, validationCache: false }), parameters: { query } },
    { name: 'registered identifier', handle: createRunner(trusted), parameters: { documentId } },
  ];
  return [{ workload: 'repeated trusted document', source: query, cases: [
    ...variants.map(({ name, handle, parameters }) => ({
      name, asynchronous: true,
      response: () => handle(request(parameters)),
      async run() { await (await handle(request(parameters))).arrayBuffer(); },
    })),
    { name: 'register one document', asynchronous: false, response: undefined, run() { createRunner(trusted); } },
    { name: 'register SHA-256 and consume first response', asynchronous: true, response: firstVerifiedResponse,
      async run() { await (await firstVerifiedResponse()).arrayBuffer(); } },
  ] }];
}
