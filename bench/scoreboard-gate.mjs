import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { commonFixtures } from './scoreboard-fixtures.mjs';

const [destination] = process.argv.slice(2);
assert(destination && process.argv.length === 3, 'Usage: pnpm --filter ./bench run parity <report.json>');
const output = resolve(destination);
const root = fileURLToPath(new URL('../', import.meta.url));
const engines = ['shim', 'stock'];
const directory = mkdtempSync(join(tmpdir(), 'gqqql-score-'));
process.on('exit', () => rmSync(directory, { recursive: true, force: true }));
// NOTE(@kitten): Move only between siblings so pnpm’s relative links stay valid.
const httpWorkspace = join(directory, 'http');
const labels = new Map([
  ['hello', 'Hello'], ['wide', 'Wide'], ['variables', 'Wide with variables'],
  ['flat50000', 'Flat 50,000 defaults'], ['flat50000-callbacks', 'Flat 50,000 callbacks'],
  ['deep-tree', 'Tree in list 24×512'], ['custom-scalars', 'Custom scalar 10,000'], ['nested-defer', 'Nested defer'],
]);
for (const engine of engines) {
  console.error('Prepare workspace ' + engine);
  const workspace = join(directory, engine);
  execFileSync('pnpm', [
    '--filter', './bench', 'run', 'compat', engine === 'shim' ? 'shim' : 'baseline',
    '--prepare-mercurius', '--destination', workspace,
  ], { cwd: root, stdio: 'inherit' });
}

function runInHttpWorkspace(engine, input) {
  const workspace = join(directory, engine);
  renameSync(workspace, httpWorkspace);
  try {
    return JSON.parse(execFileSync(process.execPath, input, {
      cwd: httpWorkspace, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'],
    }));
  } finally {
    renameSync(httpWorkspace, workspace);
  }
}

function run(boundary, engine, fixture, temperature) {
  if (boundary === 'direct') {
    return JSON.parse(execFileSync(process.execPath, ['bench/scoreboard-direct.mjs', fixture, engine, temperature], {
      cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'],
    }));
  }
  return runInHttpWorkspace(engine, ['bench/scoreboard-http.mjs', 'measure', engine, fixture, temperature]);
}

function stats(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return { median: sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2,
    min: sorted[0], max: sorted.at(-1) };
}

const rows = [];
const failures = [];
const revision = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
const report = { revision, node: process.version, rows, failures };
mkdirSync(dirname(output), { recursive: true });
function save() { writeFileSync(output, JSON.stringify(report, null, 2) + '\n'); }
for (const boundary of ['direct', 'http']) {
  let allAudits;
  if (boundary === 'http') {
    const specs = commonFixtures
      .filter(fixture => fixture !== 'nested-defer')
      .flatMap(fixture => ['hot', 'cold'].map(temperature => `${fixture}:${temperature}`));
    allAudits = Object.fromEntries(engines.map(engine => {
      console.error('http / audit / ' + engine);
      return [engine, runInHttpWorkspace(engine, ['bench/scoreboard-http.mjs', 'check-all', engine, ...specs])];
    }));
  }
  for (const fixture of commonFixtures) {
    if (boundary === 'http' && fixture === 'nested-defer') continue;
    for (const temperature of ['hot', 'cold']) {
      console.error([boundary, fixture, temperature].join(' / '));
      const key = `${fixture}/${temperature}`;
      const audits = boundary === 'http'
        ? Object.fromEntries(engines.map(engine => [engine, allAudits[engine][key]]))
        : undefined;
      if (audits) {
        for (const engine of engines) assert(audits[engine], `Missing audit for ${engine} ${key}`);
      }
      const pairs = [];
      for (const order of [engines, [...engines].reverse()]) {
        pairs.push(Object.fromEntries(order.map(engine => [engine, run(boundary, engine, fixture, temperature)])));
      }
      const payloads = [...pairs.flatMap(pair => engines.map(engine => pair[engine])), ...Object.values(audits ?? {})];
      assert.equal(new Set(payloads.map(row => row.sha256)).size, 1);
      if (boundary === 'http') {
        for (const pair of pairs) for (const engine of engines) {
          const { generatedTexts, requests } = pair[engine];
          assert(temperature === 'cold' ? generatedTexts > requests : generatedTexts === 1);
        }
      }
      const rates = payload => boundary === 'direct' ? payload.samples.map(sample => sample.hz) : [payload.ops];
      const shim = stats(pairs.flatMap(pair => rates(pair.shim)));
      const stock = stats(pairs.flatMap(pair => rates(pair.stock)));
      const ratio = shim.median / stock.median;
      const pairedRatios = pairs.map(pair => stats(rates(pair.shim)).median / stats(rates(pair.stock)).median);
      const row = {
        boundary, fixture, workload: labels.get(fixture), temperature, stock, shim, ratio, pairedRatios,
        rangesOverlap: shim.min <= stock.max && stock.min <= shim.max,
        ...(boundary === 'http' && {
          stockP99Us: stats(pairs.map(pair => pair.stock.p99Us)),
          shimP99Us: stats(pairs.map(pair => pair.shim.p99Us)),
        }),
        pairs, audits,
      };
      rows.push(row);
      if (ratio < 1 || pairedRatios.some(pair => pair < 1)) failures.push({ boundary, fixture, temperature, ratio, pairedRatios });
      save();
    }
  }
}
if (failures.length) {
  for (const failure of failures) console.error(JSON.stringify(failure));
  process.exitCode = 1;
}
