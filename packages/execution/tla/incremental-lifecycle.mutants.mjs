export default [
  {
    name: 'unblock a sibling stream when an earlier async defer settles with boundary failure',
    property: 'NoBlockedStreamStart',
    find: '  /\\ ~BlockedByDefer\n',
    replace: '  /\\ ~(~streamFirst /\\ deferState \\in {"queued", "running"})\n',
  },
  {
    name: 'run item resolvers when an in-flight read resolves after stream pruning',
    property: 'NoPrunedStreamExecution',
    find: '  /\\ IF aborted \\/ streamState = "pruned" THEN\n       UNCHANGED <<\n         streamFirst, demand, started, aborted, deadline, flushState, fatal, deferState,\n         deferRejected, deferTimedOutWithChild, streamState, streamPruned,\n         streamSettledCleanEnd, streamSettledSourceErr, streamBatchInvalidated,\n         streamStartedWhileBlocked, streamResolversAfterPrune, otherState,\n         cursorOpen, wireDone, wireStreamTimedOut, wireStreamCleanEnd,\n         wireStreamSourceErr, wireDeferChildFolded, wireStreamChildFolded\n       >>',
    replace:
      '  /\\ IF aborted \\/ streamState = "pruned" THEN\n       /\\ streamResolversAfterPrune\' = (streamResolversAfterPrune \\/ (~aborted /\\ streamState = "pruned"))\n       /\\ UNCHANGED <<\n            streamFirst, demand, started, aborted, deadline, flushState, fatal, deferState,\n            deferRejected, deferTimedOutWithChild, streamState, streamPruned,\n            streamSettledCleanEnd, streamSettledSourceErr, streamBatchInvalidated,\n            streamStartedWhileBlocked, otherState,\n            cursorOpen, wireDone, wireStreamTimedOut, wireStreamCleanEnd,\n            wireStreamSourceErr, wireDeferChildFolded, wireStreamChildFolded\n          >>',
  },
  {
    name: 'drop a fatal rejection raised during between-pulls lookahead',
    property: 'NoDroppedLookaheadFatal',
    find: '       /\\ aborted\' = TRUE\n       /\\ flushState\' = "idle"\n       /\\ cursorOpen\' = FALSE\n       /\\ demand\' = FALSE\n       /\\ fatal\' = IF demand THEN "delivered" ELSE "stored"\n       /\\ wireDone\' = demand',
    replace:
      '       /\\ aborted\' = IF demand THEN TRUE ELSE aborted\n       /\\ flushState\' = IF demand THEN "idle" ELSE flushState\n       /\\ cursorOpen\' = IF demand THEN FALSE ELSE cursorOpen\n       /\\ demand\' = FALSE\n       /\\ fatal\' = IF demand THEN "delivered" ELSE fatal\n       /\\ wireDone\' = demand',
  },
  {
    name: 'overwrite an already-completed zero-item stream with a timeout error',
    property: 'PreservesSettledStreamOnTimeout',
    find: '         streamClean == drainStream /\\ streamState = "bufEmptyEnd"\n         streamSrcErr == drainStream /\\ streamState = "bufSourceErr"\n         streamFold == drainStream /\\ streamState = "bufItemWithChild"\n         streamTime == drainStream /\\ streamState \\in {"queued", "reading", "bufItemWithChild"}',
    replace:
      '         streamClean == FALSE\n         streamSrcErr == drainStream /\\ streamState = "bufSourceErr"\n         streamFold == drainStream /\\ streamState = "bufItemWithChild"\n         streamTime == drainStream /\\ streamState \\in {"queued", "reading", "bufEmptyEnd", "bufItemWithChild"}',
  },
  {
    name: 'drop unannounced staged children of an already-settled defer on timeout',
    property: 'FoldsSettledChildrenOnTimeout',
    find: '        /\\ wireDeferChildFolded\' = (wireDeferChildFolded \\/ deferHasChild)',
    replace: '        /\\ wireDeferChildFolded\' = wireDeferChildFolded',
  },
  {
    name: 'fold staged children of an invalidated stream batch on timeout',
    property: 'NoFoldAfterStreamInvalidation',
    find: '         streamFold == drainStream /\\ streamState = "bufItemWithChild"',
    replace:
      '         streamFold == drainStream /\\ streamState \\in {"bufItemWithChild", "bufFailedBatchWithChild"}',
  },
  {
    name: 'keep the flush window armed after the deadline expires',
    property: 'FlushWindowBounded',
    find: '  /\\ deadline\' = TRUE\n  /\\ flushState\' = "idle"',
    replace: '  /\\ deadline\' = TRUE\n  /\\ flushState\' = flushState',
  },
  {
    name: 'leave the stream cursor open on consumer return',
    property: 'EventuallyTerminates',
    find: '  /\\ flushState\' = "idle"\n  /\\ cursorOpen\' = FALSE\n  /\\ fatal\' = IF fatal = "stored" THEN "cleared" ELSE fatal',
    replace:
      '  /\\ flushState\' = "idle"\n  /\\ cursorOpen\' = cursorOpen\n  /\\ fatal\' = IF fatal = "stored" THEN "cleared" ELSE fatal',
  },
].map(mutant => ({
  ...mutant,
  file: 'IncrementalLifecycle.tla',
  module: 'IncrementalLifecycle.tla',
}));
