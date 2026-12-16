---- MODULE IncrementalSchedule ----
EXTENDS Integers, Sequences, FiniteSets, TLC

\* LLP 0010 and LLP 0012, RFC #1110. Contract for batched, coalesced,
\* concurrent, and dynamically inlined staged execution at
\* packages/execution/src/index.ts.
CONSTANTS Scenario, NonNullItems
VARIABLES demand, started, active, settled, published, queue, wire, data, returned, cancelled, honored

Vars == <<demand, started, active, settled, published, queue, wire, data, returned, cancelled, honored>>
Initial == "initial"
Streams == CASE Scenario = "defer" -> {}
             [] Scenario = "stream" -> {"Feed"}
             [] OTHER -> {"Feed", "Details"}
Fragments == IF Scenario = "stream" THEN {} ELSE {"Profile", "Avatar", "Stats"}
Units == Fragments \cup Streams
Owner(u) == IF u \in {"Avatar", "Details"} THEN "Profile" ELSE Initial
Parent(u) == CASE u = "Profile" -> "me"
               [] u = "Avatar" -> "profile"
               [] u = "Feed" -> "items"
               [] u = "Details" -> "details"
               [] OTHER -> "root"

Slot(d, key) == IF key \in DOMAIN d THEN d[key] ELSE "unset"
NextIndex(u) == Len(settled[u])
Unpublished(u) == Len(settled[u]) - published[u]
InitialCount(u) == IF Scenario = "stream" /\ u = "Feed" THEN 1 ELSE 0
ItemKey(u, n) == <<u, n>>
\* Data keys are tagged so field names and list positions share a map.
Field(name) == <<"field", name>>
ParentLive(u, d) == Slot(d, Field(Parent(u))) = "value"

HonoredSet ==
  IF Scenario = "defer" THEN [Profile : {TRUE}, Avatar : BOOLEAN, Stats : BOOLEAN]
  ELSE {[u \in Fragments |-> TRUE]}

IsHonored(u) == IF u \in Fragments THEN honored[u] ELSE TRUE

Choices(u) ==
  CASE u = Initial ->
         CASE Scenario = "defer" ->
                {"ok", "meNull", "idError", "rootError"} \cup
                  (IF ~honored["Stats"] THEN {"statsError"} ELSE {})
           [] Scenario = "stream" -> {"ok", "titleError", "itemError", "empty", "throw"}
           [] OTHER -> {"ok", "meNull", "idError", "rootError"}
    [] u = "Profile" -> {"ok", "bioError", "handleError"}
    [] u = "Avatar" -> {"ok", "null"}
    [] u = "Stats" -> {"ok", "error"}
    [] OTHER ->
         IF Scenario = "mixed" THEN
           IF NextIndex(u) = 1 THEN {"end"} ELSE {"ok", "throw"}
         ELSE IF NextIndex(u) = 2 THEN {"end", "throw"}
         ELSE {"ok", "itemError", "end", "throw"}

\* A nullable item error publishes a null item. A boundary error completes
\* the current unit with errors and discards its unpublished result.
Boundary(u, result) ==
  CASE u = Initial -> FALSE
    [] u = "Profile" -> result = "handleError"
    [] u = "Stats" -> result = "error"
    [] u \in Streams -> result = "throw" \/ (result = "itemError" /\ NonNullItems)
    [] OTHER -> FALSE

TerminalResult(u, result) ==
  u \notin Streams \/ result = "end" \/ Boundary(u, result)

HasTerminal(u) ==
  NextIndex(u) > 0 /\ TerminalResult(u, settled[u][NextIndex(u)])

InitialFields(result) ==
  IF Scenario = "stream" THEN
    CASE result = "titleError" -> Field("root") :> "value" @@ Field("feed") :> "null"
      [] OTHER -> Field("root") :> "value" @@ Field("feed") :> "value" @@
                  Field("items") :> (IF result = "throw" \/ (result = "itemError" /\ NonNullItems)
                                    THEN "null" ELSE "value") @@
                  (IF result = "ok" \/ (result = "itemError" /\ ~NonNullItems)
                   THEN ItemKey("Feed", 0) :> (IF result = "ok" THEN "value" ELSE "null")
                   ELSE <<>>)
  ELSE
    IF result \in {"rootError", "statsError"} THEN Field("root") :> "null"
    ELSE Field("root") :> "value" @@ Field("version") :> "value" @@
         Field("me") :> (IF result = "ok" THEN "value" ELSE "null") @@
         (IF result = "ok" THEN
           Field("id") :> "value" @@ Field("name") :> "value" @@
           (IF "Feed" \in Streams THEN Field("items") :> "value" ELSE <<>>)
          ELSE <<>>) @@
         (IF Scenario = "defer" /\ ~honored["Stats"] THEN Field("stats") :> "value" ELSE <<>>)

StageDataAt(u, result, idx) ==
  CASE u = Initial -> InitialFields(result)
    [] Boundary(u, result) -> <<>>
    [] u = "Profile" ->
         Field("profile") :> "value" @@ Field("handle") :> "value" @@
         Field("bio") :> (IF result = "ok" THEN "value" ELSE "null") @@
         (IF "Details" \in Streams THEN Field("details") :> (IF result = "bioError" THEN "null" ELSE "value") ELSE <<>>) @@
         (IF Scenario = "defer" /\ ~honored["Avatar"] THEN Field("avatar") :> "value" ELSE <<>>)
    [] u = "Avatar" -> Field("avatar") :> (IF result = "ok" THEN "value" ELSE "null")
    [] u = "Stats" -> Field("stats") :> "value"
    [] result \in {"ok", "itemError"} ->
         ItemKey(u, InitialCount(u) + idx - 1) :> (IF result = "ok" THEN "value" ELSE "null")
    [] OTHER -> <<>>

ErrorPathAt(u, result, idx) ==
  CASE u = Initial ->
         CASE result = "titleError" -> "title"
           [] result = "itemError" -> "name0"
           [] result = "throw" -> "items"
           [] result = "idError" -> "id"
           [] result = "rootError" -> "version"
           [] result = "statsError" -> "stats"
           [] OTHER -> ""
    [] u = "Profile" -> CASE result = "handleError" -> "handle"
                          [] result = "bioError" -> "bio"
                          [] OTHER -> ""
    [] u = "Stats" /\ result = "error" -> "stats"
    [] u \in Streams /\ result = "throw" -> "items"
    [] u \in Streams /\ result = "itemError" ->
         <<"name0", "name1", "name2">>[InitialCount(u) + idx]
    [] OTHER -> ""

RECURSIVE StreamBatchData(_, _, _), StreamBatchItems(_, _, _), StreamBatchErrors(_, _, _)
StreamBatchData(u, lo, hi) ==
  IF lo > hi THEN <<>>
  ELSE StageDataAt(u, settled[u][hi], hi) @@ StreamBatchData(u, lo, hi - 1)

StreamBatchItems(u, lo, hi) ==
  IF lo > hi THEN <<>>
  ELSE LET prev == StreamBatchItems(u, lo, hi - 1)
           res == settled[u][hi]
           key == ItemKey(u, InitialCount(u) + hi - 1)
       IN IF ~Boundary(u, res) /\ res \in {"ok", "itemError"} THEN Append(prev, key) ELSE prev

StreamBatchErrors(u, lo, hi) ==
  IF lo > hi THEN <<>>
  ELSE LET prev == StreamBatchErrors(u, lo, hi - 1)
           res == settled[u][hi]
           err == ErrorPathAt(u, res, hi)
       IN IF ~Boundary(u, res) /\ err # "" THEN Append(prev, err) ELSE prev

UnitPatch(u) ==
  IF u \in Streams THEN StreamBatchData(u, published[u] + 1, NextIndex(u))
  ELSE StageDataAt(u, settled[u][NextIndex(u)], NextIndex(u))

UnitItems(u) ==
  IF u \in Streams THEN StreamBatchItems(u, published[u] + 1, NextIndex(u))
  ELSE <<>>

UnitErrors(u) ==
  IF u \in Streams THEN StreamBatchErrors(u, published[u] + 1, NextIndex(u))
  ELSE LET res == settled[u][NextIndex(u)]
           err == ErrorPathAt(u, res, NextIndex(u))
       IN IF ~Boundary(u, res) /\ err # "" THEN <<err>> ELSE <<>>

UnitCompletedError(u) ==
  LET idx == NextIndex(u)
      res == settled[u][idx]
  IN IF Boundary(u, res) THEN ErrorPathAt(u, res, idx) ELSE ""

UnitCompleted(u) ==
  u # Initial /\ HasTerminal(u)

RECURSIVE MergePatches(_, _)
MergePatches(units, base) ==
  IF units = {} THEN base
  ELSE LET u == CHOOSE x \in units : TRUE
       IN UnitPatch(u) @@ MergePatches(units \ {u}, base)

RECURSIVE CollectItems(_), CollectErrors(_), CollectCompErrors(_)
CollectItems(units) ==
  IF units = {} THEN <<>>
  ELSE LET u == CHOOSE x \in units : TRUE
       IN UnitItems(u) \o CollectItems(units \ {u})

CollectErrors(units) ==
  IF units = {} THEN <<>>
  ELSE LET u == CHOOSE x \in units : TRUE
       IN UnitErrors(u) \o CollectErrors(units \ {u})

CollectCompErrors(units) ==
  IF units = {} THEN <<>>
  ELSE LET u == CHOOSE x \in units : TRUE
           err == UnitCompletedError(u)
       IN (IF err = "" THEN <<>> ELSE <<err>>) \o CollectCompErrors(units \ {u})

Ready == {u \in queue : Unpublished(u) > 0}

Init ==
  /\ demand = FALSE
  /\ started = FALSE
  /\ active = {}
  /\ settled = [u \in Units \cup {Initial} |-> <<>>]
  /\ published = [u \in Units \cup {Initial} |-> 0]
  /\ queue = {Initial}
  /\ wire = <<>>
  /\ data = <<>>
  /\ returned = {}
  /\ cancelled = FALSE
  /\ honored \in HonoredSet

Request ==
  /\ ~cancelled /\ queue # {} /\ ~demand
  /\ demand' = TRUE
  /\ started' = IF Len(wire) > 0 THEN TRUE ELSE started
  /\ UNCHANGED <<active, settled, published, queue, wire, data, returned, cancelled, honored>>

Start ==
  /\ ~cancelled /\ queue \ active # {}
  /\ (demand \/ (Scenario # "mixed" /\ started /\ Initial \notin queue))
  /\ active' = active \cup queue
  /\ UNCHANGED <<demand, started, settled, published, queue, wire, data, returned, cancelled, honored>>

Settle(u, result) ==
  /\ ~cancelled /\ u \in active
  /\ (Scenario # "mixed" \/ demand)
  /\ ~HasTerminal(u)
  /\ (u \in Streams \/ Unpublished(u) = 0)
  /\ result \in Choices(u)
  /\ settled' = [settled EXCEPT ![u] = Append(@, result)]
  /\ UNCHANGED <<demand, started, active, published, queue, wire, data, returned, cancelled, honored>>

PublishBatch(batch) ==
  /\ ~cancelled /\ demand /\ batch # {} /\ batch \subseteq Ready
  /\ (Initial \in batch => batch = {Initial})
  /\ LET patch == MergePatches(batch, <<>>)
         byUnit == [u \in batch |-> UnitPatch(u)]
         merged == patch @@ data
         children == {v \in Units :
           IsHonored(v) /\ Owner(v) \in batch /\ ParentLive(v, merged) /\
           ~(Owner(v) = Initial /\ settled[Initial][1] = "empty")}
         finished == {u \in batch : HasTerminal(u)}
         completed == {u \in finished : u # Initial}
         nextQueue == (queue \ finished) \cup children
         items == IF Scenario = "stream" /\ "Feed" \in batch THEN UnitItems("Feed")
                  ELSE CollectItems(batch)
         errs == CollectErrors(batch)
         compErrs == CollectCompErrors(batch)
         compErrByUnit == [u \in batch |-> UnitCompletedError(u)]
     IN /\ wire' = Append(wire, [units |-> batch, byUnit |-> byUnit, pending |-> children,
                                  completed |-> completed, hasNext |-> nextQueue # {},
                                  patch |-> patch, items |-> items,
                                  errors |-> errs, completedErrors |-> compErrs,
                                  completedErrorByUnit |-> compErrByUnit])
        /\ data' = merged
        /\ queue' = nextQueue
        /\ active' = active \ finished
        /\ published' = [u \in Units \cup {Initial} |-> IF u \in batch THEN NextIndex(u) ELSE published[u]]
  /\ demand' = FALSE
  /\ UNCHANGED <<started, settled, returned, cancelled, honored>>

Publish == Ready # {} /\ PublishBatch(Ready)

Cancel ==
  /\ Scenario = "stream"
  /\ Len(wire) > 0 /\ queue # {} /\ ~cancelled
  /\ cancelled' = TRUE
  /\ UNCHANGED <<demand, started, active, settled, published, queue, wire, data, returned, honored>>

\* In the one-stream case an iterator can already be open in the initial
\* stage. In the mixed case both sources are acquired only on demand.
Acquired ==
  {u \in Streams : u \in active \/ NextIndex(u) > 0 \/
    (Scenario = "stream" /\ Len(wire) > 0 /\ settled[Initial][1] \in {"ok", "itemError", "titleError"})}
Exhausted ==
  {u \in Streams : "end" \in {settled[u][i] : i \in DOMAIN settled[u]} \/
    (Scenario = "stream" /\ Len(wire) > 0 /\ settled[Initial][1] = "empty")}
Abandoned == (Acquired \ Exhausted) \ (IF cancelled THEN {} ELSE queue)
Release ==
  \E u \in Abandoned \ returned :
    /\ returned' = returned \cup {u}
    /\ UNCHANGED <<demand, started, active, settled, published, queue, wire, data, cancelled, honored>>

Next == Request \/ Start \/
        (\E u \in Units \cup {Initial}, result \in {"ok", "null", "error", "meNull", "idError", "rootError",
                          "statsError", "bioError", "handleError", "titleError", "itemError", "empty",
                          "throw", "end"} : Settle(u, result)) \/ Publish \/ Cancel \/ Release
Spec == Init /\ [][Next]_Vars /\ WF_Vars(Next)
====
