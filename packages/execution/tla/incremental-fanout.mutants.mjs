export default [
  {
    name: 'forget the reservation for an unpublished sibling',
    property: 'Bounded',
    find: "reserved - Cost(ready)",
    replace: "0",
  },
  {
    name: 'complete every owner after its first patch',
    property: 'Lifetime',
    find: "closed' = closed \\cup (ids \\ ids')",
    replace: "closed' = closed \\cup Live(ready)",
  },
  {
    name: 'report shared non-null failure to only one owner',
    property: 'Publication',
    find: "errors' = errors \\cup Live(failed)",
    replace: 'errors\' = errors \\cup (Live(failed) \\ {"B"})',
  },
  {
    name: 'leak a hidden reservation on cancellation',
    property: 'Bounded',
    find: 'reserved - Cost(jobs)',
    replace: 'reserved - Cost(jobs) + Cardinality(hidden)',
  },
  {
    name: 'announce a staged child before its parent publishes',
    property: 'Lifetime',
    find: "UNCHANGED <<shape, cap, phase, ids, running, ready, failed, sent, closed, errors>>",
    replace: String.raw`ids' = ids \cup {"N"} /\ UNCHANGED <<shape, cap, phase, running, ready, failed, sent, closed, errors>>`,
  },
  {
    name: 'hold the parent until its hidden child finishes',
    property: 'Progress',
    find: 'phase = "running" /\\ ready # {}',
    replace: 'phase = "running" /\\ ready # {} /\\ hidden = {}',
  },
  {
    name: 'wait for another slot when every reservation is occupied',
    property: 'Progress',
    find: 'phase\' = "running"',
    replace: 'phase\' = (IF reserved = cap THEN "waiting" ELSE "running")',
  },
].map(mutant => ({ ...mutant, file: 'IncrementalFanout.tla', module: 'IncrementalFanout.tla' }));
