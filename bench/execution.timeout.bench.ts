import { bench } from 'vitest';
import { matrixOptions, preflight } from './execution-preflight.js';
import { timeoutModes, timeoutWorkload } from './execution-timeout.js';

for (const mode of timeoutModes) {
  for (const count of [1, 512]) {
    const { name, run, expected } = timeoutWorkload(count, mode);
    await preflight(name, run, expected, true);
    bench(name, async () => { await run(); }, matrixOptions);
  }
}
