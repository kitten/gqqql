--------------------------- MODULE LoaderScope ---------------------------
EXTENDS Naturals, Sequences, FiniteSets, TLC

\* LLP 0009, LLP 0012 and LLP 0019. Models packages/execution/src/engine.ts
\* completeLazy/drainLoaders and serial-root scope reset (Spec §§6.3.3–6.3.4,
\* §6.4). GraphQL completion,
\* microtask timing and transport ordering stay in the existing owning models.
\* Concrete cacheEpoch is checked against the existing serial cursor before reads.
\* An out-of-epoch physical map projects to an empty abstract memo at root advance;
\* delayed physical reclamation does not delay the modeled scope invalidation.

CONSTANT Scenario

Keys == {1, 2}
Positions == {1, 2, 3}
PositionOrder == <<1, 2, 3>>
Canonical(p) == IF p = 2 THEN 1 ELSE IF p = 3 THEN 2 ELSE 1
Projection(p) == IF p = 2 THEN 100 ELSE 0
Value(e, k) == (e + 1) * 10 + k
Modes == {"mutation", "defer", "stream", "event"}

VARIABLES epoch, wave, phase, ready, memoize, queued, alive, pending, destinations,
  cached, cacheRaw, cacheEpoch, cacheSuccess, batchAborted, expired, batches,
  writes, reads, stores, boundaries, failures
vars == <<epoch, wave, phase, ready, memoize, queued, alive, pending, destinations,
  cached, cacheRaw, cacheEpoch, cacheSuccess, batchAborted, expired, batches,
  writes, reads, stores, boundaries, failures>>

Init ==
  /\ epoch = 0 /\ wave = 0 /\ phase = "queue" /\ ready = FALSE
  /\ memoize \in (IF Scenario = "success" THEN BOOLEAN ELSE {TRUE}) /\ queued = {1, 3}
  /\ alive = [p \in Positions |-> TRUE] /\ pending = {}
  /\ destinations = [k \in Keys |-> {}]
  /\ cached = {} /\ cacheRaw = [k \in Keys |-> 0]
  /\ cacheEpoch = [k \in Keys |-> 0] /\ cacheSuccess = [k \in Keys |-> TRUE]
  /\ batchAborted = FALSE /\ expired = FALSE
  /\ batches = <<>> /\ writes = <<>> /\ reads = <<>> /\ stores = <<>>
  /\ boundaries = <<>> /\ failures = <<>>

RequestedPositions == SelectSeq(PositionOrder, LAMBDA p : p \in queued /\ alive[p])
RequestedKeys == [i \in 1..Len(RequestedPositions) |-> Canonical(RequestedPositions[i])]
UniqueKeys == SelectSeq(<<1, 2>>, LAMBDA k : k \in {Canonical(p) : p \in {target \in queued : alive[target]}})
Hits == IF memoize THEN cached ELSE {}
MissingKeys == SelectSeq(UniqueKeys, LAMBDA k : k \notin Hits)
Waiting(k) == {p \in queued : Canonical(p) = k}
Writable(k) == SelectSeq(PositionOrder,
  LAMBDA p : p \in destinations[k] /\ alive[p] /\ ~expired)
Delivery(k, rawValue, success) ==
  LET targets == Writable(k) IN
  [i \in 1..Len(targets) |->
    [position |-> targets[i], key |-> k, expectedKey |-> Canonical(targets[i]),
     raw |-> rawValue, selected |-> IF success THEN rawValue + Projection(targets[i]) ELSE 0,
     success |-> success, aliveAtWrite |-> alive[targets[i]], expiredAtWrite |-> expired]]
Recipients(output) == {output[i].position : i \in 1..Len(output)}
FailureRecord(expected, output) ==
  [expected |-> expected, delivered |-> Recipients(output), count |-> Len(output)]
NoLivePending == \A k \in pending : \A p \in destinations[k] : ~alive[p]

MarkReady ==
  /\ phase = "queue" /\ ~ready
  /\ ready' = TRUE
  /\ UNCHANGED <<epoch, wave, phase, memoize, queued, alive, pending, destinations,
    cached, cacheRaw, cacheEpoch, cacheSuccess, batchAborted, expired, batches,
    writes, reads, stores, boundaries, failures>>

JoinDuplicate ==
  /\ 2 \notin queued /\ ~expired
  /\ (phase = "queue" \/ (phase = "pending" /\ 1 \in pending /\ ~batchAborted))
  /\ queued' = queued \cup {2}
  /\ destinations' = IF phase = "pending"
    THEN [destinations EXCEPT ![1] = @ \cup {2}] ELSE destinations
  /\ UNCHANGED <<epoch, wave, phase, ready, memoize, alive, pending,
    cached, cacheRaw, cacheEpoch, cacheSuccess, batchAborted, expired, batches,
    writes, reads, stores, boundaries, failures>>

Flush ==
  /\ phase = "queue" /\ ready /\ ~expired
  /\ phase' = "pending"
  /\ pending' = {MissingKeys[i] : i \in 1..Len(MissingKeys)}
  /\ destinations' = [k \in Keys |-> Waiting(k)]
  /\ batchAborted' = FALSE
  /\ batches' = Append(batches, [keys |-> MissingKeys, hits |-> Hits, ready |-> ready])
  /\ reads' = reads \o [i \in 1..Len(SelectSeq(UniqueKeys, LAMBDA k : k \in Hits)) |->
    LET k == SelectSeq(UniqueKeys, LAMBDA item : item \in Hits)[i] IN
      [currentEpoch |-> epoch, storedEpoch |-> cacheEpoch[k]]]
  /\ writes' = writes \o
    LET targets == SelectSeq(RequestedPositions, LAMBDA p : Canonical(p) \in Hits) IN
    [i \in 1..Len(targets) |-> LET p == targets[i] k == Canonical(p) IN
      [position |-> p, key |-> k, expectedKey |-> Canonical(p), raw |-> cacheRaw[k],
       selected |-> IF cacheSuccess[k] THEN cacheRaw[k] + Projection(p) ELSE 0,
       success |-> cacheSuccess[k], aliveAtWrite |-> alive[p], expiredAtWrite |-> expired]]
  /\ UNCHANGED <<epoch, wave, ready, memoize, queued, alive, cached, cacheRaw,
    cacheEpoch, cacheSuccess, expired, stores, boundaries, failures>>

Settle(k, success) ==
  /\ phase = "pending" /\ k \in pending
  /\ (success \/ Scenario = "failure")
  /\ LET rawValue == IF success THEN Value(epoch, k) ELSE 0
         output == Delivery(k, rawValue, success)
         keep == memoize /\ success /\ ~expired /\ ~batchAborted
     IN /\ pending' = pending \ {k}
        /\ batchAborted' = (batchAborted \/
             ((pending \ {k}) # {} /\
              (\A waiting \in pending \ {k} : \A p \in destinations[waiting] : ~alive[p])))
        /\ writes' = writes \o output
        /\ failures' = IF success THEN failures ELSE
          Append(failures, FailureRecord(Recipients(Delivery(k, rawValue, success)), output))
        /\ cached' = IF keep THEN cached \cup {k} ELSE cached
        /\ cacheRaw' = IF keep THEN [cacheRaw EXCEPT ![k] = rawValue] ELSE cacheRaw
        /\ cacheEpoch' = IF keep THEN [cacheEpoch EXCEPT ![k] = epoch] ELSE cacheEpoch
        /\ cacheSuccess' = IF keep THEN [cacheSuccess EXCEPT ![k] = success] ELSE cacheSuccess
        /\ stores' = IF keep THEN Append(stores,
             [key |-> k, epoch |-> epoch, success |-> success, expired |-> expired, aborted |-> batchAborted]) ELSE stores
  /\ UNCHANGED <<epoch, wave, phase, ready, memoize, queued, alive, destinations,
    expired, batches, reads, boundaries>>

FailBatch ==
  /\ Scenario = "failure"
  /\ phase = "pending" /\ pending # {}
  /\ LET intended == (IF 1 \in pending THEN Delivery(1, 0, FALSE) ELSE <<>>) \o
                     (IF 2 \in pending THEN Delivery(2, 0, FALSE) ELSE <<>>)
         output == intended
         expected == {p \in Positions : alive[p] /\ ~expired /\
           (\E k \in pending : p \in destinations[k])}
     IN /\ writes' = writes \o output
        /\ failures' = Append(failures, FailureRecord(expected, output))
  /\ pending' = {}
  /\ UNCHANGED <<epoch, wave, phase, ready, memoize, queued, alive, destinations,
    cached, cacheRaw, cacheEpoch, cacheSuccess, batchAborted, expired, batches,
    reads, stores, boundaries>>

Cancel(p) ==
  /\ Scenario = "cancel" /\ p = 1
  /\ phase \in {"queue", "pending"} /\ alive[p]
  /\ alive' = [alive EXCEPT ![p] = FALSE]
  /\ batchAborted' = (pending # {} /\
    (\A k \in pending : \A target \in destinations[k] : target = p \/ ~alive[target]))
  /\ UNCHANGED <<epoch, wave, phase, ready, memoize, queued, pending, destinations,
    cached, cacheRaw, cacheEpoch, cacheSuccess, expired, batches,
    writes, reads, stores, boundaries, failures>>

Expire ==
  /\ Scenario = "deadline"
  /\ phase \in {"queue", "pending"} /\ ~expired
  /\ expired' = TRUE /\ batchAborted' = (pending # {})
  /\ UNCHANGED <<epoch, wave, phase, ready, memoize, queued, alive, pending,
    destinations, cached, cacheRaw, cacheEpoch, cacheSuccess, batches,
    writes, reads, stores, boundaries, failures>>

NextWave ==
  /\ phase = "pending" /\ pending = {} /\ wave = 0 /\ ~expired
  /\ wave' = 1 /\ phase' = "queue" /\ ready' = FALSE
  /\ queued' = {1, 3} /\ alive' = [p \in Positions |-> TRUE]
  /\ destinations' = [k \in Keys |-> {}] /\ batchAborted' = FALSE
  /\ UNCHANGED <<epoch, memoize, pending, cached, cacheRaw, cacheEpoch,
    cacheSuccess, expired, batches, writes, reads, stores, boundaries, failures>>

Boundary(mode) ==
  /\ mode = Scenario
  /\ phase = "pending" /\ wave = 1 /\ epoch = 0 /\ pending = {} /\ ~expired
  /\ epoch' = 1 /\ wave' = 0 /\ phase' = "queue" /\ ready' = FALSE
  /\ queued' = {1, 3} /\ alive' = [p \in Positions |-> TRUE] /\ pending' = {}
  /\ destinations' = [k \in Keys |-> {}] /\ batchAborted' = FALSE
  /\ cached' = {}
  /\ boundaries' = Append(boundaries, [mode |-> mode, unsettled |-> pending])
  /\ UNCHANGED <<memoize, cacheRaw, cacheEpoch, cacheSuccess, expired, batches,
    writes, reads, stores, failures>>

Next == MarkReady \/ JoinDuplicate \/ Flush \/ FailBatch \/ Expire \/ NextWave
  \/ (\E k \in Keys, success \in BOOLEAN : Settle(k, success))
  \/ (\E p \in Positions : Cancel(p)) \/ (\E mode \in Modes : Boundary(mode))

Spec == Init /\ [][Next]_vars

\* @ref LLP 0023#loader-delivery
Dedupe == \A b \in 1..Len(batches) : \A k \in Keys :
  Cardinality({i \in 1..Len(batches[b].keys) : batches[b].keys[i] = k}) <= 1
\* @ref LLP 0023#loader-delivery
ResultOrdering == \A i \in 1..Len(writes) : writes[i].key = writes[i].expectedKey
\* @ref LLP 0023#loader-delivery
ProjectionIsolation ==
  /\ \A k \in cached : cacheSuccess[k] => cacheRaw[k] = Value(cacheEpoch[k], k)
  /\ \A i \in 1..Len(writes) : writes[i].success =>
       writes[i].selected = writes[i].raw + Projection(writes[i].position)
\* @ref LLP 0023#loader-delivery
LoadableMaterialized == \A i \in 1..Len(writes) : writes[i].success =>
  writes[i].raw \notin Keys
\* @ref LLP 0023#loader-delivery
FailureFanout == \A i \in 1..Len(failures) :
  failures[i].expected = failures[i].delivered /\
  failures[i].count = Cardinality(failures[i].expected)
\* @ref LLP 0023#loader-scope
NoFailureCaching ==
  /\ \A k \in cached : cacheSuccess[k]
  /\ \A i \in 1..Len(stores) : stores[i].success /\ ~stores[i].expired /\ ~stores[i].aborted
\* @ref LLP 0023#loader-cancellation
NoDeadWrites == \A i \in 1..Len(writes) : writes[i].aliveAtWrite
\* @ref LLP 0023#loader-cancellation
DeadlineSafe == \A i \in 1..Len(writes) : ~writes[i].expiredAtWrite
\* @ref LLP 0023#loader-cancellation
SharedSignal == ~batchAborted \/ expired \/ NoLivePending
\* @ref LLP 0023#loader-cancellation
AbandonedBatchAborts == pending = {} \/ ~NoLivePending \/ batchAborted
\* @ref LLP 0023#loader-scope
CacheReuse == \A b \in 1..Len(batches) : \A i \in 1..Len(batches[b].keys) :
  batches[b].keys[i] \notin batches[b].hits
\* @ref LLP 0023#loader-scope
SuccessMemoization == ~memoize \/ \A i \in 1..Len(stores) :
  stores[i].epoch = epoch => stores[i].key \in cached
\* @ref LLP 0023#loader-scope
EpochIsolation == \A i \in 1..Len(reads) : reads[i].currentEpoch = reads[i].storedEpoch
\* @ref LLP 0023#loader-scope
SerialSettlement == \A i \in 1..Len(boundaries) : boundaries[i].unsettled = {}
\* @ref LLP 0023#loader-delivery
WaveFrontier == \A b \in 1..Len(batches) : batches[b].ready
=============================================================================
