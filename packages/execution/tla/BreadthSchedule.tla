---- MODULE BreadthSchedule ----
EXTENDS Integers, Sequences

\* LLP 0009 and LLP 0012. Wave and batch dispatch for execution field plans
\* (Spec §6.3.3–§6.4.4). See README.md for the bounded drivers.
VARIABLES running, waveOK, batchOK

ScheduleInit == running = {} /\ waveOK = TRUE /\ batchOK = TRUE
ScheduleVars == <<running, waveOK, batchOK>>

Depth(job) == Len(job.path)
Peers(ready, job) == {p \in ready : p.plan = job.plan}
AtFrontier(ready, job) ==
  \A p \in ready : Depth(job) <= Depth(p)

MayPrepareDefault(ready, eligible, job) == job \in ready \cap eligible

Dispatch(ready, job) ==
  LET batch == Peers(ready, job) IN
  /\ AtFrontier(ready, job)
  /\ running' = running \cup batch
  /\ waveOK' = AtFrontier(ready, job)
  /\ batchOK' = (batch = Peers(ready, job))

Release(jobs) ==
  /\ running' = running \ jobs
  /\ UNCHANGED <<waveOK, batchOK>>

\* @ref LLP 0023#ready-waves
WaveOrder == waveOK = TRUE
\* @ref LLP 0023#ready-waves
WholeBatch == batchOK = TRUE
====
