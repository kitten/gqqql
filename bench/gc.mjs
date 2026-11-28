import { createHash } from 'node:crypto';
import { Session } from 'node:inspector/promises';
import { performance, PerformanceObserver } from 'node:perf_hooks';
import { setImmediate } from 'node:timers/promises';
import { benchmarkCases, workloads } from './workloads.ts';

const iterations = 10_000;
const warmupIterations = 1_000;
const samplingInterval = 4096;

function repeat(run, count) {
  for (let i = 0; i < count; i++) run();
}

async function measureGc(run) {
  global.gc();
  await setImmediate();

  const entries = [];
  const observer = new PerformanceObserver(list => entries.push(...list.getEntries()));
  observer.observe({ entryTypes: ['gc'] });
  const start = performance.now();
  repeat(run, iterations);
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

async function measureAllocation(session, run) {
  global.gc();
  await session.post('HeapProfiler.startSampling', {
    samplingInterval,
    includeObjectsCollectedByMajorGC: true,
    includeObjectsCollectedByMinorGC: true,
  });
  repeat(run, iterations);
  const { profile } = await session.post('HeapProfiler.stopSampling');
  return profile.samples.reduce((sum, sample) => sum + sample.size, 0);
}

if (!global.gc) throw new Error('Run the GC harness with node --expose-gc.');

const session = new Session();
session.connect();
const rows = [];
const identity = process.argv[2] === 'document-identity';
try {
  for (const phase of identity ? ['document-identity'] : ['parse', 'print']) {
    const fixtures = identity
      ? (await import('./document-identity.ts')).identityCases(workloads)
      : benchmarkCases(phase);
    for (const { workload, cases } of fixtures) {
      for (const { name, run } of cases) {
        repeat(run, warmupIterations);
        const gc = await measureGc(run);
        const sampledAllocationBytes = await measureAllocation(session, run);
        rows.push({ phase, workload, name, ...gc, sampledAllocationBytes });
      }
    }
  }
} finally {
  session.disconnect();
}

const fixtureHash = createHash('sha256')
  .update(JSON.stringify(workloads.map(({ name, source }) => [name, source])))
  .digest('hex');
console.log(JSON.stringify({ iterations, warmupIterations, samplingInterval, fixtureHash, rows }, null, 2));
