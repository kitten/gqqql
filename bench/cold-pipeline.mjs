import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Session } from 'node:inspector/promises';
import { createRequire, registerHooks } from 'node:module';
import { performance } from 'node:perf_hooks';

const [engine, boundary, id, mode = 'time'] = process.argv.slice(2);
assert(['native', 'shim', 'stock', 'jit'].includes(engine) &&
  ['direct', 'fetch'].includes(boundary) && ['time', 'alloc', 'raw'].includes(mode),
  'Usage: node cold-pipeline.mjs <native|shim|stock|jit> <direct|fetch> <fixture> [time|alloc|raw]');
if (mode === 'alloc') {
  assert(process.execArgv.includes('--no-turbo-inlining') && process.execArgv.includes('--no-maglev-inlining'),
    'Keep stage markers on allocation stacks with --no-turbo-inlining --no-maglev-inlining.');
}

const stages = ['parse', 'validate', 'plan', 'execute', 'serialise', 'other'];
const fresh = () => Object.fromEntries(stages.map(stage => [stage, 0]));
let times;
let calls;
let active;

function observe(phase, call, args) {
  if (!times || phase === active) return call(...args);
  const start = performance.now();
  const parent = active;
  active = phase;
  calls[phase]++;
  try {
    return call(...args);
  } finally {
    const elapsed = performance.now() - start;
    active = parent;
    times[phase] += elapsed;
    if (parent) times[parent] -= elapsed;
  }
}

const probe = {
  parse: function coldParse(call, args) { return observe('parse', call, args); },
  validate: function coldValidate(call, args) { return observe('validate', call, args); },
  plan: function coldPlan(call, args) { return observe('plan', call, args); },
  execute: function coldExecute(call, args) { return observe('execute', call, args); },
  serialise: function coldSerialise(call, args) { return observe('serialise', call, args); },
  wireJSON: function coldWireJSON(...args) { return observe('serialise', JSON.stringify, args); },
};
const probeKey = Symbol.for('gqqql.bench.cold-pipeline');
globalThis[probeKey] = probe;

function wrap(source, functions) {
  for (const [name, phase] of functions) {
    const anchor = 'function ' + name + '(';
    assert.equal(source.split(anchor).length, 2, name + ' profile anchor changed');
    source = source.replace(anchor, 'function ' + name + '(...args) { return coldPipelineProbe.' + phase +
      '(coldPipeline_' + name + ', args); }\nfunction coldPipeline_' + name + '(');
  }
  return source;
}

const require = createRequire(import.meta.url);
const pathFor = (specifier, name) => import.meta.resolve(specifier).replace(/index\.js$/, name);
const execution = new Set(['index.js', 'index.cjs'].map(name => pathFor('@gqqql/execution', name)));
const moduleProbes = new Map();
if (mode !== 'raw') {
  for (const url of execution) moduleProbes.set(url, [
    ['planOperation', 'plan'], ['depthPlan', 'plan'], ['collectFields', 'plan'],
    ['rootFieldSchedule', 'plan'], ['wideRootSchedule', 'plan'],
    ...(engine === 'native' && boundary === 'fetch' ? [['execute', 'execute']] : []),
  ]);
  if (engine === 'native' && boundary === 'fetch') {
    moduleProbes.set(import.meta.resolve('@gqqql/query-parser'), [['parse', 'parse']]);
    moduleProbes.set(import.meta.resolve('@gqqql/validation'), [['validate', 'validate']]);
    moduleProbes.set(import.meta.resolve('@gqqql/response'), [['serialize', 'serialise']]);
  }
  if (engine === 'stock') for (const suffix of ['js', 'mjs']) {
    moduleProbes.set(import.meta.resolve('graphql').replace(/index\.m?js$/, 'execution/collectFields.' + suffix), [
      ['collectFields', 'plan'], ['collectSubfields', 'plan'],
    ]);
  }
}
const hook = mode === 'raw' ? undefined : registerHooks({
  load(url, context, nextLoad) {
    const loaded = nextLoad(url, context);
    const shimExecution = engine === 'shim' && url.startsWith(pathFor('@gqqql/graphql-js', '_chunks/execution-')) &&
      url.endsWith('.cjs');
    const functions = shimExecution ? [['adapt', 'plan']] : moduleProbes.get(url);
    const httpResult = engine !== 'native' && boundary === 'fetch' && url.endsWith('/graphql-http/lib/handler.mjs');
    if (!functions && !httpResult) return loaded;
    let source = loaded.source?.toString() ?? readFileSync(new URL(url), 'utf8');
    if (functions) source = wrap(source, functions);
    if (httpResult) {
      const anchor = "JSON.stringify('errors' in resultOrErrors";
      assert.equal(source.split(anchor).length, 2, 'GraphQL-over-HTTP JSON anchor changed');
      source = source.replace(anchor, "coldPipelineProbe.wireJSON('errors' in resultOrErrors");
    }
    return {
      ...loaded, source: source + '\nconst coldPipelineProbe = globalThis[Symbol.for("gqqql.bench.cold-pipeline")];\n',
    };
  },
});

const { requestText, scoreFixture } = await import('./scoreboard-fixtures.mjs');
let fixture = scoreFixture(id);
if (!fixture && ['catalog72x48', 'wide8192', 'fanout1024'].includes(id)) {
  const { scaledDocuments } = await import('./pipeline-workloads.mjs');
  const names = { catalog72x48: 'catalog 72x48', wide8192: 'wide document 8192', fanout1024: 'fragment fan-out 1024' };
  fixture = scaledDocuments().find(({ name }) => name === names[id]);
}
assert(fixture && !fixture.staged, 'Expected an existing synchronous fixture.');
const { sdl, query, root, variables, resolvers, expected, nativePlain, scalarOutputs } = fixture;
let schema, parse, validate, execute, handle;
if (engine === 'native') {
  const [executionAPI, language, sdlParser, schemaAPI, validation] = await Promise.all([
    import('@gqqql/execution'), import('@gqqql/query-parser'), import('@gqqql/schema-parser'),
    import('@gqqql/schema'), import('@gqqql/validation'),
  ]);
  schema = schemaAPI.schemaFromSDL(sdlParser.parseSchema(sdl));
  parse = language.parse;
  validate = document => validation.validate(schema, document);
  const scalars = scalarOutputs && new Map(Object.entries(scalarOutputs)
    .map(([name, coerceResult]) => [name, { coerceResult }]));
  const bindings = { ...(nativePlain ? { plainResolvers: resolvers } : { resolvers }), scalars };
  execute = document => executionAPI.execute({ schema, document, root, variables, ...bindings, validate: false });
  if (boundary === 'fetch') {
    const { createRunner } = await import('@gqqql/runner');
    handle = createRunner({ schema, root, ...bindings });
  }
} else {
  const graphql = engine === 'shim' ? await import('@gqqql/graphql-js') : require('graphql');
  assert.equal(graphql.version, '17.1.0');
  schema = graphql.buildSchema(sdl);
  for (const [coordinate, resolve] of Object.entries(resolvers)) {
    const [name, field] = coordinate.split('.');
    schema.getType(name).getFields()[field].resolve = resolve;
  }
  for (const [name, hook] of Object.entries(scalarOutputs ?? {})) schema.getType(name).coerceOutputValue = hook;
  parse = source => graphql.parse(source, { noLocation: true });
  validate = document => graphql.validate(schema, document);
  const compile = engine === 'jit' ? require('graphql-jit').compileQuery : undefined;
  const run = args => {
    if (!compile) return graphql.executeSync(args);
    const program = probe.plan(compile, [args.schema, args.document, args.operationName]);
    if (typeof program.query !== 'function') assert.fail(JSON.stringify(program.errors));
    return program.query(args.rootValue, args.contextValue, args.variableValues ?? {});
  };
  execute = document => run({ schema, document, rootValue: root, variableValues: variables });
  if (boundary === 'fetch') {
    const { createHandler } = await import('graphql-http/lib/use/fetch');
    handle = createHandler({
      schema, rootValue: root, getOperationAST: graphql.getOperationAST,
      parse: source => probe.parse(parse, [source]),
      validate: (_schema, document) => probe.validate(validate, [document]),
      execute: args => probe.execute(run, [args]),
    });
  }
}
hook?.deregister();

let sequence = 0;
const jsonHeaders = { 'content-type': 'application/json', accept: 'application/graphql-response+json' };
function resultBytes(source) {
  const document = probe.parse(parse, [source]);
  const errors = probe.validate(validate, [document]);
  assert.equal(errors.length, 0);
  const result = probe.execute(execute, [document]);
  return probe.serialise(JSON.stringify, [result]);
}
async function fetchBytes(source) {
  const response = await handle(new Request('http://localhost/graphql', {
    method: 'POST', headers: jsonHeaders, body: JSON.stringify({ query: source, variables }),
  }));
  assert.equal(response.status, 200);
  return response.text();
}
const run = boundary === 'direct' ? resultBytes : fetchBytes;
const authored = JSON.stringify({ data: expected });
assert.equal(await run(requestText(query, sequence++)), authored);
assert.equal(await run(requestText(query, sequence++)), authored);

const duration = Number(process.env.GQQQL_COLD_LAP_MS ?? 180);
async function lap(ms, timed) {
  if (timed) {
    times = fresh();
    calls = fresh();
  }
  let count = 0, elapsed = 0, bytes;
  const start = performance.now();
  do {
    const source = requestText(query, sequence++);
    bytes = boundary === 'direct' ? run(source) : await run(source);
    count++;
    elapsed = performance.now() - start;
  } while (elapsed < ms);
  assert.equal(bytes, authored);
  const totalUs = elapsed * 1000 / count;
  const stagesUs = times && Object.fromEntries(stages.map(stage => [stage, times[stage] * 1000 / count]));
  if (stagesUs) {
    stagesUs.other = totalUs - Object.values(stagesUs).reduce((sum, value) => sum + value, 0);
    for (const stage of ['parse', 'validate', 'execute', 'serialise']) assert.equal(calls[stage], count, stage);
    assert(calls.plan >= count, 'Planning probe must run for every fresh document.');
  }
  const result = { count, totalUs, stagesUs, calls };
  times = undefined;
  calls = undefined;
  return result;
}

await lap(duration * 2, mode === 'alloc');
const digest = createHash('sha256').update(authored).digest('hex');
if (mode === 'alloc') {
  const session = new Session();
  session.connect();
  await session.post('HeapProfiler.startSampling', {
    samplingInterval: 4096,
    includeObjectsCollectedByMajorGC: true,
    includeObjectsCollectedByMinorGC: true,
  });
  const { count } = await lap(duration * 2, true);
  const { profile } = await session.post('HeapProfiler.stopSampling');
  session.disconnect();
  const named = new Map(Object.entries(probe).map(([phase, fn]) => [fn.name, phase === 'wireJSON' ? 'serialise' : phase]));
  const stageById = new Map();
  function visit(node, inherited) {
    const stage = named.get(node.callFrame.functionName) ?? inherited;
    stageById.set(node.id, stage);
    for (const child of node.children) visit(child, stage);
  }
  visit(profile.head, 'other');
  const stageBytes = fresh();
  for (const sample of profile.samples) {
    const stage = stageById.get(sample.nodeId) ?? 'other';
    stageBytes[stage] += sample.size / count;
  }
  console.log(JSON.stringify({ engine, boundary, id, mode, digest, node: process.version, count, stageBytes }));
} else {
  const laps = [];
  for (let index = 0; index < 3; index++) laps.push(await lap(duration, mode === 'time'));
  console.log(JSON.stringify({ engine, boundary, id, mode, digest, node: process.version, laps }));
}
