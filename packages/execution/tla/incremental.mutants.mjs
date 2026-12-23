export default [
  {
    name: 'start queued work before the consumer requests the next payload',
    property: 'OnlyDemandStartsWork',
    find: '/\\ (demand \\/ (Scenario # "mixed" /\\ started /\\ Initial \\notin queue))',
    replace: '',
  },
  {
    name: 'announce initial children even when their parents were nulled',
    property: 'LiveParents',
    find: 'IsHonored(v) /\\ Owner(v) \\in batch /\\ ParentLive(v, merged)',
    replace: 'IsHonored(v) /\\ Owner(v) \\in batch /\\ (Owner(v) = Initial \\/ ParentLive(v, merged))',
  },
  {
    name: 'announce a nested stream under a null details list',
    property: 'LiveParents',
    find: 'IsHonored(v) /\\ Owner(v) \\in batch /\\ ParentLive(v, merged)',
    replace:
      'IsHonored(v) /\\ Owner(v) \\in batch /\\ ((v = "Details" /\\ NextIndex("Profile") > 0 /\\ settled["Profile"][1] = "bioError") \\/ ParentLive(v, merged))',
  },
  {
    name: 'duplicate the streamed item in a payload',
    property: 'UniqueStreamItems',
    find: 'items |-> items,',
    replace: 'items |-> items \\o items,',
  },
  {
    name: 'omit errors from a failed incremental completion',
    property: 'TerminalFailures',
    find: 'completedErrorByUnit |-> compErrByUnit',
    replace: 'completedErrorByUnit |-> [u \\in batch |-> ""]',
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
    replace:
      'data\' = IF \\E u \\in batch : UnitCompletedError(u) # "" THEN (Field("me") :> "null") @@ merged ELSE merged',
  },
  {
    name: 'skip return on abandoned stream iterators',
    property: 'EventuallyFinishes',
    find: 'u \\in Abandoned \\ returned',
    replace: 'u \\in {}',
  },
].map(mutant => ({ ...mutant, file: 'IncrementalSchedule.tla', module: 'Incremental.tla' }));
