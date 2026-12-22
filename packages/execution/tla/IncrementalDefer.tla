---- MODULE IncrementalDefer ----
EXTENDS IncrementalSchedule

\* @ref LLP 0010#execution-and-validation-decisions
\* RFC #1110. Deferred payloads in packages/execution/src/incremental.ts.
\* Project the stages, coalesced payloads, and inlined fragments onto the pinned Defer observer.
InitialSent == Len(wire) > 0
HasNext == IF InitialSent THEN wire[Len(wire)].hasNext ELSE FALSE
Pending == UNION {wire[i].pending : i \in DOMAIN wire}
Stages(u) == SelectSeq(wire, LAMBDA p : u \in p.units)
Result(u) == IF NextIndex(u) = 0 THEN "none" ELSE settled[u][1]
Fields == {"version", "me", "id", "name", "profile", "handle", "bio", "avatar", "stats"}
Outcome(f) ==
  LET first == Result(Initial)
      profile == Result("Profile")
      avatar == Result("Avatar")
      stats == Result("Stats")
  IN CASE f = "version" -> IF first = "rootError" THEN "error"
                           ELSE IF first = "none" THEN "none" ELSE "value"
       [] f = "me" -> CASE first \in {"none", "rootError", "statsError"} -> "none"
                        [] first = "meNull" -> "null"
                        [] OTHER -> "value"
       [] f = "id" -> CASE first = "idError" -> "error"
                        [] first = "ok" -> "value"
                        [] OTHER -> "none"
       [] f = "name" -> IF first = "ok" THEN "value" ELSE "none"
       [] f = "profile" -> IF profile = "none" THEN "none" ELSE "value"
       [] f = "handle" -> IF profile = "handleError" THEN "error"
                          ELSE IF profile = "none" THEN "none" ELSE "value"
       [] f = "bio" -> CASE profile = "bioError" -> "error"
                         [] profile = "ok" -> "value"
                         [] OTHER -> "none"
       [] f = "avatar" -> IF ~honored["Avatar"] THEN
                            IF profile \in {"ok", "bioError"} THEN "value" ELSE "none"
                          ELSE IF avatar = "ok" THEN "value" ELSE avatar
       [] OTHER -> IF ~honored["Stats"] THEN
                     CASE first = "statsError" -> "error"
                       [] first \in {"none", "rootError"} -> "none"
                       [] OTHER -> "value"
                   ELSE IF stats = "ok" THEN "value" ELSE stats

DeliveryStages(f) == SelectSeq(wire, LAMBDA p : Field(f) \in DOMAIN p.patch)
DeliveredUnit(f) ==
  LET stages == DeliveryStages(f)
  IN IF Len(stages) = 0 THEN "none"
     ELSE CHOOSE u \in stages[1].units : Field(f) \in DOMAIN stages[1].byUnit[u]

SeqCount(seq, val) == Len(SelectSeq(seq, LAMBDA e : e = val))
RECURSIVE SumSeqCount(_, _, _)
SumSeqCount(n, f, kind) ==
  IF n = 0 THEN 0
  ELSE SumSeqCount(n - 1, f, kind) +
       IF kind = "error" THEN SeqCount(wire[n].errors, f)
       ELSE SeqCount(wire[n].completedErrors, f)

ErrorStages(f) ==
  SelectSeq(wire, LAMBDA p : SeqCount(p.errors, f) > 0 \/ SeqCount(p.completedErrors, f) > 0)
ErrorCount(f) == SumSeqCount(Len(wire), f, "error") + SumSeqCount(Len(wire), f, "completed")
ErrorKind(f) ==
  LET reports == ErrorStages(f)
  IN IF Len(reports) = 0 THEN "none"
     ELSE CASE Initial \in reports[1].units -> "initial"
            [] SeqCount(reports[1].completedErrors, f) > 0 -> "completed"
            [] OTHER -> "incremental"

Failed == {u \in Fragments : honored[u] /\ Boundary(u, Result(u)) /\
            (\E i \in DOMAIN wire : u \in wire[i].completed)}
Task(u) == CASE ~honored[u] -> "idle"
              [] u \in active -> "running"
              [] u \in Failed -> "failed"
              [] Len(Stages(u)) > 0 -> "done"
              [] OTHER -> "idle"

Oracle == INSTANCE Defer WITH
  honored <- honored, earlyExecution <- FALSE,
  outcome <- [f \in Fields |-> Outcome(f)], task <- [u \in Fragments |-> Task(u)],
  nulledAt <- {f \in Fields : Slot(data, Field(f)) = "null"},
  collected <- {f \in Fields : Outcome(f) = "error"},
  initialFailed <- Result(Initial) \in {"rootError", "statsError"},
  released <- queue \ {Initial},
  initialSent <- InitialSent, hasNext <- HasNext, payloads <- Len(wire),
  pending <- Pending,
  completions <- [u \in Fragments |-> Len(SelectSeq(wire, LAMBDA p : u \in p.completed))],
  failedFragments <- Failed, dataNull <- Slot(data, Field("root")) = "null",
  data <- [f \in Fields |-> Slot(data, Field(f))],
  deliveries <- [f \in Fields |-> Len(DeliveryStages(f))],
  deliveredWith <- [f \in Fields |-> DeliveredUnit(f)],
  errorCount <- [f \in Fields |-> ErrorCount(f)], errorKind <- [f \in Fields |-> ErrorKind(f)]

\* @ref LLP 0023#deferred-observations
Safety ==
  /\ Oracle!fieldsOnlyUnderLiveParents
  /\ Oracle!nonNullNeverNull
  /\ Oracle!deliveredResultsAreComplete
  /\ Oracle!fieldsArriveWithTheirFragment
  /\ Oracle!fieldsArriveOnce
  /\ Oracle!announcedFragmentsArriveLater
  /\ Oracle!completedWereAnnounced
  /\ Oracle!completedAtMostOnce
  /\ Oracle!nullDataAnnouncesNothing
  /\ Oracle!errorsAreReal
  /\ Oracle!errorsAtMostOncePerPath
  /\ Oracle!nullsAreExplained
  /\ Oracle!failuresAreExplained
  /\ Oracle!lateExecutionWaitsForPending
  /\ Oracle!noOrphanedWork

\* @ref LLP 0023#deferred-observations
Observations ==
  /\ Oracle!dataIsNeverRetracted
  /\ Oracle!nothingChangesAfterClose
  /\ Oracle!streamEventuallyCloses
  /\ Oracle!hasNextLeadsToAnotherPayload
====
