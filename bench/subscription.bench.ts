import { bench, describe, expect } from 'vitest';
import { matrixOptions } from './execution-preflight.js';
import type { ExecutionResult } from '@gqqql/execution';
import { cancelPending, consume, consumeOverlapping, eventCount, expected } from './subscription-workload.js';

for (let attempt = 0; attempt < 2; attempt++) {
  for (const run of [consume, consumeOverlapping]) {
    const results: ExecutionResult[] = [];
    expect(await run(event => results.push(event))).toBe(eventCount);
    expect(results).toEqual(expected);
  }
  expect(await cancelPending()).toBe(true);
}

describe('subscription event throughput', () => {
  bench('open and drain ' + eventCount + ' events', async () => { await consume(); }, matrixOptions);
  bench('open and drain ' + eventCount + ' overlapping events', async () => { await consumeOverlapping(); }, matrixOptions);
  bench('cancel a pending pull', async () => { await cancelPending(); }, matrixOptions);
});
