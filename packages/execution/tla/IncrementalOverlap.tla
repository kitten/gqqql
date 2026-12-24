---- MODULE IncrementalOverlap ----
EXTENDS Integers, Sequences, FiniteSets, TLC

\* @ref LLP 0010#execution-and-validation-decisions
\* Each key denotes an absolute slot. In rows, d and b are the same
\* split field in row zero and row one. In expiry, c and d flank the hook.
VARIABLES shape, cap, phase, initial, jobs, reserved, buffered, delivered, suffix, order
Vars == <<shape, cap, phase, initial, jobs, reserved, buffered, delivered, suffix, order>>

Groups == {"tail", "left", "right"}
Immediate == IF shape = "rows" THEN {"a", "x"} ELSE {"a"}
\* The same fragment contributes d through an already staged directive.
RawKeys(g) ==
  CASE shape = "repeat" /\ g = "left" -> {"a", "b", "d"}
    [] g = "tail" -> IF shape = "rows" THEN {"x", "d"} ELSE {"d"}
    [] g = "left" -> {"a", "b"}
    [] shape = "bridge" -> {"b", "c"}
    [] shape = "expiry" -> {"c"}
    [] OTHER -> {}
Keys(g) == IF shape = "repeat" /\ g = "left" THEN RawKeys(g) \ {"d"} ELSE RawKeys(g)
Shared(g) == \E h \in Groups \ {g} : Keys(g) \cap Keys(h) # {}
Eligible(g) ==
  /\ Keys(g) # {}
  /\ ~Shared(g)
  /\ Keys(g) \cap Immediate = {} \/ shape \in {"scalar", "child", "rows", "repeat", "list"}
Admit(g) == Eligible(g) /\ (IF g = (IF shape = "repeat" THEN "left" ELSE "tail") THEN cap > 0 ELSE cap > 1)
Later(g) == IF Admit(g) THEN Keys(g) \ Immediate ELSE {}
Staged == {g \in Groups : Later(g) # {}}
AllKeys == UNION {Keys(g) : g \in Groups}
Notice == <<"rows", IF shape = "rows" THEN 1 ELSE 0>>
Target == CASE shape \in {"child", "repeat"} -> <<"rows", 0, "author">>
            [] shape = "list" -> <<"rows", 0, "list", 0>>
            [] shape = "rows" -> <<"rows", 1>>
            [] OTHER -> <<"rows", 0>>
Prefix == IF "tail" \in Staged THEN <<>> ELSE <<"d">>
RepeatOrder == Prefix \o <<"a">> \o (IF "left" \in Staged THEN <<>> ELSE <<"b">>)
RowOrder(g) == IF g \in Staged THEN <<"a", "end">> ELSE <<"a", "b", "end">>

Init ==
  /\ shape \in {"scalar", "child", "bridge", "list", "rows", "expiry", "repeat"}
  /\ cap \in 0..2
  /\ phase = "collect"
  /\ initial = {} /\ jobs = {} /\ reserved = 0 /\ buffered = {}
  /\ delivered = {} /\ suffix = <<>> /\ order = <<>>

Collect ==
  /\ phase = "collect" /\ shape # "expiry"
  /\ phase' = IF Staged = {} THEN "done" ELSE "queued"
  /\ initial' = AllKeys \ (UNION {Later(g) : g \in Groups})
  /\ jobs' = Staged
  /\ reserved' = Cardinality(Staged)
  /\ order' = CASE shape = "rows" -> <<RowOrder("tail"), RowOrder("left")>>
                [] shape = "repeat" -> <<RepeatOrder>>
                [] shape = "scalar" -> <<Prefix \o RowOrder("left")>>
                [] shape = "bridge" -> <<Prefix \o <<"a","b","c">>>>
                [] OTHER -> <<>>
  /\ UNCHANGED <<shape, cap, buffered, delivered, suffix>>

Recollect ==
  /\ phase = "collect" /\ shape = "expiry"
  /\ phase' = "interrupted"
  /\ initial' = {"a", "b", "d"}
  /\ jobs' = {"right", "tail"}
  /\ order' = <<"a", "b", "d">>
  /\ UNCHANGED <<shape, cap, reserved, buffered, delivered, suffix>>

Expire ==
  /\ phase = "interrupted"
  /\ phase' = "done"
  /\ initial' = initial \cup (UNION {Keys(g) : g \in jobs})
  /\ jobs' = {}
  /\ order' = (IF "right" \in jobs THEN <<"c">> ELSE <<>>) \o order
  /\ UNCHANGED <<shape, cap, reserved, buffered, delivered, suffix>>

Demand ==
  /\ phase = "queued"
  /\ phase' = "running"
  /\ UNCHANGED <<shape, cap, initial, jobs, reserved, buffered, delivered, suffix, order>>

Settle(g) ==
  /\ phase = "running" /\ g \in jobs \ buffered
  /\ buffered' = buffered \cup {g}
  /\ UNCHANGED <<shape, cap, phase, initial, jobs, reserved, delivered, suffix, order>>

Finish ==
  /\ phase = "running" /\ buffered # {}
  /\ jobs' = jobs \ buffered
  /\ phase' = IF jobs' = {} THEN "done" ELSE "running"
  /\ delivered' = delivered \cup (UNION {Later(g) : g \in buffered})
  /\ suffix' = IF "left" \notin buffered THEN suffix
               ELSE IF shape = "list" THEN <<"list", 0>> ELSE IF shape \in {"child", "repeat"} THEN <<"author">> ELSE <<>>
  /\ buffered' = {} /\ reserved' = reserved - Cardinality(buffered)
  /\ UNCHANGED <<shape, cap, initial, order>>

Discard ==
  /\ phase \in {"queued", "running"}
  /\ phase' = "cancelled"
  /\ buffered' = {} /\ jobs' = {} /\ reserved' = 0
  /\ UNCHANGED <<shape, cap, initial, delivered, suffix, order>>

Advance == Collect \/ Recollect \/ Expire \/ Demand \/ (\E g \in Groups : Settle(g)) \/ Finish
Next == Advance \/ Discard
Spec == Init /\ [][Next]_Vars /\ WF_Vars(Advance)

\* @ref LLP 0023#incremental-overlap
Partition ==
  /\ (phase # "collect" /\ shape # "expiry" =>
        /\ ("d" \in initial) = (IF shape = "repeat" THEN cap < 2 ELSE cap = 0)
        /\ ("b" \in initial) = (IF shape = "repeat" THEN cap = 0 ELSE cap < 2 \/ shape = "bridge")
        /\ "a" \in initial
        /\ (shape = "bridge" => "c" \in initial))
  /\ (phase = "done" => initial \cup delivered = AllKeys /\ initial \cap delivered = {})

\* @ref LLP 0023#incremental-overlap
DeadlineOnce == shape = "expiry" /\ phase = "done" =>
  /\ jobs = {} /\ order = <<"c", "a", "b", "d">> /\ initial = AllKeys

\* @ref LLP 0023#incremental-overlap
OverflowOrder == phase # "collect" =>
  /\ (shape = "repeat" => order = <<SelectSeq(<<"d","a","b">>, LAMBDA key : key \in initial)>>)
  /\ (shape = "scalar" => order = <<CASE cap = 0 -> <<"d","a","b","end">>
                                      [] cap = 1 -> <<"a","b","end">>
                                      [] OTHER -> <<"a","end">>>>)
  /\ (shape = "bridge" => order = <<IF "d" \in initial THEN <<"d","a","b","c">> ELSE <<"a","b","c">>>>)
  /\ (shape = "rows" => order = <<IF cap = 0 THEN <<"a","b","end">> ELSE <<"a","end">>,
                                  IF cap < 2 THEN <<"a","b","end">> ELSE <<"a","end">>>>)

\* @ref LLP 0023#incremental-overlap
Placement == IF "b" \in delivered THEN Notice \o suffix = Target ELSE suffix = <<>>

\* @ref LLP 0023#incremental-overlap
Retained ==
  /\ reserved = (IF phase = "interrupted" THEN 0 ELSE Cardinality(jobs))
  /\ reserved <= cap /\ buffered \subseteq jobs
  /\ (phase \in {"cancelled", "done"} => jobs = {})

\* @ref LLP 0023#incremental-overlap
Terminates == <>(phase \in {"done", "cancelled"})
====
