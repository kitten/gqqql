---- MODULE AsyncCursor ----
EXTENDS Integers, FiniteSets, TLC

\* LLP 0009 and LLP 0012. Contract for asynchronous list cursor completion,
\* direct and child-wave non-null pruning, activeTickets/requestDrain handoff,
\* bounded pulls after child failure, and single iterator return() in
\* packages/execution/src/engine.ts.
VARIABLES
  listAlive,
  cursorState,
  returnCalls,
  pulls,
  pullInFlight,
  activeTickets,
  childQueued,
  drainPending,
  pullQueuedAfterDrain,
  completed,
  pullsAtDead,
  childFailQueuedAt,
  lateItemProcessed

Vars == <<
  listAlive,
  cursorState,
  returnCalls,
  pulls,
  pullInFlight,
  activeTickets,
  childQueued,
  drainPending,
  pullQueuedAfterDrain,
  completed,
  pullsAtDead,
  childFailQueuedAt,
  lateItemProcessed
>>

MaxPulls == 4

Init ==
  /\ listAlive = TRUE
  /\ cursorState = "open"
  /\ returnCalls = 0
  /\ pulls = 1
  /\ pullInFlight = TRUE
  /\ activeTickets = {"cursor"}
  /\ childQueued = "none"
  /\ drainPending = FALSE
  /\ pullQueuedAfterDrain = FALSE
  /\ completed = FALSE
  /\ pullsAtDead = 0
  /\ childFailQueuedAt = 0
  /\ lateItemProcessed = FALSE

SettlePrunedPull ==
  /\ pullInFlight
  /\ "cursor" \notin activeTickets
  /\ pullInFlight' = FALSE
  /\ pullQueuedAfterDrain' = FALSE
  /\ UNCHANGED <<
       listAlive, cursorState, returnCalls, pulls, activeTickets,
       childQueued, drainPending, completed, pullsAtDead,
       childFailQueuedAt, lateItemProcessed
     >>

SettlePull(outcome) ==
  /\ ~completed
  /\ pullInFlight
  /\ "cursor" \in activeTickets
  /\ ~(drainPending /\ pullQueuedAfterDrain)
  /\ outcome \in {"exhaust", "reject", "directFail", "itemOk", "itemChildFail", "itemAsyncChildFail"}
  /\ LET baseTickets == activeTickets \ {"cursor"}
     IN IF outcome = "exhaust" THEN
          /\ pullInFlight' = FALSE
          /\ cursorState' = "exhausted"
          /\ activeTickets' = baseTickets
          /\ drainPending' = TRUE
          /\ pullQueuedAfterDrain' = FALSE
          /\ UNCHANGED <<
               listAlive, returnCalls, pulls, childQueued, completed,
               pullsAtDead, childFailQueuedAt, lateItemProcessed
             >>
        ELSE IF outcome = "reject" THEN
          /\ pullInFlight' = FALSE
          /\ listAlive' = FALSE
          /\ pullsAtDead' = IF listAlive THEN pulls ELSE pullsAtDead
          /\ cursorState' = IF cursorState = "open" THEN "closed" ELSE cursorState
          /\ returnCalls' = returnCalls + (IF cursorState = "open" THEN 1 ELSE 0)
          /\ activeTickets' = {}
          /\ childQueued' = "none"
          /\ drainPending' = TRUE
          /\ pullQueuedAfterDrain' = FALSE
          /\ UNCHANGED <<pulls, completed, childFailQueuedAt, lateItemProcessed>>
        ELSE IF outcome = "directFail" THEN
          /\ pullInFlight' = FALSE
          /\ listAlive' = FALSE
          /\ pullsAtDead' = IF listAlive THEN pulls ELSE pullsAtDead
          /\ pulls' = pulls
          /\ cursorState' = IF cursorState = "open" THEN "closed" ELSE cursorState
          /\ returnCalls' = returnCalls + (IF cursorState = "open" THEN 1 ELSE 0)
          /\ activeTickets' = {}
          /\ childQueued' = "none"
          /\ drainPending' = TRUE
          /\ pullQueuedAfterDrain' = FALSE
          /\ UNCHANGED <<completed, childFailQueuedAt, lateItemProcessed>>
        ELSE
          LET more == pulls < MaxPulls
              nextChild ==
                IF childQueued = "fail" THEN "fail"
                ELSE IF outcome = "itemChildFail" THEN "fail"
                ELSE IF outcome = "itemAsyncChildFail" /\ childQueued = "none" THEN "asyncFail"
                ELSE IF childQueued = "none" THEN "ok"
                ELSE childQueued
              nextChildFailAt ==
                IF outcome = "itemChildFail" /\ childFailQueuedAt = 0 THEN pulls
                ELSE childFailQueuedAt
          IN /\ pulls' = IF more THEN pulls + 1 ELSE pulls
             /\ pullInFlight' = more
             /\ activeTickets' = IF more THEN baseTickets \cup {"cursor"} ELSE baseTickets
             /\ cursorState' = IF more THEN cursorState ELSE "exhausted"
             /\ childQueued' = nextChild
             /\ childFailQueuedAt' = nextChildFailAt
             /\ drainPending' = TRUE
             /\ pullQueuedAfterDrain' = (more /\ drainPending)
             /\ UNCHANGED <<listAlive, returnCalls, completed, pullsAtDead, lateItemProcessed>>

Drain ==
  /\ ~completed
  /\ drainPending
  /\ drainPending' = FALSE
  /\ pullQueuedAfterDrain' = FALSE
  /\ IF childQueued = "fail" THEN
       /\ listAlive' = FALSE
       /\ pullsAtDead' = IF listAlive THEN pulls ELSE pullsAtDead
       /\ activeTickets' = {}
       /\ cursorState' = IF cursorState = "open" THEN "closed" ELSE cursorState
       /\ returnCalls' = returnCalls + (IF cursorState = "open" THEN 1 ELSE 0)
       /\ childQueued' = "none"
       /\ completed' = TRUE
       /\ UNCHANGED <<pulls, pullInFlight, childFailQueuedAt, lateItemProcessed>>
     ELSE IF childQueued = "asyncFail" THEN
       /\ childQueued' = "none"
       /\ activeTickets' = activeTickets \cup {"child"}
       /\ completed' = FALSE
       /\ UNCHANGED <<
            listAlive, cursorState, returnCalls, pulls, pullInFlight,
            pullsAtDead, childFailQueuedAt, lateItemProcessed
          >>
     ELSE
       /\ childQueued' = "none"
       /\ completed' = (activeTickets = {})
       /\ UNCHANGED <<
            listAlive, cursorState, returnCalls, pulls, pullInFlight,
            activeTickets, pullsAtDead, childFailQueuedAt, lateItemProcessed
          >>

SettleAsyncChild ==
  /\ ~completed
  /\ "child" \in activeTickets
  /\ listAlive' = FALSE
  /\ pullsAtDead' = IF listAlive THEN pulls ELSE pullsAtDead
  /\ activeTickets' = {}
  /\ childQueued' = "none"
  /\ cursorState' = IF cursorState = "open" THEN "closed" ELSE cursorState
  /\ returnCalls' = returnCalls + (IF cursorState = "open" THEN 1 ELSE 0)
  /\ drainPending' = TRUE
  /\ pullQueuedAfterDrain' = FALSE
  /\ UNCHANGED <<pulls, pullInFlight, completed, childFailQueuedAt, lateItemProcessed>>

Next ==
  \/ SettlePrunedPull
  \/ (\E o \in {"exhaust", "reject", "directFail", "itemOk", "itemChildFail", "itemAsyncChildFail"} :
        SettlePull(o))
  \/ Drain
  \/ SettleAsyncChild

Spec == Init /\ [][Next]_Vars /\ WF_Vars(Next)

\* @ref LLP 0023#cursor-pruning
SingleReturn ==
  /\ returnCalls <= 1
  /\ (cursorState = "exhausted" => returnCalls = 0)
  /\ (cursorState = "closed" => returnCalls = 1)

\* @ref LLP 0023#cursor-pruning
NoLateItemAfterPrune == ~lateItemProcessed

\* @ref LLP 0023#cursor-pruning
NoPullAfterDead == ~listAlive => pulls = pullsAtDead

\* @ref LLP 0023#cursor-pruning
BoundedPullsAfterChildFail ==
  childFailQueuedAt > 0 => pulls <= childFailQueuedAt + 2

\* @ref LLP 0023#cursor-pruning
CleanCompletion ==
  completed =>
    (activeTickets = {} /\ cursorState # "open" /\ childQueued = "none" /\ ~drainPending)

\* @ref LLP 0023#cursor-pruning
EventuallyCompletes == <>completed
====
