import { parse } from '@gqqql/query-parser';
import { parseWithFragmentArguments } from '@gqqql/query-parser/internal';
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
