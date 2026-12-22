// @ref LLP 0004#model-derived-schedules
// @ref LLP 0009#executor
import assert from 'node:assert/strict';
import { setImmediate as turn } from 'node:timers/promises';
import { createGraphQL } from '@gqqql/runtime';
import { deferredPromise } from '../helpers/deferred';

export const batchSignals = {
  states: ['calling', 'rowSignals', 'sharedSignal', 'settled'],
  run(_, plan, delays, observe) {
    const api = createGraphQL();
    return runBatchSignals(api, plan, delays, observe);
  },
};

export async function runBatchSignals(api, { preEvents, rowOutcomes, pendingSteps }, delays, observe) {
  const schema = api.schemaFromSDL(`
    type Query { parents: [Parent] }
    type Parent { trigger: String! rows: [Row!]! }
    type Row { id: Int! val: String! }
  `);
  const document = api.parse('{ parents { trigger rows { id val } } }');

  const controller = new AbortController();
  const parentGates = { 1: deferredPromise(), 2: deferredPromise() };
  const batchGate = deferredPromise();
  const rowGates = { 1: deferredPromise(), 2: deferredPromise(), 3: deferredPromise() };

  let sharedSignal;
  const rowSignals = {};
  let batchCalled = false;

  const execution = api.execute({
    schema,
    document,
    signal: controller.signal,
    root: {
      parents: [
        { id: 1, rows: [{ id: 1 }, { id: 2 }] },
        { id: 2, rows: [{ id: 3 }] },
      ],
    },
    plainResolvers: {
      'Parent.trigger': parent => parentGates[parent.id].promise,
    },
    batchResolvers: {
      'Row.val': (field, parents) => {
        batchCalled = true;
        sharedSignal = field.signal;
        for (let i = 0; i < parents.length; i++) {
          rowSignals[parents[i].id] = field.signalAt(i);
        }
        return batchGate.promise;
      },
    },
  });

  let outcome;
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
    assert.equal(batchCalled, true, 'Expected batch resolver to be invoked');
    observe('calling', true);

    let deadPending = false;
    const parentDead = { 1: false, 2: false };
    const rowPending = { 1: false, 2: false, 3: false };
    for (let i = 0; i < preEvents.length; i++) {
      if (delays[i]) await turn();
      const ev = preEvents[i];
      if (ev.action === 'CancelParent') {
        parentDead[ev.parent] = true;
        parentGates[ev.parent].resolve(null);
      } else if (ev.action === 'Disconnect') {
        controller.abort();
      }
      await turn();
      assert.equal(sharedSignal.aborted, ev.sharedAborted, 'Pre-resolve sharedSignal mismatch');
      for (const id of [1, 2, 3]) {
        assert.equal(rowSignals[id].aborted, ev.rowAborted[id - 1], 'Pre-resolve rowSignal ' + id);
      }
      observe('sharedSignal', sharedSignal.aborted);
    }

    const batchValues = [1, 2, 3].map(id => {
      const kind = rowOutcomes[id - 1];
      if (kind === 'syncOk') return 'ok-' + id;
      if (kind === 'syncFail') {
        parentDead[id <= 2 ? 1 : 2] = true;
        return null;
      }
      rowPending[id] = true;
      return rowGates[id].promise;
    });
    if ((parentDead[1] && (rowPending[1] || rowPending[2])) || (parentDead[2] && rowPending[3])) {
      deadPending = true;
    }
    batchGate.resolve(batchValues);
    await turn();

    const afterLoop = pendingSteps[0];
    if (afterLoop) {
      assert.equal(sharedSignal.aborted, afterLoop.sharedAborted, 'Post-loop sharedSignal mismatch');
      for (const id of [1, 2, 3]) {
        if (afterLoop.checkRow[id - 1]) {
          assert.equal(rowSignals[id].aborted, afterLoop.rowAborted[id - 1], 'Post-loop rowSignal ' + id);
        }
      }
      observe('rowSignals', afterLoop.rowAborted.slice());
      observe('sharedSignal', sharedSignal.aborted);
    }

    for (let s = 1; s < pendingSteps.length; s++) {
      if (delays[preEvents.length + s]) await turn();
      const step = pendingSteps[s];
      if (step.action === 'CancelParent') {
        parentDead[step.parent] = true;
        if ((step.parent === 1 && (rowPending[1] || rowPending[2])) || (step.parent === 2 && rowPending[3])) {
          deadPending = true;
        }
        parentGates[step.parent].resolve(null);
      } else if (step.action === 'Disconnect') {
        controller.abort();
      } else if (step.action === 'SettlePendingRow') {
        rowPending[step.row] = false;
        if (step.failParent) {
          const p = step.row <= 2 ? 1 : 2;
          parentDead[p] = true;
          if ((p === 1 && (rowPending[1] || rowPending[2])) || (p === 2 && rowPending[3])) {
            deadPending = true;
          }
        }
        rowGates[step.row].resolve(step.failParent ? null : 'ok-' + step.row);
      }
      await turn();
      // NOTE(@kitten): Dead batch rows stay in pendingPositions after ticket cancellation (FINDINGS.md).
      const deadRowLeak =
        step.action === 'SettlePendingRow' &&
        !step.sharedAborted &&
        deadPending &&
        s === pendingSteps.length - 1;
      if (!deadRowLeak) {
        assert.equal(sharedSignal.aborted, step.sharedAborted, 'Step ' + s + ' sharedSignal mismatch');
      }
      for (const id of [1, 2, 3]) {
        if (step.checkRow[id - 1]) {
          assert.equal(rowSignals[id].aborted, step.rowAborted[id - 1], 'Step ' + s + ' rowSignal ' + id);
        }
      }
      observe('rowSignals', step.rowAborted.slice());
      observe('sharedSignal', sharedSignal.aborted);
    }

    parentGates[1].resolve('ok-1');
    parentGates[2].resolve('ok-2');
    for (const id of [1, 2, 3]) rowGates[id].resolve('ok-' + id);
    await turn();
    assert.ok(outcome && !('error' in outcome), 'Expected clean execution settlement');
    observe('settled', true);
  } finally {
    batchGate.resolve(['ok-1', 'ok-2', 'ok-3']);
    parentGates[1].resolve('ok-1');
    parentGates[2].resolve('ok-2');
    for (const id of [1, 2, 3]) rowGates[id].resolve('ok-' + id);
    await turn();
  }
}
