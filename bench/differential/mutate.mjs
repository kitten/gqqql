// @ref LLP 0004#differential-mutation-coverage
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deliveryProtocolMutants, mutants, surfaceMutants } from './mutants.mjs';

const [revision = 'HEAD', ...flags] = process.argv.slice(2);
assert.ok(flags.length <= 1 && flags.every(flag =>
  ['--original', '--surfaces', '--delivery-protocol', '--delivery-protocol-before'].includes(flag)),
  'usage: node mutate.mjs [revision] [--original|--surfaces|--delivery-protocol|--delivery-protocol-before]');
const original = flags.includes('--original');
const surfacesOnly = flags.includes('--surfaces');
const deliveryProtocolBefore = flags.includes('--delivery-protocol-before');
const deliveryProtocolOnly = deliveryProtocolBefore || flags.includes('--delivery-protocol');
const mutations = original ? mutants : surfacesOnly ? surfaceMutants :
  deliveryProtocolOnly ? deliveryProtocolMutants : [...mutants, ...surfaceMutants, ...deliveryProtocolMutants];
const previousSuites = ['corpus', 'input', 'introspection', 'profiles', 'sdl', 'subscription'];
const suites = original ? ['bench/differential/corpus.test.ts'] : deliveryProtocolBefore
  ? previousSuites.map(suite => 'bench/differential/' + suite + '.test.ts')
  : surfacesOnly || deliveryProtocolOnly
    ? [...new Set(mutations.map(mutant => 'bench/differential/' + mutant.suite))]
    : ['bench/differential/'];
const root = fileURLToPath(new URL('../../', import.meta.url));
const directory = mkdtempSync(join(tmpdir(), 'gqqql-differential-mutants-'));
const checkout = join(directory, 'checkout');
const output = join(directory, 'vitest.json');
const reporter = fileURLToPath(new URL('./mutation-reporter.mjs', import.meta.url));
const env = { ...process.env, GQQQL_MUTATION_REPORT: output };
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
    '--reporter', reporter, '--reporter=default',
    ...suites,
  ]);
  let json;
  try {
    json = JSON.parse(readFileSync(output, 'utf8'));
  } catch (cause) {
    throw new Error('Missing or invalid Vitest report\n' + result.text, { cause });
  }
  const { tests, suiteErrors } = json;
  assert.equal(suiteErrors.length, 0, result.text);
  assert.ok(tests.length > 0, 'No differential tests ran');
  const names = tests.map(test => test.suite + '/' + test.test).sort();
  expectedTests ??= names;
  assert.deepEqual(names, expectedTests, 'The same tests must load in every arm');
  if (result.status === 0) {
    assert.ok(tests.every(test => test.state === 'passed'),
      'The successful run must pass every differential test');
    return [];
  }
  assert.equal(result.status, 1, result.text);
  const failed = tests.filter(test => test.state === 'failed');
  assert.ok(failed.length && tests.every(test => test.state === 'passed' || test.state === 'failed' && test.assertion),
    'Expected a differential assertion failure, not a load error or crash\n' + result.text);
  return failed.map(({ suite, test, seed }) => ({ suite, test, seed }));
}

let added = false;
try {
  checked('git', ['worktree', 'add', '--detach', checkout, '--', revision], root);
  added = true;
  checked('pnpm', ['install', '--frozen-lockfile']);
  assert.deepEqual(test(), [], 'Unmutated corpus must pass');
  const report = [];
  for (const mutant of mutations) {
    let target = mutant;
    let file = join(checkout, target.file);
    let source = readFileSync(file, 'utf8');
    if (target.previous && !source.includes(target.find)) {
      target = target.previous;
      file = join(checkout, target.file);
      source = readFileSync(file, 'utf8');
    }
    assert.equal(source.split(target.find).length, 2, `${mutant.id} must match exactly once`);
    try {
      writeFileSync(file, source.replace(target.find, () => target.replace));
      checked('pnpm', ['run', 'check']);
      const failures = test();
      const caught = failures.some(failure => deliveryProtocolBefore || !mutant.suite || failure.suite === mutant.suite);
      report.push({ id: mutant.id, status: caught ? 'caught' : 'survived', failures });
    } finally {
      writeFileSync(file, source);
    }
  }
  assert.equal(checked('git', ['status', '--porcelain']), '', 'Scratch checkout was restored');
  assert.deepEqual(test(), [], 'Restored corpus must pass');
  console.log(JSON.stringify({
    revision: checked('git', ['rev-parse', 'HEAD']), original, surfacesOnly, deliveryProtocolOnly, deliveryProtocolBefore,
    mutants: report,
  }, null, 2));
  if (!original && !deliveryProtocolBefore && report.some(row => row.status === 'survived')) process.exitCode = 1;
} finally {
  if (added) checked('git', ['worktree', 'remove', checkout], root);
  rmSync(directory, { recursive: true, force: true });
}
