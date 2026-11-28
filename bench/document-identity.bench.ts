import { bench, describe } from 'vitest';
import { identityCases } from './document-identity.js';
import { matrixOptions } from './execution-preflight.js';
import { workloads } from './workloads.js';

for (const { workload, cases } of identityCases(workloads)) {
  describe('document identity ' + workload, () => {
    for (const { name, run } of cases) {
      bench(name, () => { run(); }, matrixOptions);
    }
  });
}
