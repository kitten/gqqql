import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import { workloads } from './workload-matrix.mjs';

const [requestedPhase, destination, pattern = ''] = process.argv.slice(2);
assert(requestedPhase && destination, 'Usage: node measure.mjs <phases|all> <report.json> [filter regexp]');
const filter = new RegExp(pattern);
const windowMs = Number(process.env.GQQQL_MEASURE_MS ?? 160);
assert(Number.isFinite(windowMs) && windowMs >= 50);
const lapCount = 3;

async function sample(run, asynchronous, duration) {
  const samples = [];
  let end = performance.now();
  const start = end;
  if (asynchronous) {
    do {
      const before = performance.now();
      await run();
      end = performance.now();
      samples.push((end - before) * 1000);
    } while (end - start < duration);
  } else {
    do {
      const before = performance.now();
      run();
      end = performance.now();
      samples.push((end - before) * 1000);
    } while (end - start < duration);
  }
  samples.sort((a, b) => a - b);
  return { hz: samples.length / (end - start) * 1000,
    p50: samples[Math.floor(.5 * (samples.length - 1))],
    p75: samples[Math.floor(.75 * (samples.length - 1))],
    p99: samples[Math.floor(.99 * (samples.length - 1))], count: samples.length };
}

const groups = new Map();
for (const selected of requestedPhase.split(',')) for await (const fixture of workloads(selected)) {
  const key = [fixture.phase, fixture.workload].join(' / ');
  let group = groups.get(key);
  if (!group) groups.set(key, group = { phase: fixture.phase, workload: fixture.workload, cases: [] });
  group.cases.push(...fixture.cases.filter(({ name }) => filter.test(key + ' / ' + name)));
}
const rows = [];
for (const { phase, workload, cases } of groups.values()) {
  if (!cases.length) continue;
  const schedules = cases.map(({ name, run, asynchronous = false }) => ({ name, run, asynchronous, laps: [] }));
  for (const { run, asynchronous } of schedules) await sample(run, asynchronous, windowMs / 2);
  for (let lap = 0; lap < lapCount; lap++) {
    const offset = Math.floor(lap * schedules.length / lapCount);
    const order = [...schedules.slice(offset), ...schedules.slice(0, offset)];
    if (lap % 2 !== 0) order.reverse();
    for (const { run, asynchronous, laps } of order) laps.push(await sample(run, asynchronous, windowMs));
  }
  for (const { name, laps } of schedules) rows.push({ phase, workload, name, laps });
}
assert(rows.length, 'No workloads matched');
await writeFile(destination, JSON.stringify({ node: process.version, windowMs, rows }) + '\n');
