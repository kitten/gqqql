import { bench, describe, expect } from 'vitest';
import { matrixOptions } from './execution-preflight.js';
import type { ExecutionResult } from '@gqqql/execution';
import { consume, eventCount, expected } from './subscription-workload.js';

for (let attempt = 0; attempt < 2; attempt++) {
  const results: ExecutionResult[] = [];
  expect(await consume(event => results.push(event))).toBe(eventCount);
  expect(results).toEqual(expected);
}

describe('subscription event throughput', () => {
  bench('open and drain ' + eventCount + ' events', async () => { await consume(); }, matrixOptions);
});
