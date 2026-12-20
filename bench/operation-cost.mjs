// @ref LLP 0013#security-policy-comparisons
import assert from 'node:assert/strict';
import { createGraphQL } from '@gqqql/runtime';

const api = createGraphQL();
const schema = api.parseSchema(`
  type Query { view(id: Int): View rows(first: Int): [Row!]! }
  type View { row: Row! child: View }
  type Row { value: Int! tags: [Int!]! }
`);
const row = { value: 1, tags: [2, 3] };
const view = { row };
view.child = view;
const rows = Array(20).fill(row);
const repeat = (count, make) => Array.from({ length: count }, (_, i) => make(i));
const selection = repeat(12, i => 'v' + i + ':value').join(' ') + ' tags';
const record = { ...Object.fromEntries(repeat(12, i => ['v' + i, 1])), tags: row.tags };
const columns = repeat(20, i => 'r' + i + ':row { ' + selection + ' }').join('\n');
const wide = Object.fromEntries(repeat(20, i => ['r' + i, record]));
const page = 'query Page($n:Int!){ rows(first:$n) { ' + selection + ' } }';
const paged = { rows: rows.map(() => record) };
const fixtures = [
  ['small', 'query($id:Int){view(id:$id){row{value tags}}}', [[{ id: 2 }, { view: { row } }]]],
  ['deep', '{view{' + 'child{'.repeat(9) + 'row{value tags}' + '}'.repeat(11),
    [[{}, { view: repeat(9, () => 0).reduce(child => ({ child }), { row }) }]]],
  ['wide', '{view{' + columns + '}}', [[{}, { view: wide }]]],
  ['conditional', `query($show:Boolean!){view{ ...Columns row @include(if:$show){value tags} }}
    fragment Columns on View { ${columns} }`,
    [[{ show: false }, { view: wide }], [{ show: true }, { view: { ...wide, row } }]]],
  ['list', page, [[{ n: 20 }, paged]]],
  ['multiplier', page, [[{ n: 20 }, paged], [{ n: 21 }, paged]], { costMultiplier: ['first'] }],
  ['pagination', page, [[{ n: 20 }, paged], [{ n: 21 }, paged]], { pagination: { sizeArgument: 'first' } }],
];
const filter = new RegExp(process.argv[2] ?? '');
const windows = Number(process.env.GQQQL_COST_WINDOWS ?? 24);
const mode = process.argv[3] ?? 'warm';
assert(['warm', 'first', 'hit', 'admission'].includes(mode));
const queryMs = Number(process.env.GQQQL_COST_QUERY_MS ?? 30000);
for (const [name, query, cases, policy] of fixtures) {
  if (!filter.test(name)) continue;
  const schemaForRow = api.schemaFromSDL(schema, policy && { fieldPolicies: { 'Query.rows': policy } });
  const inputs = cases.map(([variables]) => ({ query, variables }));
  const arms = [Infinity, 2048].map(maxOperationCost => api.createRunner({
    schema: schemaForRow,
    plainResolvers: {
      'Query.view': () => view, 'Query.rows': () => rows,
      'View.row': () => row, 'View.child': () => view,
      'Row.value': () => row.value, 'Row.tags': () => row.tags,
    },
    security: {
      limits: { maxOperationCost, maxAliasesPerOperation: 512, maxSelfReferences: 12, maxResponseNodes: 150000 },
      deadlines: { queryMs },
    },
  }));
  function check(outcome, i) {
    assert.deepEqual(JSON.parse(JSON.stringify(outcome.result)), { data: cases[i % cases.length][1] });
  }
  for (const runner of arms) {
    for (let i = 0; i < 8; i++) check(await runner.run(inputs[i % inputs.length]), i);
  }

  const serial = [0, 0];
  const count = mode === 'warm' ? (['wide', 'conditional'].includes(name) ? 160 : 800) : 32;
  async function sample(arm) {
    const runner = arms[arm];
    const requests = mode === 'warm' ? inputs : repeat(count, i => ({
      ...inputs[i % inputs.length], query: query + ' #' + serial[arm]++,
    }));
    if (mode === 'hit' || mode === 'admission') {
      const prior = mode === 'hit' ? 1 : 3;
      for (const request of requests) for (let i = 0; i < prior; i++) await runner.run(request);
    }
    let outcome;
    const cpu = process.cpuUsage();
    const start = performance.now();
    for (let i = 0; i < count; i++) outcome = await runner.run(requests[i % requests.length]);
    const us = (performance.now() - start) * 1000 / count;
    const { user, system } = process.cpuUsage(cpu);
    check(outcome, count - 1);
    return { us, cpu: (user + system) / count };
  }
  const start = performance.now();
  do {
    await sample(0);
    await sample(1);
  } while (performance.now() - start < 350);
  for (let i = 0; i < windows; i++) {
    for (const arm of i % 2 ? [1, 0] : [0, 1]) {
      if (global.gc) {
        global.gc();
        console.log(JSON.stringify({ start: name, mode, i, arm, count }));
      }
      const result = await sample(arm);
      global.gc?.();
      console.log(JSON.stringify({ name, mode, i, arm, count, ...result }));
    }
  }
}
