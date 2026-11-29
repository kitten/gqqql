import assert from 'node:assert/strict';

export async function* workloads(phase) {
  if (phase === 'execution-locations') {
    const { locationCases } = await import('./execution-location-workloads.mjs');
    yield* locationCases();
  }
  if (phase === 'resolver-view') {
    const { resolverViewCases } = await import('./resolver-view-workloads.mjs');
    for (const fixture of resolverViewCases()) yield { phase, ...fixture };
  }
  if (phase === 'mercurius-execute') {
    const { mercuriusExecuteCases } = await import('./mercurius-execute-workloads.mjs');
    for (const fixture of mercuriusExecuteCases()) yield { phase, ...fixture };
  }
  if (phase === 'mercurius-warm') {
    const { mercuriusWarmCases } = await import('./mercurius-execute-workloads.mjs');
    yield* mercuriusWarmCases();
  }
  if (phase === 'shim-editable') {
    const { shimEditableCases } = await import('./mercurius-execute-workloads.mjs');
    for (const fixture of shimEditableCases()) yield { phase, ...fixture };
  }
  if (phase === 'shim-parse' || phase === 'shim-validate') {
    const { shimParserCases, shimValidationCases } = await import('./scoreboard-workloads.mjs');
    for (const fixture of phase === 'shim-parse' ? shimParserCases() : shimValidationCases()) {
      yield { phase, ...fixture };
    }
  }
  if (phase === 'mercurius-cold') {
    const { mercuriusWarmCases } = await import('./mercurius-execute-workloads.mjs');
    yield* mercuriusWarmCases(phase);
  }
  if (phase === 'shim-staged') {
    const { shimStagedCases } = await import('./scoreboard-workloads.mjs');
    yield* shimStagedCases();
  }
  if (phase === 'wide-scalars') {
    const { wideScalarCases } = await import('./wide-scalar-workloads.mjs');
    yield* wideScalarCases();
  }
  if (phase === 'feature-profiles') {
    const { featureProfileCases } = await import('./feature-profiles.mjs');
    yield* featureProfileCases();
  }
  if (phase === 'schema-precompute') {
    const { schemaPrecomputeCases } = await import('./schema-precompute-workloads.mjs');
    for (const fixture of schemaPrecomputeCases()) yield { phase, ...fixture };
  }
  if (phase === 'schema-build') {
    const { createGraphQL } = await import('@gqqql/runtime');
    const profiles = [false, true].map(enabled => ({
      name: enabled ? 'all on' : 'all off',
      runtime: createGraphQL({
        features: { fragmentArguments: enabled, oneOf: enabled, incrementalDelivery: enabled },
      }),
    }));
    for (const size of [1, 96]) {
      const types = Array.from({ length: size }, (_, index) =>
        `type Entry${index} { id: ID! label: String prices: [Int!]! related: [Entry${(index + 1) % size}!] }`);
      const root = types.map((_, index) => `entry${index}: Entry${index}`).join(' ');
      const document = profiles[0].runtime.parseSchema(`type Query { ${root} }
${types.join('\n')}`);
      const cases = profiles.map(({ name, runtime }) => {
        const run = () => runtime.schemaFromSDL(document);
        const schema = run();
        assert.equal(schema.types.get('Query').fields.length, size);
        assert.equal(schema.types.get('Entry0').fields.length, 4);
        assert.deepEqual(schema.buildErrors, []);
        return { name, run };
      });
      yield { phase, workload: size === 1 ? 'small' : '96 entry types', cases };
    }
  }
  if (phase === 'fragment-routing') {
    const { fragmentRoutingCases } = await import('./fragment-routing-workloads.mjs');
    for (const fixture of fragmentRoutingCases()) yield { phase, ...fixture };
  }
  if (phase === 'pipeline-async') {
    const { asyncPipelineCases } = await import('./pipeline-workloads.mjs');
    for await (const fixture of asyncPipelineCases()) yield { phase, ...fixture };
  }
  if (phase === 'argument-scale') {
    const { argumentScaleCases } = await import('./pipeline-workloads.mjs');
    for (const fixture of argumentScaleCases()) yield { phase, ...fixture };
  }
  if (phase === 'pipeline' || phase === 'pipeline-scale') {
    const { pipelineCases, scaledDocuments } = await import('./pipeline-workloads.mjs');
    const fixtures = phase === 'pipeline-scale' ? scaledDocuments() : undefined;
    for (const { workload, cases } of pipelineCases(undefined, fixtures)) yield { phase, workload, cases };
  }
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
  if (phase === 'all' || phase === 'printer-hot-path') {
    const { printerCases } = await import('./printer-hot-path.ts');
    for (const fixture of printerCases()) yield { phase: 'printer-hot-path', ...fixture };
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
  if (phase === 'all' || phase === 'breadth') {
    const { breadthCases } = await import('./breadth-workloads.ts');
    for (const fixture of await breadthCases()) yield { phase: 'breadth', ...fixture };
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
    const { consume, consumeOverlapping, cancelPending, eventCount, expected } = await import('./subscription-workload.ts');
    for (const [workload, run] of [['128 events', consume], ['128 overlapping events', consumeOverlapping]]) {
      const results = [];
      assert.equal(await run(event => results.push(event)), eventCount);
      assert.deepEqual(JSON.parse(JSON.stringify(results)), expected);
      yield { phase: 'subscription', workload, cases: [{ name: 'native', run, asynchronous: true }] };
    }
    assert.equal(await cancelPending(), true);
    yield { phase: 'subscription', workload: 'cancel pending pull',
      cases: [{ name: 'native', run: cancelPending, asynchronous: true }] };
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
  if (phase === 'runner-profile-cache') {
    const { runnerProfileCacheCases } = await import('./runner-profile-cache.mjs');
    yield* runnerProfileCacheCases();
  }
  if (phase === 'all' || phase === 'runner-cache') {
    const { warmValidationRequest } = await import('./validation-workloads.ts');
    yield { phase: 'runner', workload: 'validation cache hit',
      cases: [{ name: 'gqqql runner', run: await warmValidationRequest(), asynchronous: true }] };
  }
  if (phase === 'all' || phase === 'http-json') {
    const { httpJSONCases } = await import('./http-json-workloads.ts');
    for (const { workload, cases, preflight } of httpJSONCases()) {
      await preflight();
      yield { phase: 'http-json', workload, cases };
    }
  }
  if (phase === 'shim-engine') {
    const { engineCases } = await import('./runner-workloads.ts');
    for (const { workload, cases, expected } of await engineCases()) {
      for (const { run, asynchronous } of cases) {
        const result = run();
        assert.equal(typeof result?.then === 'function', asynchronous);
        assert.deepEqual(JSON.parse(JSON.stringify(await result)), expected);
      }
      yield { phase, workload, cases };
    }
  }
  if (phase === 'shim-boundary') {
    const { shimBoundaryCases } = await import('./shim-boundary-workloads.ts');
    for (const fixture of shimBoundaryCases) yield { phase, ...fixture };
  }
  if (phase === 'all' || phase === 'trusted') {
    const { trustedDocumentCases } = await import('./trusted-document-workload.ts');
    for (const fixture of trustedDocumentCases()) {
      for (const { response } of fixture.cases) {
        if (!response) continue;
        const result = await response();
        assert.equal(result.status, 200);
        assert.equal(await result.text(), '{"data":{"item":{"title":"Document","id":"1"}}}');
      }
      yield { phase: 'trusted', ...fixture };
    }
  }
  if (phase === 'all' || phase === 'document-identity') {
    const { identityCases } = await import('./document-identity.ts');
    const { workloads: documents } = await import('./workloads.ts');
    for (const fixture of identityCases(documents)) yield { phase: 'document-identity', ...fixture };
  }
}
