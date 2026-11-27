---- MODULE Incremental ----
EXTENDS IncrementalSchedule

OnlyDemandStartsWork == active = "" \/ demand
LiveParents ==
  \A i \in DOMAIN wire : \A u \in wire[i].pending :
    \E j \in 1..i : Slot(wire[j].patch, Field(Parent(u))) = "value"

OneItemPerStage == \A p \in DOMAIN wire : Len(wire[p].items) <= 1

TerminalFailures ==
  \A u \in Units :
    \A i \in DOMAIN settled[u] :
      LET stages == SelectSeq(wire, LAMBDA p : p.unit = u)
          result == settled[u][i]
      IN i <= Len(stages) /\ Boundary(u, result) =>
           /\ stages[i].completed = {u}
           /\ stages[i].completedError = ErrorPathAt(u, result, i)
           /\ stages[i].error = ""
           /\ DOMAIN stages[i].patch = {} /\ stages[i].items = <<>>
           /\ stages[i].pending = {}

TracksPending ==
  \A i \in DOMAIN wire :
    LET announced == UNION {wire[j].pending : j \in 1..i}
        completed == UNION {wire[j].completed : j \in 1..i}
    IN /\ wire[i].pending \cap (UNION {wire[j].pending : j \in 1..(i - 1)}) = {}
       /\ wire[i].completed \subseteq (UNION {wire[j].pending : j \in 1..(i - 1)})
       /\ wire[i].completed \cap (UNION {wire[j].completed : j \in 1..(i - 1)}) = {}
       /\ wire[i].hasNext = (announced \ completed # {})

PreservesPublishedData ==
  [][\A key \in DOMAIN data : Slot(data', key) = data[key]]_Vars

EventuallyFinishes == <>(Len(wire) > 0 /\ queue = {} /\ Abandoned \subseteq returned)
====
