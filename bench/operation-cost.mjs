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
const makeColumns = count => repeat(count, i => 'r' + i + ':row { ' + selection + ' }').join('\n');
const columns = makeColumns(20);
const makeWide = count => Object.fromEntries(repeat(count, i => ['r' + i, record]));
const wide = makeWide(20);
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
if (process.env.GQQQL_SECURITY_LAYERS === '1') {
  const [, conditional, branches] = fixtures.find(([name]) => name === 'conditional');
  const integers = repeat(10_000, i => i);
  const many = Array(200).fill(row);
  const pagedSchema = api.parseSchema(`
    type Query { view: View }
    type View { row(n: Int): Row! }
    type Row { value: Int! tags: [Int!]! }
  `);
  const product = { __typename: 'Book', id: 1, name: 'Novel', available: true, row };
  const products = count => ({
    schema: api.schemaFromSDL(api.parseSchema(`
      type Query { product: Product view: View }
      type View { row: Row product: Product }
      type Row { value: Int! tags: [Int!]! }
      interface Product { id: Int name: String available: Boolean row: Row }
      ${repeat(count, i => 'type ' + (i ? 'Item' + i : 'Book') +
        ' implements Product { id: Int name: String available: Boolean row: Row }').join('\n')}
    `)),
    resolvers: { 'Query.product': () => product, 'Query.view': () => view, 'View.row': () => row, 'View.product': () => product },
  });
  fixtures.push(
    ['interface', '{product{id name available row{value tags __typename}}}',
      [[{}, { product: { id: 1, name: 'Novel', available: true, row: { ...row, __typename: 'Row' } } }]], undefined, products(2)],
    ['abstractFanout', 'query($show:Boolean!){view{ ' + columns + ' product @include(if:$show){id name available}}}',
      [[{ show: false }, { view: wide }], [{ show: true }, { view: { ...wide, product: { id: 1, name: 'Novel', available: true } } }]],
      undefined, products(64)],
    ['oversize', '{view{' + makeColumns(30) + '}}', [[{}, { view: makeWide(30) }]]],
    ['nestedPages', '{view{' + columns.replaceAll(':row {', ':row(n:1) {') + '}}',
      [[{}, { view: wide }]], undefined, {
        schema: api.schemaFromSDL(pagedSchema, { fieldPolicies: { 'View.row': { pagination: { sizeArgument: 'n' } } } }),
        resolvers: { 'Query.view': () => view, 'View.row': () => row, 'Row.value': () => 1, 'Row.tags': () => row.tags },
      }],
    ['unusedPage', conditional, branches, { pagination: { sizeArgument: 'first' } }],
    ['mutationTimer', conditional, branches, { costWeight: 2 }, { compare: 'mutation' }],
    ['introspectionOnly', '{view{' + columns + '}}', [[{}, { view: wide }]], undefined, { compare: 'expansion' }],
    ['timedInt', '{ integers }', [[{}, { integers }]], undefined, {
      schema: api.schemaFromSDL(api.parseSchema('type Query { integers: [Int!]! }')),
      resolvers: { 'Query.integers': () => integers }, compare: 'query',
    }],
    ['timedMeta', '{ rows { __typename ' + selection + ' } }',
      [[{}, { rows: many.map(() => ({ __typename: 'Row', ...record })) }]], undefined,
      { resolvers: { 'Query.rows': () => many }, compare: 'query' }],
    ['timedEmpty', '{ rows {' + repeat(300, i => 'a' + i + ':value').join(' ') + '}}',
      [[{}, { rows: [] }]], undefined, { resolvers: { 'Query.rows': () => [], 'Row.value': () => 1 }, compare: 'query' }],
  );
}
const filter = new RegExp(process.argv[2] ?? '');
const windows = Number(process.env.GQQQL_COST_WINDOWS ?? 24);
const mode = process.argv[3] ?? 'warm';
assert(['warm', 'first', 'hit', 'admission'].includes(mode));
const queryMs = Number(process.env.GQQQL_COST_QUERY_MS ?? 30000);
for (const [name, query, cases, policy, variant] of fixtures) {
  if (!filter.test(name)) continue;
  const schemaForRow = variant?.schema ?? api.schemaFromSDL(schema, policy && { fieldPolicies: { 'Query.rows': policy } });
  const inputs = cases.map(([variables]) => ({ query, variables }));
  const compare = variant?.compare ?? 'cost';
  const arms = [false, true].map(enabled => api.createRunner({
    schema: schemaForRow,
    plainResolvers: variant?.resolvers ?? {
      'Query.view': () => view, 'Query.rows': () => rows,
      'View.row': () => row, 'View.child': () => view,
      'Row.value': () => row.value, 'Row.tags': () => row.tags,
    },
    security: {
      limits: {
        maxAliasesPerOperation: 512, maxSelfReferences: 12,
        maxOperationCost: compare === 'cost' && enabled ? 2048 : Infinity,
        maxResponseNodes: compare === 'expansion' ? Infinity : 150000,
        ...(compare === 'expansion' && { maxNestedListExpansion: Infinity }),
      },
      ...(compare === 'expansion' && { introspection: { maxNestedListExpansion: enabled ? 300000 : Infinity } }),
      deadlines: {
        queryMs: compare === 'mutation' || (compare === 'query' && !enabled) ? Infinity : queryMs,
        mutationMs: compare === 'mutation' && enabled ? queryMs : Infinity,
      },
    },
  }));
  function check(outcome, i) {
    assert.deepEqual(JSON.parse(JSON.stringify(outcome.result)), { data: cases[i % cases.length][1] });
  }
  for (const runner of arms) {
    for (let i = 0; i < 8; i++) check(await runner.run(inputs[i % inputs.length]), i);
  }

  const serial = [0, 0];
  const count = mode === 'warm' ? (['small', 'deep', 'list', 'multiplier', 'pagination', 'timedEmpty'].includes(name) ? 800 : 160) : 32;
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
