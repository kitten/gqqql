// @ref LLP 0004#mutation-gaps
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { declarationsOf } from '@tanstack/oracles/declarations';
import fc from 'fast-check';
import ts from 'typescript';
import { root } from '../bounds/workspace.mjs';

const suites = readdirSync(import.meta.dirname).filter(file => file.endsWith('.test.mjs'));
export const sources = [
  ...new Set(
    suites.flatMap(file => {
      const path = join(import.meta.dirname, file);
      const { entries, problem } = declarationsOf(path, readFileSync(path, 'utf8'), ts);
      if (problem || !entries.length)
        throw new Error(problem ?? 'Missing source ownership in ' + file);
      return entries.map(entry => entry.split('#')[0]);
    }),
  ),
].sort();

const pkg = import.meta.resolve('@tanstack/oracles/package.json');

async function select(files, choose) {
  // NOTE(@kitten): The pinned CLI has no operator filter. Check its returned IDs before reporting.
  const { instrument } = await import(new URL('./oracle-gaps/schemata.mjs', pkg).href);
  return files.flatMap((source, index) => {
    const path = join(root, source);
    const { mutants } = instrument(ts, path, readFileSync(path, 'utf8'), source);
    return choose(mutants, index);
  });
}

export function callIds(files) {
  return select(files, mutants => mutants.filter(m => m.operator === 'delete-call').map(m => m.id));
}

export async function sampleIds(files, sample) {
  // NOTE(@kitten): The fixed shuffle spans sources. Select once before splitting the run.
  const { keyAndSelect } = await import(new URL('./oracle-gaps/report.mjs', pkg).href);
  const mutants = await select(files, rows => rows);
  return keyAndSelect(mutants, { sources: files, sample }).map(m => m.id);
}

export function discoveryIds(seed, files = sources) {
  // NOTE(@kitten): oracle-gaps --sample uses its own fixed shuffle, independent of --seed.
  return select(files, (mutants, index) =>
    fc.sample(fc.constantFrom(...mutants), { seed: (seed + index) | 0, numRuns: 1 }).map(m => m.id),
  );
}
