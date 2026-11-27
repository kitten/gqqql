---- MODULE Breadth ----
EXTENDS BreadthSchedule

\* Small queue driver. BreadthConformance supplies actual GraphQL jobs.
VARIABLE done
Vars == <<ScheduleVars, done>>

Parents == {[path |-> <<i>>, plan |-> "parent"] : i \in 1..2}
Children == {[path |-> Append(p.path, "leaf"), plan |-> "leaf"] : p \in Parents}
Jobs == Parents \cup Children

Ready ==
  {job \in Jobs \ (done \cup running) :
    job \in Parents \/ \E p \in done : job.path = Append(p.path, "leaf")}

Init == ScheduleInit /\ done = {}
Next ==
  \/ \E job \in Ready : Dispatch(Ready, job) /\ UNCHANGED done
  \/ \E job \in running : Release({job}) /\ done' = done \cup {job}


Spec == Init /\ [][Next]_Vars
====
