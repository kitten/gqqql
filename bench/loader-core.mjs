// @ref LLP 0013#core-loader-comparisons
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { cpus, platform, release } from 'node:os';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import DataLoader from 'dataloader';
import { buildSchema, execute as executeStock, parse as parseStock } from 'graphql';

const args = process.argv.slice(2);
if (args.includes('--help')) {
  console.log('Usage: node --expose-gc bench/loader-core.mjs [--root directory] [--output file] [--samples 7] [--duration 100] [--only row-name] [--waves]');
  process.exit(0);
}
function option(name, fallback) {
  const index = args.indexOf(name);
  return index < 0 ? fallback : args[index + 1];
}
const root = resolve(option('--root', fileURLToPath(new URL('../', import.meta.url))));
const samples = Number(option('--samples', '7'));
const duration = Number(option('--duration', '100'));
const only = option('--only', undefined);
if (only !== undefined && args.includes('--waves')) throw Error('--only selects non-loader rows; run --waves separately');
if (!Number.isInteger(samples) || samples < 3 || !Number.isFinite(duration) || duration < 1) throw Error('Invalid sampling settings');
const load = (name, entry = 'index') => import(pathToFileURL(resolve(root, `packages/${name}/dist/${entry}.js`)).href);
const execution = await load('execution');
const { parse } = await load('query-parser');
const { parseSchema } = await load('schema-parser');
const { schemaFromSDL } = await load('schema');
const thenable = value => value !== null && (typeof value === 'object' || typeof value === 'function') && typeof value.then === 'function';
const percentile = (values, fraction) => [...values].sort((a, b) => a - b)[Math.min(values.length - 1, Math.floor(values.length * fraction))];
const output = { root, node: process.version, cpu: cpus()[0]?.model, os: `${platform()} ${release()}`, samples, durationMs: duration, rows: [] };

function leaf(depth) {
  return depth ? { id: depth, child: leaf(depth - 1) } : { id: 0, child: null };
}
const sdl = 'type Query { hello: Int!, nodes: [Node!]!, node: Node! } type Mutation { ' +
  Array.from({ length: 16 }, (_, i) => 'm' + i + ': Int!').join(' ') + ' } type Node { id: Int!, child: Node }';
const schema = schemaFromSDL(parseSchema(sdl));
const roots = { hello: 1, nodes: Array.from({ length: 1000 }, (_, id) => ({ id })), node: leaf(18),
  ...Object.fromEntries(Array.from({ length: 16 }, (_, i) => ['m' + i, i])) };
const property = (parent, _args, _ctx, field) => parent[field.name];
const plain = { 'Query.hello': parent => parent.hello, 'Query.nodes': parent => parent.nodes,
  'Query.node': parent => parent.node, 'Node.id': parent => parent.id, 'Node.child': parent => parent.child,
  ...Object.fromEntries(Array.from({ length: 16 }, (_, i) => ['Mutation.m' + i, parent => parent['m' + i]])) };
const rich = Object.fromEntries(Object.keys(plain).map(key => [key, property]));
const batch = Object.fromEntries(Object.keys(plain).map(key => [key, (field, parents) => parents.map(parent => parent[field.name])]));
let nested = 'id';
for (let i = 0; i < 18; i++) nested = 'id child { ' + nested + ' }';
const fixtures = [
  ['hello/default', '{hello}', {}],
  ['hello/plain', '{hello}', { plainResolvers: plain }],
  ['flat1000/default', '{nodes{id}}', {}],
  ['flat1000/plain', '{nodes{id}}', { plainResolvers: plain }],
  ['flat1000/rich', '{nodes{id}}', { resolvers: rich }],
  ['flat1000/batch', '{nodes{id}}', { batchResolvers: batch }],
  ['deep18/default', '{node{' + nested + '}}', {}],
  ['deep18/plain', '{node{' + nested + '}}', { plainResolvers: plain }],
  ['wide128/default', '{' + Array.from({ length: 128 }, (_, i) => 'a' + i + ':hello').join(' ') + '}', {}],
  ['mutation16/plain', 'mutation {' + Array.from({ length: 16 }, (_, i) => 'm' + i).join(' ') + '}', { plainResolvers: plain }],
];

function summary(name, timings, cpu, operations, retainedDeltaBytes, extras = {}) {
  return { name, medianNs: percentile(timings, .5), p75Ns: percentile(timings, .75), p99SampleNs: percentile(timings, .99),
    cpuUsPerOperation: cpu / operations, retainedDeltaBytes, sampleCount: timings.length, sampleNs: timings, operations, ...extras };
}
function measure(name, run, expected, warmup = 1500) {
  if (only !== undefined && name !== only) return;
  for (let i = 0; i < 2; i++) assert.deepEqual(run(), expected);
  const warmStart = performance.now();
  for (let i = 0; i < warmup; i++) run();
  const opMs = (performance.now() - warmStart) / warmup;
  const batch = Math.max(1, Math.min(128, Math.floor(2 / Math.max(opMs, 1e-4))));
  global.gc?.();
  const heap = process.memoryUsage().heapUsed;
  const timings = [];
  let operations = 0;
  let cpu = 0;
  let last;
  for (let sample = 0; sample < samples; sample++) {
    const startCpu = process.cpuUsage();
    const start = performance.now();
    let count = 0;
    do {
      for (let i = 0; i < batch; i++) last = run();
      count += batch;
    } while (performance.now() - start < duration);
    timings.push((performance.now() - start) * 1e6 / count);
    const used = process.cpuUsage(startCpu);
    cpu += used.user + used.system;
    operations += count;
  }
  assert.deepEqual(last, expected);
  global.gc?.();
  output.rows.push(summary(name, timings, cpu, operations, process.memoryUsage().heapUsed - heap));
}
async function measureAsync(name, run, extras, expected) {
  if (only !== undefined && name !== only) return;
  for (let warm = 0; warm < 100; warm++) await run();
  if (expected !== undefined) assert.deepEqual(await run(), expected);
  const timings = [];
  let operations = 0;
  let cpu = 0;
  let last;
  global.gc?.();
  const heap = process.memoryUsage().heapUsed;
  for (let sample = 0; sample < samples; sample++) {
    const startCpu = process.cpuUsage();
    const start = performance.now();
    let count = 0;
    do { last = await run(); count++; } while (performance.now() - start < duration);
    timings.push((performance.now() - start) * 1e6 / count);
    const used = process.cpuUsage(startCpu);
    cpu += used.user + used.system;
    operations += count;
  }
  if (expected !== undefined) assert.deepEqual(last, expected);
  global.gc?.();
  output.rows.push(summary(name, timings, cpu, operations, process.memoryUsage().heapUsed - heap, extras));
}
for (const [name, source, options] of fixtures) {
  const document = parse(source);
  const request = { schema, document, root: roots, ...options };
  const expected = execution.execute(request);
  assert(!thenable(expected));
  assert(!expected.errors);
  const authored = name.startsWith('hello') ? {hello:1} :
    name.startsWith('flat') ? {nodes:roots.nodes.map(row => ({id:row.id}))} :
    name.startsWith('deep') ? {node:expectedChain(18)} :
    name.startsWith('wide') ? Object.fromEntries(Array.from({length:128},(_,i)=>['a'+i,1])) :
    Object.fromEntries(Array.from({length:16},(_,i)=>['m'+i,i]));
  assert.deepEqual(JSON.parse(JSON.stringify(expected)), {data:authored});
  measure(name, () => execution.execute(request), expected);
  if (name === 'hello/plain' || name === 'flat1000/default') {
    measure(name + '/fresh', () => execution.execute({ ...request, document: parse(source) }), expected);
  }
}

function expectedChain(depth) {
  return depth ? {id:depth,child:expectedChain(depth-1)} : {id:0};
}
for (const [name, source, registry] of [
  ['flat1000/plain-async','{nodes{id}}','plainResolvers'],
  ['flat1000/rich-async','{nodes{id}}','resolvers'],
  ['mutation16/plain-async','mutation {'+Array.from({length:16},(_,i)=>'m'+i).join(' ')+'}','plainResolvers'],
]) {
  const sync = registry === 'resolvers' ? rich : plain;
  const resolvers = Object.fromEntries(Object.entries(sync).map(([key, fn]) =>
    [key, (...parameters) => Promise.resolve(fn(...parameters))]));
  const request = {schema,document:parse(source),root:roots,[registry]:resolvers};
  const expected = await execution.execute(request);
  const authored = name.startsWith('flat') ? {nodes:roots.nodes.map(row=>({id:row.id}))} :
    Object.fromEntries(Array.from({length:16},(_,i)=>['m'+i,i]));
  assert.deepEqual(JSON.parse(JSON.stringify(expected)), {data:authored});
  assert(thenable(execution.execute(request)));
  await measureAsync(name, () => execution.execute(request), {}, expected);
}

if (args.includes('--waves')) {
  assert.equal(typeof execution.createLoader, 'function', 'Wave comparisons require the implemented loader API');
  const waveSDL = 'type Query { nodes: [Node!]! } type Node { id: Int!, value: Int!, child: Node }';
  const waveQuery = '{ nodes { id value child { id value child { id value } } } }';
  const waveSchema = schemaFromSDL(parseSchema(waveSDL));
  const document = parse(waveQuery);
  const nodes = Array.from({ length: 64 }, (_, i) => ({ id: i % 8,
    child: { id: i % 8 + 8, child: { id: i % 8 } } }));
  const expected = { data: { nodes: nodes.map(row => ({ id: row.id, value: row.id * 2,
    child: { id: row.child.id, value: row.child.id * 2,
      child: { id: row.child.child.id, value: row.child.child.id * 2 } } })) } };
  const calls = [];
  const handle = execution.createLoader({ batch: (keys, ctx) => { ctx.push([...keys]); return keys.map(id => id * 2); } });
  const nativeRequest = { schema: waveSchema, document, root: { nodes }, context: calls,
    plainResolvers: { 'Node.value': parent => handle.load(parent.id) } };
  const nativeExpected = execution.execute(nativeRequest);
  assert.deepEqual(JSON.parse(JSON.stringify(nativeExpected)), expected);
  assert.deepEqual(calls, [Array.from({ length: 8 }, (_, i) => i), Array.from({ length: 8 }, (_, i) => i + 8)]);
  const tracedCalls = calls.map(keys => [...keys]);
  const nativeRun = () => { calls.length = 0; return execution.execute(nativeRequest); };
  assert(!thenable(nativeRun()), 'Synchronous loader must have zero mandatory microtask hops');
  measure('waves/native-sync', nativeRun, nativeExpected);
  output.rows.at(-1).batchCalls = tracedCalls.length;
  output.rows.at(-1).callsPerWave = [1, 1, 0];
  output.rows.at(-1).uniqueKeys = 16;
  output.rows.at(-1).destinations = 192;
  output.rows.at(-1).crossWaveHits = 64;
  output.rows.at(-1).sync = true;
  for (const count of [512, 10_000]) {
    const uniqueNodes = Array.from({ length: count }, (_, id) => ({ id }));
    const uniqueRequest = { ...nativeRequest, document: parse('{nodes{value}}'), root: { nodes: uniqueNodes } };
    const uniqueExpected = execution.execute(uniqueRequest);
    assert.deepEqual(JSON.parse(JSON.stringify(uniqueExpected)), {data:{nodes:uniqueNodes.map(row => ({value:row.id * 2}))}});
    assert.equal(calls.at(-1).length, count);
    measure('waves/native-unique-' + count, () => { calls.length = 0; return execution.execute(uniqueRequest); }, uniqueExpected, 32);
    output.rows.at(-1).batchCalls = 1;
    output.rows.at(-1).uniqueKeys = count;
  }
  const stockSchema = buildSchema(waveSDL);
  const stockDocument = parseStock(waveQuery);
  const stockRun = () => {
    const batches = [];
    const loader = new DataLoader(keys => { batches.push([...keys]); return Promise.resolve(keys.map(id => id * 2)); });
    return { batches, result: executeStock({ schema: stockSchema, document: stockDocument, rootValue: { nodes },
      contextValue: loader, fieldResolver: (parent, _args, context, field) => field.fieldName === 'value'
        ? context.load(parent.id) : parent[field.fieldName] }) };
  };
  const first = stockRun();
  assert(thenable(first.result));
  assert.deepEqual(JSON.parse(JSON.stringify(await first.result)), expected);
  assert.equal(first.batches.length, 1);
  const asyncHandle = execution.createLoader({ batch: (keys, ctx) => {
    ctx.push([...keys]); return Promise.resolve(keys.map(id => id * 2));
  } });
  const asyncRequest = { ...nativeRequest, plainResolvers: { 'Node.value': parent => asyncHandle.load(parent.id) } };
  const asyncRun = () => { calls.length = 0; return execution.execute(asyncRequest); };
  assert.deepEqual(JSON.parse(JSON.stringify(await asyncRun())), expected);
  assert.deepEqual(calls, tracedCalls);
  await measureAsync('waves/native-async', asyncRun, { batchCalls: 2, callsPerWave: [1, 1, 0], uniqueKeys: 16, sync: false });
  await measureAsync('waves/graphql-js+dataloader', () => stockRun().result,
    { batchCalls: first.batches.length, uniqueKeys: 16, sync: false });
}
const json = JSON.stringify(output, null, 2) + '\n';
if (!output.rows.length) throw Error('No benchmark rows selected');
const destination = option('--output', undefined);
if (destination) writeFileSync(destination, json);
else process.stdout.write(json);
