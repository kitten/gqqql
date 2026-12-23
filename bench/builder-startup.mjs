// @ref LLP 0013#builder-comparisons
import assert from 'node:assert/strict';
import { benchmarkSecurity } from './runner-security.mjs';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { cpus, platform, release } from 'node:os';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { fixtureNames, getFixture } from './builder-fixtures.mjs';

const args = process.argv.slice(2);
if (args.includes('--help')) {
  console.log('Usage: node --expose-gc bench/builder-startup.mjs [--root directory] [--samples 7] [--duration 100] [--reverse] [--only exact-row-name] [--output file] [--verify-only | --allocation [--operations 100]]');
  process.exit(0);
}
function option(name, fallback) {
  const index = args.indexOf(name);
  if (index < 0) return fallback;
  if (!args[index + 1] || args[index + 1].startsWith('--')) throw Error(`Missing value for ${name}`);
  return args[index + 1];
}
const root = resolve(option('--root', fileURLToPath(new URL('../', import.meta.url))));
const samples = Number(option('--samples', '7'));
const durationMs = Number(option('--duration', '100'));
const only = option('--only', undefined);
const coldArm = option('--cold-arm', undefined);
const coldFixture = option('--cold-fixture', undefined);
const coldVerify = args.includes('--cold-verify');
const allocation = args.includes('--allocation');
const allocationOperations = Number(option('--operations', '100'));
if (!Number.isInteger(samples) || samples < 3 || !Number.isFinite(durationMs) || durationMs < 1) throw Error('Invalid sampling settings');
if (allocation && (args.includes('--verify-only') || coldArm !== undefined || coldFixture !== undefined || coldVerify)) throw Error('Allocation profiling is separate from verification and cold-child modes');
if (allocation && (!Number.isInteger(allocationOperations) || allocationOperations < 1)) throw Error('Allocation profiling requires a positive operation count');
const entries = {};
async function load(name, entry = 'index') {
  const path = resolve(root, `packages/${name}/dist/${entry}.js`);
  entries[`${name}/${entry}`] = path;
  return import(pathToFileURL(path).href);
}
let createBuilder, execute, parse, parseSchema, resolveFeatures, schemaAPI;
let schemaFromSDL, profileSchemaFromSDL, printSchema, validateSchema, builderNeedsValidation, validate, createRunner;
async function loadSchemaAPI() {
  if (schemaAPI) return;
  schemaAPI = await load('schema', 'internal');
  ({ schemaFromSDL, profileSchemaFromSDL, printSchema, validateSchema } = schemaAPI);
  builderNeedsValidation = typeof schemaAPI.schemaValidationRequired !== 'function';
}
async function loadVerifyPackages() {
  if (!execute) ({ execute } = await load('execution'));
  if (!parse) ({ parse } = await load('query-parser'));
  if (!parseSchema) ({ parseSchema } = await load('schema-parser'));
  await loadSchemaAPI();
  if (!validate) ({ validate } = await load('validation'));
  if (!createRunner) ({ createRunner } = await load('runtime', 'runner'));
}
const arms = ['builder-schema', 'sdl-runnable-schema', 'sdl-bound-runnable-schema', 'sdl-schema', 'sdl-bound-schema',
  'builder-runner', 'sdl-runner', 'sdl-bound-runner'];
const ordered = values => args.includes('--reverse') ? [...values].reverse() : values;
const normalize = value => JSON.parse(JSON.stringify(value));
const quantile = (values, fraction) => [...values].sort((a, b) => a - b)[Math.min(values.length - 1, Math.floor(values.length * fraction))];
const hash = value => createHash('sha256').update(value).digest('hex');

function construct(fixture, arm) {
  if (arm.startsWith('builder-')) {
    const bundle = fixture.build(createBuilder);
    if (arm === 'builder-schema' && builderNeedsValidation) checkSchema(bundle.schema);
    return bundle;
  }
  const document = parseSchema(fixture.sdl);
  const schema = arm.startsWith('sdl-bound-') ? profileSchemaFromSDL(document, resolveFeatures()) : schemaFromSDL(document);
  if (arm.includes('-runnable-')) checkSchema(schema);
  return { schema, root: fixture.root, abstractResolvers: fixture.abstractResolvers };
}
function checkSchema(schema) {
  const errors = validateSchema(schema);
  if (errors.length) throw Error('Invalid benchmark schema: ' + errors[0].message);
}
function runConstruction(fixture, arm) {
  const bundle = construct(fixture, arm);
  return arm.endsWith('-runner') ? createRunner({ ...bundle, validateSchema: true, security: benchmarkSecurity }) : bundle;
}
async function checkRunner(runner, fixture) {
  const legacy = typeof runner === 'function';
  const body = { query: fixture.source };
  const outcome = legacy ? await runner.runOperation(body, {}) : await runner.run(body);
  assert.equal(outcome.phase, 'execution');
  assert.deepEqual(normalize(outcome.result), fixture.expected);
  const handle = legacy ? runner : (await load('runtime', 'fetch')).createFetchHandler(runner);
  const response = await handle(new Request('http://benchmark.invalid/graphql', {
    method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/graphql-response+json' },
    body: JSON.stringify({ query: fixture.source }),
  }));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), fixture.expected);
}
async function checkBundle(bundle, fixture, printed, existingRunner) {
  assert.equal(printSchema(bundle.schema), printed);
  assert.deepEqual(validateSchema(bundle.schema), []);
  const document = parse(fixture.source);
  assert.deepEqual(validate(bundle.schema, document), []);
  assert.deepEqual(normalize(await execute({ ...bundle, document })), fixture.expected);
  for (const registry of ['plainResolvers', 'resolvers', 'batchResolvers']) assert.equal(bundle[registry], undefined);
  for (const [name, callback] of Object.entries(fixture.abstractResolvers)) assert.equal(bundle.abstractResolvers[name], callback);
  await checkRunner(existingRunner ?? createRunner({ ...bundle, validateSchema: true, security: benchmarkSecurity }), fixture);
}
function checkFresh(first, second) {
  assert.notEqual(first.schema, second.schema);
  assert.equal(first.schema.types.size, second.schema.types.size);
  for (const [name, type] of first.schema.types) {
    if (name.startsWith('__') || ['Int', 'Float', 'ID', 'String', 'Boolean'].includes(name)) continue;
    assert.ok(second.schema.types.has(name));
    assert.notEqual(type, second.schema.types.get(name));
  }
}
async function preflight(fixture) {
  const printed = printSchema(construct(fixture, 'sdl-schema').schema);
  for (const arm of ordered(['builder-schema', 'sdl-runnable-schema', 'sdl-bound-runnable-schema', 'sdl-schema', 'sdl-bound-schema'])) {
    const first = construct(fixture, arm), second = construct(fixture, arm);
    if (arm === 'builder-schema' && !builderNeedsValidation) {
      assert.equal(schemaAPI.schemaValidationRequired(first.schema), false);
      assert.ok(!('source' in first.schema) && !('document' in first.schema));
    }
    checkFresh(first, second);
    await checkBundle(first, fixture, printed);
    await checkBundle(second, fixture, printed);
  }
  return { printedSDLHash: hash(printed), validationErrors: 0, executionAndRunnerResults: 'authored expectations', freshSchemaAndDefinitions: true };
}

if (coldArm !== undefined) {
  if (!arms.includes(coldArm) || !fixtureNames.includes(coldFixture)) throw Error('Unknown cold fixture or arm');
  if (coldArm.startsWith('builder-')) {
    ({ createBuilder } = await load('builder'));
    await loadSchemaAPI();
  } else {
    ({ parseSchema } = await load('schema-parser'));
    ({ resolveFeatures } = await load('ast', 'internal'));
    await loadSchemaAPI();
  }
  if (coldArm.endsWith('-runner')) ({ createRunner } = await load('runtime', 'runner'));
  const fixture = getFixture(coldFixture);
  const startCPU = process.cpuUsage();
  const start = performance.now();
  const bundle = construct(fixture, coldArm);
  const value = coldArm.endsWith('-runner') ? createRunner({ ...bundle, validateSchema: true, security: benchmarkSecurity }) : bundle;
  const ns = (performance.now() - start) * 1e6;
  const usedCPU = process.cpuUsage(startCPU);
  if (coldArm.startsWith('builder-') && !builderNeedsValidation) assert.equal(schemaAPI.schemaValidationRequired(bundle.schema), false);
  if (coldVerify) {
    // NOTE(@kitten): Child correctness runs after its first timed construction.
    await loadVerifyPackages();
    await checkBundle(bundle, fixture, printSchema(construct(fixture, 'sdl-schema').schema), coldArm.endsWith('-runner') ? value : undefined);
  } else {
    assert.equal(bundle.schema.roots.query, 'Query');
    assert.ok(bundle.schema.types.size >= fixture.descriptor.explicitTypeCount);
    assert.equal(bundle.schema.buildErrors.length, 0);
    if (coldArm.endsWith('-runner')) assert.equal(typeof (typeof value === 'function' ? value.runOperation : value.run), 'function');
  }
  console.log(JSON.stringify({ ns, cpuUs: usedCPU.user + usedCPU.system }));
  process.exit(0);
}

({ createBuilder } = await load('builder'));
({ execute } = await load('execution'));
({ parse } = await load('query-parser'));
({ parseSchema } = await load('schema-parser'));
({ resolveFeatures } = await load('ast', 'internal'));
await loadSchemaAPI();
({ validate } = await load('validation'));
({ createRunner } = await load('runtime', 'runner'));
const fixtures = Object.fromEntries(fixtureNames.map(name => [name, getFixture(name)]));
const rowSpecs = ordered(Object.entries(fixtures).flatMap(([fixtureName, fixture]) =>
  arms.map(arm => ({ fixtureName, fixture, arm }))));
const names = rowSpecs.flatMap(({ fixtureName, arm }) => [`cold-first/${fixtureName}/${arm}`, `startup/${fixtureName}/${arm}`]);
if (only !== undefined && !names.includes(only)) throw Error(`Unknown row: ${only}`);
if (allocation && only?.startsWith('cold-first/')) throw Error('Allocation profiling selects startup rows only');
const checks = {};
for (const [name, fixture] of Object.entries(fixtures)) checks[name] = await preflight(fixture);
if (args.includes('--verify-only')) {
  if (only !== undefined) throw Error('--verify-only checks every fixture; omit --only');
  const verification = { root, verified: true, fixtureCount: Object.keys(fixtures).length,
    constructionArmsPerFixture: 5, freshSchemasPerArm: 2,
    checks: ['identical printed SDL', 'empty schema and document validation errors', 'authored execution results',
      'authored decoded and Fetch runner results', 'fresh schema and definition identities', 'abstract callback identities'],
    fixtures: Object.fromEntries(Object.entries(fixtures).map(([name, fixture]) => [name, { descriptor: fixture.descriptor, ...checks[name] }])),
  };
  const json = JSON.stringify(verification, null, 2) + '\n';
  const destination = option('--output', undefined);
  if (destination !== undefined) writeFileSync(destination, json);
  process.stdout.write(json);
  process.exit(0);
}
const rows = [];
const tick = () => new Promise(resolve => setImmediate(resolve));
let allocationSession, allocationObserver, gcDurations = [];
async function checkLast(value, spec) {
  if (spec.arm.endsWith('-runner')) await checkRunner(value, spec.fixture);
  else await checkBundle(value, spec.fixture, printSchema(construct(spec.fixture, 'sdl-schema').schema));
}
async function profileAllocations(name, spec, run) {
  if (!allocationSession) {
    const { Session } = await import('node:inspector');
    const { PerformanceObserver } = await import('node:perf_hooks');
    allocationSession = new Session();
    allocationSession.connect();
    allocationObserver = new PerformanceObserver(list => gcDurations.push(...list.getEntries().map(entry => entry.duration)));
    allocationObserver.observe({ entryTypes: ['gc'] });
  }
  const post = (method, params = {}) => new Promise((resolve, reject) =>
    allocationSession.post(method, params, (error, result) => error ? reject(error) : resolve(result)));
  for (let i = 0; i < 20; i++) run();
  global.gc?.();
  await tick(); await tick();
  gcDurations = [];
  await post('HeapProfiler.startSampling', {
    samplingInterval: 32768, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true,
  });
  let last;
  for (let i = 0; i < allocationOperations; i++) last = run();
  const { profile } = await post('HeapProfiler.stopSampling');
  await tick(); await tick();
  const gcEvents = gcDurations.length;
  const gcPauseMs = gcDurations.reduce((sum, value) => sum + value, 0);
  const bytes = node => node.selfSize + node.children.reduce((sum, child) => sum + bytes(child), 0);
  const estimatedAllocatedBytesPerOperation = bytes(profile.head) / allocationOperations;
  await checkLast(last, spec);
  rows.push({ name, fixture: spec.fixtureName, arm: spec.arm, profiled: true,
    primaryComparison: !spec.arm.startsWith('sdl-bound-'), operations: allocationOperations,
    samplingIntervalBytes: 32768, includesObjectsCollectedByMajorGC: true, includesObjectsCollectedByMinorGC: true,
    estimatedAllocatedBytesPerOperation, gcEvents, gcPauseMs,
  });
}
function summary(name, spec, sampleNs, sampleCpuUs, operations, extra = {}) {
  return {
    name, fixture: spec.fixtureName, arm: spec.arm,
    assessedForAcceptance: spec.arm !== 'sdl-schema' && spec.arm !== 'sdl-bound-schema',
    primaryComparison: !spec.arm.startsWith('sdl-bound-'),
    medianNs: quantile(sampleNs, .5), p75Ns: quantile(sampleNs, .75), p99SampleNs: quantile(sampleNs, .99),
    sampleCount: sampleNs.length, sampleNs, sampleCpuUs, sampleOperations: operations,
    operations: operations.reduce((sum, value) => sum + value, 0),
    cpuUsPerOperation: sampleCpuUs.reduce((sum, value, i) => sum + value * operations[i], 0) / operations.reduce((sum, value) => sum + value, 0),
    ...extra,
  };
}
if (!allocation) for (const spec of rowSpecs) {
  const name = `cold-first/${spec.fixtureName}/${spec.arm}`;
  if (only !== undefined && name !== only) continue;
  const sampleNs = [], sampleCpuUs = [];
  for (let sample = 0; sample < samples; sample++) {
    const childArgs = [...process.execArgv, fileURLToPath(import.meta.url),
      '--root', root, '--cold-fixture', spec.fixtureName, '--cold-arm', spec.arm];
    if (sample === 0) childArgs.push('--cold-verify');
    const child = spawnSync(process.execPath, childArgs, { encoding: 'utf8' });
    if (child.error) throw child.error;
    if (child.status !== 0) throw Error(`Cold ${name} failed: ${child.stderr || child.stdout}`);
    const result = JSON.parse(child.stdout);
    assert(Number.isFinite(result.ns) && result.ns > 0 && Number.isFinite(result.cpuUs));
    sampleNs.push(result.ns); sampleCpuUs.push(result.cpuUs);
  }
  rows.push(summary(name, spec, sampleNs, sampleCpuUs, sampleNs.map(() => 1), {
    freshProcess: true, includesModuleLoading: false, correctnessCheckedAfterTiming: true,
  }));
}
for (const spec of rowSpecs) {
  const name = `startup/${spec.fixtureName}/${spec.arm}`;
  if (only !== undefined && name !== only) continue;
  const run = () => runConstruction(spec.fixture, spec.arm);
  if (allocation) {
    await profileAllocations(name, spec, run);
    continue;
  }
  for (let i = 0; i < 20; i++) run();
  global.gc?.();
  const heapBefore = process.memoryUsage().heapUsed;
  const sampleNs = [], sampleCpuUs = [], operations = [];
  let last;
  for (let sample = 0; sample < samples; sample++) {
    const startCPU = process.cpuUsage();
    const start = performance.now();
    let count = 0;
    do { last = run(); count++; } while (performance.now() - start < durationMs);
    const elapsed = performance.now() - start;
    const usedCPU = process.cpuUsage(startCPU);
    sampleNs.push(elapsed * 1e6 / count);
    sampleCpuUs.push((usedCPU.user + usedCPU.system) / count);
    operations.push(count);
  }
  global.gc?.();
  const retainedDeltaBytes = process.memoryUsage().heapUsed - heapBefore;
  await checkLast(last, spec);
  rows.push(summary(name, spec, sampleNs, sampleCpuUs, operations, { freshProcess: false, retainedDeltaBytes }));
}
allocationObserver?.disconnect();
allocationSession?.disconnect();

const comparisons = [];
if (!allocation) for (const fixture of Object.keys(fixtures)) for (const phase of ['cold-first', 'startup']) for (const target of ['schema', 'runner']) {
  const builder = rows.find(row => row.name === `${phase}/${fixture}/builder-${target}`);
  for (const baseline of target === 'schema' ? ['sdl-runnable', 'sdl-bound-runnable', 'sdl', 'sdl-bound'] : ['sdl', 'sdl-bound']) {
    const sdl = rows.find(row => row.name === `${phase}/${fixture}/${baseline}-${target}`);
    if (builder && sdl) comparisons.push({ fixture, phase, target, baseline,
      primaryComparison: baseline === (target === 'schema' ? 'sdl-runnable' : 'sdl'),
      assessedForAcceptance: target !== 'schema' || baseline.includes('runnable'),
      builderMedianNs: builder.medianNs, sdlMedianNs: sdl.medianNs,
      builderOverSDLWallRatio: builder.medianNs / sdl.medianNs });
  }
}
const git = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' });
const dirty = spawnSync('git', ['status', '--porcelain', '--untracked-files=no'], { cwd: root, encoding: 'utf8' });
const sourceFiles = [fileURLToPath(import.meta.url), fileURLToPath(new URL('./builder-fixtures.mjs', import.meta.url))];
const output = {
  root, commit: git.status === 0 ? git.stdout.trim() : null,
  trackedChanges: dirty.status === 0 ? dirty.stdout.length > 0 : null,
  node: process.version, cpu: cpus()[0]?.model, os: `${platform()} ${release()}`, arch: process.arch,
  execArgv: process.execArgv, gcExposed: typeof global.gc === 'function',
  mode: allocation ? 'allocation' : 'timing',
  samples: allocation ? undefined : samples, durationMs: allocation ? undefined : durationMs,
  allocationOperations: allocation ? allocationOperations : undefined,
  order: args.includes('--reverse') ? 'reverse' : 'forward',
  clock: allocation ? undefined : 'wall time; process CPU is supplementary and includes clock overhead and background threads',
  interpretation: allocation
    ? 'V8 statistical allocation estimates include collected objects. GC counts and pauses cover the fixed-count operation block, not request tails. No construction wall or CPU timing is collected under the profiler.'
    : 'Window p99 is amortized construction cost, not a request tail. Post-GC retained deltas are not allocation counts. Every sample is retained.',
  boundaries: { cold: 'First factory/parse call through runnable schema or validated runner; module imports and static descriptor/SDL setup excluded. Unvalidated SDL metadata rows are references only.',
    repeated: 'Complete fresh construction through runnable schema or createRunner(validateSchema:true); fresh schemas and definitions; no fixture-supplied native AST',
    schemaGate: 'Builder construction versus SDL parse + build + full schema validation. Unvalidated SDL parse + build rows stay reported as references.',
    builderValidation: builderNeedsValidation ? 'This built revision predates typed provenance; full validation is charged in builder-schema.' : 'Builder construction proves its schema; no full schema validation is charged.',
    fixtureSource: 'Generated model shared by builder and static SDL. Builder field-definition callbacks reuse the generator function source across types; this does not simulate hundreds of separately handwritten modules.',
    abstractResolvers: 'SDL arms reuse the static fixture abstract-resolver map; the builder assembles its map on every construction, slightly favoring SDL.',
    profileBoundSDL: 'Additional matched-profile control; the primary schema baseline is validated unbound SDL' },
  sources: Object.fromEntries(sourceFiles.map(path => [path, hash(readFileSync(path))])),
  imports: Object.fromEntries(Object.entries(entries).map(([name, path]) => [name, { path: realpathSync(path), sha256: hash(readFileSync(path)) }])),
  fixtures: Object.fromEntries(Object.entries(fixtures).map(([name, fixture]) => [name, { descriptor: fixture.descriptor, ...checks[name] }])),
  rows, comparisons,
};
const json = JSON.stringify(output, null, 2) + '\n';
const destination = option('--output', undefined);
if (destination !== undefined) writeFileSync(destination, json);
process.stdout.write(json);
