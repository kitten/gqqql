import { bench, describe, expect } from 'vitest';
import { matrixOptions } from './execution-preflight.js';

import { handlers, mediaType, workloads } from './runner-workloads.js';

for (const { name, request, expected } of workloads) {
  for (const { name: implementation, handle } of handlers) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const response = await handle(request());
      const label = name + ' / ' + implementation;
      expect(response.status, label).toBe(200);
      const contentType = response.headers.get('content-type')?.split(';')[0].trim();
      expect(contentType, label).toBe(mediaType);
      expect(await response.json(), label).toEqual(expected);
    }
  }

  describe('Fetch ' + name, () => {
    for (const { name: implementation, handle } of handlers) {
      bench(implementation, async () => {
        const response = await handle(request());
        await response.arrayBuffer();
      }, matrixOptions);
    }
  });
}
