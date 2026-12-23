// @ref LLP 0004#mutation-gaps
import assert from 'node:assert/strict';
import faults from './controls/bounds.json' with { type: 'json' };

export const controls = new Map(faults.map(fault => ['authored:' + fault.id, fault]));
assert.ok(
  controls.size && controls.size === faults.length,
  'Missing or duplicate calibration faults',
);

export function calibrationChecks(checks) {
  const properties = new Set(faults.map(fault => fault.witness?.split(' > ')[0]));
  return checks.filter(check => properties.has(check.id));
}

export function calibrationCases(cases) {
  const needed = new Set(faults.map(fault => fault.witness));
  const entries = [];
  for (const spec of cases) {
    const { enumerated, states } = spec.histories;
    const selected = enumerated.filter(input => needed.delete(spec.id + ' > ' + spec.label(input)));
    if (selected.length)
      entries.push({ ...spec, histories: { enumerated: selected, measured: states } });
  }
  assert.equal(needed.size, 0, 'Missing calibration histories: ' + [...needed].join(', '));
  return entries;
}

export function checkCalibration(results) {
  for (const row of results) {
    const expected = controls.get(row.id).witness;
    assert.ok(
      row.by?.includes(expected) && row.laws?.includes('assertions'),
      row.id + ' must fail by assertion in ' + expected,
    );
  }
}
