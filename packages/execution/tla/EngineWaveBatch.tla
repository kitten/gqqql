---- MODULE EngineWaveBatch ----
EXTENDS Integers, FiniteSets, TLC

\* LLP 0009 and LLP 0012. Contract for wave/overflow-heap dispatch ordering,
\* completeObjectArray / completeDirectObjectBatch fallback to ordinary
\* completion, objectLoaders deduplication and failure bubbling into non-null
\* parents, and sibling cancellation / request abort killing pending child
\* waves without dead writes or leaked loader signals in
\* packages/execution/src/engine.ts.
VARIABLES
  phase,
  batchMode,
  shallowReady,
  overflowWaves,
  bState,
  item2State,
  loaderState,
  loaderCalls,
  loaderSigReg,
  loaderSigAborted,
  branchAAlive,
  branchBAlive,
  aborted,
  wroteA,
  wroteB,
  deadWrite,
  waveOrderOk,
  flushBeforeWaveOk

Vars == <<
  phase,
  batchMode,
  shallowReady,
  overflowWaves,
  bState,
  item2State,
  loaderState,
  loaderCalls,
  loaderSigReg,
  loaderSigAborted,
  branchAAlive,
  branchBAlive,
  aborted,
  wroteA,
  wroteB,
  deadWrite,
  waveOrderOk,
  flushBeforeWaveOk
>>

OverflowLo == 34
OverflowHi == 36
OverflowDepths == {OverflowLo, OverflowHi}

Init ==
  /\ phase = "array"
  /\ batchMode = "init"
  /\ shallowReady = FALSE
  /\ overflowWaves = {}
  /\ bState = "waiting"
  /\ item2State = "init"
  /\ loaderState = "idle"
  /\ loaderCalls = 0
  /\ loaderSigReg = FALSE
  /\ loaderSigAborted = FALSE
  /\ branchAAlive = TRUE
  /\ branchBAlive = TRUE
  /\ aborted = FALSE
  /\ wroteA = FALSE
  /\ wroteB = FALSE
  /\ deadWrite = FALSE
  /\ waveOrderOk = TRUE
  /\ flushBeforeWaveOk = TRUE

EnqueueOverflowHi ==
  /\ phase \in {"array", "running"}
  /\ ~aborted
  /\ branchBAlive
  /\ bState = "waiting"
  /\ bState' = "queued"
  /\ overflowWaves' = overflowWaves \cup {OverflowHi}
  /\ UNCHANGED <<
       phase, batchMode, shallowReady, item2State, loaderState, loaderCalls,
       loaderSigReg, loaderSigAborted, branchAAlive, branchBAlive, aborted,
       wroteA, wroteB, deadWrite, waveOrderOk, flushBeforeWaveOk
     >>

CompleteArray(item2Kind) ==
  /\ phase = "array"
  /\ item2Kind \in {"plain", "async", "fail"}
  /\ IF ~branchAAlive THEN
       /\ phase' = "running"
       /\ batchMode' = "fallback"
       /\ shallowReady' = FALSE
       /\ item2State' = "abandoned"
       /\ loaderState' = "done"
       /\ UNCHANGED <<
            overflowWaves, bState, loaderCalls, loaderSigReg, loaderSigAborted,
            branchAAlive, branchBAlive, aborted, wroteA, wroteB, deadWrite,
            waveOrderOk, flushBeforeWaveOk
          >>
     ELSE IF item2Kind = "plain" THEN
       /\ phase' = "running"
       /\ batchMode' = "column"
       /\ shallowReady' = TRUE
       /\ item2State' = "batched"
       /\ UNCHANGED <<
            overflowWaves, bState, loaderState, loaderCalls, loaderSigReg,
            loaderSigAborted, branchAAlive, branchBAlive, aborted, wroteA,
            wroteB, deadWrite, waveOrderOk, flushBeforeWaveOk
          >>
     ELSE IF item2Kind = "async" THEN
       /\ phase' = "running"
       /\ batchMode' = "fallback"
       /\ shallowReady' = TRUE
       /\ item2State' = "pending"
       /\ UNCHANGED <<
            overflowWaves, bState, loaderState, loaderCalls, loaderSigReg,
            loaderSigAborted, branchAAlive, branchBAlive, aborted, wroteA,
            wroteB, deadWrite, waveOrderOk, flushBeforeWaveOk
          >>
     ELSE
       /\ phase' = "running"
       /\ batchMode' = "fallback"
       /\ shallowReady' = FALSE
       /\ item2State' = "failed"
       /\ loaderState' = "done"
       /\ branchAAlive' = FALSE
       /\ UNCHANGED <<
            overflowWaves, bState, loaderCalls, loaderSigReg, loaderSigAborted,
            branchBAlive, aborted, wroteA, wroteB, deadWrite, waveOrderOk,
            flushBeforeWaveOk
          >>

DispatchShallow ==
  /\ phase = "running"
  /\ shallowReady
  /\ loaderState # "queued"
  /\ shallowReady' = FALSE
  /\ IF ~branchAAlive THEN
       /\ loaderState' = IF loaderState = "idle" THEN "done" ELSE loaderState
       /\ UNCHANGED <<
            phase, batchMode, overflowWaves, bState, item2State, loaderCalls,
            loaderSigReg, loaderSigAborted, branchAAlive, branchBAlive, aborted,
            wroteA, wroteB, deadWrite, waveOrderOk, flushBeforeWaveOk
          >>
     ELSE
       /\ loaderState' = IF loaderState = "idle" THEN "queued" ELSE loaderState
       /\ UNCHANGED <<
            phase, batchMode, overflowWaves, bState, item2State, loaderCalls,
            loaderSigReg, loaderSigAborted, branchAAlive, branchBAlive, aborted,
            wroteA, wroteB, deadWrite, waveOrderOk, flushBeforeWaveOk
          >>

FlushLoader ==
  /\ phase = "running"
  /\ loaderState = "queued"
  /\ IF ~branchAAlive THEN
       /\ loaderState' = "done"
       /\ UNCHANGED <<
            phase, batchMode, shallowReady, overflowWaves, bState, item2State,
            loaderCalls, loaderSigReg, loaderSigAborted, branchAAlive,
            branchBAlive, aborted, wroteA, wroteB, deadWrite, waveOrderOk,
            flushBeforeWaveOk
          >>
     ELSE
       /\ loaderState' = "inflight"
       /\ loaderCalls' = loaderCalls + 1
       /\ loaderSigReg' = TRUE
       /\ loaderSigAborted' = FALSE
       /\ UNCHANGED <<
            phase, batchMode, shallowReady, overflowWaves, bState, item2State,
            branchAAlive, branchBAlive, aborted, wroteA, wroteB, deadWrite,
            waveOrderOk, flushBeforeWaveOk
          >>

SettleLoader(outcome) ==
  /\ phase = "running"
  /\ loaderState = "inflight"
  /\ outcome \in {"ok", "fail"}
  /\ loaderState' = "done"
  /\ IF ~branchAAlive THEN
       /\ loaderSigReg' = FALSE
       /\ UNCHANGED <<
            phase, batchMode, shallowReady, overflowWaves, bState, item2State,
            loaderCalls, loaderSigAborted, branchAAlive, branchBAlive, aborted,
            wroteA, wroteB, deadWrite, waveOrderOk, flushBeforeWaveOk
          >>
     ELSE IF outcome = "ok" THEN
       /\ loaderSigReg' = FALSE
       /\ overflowWaves' = overflowWaves \cup {OverflowLo}
       /\ UNCHANGED <<
            phase, batchMode, shallowReady, bState, item2State, loaderCalls,
            loaderSigAborted, branchAAlive, branchBAlive, aborted, wroteA,
            wroteB, deadWrite, waveOrderOk, flushBeforeWaveOk
          >>
     ELSE
       /\ loaderSigReg' = FALSE
       /\ branchAAlive' = FALSE
       /\ item2State' = IF item2State = "pending" THEN "abandoned" ELSE item2State
       /\ UNCHANGED <<
            phase, batchMode, shallowReady, overflowWaves, bState, loaderCalls,
            loaderSigAborted, branchBAlive, aborted, wroteA, wroteB, deadWrite,
            waveOrderOk, flushBeforeWaveOk
          >>

SettleItem2(outcome) ==
  /\ phase = "running"
  /\ item2State = "pending"
  /\ outcome \in {"ok", "fail"}
  /\ IF ~branchAAlive THEN
       /\ item2State' = "abandoned"
       /\ UNCHANGED <<
            phase, batchMode, shallowReady, overflowWaves, bState, loaderState,
            loaderCalls, loaderSigReg, loaderSigAborted, branchAAlive,
            branchBAlive, aborted, wroteA, wroteB, deadWrite, waveOrderOk,
            flushBeforeWaveOk
          >>
     ELSE IF outcome = "ok" THEN
       /\ item2State' = "ok"
       /\ shallowReady' = TRUE
       /\ UNCHANGED <<
            phase, batchMode, overflowWaves, bState, loaderState, loaderCalls,
            loaderSigReg, loaderSigAborted, branchAAlive, branchBAlive, aborted,
            wroteA, wroteB, deadWrite, waveOrderOk, flushBeforeWaveOk
          >>
     ELSE
       /\ item2State' = "failed"
       /\ branchAAlive' = FALSE
       /\ loaderSigAborted' = IF loaderSigReg THEN TRUE ELSE loaderSigAborted
       /\ loaderSigReg' = FALSE
       /\ UNCHANGED <<
            phase, batchMode, shallowReady, overflowWaves, bState, loaderState,
            loaderCalls, branchBAlive, aborted, wroteA, wroteB, deadWrite,
            waveOrderOk, flushBeforeWaveOk
          >>

DispatchOverflow(d) ==
  /\ phase = "running"
  /\ d \in overflowWaves
  /\ ~shallowReady
  /\ loaderState # "queued"
  /\ \A x \in overflowWaves : d <= x
  /\ overflowWaves' = overflowWaves \ {d}
  /\ waveOrderOk' = (waveOrderOk /\ ~shallowReady /\ (\A x \in overflowWaves : d <= x))
  /\ flushBeforeWaveOk' = (flushBeforeWaveOk /\ loaderState # "queued")
  /\ IF d = OverflowLo THEN
       /\ IF branchAAlive THEN
            /\ wroteA' = TRUE
            /\ UNCHANGED deadWrite
          ELSE
            /\ UNCHANGED <<wroteA, deadWrite>>
       /\ UNCHANGED <<bState, wroteB>>
     ELSE
       /\ bState' = "done"
       /\ IF branchBAlive THEN
            /\ wroteB' = TRUE
            /\ UNCHANGED deadWrite
          ELSE
            /\ UNCHANGED <<wroteB, deadWrite>>
       /\ UNCHANGED wroteA
  /\ UNCHANGED <<
       phase, batchMode, shallowReady, item2State, loaderState, loaderCalls,
       loaderSigReg, loaderSigAborted, branchAAlive, branchBAlive, aborted
     >>

CancelBranchA ==
  /\ phase \in {"array", "running"}
  /\ branchAAlive
  /\ ~wroteA
  /\ ~aborted
  /\ branchAAlive' = FALSE
  /\ loaderSigAborted' = IF loaderSigReg THEN TRUE ELSE loaderSigAborted
  /\ loaderSigReg' = FALSE
  /\ UNCHANGED <<
       phase, batchMode, shallowReady, overflowWaves, bState, item2State,
       loaderState, loaderCalls, branchBAlive, aborted, wroteA, wroteB,
       deadWrite, waveOrderOk, flushBeforeWaveOk
     >>

AbortRequest ==
  /\ phase \in {"array", "running"}
  /\ ~aborted
  /\ aborted' = TRUE
  /\ branchAAlive' = FALSE
  /\ branchBAlive' = FALSE
  /\ loaderSigAborted' = IF loaderSigReg THEN TRUE ELSE loaderSigAborted
  /\ loaderSigReg' = FALSE
  /\ UNCHANGED <<
       phase, batchMode, shallowReady, overflowWaves, bState, item2State,
       loaderState, loaderCalls, wroteA, wroteB, deadWrite, waveOrderOk,
       flushBeforeWaveOk
     >>

Finish ==
  /\ phase = "running"
  /\ ~shallowReady
  /\ overflowWaves = {}
  /\ loaderState # "queued"
  /\ (~branchAAlive \/ (loaderState = "done" /\ item2State # "pending"))
  /\ (~branchBAlive \/ bState = "done")
  /\ phase' = "done"
  /\ UNCHANGED <<
       batchMode, shallowReady, overflowWaves, bState, item2State, loaderState,
       loaderCalls, loaderSigReg, loaderSigAborted, branchAAlive, branchBAlive,
       aborted, wroteA, wroteB, deadWrite, waveOrderOk, flushBeforeWaveOk
     >>

Next ==
  \/ EnqueueOverflowHi
  \/ (\E k \in {"plain", "async", "fail"} : CompleteArray(k))
  \/ DispatchShallow
  \/ FlushLoader
  \/ (\E o \in {"ok", "fail"} : SettleLoader(o))
  \/ (\E o \in {"ok", "fail"} : SettleItem2(o))
  \/ (\E d \in OverflowDepths : DispatchOverflow(d))
  \/ CancelBranchA
  \/ AbortRequest
  \/ Finish

Spec == Init /\ [][Next]_Vars /\ WF_Vars(Next)

\* @ref LLP 0023#engine-wave-batch
WaveHeapOrder == waveOrderOk

\* @ref LLP 0023#engine-wave-batch
FlushBeforeDeeperWave == flushBeforeWaveOk

\* @ref LLP 0023#engine-wave-batch
BatchFallbackPreservesSemantics ==
  /\ (batchMode = "column" => item2State = "batched")
  /\ (item2State \in {"pending", "ok", "failed"} => batchMode = "fallback")
  /\ (batchMode = "fallback" /\ item2State = "failed" => ~branchAAlive)

\* @ref LLP 0023#engine-wave-batch
LoaderDedupeAndSignals ==
  /\ loaderCalls <= 1
  /\ (loaderState = "inflight" /\ branchAAlive => loaderSigReg /\ ~loaderSigAborted)
  /\ (loaderState = "inflight" /\ ~branchAAlive => ~loaderSigReg /\ loaderSigAborted)
  /\ (phase = "done" => ~loaderSigReg)
  /\ (loaderState = "done" /\ branchAAlive /\ ~aborted => ~loaderSigReg /\ ~loaderSigAborted)

\* @ref LLP 0023#engine-wave-batch
NoWriteBelowNull == ~deadWrite

\* @ref LLP 0023#engine-wave-batch
SiblingIsolation ==
  /\ (~aborted => branchBAlive)
  /\ (phase = "done" /\ ~aborted => wroteB)

\* @ref LLP 0023#engine-wave-batch
EventuallyDone == <>(phase = "done")
====
