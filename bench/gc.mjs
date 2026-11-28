import { createHash } from 'node:crypto';
import { Session } from 'node:inspector/promises';
import { performance, PerformanceObserver } from 'node:perf_hooks';
import { setImmediate } from 'node:timers/promises';
import { benchmarkCases, workloads } from './workloads.ts';

const phaseOption = process.argv[2];
const iterations = ['execution-hot-path', 'execution-planning', 'incremental', 'trusted-documents'].includes(phaseOption) ? 1_000 : 10_000;
const warmupIterations = 1_000;
const samplingInterval = 4096;

function repeat(run, count) {
  for (let i = 0; i < count; i++) run();
}

async function repeatAsync(run, count) {
  for (let i = 0; i < count; i++) await run();
}

async function measureGc(run, asynchronous) {
  global.gc();
  await setImmediate();

  const entries = [];
  const observer = new PerformanceObserver(list => entries.push(...list.getEntries()));
  observer.observe({ entryTypes: ['gc'] });
  const start = performance.now();
  if (asynchronous) await repeatAsync(run, iterations);
  else repeat(run, iterations);
  const end = performance.now();
  await setImmediate();
  await setImmediate();
  entries.push(...observer.takeRecords());
  observer.disconnect();

  const measured = entries.filter(entry => entry.startTime >= start && entry.startTime < end);
  return {
    gcEvents: measured.length,
    gcMs: measured.reduce((sum, entry) => sum + entry.duration, 0),
  };
}

async function measureAllocation(session, run, asynchronous) {
  global.gc();
  await session.post('HeapProfiler.startSampling', {
    samplingInterval,
    includeObjectsCollectedByMajorGC: true,
    includeObjectsCollectedByMinorGC: true,
  });
  if (asynchronous) await repeatAsync(run, iterations);
  else repeat(run, iterations);
  const { profile } = await session.post('HeapProfiler.stopSampling');
  return profile.samples.reduce((sum, sample) => sum + sample.size, 0);
}

if (!global.gc) throw new Error('Run the GC harness with node --expose-gc.');

const session = new Session();
session.connect();
const rows = [];
let digestWorkloads = workloads;
try {
  for (const phase of phaseOption ? [phaseOption] : ['parse', 'print']) {
    let fixtures;
    if (phase === 'document-identity') {
      fixtures = (await import('./document-identity.ts')).identityCases(workloads);
    } else if (phase === 'parser-hot-path') {
      const { numericLiteralFixture, parserCases, parserFixtures } = await import('./parser-hot-path.ts');
      fixtures = parserCases();
      digestWorkloads = [...parserFixtures, numericLiteralFixture];
    } else if (phase === 'validation') {
      const { validationCases, validationFixtures } = await import('./validation-workloads.ts');
      fixtures = validationCases();
      digestWorkloads = validationFixtures;
    } else if (phase === 'execution-hot-path') {
      const { executionHotCases } = await import('./execution-hot-path.ts');
      const { executionWorkloads } = await import('./execution-workloads.ts');
      fixtures = executionHotCases(executionWorkloads);
      digestWorkloads = fixtures.map(({ workload: name, source }) => ({ name, source }));
    } else if (phase === 'execution-planning') {
      const { planningCases } = await import('./execution-hot-path.ts');
      fixtures = planningCases();
      digestWorkloads = fixtures.map(({ workload: name, source }) => ({ name, source }));
    } else if (phase === 'incremental') {
      const { incrementalCases } = await import('./incremental-workloads.ts');
      fixtures = incrementalCases();
      digestWorkloads = fixtures.map(({ workload: name, source }) => ({ name, source }));
    } else if (phase === 'introspection') {
      const { introspectionCases } = await import('./introspection-workloads.ts');
      fixtures = introspectionCases();
      digestWorkloads = fixtures.map(({ workload: name, source }) => ({ name, source }));
    } else if (phase === 'trusted-documents') {
      const { trustedDocumentCases } = await import('./trusted-document-workload.ts');
      fixtures = trustedDocumentCases();
      digestWorkloads = fixtures.map(({ workload: name, source }) => ({ name, source }));
    } else if (phase === 'parse' || phase === 'print') {
      fixtures = benchmarkCases(phase);
    } else {
      throw new Error('Unknown GC workload: ' + phase);
    }
    for (const { workload, cases } of fixtures) {
      for (const { name, run, asynchronous = false } of cases) {
        if (asynchronous) await repeatAsync(run, warmupIterations);
        else repeat(run, warmupIterations);
        const gc = await measureGc(run, asynchronous);
        const sampledAllocationBytes = await measureAllocation(session, run, asynchronous);
        rows.push({ phase, workload, name, ...gc, sampledAllocationBytes });
      }
    }
  }
} finally {
  session.disconnect();
}

const fixtureHash = createHash('sha256')
  .update(JSON.stringify(digestWorkloads.map(({ name, source }) => [name, source])))
  .digest('hex');
console.log(JSON.stringify({ iterations, warmupIterations, samplingInterval, fixtureHash, rows }, null, 2));
