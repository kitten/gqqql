export default [
  {
    name: 'pop arbitrary overflow wave depth instead of the binary min-heap minimum',
    property: 'WaveHeapOrder',
    find: '  /\\ ~shallowReady\n  /\\ loaderState # "queued"\n  /\\ \\A x \\in overflowWaves : d <= x',
    replace: '  /\\ ~shallowReady\n  /\\ loaderState # "queued"',
  },
  {
    name: 'dispatch overflow-heap wave while a shallow depth wave is still ready',
    property: 'WaveHeapOrder',
    find: '  /\\ d \\in overflowWaves\n  /\\ ~shallowReady\n  /\\ loaderState # "queued"',
    replace: '  /\\ d \\in overflowWaves\n  /\\ loaderState # "queued"',
  },
  {
    name: 'dispatch deeper overflow wave before flushing pending loaders at the current wave boundary',
    property: 'FlushBeforeDeeperWave',
    find: '  /\\ ~shallowReady\n  /\\ loaderState # "queued"\n  /\\ \\A x \\in overflowWaves : d <= x\n  /\\ overflowWaves\' = overflowWaves \\ {d}',
    replace:
      '  /\\ ~shallowReady\n  /\\ \\A x \\in overflowWaves : d <= x\n  /\\ overflowWaves\' = overflowWaves \\ {d}',
  },
  {
    name: 'stay on column batch mode instead of falling back to ordinary completion on an async array element',
    property: 'BatchFallbackPreservesSemantics',
    find: '     ELSE IF item2Kind = "async" THEN\n       /\\ phase\' = "running"\n       /\\ batchMode\' = "fallback"',
    replace:
      '     ELSE IF item2Kind = "async" THEN\n       /\\ phase\' = "running"\n       /\\ batchMode\' = "column"',
  },
  {
    name: 'fail to bubble non-null array element failure into the nullable parent during fallback',
    property: 'BatchFallbackPreservesSemantics',
    find: '       /\\ item2State\' = "failed"\n       /\\ loaderState\' = "done"\n       /\\ branchAAlive\' = FALSE',
    replace:
      '       /\\ item2State\' = "failed"\n       /\\ loaderState\' = "done"\n       /\\ branchAAlive\' = branchAAlive',
  },
  {
    name: 'bypass objectLoader key deduplication and dispatch a duplicate backend batch when item2 resolves late',
    property: 'LoaderDedupeAndSignals',
    find: '       /\\ loaderState\' = IF loaderState = "idle" THEN "queued" ELSE loaderState',
    replace:
      '       /\\ loaderState\' = IF loaderState \\in {"idle", "done"} THEN "queued" ELSE loaderState',
  },
  {
    name: 'leak in-flight loader signal registration instead of aborting when sibling non-null cancels branchA',
    property: 'LoaderDedupeAndSignals',
    find: '  /\\ branchAAlive\' = FALSE\n  /\\ loaderSigAborted\' = IF loaderSigReg THEN TRUE ELSE loaderSigAborted\n  /\\ loaderSigReg\' = FALSE',
    replace:
      '  /\\ branchAAlive\' = FALSE\n  /\\ loaderSigAborted\' = loaderSigAborted\n  /\\ loaderSigReg\' = loaderSigReg',
  },
  {
    name: 'leak loader signal registration on normal live loader settlement',
    property: 'LoaderDedupeAndSignals',
    find: '     ELSE IF outcome = "ok" THEN\n       /\\ loaderSigReg\' = FALSE\n       /\\ overflowWaves\' = overflowWaves \\cup {OverflowLo}',
    replace:
      '     ELSE IF outcome = "ok" THEN\n       /\\ loaderSigReg\' = loaderSigReg\n       /\\ overflowWaves\' = overflowWaves \\cup {OverflowLo}',
  },
  {
    name: 'write below nulled branchA when a queued overflow child wave drains after cancellation',
    property: 'NoWriteBelowNull',
    find: '       /\\ IF branchAAlive THEN\n            /\\ wroteA\' = TRUE\n            /\\ UNCHANGED deadWrite\n          ELSE\n            /\\ UNCHANGED <<wroteA, deadWrite>>',
    replace:
      '       /\\ IF branchAAlive THEN\n            /\\ wroteA\' = TRUE\n            /\\ UNCHANGED deadWrite\n          ELSE\n            /\\ deadWrite\' = TRUE\n            /\\ UNCHANGED wroteA',
  },
  {
    name: 'spill branchA sibling cancellation into unrelated branchB',
    property: 'SiblingIsolation',
    find: '  /\\ branchAAlive\' = FALSE\n  /\\ loaderSigAborted\' = IF loaderSigReg THEN TRUE ELSE loaderSigAborted\n  /\\ loaderSigReg\' = FALSE\n  /\\ UNCHANGED <<\n       phase, batchMode, shallowReady, overflowWaves, bState, item2State,\n       loaderState, loaderCalls, branchBAlive, aborted, wroteA, wroteB,\n       deadWrite, waveOrderOk, flushBeforeWaveOk\n     >>',
    replace:
      '  /\\ branchAAlive\' = FALSE\n  /\\ branchBAlive\' = FALSE\n  /\\ loaderSigAborted\' = IF loaderSigReg THEN TRUE ELSE loaderSigAborted\n  /\\ loaderSigReg\' = FALSE\n  /\\ UNCHANGED <<\n       phase, batchMode, shallowReady, overflowWaves, bState, item2State,\n       loaderState, loaderCalls, aborted, wroteA, wroteB,\n       deadWrite, waveOrderOk, flushBeforeWaveOk\n     >>',
  },
  {
    name: 'stall execution instead of finishing after branchA is cancelled or fails without writing',
    property: 'EventuallyDone',
    find: '  /\\ (~branchAAlive \\/ (loaderState = "done" /\\ item2State # "pending"))\n  /\\ (~branchBAlive \\/ bState = "done")\n  /\\ phase\' = "done"',
    replace:
      '  /\\ (~branchAAlive \\/ (loaderState = "done" /\\ item2State # "pending"))\n  /\\ (~branchBAlive \\/ bState = "done")\n  /\\ wroteA\n  /\\ phase\' = "done"',
  },
].map(mutant => ({
  ...mutant,
  file: 'EngineWaveBatch.tla',
  module: 'EngineWaveBatch.tla',
}));
