---- MODULE IncrementalSchedule ----
EXTENDS Integers, Sequences, FiniteSets, TLC

\* LLP 0010 and LLP 0012, RFC #1110. Contract for staged execution
\* at the packages/execution/src/index.ts entry point.
CONSTANTS Scenario, NonNullItems
VARIABLES demand, active, settled, queue, wire, data, returned, cancelled

Vars == <<demand, active, settled, queue, wire, data, returned, cancelled>>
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
InitialCount(u) == IF Scenario = "stream" /\ u = "Feed" THEN 1 ELSE 0
ItemKey(u, n) == <<u, n>>
\* Data keys are tagged so field names and list positions share a map.
Field(name) == <<"field", name>>
ParentLive(u, d) == Slot(d, Field(Parent(u))) = "value"

Choices(u) ==
  CASE u = Initial ->
         CASE Scenario = "defer" -> {"ok", "meNull", "idError", "rootError"}
           [] Scenario = "stream" -> {"ok", "titleError", "itemError", "empty", "throw"}
           [] OTHER -> {"ok", "meNull", "idError", "rootError"}
    [] u = "Profile" -> {"ok", "bioError", "handleError"}
    [] u = "Avatar" -> {"ok", "null"}
    [] u = "Stats" -> {"ok", "error"}
    [] OTHER ->
         IF Scenario = "mixed" THEN
           IF NextIndex(u) = 1 THEN {"end"} ELSE {"ok", "itemError", "throw"}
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
    IF result = "rootError" THEN Field("root") :> "null"
    ELSE Field("root") :> "value" @@ Field("version") :> "value" @@
         Field("me") :> (IF result = "ok" THEN "value" ELSE "null") @@
         (IF result = "ok" THEN
           Field("id") :> "value" @@ Field("name") :> "value" @@
           (IF "Feed" \in Streams THEN Field("items") :> "value" ELSE <<>>)
          ELSE <<>>)

StageData(u, result) ==
  CASE u = Initial -> InitialFields(result)
    [] Boundary(u, result) -> <<>>
    [] u = "Profile" -> Field("profile") :> "value" @@ Field("handle") :> "value" @@
                         Field("bio") :> (IF result = "ok" THEN "value" ELSE "null") @@
                         (IF "Details" \in Streams THEN Field("details") :> (IF result = "bioError" THEN "null" ELSE "value") ELSE <<>>)
    [] u = "Avatar" -> Field("avatar") :> (IF result = "ok" THEN "value" ELSE "null")
    [] u = "Stats" -> Field("stats") :> "value"
    [] result \in {"ok", "itemError"} ->
         ItemKey(u, InitialCount(u) + NextIndex(u) - 1) :> (IF result = "ok" THEN "value" ELSE "null")
    [] OTHER -> <<>>

ErrorPathAt(u, result, index) ==
  CASE u = Initial ->
         CASE result = "titleError" -> "title"
           [] result = "itemError" -> "name0"
           [] result = "throw" -> "items"
           [] result = "idError" -> "id"
           [] result = "rootError" -> "version"
           [] OTHER -> ""
    [] u = "Profile" -> CASE result = "handleError" -> "handle"
                          [] result = "bioError" -> "bio"
                          [] OTHER -> ""
    [] u = "Stats" /\ result = "error" -> "stats"
    [] u \in Streams /\ result = "throw" -> "items"
    [] u \in Streams /\ result = "itemError" ->
         <<"name0", "name1", "name2">>[InitialCount(u) + index]
    [] OTHER -> ""

Init ==
  /\ demand = FALSE
  /\ active = ""
  /\ settled = [u \in Units \cup {Initial} |-> <<>>]
  /\ queue = {Initial}
  /\ wire = <<>>
  /\ data = <<>>
  /\ returned = {}
  /\ cancelled = FALSE

Request ==
  /\ ~cancelled /\ queue # {} /\ ~demand
  /\ demand' = TRUE
  /\ UNCHANGED <<active, settled, queue, wire, data, returned, cancelled>>

Start(u) ==
  /\ ~cancelled /\ active = "" /\ demand /\ u \in queue
  /\ active' = u
  /\ UNCHANGED <<demand, settled, queue, wire, data, returned, cancelled>>

Settle(result) ==
  /\ ~cancelled /\ active # ""
  /\ NextIndex(active) = Len(SelectSeq(wire, LAMBDA p : p.unit = active))
  /\ result \in Choices(active)
  /\ settled' = [settled EXCEPT ![active] = Append(@, result)]
  /\ UNCHANGED <<demand, active, queue, wire, data, returned, cancelled>>

Publish ==
  /\ ~cancelled /\ active # "" /\ demand
  /\ NextIndex(active) > Len(SelectSeq(wire, LAMBDA p : p.unit = active))
  /\ LET u == active
         result == settled[u][NextIndex(u)]
         patch == StageData(u, result)
         merged == patch @@ data
         children == {v \in Units : Owner(v) = u /\ ParentLive(v, merged) /\ result # "empty"}
         terminal == u \notin Streams \/ result = "end" \/ Boundary(u, result)
         nextQueue == (IF terminal THEN queue \ {u} ELSE queue) \cup children
         error == ErrorPathAt(u, result, NextIndex(u))
         completed == IF terminal /\ u # Initial THEN {u} ELSE {}
         completedError == IF Boundary(u, result) THEN error ELSE ""
         itemKey == ItemKey(u, InitialCount(u) + NextIndex(u) - 1)
         items == IF itemKey \in DOMAIN patch THEN <<itemKey>> ELSE <<>>
     IN /\ wire' = Append(wire, [unit |-> u, pending |-> children,
                                  completed |-> completed, hasNext |-> nextQueue # {},
                                  patch |-> patch, items |-> items,
                                  error |-> IF Boundary(u, result) THEN "" ELSE error,
                                  completedError |-> completedError])
        /\ data' = merged
        /\ queue' = nextQueue
  /\ demand' = FALSE
  /\ active' = ""
  /\ UNCHANGED <<settled, returned, cancelled>>

Cancel ==
  /\ Scenario = "stream"
  /\ Len(wire) > 0 /\ queue # {} /\ ~cancelled
  /\ cancelled' = TRUE
  /\ UNCHANGED <<demand, active, settled, queue, wire, data, returned>>

\* In the one-stream case an iterator can already be open in the initial
\* stage. In the mixed case both sources are acquired only on demand.
Acquired ==
  {u \in Streams : u = active \/ NextIndex(u) > 0 \/
    (Scenario = "stream" /\ Len(wire) > 0 /\ settled[Initial][1] \in {"ok", "itemError", "titleError"})}
Exhausted ==
  {u \in Streams : "end" \in {settled[u][i] : i \in DOMAIN settled[u]} \/
    (Scenario = "stream" /\ Len(wire) > 0 /\ settled[Initial][1] = "empty")}
Abandoned == (Acquired \ Exhausted) \ (IF cancelled THEN {} ELSE queue)
Release ==
  \E u \in Abandoned \ returned :
    /\ returned' = returned \cup {u}
    /\ UNCHANGED <<demand, active, settled, queue, wire, data, cancelled>>

Next == Request \/ (\E u \in Units \cup {Initial} : Start(u)) \/
        (\E result \in {"ok", "null", "error", "meNull", "idError", "rootError",
                          "bioError", "handleError", "titleError", "itemError", "empty",
                          "throw", "end"} : Settle(result)) \/ Publish \/ Cancel \/ Release
Spec == Init /\ [][Next]_Vars /\ WF_Vars(Next)
====
