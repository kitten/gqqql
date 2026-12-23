// @ref LLP 0004#mutation-gaps
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'vitest';
import { checkReport, groups, summarize } from '../gaps/report.mjs';
import { findings } from '../bounds/discover.mjs';
import { guideOptions, root } from '../bounds/workspace.mjs';
import { gapOptions, mutationBatches } from '../gaps/run.mjs';
import { callIds, discoveryIds, sampleIds, sources } from '../gaps/select.mjs';

test('the call selector uses oracle ownership and the installed mutation IDs', async () => {
  const file = 'packages/runtime/src/batching.ts';
  assert.ok(sources.includes(file));
  const ids = await callIds([file]);
  assert.ok(ids.length > 0);
  assert.equal(new Set(ids).size, ids.length);
  for (const id of ids) assert.ok(id.startsWith(file + ':M'));
});

test('discovery samples every owned file reproducibly, even without a diff', async () => {
  const ids = await discoveryIds(12345);
  assert.deepEqual(
    ids.map(id => id.split(':')[0]),
    sources,
  );
  const sample = sources.slice(0, 3);
  const first = ids.slice(0, sample.length);
  assert.deepEqual(await discoveryIds(12345, sample), first);
  assert.notDeepEqual(await discoveryIds(12346, sample), first);
});

test('bounded surveys preserve every selected mutation and the fixed per-source shuffle', async () => {
  const files = ['packages/runtime/src/batching.ts', 'packages/runtime/src/runner.ts'];
  const ids = await sampleIds(files, 16);
  assert.equal(new Set(ids).size, 32);
  assert.deepEqual(await sampleIds(files, 2), [...ids.slice(0, 2), ...ids.slice(16, 18)]);
  for (const file of files) assert.equal(ids.filter(id => id.startsWith(file + ':')).length, 16);
  assert.deepEqual(mutationBatches(ids), [ids]);
  const batches = mutationBatches(ids, true);
  assert.deepEqual(
    batches.map(batch => batch.length),
    [15, 15, 2],
  );
  assert.deepEqual(batches.flat(), ids);
  assert.deepEqual(mutationBatches(batches[0]), [batches[0]]);
  assert.throws(() => mutationBatches([]), /No matching mutations/);
});

test('each calibration fault targets one location in an owned source', () => {
  const controls = JSON.parse(
    readFileSync(new URL('../gaps/controls/bounds.json', import.meta.url), 'utf8'),
  );
  assert.ok(controls.length);
  assert.equal(new Set(controls.map(c => c.id)).size, controls.length);
  for (const { id, source, find, replace } of controls) {
    assert.ok(sources.includes(source), id);
    assert.notEqual(find, replace, id);
    assert.equal(readFileSync(join(root, source), 'utf8').split(find).length, 2, id);
  }
});

function row(original, outcome = 'survived', source = 'a.ts') {
  return {
    original,
    outcome,
    source,
    function: 'f',
    operator: 'delete-call',
    id: source + ':M1',
    line: 2,
  };
}

test('summarize replayable gaps separately from successful controls and work limits', () => {
  const text = findings([
    { ...row('f()', 'killed'), laws: ['assertions'] },
    { ...row('g()', 'killed', 'b.ts'), laws: ['bounded work'] },
    { ...row('h()', 'survived', 'c.ts'), class: 'branch-never-taken' },
    row('i()', 'unreached', 'd.ts'),
  ]);
  assert.match(text, /--individual/);
  assert.match(text, /assertion .*pnpm bounds gaps --only a.ts:M1/);
  const replay = findings([row('f()')], -118);
  assert.match(replay, /pnpm bounds gaps --only a.ts:M1 --seed=-118/);
  const guided = findings([row('f()')], -118, join(root, '.scratch/bounds/fuzz/exploration.json'));
  assert.match(
    guided,
    /pnpm bounds gaps --only a.ts:M1 --guide \.scratch\/bounds\/fuzz\/exploration\.json/,
  );
  assert.match(text, /other kill .*b.ts:M1/);
  assert.match(text, /branch-never-taken .*c.ts:M1/);
  assert.match(text, /unreached .*d.ts:M1/);
});

test('rank missed calls across files, retaining caught siblings and separating crashes', () => {
  const results = [
    row('read!();'),
    row('read()', 'unreached', 'b.ts'),
    { ...row('read()', 'killed'), laws: ['assertions'] },
    { ...row('(read)()', 'killed', 'c.ts'), laws: ['bounded work'] },
    row('read()', 'crashed', 'd.ts'),
    row('read()', 'timeout', 'e.ts'),
    row('read()', 'setup-error', 'f.ts'),
    row('a.stop()'),
    row('b.stop()'),
    row('b.stop()'),
    row('table[key]()'),
    row('this.#call()'),
    row('finish()', 'killed'),
  ];
  const [first, second, ...rest] = groups(results);
  assert.deepEqual(first, {
    name: 'read()',
    files: 2,
    gaps: results.slice(0, 2),
    unreached: 1,
    survived: 1,
    killed: 2,
    assertions: 1,
    other: 3,
  });
  assert.equal(second.name, 'b.stop()');
  assert.deepEqual(
    rest.map(r => r.name),
    ['a.stop()', 'delete-call in a.ts#f', 'this.#call()'],
  );
  const text = summarize({ run: { inputs: 'test' }, results });
  assert.match(
    text,
    /No detected mutations[\s\S]*stop\(\)[\s\S]*Detected and missed siblings[\s\S]*read\(\)/,
  );
  assert.match(text, /b.ts:M1.*unreached/);
});

test('reject unusable baselines, missing selections and controls killed only by work limits', () => {
  const report = {
    provisional: false,
    baseline: [{ passed: 1, failed: 0, skipped: 0 }],
    excluded: [],
    nondeterministic: [],
    typecheck: { diagnostics: [] },
    results: [{ id: 'a', outcome: 'killed', laws: ['assertions'] }],
  };
  checkReport(report, ['a'], ['a']);
  const mixed = { ...report, results: [...report.results, { id: 'b', outcome: 'survived' }] };
  checkReport(mixed, ['a', 'b'], ['a']);
  assert.throws(() => checkReport(mixed, ['a', 'b'], ['b']), /Controls.*b/);
  for (const changes of [
    { provisional: true },
    { baseline: [] },
    { baseline: [{ passed: 1, failed: 1 }] },
    { baseline: [{ passed: 1, skipped: 1 }] },
    { excluded: ['a'] },
    { nondeterministic: ['a'] },
    { typecheck: { diagnostics: ['problem'] } },
    { results: [] },
  ])
    assert.throws(() => checkReport({ ...report, ...changes }));
  assert.throws(() => checkReport(report, ['a', 'b']), /Incomplete/);
  for (const outcome of ['killed', 'crashed', 'survived', 'unreached']) {
    const run = { ...report, results: [{ id: 'a', outcome, laws: ['bounded work'] }] };
    checkReport(run, ['a']);
    assert.throws(() => checkReport(run, ['a'], ['a']), /Controls/);
  }
});

test('validate mutation scope before creating a report or starting Vitest', () => {
  const source = 'packages/runtime/src/batching.ts';
  const id = source + ':M56';
  assert.deepEqual(gapOptions(['--only', id]).ids, [id]);
  assert.deepEqual(gapOptions(['--source', source, '--sample', '2']).files, [source]);
  assert.ok(gapOptions(['--list']).list);
  assert.ok(gapOptions(['--individual', '--only', id]).individual);
  assert.equal(gapOptions(['--only', id, '--seed=-118']).seed, -118);
  assert.equal(gapOptions(['--controls', '--seed', '0']).seed, 0);
  for (const args of [
    ['--list', '--controls'],
    ['--controls', '--source', source],
    ['--list', '--seed', '2'],
    ['--seed', '2147483648'],
    ['--sample', '0'],
    ['--sample', '1', '--only', id],
    ['--only', 'bad'],
    ['--source', 'missing.ts'],
    ['--source', source + ',' + source],
    ['--source', 'packages/runtime/src/runner.ts', '--only', id],
  ])
    assert.throws(() => gapOptions(args));
});

test('group calls by receiver and preserve the exact assertion history for inspection', () => {
  const results = [
    row('reader?.next!()'),
    row('other.next()'),
    {
      ...row('reader?.next()', 'killed'),
      laws: ['assertions'],
      by: ['bounds-read > seed -7 input 31'],
    },
    {
      ...row('other.next()', 'killed'),
      laws: ['bounded work'],
      by: ['bounds-read > seed 99 input 0'],
    },
  ];
  const report = summarize({ run: { inputs: 'test' }, results });
  assert.match(report, /reader\?\.next\(\)/);
  assert.match(report, /other\.next\(\)/);
  assert.match(report, /pnpm bounds trace bounds-read 31 --seed=-7/);
  assert.doesNotMatch(report, /--seed=99/);
});

test('grouped reports trace the failing member rather than the first member', () => {
  const results = [
    {
      ...row('reader()', 'killed'),
      by: ['bounds-read > group from seed 20604 input 0'],
      laws: ['assertions: bounds-read > seed -7 input 13'],
    },
  ];
  const report = summarize({ run: { inputs: 'test' }, results });
  assert.match(report, /1 of 1 detected by bounds assertions/);
  assert.match(report, /groups of inputs/);
  assert.match(summarize({ run: { inputs: 'test' }, results }, 'individual'), /one test per input/);
  assert.match(summarize({ run: { inputs: 'test' }, results }, 'calibration'), /recorded witness/);
  assert.match(report, /pnpm bounds trace bounds-read 13 --seed=-7/);
  assert.doesNotMatch(report, /--seed=20604/);
  results[0].laws = ['assertions: missing witness'];
  assert.match(summarize({ run: { inputs: 'test' }, results }), /0 of 1 detected/);
});

test('guide options validate exploration reports and seed agreement', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bounds-guide-'));
  try {
    const file = join(dir, 'exploration.json');
    writeFileSync(file, JSON.stringify({ seed: 20604, guided: true, properties: [{ name: 'p' }] }));
    assert.deepEqual(guideOptions(file), { guide: file, seed: 20604 });
    assert.deepEqual(guideOptions(file, '20604'), { guide: file, seed: 20604 });
    assert.throws(() => guideOptions(file, '60207'), /seed mismatch/);
    writeFileSync(file, JSON.stringify({ seed: 20604, properties: [] }));
    assert.throws(() => guideOptions(file), /Invalid exploration report/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
