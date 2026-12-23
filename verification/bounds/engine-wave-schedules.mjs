// @ref LLP 0004#model-derived-schedules
// @ref LLP 0009#executor
import assert from 'node:assert/strict';
import { setImmediate as turn } from 'node:timers/promises';
import { createLoader } from '@gqqql/execution';
import { createGraphQL } from '@gqqql/runtime';

function deferredPromise() {
  let resolve;
  let reject;
  const promise = new Promise((accept, fail) => {
    resolve = accept;
    reject = fail;
  });
  return { promise, resolve, reject };
}

export const engineWaveBatch = {
  states: [
    'array',
    'shallow',
    'loaderFlush',
    'loaderSignal',
    'overflowOrder',
    'cancel',
    'settled',
  ],
  run(_, plan, delays, observe) {
    const api = createGraphQL();
    return runEngineWaveBatch(api, plan, delays, observe);
  },
};

export function engineWaveBatchChoices({ value, out }) {
  if (value.phase === 'done') return [];

  if (value.phase === 'array') {
    if (!value.branchAAlive) {
      return out.filter(e => e.action === 'CompleteArray("plain")');
    }
    if (value.bState === 'queued') {
      return out.filter(e => e.action.startsWith('CompleteArray('));
    }
    return out.filter(
      e =>
        e.action.startsWith('CompleteArray(') ||
        e.action === 'CancelBranchA' ||
        e.action === 'EnqueueOverflowHi',
    );
  }

  if (value.shallowReady && value.loaderState !== 'queued') {
    return out.filter(e => e.action === 'DispatchShallow');
  }
  if (value.loaderState === 'queued') {
    return out.filter(e => e.action === 'FlushLoader');
  }

  const waves = value.overflowWaves.elements;
  if (waves.includes(34)) {
    if (value.bState === 'waiting' && value.branchAAlive && !value.aborted) {
      return out.filter(
        e =>
          e.action === 'DispatchOverflow(34)' ||
          e.action === 'EnqueueOverflowHi' ||
          e.action === 'CancelBranchA',
      );
    }
    return out.filter(e => e.action === 'DispatchOverflow(34)');
  }
  if (waves.includes(36)) {
    return out.filter(e => e.action === 'DispatchOverflow(36)');
  }

  if (value.loaderState === 'inflight') {
    if (!value.branchAAlive) {
      if (value.bState === 'waiting' && value.branchBAlive) {
        return out.filter(
          e => e.action === 'SettleLoader("ok")' || e.action === 'EnqueueOverflowHi',
        );
      }
      return out.filter(e => e.action === 'Finish');
    }
    return out.filter(e => {
      if (e.action === 'SettleLoader("ok")' || e.action === 'SettleLoader("fail")') return true;
      if (e.action === 'CancelBranchA') return true;
      if (e.action === 'AbortRequest' && value.item2State !== 'pending') return true;
      if (
        value.item2State === 'pending' &&
        (e.action === 'SettleItem2("ok")' || e.action === 'SettleItem2("fail")')
      ) {
        return true;
      }
      return false;
    });
  }

  if (value.item2State === 'pending') {
    if (!value.branchAAlive) {
      if (value.bState === 'waiting' && value.branchBAlive) {
        return out.filter(e => e.action === 'EnqueueOverflowHi');
      }
      return out.filter(e => e.action === 'Finish');
    }
    return out.filter(
      e => e.action === 'SettleItem2("ok")' || e.action === 'SettleItem2("fail")',
    );
  }

  if (value.bState === 'waiting' && value.branchBAlive) {
    return out.filter(
      e =>
        e.action === 'EnqueueOverflowHi' ||
        (value.batchMode === 'column' && value.wroteA && e.action === 'AbortRequest'),
    );
  }

  return out.filter(e => e.action === 'Finish');
}

export function engineWaveBatchPlan(path) {
  const end = path.at(-1).to.value;
  assert.equal(end.phase, 'done');

  const steps = [];
  let pendingWithB = false;

  for (let i = 0; i < path.length; i++) {
    const { action, from, to } = path[i];
    if (action === 'EnqueueOverflowHi') {
      const next = path[i + 1];
      if (next?.action.startsWith('CompleteArray(')) {
        pendingWithB = true;
        continue;
      }
      steps.push({
        kind: 'enqueueB',
        branchAAlive: to.value.branchAAlive,
        loaderSigAborted: to.value.loaderSigAborted,
      });
      continue;
    }

    if (action.startsWith('CompleteArray(')) {
      const item2Kind = /"([a-z]+)"/.exec(action)[1];
      steps.push({
        kind: 'completeArray',
        item2Kind,
        withB: pendingWithB,
        branchAAlive: to.value.branchAAlive,
      });
      pendingWithB = false;
      continue;
    }

    if (action.startsWith('SettleLoader(')) {
      const outcome = /"([a-z]+)"/.exec(action)[1];
      const next = path[i + 1];
      let withB = false;
      let withCancelA = false;
      if (outcome === 'ok' && from.value.branchAAlive && next?.action === 'EnqueueOverflowHi') {
        withB = true;
        i++;
      } else if (outcome === 'ok' && from.value.branchAAlive && next?.action === 'CancelBranchA') {
        withCancelA = true;
        i++;
      }
      const after = path[i].to.value;
      steps.push({
        kind: 'settleLoader',
        outcome,
        withB,
        withCancelA,
        wasAlive: from.value.branchAAlive,
        branchAAlive: after.branchAAlive,
        loaderSigAborted: after.loaderSigAborted,
      });
      continue;
    }

    if (action.startsWith('SettleItem2(')) {
      const outcome = /"([a-z]+)"/.exec(action)[1];
      steps.push({
        kind: 'settleItem2',
        outcome,
        wasAlive: from.value.branchAAlive,
        branchAAlive: to.value.branchAAlive,
        loaderSigAborted: to.value.loaderSigAborted,
        loaderWasInflight: from.value.loaderState === 'inflight',
      });
      continue;
    }

    if (action === 'CancelBranchA') {
      steps.push({
        kind: 'cancelA',
        loaderWasInflight: from.value.loaderState === 'inflight',
        loaderSigAborted: to.value.loaderSigAborted,
      });
      continue;
    }

    if (action === 'AbortRequest') {
      steps.push({
        kind: 'abort',
        loaderWasInflight: from.value.loaderState === 'inflight',
        loaderSigAborted: to.value.loaderSigAborted,
      });
    }
  }

  return {
    steps,
    batchMode: end.batchMode,
    loaderCalls: end.loaderCalls,
    loaderSigAborted: end.loaderSigAborted,
    branchAAlive: end.branchAAlive,
    branchBAlive: end.branchBAlive,
    aborted: end.aborted,
    wroteA: end.wroteA,
    wroteB: end.wroteB,
  };
}

function buildChainSelection(depth, leafName) {
  let body = leafName;
  for (let i = 0; i < depth; i++) body = `next { ${body} }`;
  return body;
}

function makeChain(depth, leafKey, leafValue, gateAtDepth, gate) {
  let node = { [leafKey]: leafValue };
  for (let d = depth - 1; d >= 0; d--) {
    if (d === gateAtDepth) {
      node = {
        next: () => gate.promise,
      };
    } else {
      node = { next: node };
    }
  }
  return node;
}

const SDL = `
  type Query {
    branchA: BranchA
    branchB: BranchB
  }
  type BranchA {
    cancelA: String!
    items: [Item!]!
  }
  type Item {
    id: Int!
    node: LoadedNode!
  }
  type LoadedNode {
    next: DeepNode!
  }
  type DeepNode {
    next: DeepNode
    leafA: String!
    leafB: String!
  }
  type BranchB {
    next: DeepNode!
  }
`;

const LOADED_CHAIN_HOPS = 29;
const BRANCH_B_HOPS = 34;
const QUERY = `{
  branchA {
    cancelA
    items {
      id
      node {
        next { ${buildChainSelection(LOADED_CHAIN_HOPS, 'leafA')} }
      }
    }
  }
  branchB {
    next { ${buildChainSelection(BRANCH_B_HOPS, 'leafB')} }
  }
}`;

export async function runEngineWaveBatch(api, plan, delays, observe) {
  const schema = api.schemaFromSDL(SDL);
  const document = api.parse(QUERY);
  assert.deepEqual(api.validate(schema, document), []);

  const controller = new AbortController();
  const cancelAGate = deferredPromise();
  const itemsGate = deferredPromise();
  const item2Gate = deferredPromise();
  const loaderGate = deferredPromise();
  const gateB = deferredPromise();

  let loaderCalls = 0;
  let loaderSignal;
  const events = [];
  let leafACalls = 0;
  let leafBCalls = 0;

  const nodeLoader = createLoader({
    cache: true,
    batch: (_keys, _ctx, signal) => {
      loaderCalls++;
      loaderSignal = signal;
      events.push('flush');
      return loaderGate.promise;
    },
  });
  const okLoadedResult = () => [
    { next: makeChain(LOADED_CHAIN_HOPS, 'leafA', 'ok-A', -1, null) },
  ];
  const node36 = { leafB: 'ok-B' };

  const leakedRejections = [];
  const onRejection = reason => leakedRejections.push(reason);
  process.on('unhandledRejection', onRejection);

  let outcome;
  const execution = api.execute({
    schema,
    document,
    signal: controller.signal,
    root: {
      branchA: {},
      branchB: {
        next: makeChain(BRANCH_B_HOPS, 'leafB', 'ok-B', BRANCH_B_HOPS - 1, gateB),
      },
    },
    objectLoaders: {
      LoadedNode: {
        loader: nodeLoader,
        isKey: value => typeof value === 'string',
      },
    },
    plainResolvers: {
      'BranchA.cancelA': () => cancelAGate.promise,
      'BranchA.items': () => itemsGate.promise,
      'Item.node': parent => {
        events.push('shallow');
        return parent.node;
      },
      'DeepNode.leafA': parent => {
        leafACalls++;
        events.push('leafA');
        return parent.leafA;
      },
      'DeepNode.leafB': parent => {
        leafBCalls++;
        events.push('leafB');
        return parent.leafB;
      },
    },
  });

  Promise.resolve(execution).then(
    value => {
      outcome = { value };
    },
    error => {
      outcome = { error };
    },
  );

  try {
    await turn();
    assert.equal(outcome, undefined, 'Expected execution to wait on gates');

    for (let i = 0; i < plan.steps.length; i++) {
      if (delays[i]) await turn();
      const step = plan.steps[i];

      if (step.kind === 'completeArray') {
        const items =
          step.item2Kind === 'plain'
            ? [
                { id: 1, node: 'k1' },
                { id: 2, node: 'k1' },
              ]
            : step.item2Kind === 'async'
              ? [{ id: 1, node: 'k1' }, item2Gate.promise]
              : [{ id: 1, node: 'k1' }, null];

        if (step.withB) {
          gateB.resolve(node36);
          itemsGate.resolve(items);
        } else {
          itemsGate.resolve(items);
        }
        await turn();
        observe('array', { item2Kind: step.item2Kind, withB: step.withB });

        if (step.branchAAlive && step.item2Kind !== 'fail') {
          observe('shallow', events.filter(e => e === 'shallow').length);
          observe('loaderFlush', loaderCalls);
          assert.equal(loaderCalls, 1, 'Expected single deduplicated loader flush');
          assert.equal(loaderSignal?.aborted, false, 'Expected live loader signal after flush');
          if (step.withB) {
            const flushIdx = events.indexOf('flush');
            const leafBIdx = events.indexOf('leafB');
            assert.ok(flushIdx >= 0 && leafBIdx > flushIdx, 'Expected shallow+flush before overflow 36: ' + events);
            observe('overflowOrder', events.slice());
          }
        }
      } else if (step.kind === 'settleLoader') {
        const loaderResult = step.outcome === 'ok' ? okLoadedResult() : [null];
        if (step.withB) {
          gateB.resolve(node36);
          loaderGate.resolve(loaderResult);
        } else if (step.withCancelA) {
          loaderGate.resolve(loaderResult);
          cancelAGate.resolve(null);
        } else {
          loaderGate.resolve(loaderResult);
        }
        await turn();

        if (step.withB) {
          const idxA = events.indexOf('leafA');
          const idxB = events.indexOf('leafB');
          assert.ok(idxA >= 0 && idxB > idxA, 'Expected overflow min-heap 34 before 36: ' + events);
          observe('overflowOrder', events.slice());
        }
        if (step.withCancelA) {
          assert.equal(leafACalls, 0, 'Queued child wave must not write below nulled branchA');
          observe('cancel', { leafACalls, kind: 'queuedWave' });
        }
        if (loaderSignal) {
          assert.equal(loaderSignal.aborted, step.loaderSigAborted, 'Loader signal mismatch after settleLoader');
          observe('loaderSignal', loaderSignal.aborted);
        }
      } else if (step.kind === 'settleItem2') {
        item2Gate.resolve(step.outcome === 'ok' ? { id: 2, node: 'k1' } : null);
        await turn();
        if (loaderSignal) {
          assert.equal(loaderSignal.aborted, step.loaderSigAborted, 'Loader signal mismatch after settleItem2');
          observe('loaderSignal', loaderSignal.aborted);
        }
        assert.equal(loaderCalls, plan.loaderCalls, 'Loader call count must stay deduplicated');
      } else if (step.kind === 'enqueueB') {
        gateB.resolve(node36);
        await turn();
        if (loaderSignal) {
          assert.equal(loaderSignal.aborted, step.loaderSigAborted);
        }
      } else if (step.kind === 'cancelA') {
        cancelAGate.resolve(null);
        await turn();
        observe('cancel', { kind: 'sibling', loaderWasInflight: step.loaderWasInflight });
        if (loaderSignal) {
          assert.equal(loaderSignal.aborted, step.loaderSigAborted, 'Loader signal must abort on sibling cancel');
          observe('loaderSignal', loaderSignal.aborted);
        }
      } else if (step.kind === 'abort') {
        controller.abort('abort-wave');
        await turn();
        observe('cancel', { kind: 'abort', loaderWasInflight: step.loaderWasInflight });
        if (loaderSignal) {
          assert.equal(loaderSignal.aborted, step.loaderSigAborted, 'Loader signal must abort on request abort');
          observe('loaderSignal', loaderSignal.aborted);
        }
      }
    }

    cancelAGate.resolve('ok-cancel');
    itemsGate.resolve([{ id: 1, node: 'k1' }]);
    item2Gate.resolve({ id: 2, node: 'k1' });
    loaderGate.resolve(okLoadedResult());
    gateB.resolve(node36);
    await turn();

    assert.ok(outcome && !('error' in outcome), 'Expected clean ExecutionResult settlement');
    const result = outcome.value;

    assert.equal(loaderCalls, plan.loaderCalls, 'Final loader call count mismatch');
    if (plan.loaderCalls > 0) {
      assert.equal(loaderSignal.aborted, plan.loaderSigAborted, 'Final loader signal aborted state mismatch');
    }
    assert.equal(leafACalls > 0, plan.wroteA, 'leafA write expectation mismatch');
    assert.equal(leafBCalls > 0, plan.wroteB, 'leafB write expectation mismatch');

    if (plan.aborted) {
      assert.equal(result.data, null, 'Aborted execution must null root data');
      assert.ok(result.errors?.length >= 1, 'Aborted execution must report errors');
    } else {
      assert.ok(result.data !== null, 'Non-aborted execution must preserve root data');
      assert.ok(result.data.branchB !== null, 'Sibling branchB must survive branchA cancellation/failure');
      if (plan.branchAAlive) {
        assert.ok(result.data.branchA !== null, 'Live branchA must not be nulled');
        assert.equal(result.errors, undefined, 'Live execution must have no errors: ' + JSON.stringify(result.errors));
      } else {
        assert.equal(result.data.branchA, null, 'Failed/cancelled branchA must be nulled');
        assert.ok(result.errors?.length >= 1, 'Failed/cancelled branchA must report errors');
      }
    }

    assert.deepEqual(leakedRejections, [], 'Unexpected unhandledRejection during EngineWaveBatch schedule');
    observe('settled', {
      loaderCalls,
      wroteA: leafACalls > 0,
      wroteB: leafBCalls > 0,
      aborted: plan.aborted,
    });
  } finally {
    cancelAGate.resolve('ok-cancel');
    itemsGate.resolve([{ id: 1, node: 'k1' }]);
    item2Gate.resolve({ id: 2, node: 'k1' });
    loaderGate.resolve(okLoadedResult());
    gateB.resolve(node36);
    await turn();
    process.off('unhandledRejection', onRejection);
  }
}
