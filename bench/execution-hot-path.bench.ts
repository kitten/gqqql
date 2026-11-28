import { bench, describe, expect } from 'vitest';
import { executionHotCases } from './execution-hot-path.js';
import { executionWorkloads } from './execution-workloads.js';
import { matrixOptions } from './execution-preflight.js';

for (const { workload, expected, cases } of executionHotCases(executionWorkloads)) {
  for (const { name, run } of cases) expect(await run(), workload + ' / ' + name).toEqual(expected);
  describe(workload, () => {
    for (const { name, run } of cases) bench(name, name === 'async resolver' ? async () => { await run(); } : () => { run(); }, matrixOptions);
  });
}
