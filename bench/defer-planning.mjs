// @ref LLP 0013#workloads
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { cpus, release } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parse } from '@gqqql/query-parser';
import { schemaFromSDL, withIncrementalDirectives } from '@gqqql/schema/internal';
import { parseSchema } from '@gqqql/schema-parser';
import { validate } from '@gqqql/validation';

const current = fileURLToPath(import.meta.resolve('@gqqql/execution'));
const baseline = process.env.GQQQL_DEFER_BASELINE;
assert(current.endsWith('/dist/index.js'), 'Run against a workspace build.');
if (baseline) {
  assert.notEqual(realpathSync(baseline), realpathSync(current), 'Use a separate baseline build.');
}

const root = { a: 1, b: 2, c: 3, d: 4 };
const asyncRoot = Object.fromEntries(Object.entries(root).map(([k, v]) => [k, async () => v]));
const keys = Array.from({ length: 48 }, (_, i) => 'v' + i);
const wide = keys.map(key => key + ':a').join(' ');
const values = Object.fromEntries(keys.map(key => [key, 1]));
const rows = Array.from({ length: 16 }, () => ({ a: 1, b: 2 }));
const disjoint = '{ a ... @defer { b } ... @defer { c } ... @defer { d } }';
const partial = '{ ... @defer { a b } ... @defer { b c } }';
let tree = { a: 1, b: 2 };
let query = 'a ... @defer { b }';
for (let i = 0; i < 16; i++) {
  tree = { child: tree };
  query = 'child { ' + query + ' }';
}
const cases = [
  ['deep', '{ ' + query + ' }', tree, tree, 1],
  ['cross-group', '{ ... @defer { ' + wide + ' } ... @defer { b v47:a } }', root, { ...values, b: 2 }, 3],
  ['same-group', '{ a ... @defer { x:b c x:b } }', root, { a: 1, x: 2, c: 3 }, 1],
  ['disjoint', disjoint, root, root, 3],
  ['duplicate', '{ a ... @defer { a } }', root, { a: 1 }, 0],
  ['partial', partial, root, { a: 1, b: 2, c: 3 }, 3],
  ['wide-disjoint', '{ b ... @defer { ' + wide + ' } }', root, { b: 2, ...values }, 1],
  ['wide-duplicate', '{ ... @defer { ' + wide + ' } b ' + wide + ' }', root, { ...values, b: 2 }, 0],
  ['late-overlap', '{ b ... @defer { ' + wide + ' b } }', root, { b: 2, ...values }, 1],
  ['repeated-fragment', '{ ...F ... @defer { ...F } } fragment F on Query { child { ... @defer { a } ... @defer { a b } } }',
    { child: root }, { child: { a: 1, b: 2 } }, 2],
  ['inherited-fragment', '{ child { a } ...F @defer } fragment F on Query { child { a b } }',
    { child: root }, { child: { a: 1, b: 2 } }, 1],
  ['nested-list', '{ rows { a ... @defer { b } } }', { rows }, { rows }, rows.length],
  ['async-disjoint', disjoint, asyncRoot, root, 3],
  ['async-partial', partial, asyncRoot, { a: 1, b: 2, c: 3 }, 3],
];

function check(frames, expected, count) {
  const data = structuredClone(frames[0].data);
  const announced = new Set();
  const pending = new Map();
  for (const frame of frames) {
    assert(!frame.errors);
    for (const { id, path } of frame.pending ?? []) {
      assert(!announced.has(id), 'Duplicate pending ID ' + id);
      announced.add(id);
      pending.set(id, path);
    }
    for (const patch of frame.incremental ?? []) {
      assert(!patch.errors);
      assert(pending.has(patch.id), 'Patch without a live pending ID ' + patch.id);
      let target = data;
      for (const key of [...pending.get(patch.id), ...(patch.subPath ?? [])]) target = target[key];
      for (const key of Object.keys(patch.data)) {
        assert(!Object.hasOwn(target, key), 'Repeated delivery of ' + key);
      }
      Object.assign(target, structuredClone(patch.data));
      count--;
    }
    for (const entry of frame.completed ?? []) assert(!entry.errors && pending.delete(entry.id));
  }
  assert.equal(count, 0);
  assert.equal(pending.size, 0);
  assert.deepEqual(data, expected);
}

async function measure(mode, probe) {
  const path = mode === 'baseline' ? baseline : current;
  const { executeIncrementally: execute } = await import(pathToFileURL(path).href);
  const schema = withIncrementalDirectives(schemaFromSDL(parseSchema(
    'type Query { child:Query a:Int b:Int c:Int d:Int rows:[Row!]! } type Row { a:Int b:Int }',
  )));
  for (const [label, text, source, expected, patches] of cases) {
    const document = parse(text);
    assert.deepEqual(validate(schema, document), []);
    const request = { schema, document, root: source, validate: false };
    for (const fresh of [true, false]) {
      const name = label + (fresh ? ' fresh' : ' reused');
      let seq = 0;
      async function run(frames) {
        const result = await execute(fresh ? { ...request, document: parse('query R' + seq++ + text) } : request);
        if ('next' in result) {
          for await (const frame of result) frames?.push(frame);
        } else frames?.push(result);
      }
      const frames = [];
      await run(frames);
      check(frames, expected, patches);
      async function lap(ms) {
        let n = 0;
        const start = performance.now();
        do {
          await run();
          n++;
        } while (performance.now() - start < ms);
        return { n, us: (performance.now() - start) * 1000 / n };
      }
      await lap(probe ? 120 : 220);
      const samples = [];
      if (probe) {
        global.gc();
        console.log('START');
        const { n } = await lap(200);
        global.gc();
        console.log('END ' + n);
      } else {
        for (let i = 0; i < 9; i++) samples.push((await lap(45)).us);
      }
      const repeat = [];
      await run(repeat);
      assert.equal(JSON.stringify(frames), JSON.stringify(repeat));
      console.log(JSON.stringify({ name, frames, samples }));
    }
  }
}

if (process.argv[2]) {
  assert(process.argv[2] === 'current' || (baseline && process.argv[2] === 'baseline'));
  await measure(process.argv[2], !!global.gc);
} else {
  compare();
}

function compare() {
  const results = new Map();
  const modes = baseline ? ['baseline', 'current'] : ['current'];
  for (const probe of [false, true]) {
    for (let pair = 0; pair < (probe ? 2 : 4); pair++) {
      for (const mode of pair % 2 ? [...modes].reverse() : modes) {
        const flags = probe ? ['--expose-gc', '--trace-gc-nvp'] : [];
        const output = execFileSync(process.execPath, [...flags, fileURLToPath(import.meta.url), mode], {
          encoding: 'utf8', maxBuffer: 64 * 1024 * 1024,
        });
        let bytes, pause, count;
        for (const line of output.split('\n')) {
          if (line === 'START') {
            bytes = pause = 0;
            count = undefined;
          } else if (line.startsWith('END ')) {
            count = Number(line.slice(4));
          } else if (line.startsWith('{')) {
            const { name, frames, samples } = JSON.parse(line);
            if (!results.has(name)) results.set(name, { frames, baseline: [], current: [] });
            const row = results.get(name);
            assert.equal(JSON.stringify(frames), JSON.stringify(row.frames), name);
            if (probe) assert(count > 0 && bytes > 0 && Number.isFinite(pause));
            row[mode].push(probe ? { bytes: bytes / count, pause: pause * 1000 / count } : samples);
          } else if (probe && !count && line.includes(' allocated=')) {
            bytes += Number(line.match(/ allocated=(\d+)/)[1]);
            if (!line.includes(' gc=mc ')) pause += Number(line.match(/pause=([\d.]+)/)[1]);
          }
        }
      }
    }
  }
  assert.equal(results.size, cases.length * 2);
  console.log('# Deferred field planning');
  console.log('\n', process.version, cpus()[0].model, process.platform, release(), process.arch,
    execFileSync('git', ['rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim());
  console.log('\nFull delivery in µs, p50 / p75 / p99 of 36 lap averages per build. Allocation and minor GC pause per operation from two separate samples.');
  if (baseline) console.log('\nFour alternating process pairs. Positive changes mean slower.');
  const headers = baseline
    ? ['Workload', 'Baseline', 'Current', 'Change', 'Bytes baseline → current', 'GC µs baseline → current']
    : ['Workload', 'Current', 'Bytes', 'GC µs'];
  console.log('\n| ' + headers.join(' | ') + ' |');
  console.log('| --- |' + ' ---: |'.repeat(headers.length - 1));
  for (const [name, row] of results) {
    const latest = summarize(row.current);
    if (!baseline) {
      console.log('|', name, '|', latest.time, '|', latest.bytes, '|', latest.gc, '|');
      continue;
    }
    const prior = summarize(row.baseline);
    const delta = (100 * (latest.median / prior.median - 1)).toFixed(1);
    console.log('|', name, '|', prior.time, '|', latest.time, '|', delta + '% |',
      prior.bytes, '→', latest.bytes, '|', prior.gc, '→', latest.gc, '|');
  }
}

function summarize(entries) {
  assert.equal(entries.length, 6);
  const times = entries.slice(0, 4).flat().sort((a, b) => a - b);
  assert.equal(times.length, 36);
  const q = [0.5, 0.75, 0.99].map(p => times[Math.ceil(times.length * p) - 1]);
  const mean = key => (entries[4][key] + entries[5][key]) / 2;
  return {
    median: q[0],
    time: q.map(t => t.toFixed(3)).join(' / '),
    bytes: Math.round(mean('bytes')),
    gc: mean('pause').toFixed(3),
  };
}
