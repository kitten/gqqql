---- MODULE BatchSignals ----
EXTENDS Integers, FiniteSets, TLC

\* LLP 0009 and LLP 0012. Contract for batch resolver per-row and shared signal
\* lifecycles in packages/execution/src/engine.ts (resolveBatch): keeping
\* per-row signals live until returned promises settle, narrowing the shared
\* batch signal to remaining pending rows, aborting when all remaining pending
\* rows die, and unregistering without aborting when all rows settle live.
VARIABLES
  phase,
  loopIdx,
  disconnected,
  parentAlive,
  rowState,
  rowReg,
  rowAborted,
  pendingRows,
  sharedReg,
  sharedAborted

Vars == <<
  phase,
  loopIdx,
  disconnected,
  parentAlive,
  rowState,
  rowReg,
  rowAborted,
  pendingRows,
  sharedReg,
  sharedAborted
>>

Rows == {1, 2, 3}
Parents == {1, 2}
ParentOf(r) == IF r \in {1, 2} THEN 1 ELSE 2
RowAlive(r) == ~disconnected /\ parentAlive[ParentOf(r)]
AllParentsAlive == ~disconnected /\ (\A p \in Parents : parentAlive[p])

Init ==
  /\ phase = "calling"
  /\ loopIdx = 1
  /\ disconnected = FALSE
  /\ parentAlive = [p \in Parents |-> TRUE]
  /\ rowState = [r \in Rows |-> "active"]
  /\ rowReg = [r \in Rows |-> TRUE]
  /\ rowAborted = [r \in Rows |-> FALSE]
  /\ pendingRows = {}
  /\ sharedReg = TRUE
  /\ sharedAborted = FALSE

CancelParent(p) ==
  /\ phase \in {"calling", "pending"}
  /\ ~disconnected
  /\ parentAlive[p]
  /\ LET nextParentAlive == [parentAlive EXCEPT ![p] = FALSE]
         sharedAllDead ==
           IF phase = "calling"
           THEN \A q \in Parents : ~nextParentAlive[q]
           ELSE pendingRows # {} /\ (\A r \in pendingRows : ~nextParentAlive[ParentOf(r)])
     IN /\ parentAlive' = nextParentAlive
        /\ rowAborted' = [r \in Rows |-> IF ParentOf(r) = p /\ rowReg[r] THEN TRUE ELSE rowAborted[r]]
        /\ rowReg' = [r \in Rows |-> IF ParentOf(r) = p THEN FALSE ELSE rowReg[r]]
        /\ sharedAborted' = IF sharedReg /\ sharedAllDead THEN TRUE ELSE sharedAborted
        /\ sharedReg' = IF sharedReg /\ sharedAllDead THEN FALSE ELSE sharedReg
  /\ UNCHANGED <<phase, loopIdx, disconnected, rowState, pendingRows>>

Disconnect ==
  /\ phase \in {"calling", "pending"}
  /\ ~disconnected
  /\ disconnected' = TRUE
  /\ rowAborted' = [r \in Rows |-> IF rowReg[r] THEN TRUE ELSE rowAborted[r]]
  /\ rowReg' = [r \in Rows |-> FALSE]
  /\ sharedAborted' = IF sharedReg THEN TRUE ELSE sharedAborted
  /\ sharedReg' = FALSE
  /\ UNCHANGED <<phase, loopIdx, parentAlive, rowState, pendingRows>>

BatchResolve ==
  /\ phase = "calling"
  /\ phase' = "loop"
  /\ loopIdx' = 1
  /\ rowReg' = rowReg
  /\ UNCHANGED <<disconnected, parentAlive, rowState, rowAborted, pendingRows, sharedReg, sharedAborted>>

ProcessRow(outcome) ==
  /\ phase = "loop"
  /\ loopIdx \in Rows
  /\ outcome \in {"syncOk", "syncFail", "pending"}
  /\ LET r == loopIdx
     IN IF ~RowAlive(r) THEN
          /\ rowState' = [rowState EXCEPT ![r] = "dead"]
          /\ rowReg' = [rowReg EXCEPT ![r] = FALSE]
          /\ loopIdx' = loopIdx + 1
          /\ UNCHANGED <<phase, disconnected, parentAlive, rowAborted, pendingRows, sharedReg, sharedAborted>>
        ELSE IF outcome = "pending" THEN
          /\ rowState' = [rowState EXCEPT ![r] = "pending"]
          /\ pendingRows' = pendingRows \cup {r}
          /\ loopIdx' = loopIdx + 1
          /\ UNCHANGED <<phase, disconnected, parentAlive, rowReg, rowAborted, sharedReg, sharedAborted>>
        ELSE IF outcome = "syncOk" THEN
          /\ rowState' = [rowState EXCEPT ![r] = "settled"]
          /\ rowReg' = [rowReg EXCEPT ![r] = FALSE]
          /\ loopIdx' = loopIdx + 1
          /\ UNCHANGED <<phase, disconnected, parentAlive, rowAborted, pendingRows, sharedReg, sharedAborted>>
        ELSE
          LET p == ParentOf(r)
              nextParentAlive == [parentAlive EXCEPT ![p] = FALSE]
              allParentsDead == \A q \in Parents : ~nextParentAlive[q]
          IN /\ rowState' = [rowState EXCEPT ![r] = "failed"]
             /\ parentAlive' = nextParentAlive
             /\ rowAborted' = [j \in Rows |-> IF j # r /\ ParentOf(j) = p /\ rowReg[j] THEN TRUE ELSE rowAborted[j]]
             /\ rowReg' = [j \in Rows |-> IF ParentOf(j) = p THEN FALSE ELSE rowReg[j]]
             /\ sharedAborted' = IF sharedReg /\ allParentsDead THEN TRUE ELSE sharedAborted
             /\ sharedReg' = IF sharedReg /\ allParentsDead THEN FALSE ELSE sharedReg
             /\ loopIdx' = loopIdx + 1
             /\ UNCHANGED <<phase, disconnected, pendingRows>>

FinalizeShared ==
  /\ phase = "loop"
  /\ loopIdx = 4
  /\ IF pendingRows = {} THEN
       /\ sharedReg' = FALSE
       /\ phase' = "done"
       /\ UNCHANGED <<loopIdx, disconnected, parentAlive, rowState, rowReg, rowAborted, pendingRows, sharedAborted>>
     ELSE
       LET allPendingDead == \A r \in pendingRows : ~RowAlive(r)
       IN /\ sharedAborted' = IF sharedReg /\ allPendingDead THEN TRUE ELSE sharedAborted
          /\ sharedReg' = IF sharedReg /\ allPendingDead THEN FALSE ELSE sharedReg
          /\ phase' = "pending"
          /\ UNCHANGED <<loopIdx, disconnected, parentAlive, rowState, rowReg, rowAborted, pendingRows>>

SettlePendingRow(r, failParent) ==
  /\ phase = "pending"
  /\ r \in pendingRows
  /\ failParent \in BOOLEAN
  /\ LET rem == pendingRows \ {r}
         isFail == failParent /\ RowAlive(r)
         p == ParentOf(r)
         nextParentAlive == IF isFail THEN [parentAlive EXCEPT ![p] = FALSE] ELSE parentAlive
         remAllDead == rem # {} /\ (\A j \in rem : disconnected \/ ~nextParentAlive[ParentOf(j)])
     IN /\ pendingRows' = rem
        /\ rowState' = [rowState EXCEPT ![r] = IF ~RowAlive(r) THEN "dead" ELSE IF isFail THEN "failed" ELSE "settled"]
        /\ parentAlive' = nextParentAlive
        /\ rowAborted' = [j \in Rows |-> IF isFail /\ j # r /\ ParentOf(j) = p /\ rowReg[j] THEN TRUE ELSE rowAborted[j]]
        /\ rowReg' = [j \in Rows |-> IF j = r \/ (isFail /\ ParentOf(j) = p) THEN FALSE ELSE rowReg[j]]
        /\ sharedAborted' = IF sharedReg /\ remAllDead THEN TRUE ELSE sharedAborted
        /\ sharedReg' = IF rem = {} \/ (sharedReg /\ remAllDead) THEN FALSE ELSE sharedReg
        /\ phase' = IF rem = {} THEN "done" ELSE "pending"
  /\ UNCHANGED <<loopIdx, disconnected>>

Next ==
  \/ (\E p \in Parents : CancelParent(p))
  \/ Disconnect
  \/ BatchResolve
  \/ (\E o \in {"syncOk", "syncFail", "pending"} : ProcessRow(o))
  \/ FinalizeShared
  \/ (\E r \in Rows, f \in BOOLEAN : SettlePendingRow(r, f))

Spec == Init /\ [][Next]_Vars /\ WF_Vars(Next)

\* @ref LLP 0023#batch-signal-lifetime
PerRowLiveUntilSettled ==
  phase = "pending" =>
    \A r \in pendingRows :
      IF RowAlive(r) THEN rowReg[r] /\ ~rowAborted[r]
      ELSE rowAborted[r] /\ ~rowReg[r]

\* @ref LLP 0023#batch-signal-lifetime
PerRowReleasedOnSettle ==
  /\ \A r \in Rows : rowState[r] \in {"settled", "failed"} => (~rowReg[r] /\ ~rowAborted[r])
  /\ (phase = "done" => \A r \in Rows : ~rowReg[r])

\* @ref LLP 0023#batch-signal-lifetime
SharedAbortsWhenPendingDead ==
  (phase = "pending" /\ pendingRows # {} /\ (\A r \in pendingRows : ~RowAlive(r))) =>
    (sharedAborted /\ ~sharedReg)

\* @ref LLP 0023#batch-signal-lifetime
SharedNoPrematureAbort ==
  /\ (phase = "calling" /\ ~disconnected /\ (\E p \in Parents : parentAlive[p])) => ~sharedAborted
  /\ (phase = "pending" /\ ~disconnected /\ (\E r \in pendingRows : RowAlive(r))) => ~sharedAborted

\* @ref LLP 0023#batch-signal-lifetime
SharedCleanUnregister ==
  /\ (phase = "done" => ~sharedReg)
  /\ (phase = "done" /\ AllParentsAlive => ~sharedAborted)

\* @ref LLP 0023#batch-signal-lifetime
EventuallyDone == <>(phase = "done")
====
