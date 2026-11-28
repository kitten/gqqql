import assert from 'node:assert/strict';
import { print } from '@gqqql/printer';
import { parse } from '@gqqql/query-parser';
import { parseSchema } from '@gqqql/schema-parser';

export function printerCases() {
  const encoder = new TextEncoder();
  const fixtures = [
    { workload: 'deep selections', parse, source: '{ node '.repeat(128) + '}'.repeat(128) },
    { workload: 'quoted and block strings', parse, source: '{ ' +
      String.raw`node(a: "a\u007fb\u0085c", b: """first
        second
        third""") `.repeat(64) + '}' },
    { workload: 'SDL definitions', parse: parseSchema, source: Array.from({ length: 64 }, (_, i) =>
      `"""Record ${i}"""\ntype Record${i} { id: ID! items(limit: Int = 10): [String!]! }`,
    ).join('\n') },
  ];
  return fixtures.map(({ workload, parse, source }) => {
    const document = parse(source);
    const run = () => print(document);
    assert.deepEqual(parse(run()), document, workload);
    return { workload, cases: [
      { name: 'gqqql', run },
      { name: 'gqqql UTF-8', run: () => encoder.encode(run()) },
    ] };
  });
}
