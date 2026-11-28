import { bench, describe } from 'vitest';
import { matrixOptions } from './execution-preflight.js';
import { validationCases, validationReferences, warmValidationRequest } from './validation-workloads.js';

const references = new Map(validationReferences().map(({ workload, cases }) => [workload, cases]));

for (const { workload, cases } of validationCases()) {
  describe('validate ' + workload, () => {
    for (const { name, run } of [...cases, ...references.get(workload)!]) bench(name, () => { run(); }, matrixOptions);
  });
}

const warm = await warmValidationRequest();
describe('runner validation cache hit', () => {
  bench('warm HTTP response', warm, matrixOptions);
});
