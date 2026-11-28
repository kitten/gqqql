import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { Session } from 'node:inspector/promises';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { workloads } from './workload-matrix.mjs';

const [requestedPhase, destination, pattern = ''] = process.argv.slice(2);
assert(global.gc && requestedPhase && destination, 'Usage: node --expose-gc profile.mjs <phase|all> <report.json> [filter regexp]');
const filter = new RegExp(pattern);
const duration = Number(process.env.GQQQL_PROFILE_MS ?? 200);
assert(Number.isFinite(duration) && duration >= 50);
const rawDirectory = process.env.GQQQL_PROFILE_RAW_DIR;
if (rawDirectory) await mkdir(rawDirectory, { recursive: true });

async function repeat(run, asynchronous, ms) {
  const started = performance.now();
  let operations = 0;
  if (asynchronous) {
    do { await run(); operations++; } while (performance.now() - started < ms);
  } else {
    do { run(); operations++; } while (performance.now() - started < ms);
  }
  return operations;
}

function frameName(frame) {
  let file = frame.url;
  if (file.includes('/node_modules/.pnpm/')) file = file.split('/node_modules/.pnpm/').at(-1);
  else if (file.startsWith('file:')) file = file.split(/\/(?:bench|packages)\//).at(-1);
  return [frame.functionName || '(anonymous)', file && file + ':' + (frame.lineNumber + 1)].filter(Boolean).join(' · ');
}

function add(table, frame, count) {
  const name = frameName(frame);
  table.set(name, (table.get(name) ?? 0) + count);
}

function hottest(table) {
  const total = [...table.values()].reduce((a, b) => a + b, 0);
  const top = [...table].sort((a, b) => b[1] - a[1]).slice(0, 5)
    .map(([frame, count]) => [frame, Math.round(1000 * count / total) / 10]);
  return { total, top };
}

function summarizeCPU(profile) {
  const nodes = new Map(profile.nodes.map(node => [node.id, node.callFrame]));
  const times = new Map();
  for (let i = 0; i < profile.samples.length; i++) {
    add(times, nodes.get(profile.samples[i]), profile.timeDeltas[i]);
  }
  return hottest(times);
}

function summarizeHeap(profile) {
  const frames = new Map();
  const stack = [profile.head];
  while (stack.length) {
    const node = stack.pop();
    if (node.selfSize) add(frames, node.callFrame, node.selfSize);
    for (const child of node.children) stack.push(child);
  }
  return hottest(frames);
}

const samplingInterval = 4096;
const session = new Session();
session.connect();
const rows = [];
try {
  await session.post('Profiler.enable');
  await session.post('Profiler.setSamplingInterval', { interval: 100 });
  for await (const { phase, workload, cases } of workloads(requestedPhase)) for (const { name, run, asynchronous = false } of cases) {
    if (!filter.test([phase, workload, name].join(' / '))) continue;
    await repeat(run, asynchronous, duration);
    global.gc();
    await session.post('Profiler.start');
    const cpuOperations = await repeat(run, asynchronous, duration);
    const { profile: cpu } = await session.post('Profiler.stop');
    global.gc();
    await session.post('HeapProfiler.startSampling', {
      samplingInterval, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true,
    });
    const heapOperations = await repeat(run, asynchronous, duration);
    const { profile: heap } = await session.post('HeapProfiler.stopSampling');
    if (rawDirectory) {
      const stem = [phase, workload, name].join('-').replace(/[^a-zA-Z0-9-]+/g, '-');
      await writeFile(join(rawDirectory, stem + '.cpuprofile'), JSON.stringify(cpu));
      await writeFile(join(rawDirectory, stem + '.heapprofile'), JSON.stringify(heap));
    }
    const allocation = summarizeHeap(heap);
    rows.push({ phase, workload, name, cpuOperations, heapOperations, cpu: summarizeCPU(cpu),
      heap: { ...allocation, bytesPerOperation: Math.round(allocation.total / heapOperations) } });
  }
} finally {
  session.disconnect();
}
assert(rows.length, 'No workloads matched');
await writeFile(destination, JSON.stringify({ node: process.version, duration, samplingInterval, rows }, null, 2) + '\n');
console.log('Wrote ' + rows.length + ' CPU and allocation profiles.');
