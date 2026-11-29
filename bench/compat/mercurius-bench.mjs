import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, writeFile } from 'node:fs/promises';
import { Session } from 'node:inspector/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { createHistogram } from 'node:perf_hooks';
import process from 'node:process';
import {
  checkMercuriusWorkload, mercuriusHeaders, mercuriusWorkloads, requestBody, startMercurius,
} from './mercurius-workloads.mjs';

function useNativeControl(require) {
  const file = require.resolve('graphql');
  const graphql = require(file);
  const { execute } = createRequire(file)('@gqqql/execution');
  const bySchema = new WeakMap();
  require.cache[file].exports = {
    ...graphql,
    execute(args) {
      let state = bySchema.get(args.schema);
      if (!state) {
        const root = args.schema.getQueryType();
        const plainResolvers = Object.create(null);
        for (const { name, resolve } of Object.values(root.getFields())) {
          if (resolve) plainResolvers[root.name + '.' + name] = resolve;
        }
        state = { schema: graphql.toNativeSchema(args.schema), plainResolvers };
        bySchema.set(args.schema, state);
      }
      return execute({
        ...state, document: graphql.toNativeDocument(args.document), operationName: args.operationName,
        root: args.rootValue, variables: args.variableValues, context: args.contextValue,
      });
    },
  };
}

async function serve(mode) {
  const graphql = await import('graphql');
  const shim = typeof graphql.wrapSchema === 'function';
  assert.equal(shim, mode === 'shim' || mode === 'shim-native-control');
  assert.deepEqual([graphql.versionInfo.major, graphql.versionInfo.minor, graphql.versionInfo.patch], [17, 1, 0]);

  let compiled = 0;
  const jit = Number(mode === 'stock-jit');
  const require = createRequire(createRequire(import.meta.url).resolve('mercurius'));
  if (mode === 'shim-native-control') useNativeControl(require);
  if (!shim) {
    const resolved = require.resolve('graphql-jit');
    const api = require(resolved);
    require.cache[resolved].exports = {
      ...api,
      compileQuery(...args) {
        const result = api.compileQuery(...args);
        assert(api.isCompiledQuery(result), 'Stock JIT must compile the workload');
        compiled++;
        return result;
      },
    };
  }

  const { url, server } = await startMercurius({ jit });
  let profiler;
  process.on('message', async command => {
    if (command === 'stats') {
      process.send({ compiled });
    } else if (command === 'start-profile') {
      profiler = new Session();
      profiler.connect();
      await profiler.post('HeapProfiler.startSampling', {
        samplingInterval: 16384,
        includeObjectsCollectedByMajorGC: true,
        includeObjectsCollectedByMinorGC: true,
      });
      process.send({ profiling: true });
    } else if (command === 'stop-profile') {
      const { profile } = await profiler.post('HeapProfiler.stopSampling');
      profiler.disconnect();
      process.send({ profile });
    }
  });
  process.on('disconnect', () => server.close());
  process.send({ url });
}

async function measure(mode, name, smoke, profileDirectory) {
  const workload = mercuriusWorkloads[name];
  assert(workload, 'Unknown Mercurius workload: ' + name);
  const worker = fork(new URL(import.meta.url), ['serve', mode], { stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
  const exited = once(worker, 'exit');
  async function receive() {
    return Promise.race([
      once(worker, 'message').then(([message]) => message),
      exited.then(([status]) => { throw Error('Mercurius worker exited with status ' + status); }),
    ]);
  }
  try {
    const { url } = await receive();
    let index = 0;
    const hash = await checkMercuriusWorkload(url, workload, index++);
    for (let request = 0; request < 2; request++) {
      assert.equal(await checkMercuriusWorkload(url, workload, index++), hash);
    }
    const expectedCompiles = mode === 'stock-jit' && !workload.miss ? 1 : 0;
    async function checkCompilation() {
      const stats = receive();
      worker.send('stats');
      assert.equal((await stats).compiled, expectedCompiles);
    }
    await checkCompilation();
    if (smoke) {
      console.log(JSON.stringify({ mode, workload: name, sha256: hash }));
      return;
    }

    const { default: autocannon } = await import('autocannon');
    const options = {
      url, connections: 64,
      requests: [{
        method: 'POST', headers: mercuriusHeaders, body: requestBody(workload),
        ...(workload.miss && {
          setupRequest(request) {
            request.body = requestBody(workload, index++);
            return request;
          },
        }),
      }],
    };
    const warmup = await autocannon({ ...options, duration: 5 });
    if (profileDirectory) {
      const started = receive();
      worker.send('start-profile');
      assert((await started).profiling);
    }
    const latency = process.env.GQQQL_BENCH_PRECISE_P99 === '1' ? createHistogram() : undefined;
    const measurement = { ...options, duration: 10 };
    const result = latency ? await new Promise((resolve, reject) => {
      let responses = 0;
      autocannon(measurement, (error, summary) => {
        if (error) reject(error);
        else resolve(summary);
      }).on('response', (_client, status, _bytes, milliseconds) => {
        if (status >= 200 && status < 300 && (responses++ & 7) === 0) {
          latency.record(Math.max(1, Math.round(milliseconds * 1000)));
        }
      });
    }) : await autocannon(measurement);
    if (profileDirectory) {
      const stopped = receive();
      worker.send('stop-profile');
      const { profile } = await stopped;
      await mkdir(profileDirectory, { recursive: true });
      await writeFile(join(profileDirectory, mode + '-' + name + '.heapprofile'), JSON.stringify({
        requests: result.requests.total, ...profile,
      }));
    }
    for (const sample of [warmup, result]) {
      assert.equal(sample.errors, 0);
      assert.equal(sample.timeouts, 0);
      assert.equal(sample.non2xx, 0);
      assert(sample.requests.total > 0);
    }
    assert.equal(await checkMercuriusWorkload(url, workload, index++), hash);
    await checkCompilation();
    console.log(JSON.stringify({
      mode, workload: name, sha256: hash, node: process.version, result,
      ...(latency && { p99Microseconds: latency.percentile(99), sampledLatencies: latency.count }),
    }));
  } finally {
    if (worker.connected) worker.disconnect();
    await exited;
  }
}

const [command, mode, workload, option, output, ...extra] = process.argv.slice(2);
assert(['stock', 'stock-jit', 'shim', 'shim-native-control'].includes(mode));
assert(extra.length === 0 && (option === '--profile' ? output : !output && (option === undefined || option === '--check')));
if (command === 'serve') await serve(mode);
else {
  assert.equal(command, 'measure');
  await measure(mode, workload, option === '--check', output);
}
