// @ref LLP 0004#mutation-gaps
import { closeSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { oracleConfig, pnpm, reportDirectory, root } from '../bounds/workspace.mjs';
import { parseSeed } from '../harness/replay.mjs';
import { callIds, sampleIds, sources } from './select.mjs';
import { checkReport, describe, summarize } from './report.mjs';

const read = file => JSON.parse(readFileSync(file, 'utf8'));

function items(value, option) {
  const entries = value.split(',').map(entry => entry.trim());
  if (entries.includes('') || new Set(entries).size !== entries.length)
    throw new Error('Expected distinct, nonempty values for ' + option);
  return entries;
}

export function gapOptions(args) {
  const { values } = parseArgs({
    args,
    options: {
      list: { type: 'boolean' },
      individual: { type: 'boolean' },
      controls: { type: 'boolean' },
      source: { type: 'string' },
      sample: { type: 'string' },
      seed: { type: 'string' },
      only: { type: 'string' },
    },
  });
  const { list, controls, source, sample, only } = values;
  const seed = values.seed === undefined ? undefined : parseSeed(values.seed);
  if (list && Object.keys(values).length !== 1) throw new Error('Use --list on its own');
  if (controls && (source !== undefined || sample !== undefined || only !== undefined))
    throw new Error('Use --controls on its own or with --seed');
  if (sample !== undefined && only !== undefined)
    throw new Error('Choose either --sample or --only');
  if (sample !== undefined && (!/^[1-9]\d*$/.test(sample) || !Number.isSafeInteger(Number(sample))))
    throw new Error('Expected a positive whole number for --sample');
  const files = source === undefined ? sources : items(source, '--source');
  for (const file of files) {
    if (!sources.includes(file))
      throw new Error('Unknown source ' + file + '. Run pnpm bounds gaps --list.');
  }
  const ids = only === undefined ? undefined : items(only, '--only');
  for (const id of ids ?? []) {
    const match = /^(.+):M\d+$/.exec(id);
    if (!match || !files.includes(match[1]))
      throw new Error(
        'Expected a mutation ID from the selected sources, such as ' + files[0] + ':M1',
      );
  }
  return { list, controls, seed, individual: values.individual, files: source === undefined ? undefined : files, sample, ids };
}

export function runGaps(argv) {
  return survey(gapOptions(argv));
}

const controlsDirectory = join(import.meta.dirname, 'controls');

export function mutationBatches(ids, individual = false) {
  if (!ids.length)
    throw new Error('No matching mutations. Try --sample 6 to include other operators.');
  // NOTE(@kitten): Bound the instrumented histories and mutation reports held by each process.
  const batches = [];
  const size = individual ? 15 : 45;
  for (let i = 0; i < ids.length; i += size) batches.push(ids.slice(i, i + size));
  return batches;
}

export async function survey({ list, controls, files = sources, sample, ids, seed, individual }) {
  if (list) return console.log(sources.join('\n'));
  const targets = new Map();
  if (controls) {
    for (const fault of read(join(controlsDirectory, 'bounds.json'))) {
      const id = 'authored:' + fault.id;
      if (targets.has(id)) throw new Error('Duplicate calibration fault ' + id);
      targets.set(id, fault.source);
    }
    if (!targets.size) throw new Error('No calibration faults');
    ids = [...targets.keys()];
  } else {
    ids ??= sample ? await sampleIds(files, Number(sample)) : await callIds(files);
  }
  const batches = mutationBatches(ids, individual);
  const out = reportDirectory('gaps');
  const links = [];
  const results = [];
  for (const [index, batch] of batches.entries()) {
    const part = 'part-' + (index + 1);
    const dir = batches.length === 1 ? out : join(out, part);
    if (dir !== out) mkdirSync(dir);
    const selected = new Set(batch.map(id => targets.get(id) ?? id.split(':')[0]));
    const report = runBatch(dir, batch, [...selected], controls, seed, individual);
    if (batches.length === 1) return publish(out, report, seed);
    links.push('- [' + part + '](' + part + '/summary.md) ' + describe(report));
    results.push(...report.results);
  }
  writeFileSync(join(out, 'summary.md'), '# Mutation batches\n\n' + links.join('\n') + '\n');
  return publish(out, { results, run: { inputs: batches.length + ' checked batches' } }, seed);
}

function runBatch(out, ids, files, controls, seed, individual) {
  const args = [
    '--no-store',
    '--package',
    root,
    '--config',
    oracleConfig,
    '--contexts',
    // NOTE(@kitten): Each concurrent copy can retain a full instrumented history.
    String(Math.min(2, availableParallelism())),
    '--test-timeout',
    '15000',
    '--seed',
    '20604',
  ];
  args.push('--only', ids.join(','), '--source', files.join(','));
  if (controls) args.push('--mutants', controlsDirectory);
  const log = join(out, 'runner.log');
  console.log(
    'Running oracle-gaps for ' +
      ids.length +
      (ids.length === 1 ? ' mutation' : ' mutations') +
      '. Log in ' +
      log,
  );
  const fd = openSync(log, 'w');
  try {
    pnpm(['--filter', './verification', 'exec', 'oracle-gaps', ...args, '--out', out], {
      log: fd,
      env: { GQQQL_ORACLE_SEED: String(seed ?? ''), GQQQL_MUTATION_GROUPS: individual ? '0' : '1' },
    });
  } catch (cause) {
    console.error(readFileSync(log, 'utf8').slice(-4000));
    throw new Error('oracle-gaps failed. See ' + log, { cause });
  } finally {
    closeSync(fd);
  }
  const report = read(join(out, 'results.json'));
  checkReport(report, ids, controls ? ids : []);
  return report;
}

function publish(out, report, seed) {
  const path = join(out, 'groups.md');
  const note =
    seed === undefined
      ? ''
      : '\nAdditional property seed `' + seed + '`. Replay with `--seed=' + seed + '`.\n';
  writeFileSync(path, summarize(report) + note);
  console.log(describe(report));
  console.log('Full report in ' + path);
  return report;
}
