// @ref LLP 0013#timing-boundaries
import assert from 'node:assert/strict';
import { createGraphQL } from '@gqqql/runtime';

const mode = process.argv[2];
const standalone = process.argv[3] === 'execute';
assert(['disabled', 'identity', 'mapped', 'compiled'].includes(mode));
const api = createGraphQL();
const schema = api.schemaFromSDL(`
  enum State { IN_QUEUE DONE }
  input Filter { states: [State!]! }
  type Job { id: Int!, label: String!, state: State! }
  type Query { count: Int!, jobs: [Job!]!, find(filter: Filter!): State! }
`);
const state = mode === 'mapped' || mode === 'compiled' ? 'in-queue' : 'IN_QUEUE';
const jobs = Array.from({ length: 32 }, (_, id) => ({ id, label: 'name', state }));
const values = new Map([['State', new Map([['IN_QUEUE', state]])]]);
const enumValues = mode === 'compiled' ? api.compileEnumValues(schema, values) : values;
const options = {
  schema,
  root: { jobs },
  ...(mode === 'disabled' ? {} : { enumValues }),
  plainResolvers: {
    'Query.count': () => jobs.length,
    'Query.find': (_, { filter }) => filter.states[0] === state ? filter.states[1] : null,
  },
};
const runner = standalone ? undefined : api.createRunner({
  ...options,
  security: {
    limits: { maxNestedListExpansion: Infinity, maxResponseNodes: Infinity },
    introspection: { maxNestedListExpansion: Infinity },
  },
});
const host = {};
const rows = [
  ['scalar', '{ count }', { count: 32 }],
  ['projection', '{ jobs { id label } }', { jobs: jobs.map(({ id, label }) => ({ id, label })) }],
  ['enum-projection', '{ jobs { id state } }', { jobs: jobs.map(({ id }) => ({ id, state: 'IN_QUEUE' })) }],
  ['filter', 'query($s:State!){find(filter:{states:[$s, IN_QUEUE]})}', { find: 'IN_QUEUE' }],
];
for (const [name, query, data] of rows) {
  for (const size of standalone ? [1] : [1, 512]) {
    const inputs = Array.from({ length: size }, (_, i) => ({
      query: query + ' #' + i, variables: { s: 'IN_QUEUE' },
    }));
    let index = 0;
    const request = standalone ? { ...options, document: api.parse(query), variables: inputs[0].variables } : undefined;
    const run = standalone ? () => api.execute(request) : () => runner.runOperation(inputs[index++ % size], host);
    const check = result => assert.deepEqual(JSON.parse(JSON.stringify(result)), { data });
    const verify = async () => check(standalone ? run() : (await run()).result);
    for (let i = 0; i < 3; i++) await verify();
    const samples = [];
    let totalMs = 0;
    let operations = 0;
    let last;
    const warm = performance.now();
    do {
      if (standalone) {
        for (let i = 0; i < 64; i++) run();
      } else {
        for (let i = 0; i < 64; i++) await run();
      }
    } while ((!standalone && index < size * 2) || performance.now() - warm < 150);
    await verify();
    const row = name + (standalone ? '/execute' : size === 1 ? '/warm' : '/rotating');
    if (global.gc) {
      global.gc();
      console.log(JSON.stringify({ start: row }));
    }
    for (let window = 0; window < 50; window++) {
      const start = performance.now();
      let count = 0;
      do {
        if (standalone) {
          for (let i = 0; i < 32; i++) last = run();
        } else {
          for (let i = 0; i < 32; i++) last = await run();
        }
        count += 32;
      } while (performance.now() - start < 6);
      const elapsed = performance.now() - start;
      totalMs += elapsed;
      samples.push(elapsed * 1e6 / count);
      operations += count;
    }
    check(standalone ? last : last.result);
    samples.sort((a, b) => a - b);
    console.log(JSON.stringify({ mode, row, operations, totalMs, hz: operations * 1000 / totalMs, median: samples[24], p75: samples[37], p99: samples[49], samples }));
  }
}
