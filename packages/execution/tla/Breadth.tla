---- MODULE Breadth ----
EXTENDS BreadthSchedule

\* @ref LLP 0009#executor
\* Spec §6.3.3–§6.4.4. Ready waves and field batches in packages/execution/src/engine.ts.
\* Small queue driver. BreadthConformance supplies actual GraphQL jobs.
VARIABLE done
Vars == <<ScheduleVars, done>>

Parents == {[path |-> <<i>>, plan |-> "parent"] : i \in 1..2}
Sibling == [path |-> <<3>>, plan |-> "sibling"]
Children == {[path |-> Append(p.path, "leaf"), plan |-> "leaf"] : p \in Parents}
Jobs == Parents \cup Children \cup {Sibling}

Ready ==
  {job \in Jobs \ (done \cup running) :
    job \in Parents \cup {Sibling} \/ \E p \in done : job.path = Append(p.path, "leaf")}

Init == ScheduleInit /\ done = {}
Next ==
  \/ \E job \in Ready : Dispatch(Ready, job) /\ UNCHANGED done
  \/ \E job \in running : Release({job}) /\ done' = done \cup {job}


Spec == Init /\ [][Next]_Vars
====
