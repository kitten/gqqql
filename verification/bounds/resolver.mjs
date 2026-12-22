// @ref LLP 0004#generated-bounds
import assert from 'node:assert/strict';
import fc from 'fast-check';

export function resolverProperties({ api, registries, property }) {
  const rowSchema = api.schemaFromSDL('type Query { rows: [Row] } type Row { values: [Int] }');
  for (const registry of registries.filter(
    r => r !== 'subscribeResolvers' && r !== 'abstractResolvers',
  )) {
    for (const observation of ['reads', 'data']) {
      property({
        name: registry + ' ' + observation,
        states: ['cold', 'warm', 'lookup'],
        arbitrary: fc.tuple(
          fc.integer({ min: 2, max: 10 }),
          fc.integer({ min: 1, max: 5 }),
          fc.boolean(),
        ),
        examples: [
          [2, 1, false],
          [2, 2, true],
        ],
        predicate: async ([count, width, promised], observe) => {
          const aliases = Array.from({ length: width }, (_, i) => 'a' + i);
          const document = api.parse('{rows{' + aliases.map(a => a + ':values').join(' ') + '}}');
          const rows = Array.from({ length: count }, () => ({}));
          for (let i = 0; i < 2; i++) {
            let reads = 0;
            const result = await api.execute({
              schema: rowSchema,
              document,
              root: { rows },
              [registry]: {
                get 'Row.values'() {
                  const index = ++reads;
                  observe('lookup', index);
                  return (_, parents) => {
                    const data =
                      registry === 'batchResolvers' ? parents.map(() => [index]) : [index];
                    return promised ? Promise.resolve(data) : data;
                  };
                },
              },
            });
            observe(i ? 'warm' : 'cold', { reads, rows: result.data?.rows?.length });
            if (observation === 'reads') assert.equal(reads, width);
            else {
              assert.equal(result.errors, undefined);
              assert.equal(result.data.rows.length, count);
              for (const row of result.data.rows)
                assert.deepEqual(
                  aliases.map(a => row[a]),
                  aliases.map((_, j) => [j + 1]),
                );
            }
          }
        },
      });
    }
  }

  const abstractSchema = api.schemaFromSDL(
    'type Query { rows: [Node] } interface Node { id: Int } type Row implements Node { id: Int }',
  );
  property({
    name: 'abstractResolvers data',
    states: ['lookup', 'completed'],
    arbitrary: fc.tuple(fc.integer({ min: 1, max: 10 }), fc.boolean()),
    examples: [
      [1, false],
      [2, true],
    ],
    predicate: async ([count, promised], observe) => {
      const rows = Array.from({ length: count }, (_, id) => ({ id }));
      const result = await api.execute({
        schema: abstractSchema,
        document: api.parse('{rows{__typename id}}'),
        root: { rows },
        abstractResolvers: {
          get Node() {
            observe('lookup', 'Node');
            return () => (promised ? Promise.resolve('Row') : 'Row');
          },
        },
      });
      observe('completed', result.data?.rows?.length);
      assert.equal(result.errors, undefined);
      assert.deepEqual(
        result.data.rows.map(r => [r.__typename, r.id]),
        rows.map(r => ['Row', r.id]),
      );
    },
  });
}
