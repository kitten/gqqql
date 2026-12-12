import { bench, describe } from 'vitest';
import { benchmarkCases } from './workloads.js';
import { matrixOptions } from './execution-preflight.js';

for (const { workload, cases } of benchmarkCases('parse')) {
  describe('parse ' + workload, () => {
    for (const { name, run } of cases) bench(name, () => {
      run();
    }, matrixOptions);
  });
}
