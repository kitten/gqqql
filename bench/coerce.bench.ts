import { bench, describe } from 'vitest';
import { matrixOptions, preflight } from './execution-preflight.js';
import { coerceReferences, compileAndCoerce, expected, warm } from './coerce-workload.js';

const cases = [{ name: 'compiled plan', run: warm }, { name: 'compile and run', run: compileAndCoerce }, ...coerceReferences()];
for (const { name, run } of cases) await preflight('coerce ' + name, run, expected, false);

describe('coerce nested variables', () => {
  for (const { name, run } of cases) bench(name, () => { run(); }, matrixOptions);
});
