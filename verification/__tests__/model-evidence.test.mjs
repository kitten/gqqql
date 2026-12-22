// @ref LLP 0022#model-runner
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import { assertMutantConfig, assertPass } from '../model-evidence.mjs';

const completed = 'Model checking completed. No error has been found.';
const summary = '1,250 states generated, 1,000 distinct states found, 0 states left on queue.';
const start = 'Checking temporal properties for the complete state space with 1000 total distinct states';
const finish = 'Finished checking temporal properties in 00s';

function check(lines, properties = [], module = 'Example.tla', status = 0) {
  return assertPass({ status, output: lines.join('\n') }, 'example', module, properties);
}

test('requires final search totals even when the checker claims success', () => {
  expect(check([completed, summary])).toBe('1,000');
  expect(() => check([completed, summary], [], 'Example.tla', 1)).toThrow('failed model checking');
  expect(() => check([summary])).toThrow('failed model checking');
  expect(() => check(['Error: Invariant X is violated.', completed, summary])).toThrow('failed model checking');
  for (const totals of [
    '',
    'Progress(1): ' + summary,
    summary.replace('1,000', '0'),
    summary.replace('0 states left', '3 states left'),
  ]) {
    expect(() => check([completed, totals])).toThrow('nonempty completed state search');
  }
});

test('requires temporal completion after the final full-space check, including branched checks', () => {
  for (const prefix of [[], [start], [finish], [start, finish, start]]) {
    expect(() => check([...prefix, completed, summary], ['Eventually'])).toThrow('temporal checks');
  }
  for (const line of [start, start.replace('Checking', 'Checking 6 branches of')]) {
    expect(check([line, finish, completed, summary], ['Eventually'])).toBe('1,000');
  }
});

test('only the named action properties can pass without a temporal report', () => {
  const output = [completed, summary];
  const actions = ['PreservesPublishedData'];
  expect(check(output, actions, 'Incremental.tla')).toBe('1,000');
  expect(check(output, ['effectsInDocumentOrder', 'nothingBeginsAfterDataNulled'], 'Mutation.tla')).toBe('1,000');
  expect(() => check(output, actions)).toThrow('temporal checks');
  expect(() => check(output, [...actions, 'EventuallyFinishes'], 'Incremental.tla')).toThrow('temporal checks');
});

test('mutating a source must preserve its generated module and configuration', () => {
  const source = { module: 'Base.tla', config: 'INVARIANT Ordered\nPROPERTY Done\n' };
  expect(() => assertMutantConfig(source, { ...source, tla: 'changed' }, 'fault')).not.toThrow();
  for (const changed of [
    { module: 'Other.tla' },
    { config: source.config.replace('Ordered', 'Different') },
    { config: source.config.replace('PROPERTY', 'INVARIANT') },
    { config: 'INVARIANT Ordered\n' },
  ]) {
    expect(() => assertMutantConfig(source, { ...source, ...changed }, 'fault')).toThrow('fault: mutation changed');
  }
});

test('a filtered model run reports its scope and rejects a checker that skips exploration', () => {
  const runner = fileURLToPath(new URL('../specs.mjs', import.meta.url));
  const checker = `"${process.execPath}" -e "console.log('${completed}')" --`;
  const result = spawnSync(process.execPath, [runner, 'StreamBatch'], {
    encoding: 'utf8',
    env: { ...process.env, TLA_CHECKER: checker },
  });
  expect(result.status).toBe(1);
  expect(result.stdout).toContain('Partial model check (filter: StreamBatch)');
  expect(result.stderr).toContain('StreamBatch.tla (nonNull): missing a nonempty completed state search');
});

test('a breadth checker override is scoped to the bridge and identifies a stalled fixture', () => {
  const runner = fileURLToPath(new URL('../specs.mjs', import.meta.url));
  const checker = label => `"${process.execPath}" -e "console.log('${label}')" --`;
  for (const [filter, fixture, expected] of [
    ['BreadthConformance', 'abstract', 'bridge checker'],
    ['StreamBatch', 'nonNull', 'regular checker'],
  ]) {
    const result = spawnSync(process.execPath, [runner, filter], {
      encoding: 'utf8',
      env: {
        ...process.env,
        TLA_CHECKER: checker('regular checker'),
        TLA_BREADTH_CHECKER: checker('bridge checker'),
        TLA_PROGRESS: '1',
      },
    });
    expect(result.status).toBe(1);
    expect(result.stdout).toContain(`Checking ${filter}.tla (${fixture})`);
    expect(result.stdout).toMatch(/checker exit 0 in \d+ ms/);
    expect(result.stderr).toContain(expected);
  }
});
