export default [
  {
    name: 'call return() on an already-exhausted cursor when a child wave fails',
    property: 'SingleReturn',
    find: '       /\\ returnCalls\' = returnCalls + (IF cursorState = "open" THEN 1 ELSE 0)\n       /\\ childQueued\' = "none"\n       /\\ completed\' = TRUE',
    replace:
      '       /\\ returnCalls\' = returnCalls + 1\n       /\\ childQueued\' = "none"\n       /\\ completed\' = TRUE',
  },
  {
    name: 'skip iterator return() when closing the cursor on direct non-null failure',
    property: 'SingleReturn',
    find: '          /\\ cursorState\' = IF cursorState = "open" THEN "closed" ELSE cursorState\n          /\\ returnCalls\' = returnCalls + (IF cursorState = "open" THEN 1 ELSE 0)\n          /\\ activeTickets\' = {}\n          /\\ childQueued\' = "none"\n          /\\ drainPending\' = TRUE\n          /\\ pullQueuedAfterDrain\' = FALSE\n          /\\ UNCHANGED <<completed, childFailQueuedAt, lateItemProcessed>>',
    replace:
      '          /\\ cursorState\' = IF cursorState = "open" THEN "closed" ELSE cursorState\n          /\\ returnCalls\' = returnCalls\n          /\\ activeTickets\' = {}\n          /\\ childQueued\' = "none"\n          /\\ drainPending\' = TRUE\n          /\\ pullQueuedAfterDrain\' = FALSE\n          /\\ UNCHANGED <<completed, childFailQueuedAt, lateItemProcessed>>',
  },
  {
    name: 'process a late item when a pruned cursor pull resolves after child-wave failure',
    property: 'NoLateItemAfterPrune',
    find: '  /\\ pullQueuedAfterDrain\' = FALSE\n  /\\ UNCHANGED <<\n       listAlive, cursorState, returnCalls, pulls, activeTickets,\n       childQueued, drainPending, completed, pullsAtDead,\n       childFailQueuedAt, lateItemProcessed\n     >>',
    replace:
      '  /\\ pullQueuedAfterDrain\' = FALSE\n  /\\ lateItemProcessed\' = TRUE\n  /\\ UNCHANGED <<\n       listAlive, cursorState, returnCalls, pulls, activeTickets,\n       childQueued, drainPending, completed, pullsAtDead,\n       childFailQueuedAt\n     >>',
  },
  {
    name: 'issue another pull after a direct non-null item failure kills the list',
    property: 'NoPullAfterDead',
    find: '          /\\ pullsAtDead\' = IF listAlive THEN pulls ELSE pullsAtDead\n          /\\ pulls\' = pulls',
    replace:
      '          /\\ pullsAtDead\' = IF listAlive THEN pulls ELSE pullsAtDead\n          /\\ pulls\' = IF pulls < MaxPulls THEN pulls + 1 ELSE pulls',
  },
  {
    name: 'eagerly keep pulling without scheduling a drain for queued child waves',
    property: 'BoundedPullsAfterChildFail',
    find: '             /\\ childFailQueuedAt\' = nextChildFailAt\n             /\\ drainPending\' = TRUE\n             /\\ pullQueuedAfterDrain\' = (more /\\ drainPending)',
    replace:
      '             /\\ childFailQueuedAt\' = nextChildFailAt\n             /\\ drainPending\' = IF more THEN drainPending ELSE TRUE\n             /\\ pullQueuedAfterDrain\' = (more /\\ drainPending)',
  },
  {
    name: 'complete the engine during drain while a cursor pull ticket is still active',
    property: 'CleanCompletion',
    find: '       /\\ childQueued\' = "none"\n       /\\ completed\' = (activeTickets = {})',
    replace: '       /\\ childQueued\' = "none"\n       /\\ completed\' = TRUE',
  },
  {
    name: 'F60 hang: prune the active cursor ticket on direct non-null failure without scheduling a drain',
    property: 'EventuallyCompletes',
    find: '          /\\ activeTickets\' = {}\n          /\\ childQueued\' = "none"\n          /\\ drainPending\' = TRUE\n          /\\ pullQueuedAfterDrain\' = FALSE\n          /\\ UNCHANGED <<completed, childFailQueuedAt, lateItemProcessed>>',
    replace:
      '          /\\ activeTickets\' = {}\n          /\\ childQueued\' = "none"\n          /\\ drainPending\' = drainPending\n          /\\ pullQueuedAfterDrain\' = FALSE\n          /\\ UNCHANGED <<completed, childFailQueuedAt, lateItemProcessed>>',
  },
  {
    name: 'F60 hang: prune the active cursor ticket on async child non-null failure without scheduling a drain',
    property: 'EventuallyCompletes',
    find: '  /\\ returnCalls\' = returnCalls + (IF cursorState = "open" THEN 1 ELSE 0)\n  /\\ drainPending\' = TRUE\n  /\\ pullQueuedAfterDrain\' = FALSE\n  /\\ UNCHANGED <<pulls, pullInFlight, completed, childFailQueuedAt, lateItemProcessed>>',
    replace:
      '  /\\ returnCalls\' = returnCalls + (IF cursorState = "open" THEN 1 ELSE 0)\n  /\\ drainPending\' = drainPending\n  /\\ pullQueuedAfterDrain\' = FALSE\n  /\\ UNCHANGED <<pulls, pullInFlight, completed, childFailQueuedAt, lateItemProcessed>>',
  },
].map(mutant => ({
  ...mutant,
  file: 'AsyncCursor.tla',
  module: 'AsyncCursor.tla',
}));
