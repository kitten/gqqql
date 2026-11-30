import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setImmediate } from 'node:timers/promises';
import { getHeapStatistics, writeHeapSnapshot } from 'node:v8';
import { execute } from '@gqqql/execution';
import { parse } from '@gqqql/query-parser';
import { createRunner } from '@gqqql/runner';
import { schemaFromSDL } from '@gqqql/schema';
import { parseSchema } from '@gqqql/schema-parser';

const [mode, control] = process.argv.slice(2);
assert(['native', 'shim', 'runner'].includes(mode) && (control === undefined || control === 'retain'),
  'Usage: node --expose-gc response-key-retention.mjs <native|shim|runner> [retain]');
assert(global.gc, 'Run with --expose-gc.');
const retain = control === 'retain';
const sdl = 'type Query { items: [Item!]! } type Item { value: Int! label: String! }';
const root = { items: [{ value: 42, label: 'row' }] };
const nativeSchema = schemaFromSDL(parseSchema(sdl));
const retained = [];

let run;
if (mode === 'shim') {
  const shim = await import('@gqqql/graphql-js');
  const schema = shim.buildSchema(sdl);
  run = source => shim.executeSync({ schema, document: shim.parse(source), rootValue: root });
} else if (mode === 'runner') {
  const handle = createRunner({ schema: nativeSchema, root });
  run = async source => {
    const response = await handle(new Request('http://127.0.0.1/graphql', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query: source }),
    }));
    assert.equal(response.status, 200);
    return response.json();
  };
} else {
  run = source => execute({ schema: nativeSchema, document: parse(source), root });
}

const probeAlias = 'internerProbe';
const interned = [];
const ownKeys = Object.keys;
Object.keys = object => {
  const keys = ownKeys(object);
  const [key] = keys;
  if (keys.length === 1 && (key === probeAlias || key === 'label') && object[key] === 0) interned.push(key);
  return keys;
};
try {
  const result = await run('{ items { ' + probeAlias + ': value label } }');
  assert.equal(result.data.items[0][probeAlias], 42);
  assert.equal(result.data.items[0].label, 'row');
} finally {
  Object.keys = ownKeys;
}
assert.deepEqual(interned, [probeAlias, 'label'], 'Preflight must exercise projected response-key interning.');

async function batch(start, end) {
  for (let i = start; i < end; i++) {
    const suffix = (Math.imul(i + 0x15df36, 0x9e3779b1) >>> 0).toString(16).padStart(8, '0');
    const alias = 'heapAlias_' + suffix;
    const result = await run('{ items { ' + alias + ': value label } }');
    assert.equal(result.errors, undefined);
    const row = result.data.items[0];
    assert(Object.hasOwn(row, alias));
    assert.equal(row[alias], 42);
    assert.equal(row.label, 'row');
    if (retain && i >= 0) retained.push(row);
  }
}

async function collect() {
  for (let i = 0; i < 3; i++) {
    await setImmediate();
    global.gc();
  }
  const { used_heap_size: heapBytes, malloced_memory: mallocBytes } = getHeapStatistics();
  return { heapBytes, mallocBytes, rssBytes: process.memoryUsage().rss };
}

const total = 100_000;
const stride = 10_000;
await batch(-stride, 0);
const checkpoints = [{ documents: 0, ...await collect() }];
for (let documents = stride; documents <= total; documents += stride) {
  await batch(documents - stride, documents);
  checkpoints.push({ documents, ...await collect() });
}

let liveNames;
const temp = mkdtempSync(join(tmpdir(), 'gqqql-response-key-retention-'));
try {
  const snapshot = writeHeapSnapshot(join(temp, 'heap.heapsnapshot'));
  const { strings } = JSON.parse(readFileSync(snapshot, 'utf8'));
  liveNames = strings.filter(value => /^heapAlias_[0-9a-f]{8}$/.test(value)).length;
} finally {
  rmSync(temp, { recursive: true, force: true });
}
console.log(JSON.stringify({ engine: mode, node: process.version, retain, liveNames, retainedRows: retained.length, checkpoints }));
if (retain) {
  assert(liveNames >= total, 'Positive control must detect the intentionally retained keys.');
} else {
  const budget = 2 * 1024 * 1024;
  const steady = checkpoints.slice(1).map(({ heapBytes }) => heapBytes);
  assert(Math.max(...steady) - Math.min(...steady) <= budget, 'Post-GC heap did not stay flat.');
  assert(liveNames <= (mode === 'runner' ? 512 : 128), 'Too many unique response keys survived full collection.');
}

// NOTE(@kitten): The measured schema and caches belong to this live entry.
await batch(total, total + 1);
