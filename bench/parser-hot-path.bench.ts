import { bench, describe } from 'vitest';
import { matrixOptions } from './execution-preflight.js';
import { parserCases } from './parser-hot-path.js';

for (const { workload, cases } of parserCases()) {
  describe('parse ' + workload, () => {
    for (const { name, run } of cases) {
      bench(name, () => { run(); }, matrixOptions);
    }
  });
}
