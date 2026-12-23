---- MODULE BreadthConformance ----
EXTENDS BreadthSchedule, Fixtures

\* LLP 0009 and LLP 0012. One planned execution (Spec §6.2–§6.4, §7.1–§7.2).
\* Field collection and value completion come from the pinned oracle.
CONSTANT FixtureName
VARIABLES fixture, outcomes, errors, sent, sentData, sentErrors

LOCAL Ref == INSTANCE Reference

Vars == <<ScheduleVars, fixture, outcomes, errors, sent, sentData, sentErrors>>

FieldJobs(path, plan, owner, groups) ==
  LET fields == SelectSeq(groups, LAMBDA g : ~Ref!IsTypename(g)) IN
  {[path |-> Append(path, fields[i].key),
    plan |-> Append(plan, [owner |-> owner, key |-> fields[i].key]),
    type |-> Ref!FieldType(fixture, owner, fields[i].fields[1].field.name),
    fields |-> fields[i].fields] : i \in DOMAIN fields}

Roots == FieldJobs(<<>>, <<>>, Ref!RootType(fixture), Ref!RootGroups(fixture))

Children(job) ==
  LET outcome == outcomes[job.path]
      type == Ref!Nullable(job.type)
      kind == Ref!Expected(fixture, type)
  IN CASE outcome.kind = "list" /\ kind = "list" ->
            {[path |-> Append(job.path, ToString(i - 1)),
              plan |-> Append(job.plan, [owner |-> "", key |-> ""]),
              type |-> Ref!OfType(type),
              fields |-> job.fields] : i \in 1..outcome.length}
       [] outcome.kind = "object" /\ kind = "object" ->
            LET owner == Ref!ObjectTypeOf(fixture, type, outcome) IN
            IF owner = Ref!NoObjectType THEN {}
            ELSE LET collected == Ref!CollectSubfields(fixture, owner, job.fields) IN
                 IF collected.failed THEN {}
                 ELSE FieldJobs(job.path, job.plan, owner, Ref!Executed(fixture, owner, collected.grouped))
       [] OTHER -> {}

RECURSIVE Unsettled(_)
Unsettled(job) ==
  IF job.path \notin DOMAIN outcomes THEN {job}
  ELSE UNION {Unsettled(c) : c \in Children(job)}

Abandoned(job) == Ref!IsNulledAbove(fixture, outcomes, job.path)
Ready ==
  {job \in (UNION {Unsettled(root) : root \in Roots}) \ running :
    /\ ~Abandoned(job)
    /\ (fixture.operationType = "mutation" =>
         Ref!EarlierRootsComplete(fixture, outcomes, job.path[1]))}

Outcome(kind, type, length) == [kind |-> kind, type |-> type, length |-> length]
Choices(job) ==
  LET type == Ref!Nullable(job.type)
      kind == Ref!Expected(fixture, type)
      possible == Ref!TypeDef(fixture, type.name).possibleTypes
      values == CASE kind = "list" ->
                     {Outcome("list", "", n) : n \in 0..fixture.maxListLength}
                [] kind = "leaf" -> {Outcome("leaf", "", 0)}
                [] OTHER -> {Outcome("object", t, 0) : t \in possible}
      invalid == CASE kind = "list" -> {Outcome("leaf", "", 0)}
                 [] kind = "leaf" -> {Outcome("object", "", 0)}
                 [] Ref!TypeDef(fixture, type.name).kind = "object" -> {}
                 [] OTHER ->
                      {Outcome("object", t, 0) :
                        t \in {name \in DOMAIN fixture.schema.types :
                          Ref!TypeDef(fixture, name).kind = "object" /\ name \notin possible}}
  IN {Outcome("null", "", 0), Outcome("error", "", 0)} \cup values \cup
       (IF fixture.invalidResults THEN invalid ELSE {})

Init ==
  /\ ScheduleInit
  /\ fixture = Fixtures[FixtureName]
  /\ outcomes = <<>>
  /\ errors = IF Ref!RootCollected(fixture).failed THEN <<<<>>>> ELSE <<>>
  /\ sent = FALSE
  /\ sentData = Ref!NullJson
  /\ sentErrors = <<>>

StartBatch ==
  /\ ~sent
  /\ LET ready == Ready IN \E job \in ready : Dispatch(ready, job)
  /\ UNCHANGED <<fixture, outcomes, errors, sent, sentData, sentErrors>>

Settle(job, outcome) ==
  LET result == Ref!CompletePosition(fixture, job.path :> outcome, job.path, job.type, job.fields)
  IN /\ Release({job})
     /\ outcomes' = (job.path :> outcome) @@ outcomes
     /\ errors' = IF job.path \in result.raised THEN Append(errors, job.path) ELSE errors
     /\ UNCHANGED <<fixture, sent, sentData, sentErrors>>

Prune ==
  LET jobs == {job \in running : Abandoned(job)}
  IN /\ jobs # {}
     /\ Release(jobs)
     /\ UNCHANGED <<fixture, outcomes, errors, sent, sentData, sentErrors>>

Respond ==
  /\ ~sent
  /\ Ref!IsComplete(fixture, outcomes)
  /\ sent' = TRUE
  /\ sentData' = Ref!ExecuteQuery(fixture, outcomes).json
  /\ sentErrors' = errors
  /\ UNCHANGED <<ScheduleVars, fixture, outcomes, errors>>

Next ==
  \/ StartBatch
  \/ \E job \in running : ~Abandoned(job) /\ \E outcome \in Choices(job) : Settle(job, outcome)
  \/ Prune
  \/ Respond

Spec == Init /\ [][Next]_Vars /\ WF_Vars(Next)

LOCAL Contract == INSTANCE GraphQLResponse WITH
  fx <- fixture, outcomes <- outcomes, sent <- sent, data <- sentData, errors <- sentErrors

\* @ref LLP 0023#response-refinement
Refines == Contract!Spec
====
