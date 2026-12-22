// @ref LLP 0004#automated-discovery
import { randomInt } from 'node:crypto';
import { appendFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { assertionKill, describe, surveyNote } from '../gaps/report.mjs';
import { survey } from '../gaps/run.mjs';
import { discoveryIds } from '../gaps/select.mjs';
import { checkCoverage } from '../harness/graphs.mjs';
import { coverageArgs, reportPackages } from './coverage.mjs';
import { models } from './models.mjs';
import { defaultSeed, oracleConfig, reportDirectory, vitest } from './workspace.mjs';

function publish(text) {
  console.log(text);
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, text + '\n\n');
}

export function findings(results, seed) {
  const lines = [
    '### Sampled mutations',
    '',
    describe({ results }),
    '',
    surveyNote('grouped'),
    '',
    'Unreached sites were skipped by the selected Oracles histories. Check survivors for missing assertions.',
    '',
    '| Result | Operator | Line | Replay |',
    '| --- | --- | ---: | --- |',
  ];
  for (const row of results) {
    const verdict =
      row.outcome === 'killed'
        ? assertionKill(row)
          ? 'assertion'
          : 'other kill'
        : (row.class ?? row.outcome);
    const replay =
      '`pnpm bounds gaps --only ' + row.id + (seed === undefined ? '' : ' --seed=' + seed) + '`';
    lines.push('| ' + [verdict, row.operator, row.line, replay].join(' | ') + ' |');
  }
  return lines.join('\n');
}

export async function runModels(seed = defaultSeed, { all = false } = {}) {
  const directory = reportDirectory('models');
  const report = join(directory, 'coverage.json');
  const args = all ? coverageArgs(join(directory, 'bounds')) : ['-t', 'model '];
  vitest(['run', '--project', 'bounds', ...args], {
    GQQQL_FUZZ_SEED: String(seed),
    GQQQL_FUZZ_REPLAY: '',
    GQQQL_MODEL_REPORT: report,
  });
  if (all) {
    const v8 = JSON.parse(readFileSync(join(directory, 'bounds/coverage-final.json'), 'utf8'));
    publish(reportPackages(directory, v8));
  }
  const results = JSON.parse(readFileSync(report, 'utf8'));
  const lines = ['### Model paths exercised by passing API tests', ''];
  for (const name of Object.keys(models)) {
    if (!results[name]) throw new Error('Missing ' + name + ' report in ' + report);
    const { paths, states, totalStates, edges, totalEdges, eligible, pairs, eligiblePairs } =
      results[name];
    lines.push(
      `- ${name} covered ${paths} paths, ${states}/${totalStates} states, ` +
        `${edges}/${totalEdges} transitions (${eligible} projected) and ` +
        `${pairs}/${eligiblePairs} eligible transition pairs.`,
    );
    checkCoverage(name, results[name]);
  }
  publish(lines.join('\n'));
  console.log('Model coverage in ' + report);
  const { checkPrograms } = await import('./programs.mjs');
  await checkPrograms();
  publish('Batch option and concurrent stream cleanup checks passed, including both controls.');
}

export async function discover(seed = randomInt(2 ** 31)) {
  if (process.env.GQQQL_BOUNDS_SELECTION)
    throw new Error('Unset GQQQL_BOUNDS_SELECTION to check all histories');
  publish('## Bounds discovery\n\nReproduce with `pnpm bounds discover --seed=' + seed + '`.');
  try {
    await runModels(seed, { all: true });
  } catch (error) {
    publish(
      'Replay properties with `pnpm bounds --seed=' +
        seed +
        '` or model checks with `pnpm bounds models --seed=' +
        seed +
        '`.',
    );
    throw error;
  }
  vitest(['run', '--config', oracleConfig], {
    GQQQL_ORACLE_SEED: String(seed),
    GQQQL_MUTATION_MODE: '',
  });
  await survey({ controls: true });
  publish('The seeded properties, Oracles histories and calibration controls passed.');
  const report = await survey({ ids: await discoveryIds(seed), seed });
  publish(findings(report.results, seed));
}
