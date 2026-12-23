---- MODULE IncrementalStream ----
EXTENDS IncrementalSchedule

\* @ref LLP 0010#execution-and-validation-decisions
\* RFC #1110. Streamed list items in packages/execution/src/incremental.ts.
\* Project the prefix, batched append patches and combined completed notices for one source.
InitialSent == Len(wire) > 0
HasNext == IF InitialSent THEN wire[Len(wire)].hasNext ELSE FALSE
First == IF NextIndex(Initial) = 0 THEN "none" ELSE settled[Initial][1]
FeedStages == settled["Feed"]
Results == (IF First \in {"ok", "itemError"} THEN <<First>> ELSE <<>>) \o FeedStages
ItemResults == SelectSeq(Results, LAMBDA result : result \in {"ok", "itemError"})
Item(i) == IF i >= Len(ItemResults) THEN "none"
           ELSE IF ItemResults[i + 1] = "ok" THEN "ok" ELSE "error"
RECURSIVE PublishedItems(_)
PublishedItems(n) ==
  IF n = 0 THEN <<>>
  ELSE IF n = 1 THEN
    IF ItemKey("Feed", 0) \in DOMAIN wire[1].patch THEN <<ItemKey("Feed", 0)>> ELSE <<>>
  ELSE PublishedItems(n - 1) \o wire[n].items
HeldKeys == PublishedItems(Len(wire))
WireHeld == [i \in DOMAIN HeldKeys |-> [item |-> HeldKeys[i][2],
            value |-> IF data[HeldKeys[i]] = "value" THEN "data" ELSE "null"]]
Pending == UNION {wire[i].pending : i \in DOMAIN wire}
Terminals == SelectSeq(wire, LAMBDA p : "Feed" \in p.completed)
Completed == IF Len(Terminals) = 0 THEN "none"
             ELSE IF Len(Terminals[1].completedErrors) = 0 THEN "ok" ELSE "errors"
RECURSIVE ErrorsThrough(_)
ErrorsThrough(n) ==
  IF n = 0 THEN <<>>
  ELSE ErrorsThrough(n - 1) \o wire[n].errors \o wire[n].completedErrors
Errs == ErrorsThrough(Len(wire))
Source == CASE First = "throw" \/ "throw" \in {FeedStages[i] : i \in DOMAIN FeedStages} -> "threw"
             [] "Feed" \in Exhausted -> "done"
             [] "Feed" \in active -> "pulling"
             [] OTHER -> "idle"
FeedData == IF Slot(data, Field("feed")) = "value" THEN "object" ELSE Slot(data, Field("feed"))
ItemsData == IF Slot(data, Field("items")) = "value" THEN "list" ELSE Slot(data, Field("items"))

Oracle == INSTANCE Stream WITH
  nonNullItems <- NonNullItems,
  title <- IF First = "none" THEN "running" ELSE IF First = "titleError" THEN "error" ELSE "value",
  source <- Source, yielded <- Len(ItemResults), returned <- "Feed" \in returned,
  item <- [i \in 0..2 |-> Item(i)],
  stream <- IF Completed # "none" \/ cancelled THEN "stopped" ELSE IF "Feed" \in queue THEN "running" ELSE "none",
  initialSent <- InitialSent, hasNext <- HasNext, announced <- "Feed" \in Pending,
  completed <- Completed, cancelled <- cancelled, payloads <- Len(wire),
  feedData <- FeedData, itemsData <- ItemsData, held <- WireHeld, errors <- Errs

\* @ref LLP 0023#stream-observations
Safety ==
  /\ Oracle!clientHoldsSourcePrefix
  /\ Oracle!errorsAreReal
  /\ Oracle!oneErrorPerPath
  /\ Oracle!nullsAreExplained
  /\ Oracle!announcedUnderLiveParent
  /\ Oracle!completedWereAnnounced
  /\ Oracle!hasNextIsHonest

\* @ref LLP 0023#stream-observations
Observations ==
  /\ Oracle!nothingIsRetracted
  /\ Oracle!nothingAfterTheEnd
  /\ Oracle!announcedStreamCompletes
  /\ Oracle!abandonedIteratorIsClosed
====
