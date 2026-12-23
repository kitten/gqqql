// @ref LLP 0004#typescript-inputs
import assert from 'node:assert/strict';
import fc from 'fast-check';
import ts from 'typescript';
import { test } from 'vitest';
import { checkInputUsage, fresh, typeInputs } from '../harness/inputs.mjs';
import { checkHistory, checkProperty, histories, properties } from '../harness/property.mjs';

function derive(source, options, exactOptionalPropertyTypes = false) {
  const settings = { noLib: true, strict: true, exactOptionalPropertyTypes };
  const file = ts.createSourceFile(
    'example.ts',
    'type Input = ' + source,
    ts.ScriptTarget.Latest,
    true,
  );
  const host = ts.createCompilerHost(settings);
  host.getSourceFile = name => (name === file.fileName ? file : undefined);
  const program = ts.createProgram([file.fileName], settings, host);
  const type = program.getTypeChecker().getTypeAtLocation(file.statements[0]);
  return typeInputs(program, type, options);
}

test('presence, nullability and optional write types remain independent', () => {
  for (const exact of [false, true]) {
    const inputs = derive('{ x?: null | 1; y?: undefined; z: boolean }', {}, exact);
    const actual = inputs.examples.map(([item]) => item);
    const expected = [];
    for (const x of [{}, ...(exact ? [] : [{ x: undefined }]), { x: null }, { x: 1 }])
      for (const y of [{}, { y: undefined }])
        for (const z of [true, false]) expected.push({ ...x, ...y, z });
    assert.equal(inputs.stats.full, true);
    assert.deepEqual(new Set(actual), new Set(expected));
  }
});

test('pairwise coverage keeps nested union arms correlated and covers each legal pair', () => {
  const source = `{
    inner?: { tag: 'left'; one: boolean } | { tag: 'right'; two: 1 | 2 | null };
    other: 1 | 2 | 3; flag: boolean; more?: boolean
  }`;
  const inputs = derive(source, { exhaustive: 4 });
  assert.equal(inputs.stats.full, false);
  assert.deepEqual(inputs.examples, derive(source, { exhaustive: 4 }).examples);
  assert.ok(inputs.examples.length < 7 * 3 * 2 * 4);
  const rows = inputs.examples.map(([row]) => row);
  const key = row =>
    !Object.hasOwn(row, 'inner')
      ? 'missing'
      : !row.inner
        ? 'undefined'
        : row.inner.tag === 'left'
          ? 'left' + row.inner.one
          : 'right' + row.inner.two;
  for (const inner of [
    'missing',
    'undefined',
    'lefttrue',
    'leftfalse',
    'right1',
    'right2',
    'rightnull',
  ])
    for (const other of [1, 2, 3])
      assert.ok(
        rows.some(row => key(row) === inner && row.other === other),
        inner + ' ' + other,
      );
  for (const [row] of [
    ...inputs.examples,
    ...fc.sample(inputs.arbitrary, { seed: 207, numRuns: 50 }),
  ]) {
    if (!row.inner) continue;
    assert.equal('one' in row.inner, row.inner.tag === 'left');
    assert.equal('two' in row.inner, row.inner.tag === 'right');
  }
  const partial = inputs.examples.filter(([row]) => key(row) !== 'rightnull' || row.other !== 2);
  assert.throws(() => inputs.verify(partial), /Missing input boundary/);
});

test('unsupported types and work limits cannot silently shrink the domain', () => {
  assert.throws(() => derive('{ value: string }'), /Supply samples.*value/);
  assert.throws(() => derive('{ next?: Input }'), /Supply samples.*next/);
  assert.throws(() => derive('{ a: boolean; b: boolean }', { maxPairs: 2 }), /maxPairs/);
});

test('typed properties reject skipped inputs and recreate opaque values at the call', async () => {
  const inputs = derive('{ signal?: symbol }', {
    samples: path =>
      path === '$.signal' ? [fresh('signal', () => new AbortController().signal)] : undefined,
  });
  const { checks, property } = properties();
  const signals = new Set();
  property({
    name: 'application',
    inputs,
    predicate(_, observe, invoke) {
      invoke(options => {
        if (options.signal) {
          assert.ok(options.signal instanceof AbortSignal);
          signals.add(options.signal);
        }
      });
    },
  });
  property({ name: 'ignored', inputs, predicate() {} });
  const [good, bad] = checks;
  assert.throws(() => checkInputUsage({ unused: inputs }, []), /Unused input domain/);
  checkInputUsage({ used: inputs }, [good]);
  assert.equal(await checkProperty(good, 20604), undefined);
  assert.ok(signals.size > 1);
  const failure = await checkProperty(bad, 20604);
  assert.match(failure.error.message, /did not consume/);
  const partial = { ...good, examples: good.examples.slice(1) };
  await assert.rejects(checkProperty(partial, 20604), /lost mandatory inputs/);
  assert.throws(() => histories(partial, 20604), /lost mandatory inputs/);
});

test('a mandatory input shrinks with the same missing key, then replays exactly', async () => {
  const inputs = derive('{ signal?: 1; count: 0 | 1 | 2 }');
  const { checks, property } = properties();
  property({
    name: 'missing signal',
    inputs,
    predicate(_, observe, invoke) {
      invoke(value => {
        observe('read', value.count);
        assert.ok(Object.hasOwn(value, 'signal') || value.count === 0);
      });
    },
  });
  const [spec] = checks;
  const history = histories(spec, 20604).find(
    h => h.input.includes('"count":2') && !h.input.includes('signal'),
  );
  const original = await checkHistory(spec, history, () => {});
  assert.equal(original.witness.input, history.input);
  const sorted = { ...spec, examples: spec.examples.toReversed() };
  const { witness } = await checkProperty(sorted, 20604);
  assert.match(witness.path, /:/);
  assert.deepEqual(JSON.parse(witness.input).args, [{ count: 1 }]);
  assert.deepEqual((await checkProperty(sorted, 20604, witness)).witness, witness);
});

test('records with many optional fields are bounded without enumerating their product', () => {
  const names = Array.from({ length: 24 }, (_, i) => 'field' + i);
  const inputs = derive('{' + names.map(name => name + '?: boolean').join(';') + '}');
  assert.ok(inputs.examples.length < 200);
  const value = (record, key) => (Object.hasOwn(record, key) ? String(record[key]) : 'missing');
  for (const [i, left] of names.entries()) {
    for (const right of names.slice(i + 1)) {
      const pairs = inputs.examples.map(([row]) => value(row, left) + ',' + value(row, right));
      assert.equal(new Set(pairs).size, 16, left + ', ' + right);
    }
  }
});

test('inactive nested choices cannot stand in for an untested exhaustive combination', () => {
  const inputs = derive('{ nested?: { x: boolean }; a: boolean; b: boolean }');
  assert.equal(inputs.stats.full, true);
  const keep = inputs.examples.filter(([row]) => 'nested' in row || !row.a || !row.b);
  assert.equal(keep.length, inputs.examples.length - 1);
  // NOTE(@kitten): Draws also choose x when nested is absent. Both choices omit the same field.
  const duplicates = fc
    .sample(inputs.arbitrary, { seed: 20604, numRuns: 128 })
    .filter(([row]) => !('nested' in row) && !row.a && !row.b);
  assert.ok(duplicates.length > 1);
  for (const duplicate of duplicates)
    assert.throws(() => inputs.verify([...keep, duplicate]), /Missing exhaustive input/);
  inputs.verify([...inputs.examples, ...duplicates]);
});

test('different fixtures at the same field need distinguishable replay labels', () => {
  const samples = () => [fresh('same', () => 1), fresh('same', () => 2)];
  assert.throws(
    () => derive('{ x: number }', { samples: path => (path === '$.x' ? samples() : undefined) }),
    /Duplicate.*\$\.x/,
  );
});
