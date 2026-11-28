import assert from 'node:assert/strict';
import { createRunner } from '@gqqql/runner';
import { schemaFromSDL } from '@gqqql/schema';
import { parseSchema } from '@gqqql/schema-parser';

const schema = schemaFromSDL(parseSchema(`
  type Query { rows(count: Int!): [Row!]! row: Row }
  type Row { id: ID! text: String! values: [Int!]! problem: String! }
`));
const rows = Array.from({ length: 1024 }, (_, i) => ({
  id: String(i),
  text: i % 2 ? 'quote " and tab\t' : '🚀 backslash \\',
  values: [i, i + 1, i + 2],
}));

const configurations = [
  { name: 'wide JSON 32 rows', count: 32 },
  { name: 'wide JSON 1024 rows', count: 1024 },
];
const aliases = 'renamed: text id values';

export function httpJSONCases() {
  const runner = createRunner({
    schema,
    root: { row: rows[0], rows: ({ count }: { count: number }) => rows.slice(0, count) },
  });
  return configurations.map(({ name, count }) => {
    const url = 'http://localhost/graphql?' + new URLSearchParams({
      query: `{ rows(count: ${count}) { ${aliases} } }`,
    });
    const expected = JSON.stringify({ data: { rows: rows.slice(0, count).map(({ text, id, values }) =>
      ({ renamed: text, id, values })) } });
    const request = () => new Request(url, { headers: { accept: 'application/graphql-response+json' } });
    return {
      workload: name,
      async preflight() {
        const response = await runner(request());
        assert.equal(response.status, 200);
        assert.equal(await response.text(), expected, name);
      },
      cases: [{ name: 'gqqql runner', asynchronous: true, async run() { await (await runner(request())).arrayBuffer(); } }],
    };
  });
}
