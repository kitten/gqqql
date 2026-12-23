---- MODULE BreadthCursor ----
EXTENDS BreadthSchedule

\* engine.ts, PreparedEngine (LLP 0009, Spec §6.3.3–§6.4.4).
\* Three ordered fields of one parent. Each object has one child callback
\* in a distinct group. A lazy scalar requires a flush before the next depth.
VARIABLES fields, index, waiting, flush, calls, loaderOK
Vars == <<ScheduleVars, fields, index, waiting, flush, calls, loaderOK>>

Init ==
  /\ ScheduleInit
  /\ fields \in [1..3 -> {"scalar", "object", "lazy"}]
  /\ index = 1 /\ waiting = <<>> /\ flush = FALSE
  /\ calls = <<>> /\ loaderOK = TRUE

StartChild(i, remaining) ==
  LET ready == {[path |-> <<j>>] : j \in remaining}
  IN /\ waveOK' = (waveOK /\ AtFrontier(ready, [path |-> <<i, "child">>]))
     /\ loaderOK' = (loaderOK /\ ~flush)
     /\ calls' = Append(calls, i)

Resolve ==
  /\ index <= Len(fields)
  /\ index' = index + 1
  /\ flush' = (flush \/ fields[index] = "lazy")
  /\ IF fields[index] = "object" /\ index = Len(fields) /\ waiting = <<>> /\ ~flush
     THEN /\ StartChild(index, (index + 1)..Len(fields))
          /\ UNCHANGED waiting
     ELSE /\ waiting' = IF fields[index] = "object" THEN Append(waiting, index) ELSE waiting
          /\ UNCHANGED <<calls, waveOK, loaderOK>>

Drain ==
  /\ index > Len(fields)
  /\ IF flush
     THEN /\ flush' = FALSE
          /\ UNCHANGED <<waiting, calls, waveOK, loaderOK>>
     ELSE /\ waiting # <<>>
          /\ StartChild(Head(waiting), {})
          /\ waiting' = Tail(waiting)
          /\ UNCHANGED flush
  /\ UNCHANGED index

Next == (Resolve \/ Drain) /\ UNCHANGED <<fields, running, batchOK>>
Spec == Init /\ [][Next]_Vars

\* @ref LLP 0023#ordered-child-dispatch
AfterFlush == loaderOK
\* @ref LLP 0023#ordered-child-dispatch
OrderedChildren ==
  (index > Len(fields) /\ waiting = <<>> /\ ~flush) =>
    calls = SelectSeq(<<1, 2, 3>>, LAMBDA i : fields[i] = "object")
====
