export default [
  {
    name: 'ignore maxPendingIncremental cap when staging a nested defer child',
    property: 'PendingWithinCap',
    find: '           childReserved == resAfterStream < cap',
    replace: '           childReserved == TRUE',
  },
  {
    name: 'leak staged child reservations when coalesced sibling invalidation prunes them',
    property: 'ReservationBalanced',
    find: '       /\\ pending\' = {}\n       /\\ reserved\' = 0\n       /\\ cursorOpen\' = FALSE\n       /\\ boxInvalidated\' = TRUE\n       /\\ wireParentPatch\' = (wireParentPatch \\/ order = "parentFirst")',
    replace:
      '       /\\ pending\' = {}\n       /\\ reserved\' = StagedCount\n       /\\ cursorOpen\' = FALSE\n       /\\ boxInvalidated\' = TRUE\n       /\\ wireParentPatch\' = (wireParentPatch \\/ order = "parentFirst")',
  },
  {
    name: 'blindly inline an unbounded nested stream when maxPendingIncremental overflows',
    property: 'OverflowInlinesOrRejects',
    find: '             IF streamReserved THEN "staged"\n             ELSE IF streamBounded THEN "inlined"\n             ELSE "limitErr"',
    replace: '             IF streamReserved THEN "staged"\n             ELSE "inlined"',
  },
  {
    name: 'announce a nested defer child before its parent stage publishes',
    property: 'StagedHiddenUntilParentPublishes',
    find: '          /\\ announced\' = announced',
    replace:
      '          /\\ announced\' = announced \\cup (IF childReserved THEN {"child"} ELSE {})',
  },
  {
    name: 'announce staged children of parent despite sibling invalidation in the same coalesced batch',
    property: 'NoChildAnnouncedAfterParentInvalidation',
    find: '       /\\ wireChildAfterInvalidation\' = wireChildAfterInvalidation',
    replace:
      '       /\\ wireChildAfterInvalidation\' = (wireChildAfterInvalidation \\/ (order = "parentFirst" /\\ HasStaged))',
  },
  {
    name: 'emit a buffered nested stream patch after nested child non-null failure prunes the boundary',
    property: 'NoBufferedStreamAfterPrune',
    find: '          /\\ wireStreamPatchAfterPrune\' = wireStreamPatchAfterPrune',
    replace:
      '          /\\ wireStreamPatchAfterPrune\' = (wireStreamPatchAfterPrune \\/ streamState = "buffered")',
  },
  {
    name: 'drop unannounced staged children of a settled parent on deadline expiry instead of folding',
    property: 'DeadlineFoldsStagedChildren',
    find: '       /\\ wireChildrenFolded\' = (wireChildrenFolded \\/ HasStaged)',
    replace: '       /\\ wireChildrenFolded\' = wireChildrenFolded',
  },
  {
    name: 'leave the nested stream cursor open when coalesced sibling invalidation prunes staged work',
    property: 'CursorClosedAtEnd',
    find: '       /\\ pending\' = {}\n       /\\ reserved\' = 0\n       /\\ cursorOpen\' = FALSE\n       /\\ boxInvalidated\' = TRUE\n       /\\ wireParentPatch\' = (wireParentPatch \\/ order = "parentFirst")',
    replace:
      '       /\\ pending\' = {}\n       /\\ reserved\' = 0\n       /\\ cursorOpen\' = cursorOpen\n       /\\ boxInvalidated\' = TRUE\n       /\\ wireParentPatch\' = (wireParentPatch \\/ order = "parentFirst")',
  },
  {
    name: 'stall deadline completion when parent is still pending',
    property: 'EventuallyDone',
    find: 'CompleteTimedOut ==\n  /\\ phase = "running"\n  /\\ deadline',
    replace:
      'CompleteTimedOut ==\n  /\\ phase = "running"\n  /\\ deadline\n  /\\ parentState # "pending"',
  },
].map(mutant => ({
  ...mutant,
  file: 'IncrementalPublish.tla',
  module: 'IncrementalPublish.tla',
}));
