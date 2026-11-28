---- MODULE IncrementalDefer ----
EXTENDS IncrementalSchedule

\* Project the stages and published payloads onto the pinned Defer observer.
InitialSent == Len(wire) > 0
HasNext == IF InitialSent THEN wire[Len(wire)].hasNext ELSE FALSE
Pending == UNION {wire[i].pending : i \in DOMAIN wire}
Stages(u) == SelectSeq(wire, LAMBDA p : p.unit = u)
Result(u) == IF NextIndex(u) = 0 THEN "none" ELSE settled[u][1]
Fields == {"version", "me", "id", "name", "profile", "handle", "bio", "avatar", "stats"}
Outcome(f) ==
  LET first == Result(Initial)
      profile == Result("Profile")
      avatar == Result("Avatar")
      stats == Result("Stats")
  IN CASE f = "version" -> IF first = "rootError" THEN "error" ELSE IF first = "none" THEN "none" ELSE "value"
       [] f = "me" -> CASE first \in {"none", "rootError"} -> "none"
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
       [] f = "avatar" -> IF avatar = "ok" THEN "value" ELSE avatar
       [] OTHER -> IF stats = "ok" THEN "value" ELSE stats

DeliveryStages(f) == SelectSeq(wire, LAMBDA p : Field(f) \in DOMAIN p.patch)
ErrorStages(f) == SelectSeq(wire, LAMBDA p : f \in {p.error, p.completedError})
ErrorCount(f) == Len(SelectSeq(wire, LAMBDA p : p.error = f)) +
                 Len(SelectSeq(wire, LAMBDA p : p.completedError = f))
ErrorKind(f) ==
  LET reports == ErrorStages(f)
  IN IF Len(reports) = 0 THEN "none"
     ELSE CASE reports[1].unit = Initial -> "initial"
            [] reports[1].completedError = f -> "completed"
            [] OTHER -> "incremental"
Failed == {u \in Fragments : Boundary(u, Result(u)) /\
            (\E i \in DOMAIN wire : u \in wire[i].completed)}
Task(u) == CASE u = active -> "running"
              [] u \in Failed -> "failed"
              [] Len(Stages(u)) > 0 -> "done"
              [] OTHER -> "idle"

Oracle == INSTANCE Defer WITH
  honored <- [u \in Fragments |-> TRUE], earlyExecution <- FALSE,
  outcome <- [f \in Fields |-> Outcome(f)], task <- [u \in Fragments |-> Task(u)],
  nulledAt <- {f \in Fields : Slot(data, Field(f)) = "null"},
  collected <- {f \in Fields : Outcome(f) = "error"},
  initialFailed <- Result(Initial) = "rootError", released <- queue \ {Initial},
  initialSent <- InitialSent, hasNext <- HasNext, payloads <- Len(wire),
  pending <- Pending, completions <- [u \in Fragments |-> Len(SelectSeq(wire, LAMBDA p : u \in p.completed))],
  failedFragments <- Failed, dataNull <- Slot(data, Field("root")) = "null",
  data <- [f \in Fields |-> Slot(data, Field(f))],
  deliveries <- [f \in Fields |-> Len(DeliveryStages(f))],
  deliveredWith <- [f \in Fields |-> IF Len(DeliveryStages(f)) = 0 THEN "none" ELSE DeliveryStages(f)[1].unit],
  errorCount <- [f \in Fields |-> ErrorCount(f)], errorKind <- [f \in Fields |-> ErrorKind(f)]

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

Observations ==
  /\ Oracle!dataIsNeverRetracted
  /\ Oracle!nothingChangesAfterClose
  /\ Oracle!streamEventuallyCloses
  /\ Oracle!hasNextLeadsToAnotherPayload
====
