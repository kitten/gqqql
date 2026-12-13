import { serialize } from '@gqqql/runtime/response';
import { bench, describe, expect } from 'vitest';
import { executionWorkloads, lazySize } from './execution-workloads.js';
import { matrixOptions, preflight, type Run } from './execution-preflight.js';
import { native, referenceVariants } from './execution-variants.js';

for (const workload of executionWorkloads) {
  const cases: { name: string; run: () => void | Promise<void> }[] = [];
  for (const asyncMode of [false, true]) {
    const mode = asyncMode ? 'async' : 'sync';
    const variants: { name: string; run: Run }[] = [];
    for (const batch of [false, true]) {
      const name = 'gqqql ' + mode + (batch ? ' batch' : ' per-object');
      const run = native(workload, asyncMode, batch);
      const expectedJson = JSON.stringify({ data: workload.expected });
      if (workload.lazyField) {
        const calls: (readonly number[])[] = [];
        const trace = native(workload, asyncMode, batch, ids => calls.push(ids));
        expect(serialize(await trace()), workload.name + ' / ' + name).toBe(expectedJson);
        expect(calls, workload.name + ' / ' + name + ' loader keys').toEqual([
          Array.from({ length: lazySize }, (_, id) => id),
        ]);
      } else {
        expect(serialize(await run()), workload.name + ' / ' + name).toBe(expectedJson);
      }
      variants.push({ name, run });
    }
    variants.push(...referenceVariants(workload, asyncMode));
    for (const { name, run } of variants) {
      await preflight(workload.name + ' / ' + name, run, { data: workload.expected }, asyncMode);
      cases.push({ name, run: asyncMode ? async () => { await run(); } : () => { run(); } });
    }
  }
  describe('execute ' + workload.name, () => {
    for (const { name, run } of cases) bench(name, run, matrixOptions);
  });
}
