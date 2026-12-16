---- MODULE IncrementalLifecycle ----
EXTENDS Integers, FiniteSets, TLC

\* LLP 0010 and LLP 0012. Contract for concurrent invalidation, pruned async
\* stream reads, lookahead fatal propagation, deadline folding, and flush-window
\* release in packages/execution/src/incremental.ts.
VARIABLES
  streamFirst,
  demand,
  started,
  aborted,
  deadline,
  flushState,
  fatal,
  deferState,
  deferRejected,
  deferTimedOutWithChild,
  streamState,
  streamInFlight,
  streamPruned,
  streamSettledCleanEnd,
  streamSettledSourceErr,
  streamBatchInvalidated,
  streamStartedWhileBlocked,
  streamResolversAfterPrune,
  otherState,
  cursorOpen,
  wireDone,
  wireStreamTimedOut,
  wireStreamCleanEnd,
  wireStreamSourceErr,
  wireDeferChildFolded,
  wireStreamChildFolded

Vars == <<
  streamFirst,
  demand,
  started,
  aborted,
  deadline,
  flushState,
  fatal,
  deferState,
  deferRejected,
  deferTimedOutWithChild,
  streamState,
  streamInFlight,
  streamPruned,
  streamSettledCleanEnd,
  streamSettledSourceErr,
  streamBatchInvalidated,
  streamStartedWhileBlocked,
  streamResolversAfterPrune,
  otherState,
  cursorOpen,
  wireDone,
  wireStreamTimedOut,
  wireStreamCleanEnd,
  wireStreamSourceErr,
  wireDeferChildFolded,
  wireStreamChildFolded
>>

DeferReady == deferState \in {"ok", "fail", "timeout"}
StreamBuffered ==
  streamState \in {"bufEmptyEnd", "bufSourceErr", "bufItemWithChild", "bufFailedBatchWithChild"}
OtherReady == otherState = "ok"
HasReady == DeferReady \/ StreamBuffered \/ OtherReady

DeferSettled == deferState \in {"ok", "fail", "timeout", "published"}
StreamSettled ==
  streamState \in {"bufEmptyEnd", "bufSourceErr", "bufItemWithChild", "bufFailedBatchWithChild", "pruned", "published"}
OtherSettled == otherState \in {"ok", "published"}
AllActiveSettled == DeferSettled /\ StreamSettled /\ OtherSettled

HasInvalidatingFailure ==
  deferState = "fail" \/
  deferState = "timeout" \/
  streamState \in {"bufSourceErr", "bufFailedBatchWithChild"}

BlockedByDefer ==
  ~streamFirst /\ deferState \in {"queued", "running", "fail"}

Init ==
  /\ streamFirst \in BOOLEAN
  /\ demand = FALSE
  /\ started = FALSE
  /\ aborted = FALSE
  /\ deadline = FALSE
  /\ flushState = "idle"
  /\ fatal = "none"
  /\ deferState = "queued"
  /\ deferRejected = FALSE
  /\ deferTimedOutWithChild = FALSE
  /\ streamState = "queued"
  /\ streamInFlight = FALSE
  /\ streamPruned = FALSE
  /\ streamSettledCleanEnd = FALSE
  /\ streamSettledSourceErr = FALSE
  /\ streamBatchInvalidated = FALSE
  /\ streamStartedWhileBlocked = FALSE
  /\ streamResolversAfterPrune = FALSE
  /\ otherState = "queued"
  /\ cursorOpen = TRUE
  /\ wireDone = FALSE
  /\ wireStreamTimedOut = FALSE
  /\ wireStreamCleanEnd = FALSE
  /\ wireStreamSourceErr = FALSE
  /\ wireDeferChildFolded = FALSE
  /\ wireStreamChildFolded = FALSE

Request ==
  \/ /\ ~aborted /\ ~demand /\ ~wireDone
     /\ demand' = TRUE
     /\ started' = TRUE
     /\ UNCHANGED <<
          streamFirst, aborted, deadline, flushState, fatal, deferState, deferRejected,
          deferTimedOutWithChild, streamState, streamInFlight, streamPruned,
          streamSettledCleanEnd, streamSettledSourceErr, streamBatchInvalidated,
          streamStartedWhileBlocked, streamResolversAfterPrune, otherState,
          cursorOpen, wireDone, wireStreamTimedOut, wireStreamCleanEnd,
          wireStreamSourceErr, wireDeferChildFolded, wireStreamChildFolded
        >>
  \/ /\ aborted /\ fatal = "stored"
     /\ fatal' = "delivered"
     /\ wireDone' = TRUE
     /\ UNCHANGED <<
          streamFirst, demand, started, aborted, deadline, flushState, deferState, deferRejected,
          deferTimedOutWithChild, streamState, streamInFlight, streamPruned,
          streamSettledCleanEnd, streamSettledSourceErr, streamBatchInvalidated,
          streamStartedWhileBlocked, streamResolversAfterPrune, otherState,
          cursorOpen, wireStreamTimedOut, wireStreamCleanEnd, wireStreamSourceErr,
          wireDeferChildFolded, wireStreamChildFolded
        >>

Return ==
  /\ ~wireDone
  /\ (~aborted \/ fatal = "stored")
  /\ aborted' = TRUE
  /\ demand' = FALSE
  /\ flushState' = "idle"
  /\ cursorOpen' = FALSE
  /\ fatal' = IF fatal = "stored" THEN "cleared" ELSE fatal
  /\ wireDone' = TRUE
  /\ UNCHANGED <<
       streamFirst, started, deadline, deferState, deferRejected, deferTimedOutWithChild,
       streamState, streamInFlight, streamPruned, streamSettledCleanEnd,
       streamSettledSourceErr, streamBatchInvalidated, streamStartedWhileBlocked,
       streamResolversAfterPrune, otherState, wireStreamTimedOut, wireStreamCleanEnd,
       wireStreamSourceErr, wireDeferChildFolded, wireStreamChildFolded
     >>

StartDeferA ==
  /\ ~aborted /\ ~deadline /\ (demand \/ started)
  /\ deferState = "queued"
  /\ deferState' = "running"
  /\ UNCHANGED <<
       streamFirst, demand, started, aborted, deadline, flushState, fatal, deferRejected,
       deferTimedOutWithChild, streamState, streamInFlight, streamPruned,
       streamSettledCleanEnd, streamSettledSourceErr, streamBatchInvalidated,
       streamStartedWhileBlocked, streamResolversAfterPrune, otherState,
       cursorOpen, wireDone, wireStreamTimedOut, wireStreamCleanEnd,
       wireStreamSourceErr, wireDeferChildFolded, wireStreamChildFolded
     >>

StartOther ==
  /\ ~aborted /\ ~deadline /\ (demand \/ started)
  /\ otherState = "queued"
  /\ otherState' = "running"
  /\ UNCHANGED <<
       streamFirst, demand, started, aborted, deadline, flushState, fatal, deferState,
       deferRejected, deferTimedOutWithChild, streamState, streamInFlight, streamPruned,
       streamSettledCleanEnd, streamSettledSourceErr, streamBatchInvalidated,
       streamStartedWhileBlocked, streamResolversAfterPrune, cursorOpen, wireDone,
       wireStreamTimedOut, wireStreamCleanEnd, wireStreamSourceErr,
       wireDeferChildFolded, wireStreamChildFolded
     >>

StartStream ==
  /\ ~aborted /\ ~deadline /\ (demand \/ started)
  /\ streamState = "queued" /\ ~streamInFlight
  /\ ~BlockedByDefer
  /\ streamState' = "reading"
  /\ streamInFlight' = TRUE
  /\ streamStartedWhileBlocked' = (streamStartedWhileBlocked \/ BlockedByDefer)
  /\ UNCHANGED <<
       streamFirst, demand, started, aborted, deadline, flushState, fatal, deferState,
       deferRejected, deferTimedOutWithChild, streamPruned, streamSettledCleanEnd,
       streamSettledSourceErr, streamBatchInvalidated, streamResolversAfterPrune,
       otherState, cursorOpen, wireDone, wireStreamTimedOut, wireStreamCleanEnd,
       wireStreamSourceErr, wireDeferChildFolded, wireStreamChildFolded
     >>

SettleDeferA(outcome) ==
  /\ ~aborted /\ deferState = "running"
  /\ outcome \in (IF deferRejected THEN {"ok", "fail", "timeout"} ELSE {"ok", "fail", "timeout", "reject"})
  /\ IF outcome = "reject" THEN
       /\ deferRejected' = TRUE
       /\ deferState' = "queued"
       /\ aborted' = TRUE
       /\ flushState' = "idle"
       /\ cursorOpen' = FALSE
       /\ demand' = FALSE
       /\ fatal' = IF demand THEN "delivered" ELSE "stored"
       /\ wireDone' = demand
       /\ UNCHANGED <<
            streamFirst, started, deadline, deferTimedOutWithChild, streamState,
            streamInFlight, streamPruned, streamSettledCleanEnd, streamSettledSourceErr,
            streamBatchInvalidated, streamStartedWhileBlocked, streamResolversAfterPrune,
            otherState, wireStreamTimedOut, wireStreamCleanEnd, wireStreamSourceErr,
            wireDeferChildFolded, wireStreamChildFolded
          >>
     ELSE
       LET allSettled == StreamSettled /\ OtherSettled
       IN /\ deferState' = outcome
          /\ flushState' = IF outcome \in {"fail", "timeout"} \/ allSettled THEN "idle" ELSE flushState
          /\ UNCHANGED <<
               streamFirst, demand, started, aborted, deadline, fatal, deferRejected,
               deferTimedOutWithChild, streamState, streamInFlight, streamPruned,
               streamSettledCleanEnd, streamSettledSourceErr, streamBatchInvalidated,
               streamStartedWhileBlocked, streamResolversAfterPrune, otherState,
               cursorOpen, wireDone, wireStreamTimedOut, wireStreamCleanEnd,
               wireStreamSourceErr, wireDeferChildFolded, wireStreamChildFolded
             >>

SettleOther ==
  /\ ~aborted /\ otherState = "running"
  /\ otherState' = "ok"
  /\ flushState' = IF DeferSettled /\ StreamSettled THEN "idle" ELSE flushState
  /\ UNCHANGED <<
       streamFirst, demand, started, aborted, deadline, fatal, deferState, deferRejected,
       deferTimedOutWithChild, streamState, streamInFlight, streamPruned,
       streamSettledCleanEnd, streamSettledSourceErr, streamBatchInvalidated,
       streamStartedWhileBlocked, streamResolversAfterPrune, cursorOpen, wireDone,
       wireStreamTimedOut, wireStreamCleanEnd, wireStreamSourceErr,
       wireDeferChildFolded, wireStreamChildFolded
     >>

SettleStream(outcome) ==
  /\ streamInFlight
  /\ outcome \in {"bufEmptyEnd", "bufSourceErr", "bufItemWithChild", "bufFailedBatchWithChild"}
  /\ streamInFlight' = FALSE
  /\ IF aborted \/ streamState = "pruned" THEN
       UNCHANGED <<
         streamFirst, demand, started, aborted, deadline, flushState, fatal, deferState,
         deferRejected, deferTimedOutWithChild, streamState, streamPruned,
         streamSettledCleanEnd, streamSettledSourceErr, streamBatchInvalidated,
         streamStartedWhileBlocked, streamResolversAfterPrune, otherState,
         cursorOpen, wireDone, wireStreamTimedOut, wireStreamCleanEnd,
         wireStreamSourceErr, wireDeferChildFolded, wireStreamChildFolded
       >>
     ELSE
       LET terminal == outcome \in {"bufEmptyEnd", "bufSourceErr", "bufFailedBatchWithChild"}
           invalidating == outcome \in {"bufSourceErr", "bufFailedBatchWithChild"}
           allSettled == DeferSettled /\ OtherSettled
       IN /\ streamState' = outcome
          /\ cursorOpen' = IF terminal THEN FALSE ELSE cursorOpen
          /\ streamSettledCleanEnd' = (streamSettledCleanEnd \/ outcome = "bufEmptyEnd")
          /\ streamSettledSourceErr' = (streamSettledSourceErr \/ outcome = "bufSourceErr")
          /\ flushState' = IF invalidating \/ allSettled THEN "idle" ELSE flushState
          /\ UNCHANGED <<
               streamFirst, demand, started, aborted, deadline, fatal, deferState,
               deferRejected, deferTimedOutWithChild, streamPruned, streamBatchInvalidated,
               streamStartedWhileBlocked, streamResolversAfterPrune, otherState, wireDone,
               wireStreamTimedOut, wireStreamCleanEnd, wireStreamSourceErr,
               wireDeferChildFolded, wireStreamChildFolded
             >>

ArmFlushWindow ==
  /\ ~aborted /\ demand /\ ~deadline /\ flushState = "idle"
  /\ HasReady /\ ~AllActiveSettled /\ ~HasInvalidatingFailure
  /\ flushState' = "armed"
  /\ UNCHANGED <<
       streamFirst, demand, started, aborted, deadline, fatal, deferState, deferRejected,
       deferTimedOutWithChild, streamState, streamInFlight, streamPruned,
       streamSettledCleanEnd, streamSettledSourceErr, streamBatchInvalidated,
       streamStartedWhileBlocked, streamResolversAfterPrune, otherState,
       cursorOpen, wireDone, wireStreamTimedOut, wireStreamCleanEnd,
       wireStreamSourceErr, wireDeferChildFolded, wireStreamChildFolded
     >>

FlushFire ==
  /\ flushState = "armed"
  /\ flushState' = "fired"
  /\ UNCHANGED <<
       streamFirst, demand, started, aborted, deadline, fatal, deferState, deferRejected,
       deferTimedOutWithChild, streamState, streamInFlight, streamPruned,
       streamSettledCleanEnd, streamSettledSourceErr, streamBatchInvalidated,
       streamStartedWhileBlocked, streamResolversAfterPrune, otherState,
       cursorOpen, wireDone, wireStreamTimedOut, wireStreamCleanEnd,
       wireStreamSourceErr, wireDeferChildFolded, wireStreamChildFolded
     >>

DeadlineExpire ==
  /\ ~aborted /\ ~deadline /\ ~wireDone /\ started
  /\ deadline' = TRUE
  /\ flushState' = "idle"
  /\ UNCHANGED <<
       streamFirst, demand, started, aborted, fatal, deferState, deferRejected,
       deferTimedOutWithChild, streamState, streamInFlight, streamPruned,
       streamSettledCleanEnd, streamSettledSourceErr, streamBatchInvalidated,
       streamStartedWhileBlocked, streamResolversAfterPrune, otherState,
       cursorOpen, wireDone, wireStreamTimedOut, wireStreamCleanEnd,
       wireStreamSourceErr, wireDeferChildFolded, wireStreamChildFolded
     >>

Publish ==
  /\ ~aborted /\ demand /\ ~deadline /\ flushState # "armed" /\ HasReady
  /\ LET invalidatesMe == deferState = "fail"
         deferTimed == deferState = "timeout"
         pruneStream == invalidatesMe /\ streamState \notin {"published", "pruned"}
         publishStream == ~invalidatesMe /\ StreamBuffered
         nextDefer == IF DeferReady THEN "published" ELSE deferState
         nextStream == IF pruneStream THEN "pruned"
                       ELSE IF publishStream THEN "published"
                       ELSE streamState
         nextOther == IF OtherReady THEN "published" ELSE otherState
         done == nextDefer = "published" /\
                 nextStream \in {"published", "pruned"} /\
                 nextOther = "published"
     IN /\ deferState' = nextDefer
        /\ streamState' = nextStream
        /\ otherState' = nextOther
        /\ streamPruned' = (streamPruned \/ pruneStream)
        /\ cursorOpen' = IF pruneStream \/ publishStream \/ done THEN FALSE ELSE cursorOpen
        /\ deferTimedOutWithChild' = (deferTimedOutWithChild \/ deferTimed)
        /\ wireDeferChildFolded' = (wireDeferChildFolded \/ deferTimed)
        /\ wireStreamCleanEnd' = (wireStreamCleanEnd \/ (publishStream /\ streamState = "bufEmptyEnd"))
        /\ wireStreamSourceErr' = (wireStreamSourceErr \/ (publishStream /\ streamState = "bufSourceErr"))
        /\ demand' = FALSE
        /\ flushState' = "idle"
        /\ wireDone' = done
        /\ aborted' = done
        /\ UNCHANGED <<
             streamFirst, started, deadline, fatal, deferRejected,
             streamInFlight, streamSettledCleanEnd, streamSettledSourceErr,
             streamBatchInvalidated, streamStartedWhileBlocked,
             streamResolversAfterPrune, wireStreamTimedOut, wireStreamChildFolded
           >>

CompleteTimedOut ==
  /\ ~aborted /\ demand /\ deadline /\ ~wireDone
  /\ LET invalidatesMe == deferState = "fail"
         deferHasChild == deferState \in {"ok", "timeout"}
         streamActive == streamState \notin {"published", "pruned"}
         pruneStream == invalidatesMe /\ streamActive
         drainStream == ~invalidatesMe /\ streamActive
         batchInv == drainStream /\ streamState = "bufFailedBatchWithChild"
         streamClean == drainStream /\ streamState = "bufEmptyEnd"
         streamSrcErr == drainStream /\ streamState = "bufSourceErr"
         streamFold == drainStream /\ streamState = "bufItemWithChild"
         streamTime == drainStream /\ streamState \in {"queued", "reading", "bufItemWithChild"}
     IN /\ deferState' = "published"
        /\ streamState' = IF streamState = "pruned" \/ pruneStream THEN "pruned" ELSE "published"
        /\ otherState' = "published"
        /\ streamPruned' = (streamPruned \/ pruneStream)
        /\ deferTimedOutWithChild' = (deferTimedOutWithChild \/ deferHasChild)
        /\ streamBatchInvalidated' = (streamBatchInvalidated \/ batchInv)
        /\ wireDeferChildFolded' = (wireDeferChildFolded \/ deferHasChild)
        /\ wireStreamChildFolded' = (wireStreamChildFolded \/ streamFold)
        /\ wireStreamCleanEnd' = (wireStreamCleanEnd \/ streamClean)
        /\ wireStreamSourceErr' = (wireStreamSourceErr \/ streamSrcErr)
        /\ wireStreamTimedOut' = (wireStreamTimedOut \/ streamTime)
        /\ demand' = FALSE
        /\ flushState' = "idle"
        /\ cursorOpen' = FALSE
        /\ wireDone' = TRUE
        /\ aborted' = TRUE
        /\ UNCHANGED <<
             streamFirst, started, deadline, fatal, deferRejected, streamInFlight,
             streamSettledCleanEnd, streamSettledSourceErr, streamStartedWhileBlocked,
             streamResolversAfterPrune
           >>

Next ==
  \/ Request
  \/ Return
  \/ StartDeferA
  \/ StartOther
  \/ StartStream
  \/ (\E o \in {"ok", "fail", "timeout", "reject"} : SettleDeferA(o))
  \/ SettleOther
  \/ (\E o \in {"bufEmptyEnd", "bufSourceErr", "bufItemWithChild", "bufFailedBatchWithChild"} : SettleStream(o))
  \/ ArmFlushWindow
  \/ FlushFire
  \/ DeadlineExpire
  \/ Publish
  \/ CompleteTimedOut

Spec == Init /\ [][Next]_Vars /\ WF_Vars(Next)

NoBlockedStreamStart == ~streamStartedWhileBlocked

NoPrunedStreamExecution == ~streamResolversAfterPrune

NoDroppedLookaheadFatal ==
  deferRejected => (aborted /\ fatal \in {"stored", "delivered", "cleared"})

PreservesSettledStreamOnTimeout ==
  (wireDone /\ streamState = "published") =>
    /\ (streamSettledCleanEnd => (~wireStreamTimedOut /\ wireStreamCleanEnd))
    /\ (streamSettledSourceErr => (~wireStreamTimedOut /\ wireStreamSourceErr))

FoldsSettledChildrenOnTimeout ==
  (wireDone /\ deferTimedOutWithChild) => wireDeferChildFolded

NoFoldAfterStreamInvalidation ==
  streamBatchInvalidated => ~wireStreamChildFolded

FlushWindowBounded ==
  flushState = "armed" => (~aborted /\ ~deadline /\ ~AllActiveSettled /\ ~HasInvalidatingFailure)

EventuallyTerminates ==
  <>(wireDone /\ ~streamInFlight /\ ~cursorOpen /\ flushState # "armed" /\ fatal # "stored")
====
