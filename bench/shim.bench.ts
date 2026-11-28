import { bench, describe } from 'vitest';
import { matrixOptions } from './execution-preflight.js';
import { shimBoundaryCases } from './shim-boundary-workloads.js';

for (const { workload, cases } of shimBoundaryCases) {
  describe(workload, () => {
    for (const { name, run } of cases) bench(name, () => { run(); }, matrixOptions);
  });
}
