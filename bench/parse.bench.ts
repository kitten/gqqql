import { parse } from '@gqqql/query-parser';
import { literalLocations, parseWithFragmentArguments } from '@gqqql/query-parser/internal';
import { bench, describe, expect } from 'vitest';
import { benchmarkCases } from './workloads.js';
import { matrixOptions } from './execution-preflight.js';

for (const { workload, cases } of benchmarkCases('parse')) {
  describe('parse ' + workload, () => {
    for (const { name, run } of cases) bench(name, () => {
      run();
    }, matrixOptions);
  });
}

describe('source-backed literal locations', () => {
  for (const count of [1, 64, 256]) {
    const lines = Array.from({ length: count }, (_, index) => '  a' + index + ': field(value: "bad")');
    const source = '{\n' + lines.join('\r\n') + '\n}';
    const document = parse(source);
    const values = document.definitions[0].selectionSet.selections.flatMap(selection =>
      'arguments' in selection ? selection.arguments.map(argument => argument.value) : []);
    expect(values.map(literalLocations(source, document))).toEqual(lines.map((line, index) =>
      ({ line: index + 2, column: line.indexOf('"') + 1 })));
    bench(count + ' literals', () => { values.map(literalLocations(source, document)); }, matrixOptions);
  }
});


describe('fragment argument grammar selection', () => {
  const ordinary = 'query Q($n:Int){...F} fragment F on Query {value(n:$n)}';
  const proposed = 'query Q($n:Int){...F(n:$n)} fragment F($n:Int) on Query {value(n:$n)}';
  for (const [label, read, source] of [
    ['ordinary fragments', parse, ordinary],
    ['proposal enabled, ordinary fragments', parseWithFragmentArguments, ordinary],
    ['proposal retry', parseWithFragmentArguments, proposed],
  ] as const) {
    expect(read(source).definitions).toHaveLength(2);
    bench(label, () => { read(source); }, matrixOptions);
  }
});
