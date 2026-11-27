import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { cpus, hostname, machine, platform, release, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const bench = fileURLToPath(new URL('.', import.meta.url));
const schemaVersion = 1;

function command(file, args) {
  return execFileSync(file, args, { cwd: bench, encoding: 'utf8' }).trim();
}

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

function machineMetadata() {
  const pmset = platform() === 'darwin' && spawnSync('pmset', ['-g'], { encoding: 'utf8' });
  const powerSettings = process.env.GQQQL_BENCH_POWER ?? (pmset?.status === 0 ? pmset.stdout.trim() : '');
  assert(powerSettings, 'Set GQQQL_BENCH_POWER to the current machine power profile.');
  return {
    host: createHash('sha256').update(hostname()).digest('hex'),
    cpu: cpus()[0].model,
    logicalCpus: cpus().length,
    os: platform(),
    osRelease: release(),
    architecture: machine(),
    powerSettings,
    node: process.version,
    nodeOptions: process.env.NODE_OPTIONS ?? '',
  };
}

function benchmarkKey({ phase, workload, name }) {
  return `${phase} ${workload} / ${name}`;
}

function record(session, output) {
  const metadata = {
    session,
    time: new Date().toISOString(),
    commit: command('git', ['rev-parse', 'HEAD']),
    dirty: command('git', ['status', '--porcelain']) !== '',
    machine: machineMetadata(),
    dependencies: readJson(join(bench, 'package.json')).devDependencies,
  };

  const temp = mkdtempSync(join(tmpdir(), 'gqqql-bench-'));
  try {
    const report = join(temp, 'throughput.json');
    const config = join(bench, 'vitest.record.config.ts');
    execFileSync('pnpm', ['run', 'bench', 'parse.bench.ts', 'print.bench.ts', '--config', config, '--outputJson', report], {
      cwd: bench,
      stdio: 'inherit',
    });
    const gc = JSON.parse(command(process.execPath, ['--expose-gc', join(bench, 'gc.mjs')]));
    const { rows, ...settings } = gc;
    const gcByCase = new Map(rows.map(row => [benchmarkKey(row), row]));
    const results = readJson(report).files.flatMap(file => file.groups.flatMap(group => {
      const suite = group.fullName.split(' > ').at(-1);
      return group.benchmarks.map(({ name, hz, median, p75, p99, sampleCount }) => {
        const key = `${suite} / ${name}`;
        const gcResult = gcByCase.get(key);
        assert(gcResult, `Missing GC result for ${key}`);
        gcByCase.delete(key);
        return { ...gcResult, hz, median, p75, p99, sampleCount };
      });
    }));
    assert(results.length && !gcByCase.size, 'The throughput and GC cases must match.');
    writeFileSync(output, JSON.stringify({ schemaVersion, metadata, settings, results }, null, 2) + '\n');
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

function compare(before, after) {
  assert.equal(before.schemaVersion, schemaVersion, 'Unsupported baseline report version.');
  assert.equal(after.schemaVersion, schemaVersion, 'Unsupported comparison report version.');
  for (const key of ['session', 'machine', 'dependencies']) {
    assert.deepStrictEqual(before.metadata[key], after.metadata[key], `Reports differ in ${key}.`);
  }
  assert.deepStrictEqual(before.settings, after.settings, 'Reports use different fixtures or GC settings.');
  const previous = new Map(before.results.map(row => [benchmarkKey(row), row]));
  const rows = after.results.map(row => {
    const key = benchmarkKey(row);
    const baseline = previous.get(key);
    assert(baseline, `Missing baseline result for ${key}`);
    previous.delete(key);
    return {
      case: key,
      'ops/s change': `${(100 * (row.hz / baseline.hz - 1)).toFixed(2)}%`,
      'median Δ ms': row.median - baseline.median,
      'p75 Δ ms': row.p75 - baseline.p75,
      'p99 Δ ms': row.p99 - baseline.p99,
      'samples before': baseline.sampleCount,
      'samples after': row.sampleCount,
      'GC Δ ms': row.gcMs - baseline.gcMs,
      'sampled allocation Δ B': row.sampledAllocationBytes - baseline.sampledAllocationBytes,
    };
  });
  assert(rows.length && !previous.size, 'Reports contain different benchmark cases.');
  console.log(`${before.metadata.commit} → ${after.metadata.commit}`);
  console.table(rows);
}

const [action, first, second, ...extra] = process.argv.slice(2);
if (first && second && !extra.length && action === 'record') {
  record(first, resolve(second));
} else if (first && second && !extra.length && action === 'compare') {
  compare(readJson(first), readJson(second));
} else {
  console.error('Usage: node results.mjs record <session> <output.json> | compare <before.json> <after.json>');
  process.exitCode = 1;
}
