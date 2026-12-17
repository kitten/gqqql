import assert from 'node:assert/strict';
import { benchmarkSecurity } from './runner-security.mjs';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { createHistogram } from 'node:perf_hooks';
import { scoreFixture, requestText } from './scoreboard-fixtures.mjs';
import { checkResponse, responseBytes, responseHash as sha256 } from './scoreboard-output.mjs';

const native = mode => mode === 'native' || mode === 'native-uncached';
const modes = ['native', 'native-uncached', 'shim', 'stock', 'stock-jit'];
const directoryRequire = createRequire(import.meta.url);
const warmupSeconds = Number(process.env.GQQQL_HTTP_WARMUP ?? 1);
const durationSeconds = Number(process.env.GQQQL_HTTP_DURATION ?? 2);
const common = new Set(['hello', 'wide', 'variables', 'multi-root', 'mixed-192']);
const cacheTotals = () => ({ hits: 0, misses: 0 });
const createStats = mode => ({
  compiled: 0,
  ...(native(mode) ? { parse: cacheTotals() } : { documents: cacheTotals() }),
});
let jitPatched = false;
let jitHook;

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
  return { parseCache };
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
  return () => {
    QueryCache.prototype.get = original;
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
  const cleanups = [];
  const restore = () => {
    while (cleanups.length) cleanups.pop()();
  };
  try {
    const { default: fastify } = await import('fastify');
    const server = fastify({ logger: false });
    if (native(mode)) {
      const { createGraphQL } = await import('@gqqql/runtime');
      const requireRuntime = createRequire(directoryRequire.resolve('@gqqql/runtime'));
      const { createNodeHandler } = await import(requireRuntime.resolve('@gqqql/runtime/node').replace(/\.cjs$/, '.js'));
      const runtime = createGraphQL({ features: { incrementalDelivery: fixture.staged === true } });
      const schema = runtime.schemaFromSDL(fixture.sdl);
      const listener = createNodeHandler(runtime.createRunner({
        schema,
        security: {
          limits: {
            ...benchmarkSecurity.limits,
            ...(fixture.id === 'deep-tree' ? { maxSelfReferences: 64, maxDepth: 64, maxListDepth: 64 } : {}),
          },
          introspection: benchmarkSecurity.introspection,
        },
        root: fixture.root,
        [fixture.nativePlain ? 'plainResolvers' : 'resolvers']:
          Object.keys(fixture.resolvers).length ? fixture.resolvers : undefined,
        scalars: fixture.scalarOutputs && new Map(Object.entries(fixture.scalarOutputs)
          .map(([name, coerceResult]) => [name, { coerceResult }])),
        ...(mode === 'native-uncached' ? { parseCache: false }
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
      if (audit) {
        assert.equal(require.resolve('graphql'), directoryRequire.resolve('graphql'));
        cleanups.push(mercuriusCacheProof(require, stats));
      }
      if (mode === 'stock-jit') {
        const resolved = require.resolve('graphql-jit');
        const jit = require(resolved);
        if (!jitPatched) {
          jitPatched = true;
          require.cache[resolved].exports = {
            ...jit,
            compileQuery(...args) {
              const compiled = jit.compileQuery(...args);
              jitHook?.(jit, compiled);
              return compiled;
            },
          };
        }
        jitHook = (rawJit, compiled) => {
          assert(rawJit.isCompiledQuery(compiled),
            'graphql-jit could not compile ' + fixture.id + ': ' + JSON.stringify(compiled));
          stats.compiled++;
        };
        cleanups.push(() => { jitHook = undefined; });
      }
      const { default: mercurius } = await import('mercurius');
      await server.register(mercurius, {
        schema: fixture.sdl, jit: mode === 'stock-jit' ? 1 : -1,
        ...(fixture.staged && { defer: true }),
      });
      server.graphql.defineResolvers(mercuriusResolvers(fixture, server.graphql.schema.getQueryType()));
    }
    return { server, restore };
  } catch (error) {
    restore();
    throw error;
  }
}

async function serve(mode, fixture, audit) {
  const stats = createStats(mode);
  let server, restore;
  try {
    ({ server, restore } = await prepare(mode, fixture, stats, audit));
    const url = await server.listen({ port: 0, host: '127.0.0.1' }) + '/graphql';
    process.on('message', command => {
      assert.equal(command, 'stats');
      process.send({ stats });
    });
    process.on('disconnect', () => {
      server.close().finally(restore);
    });
    process.send({ url });
  } catch (error) {
    if (server) await server.close();
    restore?.();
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

function createProbe(fixture, nextBody) {
  const headers = {
    'content-type': 'application/json',
    accept: fixture.staged ? 'multipart/mixed; deferSpec=20220824, multipart/mixed' : 'application/json',
  };
  const expected = responseBytes(fixture.expected);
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
      const normalized = responseBytes(data);
      return { sha256: checkResponse(normalized, expected), parts, patches, wireSha256: sha256(bytes) };
    }
    assert.match(contentType, /^application\/json\b/);
    return { sha256: checkResponse(bytes, expected,
      `Unexpected response (${bytes.length} B, expected ${expected.length} B): ${bytes.slice(0, 200)}`) };
  }
  return { headers, check };
}

function assertAuditCache(mode, cold, preflight) {
  const expectedCache = { misses: cold ? 4 : 1, hits: cold ? 0 : 3 };
  if (native(mode)) {
    if (mode !== 'native-uncached') {
      assert.deepEqual(preflight.parse, expectedCache);
    } else {
      assert.deepEqual(preflight.parse, cacheTotals());
    }
  } else {
    assert.deepEqual(preflight.documents, expectedCache);
  }
}

function resolveFixture(mode, id) {
  const fixture = scoreFixture(id);
  assert(fixture, 'Unknown fixture ' + id);
  assert(!fixture.staged || native(mode) || mode === 'stock',
    'The shim lacks Mercurius legacyExecuteIncrementally support, and graphql-jit does not deliver @defer');
  return fixture;
}

async function checkAll(mode, specs) {
  const audits = {};
  for (const spec of specs) {
    const parts = spec.split(':');
    assert.equal(parts.length, 2, 'Expected <id>:<temperature>, got ' + spec);
    const [id, temperature] = parts;
    assert(['hot', 'cold'].includes(temperature), 'Unknown temperature ' + temperature);
    const fixture = resolveFixture(mode, id);
    const cold = temperature === 'cold';
    const stats = createStats(mode);
    const { server, restore } = await prepare(mode, fixture, stats, true);
    try {
      const url = await server.listen({ port: 0, host: '127.0.0.1' }) + '/graphql';
      let index = 0;
      const { check } = createProbe(fixture, () => requestBody(fixture, cold ? index++ : 0));
      const parity = await check(url);
      for (let probe = 0; probe < 3; probe++) {
        const result = await check(url);
        assert.equal(result.sha256, parity.sha256);
      }
      const expectedCompiles = mode === 'stock-jit' && !cold ? 1 : 0;
      assert.equal(stats.compiled, expectedCompiles);
      assertAuditCache(mode, cold, stats);
      audits[`${fixture.id}/${temperature}`] = { mode, workload: fixture.id, temperature, ...parity, cache: stats };
    } finally {
      await server.close();
      restore();
    }
  }
  console.log(JSON.stringify(audits));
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
  const { headers, check } = createProbe(fixture, nextBody);
  function stats() {
    const response = receive();
    worker.send('stats');
    return response.then(message => message.stats);
  }
  try {
    const { url } = await receive();
    const parity = await check(url);
    const extraProbes = checkOnly ? 3 : mode === 'stock-jit' && !cold ? 1 : 0;
    for (let probe = 0; probe < extraProbes; probe++) {
      const result = await check(url);
      assert.equal(result.sha256, parity.sha256);
    }
    const expectedCompiles = mode === 'stock-jit' && !cold ? 1 : 0;
    const preflight = await stats();
    assert.equal(preflight.compiled, expectedCompiles);
    if (checkOnly) {
      assertAuditCache(mode, cold, preflight);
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

const [command, mode, ...rest] = process.argv.slice(2);
assert(modes.includes(mode));
if (command === 'check-all') {
  assert(rest.length > 0, 'Expected at least one <id>:<temperature> pair');
  await checkAll(mode, rest);
} else {
  const [id, temperature, check, ...extra] = rest;
  assert.equal(extra.length, 0);
  assert(['hot', 'cold'].includes(temperature));
  assert(check === undefined || check === '--check');
  const fixture = resolveFixture(mode, id);
  if (command === 'serve') {
    await serve(mode, fixture, check === '--check');
  } else {
    assert.equal(command, 'measure');
    await measure(mode, fixture, temperature, check === '--check');
  }
}
