import { bench, describe, expect } from 'vitest';
import { planningCases } from './execution-hot-path.js';
import { matrixOptions } from './execution-preflight.js';

for (const { workload, cases } of planningCases()) {
  for (const { run } of cases) {
    const { data: shown } = await run() as { data: { picked: Record<string, unknown>[] } };
    const { data: hidden } = await run() as { data: { picked: Record<string, unknown>[] } };
    expect(shown.picked).toHaveLength(16);
    expect(shown.picked[1]).toMatchObject({ id: 1, n0: 1, n19: 20 });
    expect(hidden.picked[1]).toEqual({ id: 1 });
    expect(hidden.picked[0]).toEqual({ id: 0, tag: 'other' });
  }
  describe(workload, () => {
    for (const { name, run } of cases) bench(name, () => { run(); }, matrixOptions);
  });
}
