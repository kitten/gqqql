import assert from 'node:assert/strict';
import { execute } from '@gqqql/execution';
import { parse } from '@gqqql/query-parser';
import { schemaFromSDL } from '@gqqql/schema';
import { parseSchema } from '@gqqql/schema-parser';
import { validate } from '@gqqql/validation';

export function* wideScalarCases() {
  const schema = schemaFromSDL(parseSchema(`
    type Query { rows: [Row!]! }
    type Row { id: ID! label: String! count: Int! active: Boolean! ratio: Float! rank: Rank! units: Units! }
    enum Rank { FIRST SECOND }
    scalar Units
  `));
  const rows = Array.from({ length: 500 }, (_, index) => ({
    id: String(index), label: 'row ' + index, count: index, active: index % 2 === 0,
    ratio: index + 0.125, rank: index % 2 === 0 ? 'FIRST' : 'SECOND', units: index * 2,
  }));
  const root = { rows };
  const builtins = 'key: id text: label number: count enabled: active weight: ratio rank';
  const project = ({ id, label, count, active, ratio, rank }) => ({
    key: id, text: label, number: count, enabled: active, weight: ratio, rank,
  });
  for (const { workload, selection, expected, scalars } of [
    { workload: 'Float column', selection: 'weight: ratio', expected: rows.map(row => ({ weight: row.ratio })) },
    { workload: 'builtins and enum', selection: builtins, expected: rows.map(project) },
    {
      workload: 'custom scalar registry', selection: builtins + ' unit: units',
      expected: rows.map(row => ({ ...project(row), unit: 'u' + row.units })),
      scalars: new Map([['Units', { coerceResult: value => 'u' + value }]]),
    },
  ]) {
    const document = parse('{ rows { ' + selection + ' } }');
    assert.deepEqual(validate(schema, document), []);
    const request = { schema, document, root, scalars };
    const run = () => execute(request);
    const result = run();
    assert.equal(typeof result.then, 'undefined');
    assert.equal(JSON.stringify(result), JSON.stringify({ data: { rows: expected } }));
    yield { phase: 'wide-scalars', workload, cases: [{ name: 'native', run }] };
  }
}
