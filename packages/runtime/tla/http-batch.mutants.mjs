export default [
  { name: 'start after checking just the first member', property: 'AllChecked',
    find: 'checked = 3', replace: 'checked >= 1' },
  { name: 'spawn one extra worker', property: 'Bounded',
    find: 'Cardinality(active) < limit', replace: 'Cardinality(active) <= limit' },
  { name: 'take another slot after cancellation', property: 'Stopped',
    find: 'stoppedAt = 0\n  /\\ next', replace: 'TRUE\n  /\\ next' },
  { name: 'leave active members running on disconnect', property: 'Stopped',
    find: "active' = {}", replace: "active' = active" },
  { name: 'append results in completion order', property: 'Ordered',
    find: '![i] = i', replace: '![next - Cardinality(active)] = i' },
  { name: 'drop the last queued member', property: 'Progress',
    find: 'next \\in Members', replace: 'next < 3' },
].map(mutant => ({ ...mutant, file: 'HttpBatch.tla' }));
