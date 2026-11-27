export default [
  {
    name: 'start queued work before the consumer requests the next payload',
    property: 'OnlyDemandStartsWork',
    find: '~cancelled /\\ active = "" /\\ demand /\\ u \\in queue',
    replace: '~cancelled /\\ active = "" /\\ u \\in queue',
  },
  {
    name: 'announce initial children even when their parents were nulled',
    property: 'LiveParents',
    find: 'Owner(v) = u /\\ ParentLive(v, merged)',
    replace: 'Owner(v) = u /\\ (u = Initial \\/ ParentLive(v, merged))',
  },
  {
    name: 'announce a nested stream under a null details list',
    property: 'LiveParents',
    find: 'Owner(v) = u /\\ ParentLive(v, merged)',
    replace: 'Owner(v) = u /\\ (result = "bioError" \\/ ParentLive(v, merged))',
  },
  {
    name: 'duplicate the streamed item in a payload',
    property: 'OneItemPerStage',
    find: 'items |-> items',
    replace: 'items |-> items \\o items',
  },
  {
    name: 'omit errors from a failed incremental completion',
    property: 'TerminalFailures',
    find: 'completedError |-> completedError',
    replace: 'completedError |-> ""',
  },
  {
    name: 'emit hasNext false while independent work is still queued',
    property: 'TracksPending',
    find: 'hasNext |-> nextQueue # {}',
    replace: 'hasNext |-> children # {}',
  },
  {
    name: 'null the published parent when an incremental unit fails',
    property: 'PreservesPublishedData',
    find: "data' = merged",
    replace: 'data\' = IF Boundary(u, result) THEN (Field(Parent(u)) :> "null") @@ merged ELSE merged',
  },
  {
    name: 'skip return on abandoned stream iterators',
    property: 'EventuallyFinishes',
    find: 'u \\in Abandoned \\ returned',
    replace: 'u \\in {}',
  },
].map(mutant => ({ ...mutant, file: 'IncrementalSchedule.tla', module: 'Incremental.tla' }));
