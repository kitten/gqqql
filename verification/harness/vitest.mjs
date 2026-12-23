// @ref LLP 0004#generated-bounds
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { afterAll, test } from 'vitest';
import { explore, replayGuided } from './explore.mjs';
import { coverage } from './graphs.mjs';
import { exploreGreybox, replayGreybox } from './greybox.mjs';
import { checkProperty } from './property.mjs';

export function boundsTests(
  checks,
  { seed, replay, replayGuide, report, exploration, feedback, onFailure },
) {
  const reports = {};
  if (report) afterAll(() => writeFileSync(report, JSON.stringify(reports, null, 2) + '\n'));

  let replayed = false;
  if (replay) afterAll(() => assert.ok(replayed, 'Unknown replay property ' + replay.name));

  for (const spec of checks) {
    const { name } = spec;
    if (replay && replay.name !== name) continue;
    const last = spec.examples.length + spec.draws - 1;
    const guidedPlan = !replay && replayGuide?.get(name);
    const sampling = !replay && !replayGuide && exploration && (spec.greybox || spec.axes);
    const range = sampling || guidedPlan ? last + 1 + ' inputs' : 'inputs 0–' + last;
    test(name + ' seed ' + seed + ' (' + range + ')', async () => {
      replayed = true;
      const paths = report && spec.model ? [] : undefined;
      const record = paths && (input => paths.push(input.plan.path));
      let failure;
      if (guidedPlan) {
        const result = spec.greybox
          ? await replayGreybox(spec, seed, guidedPlan.selected, record)
          : await replayGuided(spec, seed, guidedPlan.selected, record);
        failure = result.failure;
      } else if (sampling) {
        const result = spec.greybox
          ? await exploreGreybox(spec, seed, exploration.guided, record, feedback)
          : await explore(spec, seed, exploration.guided, record, feedback);
        if (result.report) exploration.properties.push(result.report);
        failure = result.failure;
      } else failure = await checkProperty(spec, seed, replay, record);
      if (!failure && paths) {
        assert.equal(paths.length, last + 1);
        assert.deepEqual(
          paths.slice(0, spec.examples.length),
          spec.model.plans.map(p => p.path),
        );
        const summary = coverage(spec.model, paths);
        reports[spec.model.name] =
          summary.totalEdges > 5000
            ? {
                ...summary,
                missing: summary.missing.filter(e => e.reason === 'unvisited'),
                outsideDriverEdges: summary.missing.filter(e => e.reason !== 'unvisited').length,
                nodes: undefined,
              }
            : summary;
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
