import { executionWorkloads, flat, tree } from './execution-workloads.ts';
import { mercuriusSchema, mercuriusResolvers, mercuriusWorkloads } from './compat/mercurius-workloads.mjs';

export const commonFixtures = [
  'hello', 'wide', 'variables', 'flat50000', 'flat50000-callbacks',
  'deep-tree', 'custom-scalars', 'nested-defer',
];

export function scoreFixture(id) {
  if (['hello', 'wide', 'variables', 'multi-root', 'mixed-192'].includes(id)) {
    const { query, data: expected, variables } = mercuriusWorkloads[id];
    const resolvers = Object.fromEntries(Object.entries(mercuriusResolvers)
      .map(([name, fn]) => ['Query.' + name, fn]));
    const label = id === 'variables' ? 'wide with variables' : id;
    return { id, label, sdl: mercuriusSchema, query, expected, variables, resolvers, nativePlain: true };
  }
  if (id === 'flat50000' || id === 'flat50000-callbacks' || id === 'flat1000') {
    const fixture = flat(id === 'flat1000' ? 1000 : 50_000);
    return {
      ...fixture, id,
      label: id === 'flat50000' ? 'flat 50000 default properties' : fixture.name,
      resolvers: id === 'flat50000' ? {} : fixture.resolvers,
    };
  }
  if (id === 'deep-tree' || id === 'deep-narrow') {
    const fixture = id === 'deep-tree' ? tree(24, 512) : tree(18);
    return { ...fixture, id, label: fixture.name };
  }
  if (id === 'deep-narrow-observed') {
    const fixture = tree(18);
    return { ...fixture, id, label: id, resolvers: { ...fixture.resolvers } };
  }
  if (id === 'nested-arrays') {
    const label = 'nested arrays';
    return { ...executionWorkloads.find(({ name }) => name === label), id, label };
  }
  if (id === 'custom-scalars') {
    const items = Array.from({ length: 10_000 }, (_, id) => ({ id, label: 'item-' + id }));
    const coerce = value => '$' + value;
    return {
      id, label: 'custom scalar 10000',
      sdl: 'scalar Label type Query { items: [Item!]! } type Item { id: Int! label: Label! }',
      query: '{ items { id label } }',
      root: { items }, resolvers: { 'Item.label': row => row.label }, nativePlain: true,
      scalarOutputs: { Label: coerce },
      expected: { items: items.map(({ id, label }) => ({ id, label: coerce(label) })) },
    };
  }
  if (id === 'nested-defer') {
    const row = { id: 7, title: 'sample', items: Array.from({ length: 128 }, (_, i) => i) };
    return {
      id, label: 'nested defers', staged: true,
      sdl: 'type Query { rows: [Row!]! row: Row! } type Row { id: Int! title: String! items: [Int!]! children: [Row!]! }',
      query: '{ row { id ... @defer { title ... @defer { items } } } }',
      root: { row }, resolvers: {}, expected: { row },
    };
  }
}

export function requestText(query, sequence) {
  const name = 'Score' + sequence.toString(16).padStart(12, '0');
  const named = /^\s*query\s+[A-Za-z_][A-Za-z_0-9]*/;
  return named.test(query) ? query.replace(named, 'query ' + name) : 'query ' + name + ' ' + query;
}
