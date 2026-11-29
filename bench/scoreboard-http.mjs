import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { createHistogram } from 'node:perf_hooks';
import { scoreFixture, requestText } from './scoreboard-fixtures.mjs';

const native = mode => mode === 'native' || mode === 'native-uncached';
const modes = ['native', 'native-uncached', 'shim', 'stock', 'stock-jit'];
const directoryRequire = createRequire(import.meta.url);
const warmupSeconds = Number(process.env.GQQQL_HTTP_WARMUP ?? 2);
const durationSeconds = Number(process.env.GQQQL_HTTP_DURATION ?? 4);
const common = new Set(['hello', 'wide', 'variables', 'multi-root', 'mixed-192']);
const cacheTotals = () => ({ hits: 0, misses: 0 });
const sha256 = body => createHash('sha256').update(body).digest('hex');

function requestBody(fixture, sequence) {
  return JSON.stringify({ query: requestText(fixture.query, sequence), variables: fixture.variables });
}

function nativeCacheProof(stats) {
  const read = (fn, counter) => function (key) {
    const value = fn.call(this, key);
    stats[counter][value === undefined ? 'misses' : 'hits']++;
    return value;
  };
  const parseCache = new Map();
  parseCache.get = read(Map.prototype.get, 'parse');
  const validationCache = new WeakMap();
  validationCache.set = function (schema, documents) {
    documents.get = read(WeakMap.prototype.get, 'validation');
    return WeakMap.prototype.set.call(this, schema, documents);
  };
  return { parseCache, validationCache };
}

function mercuriusCacheProof(require, stats) {
  const QueryCache = require('./lib/query-cache.js');
  const original = QueryCache.prototype.get;
  let queryCache;
  QueryCache.prototype.get = function (key) {
    queryCache ??= this;
    const value = original.call(this, key);
    if (this === queryCache) stats.documents[value === undefined ? 'misses' : 'hits']++;
    return value;
  };
}

function mercuriusResolvers(fixture, rootType) {
  const resolvers = Object.create(null);
  for (const [coordinate, fn] of Object.entries(fixture.resolvers)) {
    const [type, name] = coordinate.split('.');
    (resolvers[type] ??= Object.create(null))[name] = type === rootType.name && fixture.root
      ? (_parent, ...args) => fn(fixture.root, ...args)
      : fn;
  }
  const fields = rootType.getFields();
  for (const [name, value] of Object.entries(fixture.root ?? {})) {
    if (Object.hasOwn(fields, name)) {
      const root = resolvers[rootType.name] ??= Object.create(null);
      root[name] ??= () => value;
    }
  }
  for (const [name, coerceOutputValue] of Object.entries(fixture.scalarOutputs ?? {})) {
    resolvers[name] = { coerceOutputValue };
  }
  return resolvers;
}

async function prepare(mode, fixture, stats, audit) {
  const { default: fastify } = await import('fastify');
  const server = fastify({ logger: false });
  if (native(mode)) {
    const { createGraphQL } = await import('@gqqql/runtime');
    const requireRuntime = createRequire(directoryRequire.resolve('@gqqql/runtime'));
    const { createNodeHandler } = await import(requireRuntime.resolve('@gqqql/runner/node').replace(/\.cjs$/, '.js'));
    const runtime = createGraphQL({ features: { incrementalDelivery: fixture.staged === true } });
    const schema = runtime.schemaFromSDL(fixture.sdl);
    const listener = createNodeHandler(runtime.createRunner({
      schema,
      root: fixture.root,
      [fixture.nativePlain ? 'plainResolvers' : 'resolvers']:
        Object.keys(fixture.resolvers).length ? fixture.resolvers : undefined,
      scalars: fixture.scalarOutputs && new Map(Object.entries(fixture.scalarOutputs)
        .map(([name, coerceResult]) => [name, { coerceResult }])),
      ...(mode === 'native-uncached' ? { parseCache: false, validationCache: false }
        : audit ? nativeCacheProof(stats) : {}),
    }));
    server.removeContentTypeParser('application/json');
    server.addContentTypeParser('application/json', (_request, payload, done) => done(null, payload));
    server.post('/graphql', (request, reply) => {
      reply.hijack();
      return listener(request.raw, reply.raw);
    });
  } else {
    const require = createRequire(directoryRequire.resolve('mercurius'));
    const graphql = require('graphql');
    assert.equal(typeof graphql.wrapSchema === 'function', mode === 'shim');
    assert.deepEqual([graphql.versionInfo.major, graphql.versionInfo.minor, graphql.versionInfo.patch], [17, 1, 0]);
    if (audit) mercuriusCacheProof(require, stats);
    if (mode === 'stock-jit') {
      const resolved = require.resolve('graphql-jit');
      const jit = require(resolved);
      require.cache[resolved].exports = {
        ...jit,
        compileQuery(...args) {
          const compiled = jit.compileQuery(...args);
          assert(jit.isCompiledQuery(compiled),
            'graphql-jit could not compile ' + fixture.id + ': ' + JSON.stringify(compiled));
          stats.compiled++;
          return compiled;
        },
      };
    }
    const { default: mercurius } = await import('mercurius');
    await server.register(mercurius, {
      schema: fixture.sdl, jit: mode === 'stock-jit' ? 1 : -1,
      ...(fixture.staged && { defer: true }),
    });
    server.graphql.defineResolvers(mercuriusResolvers(fixture, server.graphql.schema.getQueryType()));
  }
  return server;
}

async function serve(mode, fixture, audit) {
  const stats = { compiled: 0, ...(native(mode)
    ? { parse: cacheTotals(), validation: cacheTotals() }
    : { documents: cacheTotals() }) };
  let server;
  try {
    server = await prepare(mode, fixture, stats, audit);
    const url = await server.listen({ port: 0, host: '127.0.0.1' }) + '/graphql';
    process.on('message', command => {
      assert.equal(command, 'stats');
      process.send({ stats });
    });
    process.on('disconnect', () => server.close());
    process.send({ url });
  } catch (error) {
    if (server) await server.close();
    throw error;
  }
}

function multipartData(body, contentType) {
  const boundary = /boundary=(?:"([^"]+)"|([^;\s]+))/i.exec(contentType);
  assert(boundary);
  const parts = body.split('--' + (boundary[1] ?? boundary[2])).slice(1, -1)
    .map(part => JSON.parse(part.split('\r\n\r\n')[1]));
  assert(parts.length >= 2);
  assert.equal(parts[0].hasNext, true);
  assert.equal(parts.at(-1).hasNext, false);

  const pending = new Map();
  const data = parts[0].data;
  let patches = 0;
  for (const part of parts) {
    assert.equal(part.errors, undefined);
    for (const item of part.pending ?? []) pending.set(item.id, item.path);
    for (const patch of part.incremental ?? []) {
      assert.equal(patch.errors, undefined);
      const base = patch.path ?? pending.get(patch.id);
      assert(base, 'Missing defer patch path');
      const dest = [...base, ...(patch.subPath ?? [])].reduce((value, key) => value[key], data);
      assert(patch.data && !patch.items);
      Object.assign(dest, patch.data);
      patches++;
    }
    for (const item of part.completed ?? []) {
      assert.equal(item.errors, undefined);
      assert(pending.delete(item.id));
    }
  }
  assert.equal(pending.size, 0);
  assert.equal(patches, 2);
  return { data, parts: parts.length, patches };
}

async function measure(mode, fixture, temperature, checkOnly) {
  const cold = temperature === 'cold';
  const flags = checkOnly ? ['--check'] : [];
  const worker = fork(new URL(import.meta.url), ['serve', mode, fixture.id, temperature, ...flags],
    { stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
  const exited = once(worker, 'exit');
  const receive = () => Promise.race([
    once(worker, 'message').then(([message]) => message),
    exited.then(([status]) => { throw Error('HTTP worker exited with status ' + status); }),
  ]);
  let index = 0;
  const nextBody = () => requestBody(fixture, cold ? index++ : 0);
  const headers = {
    'content-type': 'application/json',
    accept: fixture.staged ? 'multipart/mixed; deferSpec=20220824, multipart/mixed' : 'application/json',
  };
  function stats() {
    const response = receive();
    worker.send('stats');
    return response.then(message => message.stats);
  }
  const expected = JSON.stringify({ data: fixture.expected });
  async function check(url) {
    const response = await fetch(url, {
      method: 'POST', headers, body: nextBody(), signal: AbortSignal.timeout(10000),
    });
    const bytes = await response.text();
    assert.equal(response.status, 200, bytes.slice(0, 300));
    const contentType = response.headers.get('content-type') ?? '';
    if (fixture.staged) {
      assert.match(contentType, /^multipart\/mixed\b/);
      const { data, parts, patches } = multipartData(bytes, contentType);
      const normalized = JSON.stringify({ data });
      assert.equal(normalized, expected);
      return { sha256: sha256(normalized), parts, patches, wireSha256: sha256(bytes) };
    }
    assert.match(contentType, /^application\/json\b/);
    assert(bytes === expected, `Unexpected response (${bytes.length} B, expected ${expected.length} B): ${bytes.slice(0, 200)}`);
    return { sha256: sha256(bytes) };
  }
  try {
    const { url } = await receive();
    const parity = await check(url);
    for (let probe = 0; probe < 3; probe++) {
      const result = await check(url);
      assert.equal(result.sha256, parity.sha256);
    }
    const expectedCompiles = mode === 'stock-jit' && !cold ? 1 : 0;
    const preflight = await stats();
    assert.equal(preflight.compiled, expectedCompiles);
    if (checkOnly) {
      const expectedCache = { misses: cold ? 4 : 1, hits: cold ? 0 : 3 };
      if (native(mode)) {
        if (mode !== 'native-uncached') {
          assert.deepEqual(preflight.parse, expectedCache);
          assert.deepEqual(preflight.validation, expectedCache);
        } else {
          assert.deepEqual(preflight.parse, cacheTotals());
          assert.deepEqual(preflight.validation, cacheTotals());
        }
      } else {
        assert.deepEqual(preflight.documents, expectedCache);
      }
      console.log(JSON.stringify({ mode, workload: fixture.id, temperature, ...parity, cache: preflight }));
      return;
    }

    const { default: autocannon } = await import('autocannon');
    const latency = createHistogram();
    let responses = 0;
    const connections = Number(process.env.GQQQL_HTTP_CONNECTIONS ?? (common.has(fixture.id) ? 64 : 4));
    const options = {
      url, connections,
      requests: [{
        method: 'POST', headers, body: nextBody(),
        ...(cold && {
          setupRequest(request) {
            request.body = nextBody();
            return request;
          },
        }),
      }],
    };
    const warmup = await autocannon({ ...options, duration: warmupSeconds });
    const result = await new Promise((resolve, reject) => {
      autocannon({ ...options, duration: durationSeconds }, (error, summary) => {
        if (error) reject(error);
        else resolve(summary);
      }).on('response', (_client, status, _bytes, milliseconds) => {
        if (status >= 200 && status < 300 && (responses++ & (connections > 4 ? 7 : 0)) === 0) {
          latency.record(Math.max(1, Math.round(milliseconds * 1000)));
        }
      });
    });
    for (const period of [warmup, result]) {
      assert.equal(period.errors, 0);
      assert.equal(period.timeouts, 0);
      assert.equal(period.non2xx, 0);
      assert(period.requests.total > 0);
    }
    assert.equal((await check(url)).sha256, parity.sha256);
    const postflight = await stats();
    assert.equal(postflight.compiled, expectedCompiles);
    console.log(JSON.stringify({
      mode, workload: fixture.id, temperature, ...parity, connections,
      node: process.version, warmupSeconds, durationSeconds, ops: result.requests.average,
      p99Us: latency.percentile(99), samples: latency.count, compiled: postflight.compiled,
      generatedTexts: cold ? index : 1, requests: result.requests.total, result,
    }));
  } finally {
    if (worker.connected) worker.disconnect();
    await exited;
  }
}

const [command, mode, id, temperature, check] = process.argv.slice(2);
assert(modes.includes(mode));
assert(['hot', 'cold'].includes(temperature));
assert(check === undefined || check === '--check');
const fixture = scoreFixture(id);
assert(fixture, 'Unknown fixture ' + id);
assert(!fixture.staged || native(mode) || mode === 'stock',
  'Packed shim lacks Mercurius legacyExecuteIncrementally support, and graphql-jit does not deliver @defer');
if (command === 'serve') {
  await serve(mode, fixture, check === '--check');
} else {
  assert.equal(command, 'measure');
  await measure(mode, fixture, temperature, check === '--check');
}
