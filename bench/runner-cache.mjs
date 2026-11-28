import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { Agent, createServer, request } from 'node:http';
import { createRequire } from 'node:module';
import { cpus, release } from 'node:os';
import { join, resolve } from 'node:path';
import { setImmediate } from 'node:timers/promises';
import { createRunner } from '@gqqql/runner';
import { createNodeHandler } from '@gqqql/runner/node';
import { schemaFromSDL } from '@gqqql/schema';
import { parseSchema } from '@gqqql/schema-parser';
import { capacities, makeMix, mixes, replay, root, sdl } from './runner-cache-mix.mjs';

const [mode, fixture, mix, variant] = process.argv.slice(2);
assert(fixture && ['simulate', 'preflight', 'retained', 'measure'].includes(mode),
  'Usage: node --expose-gc bench/runner-cache.mjs <simulate|preflight|retained|measure> <compat fixture> [mix] [variant]');
const require = createRequire(join(resolve(fixture), 'package.json'));
const mercurius = require('mercurius');
const fastify = require('fastify');
assert.equal(require('mercurius/package.json').version, '16.13.0');
assert.equal(require('fastify/package.json').version, '5.12.8');
const mercuriusRequire = createRequire(require.resolve('mercurius'));
const QueryCache = mercuriusRequire('./lib/query-cache.js');

const cacheCases = {
  ...capacities,
  'mercurius-256': () => new QueryCache({ maxEntries: 256, maxSize: 1024 * 1024 }),
  'mercurius-1024': () => new QueryCache({ maxEntries: 1024, maxSize: 1024 * 1024 }),
};
const httpCases = [
  'runner-default', 'runner-off', ...Object.keys(capacities).map(name => 'runner-' + name),
  'mercurius-default', 'mercurius-http-256', 'mercurius-off',
];
const rows = [];
const headers = { 'content-type': 'application/json', accept: 'application/json' };
const schema = schemaFromSDL(parseSchema(sdl));

async function start(name) {
  if (name.startsWith('runner-')) {
    const policy = name.slice('runner-'.length);
    const cache = policy === 'off' ? false : capacities[policy]?.();
    const server = createServer(createNodeHandler(createRunner({ schema, root, parseCache: cache })));
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    return {
      port: server.address().port,
      close: () => new Promise((done, fail) => server.close(error => error ? fail(error) : done())),
    };
  }
  const app = fastify();
  const cache = name === 'mercurius-off' ? false : name === 'mercurius-http-256' ? 256 : true;
  app.register(mercurius, {
    schema: sdl, cache, jit: 0,
    resolvers: { Query: { viewer: () => root.viewer, product: () => root.product } },
  });
  await app.listen({ port: 0, host: '127.0.0.1' });
  return { port: app.server.address().port, close: () => app.close() };
}

function post(port, agent, operation, verify) {
  return new Promise((done, fail) => {
    const outgoing = request({
      host: '127.0.0.1', port, agent, path: '/graphql', method: 'POST',
      headers: { ...headers, 'content-length': Buffer.byteLength(operation.body) },
    }, response => {
      const chunks = [];
      if (verify) response.setEncoding('utf8').on('data', chunk => chunks.push(chunk));
      else response.resume();
      response.once('error', fail);
      response.once('end', () => {
        if (response.statusCode !== 200) fail(Error('HTTP ' + response.statusCode));
        else if (verify && chunks.join('') !== operation.expected) fail(Error('Unexpected response: ' + chunks.join('')));
        else done();
      });
    });
    outgoing.once('error', fail);
    outgoing.end(operation.body);
  });
}

async function heap() {
  for (let i = 0; i < 3; i++) {
    await setImmediate();
    global.gc();
  }
  return process.memoryUsage().heapUsed;
}

function measure(run) {
  return async trace => {
    const start = performance.now();
    await run(trace);
    const ms = performance.now() - start;
    return { requests: trace.length, ms, hz: trace.length * 1000 / ms };
  };
}

const passes = mode === 'measure' ? Number(process.env.GQQQL_CACHE_PASSES ?? 6) : 1;
assert(Number.isSafeInteger(passes) && passes > 0);
const names = mode === 'simulate' ? Object.keys(cacheCases) :
  mode === 'measure' ? [...httpCases, ...Object.keys(cacheCases).map(name => 'cache-' + name)] : httpCases;
if (mode === 'measure' || mode === 'retained') assert(mix && variant, 'Select exactly one mix and variant per process');
for (const name of mix ? [mix] : mixes) {
  const traces = Array.from({ length: passes + 1 }, (_, pass) => makeMix(name, pass));
  const digest = createHash('sha256');
  for (const trace of traces) for (const operation of trace) digest.update(operation.body + '\n');
  const metadata = { mix: name, traceSha256: digest.digest('hex'), requestsPerPass: traces[0].length };
  for (const label of variant ? [variant] : names) {
    assert(names.includes(label), 'Unknown case: ' + label);
    const row = { ...metadata, variant: label };
    if (mode === 'simulate') {
      const cache = cacheCases[label]();
      row.hits = traces.slice(0, 2).map(trace => replay(cache, trace));
      const map = cache.map ?? cache;
      row.residentEntries = map.size;
      row.residentKeyCodeUnits = [...map.keys()].reduce((size, query) => size + query.length, 0);
      const distinct = new Set(traces.flatMap(trace => trace.map(operation => operation.query)));
      row.fixtureDistinctKeyCodeUnits = [...distinct].reduce((size, query) => size + query.length, 0);
    } else if (label.startsWith('cache-')) {
      const createCache = cacheCases[label.slice('cache-'.length)];
      const warmup = createCache();
      for (const trace of traces) replay(warmup, trace);
      const cache = createCache();
      replay(cache, traces[0]);
      row.laps = [];
      for (const trace of traces.slice(1)) row.laps.push(await measure(trace => replay(cache, trace))(trace));
    } else {
      const server = await start(label);
      const agent = new Agent({ keepAlive: true, maxSockets: 1 });
      const run = async (trace, verify = false) => {
        for (const operation of trace) await post(server.port, agent, operation, verify);
      };
      try {
        if (mode === 'retained') {
          assert(global.gc, 'Retained heap sampling requires --expose-gc');
          const before = await heap();
          await run(traces[0], true);
          await run(traces[1], true);
          agent.destroy();
          row.heapDeltaBytes = await heap() - before;
        } else if (mode === 'preflight') {
          for (const trace of traces.slice(0, 2)) await run(trace, true);
          row.verified = 2 * row.requestsPerPass;
        } else {
          await run(traces[0], true);
          row.laps = [];
          for (const trace of traces.slice(1)) row.laps.push(await measure(run)(trace));
          await run(traces[0], true);
        }
      } finally {
        agent.destroy();
        await server.close();
      }
    }
    rows.push(row);
  }
}

const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
console.log(JSON.stringify({
  node: process.version, cpu: cpus()[0].model, platform: process.platform, os: release(),
  power: process.env.GQQQL_BENCH_POWER ?? (process.platform === 'darwin' ?
    execFileSync('pmset', ['-g'], { encoding: 'utf8' }).trim() : undefined),
  versions: { fastify: '5.12.8', mercurius: '16.13.0', graphql: mercuriusRequire('graphql').version },
  commit: git('rev-parse', 'HEAD'), dirty: Boolean(git('status', '--porcelain')), rows,
}, null, 2));
