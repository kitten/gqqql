// @ref LLP 0022#checker-versions
import { readFileSync } from 'node:fs';
import { check, compile } from 'tla-ts';
import { check as checkArtifact } from 'tla-ts-artifacts';
import { expect, test } from 'vitest';
import { compileSource } from '../model-artifacts.mjs';
import mutants from '../../packages/validation/tla/budget-cutoff.mutants.mjs';

async function compare(fileName, source) {
  const artifact = compileSource(fileName, source);
  const program = await compile({
    fileName,
    source: source.replace(
      /\/\*\* @terminating \*\/\s*export const finished = \(\) =>\s*([^;]+);/,
      'export const finished = () => { if ($1) process.exit(); };',
    ),
  });
  const model = { source: artifact.tla, config: artifact.config, workers: 1 };
  const original = await checkArtifact(model);
  const unchanged = await check(model);
  const candidate = await check({ ...program, workers: 1, maxStoredValues: 1_500_000 });
  return { artifact, program, original, unchanged, candidate };
}

test('translating termination changes artifact layout even when a model and control agree', async () => {
  const fileName = 'budget-cutoff.ts';
  const source = readFileSync(new URL('../../packages/validation/tla/' + fileName, import.meta.url), 'utf8');
  await expect(compile({ fileName, source })).rejects.toThrow('Remove @terminating');
  const { artifact, program, original, unchanged, candidate } = await compare(fileName, source);
  expect(artifact.module).toBe('BudgetCutoff.tla');
  expect(artifact.tla).toContain('finished /\\ UNCHANGED vars');
  expect(artifact.config).toContain('INVARIANTS boundedExpansion boundedComparisons boundedErrors');
  expect(program.name).toBe('Program');
  expect(program.loadModule('ProgramCode')).toContain('Next ==');
  expect(program.config).toContain('ALIAS ModelAlias');
  expect(program.config).toContain('CHECK_DEADLOCK FALSE');
  for (const result of [original, unchanged, candidate]) {
    expect(result.status).toBe('success');
    expect(result.queuedStates).toBe(0);
    expect(result.distinctStates).toBeGreaterThan(0);
  }
  const fault = mutants[0];
  const control = await compare(fileName, source.replace(fault.find, fault.replace));
  for (const result of [control.original, control.unchanged, control.candidate]) {
    expect(result.status).toBe('invariant-violation');
    expect(result.violation.name).toBe(fault.property);
  }
}, 30_000);

test('equal separately allocated sequences distinguish the two translations', async () => {
  const source = `
const expected = () => [1];
let values: number[] = [];
export const advance = () => {
  if (values.length > 0) return;
  values.push(1);
};
/** @terminating */
export const finished = () => values.length === 1;
export const same = () => values.length === 0 || values === expected();
`;
  const { original, unchanged, candidate } = await compare('sequence.ts', source);
  for (const result of [original, unchanged]) {
    expect(result.status).toBe('success');
    expect(result.distinctStates).toBe(2);
  }
  expect(candidate.status).toBe('invariant-violation');
  expect(candidate.violation.name).toBe('same');
}, 30_000);
