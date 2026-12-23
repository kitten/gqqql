// @ref LLP 0004#automated-discovery
import { randomInt } from 'node:crypto';
import { appendFileSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { assertionKill, describe, surveyNote } from '../gaps/report.mjs';
import { survey } from '../gaps/run.mjs';
import { discoveryIds } from '../gaps/select.mjs';
import { checkCoverage } from '../harness/graphs.mjs';
import { coverageArgs, reportPackages } from './coverage.mjs';
import { models } from './models.mjs';
import { defaultSeed, oracleConfig, reportDirectory, root, vitest } from './workspace.mjs';

function publish(text) {
  console.log(text);
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, text + '\n\n');
}

export function findings(results, seed, guide) {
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
    const options = guide ? ' --guide ' + relative(root, guide) : seed === undefined ? '' : ' --seed=' + seed;
    const replay = '`pnpm bounds gaps --only ' + row.id + options + '`';
    lines.push('| ' + [verdict, row.operator, row.line, replay].join(' | ') + ' |');
  }
  return lines.join('\n');
}

export function fuzz(
  seed = randomInt(2 ** 31),
  {
    pattern = [],
    uniform = false,
    coverage = false,
    feedback = false,
    directory = reportDirectory('fuzz'),
    report,
  } = {},
) {
  const guide = join(directory, 'exploration.json');
  const args = coverage ? coverageArgs(join(directory, 'bounds')) : [];
  console.log(
    'Repeat with pnpm bounds fuzz --seed=' +
      seed +
      (uniform ? ' --uniform' : '') +
      (feedback ? ' --feedback' : '') +
      (coverage ? ' --coverage' : ''),
  );
  if (feedback && coverage) {
    // NOTE(@kitten): Separate V8 feedback from Vitest coverage to avoid conflicting inspector sessions.
    vitest(['run', '--project', 'bounds', ...pattern], {
      GQQQL_FUZZ_SEED: String(seed),
      GQQQL_FUZZ_REPLAY: '',
      GQQQL_MODEL_REPORT: report ?? '',
      GQQQL_EXPLORATION: guide,
      GQQQL_REPLAY_GUIDE: '',
      GQQQL_SAMPLING: 'guided',
      GQQQL_V8_FEEDBACK: '1',
    });
    vitest(['run', '--project', 'bounds', ...pattern, ...args], {
      GQQQL_FUZZ_SEED: String(seed),
      GQQQL_FUZZ_REPLAY: '',
      GQQQL_MODEL_REPORT: '',
      GQQQL_EXPLORATION: '',
      GQQQL_REPLAY_GUIDE: guide,
      GQQQL_SAMPLING: '',
      GQQQL_V8_FEEDBACK: '',
    });
  } else {
    vitest(['run', '--project', 'bounds', ...pattern, ...args], {
      GQQQL_FUZZ_SEED: String(seed),
      GQQQL_FUZZ_REPLAY: '',
      GQQQL_MODEL_REPORT: report ?? '',
      GQQQL_EXPLORATION: guide,
      GQQQL_REPLAY_GUIDE: '',
      GQQQL_SAMPLING: uniform ? 'uniform' : 'guided',
      GQQQL_V8_FEEDBACK: feedback ? '1' : '',
    });
  }
  const { properties } = JSON.parse(readFileSync(guide, 'utf8'));
  if (!pattern.length && !properties.length) throw new Error('Missing exploration results');
  const totals = key => properties.reduce((n, row) => n + (row[key] ?? 0), 0);
  const ranges = feedback ? ', ' + totals('ranges') + ' V8 ranges' : '';
  publish(
    properties.length +
      ' properties measured ' +
      totals('tuples') +
      ' distinct combinations, ' +
      totals('pairs') +
      ' input pairs, ' +
      totals('triples') +
      ' triples, ' +
      totals('traces') +
      ' outcome sequences' +
      ranges +
      '. Report in `' +
      relative(root, guide) +
      '`.',
  );
  if (coverage) {
    const v8 = JSON.parse(readFileSync(join(directory, 'bounds/coverage-final.json'), 'utf8'));
    publish(reportPackages(directory, v8));
  }
  return guide;
}

export async function runModels(seed = defaultSeed, { all = false } = {}) {
  const directory = reportDirectory('models');
  const report = join(directory, 'coverage.json');
  const guide = all ? fuzz(seed, { feedback: true, coverage: true, directory, report }) : undefined;
  if (!all)
    vitest(['run', '--project', 'bounds', '-t', 'model '], {
      GQQQL_FUZZ_SEED: String(seed),
      GQQQL_FUZZ_REPLAY: '',
      GQQQL_MODEL_REPORT: report,
      GQQQL_EXPLORATION: '',
      GQQQL_REPLAY_GUIDE: '',
      GQQQL_V8_FEEDBACK: '',
    });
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
  return guide;
}

export async function discover(seed = randomInt(2 ** 31)) {
  if (process.env.GQQQL_BOUNDS_SELECTION)
    throw new Error('Unset GQQQL_BOUNDS_SELECTION to check all histories');
  publish('## Bounds discovery\n\nReproduce with `pnpm bounds discover --seed=' + seed + '`.');
  let guide;
  try {
    guide = await runModels(seed, { all: true });
  } catch (error) {
    publish(
      'Replay properties with `pnpm bounds fuzz --seed=' +
        seed +
        '` or model checks with `pnpm bounds models --seed=' +
        seed +
        '`.',
    );
    throw error;
  }
  vitest(['run', '--config', oracleConfig], {
    GQQQL_ORACLE_SEED: String(seed),
    GQQQL_BOUNDS_GUIDE: guide,
    GQQQL_MUTATION_MODE: '',
  });
  await survey({ controls: true });
  publish('The seeded properties, Oracles histories and calibration controls passed.');
  const report = await survey({ ids: await discoveryIds(seed), seed, guide });
  publish(findings(report.results, seed, guide));
}
