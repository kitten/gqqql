---- MODULE HttpBatch ----
EXTENDS Integers, FiniteSets

\* LLP 0016, runner.ts and batching.ts. Three envelopes after size and media
\* checks. A member settles once with either data or errors, identified by
\* its index. Work that ignores cancellation is outside the runner.
VARIABLES bad, limit, checked, next, active, slots, stoppedAt, mayDisconnect
Vars == <<bad, limit, checked, next, active, slots, stoppedAt, mayDisconnect>>
Members == 1..3

Init ==
  /\ bad \in 0..3
  /\ limit \in 1..3
  /\ checked = 0
  /\ next = 1
  /\ active = {}
  /\ slots = [i \in Members |-> 0]
  /\ stoppedAt = 0
  /\ mayDisconnect \in BOOLEAN

Check ==
  /\ checked < 3 /\ checked + 1 # bad
  /\ checked' = checked + 1
  /\ UNCHANGED <<bad, limit, next, active, slots, stoppedAt, mayDisconnect>>

Start ==
  /\ checked = 3
  /\ stoppedAt = 0
  /\ next \in Members
  /\ Cardinality(active) < limit
  /\ active' = active \cup {next}
  /\ next' = next + 1
  /\ UNCHANGED <<bad, limit, checked, slots, stoppedAt, mayDisconnect>>

Settle(i) ==
  /\ i \in active
  /\ active' = active \ {i}
  /\ slots' = [slots EXCEPT ![i] = i]
  /\ UNCHANGED <<bad, limit, checked, next, stoppedAt, mayDisconnect>>

Disconnect ==
  /\ mayDisconnect /\ stoppedAt = 0
  /\ stoppedAt' = next
  /\ active' = {}
  /\ UNCHANGED <<bad, limit, checked, next, slots, mayDisconnect>>

Next == Check \/ Start \/ (\E i \in Members : Settle(i)) \/ Disconnect
Spec == Init /\ [][Next]_Vars /\ WF_Vars(Next)

AllChecked == next > 1 => (checked = 3 /\ bad = 0)
Bounded == Cardinality(active) <= limit
Stopped == stoppedAt # 0 => (next = stoppedAt /\ active = {})
Ordered == (next = 4 /\ active = {} /\ stoppedAt = 0) => (\A i \in Members : slots[i] = i)
Progress == <>(bad # 0 \/ stoppedAt # 0 \/ (next = 4 /\ active = {}))
====
