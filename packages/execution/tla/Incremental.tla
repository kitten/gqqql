---- MODULE Incremental ----
EXTENDS IncrementalSchedule

\* @ref LLP 0010#execution-and-validation-decisions
\* RFC #1110. Demand, publication and cancellation in packages/execution/src/incremental.ts.

\* @ref LLP 0023#incremental-publication
OnlyDemandStartsWork == active = {} \/ demand \/ started
\* @ref LLP 0023#incremental-publication
LiveParents ==
  \A i \in DOMAIN wire : \A u \in wire[i].pending :
    \E j \in 1..i : Slot(wire[j].patch, Field(Parent(u))) = "value"

\* @ref LLP 0023#incremental-publication
UniqueStreamItems ==
  \A i, j \in DOMAIN wire :
    \A a \in DOMAIN wire[i].items, b \in DOMAIN wire[j].items :
      (i = j /\ a = b) \/ wire[i].items[a] # wire[j].items[b]

\* @ref LLP 0023#incremental-publication
TerminalFailures ==
  \A u \in Units :
    \A i \in 1..published[u] :
      Boundary(u, settled[u][i]) =>
        \E j \in DOMAIN wire :
          /\ u \in wire[j].completed
          /\ wire[j].completedErrorByUnit[u] = ErrorPathAt(u, settled[u][i], i)
          /\ (u \notin Streams => DOMAIN wire[j].byUnit[u] = {})
          /\ \A v \in wire[j].pending : Owner(v) # u

\* @ref LLP 0023#incremental-publication
TracksPending ==
  \A i \in DOMAIN wire :
    LET announced == UNION {wire[j].pending : j \in 1..i}
        completed == UNION {wire[j].completed : j \in 1..i}
    IN /\ wire[i].pending \cap (UNION {wire[j].pending : j \in 1..(i - 1)}) = {}
       /\ wire[i].completed \subseteq (UNION {wire[j].pending : j \in 1..(i - 1)})
       /\ wire[i].completed \cap (UNION {wire[j].completed : j \in 1..(i - 1)}) = {}
       /\ wire[i].hasNext = (announced \ completed # {})

\* @ref LLP 0023#incremental-publication
PreservesPublishedData ==
  [][\A key \in DOMAIN data : Slot(data', key) = data[key]]_Vars

\* @ref LLP 0023#incremental-publication
EventuallyFinishes == <>(Len(wire) > 0 /\ queue = {} /\ Abandoned \subseteq returned)
====
