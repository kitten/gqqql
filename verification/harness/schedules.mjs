// @ref LLP 0004#model-derived-schedules
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { checkProjection, loadModel } from './graphs.mjs';

function walk(plans) {
  const ordered = plans.toSorted((a, b) => a.path.length - b.path.length);
  return fc.integer({ min: 0, max: ordered.length - 1 }).map(
    index => ordered[index],
    plan => ordered.indexOf(plan),
  );
}

export async function scheduleProperties(suite, models, drivers) {
  assert.deepEqual(
    Object.keys(drivers).sort(),
    Object.keys(models).sort(),
    'Model and driver names',
  );
  for (const name of Object.keys(models)) {
    const model = await loadModel(name, models[name]);
    checkProjection(model);
    const { run, states } = drivers[name];
    suite.property({
      name: 'model ' + name,
      model,
      states,
      examples: model.plans.map(plan => ({ plan, delays: [] })),
      arbitrary: fc.record({
        plan: walk(model.plans),
        delays: fc.array(fc.boolean(), { maxLength: 3 }),
      }),
      predicate: ({ plan, delays }, observe) => run(suite, plan, delays, observe),
    });
  }
}
