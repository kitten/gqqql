// @ref LLP 0004#mutation-gaps
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deserialize } from 'node:v8';
import { isDeepStrictEqual } from 'node:util';
import { Kind } from '@gqqql/ast';
import fc from 'fast-check';
import { test } from 'vitest';
import { checks, oracleSeeds } from '../bounds/cases.mjs';
import { prepareBounds } from '../bounds/domains.mjs';
import { bindBounds } from '../bounds/fixtures.mjs';
import { surveyInputs, withSurveyInputs } from '../bounds/prepare.mjs';
import {
  calibrationCases,
  calibrationChecks,
  checkCalibration,
  controls,
} from '../gaps/calibration.mjs';
import { oracleCases } from '../harness/oracles.mjs';
import { checkHistory, checkProperty, histories } from '../harness/property.mjs';

test('oracle histories match every example and draw of the ordinary property run', async () => {
  for (const spec of checks) {
    assert.ok(spec.states?.length, spec.name);
    for (const seed of oracleSeeds) {
      const actual = [];
      const predicate = input => {
        actual.push({ seed, path: String(actual.length), input: fc.stringify(input) });
      };
      assert.equal(await checkProperty({ ...spec, predicate }, seed), undefined);
      assert.deepEqual(histories(spec, seed), actual, spec.name);
    }
  }
});

test('a history reports the traced input while the ordinary run shrinks and replays', async () => {
  const spec = {
    name: 'shrink',
    arbitrary: fc.integer({ min: 0, max: 10000 }),
    examples: [0],
    draws: 8,
    predicate(n, observe) {
      observe('start', n);
      assert.ok(n < 5);
    },
  };
  const seed = 20604;
  const { witness } = await checkProperty(spec, seed);
  assert.equal(witness.input, '5');
  assert.match(witness.path, /^\d+:/);
  const index = Number(witness.path.split(':')[0]);
  const history = histories(spec, seed)[index];
  const trace = [];
  const failure = await checkHistory(spec, history, (...args) => trace.push(args));
  assert.deepEqual(trace, [['start', Number(history.input)]]);
  assert.notEqual(history.input, witness.input);
  assert.deepEqual(failure.witness, { name: spec.name, ...history });
  assert.deepEqual((await checkProperty(spec, seed, witness)).witness, witness);
  await assert.rejects(
    checkHistory(spec, { ...history, input: 'wrong' }, () => {}),
    /Replay input changed/,
  );
});

test('a blocked context records the listener between suspension and settlement', async () => {
  const spec = checks.find(check => check.name === 'context caller settled');
  const history = histories(spec, 20604).find(h => h.input.includes('stopImmediatePropagation'));
  const trace = [];
  const failure = await checkHistory(spec, history, (...args) => trace.push(args));
  assert.equal(failure, undefined);
  assert.deepEqual(trace, [
    ['pending', 'context'],
    ['stopImmediatePropagation', 'abort'],
    ['after abort', { settled: true }],
  ]);
});

test('shrinking keeps a crash distinct from an assertion failure', async () => {
  for (const crash of [true, false]) {
    const spec = {
      name: 'failure class',
      arbitrary: fc.integer({ min: 0, max: 8 }),
      examples: [8],
      draws: 0,
      predicate(n) {
        if ((n === 8) === crash) throw new TypeError('crash');
        assert.fail('assertion');
      },
    };
    const failure = await checkProperty(spec, 20604);
    assert.equal(failure.error instanceof TypeError, crash);
    assert.equal(failure.witness.input, '8');
  }
});

test('shrinking stays at the original failing checkpoint', async () => {
  const spec = {
    name: 'two checkpoints',
    arbitrary: fc.integer({ min: 0, max: 8 }),
    examples: [8],
    draws: 0,
    predicate(n, observe) {
      observe('delivery', n);
      assert.ok(n < 5);
      observe('cleanup', n);
      assert.fail('unrelated failure');
    },
  };
  const { witness } = await checkProperty(spec, 20604);
  assert.equal(witness.input, '5');
  assert.deepEqual((await checkProperty(spec, 20604, witness)).witness, witness);
});

test('every deadline listener runs with both omitted and supplied host inputs', () => {
  for (const phase of ['context', 'resolver']) {
    const spec = checks.find(check => check.name === phase + ' deadline settled');
    const listeners = Object.groupBy(spec.examples, row => row.sample.action);
    assert.ok(listeners.stopImmediatePropagation);
    for (const rows of Object.values(listeners)) {
      const hosts = rows.map(row => row.args);
      assert.ok(hosts.some(args => !args.length));
      assert.ok(hosts.some(args => args.length === 1 && args[0] === undefined));
      for (const signal of [{}, { signal: undefined }, { signal: { fixture: 'AbortSignal' } }]) {
        for (const metadata of [{}, { metadata: undefined }, { metadata: 'probe' }]) {
          assert.ok(hosts.some(([host]) => isDeepStrictEqual(host, { ...signal, ...metadata })));
        }
      }
    }
  }
});

test('Fetch options distinguish an omitted parameter from an explicit undefined', () => {
  const spec = checks.find(check => check.name === 'Fetch binding options');
  for (const batch of [false, true]) {
    const rows = spec.examples.filter(row => row.sample === batch);
    assert.ok(rows.some(({ args }) => args.length === 0));
    assert.ok(rows.some(({ args }) => args.length === 1 && args[0] === undefined));
    assert.ok(rows.some(({ args }) => args[0]?.http?.maxBodyBytes === 1));
  }
});

test('mandatory syntax examples exercise every public kind without random draws', async () => {
  const spec = checks.find(check => check.name === 'native syntax records');
  const reached = new Set();
  for (const input of spec.examples) {
    await spec.predicate(input, name => reached.add(name));
  }
  const expected = new Set([...Object.keys(Kind), 'round trip']);
  assert.deepEqual(new Set(spec.states), expected);
  assert.deepEqual(reached, expected);
});

test('discovery adds only new histories and preserves the original replay indices', async () => {
  const spec = {
    name: 'additional inputs',
    arbitrary: fc.integer({ min: 0, max: 64 }),
    examples: [0, 1],
    draws: 16,
    predicate() {},
  };
  const enumerate = extraSeed =>
    oracleCases([spec], { seeds: oracleSeeds, extraSeed })[0].histories.enumerated;
  const fixed = enumerate();
  const all = oracleSeeds.flatMap(seed => histories(spec, seed));
  assert.ok(fixed.length < all.length);
  assert.deepEqual(
    fixed,
    all.filter((row, i) => all.findIndex(h => h.input === row.input) === i),
  );
  assert.deepEqual(enumerate(oracleSeeds[0]), fixed);
  for (const seed of [0, -118]) {
    const combined = enumerate(seed);
    assert.deepEqual(combined.slice(0, fixed.length), fixed);
    const added = combined.slice(fixed.length);
    assert.ok(added.length);
    const known = new Set(fixed.map(history => history.input));
    const draws = histories(spec, seed);
    for (const history of added) {
      assert.deepEqual(history, draws[Number(history.path)]);
      assert.equal(known.has(history.input), false);
      known.add(history.input);
      assert.equal(await checkHistory(spec, history), undefined);
    }
    assert.ok(draws.every(history => known.has(history.input)));
  }
});

test('matching display strings alone do not discard distinct histories', () => {
  const regular = { value: 1 };
  class Record {
    value = 1;
  }
  const instance = new Record();
  const spec = {
    examples: [regular, instance, regular],
    arbitrary: fc.constant(regular),
    draws: 0,
  };
  assert.equal(fc.stringify(regular), fc.stringify(instance));
  const [entry] = oracleCases([spec], { seeds: oracleSeeds });
  assert.deepEqual(
    entry.histories.enumerated.map(row => row.path),
    ['0', '1'],
  );
});

test('mutation groups preserve history order and identify the first failing input', async () => {
  const seen = [];
  const spec = {
    id: 'bounds-group',
    name: 'group',
    examples: [1, 2, 3, 4],
    arbitrary: fc.constant(1),
    draws: 1,
    predicate(value, observe) {
      seen.push(value);
      observe('read', value);
      assert.notEqual(value, 2);
    },
  };
  const options = { seeds: oracleSeeds, extraSeed: -118, groupSize: 3 };
  const [grouped] = oracleCases([spec], options);
  const [single] = oracleCases([spec], { ...options, groupSize: 1 });
  const groups = grouped.histories.enumerated;
  assert.deepEqual(groups.flat(), single.histories.enumerated);
  assert.deepEqual(
    groups.map(group => group.length),
    [3, 1],
  );
  assert.match(grouped.label(groups[0]), /^group from /);
  const trace = [];
  await grouped.driver(groups[0], (checkpoint, value) => trace.push({ checkpoint, value }));
  assert.deepEqual(seen, [1, 2]);
  assert.deepEqual(trace[2].value, { seed: oracleSeeds[0], path: '1', value: 2 });
  assert.deepEqual(grouped.reached(groups[0], trace), ['read', 'read']);
  const verdict = grouped.check(groups[0], trace, true);
  assert.equal(verdict.checkpoint, 'assertions');
  assert.equal(verdict.law, 'assertions: bounds-group > seed 20604 input 1');
  const [selected] = oracleCases([spec], { ...options, selected: { name: spec.name, index: 1 } });
  assert.deepEqual(selected.histories.enumerated, [groups[0][1]]);
  assert.throws(() => oracleCases([spec], { ...options, groupSize: 0 }), /group size/);
});

test('calibration requires the recorded assertion on a current, individual input', () => {
  const all = oracleCases(checks, { seeds: oracleSeeds });
  const cases = calibrationCases(oracleCases(calibrationChecks(checks), { seeds: oracleSeeds }));
  assert.deepEqual(
    cases.map(c => c.histories),
    calibrationCases(all).map(c => c.histories),
  );
  const routes = cases.flatMap(spec =>
    spec.histories.enumerated.map(input => spec.id + ' > ' + spec.label(input)),
  );
  assert.deepEqual(routes.sort(), [...new Set([...controls.values()].map(c => c.witness))].sort());
  assert.throws(() => calibrationCases([]), /Missing calibration histories/);
  const [id, { witness }] = controls.entries().next().value;
  checkCalibration([{ id, by: [witness], laws: ['assertions'] }]);
  assert.throws(
    () => checkCalibration([{ id, by: ['unrelated'], laws: ['assertions'] }]),
    /must fail/,
  );
  assert.throws(
    () => checkCalibration([{ id, by: [witness], laws: ['bounded work'] }]),
    /must fail/,
  );
});

test('a passing shrink-path replay never evaluates a sibling or a changed input', async () => {
  const spec = {
    name: 'two flags',
    arbitrary: fc.tuple(fc.boolean(), fc.boolean()),
    examples: [[true, true]],
    draws: 0,
    predicate: ([, second]) => assert.equal(second, false),
  };
  const seed = 20604;
  const { witness } = await checkProperty(spec, seed);
  assert.equal(witness.path, '0:0');
  assert.deepEqual((await checkProperty(spec, seed, witness)).witness, witness);
  const seen = [];
  const clean = {
    ...spec,
    predicate(input) {
      seen.push(input);
    },
  };
  assert.equal(await checkProperty(clean, seed, witness), undefined);
  await assert.rejects(
    checkProperty(clean, seed, { ...witness, input: '[true,false]' }),
    /Replay input changed/,
  );
  await assert.rejects(
    checkProperty(clean, seed, { ...witness, path: '0:99' }),
    /Replay path has no input/,
  );
  assert.deepEqual(seen, [[false, true]]);
});

test('survey inputs preserve generated examples and plans and bind fresh worker fixtures', async () => {
  const original = await prepareBounds();
  const restored = deserialize(surveyInputs(original));
  const schema = {};
  const live = bindBounds(restored, schema);
  const source = bindBounds(original, {});
  assert.deepEqual(live.shapes, source.shapes);
  assert.deepEqual(live.batch, source.batch);
  for (const [name, domain] of Object.entries(live.inputs)) {
    assert.deepEqual(domain.examples, source.inputs[name].examples);
    domain.verify(domain.examples);
    for (const seed of oracleSeeds) {
      const draws = arbitrary => fc.sample(arbitrary, { seed, numRuns: 64 });
      assert.deepEqual(draws(domain.arbitrary), draws(source.inputs[name].arbitrary));
    }
  }
  for (const [name, model] of Object.entries(source.schedules)) {
    assert.deepEqual(live.schedules[name], { name, plans: model.plans });
    assert.ok(model.edges.length);
  }
  const { host, policy } = live.inputs;
  const signalled = host.examples.find(([options]) => options?.signal);
  const [a] = host.arguments(signalled);
  const [b] = host.arguments(signalled);
  assert.ok(a.signal instanceof AbortSignal);
  assert.notEqual(a.signal, b.signal);
  const configured = policy.examples.find(([options]) => options?.plainResolvers);
  const [first] = policy.arguments(configured);
  const [second] = policy.arguments(configured);
  assert.equal(first.schema, schema);
  assert.notEqual(first.plainResolvers, second.plainResolvers);
  assert.throws(first.plainResolvers['Query.one'], /resolver detail/);
});

test('a failed survey cannot leave prepared input data for another run', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bounds-inputs-'));
  try {
    await assert.rejects(
      withSurveyInputs(dir, path => {
        assert.ok(existsSync(path));
        throw new Error('failed survey');
      }),
      /failed survey/,
    );
    assert.deepEqual(readdirSync(dir), []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
