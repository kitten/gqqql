import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { writeFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';

const [output, mode] = process.argv.slice(2);
const scaled = mode === '--scale';
const duration = Number(process.env.GQQQL_MEASURE_MS ?? 250);
assert(output && (mode === undefined || scaled) && Number.isFinite(duration) && duration >= 50,
  'Usage: node pipeline-stages.mjs <report.json> [--scale]');

const stages = ['parse', 'validate', 'execute', 'variables', 'completion', 'serialise'];
let totals;
let completionDepth = 0;
function timed(stage, run) {
  if (!totals) return run();
  const start = performance.now();
  try {
    return run();
  } finally {
    totals[stage] += performance.now() - start;
  }
}

const executionURL = import.meta.resolve('@gqqql/execution');
let attached = false;
const probe = Symbol.for('gqqql.bench.pipeline-stages');
globalThis[probe] = {
  variables(run) {
    return timed('variables', run);
  },
  primitiveLeaf(run) {
    return completionDepth ? run() : timed('completion', run);
  },
  completion(run, engine, args) {
    if (!totals || completionDepth) return run.apply(engine, args);
    completionDepth++;
    try {
      return timed('completion', () => run.apply(engine, args));
    } finally {
      completionDepth--;
    }
  },
};

const hook = registerHooks({
  load(url, context, nextLoad) {
    const loaded = nextLoad(url, context);
    if (url !== executionURL) return loaded;
    assert(url.endsWith('/dist/index.js'), 'Build the ESM execution package before profiling.');
    const before = 'compiled.variables.coerce(request.variables)';
    const leaf = 'write(position, this.coercion.leaf(leaf, value));';
    const leafPrefix = 'record.data[key] = this.coercion.leaf(leaf, value);';
    const source = loaded.source.toString();
    assert.equal(source.split(before).length, 2, 'Variable coercion profile anchor changed.');
    assert.equal(source.split(leaf).length, 2, 'Primitive completion profile anchor changed.');
    assert.equal(source.split(leafPrefix).length, 2, 'Property prefix profile anchor changed.');
    attached = true;
    return {
      ...loaded,
      source: source
        .replace(before, 'pipelineProbe.variables(() => ' + before + ')')
        .replace(leaf, 'pipelineProbe.primitiveLeaf(() => { ' + leaf + ' });')
        .replace(leafPrefix, 'pipelineProbe.primitiveLeaf(() => { ' + leafPrefix + ' });') + `
const pipelineProbe = globalThis[Symbol.for('gqqql.bench.pipeline-stages')];
const pipelineComplete = Engine.prototype.complete;
if (typeof pipelineComplete !== 'function') throw new Error('Completion profile anchor changed.');
Engine.prototype.complete = function (...args) {
  return pipelineProbe.completion(pipelineComplete, this, args);
};
`,
    };
  },
});

const { pipelineCases, scaledDocuments } = await import('./pipeline-workloads.mjs');
hook.deregister();
assert(attached);

function lap(run, instrument) {
  const start = performance.now();
  const times = Object.fromEntries(stages.map(stage => [stage, 0]));
  if (instrument) totals = times;
  let count = 0;
  let end;
  try {
    do {
      run();
      count++;
      end = performance.now();
    } while (end - start < duration);
  } finally {
    totals = undefined;
  }
  times.execute -= times.variables + times.completion;
  return {
    count, opsPerSecond: count * 1000 / (end - start),
    totalUs: 1000 * (end - start) / count,
    ...(instrument && { stagesUs: Object.fromEntries(stages.map(stage => [stage, 1000 * times[stage] / count])) }),
  };
}

function samples(run) {
  lap(run, false);
  lap(run, true);
  const values = [];
  for (let index = 0; index < 6; index++) values.push({ instrument: index % 2 === 0, ...lap(run, index % 2 === 0) });
  return values;
}

const rows = pipelineCases(timed, scaled ? scaledDocuments() : undefined, scaled ? timed : undefined)
  .map(({ workload, run, runReference, queryBytes, resultBytes }) => ({
    workload, queryBytes, resultBytes, samples: samples(run),
    ...(scaled ? { reference: samples(runReference) } : {}),
  }));
await writeFile(output, JSON.stringify({ node: process.version, duration, rows }, null, 2) + '\n');
