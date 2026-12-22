// @ref LLP 0004#generated-bounds
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { afterAll, test } from 'vitest';
import { coverage } from './graphs.mjs';
import { checkProperty } from './property.mjs';

export function boundsTests(checks, { seed, replay, report, onFailure }) {
  const reports = {};
  if (report) afterAll(() => writeFileSync(report, JSON.stringify(reports, null, 2) + '\n'));

  let replayed = false;
  if (replay) afterAll(() => assert.ok(replayed, 'Unknown replay property ' + replay.name));

  for (const spec of checks) {
    const { name } = spec;
    if (replay && replay.name !== name) continue;
    const last = spec.examples.length + spec.draws - 1;
    test(name + ' seed ' + seed + ' (inputs 0–' + last + ')', async () => {
      replayed = true;
      const paths = report && spec.model ? [] : undefined;
      const failure = await checkProperty(
        spec,
        seed,
        replay,
        paths && (input => paths.push(input.plan.path)),
      );
      if (!failure && paths) {
        assert.equal(paths.length, last + 1);
        assert.deepEqual(
          paths.slice(0, spec.examples.length),
          spec.model.plans.map(p => p.path),
        );
        reports[spec.model.name] = coverage(spec.model, paths);
      }
      if (!failure) return;
      const { witness, error } = failure;
      const hint = onFailure?.(witness);
      throw new Error(hint ? witness.input + '\n' + hint : JSON.stringify(witness), {
        cause: error,
      });
    });
  }
}
