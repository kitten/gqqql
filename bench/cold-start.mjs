import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';

const fixtures = ['hello', 'wide', 'flat10000'];
const engines = ['native', 'shim', 'stock'];
const ownFile = fileURLToPath(import.meta.url);

async function fixture(id) {
  if (id === 'flat10000') {
    const { flat } = await import('./execution-workloads.ts');
    return { ...flat(10_000), resolvers: {} };
  }
  const { mercuriusResolvers, mercuriusSchema, mercuriusWorkloads } = await import('./compat/mercurius-workloads.mjs');
  const { query, data: expected } = mercuriusWorkloads[id];
  return {
    query, expected, sdl: mercuriusSchema,
    resolvers: id === 'hello' ? { hello: mercuriusResolvers.hello } : { users: mercuriusResolvers.users },
  };
}

const detailKey = Symbol.for('gqqql.bench.cold-start');
function probe(engine, currentStages, calls) {
  const phases = {
    plan: ['planOperation', 'depthPlan', 'collectFields', 'rootFieldSchedule', 'wideRootSchedule', 'collectSubfields'],
    routing: ['adapt', 'operationRouting', 'bindResolvers'],
    projection: ['tryDepthCompletion'],
    nativeSchema: ['schemaFromSDL', 'profileSchemaFromSDL'],
    scalarCompiler: ['compileInputCoercion', 'compileLeafResultCoercion'],
    schemaWrapper: ['wrapSchema', 'createViews'],
    schemaValidation: ['validateSchema'],
    scalarRegistry: ['scalarHooks'],
    variablePrep: ['compileVariableCoercion', 'compileArgumentCoercion'],
  };
  let active;
  globalThis[detailKey] = (phase, fn, args, receiver) => {
    calls[phase] = (calls[phase] ?? 0) + 1;
    if (phase === active) return fn.apply(receiver, args);
    const start = performance.now();
    const parent = active;
    active = phase;
    try {
      return fn.apply(receiver, args);
    } finally {
      active = parent;
      const elapsed = performance.now() - start;
      const stages = currentStages();
      stages[phase] = (stages[phase] ?? 0) + elapsed;
      if (parent) stages[parent] = (stages[parent] ?? 0) - elapsed;
    }
  };
  const files = [];
  const hook = registerHooks({
    load(url, context, next) {
      const loaded = next(url, context);
      if (!url.startsWith('file:')) return loaded;
      files.push(url);
      if (!/\/(?:execution|schema|values)\/dist\/index\.(?:js|cjs)$/.test(url) &&
          !/\/graphql-js\/dist\/_chunks\/[^/]+\.cjs$/.test(url) &&
          !(engine === 'stock' && /\/(?:type\/validate|execution\/collectFields)\.mjs$/.test(url))) return loaded;
      let source = loaded.source?.toString() ?? readFileSync(new URL(url), 'utf8');
      const original = source;
      for (const [phase, names] of Object.entries(phases)) for (const name of names) {
        const anchor = new RegExp('(^|\\n)(export )?function ' + name + '\\(');
        source = source.replace(anchor, (_, line, exp = '') => line + exp + 'function ' + name +
          '(...args) { return coldStartDetail("' + phase + '", coldStart_' + name +
          ', args); }\nfunction coldStart_' + name + '(');
      }
      if (url.includes('/graphql-js/dist/_chunks/') && source.includes('class GraphQLObjectType ')) {
        const name = 'getFields';
        source = source.replace(/\n    getFields\(\)/g,
          '\n    getFields() { return coldStartDetail("fieldViews", this.coldStart_getFields, [], this); }\n    coldStart_' + name + '()');
      }
      if (source === original) return loaded;
      return { ...loaded, source: source + '\nconst coldStartDetail = globalThis[Symbol.for("gqqql.bench.cold-start")];\n' };
    },
  });
  return { hook, files };
}

async function worker(engine, id, detail, data) {
  const entry = process.uptime() * 1000;
  const fixtureStart = performance.now();
  const input = engine === 'boot' ? undefined : data ? JSON.parse(readFileSync(data, 'utf8')) : await fixture(id);
  const fixtureMs = performance.now() - fixtureStart;
  const times = { entry, fixture: fixtureMs };
  const substageMs = { modules: {}, schema: {}, bind: {}, parse: {}, validate: {}, execute: {} };
  const calls = {};
  let stage = 'modules';
  const diagnostics = detail && probe(engine, () => substageMs[stage], calls);
  const ready = performance.now();
  let build, wire, parse, validate, execute;
  if (engine === 'native') {
    const [schemaAPI, sdl, language, validation, execution] = await Promise.all([
      import('@gqqql/schema'), import('@gqqql/schema-parser'), import('@gqqql/query-parser'),
      import('@gqqql/validation'), import('@gqqql/execution'),
    ]);
    build = () => schemaAPI.schemaFromSDL(sdl.parseSchema(input.sdl));
    wire = () => input.resolvers && Object.fromEntries(Object.entries(input.resolvers)
      .map(([field, resolve]) => ['Query.' + field, resolve]));
    parse = language.parse;
    validate = validation.validate;
    execute = (schema, document, resolvers) => execution.execute({
      schema, document, plainResolvers: resolvers, root: input.root, validate: false,
    });
  } else if (engine !== 'boot') {
    const api = engine === 'shim' ? await import('@gqqql/graphql-js') : await import('graphql');
    assert.equal(api.version, '17.1.0');
    build = () => api.buildSchema(input.sdl);
    wire = schema => {
      if (Object.keys(input.resolvers).length) {
        const fields = schema.getQueryType().getFields();
        for (const [field, resolve] of Object.entries(input.resolvers)) fields[field].resolve = resolve;
      }
    };
    parse = source => api.parse(source, { noLocation: true });
    validate = api.validate;
    execute = (schema, document) => api.executeSync({ schema, document, rootValue: input.root });
  }
  times.modules = performance.now() - ready;
  diagnostics?.hook?.deregister();

  function time(name, fn, ...args) {
    stage = name;
    const start = performance.now();
    const output = fn(...args);
    times[name] = performance.now() - start;
    return output;
  }
  let bytes = '{}';
  if (input) {
    const schema = time('schema', build);
    const resolvers = time('bind', wire, schema);
    const document = time('parse', parse, input.query);
    const errors = time('validate', validate, schema, document);
    assert.deepEqual(errors, []);
    const result = time('execute', execute, schema, document, resolvers);
    bytes = time('serialise', JSON.stringify, result);
  }
  const beforeWrite = process.uptime() * 1000;
  process.stdout.write(bytes);
  process.stderr.write(JSON.stringify({
    engine, id, beforeWrite, times,
    ...(detail && { substageMs, calls, files: diagnostics.files }),
  }));
}

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
function launch(engine, id, detail, expected, data) {
  return new Promise((resolve, reject) => {
    const start = performance.now();
    const child = spawn(process.execPath, [ownFile, 'worker', engine, id, detail ? 'detail' : 'raw'],
      { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GQQQL_START_DATA: data ?? '' } });
    let firstByte;
    const response = createHash('sha256');
    let report = '';
    child.stdout.on('data', chunk => {
      firstByte ??= performance.now() - start;
      response.update(chunk);
    });
    child.stderr.setEncoding('utf8').on('data', chunk => { report += chunk; });
    child.on('error', reject);
    child.on('close', code => {
      try {
        assert.equal(code, 0, report);
        assert.equal(response.digest('hex'), expected, engine + ' ' + id);
        resolve({ ...JSON.parse(report), firstByte });
      } catch (error) {
        reject(error);
      }
    });
  });
}

async function measure(rounds, id, detail) {
  assert(Number.isSafeInteger(rounds) && rounds > 0 && rounds % 6 === 0, 'Use a positive multiple of six launches per arm.');
  const orders = [engines, [engines[1], engines[2], engines[0]], [engines[2], engines[0], engines[1]]];
  const ids = id ? [id] : fixtures;
  const scratch = mkdtempSync(join(tmpdir(), 'gqqql-cold-start-'));
  try {
    const inputs = new Map();
    for (const fixtureId of ids) {
      assert(fixtures.includes(fixtureId), 'Unknown fixture.');
      const { expected, ...input } = await fixture(fixtureId);
      const data = fixtureId === 'flat10000' ? join(scratch, 'flat.json') : undefined;
      if (data) writeFileSync(data, JSON.stringify(input));
      inputs.set(fixtureId, { expected: hash(JSON.stringify({ data: expected })), data });
    }
    const samples = [];
    for (let round = 0; round < rounds; round++) {
      if (!detail) samples.push({ round, ...await launch('boot', 'boot', false, hash('{}')) });
      for (const fixtureId of ids) {
        const { expected, data } = inputs.get(fixtureId);
        const order = orders[Math.floor(round / 2) % orders.length];
        for (const engine of round % 2 ? [...order].reverse() : order) {
          samples.push({ round, ...await launch(engine, fixtureId, detail, expected, data) });
        }
      }
    }
    process.stdout.write(JSON.stringify({ node: process.version, detail, samples }) + '\n');
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

const [mode, arg1, arg2, arg3] = process.argv.slice(2);
if (mode === 'worker') await worker(arg1, arg2, arg3 === 'detail', process.env.GQQQL_START_DATA);
else if (mode === 'raw' || mode === 'detail') await measure(Number(arg1 ?? 30), arg2, mode === 'detail');
else throw new Error('Usage: node cold-start.mjs <raw|detail> [launches per arm, multiple of 6] [fixture]');
