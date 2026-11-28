export default [
  {
    module: 'IncrementalDefer.tla',
    name: 'omit the error that nulled the initial root',
    property: 'Safety',
    find: 'error |-> IF Boundary(u, result) THEN "" ELSE error',
    replace: 'error |-> IF Boundary(u, result) \\/ result = "rootError" THEN "" ELSE error',
  },
  {
    module: 'IncrementalDefer.tla',
    name: 'leave an announced fragment permanently queued',
    property: 'Observations',
    find: 'demand /\\ u \\in queue',
    replace: 'demand /\\ u \\in queue /\\ u # "Stats"',
  },
  {
    module: 'IncrementalStream.tla',
    scenario: 'nullable',
    name: 'publish the same item twice in an incremental payload',
    property: 'Safety',
    find: 'items |-> items',
    replace: 'items |-> items \\o items',
  },
  {
    module: 'IncrementalStream.tla',
    scenario: 'nonNull',
    name: 'skip return on an abandoned iterator',
    property: 'Observations',
    find: 'u \\in Abandoned \\ returned',
    replace: 'u \\in {}',
  },
].map(mutant => ({ ...mutant, file: 'IncrementalSchedule.tla' }));
