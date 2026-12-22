// @ref LLP 0004#branch-coverage
import assert from 'node:assert/strict';
import { randomInt } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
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

function measure(out, name, args, env) {
  const directory = join(out, name);
  vitest(
    [
      'run',
      '--coverage',
      '--coverage.reporter=json',
      '--coverage.reportsDirectory=' + directory,
      ...args,
    ],
    env,
  );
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

export function runCoverage(examples, requested = process.env.GQQQL_FUZZ_SEED ?? String(defaultSeed)) {
  if (process.env.GQQQL_FUZZ_REPLAY)
    throw new Error('Unset GQQQL_FUZZ_REPLAY to cover the entire bounds suite');
  const out = reportDirectory('coverage');
  const seed = requested === 'random' ? randomInt(2 ** 31) : parseSeed(requested);
  console.log('Bounds coverage seed ' + seed);
  writeFileSync(join(out, 'run.json'), JSON.stringify({ seed, examples: Boolean(examples) }) + '\n');
  const bounds = measure(out, 'bounds', ['--project', 'bounds'], { GQQQL_FUZZ_SEED: String(seed) });
  const other = measure(
    out,
    'other',
    ['--project', '!bounds', '--exclude', 'verification/__tests__/bounds-history.test.mjs'],
    examples ? { GQQQL_SPEC_EXAMPLES: '1' } : {},
  );
  const rows = compareBranches(bounds, other);
  const details = ['group\tfile\tline\tcolumn\ttype\tslot'];
  const counts = ownership(Object.keys(bounds).sort().map(path => relative(root, path)), sources);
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
