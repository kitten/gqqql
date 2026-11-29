import assert from 'node:assert/strict';
import { execute } from '@gqqql/execution';
import * as shim from '@gqqql/graphql-js';
import { parse } from '@gqqql/query-parser';
import { schemaFromSDL } from '@gqqql/schema';
import { parseSchema } from '@gqqql/schema-parser';
import { flat, tree } from './execution-workloads.ts';

function engines(fixture) {
  const schema = schemaFromSDL(parseSchema(fixture.sdl));
  const shimSchema = shim.buildSchema(fixture.sdl);
  const document = parse(fixture.query);
  const shimDocument = shim.parse(fixture.query);
  return [
    { name: 'native', run: (root, fresh) =>
      execute({ schema, document: fresh ? parse(fixture.query) : document, root }) },
    { name: 'shim', run: (root, fresh) =>
      shim.executeSync({ schema: shimSchema, document: fresh ? shim.parse(fixture.query) : shimDocument, rootValue: root }) },
  ];
}

export async function* locationCases() {
  const phase = 'execution-locations';
  for (const fixture of [flat(1), flat(1000), tree(18)]) {
    const implementations = engines(fixture);
    for (const fresh of [false, true]) {
      const cases = implementations.map(({ name, run }) => ({ name, run: () => run(fixture.root, fresh) }));
      for (const { run } of cases) {
        assert.deepEqual(JSON.parse(JSON.stringify(await run())), { data: fixture.expected });
      }
      yield { phase, workload: fixture.name + (fresh ? ' fresh success' : ' warm success'), cases };
    }
  }

  for (const size of [1, 1000]) {
    const original = flat(size);
    const fixture = { ...original, sdl: original.sdl.replace('[Widget!]!', '[Widget]!') };
    const rows = fixture.root.items;
    const failure = new Error('Unavailable');
    const root = { items: rows.map(row => row.id % 2 === 0 ? {
      id: row.id, get label() { throw failure; },
    } : row) };
    const implementations = engines(fixture);
    for (const fresh of size === 1 ? [false, true] : [false]) {
      const cases = implementations.map(({ name, run }) => ({ name, run: () => run(root, fresh) }));
      for (const { run } of cases) {
        const result = await run();
        assert.equal(result.errors?.length, Math.ceil(size / 2));
        assert.deepEqual(JSON.parse(JSON.stringify(result.data)), { items: rows.map(row => row.id % 2 === 0
          ? null : { key: row.id, label: row.label }) });
        for (const [index, error] of result.errors.entries()) {
          assert.equal(error.message, failure.message);
          assert.deepEqual(error.path, ['items', index * 2, 'label']);
          if (error.locations) assert.deepEqual(error.locations, [{ line: 1, column: fixture.query.indexOf('label') + 1 }]);
        }
      }
      yield { phase, workload: fixture.name + (fresh ? ' fresh failure' : ' warm failure'), cases };
    }
  }
}
