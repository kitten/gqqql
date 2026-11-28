import { bench, describe, expect } from 'vitest';
import { parse } from '@gqqql/query-parser';
import { createRunner, type ValidationCache } from '@gqqql/runner';
import { matrixOptions } from './execution-preflight.js';
import { validationCases, validationFixtures, validationSchema } from './validation-workloads.js';

for (const { workload, cases } of validationCases()) {
  describe('validate ' + workload, () => {
    for (const { name, run } of cases) bench(name, () => { run(); }, matrixOptions);
  });
}

const schema = validationSchema();
const parseCache = new Map<string, ReturnType<typeof parse>>();
const validationCache: ValidationCache = new WeakMap();
const cachedRunner = createRunner({ schema, parseCache, validationCache });
const source = validationFixtures[0].source;
const requestURL = 'http://localhost/graphql?' + new URLSearchParams({ query: source });
const warm = await cachedRunner(new Request(requestURL));
expect(warm.status).toBe(200);
expect(await warm.json()).toHaveProperty('data');
const document = parseCache.get(source)!;
const profile = validationCache.get(schema)?.get(document)?.standard;
expect(profile).toEqual([]);

const hit = await cachedRunner(new Request(requestURL));
expect(await hit.json()).toHaveProperty('data');
expect(parseCache.get(source)).toBe(document);
expect(validationCache.get(schema)?.get(document)?.standard).toBe(profile);

// Its time includes HTTP handling, execution, and consuming the response.
describe('runner validation cache hit', () => {
  bench('warm HTTP response', async () => {
    const response = await cachedRunner(new Request(requestURL));
    await response.arrayBuffer();
  }, matrixOptions);
});
