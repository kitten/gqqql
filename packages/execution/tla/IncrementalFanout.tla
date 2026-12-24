---- MODULE IncrementalFanout ----
EXTENDS Integers, FiniteSets, TLC

\* @ref LLP 0010#execution-and-validation-decisions
VARIABLES shape, cap, phase, jobs, ids, reserved, running, hidden, ready, failed, sent, closed, errors
Vars == <<shape, cap, phase, jobs, ids, reserved, running, hidden, ready, failed, sent, closed, errors>>
Owners(j) == IF j = "n" THEN {"N"}
             ELSE IF shape = "list" \/ j = "a" THEN {"A"}
             ELSE IF j = "c" THEN {"B"} ELSE {"A","B"}
Live(S) == UNION {Owners(j) : j \in S}
Cost(S) == Cardinality(S) + (IF "b" \in S THEN 1 ELSE 0)
Admitted == (IF cap >= 1 THEN {"a"} ELSE {}) \cup
            (IF cap >= 2 /\ shape # "nested" THEN {"c"} ELSE {}) \cup
            (IF cap >= 4 /\ shape = "shared" THEN {"b"} ELSE {})
Expected == Admitted \cup (IF shape = "nested" /\ cap >= 2 THEN {"n"} ELSE {})

Init ==
  /\ shape \in {"list","shared","nested"} /\ cap \in 0..4
  /\ phase = "staged" /\ jobs = Admitted /\ reserved = Cost(Admitted)
  /\ ids = {} /\ running = {} /\ hidden = {} /\ ready = {}
  /\ failed = {} /\ sent = {} /\ closed = {} /\ errors = {}

Announce ==
  /\ phase = "staged" /\ phase' = IF jobs = {} THEN "done" ELSE "queued"
  /\ ids' = Live(jobs)
  /\ UNCHANGED <<shape, cap, jobs, reserved, running, hidden, ready, failed, sent, closed, errors>>

Demand ==
  /\ phase = "queued" /\ phase' = "running" /\ running' = jobs
  /\ UNCHANGED <<shape, cap, jobs, ids, reserved, hidden, ready, failed, sent, closed, errors>>

StageChild ==
  /\ shape = "nested" /\ "a" \in running /\ hidden = {} /\ reserved < cap
  /\ hidden' = {"n"} /\ jobs' = jobs \cup {"n"} /\ reserved' = reserved + 1
  /\ UNCHANGED <<shape, cap, phase, ids, running, ready, failed, sent, closed, errors>>

Settle(j, fail) ==
  /\ phase = "running" /\ j \in running
  /\ (shape = "nested" /\ j = "a" /\ reserved < cap) => hidden # {}
  /\ ready # {} => (shape = "list" /\ failed = {} /\ ~fail)
  /\ fail => (j = "b" \/ (shape = "list" /\ j = "a" /\ "c" \in jobs))
  /\ running' = running \ {j}
  /\ ready' = ready \cup {j} /\ failed' = IF fail THEN {j} ELSE {}
  /\ UNCHANGED <<shape, cap, phase, jobs, ids, reserved, hidden, sent, closed, errors>>

Publish ==
  /\ phase = "running" /\ ready # {}
  /\ jobs' = IF "b" \in failed THEN {} ELSE jobs \ ready
  /\ reserved' = IF "b" \in failed THEN 0 ELSE reserved - Cost(ready)
  /\ ids' = Live(jobs') /\ closed' = closed \cup (ids \ ids')
  /\ sent' = sent \cup (ready \ failed)
  /\ errors' = errors \cup Live(failed)
  /\ phase' = IF jobs' = {} THEN "done" ELSE IF hidden # {} THEN "queued" ELSE "running"
  /\ running' = running \cap jobs' /\ hidden' = {}
  /\ ready' = {} /\ failed' = {}
  /\ UNCHANGED <<shape, cap>>

Discard ==
  /\ phase \in {"staged","queued","running"}
  /\ phase' = "cancelled"
  /\ jobs' = {} /\ ids' = {} /\ reserved' = reserved - Cost(jobs)
  /\ running' = {} /\ hidden' = {} /\ ready' = {} /\ failed' = {}
  /\ UNCHANGED <<shape, cap, sent, closed, errors>>

Advance == Announce \/ Demand \/ StageChild \/ (\E j \in running, f \in BOOLEAN : Settle(j,f)) \/ Publish
Next == Advance \/ Discard
Spec == Init /\ [][Next]_Vars /\ WF_Vars(Advance)

\* @ref LLP 0023#incremental-fanout
Bounded ==
  /\ reserved = Cost(jobs) /\ reserved <= cap
  /\ Cardinality(ids) <= cap /\ ready \subseteq jobs
  /\ running \cap ready = {} /\ hidden \cap (running \cup ready) = {}
  /\ (phase = "running" => jobs = (running \cup hidden \cup ready))
  /\ (shape = "nested" => Cardinality(running) <= 1)
  /\ (phase \in {"done","cancelled"} => reserved = 0 /\ running = {} /\ hidden = {})

\* @ref LLP 0023#incremental-fanout
Lifetime ==
  /\ ids = (IF phase = "staged" THEN {} ELSE Live(jobs \ hidden))
  /\ ("N" \in ids => "a" \in sent)
  /\ ids \cap closed = {}
  /\ (phase = "done" => closed = Live(Expected))

\* @ref LLP 0023#incremental-fanout
Publication ==
  /\ sent \subseteq Expected /\ sent \cap jobs = {}
  /\ (phase = "done" /\ errors = {} => sent = Expected)
  /\ (shape = "shared" /\ errors # {} => errors = {"A","B"} /\ "b" \notin sent)
  /\ (shape = "list" /\ phase = "done" /\ errors # {} => sent = {"c"})

\* @ref LLP 0023#incremental-fanout
Progress == <>(phase \in {"done","cancelled"})
====
