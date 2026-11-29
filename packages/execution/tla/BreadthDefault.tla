---- MODULE BreadthDefault ----
EXTENDS BreadthSchedule

VARIABLES done, prepared, errors, listDead
Vars == <<ScheduleVars, done, prepared, errors, listDead>>

ListResolver == [path |-> <<"items">>, plan |-> "items"]
SiblingResolver == [path |-> <<"sibling">>, plan |-> "sibling"]
Callbacks == {ListResolver, SiblingResolver}

Success == [path |-> <<"items", "0", "a">>, plan |-> "a"]
FirstFailure == [path |-> <<"items", "1", "a">>, plan |-> "a"]
LaterFailure == [path |-> <<"items", "0", "b">>, plan |-> "b"]
DefaultOrder == <<Success, FirstFailure, LaterFailure>>
Defaults == {DefaultOrder[i] : i \in DOMAIN DefaultOrder}

ReadyCallbacks == Callbacks \ (done \cup running)
ReadyDefaults == IF ListResolver \in done /\ ~listDead THEN Defaults \ done ELSE {}
Ready == ReadyCallbacks \cup ReadyDefaults

InDefaultOrder(job) ==
  \E i \in DOMAIN DefaultOrder :
    /\ DefaultOrder[i] = job
    /\ \A j \in 1..(i - 1) : DefaultOrder[j] \notin ReadyDefaults

Init ==
  /\ ScheduleInit
  /\ done = {}
  /\ prepared = {}
  /\ errors = <<>>
  /\ listDead = FALSE

Prepare(job) ==
  /\ MayPrepareDefault(Ready \ prepared, {Success}, job)
  /\ prepared' = prepared \cup {job}
  /\ UNCHANGED <<ScheduleVars, done, errors, listDead>>

PublishDefault(job) ==
  /\ job \in ReadyDefaults
  /\ AtFrontier(Ready, job)
  /\ InDefaultOrder(job)
  /\ done' = done \cup {job}
  /\ prepared' = prepared \ {job}
  /\ errors' = IF job = Success THEN errors ELSE Append(errors, job.path)
  /\ listDead' = (job # Success)
  /\ UNCHANGED ScheduleVars

Next ==
  \/ \E job \in Ready : Prepare(job)
  \/ \E job \in ReadyCallbacks :
       Dispatch(Ready, job) /\ UNCHANGED <<done, prepared, errors, listDead>>
  \/ \E job \in running :
       Release({job}) /\ done' = done \cup {job} /\ UNCHANGED <<prepared, errors, listDead>>
  \/ \E job \in ReadyDefaults : PublishDefault(job)

PreparedPurely == prepared \subseteq {Success}
PublicationAtFrontier == done \cap Defaults # {} => SiblingResolver \in done \cup running
FirstFailurePreserved == errors \in {<<>>, <<FirstFailure.path>>}

Spec == Init /\ [][Next]_Vars
====
