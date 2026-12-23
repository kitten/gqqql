// @ref LLP 0004#branch-coverage
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { test } from 'vitest';
import { compareBranches, ownership, packageCoverage } from '../bounds/coverage.mjs';

function report(hits, line = 7) {
  return {
    [import.meta.filename]: {
      branchMap: {
        0: { type: 'if', loc: { start: { line, column: 3 } }, locations: [{}, {}] },
        1: { type: 'if', loc: { start: { line, column: 9 } }, locations: [{}, {}] },
      },
      b: { 0: hits.slice(0, 2), 1: hits.slice(2) },
    },
  };
}

test('coverage distinguishes outcomes of separate decisions on one line', () => {
  const rows = compareBranches(report([0, 2, 0, 7]), report([0, 0, 3, 1]));
  assert.deepEqual(
    rows.map(r => [r.line, r.column, r.slot, r.group]),
    [
      [7, 4, 0, 'neither'],
      [7, 4, 1, 'bounds'],
      [7, 10, 0, 'other'],
      [7, 10, 1, 'both'],
    ],
  );
});

test('reject incomplete coverage and incompatible source maps', () => {
  const source = report([1, 0, 0, 0]);
  assert.throws(() => compareBranches({}, {}), /No production files/);
  assert.throws(() => compareBranches(source, {}), /file sets differ/);
  assert.throws(() => compareBranches(source, report([1, 0, 0, 0], 8)), /Branch maps differ/);
  assert.throws(() => compareBranches(source, report([1, 0, 0])));
});

test('ownership includes uninstrumented files and rejects targets missing from coverage', () => {
  const files = ownership(['used.ts', 'other.ts'], ['used.ts']);
  assert.equal(files.get('used.ts').owned, true);
  assert.equal(files.get('other.ts').owned, false);
  assert.throws(() => ownership(['used.ts'], ['gone.ts']), /Missing owned files.*gone.ts/);
});

test('package coverage distinguishes imports, calls, constants and type-only modules', () => {
  const prefix = fileURLToPath(new URL('../../packages/fixture/src/', import.meta.url));
  const files = ['calls', 'constants', 'import', 'types'].map(name => prefix + name + '.ts');
  const report = {
    [files[0]]: { s: { 0: 2 }, f: { 0: 2, 1: 0 }, b: { 0: [2, 0] } },
    [files[1]]: { s: { 0: 1 }, f: {}, b: {} },
    [files[2]]: { s: { 0: 1 }, f: { 0: 0 }, b: {} },
    [files[3]]: { s: {}, f: {}, b: {} },
  };
  assert.deepEqual(packageCoverage(report, files), {
    packages: [
      { name: 'fixture', files: [2, 3], functions: [1, 3], statements: [3, 3], branches: [1, 2] },
    ],
    missing: ['packages/fixture/src/import.ts'],
  });
  assert.throws(() => packageCoverage(report, [...files, 'new.ts']), /Incomplete production/);
});
