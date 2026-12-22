// @ref LLP 0021#generate-the-domain
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { test } from 'vitest';
import { candidates, explore, plannedIndices } from '../harness/explore.mjs';
import { oracleCases } from '../harness/oracles.mjs';
import { checkProperty, factors, histories } from '../harness/property.mjs';
import { createV8Feedback } from '../harness/v8-feedback.mjs';

test('guided exploration covers more combinations, pairs, triples and rare outcomes than uniform', async () => {
  const space = factors({
    mode: ['common0', 'common1', 'common2', 'common3', 'rareA', 'rareB'],
    channel: ['x', 'y', 'z', 'w'],
    fault: ['none', 'soft', 'hard'],
    flag: [false, true],
  });
  const spec = {
    name: 'skewed outcomes',
    states: ['common', 'rare-soft', 'rare-hard', 'rare-flag'],
    ...space,
    draws: 36,
    predicate({ mode, channel, fault, flag }, observe) {
      if (mode === 'rareA' || mode === 'rareB') {
        if (fault === 'hard') observe('rare-hard', channel);
        else if (fault === 'soft') observe('rare-soft', channel);
        else if (flag) observe('rare-flag', channel);
        else observe('common', channel);
      } else {
        observe('common', channel);
      }
    },
    outcome: ({ mode, channel }, events) =>
      events[0].checkpoint === 'common' ? 'common' : mode + ':' + channel,
  };

  const guided = await explore(spec, 20604, true);
  const uniform = await explore(spec, 20604, false);
  assert.equal(guided.failure, undefined);
  assert.equal(uniform.failure, undefined);
  assert.ok(guided.report.tuples > uniform.report.tuples);
  assert.ok(guided.report.pairs > uniform.report.pairs);
  assert.ok(guided.report.triples > uniform.report.triples);
  assert.ok(guided.report.traces > uniform.report.traces);
  assert.equal(guided.report.selected.length, spec.draws);
  // NOTE(@kitten): Reserve every fourth draw for the ordinary fast-check lane.
  for (let slot = 0; slot < spec.draws; slot += 4) {
    assert.equal(Number(guided.report.selected[slot].path), spec.examples.length + slot);
  }
});

test('guided draws run once when passing and shrink and replay cleanly when failing', async () => {
  const seen = [];
  const base = {
    name: 'guided shrink',
    states: ['check'],
    examples: [{ a: 0, b: 0, c: false }],
    arbitrary: fc.record({
      a: fc.integer({ min: 0, max: 5 }),
      b: fc.integer({ min: 0, max: 5 }),
      c: fc.boolean(),
    }),
    axes: input => input,
    draws: 24,
    predicate(input, observe) {
      seen.push(input);
      observe('check', input.a);
    },
  };
  const pass = await explore(base, 20604, true);
  assert.equal(pass.failure, undefined);
  assert.equal(seen.length, base.examples.length + base.draws);

  const failing = {
    ...base,
    predicate({ a, b, c }, observe) {
      observe('check', a);
      assert.ok(!(a >= 2 && b >= 2 && c));
    },
  };
  const fail = await explore(failing, 20604, true);
  assert.ok(fail.failure);
  assert.equal(fail.failure.error.code, 'ERR_ASSERTION');
  const { witness } = fail.failure;
  assert.deepEqual(JSON.parse(witness.input), { a: 2, b: 2, c: true });
  const replayed = await checkProperty(failing, witness.seed, witness);
  assert.deepEqual(replayed.witness, witness);
  seen.length = 0;
  assert.equal(await checkProperty(base, witness.seed, witness), undefined);
  assert.equal(seen.length, 1);
});

test('planned indices validate slots and integrate with Oracles histories and traces', async () => {
  const spec = {
    id: 'bounds-guided-oracle',
    name: 'guided oracle',
    states: ['hit'],
    ...factors({
      left: ['a', 'b', 'c'],
      right: [1, 2, 3, 4],
    }),
    draws: 12,
    predicate({ left, right }, observe) {
      observe('hit', left + right);
    },
  };
  const seed = 99991;
  const { report } = await explore(spec, seed, true);
  const indices = plannedIndices(spec, report.selected);
  assert.equal(indices.length, spec.draws);

  const [entry] = oracleCases([spec], {
    seeds: [20604, 60207],
    extraSeed: seed,
    exploration: { seed, guided: true, properties: [report] },
  });
  const guidedPaths = new Set(report.selected.map(row => row.path));
  assert.ok(
    entry.histories.enumerated.some(row => row.seed === seed && guidedPaths.has(row.path)),
  );

  // NOTE(@kitten): Tracing a guided lane beyond examples.length + draws resolves from the candidate pool.
  const deepIndex = Number(
    report.selected.find(row => Number(row.path) >= spec.examples.length + spec.draws)?.path,
  );
  assert.ok(Number.isSafeInteger(deepIndex));
  const [traced] = oracleCases([spec], {
    seeds: [20604],
    selected: { name: spec.name, index: deepIndex, seed },
  });
  assert.equal(traced.histories.enumerated.length, 1);
  assert.equal(traced.histories.enumerated[0].path, String(deepIndex));

  assert.deepEqual(histories(spec, seed, undefined, []), []);
  assert.throws(() => plannedIndices(spec, report.selected.slice(1)), /Incomplete exploration/);
  assert.throws(
    () =>
      plannedIndices(spec, [
        { path: String(spec.examples.length + spec.draws * candidates), input: '{}' },
        ...report.selected.slice(1),
      ]),
    /Invalid draw index/,
  );
  assert.throws(
    () =>
      oracleCases([spec], {
        seeds: [20604],
        extraSeed: seed + 1,
        exploration: { seed, guided: true, properties: [report] },
      }),
    /Exploration seed mismatch/,
  );
  assert.throws(
    () =>
      oracleCases([spec], {
        seeds: [20604],
        extraSeed: seed,
        exploration: { seed, guided: true, properties: [report, report] },
      }),
    /Unknown or duplicate exploration property/,
  );
});

test('factors covers every discrete axis value in minimal mandatory examples', () => {
  const space = factors({
    a: ['x', 'y'],
    b: [1, 2, 3, 4],
    c: [true, false],
  });
  assert.equal(space.examples.length, 4);
  assert.deepEqual(new Set(space.examples.map(e => e.a)), new Set(['x', 'y']));
  assert.deepEqual(new Set(space.examples.map(e => e.b)), new Set([1, 2, 3, 4]));
  assert.deepEqual(new Set(space.examples.map(e => e.c)), new Set([true, false]));
  assert.deepEqual(space.axes(space.examples[0]), space.examples[0]);
  assert.ok(fc.sample(space.arbitrary, { seed: 20604, numRuns: 10 }).length === 10);
});

test('coverage feedback records V8 range deltas and credits discovering axes', async () => {
  const space = factors({
    lane: ['boring0', 'boring1', 'boring2', 'hot'],
    step: [0, 1, 2, 3],
    flag: [false, true],
  });
  let total = 0;
  const seen = new Set();
  const feedback = {
    reset() {
      total = 0;
      seen.clear();
    },
    delta() {
      return { added: 0, total };
    },
  };
  let lastKey;
  const spec = {
    name: 'feedback steering',
    states: ['hit'],
    ...space,
    draws: 20,
    predicate({ lane, step, flag }, observe) {
      observe('hit', true);
      lastKey = lane === 'hot' ? `${step}:${flag}` : 'common';
    },
  };
  feedback.delta = () => {
    const added = seen.has(lastKey) ? 0 : 4;
    seen.add(lastKey);
    total += added;
    return { added, total };
  };
  const guided = await explore(spec, 20604, true, undefined, feedback);
  assert.equal(guided.failure, undefined);
  assert.ok(guided.report.ranges >= 16);

  const live = await createV8Feedback({ include: url => url.includes('guided-exploration') });
  try {
    function branchA() {
      return 'yes';
    }
    function branchB() {
      return 'no';
    }
    await live.reset();
    assert.equal(branchA(), 'yes');
    const first = await live.delta();
    assert.equal(branchA(), 'yes');
    const repeat = await live.delta();
    assert.equal(branchB(), 'no');
    const second = await live.delta();
    assert.ok(first.added > 0);
    assert.equal(repeat.added, 0);
    assert.ok(second.added > 0);
  } finally {
    await live.close();
  }
});
