import assert from 'node:assert/strict';

export async function* workloads(phase) {
  if (phase === 'all' || phase === 'parse' || phase === 'print') {
    const { benchmarkCases } = await import('./workloads.ts');
    for (const kind of ['parse', 'print']) if (phase === 'all' || phase === kind) {
      for (const fixture of benchmarkCases(kind)) yield { phase: kind, ...fixture };
    }
  }
  if (phase === 'all' || phase === 'parser-hot-path') {
    const { parserCases } = await import('./parser-hot-path.ts');
    for (const fixture of parserCases()) yield { phase: 'parser-hot-path', ...fixture };
  }
  if (phase === 'all' || phase === 'validate') {
    const { validationCases, validationReferences } = await import('./validation-workloads.ts');
    for (const fixture of [...validationCases(), ...validationReferences()]) yield { phase: 'validate', ...fixture };
  }
  if (phase === 'all' || phase === 'coerce') {
    const { coerceReferences, compileAndCoerce, expected, warm } = await import('./coerce-workload.ts');
    const cases = [{ name: 'compiled plan', run: warm }, { name: 'compile and run', run: compileAndCoerce }, ...coerceReferences()];
    for (const { run } of cases) assert.deepEqual(JSON.parse(JSON.stringify(run())), expected);
    yield { phase: 'coerce', workload: 'nested variables', cases };
  }
  if (phase === 'all' || phase === 'execution') {
    const { executionWorkloads } = await import('./execution-workloads.ts');
    const { native, referenceVariants } = await import('./execution-variants.ts');
    for (const workload of executionWorkloads) for (const asynchronous of [false, true]) {
      const mode = asynchronous ? 'async' : 'sync';
      const cases = [
        { name: 'gqqql ' + mode + ' per-object', run: native(workload, asynchronous, false) },
        { name: 'gqqql ' + mode + ' batch', run: native(workload, asynchronous, true) },
        ...referenceVariants(workload, asynchronous),
      ];
      for (const { run } of cases) assert.deepEqual(JSON.parse(JSON.stringify(await run())), { data: workload.expected });
      yield { phase: 'execution', workload: workload.name, cases: cases.map(entry => ({ ...entry, asynchronous })) };
    }
  }
  if (phase === 'all' || phase === 'execution-hot-path') {
    const { executionHotCases } = await import('./execution-hot-path.ts');
    const { executionWorkloads } = await import('./execution-workloads.ts');
    for (const { workload, cases, expected } of executionHotCases(executionWorkloads)) {
      for (const { run } of cases) assert.deepEqual(JSON.parse(JSON.stringify(await run())), expected);
      yield { phase: 'execution-hot-path', workload, cases };
    }
  }
  if (phase === 'all' || phase === 'execution-planning') {
    const { planningCases } = await import('./execution-hot-path.ts');
    for (const fixture of planningCases()) yield { phase: 'execution-planning', ...fixture };
  }
  if (phase === 'all' || phase === 'introspection') {
    const { introspectionCases } = await import('./introspection-workloads.ts');
    for (const { workload, cases, expected } of introspectionCases()) {
      for (const { run } of cases) assert.deepEqual(JSON.parse(JSON.stringify(await run())), expected);
      yield { phase: 'introspection', workload, cases };
    }
  }
  if (phase === 'all' || phase === 'subscription') {
    const { consume, eventCount, expected } = await import('./subscription-workload.ts');
    const results = [];
    assert.equal(await consume(event => results.push(event)), eventCount);
    assert.deepEqual(JSON.parse(JSON.stringify(results)), expected);
    yield { phase: 'subscription', workload: '128 events', cases: [{ name: 'native', run: consume, asynchronous: true }] };
  }
  if (phase === 'all' || phase === 'incremental') {
    const { incrementalCases } = await import('./incremental-workloads.ts');
    for (const { workload, cases, collect, expected } of incrementalCases()) {
      assert.deepEqual(await collect(), expected);
      yield { phase: 'incremental', workload, cases };
    }
  }
  if (phase === 'all' || phase === 'runner') {
    const { handlers, mediaType, workloads: fixtures } = await import('./runner-workloads.ts');
    for (const { name: workload, request, expected } of fixtures) {
      const cases = [];
      for (const { name, handle } of handlers) {
        const response = await handle(request());
        assert.equal(response.status, 200);
        assert.equal(response.headers.get('content-type').split(';')[0].trim(), mediaType);
        assert.deepEqual(await response.json(), expected);
        cases.push({ name, asynchronous: true, async run() { await (await handle(request())).arrayBuffer(); } });
      }
      yield { phase: 'runner', workload, cases };
    }
  }
  if (phase === 'all' || phase === 'runner-cache') {
    const { warmValidationRequest } = await import('./validation-workloads.ts');
    yield { phase: 'runner', workload: 'validation cache hit',
      cases: [{ name: 'gqqql runner', run: await warmValidationRequest(), asynchronous: true }] };
  }
  if (phase === 'all' || phase === 'trusted') {
    const { trustedDocumentCases } = await import('./trusted-document-workload.ts');
    for (const fixture of trustedDocumentCases()) yield { phase: 'trusted', ...fixture };
  }
}
