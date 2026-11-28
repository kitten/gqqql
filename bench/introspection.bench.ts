import { bench, describe, expect } from 'vitest';
import { matrixOptions } from './execution-preflight.js';
import { introspectionCases } from './introspection-workloads.js';

for (const { workload, cases, expected } of introspectionCases()) {
  for (const { run } of cases) expect(run()).toEqual(expected);
  describe(workload, () => {
    for (const { name, run } of cases) bench(name, () => { run(); }, matrixOptions);
  });
}
