import { execute, getSelection, type ExecutionRequest, type ResolverField } from '@gqqql/execution';
import { parse } from '@gqqql/query-parser';
import { schemaFromSDL } from '@gqqql/schema';
import { parseSchema } from '@gqqql/schema-parser';
import { bench, describe } from 'vitest';
import { matrixOptions, preflight } from './execution-preflight.js';

const schema = schemaFromSDL(parseSchema(`
  type Query { row: Row rows: [Row] }
  type Row { id: Int next: Row }
`));
const source = '{ row { id left: next { id } right: next { id } } }';
const row = { id: 1, next: { id: 2 } };
const expected = { data: { row: { id: 1, left: { id: 2 }, right: { id: 2 } } } };

for (const fresh of [false, true]) {
  const cases: { name: string; run: () => void }[] = [];
  for (const mode of ['plain', 'rich', 'batch']) {
    const workloads = mode === 'plain' ? [0] : [0, 1, 16, 'iterate'] as const;
    for (const count of workloads) {
      const label = count === 'iterate' ? count : count + (count === 1 ? ' lookup' : ' lookups');
      const name = mode + ' / ' + label;
      function resolve(field: ResolverField) {
        if (!count) return row;
        const selection = getSelection(field);
        if (count === 'iterate') {
          let found = false;
          for (const [name, child] of selection) {
            if (name === 'next') found = child.has('id');
          }
          if (!found) throw Error('Missing child');
        } else {
          for (let i = 0; i < count; i++) {
            if (!selection.has('next', 'id')) throw Error('Missing selection');
          }
        }
        return row;
      }
      const request: ExecutionRequest = {
        schema, document: parse(source),
        ...(mode === 'plain'
          ? { plainResolvers: { 'Query.row': () => row } }
          : mode === 'rich'
            ? { resolvers: { 'Query.row': (_parent, _args, _context, field) => resolve(field) } }
            : { batchResolvers: { 'Query.row': field => [resolve(field)] } }),
      };
      const run = fresh ? () => execute({ ...request, document: parse(source) }) : () => execute(request);
      await preflight(name, run, expected, false);
      cases.push({ name, run: () => { run(); } });
    }
  }
  describe(fresh ? 'selection / parse and execute' : 'selection / warm', () => {
    for (const { name, run } of cases) bench(name, run, matrixOptions);
  });
}

const rows = Array.from({ length: 8 }, (_, i) => ({ id: i + 1, next: { id: i + 2 } }));
const dynamic = {
  schema,
  document: parse('query($show: Boolean!) { row { id left: next @include(if: $show) { id } right: next { id } } }'),
  variables: { show: true },
  root: { row },
};
const list = { schema, document: parse('{ rows { id next { id } } }'), root: { rows } };
const listResult = { data: { rows } };
const id = (parent: unknown) => (parent as { id: number }).id;
const unused: [string, ExecutionRequest, unknown][] = [
  ['dynamic / default', dynamic, expected],
  ['dynamic / plain', { ...dynamic, plainResolvers: { 'Query.row': () => row } }, expected],
  ['dynamic / rich', { ...dynamic, resolvers: { 'Query.row': () => row } }, expected],
  ['dynamic / batch', { ...dynamic, batchResolvers: { 'Query.row': () => [row] } }, expected],
  ['list / plain', { ...list, plainResolvers: { 'Row.id': id } }, listResult],
  ['list / rich', { ...list, resolvers: { 'Row.id': id } }, listResult],
  ['list / batch', { ...list, batchResolvers: { 'Row.id': (_info, parents) => parents.map(id) } }, listResult],
];
for (const [name, request, result] of unused) {
  await preflight(name, () => execute(request), result, false);
}
describe('selection / unused', () => {
  for (const [name, request] of unused) bench(name, () => { execute(request); }, matrixOptions);
});
