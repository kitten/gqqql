// @ref LLP 0004#differential-mutation-coverage
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mutants } from './mutants.mjs';

const [revision = 'HEAD', ...flags] = process.argv.slice(2);
assert.ok(flags.every(flag => flag === '--original'), 'usage: node mutate.mjs [revision] [--original]');
const original = flags.includes('--original');
const root = fileURLToPath(new URL('../../', import.meta.url));
const directory = mkdtempSync(join(tmpdir(), 'gqqql-differential-mutants-'));
const checkout = join(directory, 'checkout');
const output = join(directory, 'vitest.json');
const env = { ...process.env };
delete env.GQQQL_DIFF_SEED;
delete env.GQQQL_DIFF_CASES;

function run(command, args, cwd = checkout) {
  const result = spawnSync(command, args, { cwd, env, encoding: 'utf8', timeout: 180_000, maxBuffer: 8 * 1024 * 1024 });
  if (result.error) throw result.error;
  if (result.signal) throw new Error(`${command} interrupted by ${result.signal}`);
  return { status: result.status, text: result.stdout + result.stderr };
}

function checked(command, args, cwd) {
  const result = run(command, args, cwd);
  assert.equal(result.status, 0, result.text);
  return result.text.trim();
}

let expectedTests;
function test() {
  rmSync(output, { force: true });
  const result = run('pnpm', [
    'exec', 'vitest', 'run', '--project', 'bench', '--maxWorkers=1',
    '--reporter=default', '--reporter=json', '--outputFile.json', output,
    original ? 'bench/differential/corpus.test.ts' : 'bench/differential/',
  ]);
  let json;
  try {
    json = JSON.parse(readFileSync(output, 'utf8'));
  } catch (cause) {
    throw new Error('Missing or invalid Vitest report\n' + result.text, { cause });
  }
  const tests = json.testResults.flatMap(file => file.assertionResults);
  assert.ok(tests.length > 0, 'No differential tests ran');
  const names = tests.map(test => test.fullName).sort();
  expectedTests ??= names;
  assert.deepEqual(names, expectedTests, 'The same tests must load in every arm');
  if (result.status === 0) {
    assert.ok(json.success && tests.every(test => test.status === 'passed'),
      'The successful run must pass every differential test');
    return [];
  }
  assert.equal(result.status, 1, result.text);
  const failed = tests.filter(test => test.status === 'failed');
  const assertions = result.text.match(/^(?:Caused by: )?AssertionError:/gm) ?? [];
  assert.ok(failed.length && assertions.length >= failed.length,
    'Expected a differential assertion failure, not a load error or crash\n' + result.text);
  return failed.map(test => {
    const seed = (test.fullName + '\n' + test.failureMessages.join('\n')).match(/\bseed (\d+)/i);
    return { test: test.fullName, ...(seed && { seed: Number(seed[1]) }) };
  });
}

let added = false;
try {
  checked('git', ['worktree', 'add', '--detach', checkout, '--', revision], root);
  added = true;
  checked('pnpm', ['install', '--frozen-lockfile']);
  assert.deepEqual(test(), [], 'Unmutated corpus must pass');
  const report = [];
  for (const mutant of mutants) {
    const file = join(checkout, mutant.file);
    const source = readFileSync(file, 'utf8');
    assert.equal(source.split(mutant.find).length, 2, `${mutant.id} must match exactly once`);
    try {
      writeFileSync(file, source.replace(mutant.find, () => mutant.replace));
      checked('pnpm', ['run', 'check']);
      const failures = test();
      report.push({ id: mutant.id, status: failures.length ? 'caught' : 'survived', failures });
    } finally {
      writeFileSync(file, source);
    }
  }
  assert.equal(checked('git', ['status', '--porcelain']), '', 'Scratch checkout was restored');
  assert.deepEqual(test(), [], 'Restored corpus must pass');
  console.log(JSON.stringify({ revision: checked('git', ['rev-parse', 'HEAD']), original, mutants: report }, null, 2));
  if (!original && report.some(row => row.status === 'survived')) process.exitCode = 1;
} finally {
  if (added) checked('git', ['worktree', 'remove', checkout], root);
  rmSync(directory, { recursive: true, force: true });
}
