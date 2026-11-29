import assert from 'node:assert/strict';
import { createRunner } from '@gqqql/runner';
import { schemaFromSDL } from '@gqqql/schema';
import { parseSchema } from '@gqqql/schema-parser';
import {
  mercuriusHeaders, mercuriusResolvers, mercuriusSchema, mercuriusWorkloads, requestBody,
} from './compat/mercurius-workloads.mjs';

export async function* runnerProfileCacheCases() {
  const schema = schemaFromSDL(parseSchema(mercuriusSchema));
  const plainResolvers = Object.fromEntries(
    Object.entries(mercuriusResolvers).map(([name, resolve]) => ['Query.' + name, resolve]),
  );

  for (const workload of ['hello', 'wide', 'mixed-192']) {
    const fixture = mercuriusWorkloads[workload];
    const body = requestBody(fixture);
    const options = { method: 'POST', headers: mercuriusHeaders, body };
    const cases = [];
    for (const name of ['owned cache', 'caller cache']) {
      const parseCache = name === 'caller cache' ? new Map() : undefined;
      const handle = createRunner({ schema, plainResolvers, parseCache });
      const run = () => handle(new Request('http://localhost/graphql', options));
      for (let i = 0; i < 2; i++) {
        const response = await run();
        assert.equal(response.status, 200);
        assert.equal(await response.text(), JSON.stringify({ data: fixture.data }));
      }
      if (parseCache) assert.equal(parseCache.size, 1);
      cases.push({ name, asynchronous: true, async run() { await (await run()).arrayBuffer(); } });
    }
    yield { phase: 'runner-profile-cache', workload, cases };
  }
}
