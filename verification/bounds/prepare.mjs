// @ref LLP 0004#mutation-gaps
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { deserialize, serialize } from 'node:v8';

export async function loadBounds() {
  const file = process.env.GQQQL_MUTATION_MODE && process.env.GQQQL_BOUNDS_DATA;
  if (file) return deserialize(readFileSync(file));
  const { prepareBounds } = await import('./domains.mjs');
  return prepareBounds();
}

export function surveyInputs({ schedules, ...data }) {
  // NOTE(@kitten): Coverage uses the graph. Mutation workers only execute its checked plans.
  const plans = Object.fromEntries(
    Object.entries(schedules).map(([name, model]) => [name, { name, plans: model.plans }]),
  );
  return serialize({ ...data, schedules: plans });
}

export async function withSurveyInputs(out, run) {
  const { prepareBounds } = await import('./domains.mjs');
  const path = join(out, 'inputs.bin');
  try {
    writeFileSync(path, surveyInputs(await prepareBounds()));
    return await run(path);
  } finally {
    rmSync(path, { force: true });
  }
}
