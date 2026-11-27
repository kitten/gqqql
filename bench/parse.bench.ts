import { bench, describe } from 'vitest';
import { benchmarkCases } from './workloads.js';

for (const { workload, cases } of await benchmarkCases('parse')) {
  describe('parse ' + workload, () => {
    for (const { name, run } of cases) bench(name, () => {
      run();
    });
  });
}
