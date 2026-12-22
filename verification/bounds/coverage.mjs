// @ref LLP 0004#branch-coverage
import assert from 'node:assert/strict';
import { randomInt } from 'node:crypto';
import { globSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { sources } from '../gaps/select.mjs';
import { parseSeed } from '../harness/replay.mjs';
import { defaultSeed, reportDirectory, root, vitest } from './workspace.mjs';

export function compareBranches(bounds, other) {
  const files = Object.keys(bounds).sort();
  assert.ok(files.length, 'No production files in coverage report');
  assert.deepEqual(files, Object.keys(other).sort(), 'Coverage file sets differ');
  const rows = [];
  for (const file of files) {
    const a = bounds[file];
    const b = other[file];
    assert.deepEqual(a.branchMap, b.branchMap, 'Branch maps differ for ' + file);
    for (const [id, branch] of Object.entries(a.branchMap)) {
      const { line, column } = branch.loc.start;
      assert.equal(a.b[id].length, branch.locations.length);
      assert.equal(b.b[id].length, branch.locations.length);
      for (const [slot, hits] of a.b[id].entries()) {
        const coveredElsewhere = b.b[id][slot] > 0;
        let group = coveredElsewhere ? 'other' : 'neither';
        if (hits > 0) group = coveredElsewhere ? 'both' : 'bounds';
        rows.push({
          file: relative(root, file),
          line,
          column: column + 1,
          type: branch.type,
          slot,
          group,
        });
      }
    }
  }
  return rows;
}

export function productionFiles() {
  return globSync('packages/*/src/**/*.ts', { cwd: root })
    .filter(path => !path.endsWith('.d.ts') && !path.includes('/__tests__/'))
    .map(path => join(root, path))
    .sort();
}

export function packageCoverage(report, files = productionFiles()) {
  assert.deepEqual(Object.keys(report).sort(), files, 'Incomplete production file inventory');
  const packages = new Map();
  const missing = [];
  for (const path of files) {
    const file = relative(root, path);
    const name = file.split('/')[1];
    const { s, f, b } = report[path];
    const functions = Object.values(f);
    const statements = Object.values(s);
    const branches = Object.values(b).flat();
    if (!statements.length && !functions.length && !branches.length) continue;
    if (!packages.has(name)) {
      packages.set(name, {
        name,
        files: [0, 0],
        functions: [0, 0],
        statements: [0, 0],
        branches: [0, 0],
      });
    }
    const totals = packages.get(name);
    // NOTE(@kitten): Loading module constants cannot prove a function was called.
    const reached = (functions.length ? functions : statements).some(hits => hits > 0);
    if (!reached) missing.push(file);
    for (const [key, hits] of Object.entries({
      files: [Number(reached)],
      functions,
      statements,
      branches,
    })) {
      totals[key][0] += hits.filter(n => n > 0).length;
      totals[key][1] += hits.length;
    }
  }
  assert.ok(packages.size, 'No executable sources');
  return { packages: [...packages.values()], missing };
}

export function coverageArgs(directory) {
  return ['--coverage', '--coverage.reporter=json', '--coverage.reportsDirectory=' + directory];
}

export function reportPackages(directory, report) {
  const result = packageCoverage(report);
  writeFileSync(join(directory, 'packages.json'), JSON.stringify(result, null, 2) + '\n');
  const lines = [
    '### Generated test coverage',
    '',
    '| Package | Files reached | Functions | Statements | Branch outcomes |',
    '| --- | ---: | ---: | ---: | ---: |',
  ];
  for (const { name, files, functions, statements, branches } of result.packages) {
    const counts = [files, functions, statements, branches].map(pair => pair.join('/'));
    lines.push('| ' + [name, ...counts].join(' | ') + ' |');
  }
  if (result.missing.length)
    lines.push('', 'Unreached files', '', ...result.missing.map(file => '- `' + file + '`'));
  return lines.join('\n');
}

function measure(out, name, args, env) {
  const directory = join(out, name);
  vitest(['run', ...coverageArgs(directory), ...args], env);
  return JSON.parse(readFileSync(join(directory, 'coverage-final.json'), 'utf8'));
}

export function ownership(files, targets) {
  const owned = new Set(targets);
  const rows = new Map();
  for (const file of files) {
    rows.set(file, { file, owned: owned.delete(file), neither: 0, other: 0, bounds: 0, both: 0 });
  }
  assert.equal(owned.size, 0, 'Missing owned files in branch inventory: ' + [...owned].join(', '));
  return rows;
}

export function runCoverage(
  examples,
  requested = process.env.GQQQL_FUZZ_SEED ?? String(defaultSeed),
  uniform = false,
  feedback = false,
) {
  if (process.env.GQQQL_FUZZ_REPLAY)
    throw new Error('Unset GQQQL_FUZZ_REPLAY to cover the entire bounds suite');
  const out = reportDirectory('coverage');
  const seed = requested === 'random' ? randomInt(2 ** 31) : parseSeed(requested);
  const mode = uniform ? ' (uniform)' : feedback ? ' (feedback)' : ' (guided)';
  console.log('Bounds coverage seed ' + seed + mode);
  writeFileSync(
    join(out, 'run.json'),
    JSON.stringify({
      seed,
      examples: Boolean(examples),
      uniform: Boolean(uniform),
      feedback: Boolean(feedback),
    }) + '\n',
  );
  const guide = join(out, 'exploration.json');
  let bounds;
  if (feedback) {
    vitest(['run', '--project', 'bounds'], {
      GQQQL_FUZZ_SEED: String(seed),
      GQQQL_FUZZ_REPLAY: '',
      GQQQL_EXPLORATION: guide,
      GQQQL_REPLAY_GUIDE: '',
      GQQQL_SAMPLING: 'guided',
      GQQQL_V8_FEEDBACK: '1',
    });
    bounds = measure(out, 'bounds', ['--project', 'bounds'], {
      GQQQL_FUZZ_SEED: String(seed),
      GQQQL_FUZZ_REPLAY: '',
      GQQQL_EXPLORATION: '',
      GQQQL_REPLAY_GUIDE: guide,
      GQQQL_V8_FEEDBACK: '',
    });
  } else {
    bounds = measure(out, 'bounds', ['--project', 'bounds'], {
      GQQQL_FUZZ_SEED: String(seed),
      GQQQL_FUZZ_REPLAY: '',
      GQQQL_EXPLORATION: guide,
      GQQQL_REPLAY_GUIDE: '',
      GQQQL_SAMPLING: uniform ? 'uniform' : 'guided',
      GQQQL_V8_FEEDBACK: '',
    });
  }
  console.log(reportPackages(out, bounds));
  const other = measure(
    out,
    'other',
    ['--project', '!bounds', '--exclude', 'verification/__tests__/bounds-history.test.mjs'],
    examples ? { GQQQL_SPEC_EXAMPLES: '1' } : {},
  );
  const rows = compareBranches(bounds, other);
  const details = ['group\tfile\tline\tcolumn\ttype\tslot'];
  const counts = ownership(
    Object.keys(bounds)
      .sort()
      .map(path => relative(root, path)),
    sources,
  );
  for (const { group, file, line, column, type, slot } of rows) {
    counts.get(file)[group]++;
    details.push([group, file, line, column, type, slot].join('\t'));
  }
  const totals = [...counts.values()].sort((a, b) => b.neither - a.neither || b.other - a.other);
  writeFileSync(join(out, 'branches.tsv'), details.join('\n') + '\n');
  writeFileSync(join(out, 'files.json'), JSON.stringify(totals, null, 2) + '\n');
  console.table(totals.slice(0, 10));
  for (const group of ['neither', 'other', 'bounds', 'both'])
    console.log(
      group,
      totals.reduce((sum, row) => sum + row[group], 0),
    );
  console.log('Branch comparison in ' + out);
}
