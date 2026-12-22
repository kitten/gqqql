---- MODULE FieldPolicyGrouping ----
EXTENDS Integers, FiniteSets, TLC

\* LLP 0018 and LLP 0012. Equivalence contract for slice grouping, parent page-size
\* propagation into abstract child groups, and DERIVED_GROUP_CAP fallback in
\* packages/execution/src/field-policies.ts.
VARIABLES
  phase,
  pageSize,
  samePolicy,
  narrowedChild,
  capReached,
  parentWeight,
  childWeights,
  groupedCost,
  naiveCost,
  propagatedParentSize

Vars == <<
  phase,
  pageSize,
  samePolicy,
  narrowedChild,
  capReached,
  parentWeight,
  childWeights,
  groupedCost,
  naiveCost,
  propagatedParentSize
>>

\* Three implementers of Base: {1, 2} share policy when samePolicy = TRUE; 3 is distinct.
\* Child abstract group has two concrete members {1, 2}.
Objects == {1, 2, 3}
ChildMembers == {1, 2}

SumChild(cw) == cw[1] + cw[2]

ObjectCost(o, pg, pw, cw, nar) ==
  pw[o] + pg * (IF nar THEN (IF o \in {1, 2} THEN cw[1] ELSE cw[2]) ELSE SumChild(cw))

NaiveTotal(pg, pw, cw, nar) ==
  ObjectCost(1, pg, pw, cw, nar) +
  ObjectCost(2, pg, pw, cw, nar) +
  ObjectCost(3, pg, pw, cw, nar)

Init ==
  /\ phase = "choose"
  /\ pageSize \in {1, 3}
  /\ samePolicy \in BOOLEAN
  /\ narrowedChild \in BOOLEAN
  /\ capReached \in BOOLEAN
  /\ parentWeight \in {[o \in Objects |-> IF o = 3 THEN 4 ELSE 2]}
  /\ childWeights \in {[c \in ChildMembers |-> IF c = 1 THEN 2 ELSE 5]}
  /\ groupedCost = 0
  /\ naiveCost = 0
  /\ propagatedParentSize = 0

Evaluate ==
  /\ phase = "choose"
  /\ phase' = "done"
  /\ naiveCost' = NaiveTotal(pageSize, parentWeight, childWeights, narrowedChild)
  /\ LET mergedAbstract == samePolicy /\ ~narrowedChild
         mergedNarrowed == samePolicy /\ narrowedChild /\ ~capReached
         capFallback == narrowedChild /\ capReached
         abstractUnit == parentWeight[1] + pageSize * SumChild(childWeights)
         narrowedUnit == parentWeight[1] + pageSize * childWeights[1]
         sliceTotal ==
           IF mergedAbstract
           THEN 2 * abstractUnit
           ELSE IF mergedNarrowed
           THEN 2 * narrowedUnit
           ELSE IF capFallback
           THEN ObjectCost(1, pageSize, parentWeight, childWeights, TRUE) +
                ObjectCost(2, pageSize, parentWeight, childWeights, TRUE)
           ELSE ObjectCost(1, pageSize, parentWeight, childWeights, narrowedChild) +
                ObjectCost(2, pageSize, parentWeight, childWeights, narrowedChild)
         obj3Total == ObjectCost(3, pageSize, parentWeight, childWeights, narrowedChild)
     IN /\ groupedCost' = sliceTotal + obj3Total
        /\ propagatedParentSize' = pageSize
  /\ UNCHANGED <<pageSize, samePolicy, narrowedChild, capReached, parentWeight, childWeights>>

Next == Evaluate

Spec == Init /\ [][Next]_Vars

\* @ref LLP 0023#field-policy-grouping
ParentSizePropagates ==
  (phase = "done" /\ samePolicy /\ ~narrowedChild) =>
    (propagatedParentSize = pageSize /\ groupedCost = naiveCost)

\* @ref LLP 0023#field-policy-grouping
NarrowedSliceAgrees ==
  (phase = "done" /\ samePolicy /\ narrowedChild /\ ~capReached) => groupedCost = naiveCost

\* @ref LLP 0023#field-policy-grouping
CapFallbackSound ==
  (phase = "done" /\ narrowedChild /\ capReached) => groupedCost = naiveCost

\* @ref LLP 0023#field-policy-grouping
UnmergedSliceAgrees ==
  (phase = "done" /\ ~samePolicy /\ ~(narrowedChild /\ capReached)) => groupedCost = naiveCost
====
