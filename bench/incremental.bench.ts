import { bench, describe, expect } from 'vitest';
import { matrixOptions } from './execution-preflight.js';
import { backpressureProbe, incrementalCases } from './incremental-workloads.js';

for (const { workload, collect, cases, expected } of incrementalCases()) {
  expect(await collect(), workload).toEqual(expected);
  describe(workload, () => {
    for (const { name, run } of cases) bench(name, run, matrixOptions);
  });
}

const pressure = await backpressureProbe();
expect(pressure).toMatchObject({
  first: { done: false, value: { data: { row: { items: [0] } }, hasNext: true } },
  later: { done: false, value: { incremental: [{ subPath: [1], items: [1] }], hasNext: true } },
  readsAfterInitial: 1,
  readsWithoutPull: 1,
  readsAfterPatch: 2,
  returns: 1,
  afterCancel: { done: true },
});
