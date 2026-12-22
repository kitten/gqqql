---- MODULE StreamBatch ----
EXTENDS Integers, FiniteSets, TLC

\* LLP 0010 and LLP 0012. Contract for bounded stream item batches in
\* Engine.runItems (packages/execution/src/engine.ts): non-null item boundaries
\* across objectLoaders, prefix preservation, immediate suffix cancellation,
\* and batch settlement without waiting on cancelled suffix items.
CONSTANT Required
VARIABLES
  itemState,
  signalAborted,
  stagedChild,
  loaderNullAt,
  finished,
  emittedPrefix,
  terminalErrorAt,
  emittedStagedChildren

Vars == <<
  itemState,
  signalAborted,
  stagedChild,
  loaderNullAt,
  finished,
  emittedPrefix,
  terminalErrorAt,
  emittedStagedChildren
>>

Items == 1..3
ActiveStates == {"pending", "loading"}

MinOf(S) == CHOOSE x \in S : \A y \in S : x <= y

Init ==
  /\ itemState = [i \in Items |-> "pending"]
  /\ signalAborted = [i \in Items |-> FALSE]
  /\ stagedChild = [i \in Items |-> FALSE]
  /\ loaderNullAt = [i \in Items |-> FALSE]
  /\ finished = FALSE
  /\ emittedPrefix = 0
  /\ terminalErrorAt = 0
  /\ emittedStagedChildren = {}

StartLoader(i) ==
  /\ ~finished
  /\ itemState[i] = "pending"
  /\ itemState' = [itemState EXCEPT ![i] = "loading"]
  /\ UNCHANGED <<
       signalAborted, stagedChild, loaderNullAt, finished,
       emittedPrefix, terminalErrorAt, emittedStagedChildren
     >>

ResolveOk(i, withChild) ==
  /\ ~finished
  /\ itemState[i] \in ActiveStates
  /\ withChild \in (IF i = 1 THEN BOOLEAN ELSE {FALSE})
  /\ itemState' = [itemState EXCEPT ![i] = "ok"]
  /\ stagedChild' = [stagedChild EXCEPT ![i] = withChild]
  /\ UNCHANGED <<
       signalAborted, loaderNullAt, finished,
       emittedPrefix, terminalErrorAt, emittedStagedChildren
     >>

ResolveNullableError(i) ==
  /\ ~finished
  /\ itemState[i] = "pending"
  /\ itemState' = [itemState EXCEPT ![i] = "nullableErr"]
  /\ UNCHANGED <<
       signalAborted, stagedChild, loaderNullAt, finished,
       emittedPrefix, terminalErrorAt, emittedStagedChildren
     >>

FailNonNull(i, fromLoader) ==
  /\ ~finished
  /\ IF fromLoader THEN itemState[i] = "loading" ELSE itemState[i] \in ActiveStates
  /\ loaderNullAt' = IF fromLoader THEN [loaderNullAt EXCEPT ![i] = TRUE] ELSE loaderNullAt
  /\ IF Required THEN
       /\ itemState' = [j \in Items |->
            IF j = i THEN "nonNullFail"
            ELSE IF j > i /\ itemState[j] \in ActiveStates THEN "cancelled"
            ELSE itemState[j]]
       /\ signalAborted' = [j \in Items |->
            IF j > i THEN TRUE ELSE signalAborted[j]]
       /\ UNCHANGED <<stagedChild, finished, emittedPrefix, terminalErrorAt, emittedStagedChildren>>
     ELSE
       /\ itemState' = [itemState EXCEPT ![i] = IF fromLoader THEN "ok" ELSE "nullableErr"]
       /\ UNCHANGED <<
            signalAborted, stagedChild, finished,
            emittedPrefix, terminalErrorAt, emittedStagedChildren
          >>

FinishBatch ==
  /\ ~finished
  /\ \A i \in Items : itemState[i] \notin ActiveStates
  /\ LET failed == {i \in Items : itemState[i] = "nonNullFail"}
         cutoff == IF failed = {} THEN 4 ELSE MinOf(failed)
     IN /\ finished' = TRUE
        /\ emittedPrefix' = cutoff - 1
        /\ terminalErrorAt' = IF failed = {} THEN 0 ELSE cutoff
        /\ emittedStagedChildren' =
             IF failed # {} THEN {} ELSE {i \in Items : stagedChild[i]}
  /\ UNCHANGED <<itemState, signalAborted, stagedChild, loaderNullAt>>

Next ==
  \/ (\E i \in Items : StartLoader(i))
  \/ (\E i \in Items, c \in BOOLEAN : ResolveOk(i, c))
  \/ (\E i \in Items : ResolveNullableError(i))
  \/ (\E i \in Items, fromLoader \in BOOLEAN : FailNonNull(i, fromLoader))
  \/ FinishBatch

Spec == Init /\ [][Next]_Vars /\ WF_Vars(Next)

\* @ref LLP 0023#stream-batch-boundary
LoaderNullEnforcesBoundary ==
  Required => \A i \in Items : loaderNullAt[i] => itemState[i] = "nonNullFail"

\* @ref LLP 0023#stream-batch-boundary
PrefixPreservedOnFailure ==
  LET failed == {i \in Items : itemState[i] = "nonNullFail"}
  IN failed # {} =>
       \A j \in 1..(MinOf(failed) - 1) : ~signalAborted[j] /\ itemState[j] # "cancelled"

\* @ref LLP 0023#stream-batch-boundary
SuffixCancelledOnFailure ==
  \A k \in Items :
    itemState[k] = "nonNullFail" =>
      \A j \in (k + 1)..3 : signalAborted[j] /\ itemState[j] \notin ActiveStates

\* @ref LLP 0023#stream-batch-boundary
ValidBatchEmission ==
  finished =>
    /\ emittedPrefix = (IF terminalErrorAt = 0 THEN 3 ELSE terminalErrorAt - 1)
    /\ (terminalErrorAt > 0 => emittedStagedChildren = {})

\* @ref LLP 0023#stream-batch-boundary
EventuallyFinishes == <>finished
====
