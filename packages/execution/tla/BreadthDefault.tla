---- MODULE BreadthDefault ----
EXTENDS BreadthSchedule

\* A synchronous read is pure and cannot stop the request. Between rows,
\* publishing a field failure can still invalidate a shared list boundary.
\* LLP 0009, Default-property scheduling contract.
VARIABLES done, prepared, errors, listDead, wroteAfterNull
Vars == <<ScheduleVars, done, prepared, errors, listDead, wroteAfterNull>>

ListResolver == [path |-> <<"items">>, plan |-> "items"]
SiblingResolver == [path |-> <<"sibling">>, plan |-> "sibling"]
Callbacks == {ListResolver, SiblingResolver}

Success == [path |-> <<"items", "0", "a">>, plan |-> "a"]
FirstFailure == [path |-> <<"items", "1", "a">>, plan |-> "a"]
LaterFailure == [path |-> <<"items", "0", "b">>, plan |-> "b"]
LaterSuccess == [path |-> <<"items", "1", "b">>, plan |-> "b"]
Successful == {Success, LaterSuccess}
DefaultOrder == <<Success, FirstFailure, LaterFailure, LaterSuccess>>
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
  /\ wroteAfterNull = FALSE

Prepare(job) ==
  /\ MayPrepareDefault(Ready \ prepared, {Success}, job)
  /\ prepared' = prepared \cup {job}
  /\ UNCHANGED <<ScheduleVars, done, errors, listDead, wroteAfterNull>>

PublishDefault(job) ==
  /\ job \in ReadyDefaults
  /\ AtFrontier(Ready, job)
  /\ InDefaultOrder(job)
  /\ done' = done \cup {job}
  /\ prepared' = prepared \ {job}
  /\ errors' = IF job \in Successful THEN errors ELSE Append(errors, job.path)
  /\ listDead' = (listDead \/ job \notin Successful)
  /\ wroteAfterNull' = (wroteAfterNull \/ listDead)
  /\ UNCHANGED ScheduleVars

Next ==
  \/ \E job \in Ready : Prepare(job)
  \/ \E job \in ReadyCallbacks :
       Dispatch(Ready, job) /\ UNCHANGED <<done, prepared, errors, listDead, wroteAfterNull>>
  \/ \E job \in running :
       Release({job}) /\ done' = done \cup {job} /\ UNCHANGED <<prepared, errors, listDead, wroteAfterNull>>
  \/ \E job \in Defaults \ done : PublishDefault(job)

\* @ref LLP 0023#default-field-publication
PreparedPurely == prepared \subseteq {Success}
\* @ref LLP 0023#default-field-publication
PublicationAtFrontier == done \cap Defaults # {} => SiblingResolver \in done \cup running
\* @ref LLP 0023#default-field-publication
FirstFailurePreserved == errors \in {<<>>, <<FirstFailure.path>>}
\* @ref LLP 0023#default-field-publication
NoWriteBelowNull == ~wroteAfterNull

Spec == Init /\ [][Next]_Vars
====
