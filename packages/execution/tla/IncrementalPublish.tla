---- MODULE IncrementalPublish ----
EXTENDS Integers, FiniteSets, TLC

\* LLP 0010, LLP 0012 and LLP 0023. Contract for nested @defer/@stream
\* coalescing, maxPendingIncremental dynamic inlining, parent null-bubbling
\* pruning of staged/pending/buffered children, and delivery deadline expiry
\* in packages/execution/src/incremental.ts and packages/execution/src/engine.ts.
VARIABLES
  phase,
  cap,
  streamBounded,
  streamOpened,
  reserved,
  pending,
  announced,
  parentState,
  siblingState,
  childState,
  streamState,
  cursorOpen,
  deadline,
  boxInvalidated,
  wireParentPatch,
  wireStreamPatchAfterPrune,
  wireChildAfterInvalidation,
  hadStagedOnTimeout,
  wireChildrenFolded,
  wireAnnouncedOnTimeout,
  wireTimedOut

Vars == <<
  phase,
  cap,
  streamBounded,
  streamOpened,
  reserved,
  pending,
  announced,
  parentState,
  siblingState,
  childState,
  streamState,
  cursorOpen,
  deadline,
  boxInvalidated,
  wireParentPatch,
  wireStreamPatchAfterPrune,
  wireChildAfterInvalidation,
  hadStagedOnTimeout,
  wireChildrenFolded,
  wireAnnouncedOnTimeout,
  wireTimedOut
>>

StagedCount ==
  (IF childState = "staged" THEN 1 ELSE 0) +
  (IF streamState = "staged" THEN 1 ELSE 0)

HasStaged == childState = "staged" \/ streamState = "staged"

ParentReady == parentState \in {"settledOk", "settledFail", "settledTimeout"}
SiblingReady == siblingState \in {"settledOk", "settledFail"}
ChildReady == childState \in {"settledOk", "settledFail"}
StreamReady == streamState = "buffered"

Init ==
  /\ phase = "init"
  /\ cap \in {1, 2, 4}
  /\ streamBounded \in BOOLEAN
  /\ streamOpened = FALSE
  /\ reserved = 0
  /\ pending = {}
  /\ announced = {}
  /\ parentState = "init"
  /\ siblingState = "init"
  /\ childState = "none"
  /\ streamState = "none"
  /\ cursorOpen = FALSE
  /\ deadline = FALSE
  /\ boxInvalidated = FALSE
  /\ wireParentPatch = FALSE
  /\ wireStreamPatchAfterPrune = FALSE
  /\ wireChildAfterInvalidation = FALSE
  /\ hadStagedOnTimeout = FALSE
  /\ wireChildrenFolded = FALSE
  /\ wireAnnouncedOnTimeout = FALSE
  /\ wireTimedOut = FALSE

\* Initial stage reserves pending slots in selection order (parent, then sibling).
\* When cap = 1, sibling overflows and dynamically inlines into the initial stage:
\* if its non-null field fails, box nulls and parent is discarded before opening a stream.
FinishInitial(inlineSiblingFail) ==
  /\ phase = "init"
  /\ inlineSiblingFail \in BOOLEAN
  /\ (cap > 1 => ~inlineSiblingFail)
  /\ IF cap = 1 THEN
       IF inlineSiblingFail THEN
         /\ phase' = "done"
         /\ streamOpened' = FALSE
         /\ reserved' = 0
         /\ pending' = {}
         /\ announced' = {}
         /\ parentState' = "pruned"
         /\ siblingState' = "inlined"
         /\ boxInvalidated' = TRUE
       ELSE
         /\ phase' = "running"
         /\ streamOpened' = TRUE
         /\ reserved' = 1
         /\ pending' = {"parent"}
         /\ announced' = {"parent"}
         /\ parentState' = "pending"
         /\ siblingState' = "inlined"
         /\ boxInvalidated' = FALSE
     ELSE
       /\ phase' = "running"
       /\ streamOpened' = TRUE
       /\ reserved' = 2
       /\ pending' = {"parent", "sibling"}
       /\ announced' = {"parent", "sibling"}
       /\ parentState' = "pending"
       /\ siblingState' = "pending"
       /\ boxInvalidated' = FALSE
  /\ UNCHANGED <<
       cap, streamBounded, childState, streamState, cursorOpen, deadline,
       wireParentPatch, wireStreamPatchAfterPrune, wireChildAfterInvalidation,
       hadStagedOnTimeout, wireChildrenFolded, wireAnnouncedOnTimeout, wireTimedOut
     >>

\* Parent @defer executes while still holding its own pending reservation.
\* Nested @stream (sub.items) reserves first and nested @defer (sub.childObj) reserves second;
\* overflow defers inline, overflow bounded streams inline, and overflow unbounded streams
\* report OPERATION_LIMIT_EXCEEDED and close their cursor.
SettleParent(outcome) ==
  /\ phase = "running"
  /\ ~deadline
  /\ parentState = "pending"
  /\ outcome \in {"ok", "fail", "timeout"}
  /\ IF outcome = "fail" THEN
       /\ parentState' = "settledFail"
       /\ UNCHANGED <<
            phase, cap, streamBounded, streamOpened, reserved, pending, announced,
            siblingState, childState, streamState, cursorOpen, deadline,
            boxInvalidated, wireParentPatch, wireStreamPatchAfterPrune,
            wireChildAfterInvalidation, hadStagedOnTimeout, wireChildrenFolded,
            wireAnnouncedOnTimeout, wireTimedOut
          >>
     ELSE
       LET streamReserved == reserved < cap
           resAfterStream == IF streamReserved THEN reserved + 1 ELSE reserved
           childReserved == resAfterStream < cap
           resAfterChild == IF childReserved THEN resAfterStream + 1 ELSE resAfterStream
           nextStream ==
             IF streamReserved THEN "staged"
             ELSE IF streamBounded THEN "inlined"
             ELSE "limitErr"
           nextChild == IF childReserved THEN "staged" ELSE "inlined"
       IN /\ parentState' = IF outcome = "ok" THEN "settledOk" ELSE "settledTimeout"
          /\ streamState' = nextStream
          /\ childState' = nextChild
          /\ reserved' = resAfterChild
          /\ cursorOpen' = streamReserved
          /\ deadline' = IF outcome = "timeout" THEN TRUE ELSE deadline
          /\ announced' = announced
          /\ UNCHANGED <<
               phase, cap, streamBounded, streamOpened, pending, siblingState,
               boxInvalidated, wireParentPatch, wireStreamPatchAfterPrune,
               wireChildAfterInvalidation, hadStagedOnTimeout, wireChildrenFolded,
               wireAnnouncedOnTimeout, wireTimedOut
             >>

SettleSibling(outcome) ==
  /\ phase = "running"
  /\ ~deadline
  /\ siblingState = "pending"
  /\ outcome \in {"ok", "fail"}
  /\ siblingState' = IF outcome = "ok" THEN "settledOk" ELSE "settledFail"
  /\ UNCHANGED <<
       phase, cap, streamBounded, streamOpened, reserved, pending, announced,
       parentState, childState, streamState, cursorOpen, deadline,
       boxInvalidated, wireParentPatch, wireStreamPatchAfterPrune,
       wireChildAfterInvalidation, hadStagedOnTimeout, wireChildrenFolded,
       wireAnnouncedOnTimeout, wireTimedOut
     >>

\* Sibling publishes on its own (before parent settles, or after parent already published).
\* Success releases sibling's reservation (freeing capacity for parent's stream when cap = 2).
\* Non-null failure invalidates box and prunes all pending/buffered work under box.
PublishSingleSibling ==
  /\ phase = "running"
  /\ ~deadline
  /\ SiblingReady
  /\ ~ParentReady
  /\ IF siblingState = "settledOk" THEN
       LET nextPending == pending \ {"sibling"}
       IN /\ siblingState' = "published"
          /\ pending' = nextPending
          /\ reserved' = reserved - 1
          /\ phase' = IF nextPending = {} THEN "done" ELSE "running"
          /\ UNCHANGED <<
               cap, streamBounded, streamOpened, announced, parentState,
               childState, streamState, cursorOpen, deadline, boxInvalidated,
               wireParentPatch, wireStreamPatchAfterPrune, wireChildAfterInvalidation,
               hadStagedOnTimeout, wireChildrenFolded, wireAnnouncedOnTimeout, wireTimedOut
             >>
     ELSE
       /\ siblingState' = "published"
       /\ parentState' = IF parentState = "pending" THEN "pruned" ELSE parentState
       /\ childState' =
            IF childState \in {"pending", "settledOk", "settledFail"} THEN "pruned" ELSE childState
       /\ streamState' = IF streamState \in {"pending", "buffered"} THEN "pruned" ELSE streamState
       /\ pending' = {}
       /\ reserved' = 0
       /\ cursorOpen' = FALSE
       /\ boxInvalidated' = TRUE
       /\ phase' = "done"
       /\ UNCHANGED <<
            cap, streamBounded, streamOpened, announced, deadline,
            wireParentPatch, wireStreamPatchAfterPrune, wireChildAfterInvalidation,
            hadStagedOnTimeout, wireChildrenFolded, wireAnnouncedOnTimeout, wireTimedOut
          >>

\* Parent publishes on its own (when sibling is inlined, already published, or still pending).
PublishSingleParent ==
  /\ phase = "running"
  /\ ~deadline
  /\ parentState \in {"settledOk", "settledFail"}
  /\ ~SiblingReady
  /\ IF parentState = "settledFail" THEN
       /\ parentState' = "published"
       /\ siblingState' = IF siblingState = "pending" THEN "pruned" ELSE siblingState
       /\ pending' = {}
       /\ reserved' = 0
       /\ boxInvalidated' = TRUE
       /\ phase' = "done"
       /\ UNCHANGED <<
            cap, streamBounded, streamOpened, announced, childState,
            streamState, cursorOpen, deadline, wireParentPatch,
            wireStreamPatchAfterPrune, wireChildAfterInvalidation,
            hadStagedOnTimeout, wireChildrenFolded, wireAnnouncedOnTimeout, wireTimedOut
          >>
     ELSE
       LET newAnnounced ==
             (IF childState = "staged" THEN {"child"} ELSE {}) \cup
             (IF streamState = "staged" THEN {"stream"} ELSE {})
           nextPending == (pending \ {"parent"}) \cup newAnnounced
       IN /\ parentState' = "published"
          /\ childState' = IF childState = "staged" THEN "pending" ELSE childState
          /\ streamState' = IF streamState = "staged" THEN "pending" ELSE streamState
          /\ pending' = nextPending
          /\ announced' = announced \cup newAnnounced
          /\ reserved' = reserved - 1
          /\ wireParentPatch' = TRUE
          /\ phase' = IF nextPending = {} THEN "done" ELSE "running"
          /\ UNCHANGED <<
               cap, streamBounded, streamOpened, siblingState, cursorOpen,
               deadline, boxInvalidated, wireStreamPatchAfterPrune,
               wireChildAfterInvalidation, hadStagedOnTimeout,
               wireChildrenFolded, wireAnnouncedOnTimeout, wireTimedOut
             >>

\* Parent and sibling settle together and publish in one coalesced batch.
\* order models their relative position in IncrementalDelivery.settled.
PublishCoalesced(order) ==
  /\ phase = "running"
  /\ ~deadline
  /\ parentState \in {"settledOk", "settledFail"}
  /\ SiblingReady
  /\ order \in {"parentFirst", "siblingFirst"}
  /\ IF parentState = "settledOk" /\ siblingState = "settledOk" THEN
       LET newAnnounced ==
             (IF childState = "staged" THEN {"child"} ELSE {}) \cup
             (IF streamState = "staged" THEN {"stream"} ELSE {})
       IN /\ parentState' = "published"
          /\ siblingState' = "published"
          /\ childState' = IF childState = "staged" THEN "pending" ELSE childState
          /\ streamState' = IF streamState = "staged" THEN "pending" ELSE streamState
          /\ pending' = newAnnounced
          /\ announced' = announced \cup newAnnounced
          /\ reserved' = reserved - 2
          /\ wireParentPatch' = TRUE
          /\ phase' = IF newAnnounced = {} THEN "done" ELSE "running"
          /\ UNCHANGED <<
               cap, streamBounded, streamOpened, cursorOpen, deadline,
               boxInvalidated, wireStreamPatchAfterPrune, wireChildAfterInvalidation,
               hadStagedOnTimeout, wireChildrenFolded, wireAnnouncedOnTimeout, wireTimedOut
             >>
     ELSE IF parentState = "settledOk" /\ siblingState = "settledFail" THEN
       /\ parentState' = IF order = "parentFirst" THEN "published" ELSE "pruned"
       /\ siblingState' = "published"
       /\ childState' = IF childState = "staged" THEN "pruned" ELSE childState
       /\ streamState' = IF streamState = "staged" THEN "pruned" ELSE streamState
       /\ pending' = {}
       /\ reserved' = 0
       /\ cursorOpen' = FALSE
       /\ boxInvalidated' = TRUE
       /\ wireParentPatch' = (wireParentPatch \/ order = "parentFirst")
       /\ wireChildAfterInvalidation' = wireChildAfterInvalidation
       /\ phase' = "done"
       /\ UNCHANGED <<
            cap, streamBounded, streamOpened, announced, deadline,
            wireStreamPatchAfterPrune, hadStagedOnTimeout,
            wireChildrenFolded, wireAnnouncedOnTimeout, wireTimedOut
          >>
     ELSE
       /\ parentState' =
            IF order = "siblingFirst" /\ siblingState = "settledFail" THEN "pruned" ELSE "published"
       /\ siblingState' = IF order = "parentFirst" THEN "pruned" ELSE "published"
       /\ pending' = {}
       /\ reserved' = 0
       /\ cursorOpen' = FALSE
       /\ boxInvalidated' = TRUE
       /\ phase' = "done"
       /\ UNCHANGED <<
            cap, streamBounded, streamOpened, announced, childState,
            streamState, deadline, wireParentPatch, wireStreamPatchAfterPrune,
            wireChildAfterInvalidation, hadStagedOnTimeout,
            wireChildrenFolded, wireAnnouncedOnTimeout, wireTimedOut
          >>

SettleChild(outcome) ==
  /\ phase = "running"
  /\ ~deadline
  /\ childState = "pending"
  /\ outcome \in {"ok", "fail"}
  /\ childState' = IF outcome = "ok" THEN "settledOk" ELSE "settledFail"
  /\ UNCHANGED <<
       phase, cap, streamBounded, streamOpened, reserved, pending, announced,
       parentState, siblingState, streamState, cursorOpen, deadline,
       boxInvalidated, wireParentPatch, wireStreamPatchAfterPrune,
       wireChildAfterInvalidation, hadStagedOnTimeout, wireChildrenFolded,
       wireAnnouncedOnTimeout, wireTimedOut
     >>

\* Nested stream is held back by blockedByDefer while earlier sibling defer is unsettled.
\* Once sibling is settled/published, nested stream can buffer items ahead of later child defer.
BufferStream ==
  /\ phase = "running"
  /\ ~deadline
  /\ streamState = "pending"
  /\ siblingState \notin {"pending", "settledFail"}
  /\ streamState' = "buffered"
  /\ UNCHANGED <<
       phase, cap, streamBounded, streamOpened, reserved, pending, announced,
       parentState, siblingState, childState, cursorOpen, deadline,
       boxInvalidated, wireParentPatch, wireStreamPatchAfterPrune,
       wireChildAfterInvalidation, hadStagedOnTimeout, wireChildrenFolded,
       wireAnnouncedOnTimeout, wireTimedOut
     >>

\* Publishes ready announced children. When child fails non-null, its boundary (box.sub)
\* invalidates and prunes the sibling nestedStream (discarding buffered items and closing cursor).
PublishChildren ==
  /\ phase = "running"
  /\ ~deadline
  /\ (ChildReady \/ StreamReady)
  /\ IF childState = "settledFail" THEN
       LET pruneStream == streamState \in {"pending", "buffered"}
           removed == {"child"} \cup (IF pruneStream THEN {"stream"} ELSE {})
           nextPending == pending \ removed
       IN /\ childState' = "published"
          /\ streamState' = IF pruneStream THEN "pruned" ELSE streamState
          /\ cursorOpen' = IF pruneStream THEN FALSE ELSE cursorOpen
          /\ pending' = nextPending
          /\ reserved' = reserved - Cardinality(removed)
          /\ wireStreamPatchAfterPrune' = wireStreamPatchAfterPrune
          /\ phase' = IF nextPending = {} THEN "done" ELSE "running"
          /\ UNCHANGED <<
               cap, streamBounded, streamOpened, announced, parentState,
               siblingState, deadline, boxInvalidated, wireParentPatch,
               wireChildAfterInvalidation, hadStagedOnTimeout,
               wireChildrenFolded, wireAnnouncedOnTimeout, wireTimedOut
             >>
     ELSE
       LET pubChild == childState = "settledOk"
           pubStream == StreamReady
           removed ==
             (IF pubChild THEN {"child"} ELSE {}) \cup
             (IF pubStream THEN {"stream"} ELSE {})
           nextPending == pending \ removed
       IN /\ childState' = IF pubChild THEN "published" ELSE childState
          /\ streamState' = IF pubStream THEN "published" ELSE streamState
          /\ cursorOpen' = IF pubStream THEN FALSE ELSE cursorOpen
          /\ pending' = nextPending
          /\ reserved' = reserved - Cardinality(removed)
          /\ phase' = IF nextPending = {} THEN "done" ELSE "running"
          /\ UNCHANGED <<
               cap, streamBounded, streamOpened, announced, parentState,
               siblingState, deadline, boxInvalidated, wireParentPatch,
               wireStreamPatchAfterPrune, wireChildAfterInvalidation,
               hadStagedOnTimeout, wireChildrenFolded, wireAnnouncedOnTimeout, wireTimedOut
             >>

DeadlineExpire ==
  /\ phase = "running"
  /\ ~deadline
  /\ deadline' = TRUE
  /\ UNCHANGED <<
       phase, cap, streamBounded, streamOpened, reserved, pending, announced,
       parentState, siblingState, childState, streamState, cursorOpen,
       boxInvalidated, wireParentPatch, wireStreamPatchAfterPrune,
       wireChildAfterInvalidation, hadStagedOnTimeout, wireChildrenFolded,
       wireAnnouncedOnTimeout, wireTimedOut
     >>

\* Deadline completion drains work in registration order (parent before sibling).
\* Staged children of a settled live parent are folded into its patch, never announced.
CompleteTimedOut ==
  /\ phase = "running"
  /\ deadline
  /\ IF parentState \in {"settledOk", "settledTimeout"} THEN
       /\ parentState' = "published"
       /\ siblingState' =
            IF siblingState \in {"pending", "settledOk", "settledFail"} THEN "published" ELSE siblingState
       /\ childState' = IF childState = "staged" THEN "folded" ELSE childState
       /\ streamState' = IF streamState = "staged" THEN "folded" ELSE streamState
       /\ boxInvalidated' = (boxInvalidated \/ siblingState = "settledFail")
       /\ wireParentPatch' = TRUE
       /\ hadStagedOnTimeout' = (hadStagedOnTimeout \/ HasStaged)
       /\ wireChildrenFolded' = (wireChildrenFolded \/ HasStaged)
       /\ wireAnnouncedOnTimeout' = wireAnnouncedOnTimeout
     ELSE IF parentState = "settledFail" THEN
       /\ parentState' = "published"
       /\ siblingState' =
            IF siblingState \in {"pending", "settledOk", "settledFail"} THEN "pruned" ELSE siblingState
       /\ childState' = childState
       /\ streamState' = streamState
       /\ boxInvalidated' = TRUE
       /\ wireParentPatch' = wireParentPatch
       /\ hadStagedOnTimeout' = hadStagedOnTimeout
       /\ wireChildrenFolded' = wireChildrenFolded
       /\ wireAnnouncedOnTimeout' = wireAnnouncedOnTimeout
     ELSE
       /\ parentState' = IF parentState = "pending" THEN "published" ELSE parentState
       /\ siblingState' =
            IF siblingState \in {"pending", "settledOk", "settledFail"} THEN "published" ELSE siblingState
       /\ childState' =
            IF childState \in {"pending", "settledOk", "settledFail"} THEN
              IF siblingState = "settledFail" THEN "pruned" ELSE "published"
            ELSE childState
       /\ streamState' =
            IF streamState \in {"pending", "buffered"} THEN
              IF siblingState = "settledFail" THEN "pruned" ELSE "published"
            ELSE streamState
       /\ boxInvalidated' = (boxInvalidated \/ siblingState = "settledFail")
       /\ wireParentPatch' = wireParentPatch
       /\ hadStagedOnTimeout' = hadStagedOnTimeout
       /\ wireChildrenFolded' = wireChildrenFolded
       /\ wireAnnouncedOnTimeout' = wireAnnouncedOnTimeout
  /\ pending' = {}
  /\ reserved' = 0
  /\ cursorOpen' = FALSE
  /\ wireTimedOut' = TRUE
  /\ phase' = "done"
  /\ UNCHANGED <<
       cap, streamBounded, streamOpened, announced, deadline,
       wireStreamPatchAfterPrune, wireChildAfterInvalidation
     >>

Next ==
  \/ (\E fail \in BOOLEAN : FinishInitial(fail))
  \/ (\E o \in {"ok", "fail", "timeout"} : SettleParent(o))
  \/ (\E o \in {"ok", "fail"} : SettleSibling(o))
  \/ PublishSingleSibling
  \/ PublishSingleParent
  \/ (\E ord \in {"parentFirst", "siblingFirst"} : PublishCoalesced(ord))
  \/ (\E o \in {"ok", "fail"} : SettleChild(o))
  \/ BufferStream
  \/ PublishChildren
  \/ DeadlineExpire
  \/ CompleteTimedOut

Spec == Init /\ [][Next]_Vars /\ WF_Vars(Next)

\* @ref LLP 0023#incremental-publish
PendingWithinCap ==
  reserved <= cap /\ Cardinality(pending) <= cap

\* @ref LLP 0023#incremental-publish
ReservationBalanced ==
  /\ (phase # "done" => reserved = Cardinality(pending) + StagedCount)
  /\ (phase = "done" => reserved = 0)

\* @ref LLP 0023#incremental-publish
OverflowInlinesOrRejects ==
  /\ (siblingState = "inlined" => "sibling" \notin announced)
  /\ (childState = "inlined" => "child" \notin announced)
  /\ (streamState \in {"inlined", "limitErr"} => "stream" \notin announced)
  /\ (streamState = "inlined" => streamBounded)
  /\ (streamState = "limitErr" => ~streamBounded)

\* @ref LLP 0023#incremental-publish
StagedHiddenUntilParentPublishes ==
  parentState # "published" => ("child" \notin announced /\ "stream" \notin announced)

\* @ref LLP 0023#incremental-publish
NoChildAnnouncedAfterParentInvalidation ==
  /\ ~wireChildAfterInvalidation
  /\ (boxInvalidated /\ parentState = "pruned" =>
        childState \notin {"pending", "published"} /\
        streamState \notin {"pending", "buffered", "published"})

\* @ref LLP 0023#incremental-publish
NoBufferedStreamAfterPrune ==
  /\ ~wireStreamPatchAfterPrune
  /\ ~(boxInvalidated /\ parentState = "pruned" /\ wireParentPatch)

\* @ref LLP 0023#incremental-publish
DeadlineFoldsStagedChildren ==
  (wireTimedOut /\ hadStagedOnTimeout) => (wireChildrenFolded /\ ~wireAnnouncedOnTimeout)

\* @ref LLP 0023#incremental-publish
CursorClosedAtEnd ==
  /\ (phase = "done" => ~cursorOpen)
  /\ (streamState \in {"none", "inlined", "limitErr", "published", "folded", "pruned"} => ~cursorOpen)

\* @ref LLP 0023#incremental-publish
EventuallyDone ==
  <>(phase = "done" /\ pending = {})
====
