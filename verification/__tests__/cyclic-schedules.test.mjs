// @ref LLP 0004#model-derived-schedules
import assert from 'node:assert/strict';
import { test } from 'vitest';
import { checkCoverage, checkProjection, coverage, loadModel } from '../harness/graphs.mjs';
import { checkProperty, properties } from '../harness/property.mjs';
import { scheduleProperties } from '../harness/schedules.mjs';

const gate = {
  traversal: 'pairs',
  load: () => ({
    source: String.raw`---- MODULE Gate ----
VARIABLE phase
Init == phase = 0
Take == phase = 0 /\ phase' = 1
Release == phase = 1 /\ phase' = 0
Stop == phase = 0 /\ phase' = 2
Next == Take \/ Release \/ Stop
====`,
    config: 'INIT Init\nNEXT Next\nCHECK_DEADLOCK FALSE',
  }),
  translate: path => ({ steps: path.map(edge => edge.action) }),
};
const model = await loadModel('Gate', gate);

test('pair schedules retain terminal edges and the shortest prefix to each legal pair', () => {
  checkProjection(model);
  assert.deepEqual(model.plans.map(p => p.steps.join()).sort(), [
    'Stop',
    'Take,Release',
    'Take,Release,Stop',
    'Take,Release,Take',
  ]);
  const report = coverage(model, model.projected);
  assert.equal(report.pairs, 3);
  assert.equal(report.eligiblePairs, 3);
  assert.deepEqual(report.missingPairs, []);
  checkCoverage(model.name, report);
});

test('removing reacquisition from both plans and paths fails even at full edge coverage', () => {
  const plans = model.plans.filter(plan => plan.steps.at(-1) !== 'Take');
  const projected = plans.map(plan => plan.path);
  const reduced = { ...model, plans, projected };
  const report = coverage(reduced, projected);
  assert.equal(report.edges, report.totalEdges);
  assert.equal(report.pairs, 2);
  assert.equal(report.eligiblePairs, 3);
  assert.deepEqual(
    report.missingPairs.map(pair => pair.map(edge => edge.action)),
    [['Release', 'Take']],
  );
  assert.throws(() => checkProjection(reduced), /missing transition pairs/);
  assert.throws(() => checkCoverage(model.name, report), /missing transition pairs/);
});

test('the incoming edge can restrict choices after returning to the same state', async () => {
  const restricted = await loadModel('Gate', {
    ...gate,
    choices: ({ out }, previous) =>
      previous?.action === 'Release' ? out.filter(edge => edge.action === 'Stop') : out,
  });
  checkProjection(restricted);
  const report = coverage(restricted, restricted.projected);
  assert.equal(report.eligiblePairs, 2);
  assert.equal(report.eligible, 3);
  assert.throws(() => coverage(restricted, model.projected), /invalid transition pair/);
});

test('projection rejects cycles in exhaustive mode and fails closed on excess work', async () => {
  await assert.rejects(loadModel('Gate', { ...gate, traversal: 'paths' }), /cyclic projection/);
  await assert.rejects(loadModel('Gate', { ...gate, maxSteps: 4 }), /projection exceeds maxSteps/);
  await assert.rejects(loadModel('Gate', { ...gate, maxSteps: 8 }), /schedules exceed maxSteps/);
  await assert.rejects(loadModel('Gate', { ...gate, maxSteps: Infinity }), /invalid maxSteps/);
});

test('a driver observes a leaked slot on reacquisition and replays the failure', async () => {
  const suite = properties();
  const driver = {
    states: ['Take'],
    run(_, { steps }, delays, observe) {
      let available = true;
      for (const action of steps) {
        if (action === 'Take') {
          observe('Take', available);
          assert.ok(available, 'Leaked slot');
          available = false;
        }
      }
    },
  };
  await scheduleProperties(suite, { Gate: gate }, { Gate: driver });
  const [spec] = suite.checks;
  const { error, witness } = await checkProperty(spec, 20604);
  assert.match(error.message, /Leaked slot/);
  assert.match(witness.input, /^\{"plan":\{"path":/);
  assert.deepEqual(JSON.parse(witness.input).plan.steps, ['Take', 'Release', 'Take']);
  assert.deepEqual((await checkProperty(spec, 20604, witness)).witness, witness);
});
