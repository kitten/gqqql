import { bench, describe, expect } from 'vitest';
import { matrixOptions } from './execution-preflight.js';
import { trustedDocumentCases } from './trusted-document-workload.js';

for (const { workload, cases } of trustedDocumentCases()) {
  for (const { response } of cases) {
    if (!response) continue;
    for (let attempt = 0; attempt < 2; attempt++) {
      const result = await response();
      expect(result.status).toBe(200);
      expect(await result.text()).toBe('{"data":{"item":{"title":"Document","id":"1"}}}');
    }
  }
  describe(workload, () => {
    for (const { name, run } of cases) bench(name, run, matrixOptions);
  });
}
