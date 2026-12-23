import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { performance } from 'node:perf_hooks';
import { commonFixtures, requestText, scoreFixture } from './scoreboard-fixtures.mjs';
import { checkResponse, responseBytes, responseHash } from './scoreboard-output.mjs';

const [id, engine, phase] = process.argv.slice(2);
const extraFixtures = [
  'flat1000', 'nested-arrays', 'multi-root', 'mixed-192', 'deep-narrow',
  'deep-narrow-observed',
];
if (id === '--list') {
  console.log([...commonFixtures, ...extraFixtures].join('\n'));
  process.exit(0);
}
assert(['native', 'shim', 'stock', 'jit'].includes(engine), 'engine');
assert(['hot', 'cold', 'same-text-uncached', 'compile'].includes(phase), 'phase');
assert(phase !== 'compile' || engine === 'jit');
let fixture = scoreFixture(id);
assert(fixture, id);
assert(!fixture.staged || engine !== 'jit', 'graphql-jit has no incremental execution');
assert(!fixture.staged || phase !== 'compile');
const { sdl, query, root, resolvers, variables, scalarOutputs, staged, expected } = fixture;
const useNative = engine === 'native';
const observed = id === 'deep-narrow-observed';
const retained = observed ? [] : undefined;
const expectedPaths = [];
let metadataCount = 0;
function pathOf(info) {
  if (useNative) return info.path();
  const path = [];
  for (let link = info.path; link; link = link.prev) path.push(link.key);
  return path.reverse();
}
function observeMetadata(read) {
  return (parent, args, context, info) => {
    const path = pathOf(info);
    retained[metadataCount++ % 64] = { info, path };
    return read(parent, args, context, info);
  };
}
if (observed) {
  for (const coordinate of ['Widget.id', 'Widget.child']) {
    resolvers[coordinate] = observeMetadata(resolvers[coordinate]);
  }
  let parentPath = ['item'];
  for (let row = expected.item; row; row = row.child) {
    expectedPaths.push([...parentPath, 'key']);
    if (row.child) {
      parentPath = [...parentPath, 'child'];
      expectedPaths.push(parentPath);
    }
  }
}
const require = createRequire(import.meta.url);
let parse, validate, run, compile;
let parseCalls = 0, validateCalls = 0, compileCalls = 0, cacheHits = 0, freshSources = 0;
let compileTotalMs = 0;
const measureMs = Number(process.env.GQQQL_SCORE_LAP_MS ?? 200);
const warmMs = Number(process.env.GQQQL_SCORE_WARM_MS ?? (phase === 'cold' ? 400 : 250));
const laps = Number(process.env.GQQQL_SCORE_LAPS ?? 3);
const smoke = process.env.GQQQL_SCORE_CHECK === '1';
assert(measureMs > 0 && warmMs > 0 && Number.isSafeInteger(laps) && laps > 0);

if (useNative) {
  const [execution, language, schemaModule, sdlParser, verification] = await Promise.all([
    import('@gqqql/execution'), import('@gqqql/query-parser'), import('@gqqql/schema/internal'),
    import('@gqqql/schema-parser'), import('@gqqql/validation'),
  ]);
  const built = schemaModule.schemaFromSDL(sdlParser.parseSchema(sdl));
  const schema = staged ? schemaModule.withIncrementalDirectives(built) : built;
  const scalars = scalarOutputs && new Map(Object.entries(scalarOutputs).map(([name, coerceResult]) => [name, { coerceResult }]));
  const bindings = Object.keys(resolvers).length
    ? fixture.nativePlain ? { plainResolvers: resolvers } : { resolvers }
    : {};
  const options = { schema, root, variables, scalars, ...bindings, validate: false };
  parse = language.parse;
  validate = document => verification.validate(schema, document, scalars ? { scalars } : undefined);
  const execute = staged ? execution.executeIncrementally : execution.execute;
  run = document => execute({ ...options, document });
} else {
  const graphql = engine === 'shim' ? await import('@gqqql/graphql-js') : require('graphql');
  if (engine !== 'shim') assert.equal(graphql.version, '17.1.0');
  let schema = graphql.buildSchema(sdl);
  if (staged) {
    if (engine === 'shim') {
      const { withIncrementalDirectives } = await import('@gqqql/schema/internal');
      schema = graphql.wrapSchema(withIncrementalDirectives(graphql.toNativeSchema(schema)));
    } else {
      const config = schema.toConfig();
      const directives = new Map(config.directives.map(directive => [directive.name, directive]));
      directives.set('defer', graphql.GraphQLDeferDirective);
      directives.set('stream', graphql.GraphQLStreamDirective);
      schema = new graphql.GraphQLSchema({ ...config, directives: [...directives.values()] });
    }
  }
  for (const [coordinate, resolve] of Object.entries(resolvers)) {
    const [type, field] = coordinate.split('.');
    schema.getType(type).getFields()[field].resolve = resolve;
  }
  for (const [name, hook] of Object.entries(scalarOutputs ?? {})) schema.getType(name).coerceOutputValue = hook;
  const options = { schema, rootValue: root, variableValues: variables };
  parse = source => graphql.parse(source);
  validate = document => graphql.validate(schema, document);
  if (engine === 'jit') {
    const { compileQuery, isCompiledQuery } = require('graphql-jit');
    compile = document => {
      compileCalls++;
      const start = phase === 'cold' ? performance.now() : 0;
      const program = compileQuery(schema, document);
      if (phase === 'cold') compileTotalMs += performance.now() - start;
      if (!isCompiledQuery(program)) throw Error(JSON.stringify(program.errors));
      return program;
    };
    run = program => program.query(root, undefined, variables ?? {});
  } else {
    const execute = staged ? graphql.experimentalExecuteIncrementally : graphql.executeSync;
    run = document => execute({ ...options, document });
  }
}

const sameText = requestText(query, 0);
let serial = 0;
function newText() {
  freshSources++;
  return requestText(query, ++serial);
}
function prepared(source) {
  parseCalls++;
  const document = parse(source);
  validateCalls++;
  const errors = validate(document);
  if (errors.length) throw Error(JSON.stringify(errors));
  return document;
}
function executable(document) {
  return compile ? compile(document) : document;
}
function snapshot() {
  return { parseCalls, validateCalls, compileCalls, cacheHits, freshSources };
}
function diff(before, after) {
  return Object.fromEntries(Object.entries(after).map(([name, count]) => [name, count - before[name]]));
}
async function collect(delivery, observed) {
  const result = await delivery;
  if (useNative) {
    if (!result[Symbol.asyncIterator]) throw Error('expected native incremental delivery');
    for await (const payload of result) observed?.push(payload);
  } else {
    if (!result.subsequentResults) throw Error('expected incremental delivery');
    observed?.push(result.initialResult);
    for await (const payload of result.subsequentResults) observed?.push(payload);
  }
}

function stagedBytes(payloads) {
  const paths = new Map(), completed = new Set();
  let data;
  const patches = [];
  assert.equal(JSON.stringify(payloads[0].data), JSON.stringify({ row: { id: expected.row.id } }));
  for (const payload of payloads) {
    assert(!payload.errors?.length);
    if (Object.hasOwn(payload, 'data')) data = payload.data;
    for (const item of payload.pending ?? []) {
      assert(!paths.has(item.id));
      paths.set(item.id, item.path);
    }
    for (const entry of payload.incremental ?? []) {
      assert(!entry.errors?.length && entry.data);
      assert(paths.has(entry.id));
      const path = paths.get(entry.id).concat(entry.subPath ?? []);
      const object = path.reduce((parent, key) => parent[key], data);
      Object.assign(object, entry.data);
      patches.push({ path, data: entry.data });
    }
    for (const entry of payload.completed ?? []) {
      assert(paths.has(entry.id) && !completed.has(entry.id));
      assert(!entry.errors?.length);
      completed.add(entry.id);
    }
  }
  assert.deepEqual(patches.map(entry => JSON.stringify(entry)), [
    JSON.stringify({ path: ['row'], data: { title: expected.row.title } }),
    JSON.stringify({ path: ['row'], data: { items: expected.row.items } }),
  ]);
  assert.deepEqual([...paths.values()], [['row'], ['row']]);
  assert.equal(paths.size, 2);
  assert.equal(completed.size, 2);
  return JSON.stringify({ data });
}

const doc = prepared(sameText);
const hot = new Map([[sameText, executable(doc)]]);
const expectedBytes = responseBytes(expected);
let payloadCount;
const probeDocs = [prepared(newText()), prepared(newText())];
assert.notEqual(probeDocs[0], probeDocs[1]);
assert.notEqual(probeDocs[0], doc);
for (const input of [hot.get(sameText), ...probeDocs.map(executable)]) {
  let bytes;
  if (staged) {
    const payloads = [];
    await collect(run(input), payloads);
    payloadCount = payloads.length;
    bytes = stagedBytes(payloads);
  } else {
    const result = run(input);
    assert.equal(typeof result.then, 'undefined');
    bytes = JSON.stringify(result);
  }
  checkResponse(bytes, expectedBytes, id + '/' + engine);
}

const sha256 = responseHash(expectedBytes);
const execute = phase === 'compile' ? () => compile(doc)
  : phase === 'hot' ? () => {
      cacheHits++;
      return run(hot.get(sameText));
    }
  : phase === 'cold' ? () => run(executable(prepared(newText())))
  : () => run(executable(prepared(sameText)));

async function sample(ms) {
  let count = 0, elapsed = 0, result;
  const before = snapshot();
  const beforeCompileMs = compileTotalMs;
  const start = performance.now();
  if (staged) {
    do {
      await collect(execute());
      count++;
      elapsed = performance.now() - start;
    } while (elapsed < ms);
  } else {
    do {
      result = execute();
      count++;
      elapsed = performance.now() - start;
    } while (elapsed < ms);
    assert(result);
  }
  const activity = diff(before, snapshot());
  const reparses = phase === 'cold' || phase === 'same-text-uncached';
  assert.deepEqual(activity, {
    parseCalls: reparses ? count : 0,
    validateCalls: reparses ? count : 0,
    compileCalls: engine === 'jit' && (phase === 'compile' || reparses) ? count : 0,
    cacheHits: phase === 'hot' ? count : 0,
    freshSources: phase === 'cold' ? count : 0,
  });
  const compileUs = engine === 'jit' && phase === 'cold' ? (compileTotalMs - beforeCompileMs) * 1000 / count : undefined;
  return { count, elapsedMs: elapsed, hz: count * 1000 / elapsed, us: elapsed * 1000 / count, compileUs, activity };
}

const measured = [];
let warmCount = 0;
if (!smoke) {
  warmCount = (await sample(warmMs)).count;
  for (let index = 0; index < laps; index++) measured.push(await sample(measureMs));
}
if (observed) {
  const probes = 1 + probeDocs.length;
  const count = phase === 'compile'
    ? probes
    : measured.reduce((total, sample) => total + sample.count, warmCount + probes);
  assert.equal(metadataCount, count * expectedPaths.length);
  assert.equal(new Set(retained.map(({ info }) => info)).size, retained.length);
  for (let index = metadataCount - retained.length; index < metadataCount; index++) {
    const { info, path } = retained[index % retained.length];
    const expectedPath = expectedPaths[index % expectedPaths.length];
    const name = useNative ? info.name : info.fieldName;
    assert.deepEqual(path, expectedPath);
    assert.deepEqual(pathOf(info), expectedPath);
    assert.equal(name, expectedPath.at(-1) === 'key' ? 'id' : 'child');
  }
}
console.log(JSON.stringify({
  id, label: fixture.label ?? fixture.name, engine, phase, node: process.version, sha256,
  fixtureBytes: expectedBytes.length, payloadCount, warmMs, measureMs, samples: measured,
}));
