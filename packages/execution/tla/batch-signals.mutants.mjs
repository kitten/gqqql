export default [
  {
    name: 'F57 eager releaseSignals: release all per-row signals when the batch array resolves before entry promises settle',
    property: 'PerRowLiveUntilSettled',
    find: '  /\\ loopIdx\' = 1\n  /\\ rowReg\' = rowReg',
    replace: '  /\\ loopIdx\' = 1\n  /\\ rowReg\' = [r \\in Rows |-> FALSE]',
  },
  {
    name: 'leave per-row signals un-aborted when their nullable parent cancels while pending',
    property: 'PerRowLiveUntilSettled',
    find: '        /\\ rowAborted\' = [r \\in Rows |-> IF ParentOf(r) = p /\\ rowReg[r] THEN TRUE ELSE rowAborted[r]]',
    replace: '        /\\ rowAborted\' = rowAborted',
  },
  {
    name: 'leak per-row signal registration when a pending batch entry settles normally',
    property: 'PerRowReleasedOnSettle',
    find: '        /\\ rowReg\' = [j \\in Rows |-> IF j = r \\/ (isFail /\\ ParentOf(j) = p) THEN FALSE ELSE rowReg[j]]',
    replace:
      '        /\\ rowReg\' = [j \\in Rows |-> IF isFail /\\ ParentOf(j) = p THEN FALSE ELSE rowReg[j]]',
  },
  {
    name: 'omit !someAlive(shared) narrowing check after sync siblings finish in the batch loop',
    property: 'SharedAbortsWhenPendingDead',
    find: '       LET allPendingDead == \\A r \\in pendingRows : ~RowAlive(r)',
    replace: '       LET allPendingDead == \\A r \\in Rows : ~RowAlive(r)',
  },
  {
    name: 'omit !someAlive(shared) check when the last live pending row settles leaving dead pending rows',
    property: 'SharedAbortsWhenPendingDead',
    find: '         remAllDead == rem # {} /\\ (\\A j \\in rem : disconnected \\/ ~nextParentAlive[ParentOf(j)])',
    replace: '         remAllDead == FALSE',
  },
  {
    name: 'abort the shared batch signal when one nullable parent cancels while another pending row stays live',
    property: 'SharedNoPrematureAbort',
    find: '           ELSE pendingRows # {} /\\ (\\A r \\in pendingRows : ~nextParentAlive[ParentOf(r)])',
    replace: '           ELSE pendingRows # {}',
  },
  {
    name: 'abort the shared batch signal instead of unregistering cleanly when all pending rows settle live',
    property: 'SharedCleanUnregister',
    find: '        /\\ sharedAborted\' = IF sharedReg /\\ remAllDead THEN TRUE ELSE sharedAborted\n        /\\ sharedReg\' = IF rem = {} \\/ (sharedReg /\\ remAllDead) THEN FALSE ELSE sharedReg',
    replace:
      '        /\\ sharedAborted\' = IF sharedReg /\\ (rem = {} \\/ remAllDead) THEN TRUE ELSE sharedAborted\n        /\\ sharedReg\' = IF rem = {} \\/ (sharedReg /\\ remAllDead) THEN FALSE ELSE sharedReg',
  },
  {
    name: 'leave the shared batch signal registered when all rows complete synchronously',
    property: 'SharedCleanUnregister',
    find: '  /\\ IF pendingRows = {} THEN\n       /\\ sharedReg\' = FALSE\n       /\\ phase\' = "done"',
    replace:
      '  /\\ IF pendingRows = {} THEN\n       /\\ sharedReg\' = sharedReg\n       /\\ phase\' = "done"',
  },
  {
    name: 'stall in pending phase when the last pending row settles',
    property: 'EventuallyDone',
    find: '        /\\ phase\' = IF rem = {} THEN "done" ELSE "pending"',
    replace: '        /\\ phase\' = "pending"',
  },
].map(mutant => ({
  ...mutant,
  file: 'BatchSignals.tla',
  module: 'BatchSignals.tla',
}));
