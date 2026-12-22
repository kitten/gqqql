// @ref LLP 0004#model-derived-schedules
// @ref LLP 0009#executor
import assert from 'node:assert/strict';
import { setImmediate as turn } from 'node:timers/promises';
import { createGraphQL } from '@gqqql/runtime';
import { deferredPromise } from '../helpers/deferred';

export const asyncCursor = {
  states: ['open', 'pulls', 'close', 'children', 'settlement', 'late', 'result'],
  run(_, plan, delays, observe) {
    const api = createGraphQL({ features: { incrementalDelivery: true } });
    return runCursor(api, plan, delays, observe);
  },
};

export async function runCursor(api, { steps, listAlive }, delays, observe) {
  const schema = api.schemaFromSDL('type Query { items: [Item!] } type Item { n: Int! }');
  const pulls = [];
  const calls = [];
  const child = deferredPromise();
  let closed = 0;
  const items = {
    [Symbol.asyncIterator]() {
      return this;
    },
    next() {
      const gate = deferredPromise();
      pulls.push(gate);
      return gate.promise;
    },
    async return() {
      closed++;
      return { done: true };
    },
  };
  let outcome;
  const result = api.execute({
    schema,
    document: api.parse('{ items { n } }'),
    root: { items },
    resolvers: {
      'Item.n': ({ index, action }) => {
        calls.push(index);
        if (action === 'itemAsyncChildFail') return child.promise;
        return action === 'itemChildFail' ? null : index + 1;
      },
    },
  });
  Promise.resolve(result).then(
    value => {
      outcome = { value };
    },
    error => {
      outcome = { error };
    },
  );
  try {
    await turn();
    observe('open', pulls.length);
    assert.equal(pulls.length, 1);
    assert.equal(outcome, undefined);
    const children = [];
    let childIndex;
    let failure;
    for (const [i, step] of steps.entries()) {
      if (delays[i]) await turn();
      const { action } = step;
      const index = pulls.length - 1;
      const pull = pulls[index];
      switch (action) {
        case 'exhaust':
          pull.resolve({ done: true });
          break;
        case 'reject':
          failure = ['items'];
          pull.reject(new Error('cursor failure'));
          break;
        case 'directFail':
          failure = ['items', index];
          pull.resolve({ done: false, value: null });
          break;
        case 'itemOk':
        case 'itemChildFail':
        case 'itemAsyncChildFail':
          if (action === 'itemChildFail') failure = ['items', index, 'n'];
          if (action === 'itemAsyncChildFail') childIndex = index;
          children.push(index);
          pull.resolve({ done: false, value: { index, action } });
          break;
        case 'SettleAsyncChild':
          failure = ['items', childIndex, 'n'];
          child.resolve(null);
          break;
        case 'SettlePrunedPull':
          pull.resolve({ done: false, value: { index, action } });
          break;
        default:
          assert.fail('Unknown cursor action ' + action);
      }
      await turn();
      observe('pulls', pulls.length);
      assert.equal(pulls.length, step.pulls);
      observe('close', closed);
      assert.equal(closed, step.returnCalls);
      observe(action === 'SettlePrunedPull' ? 'late' : 'children', calls.slice());
      assert.deepEqual(calls, children, 'Unexpected cursor child dispatch');
      observe('settlement', !!outcome);
      assert.equal(!!outcome, step.completed);
      if (outcome && 'error' in outcome) throw outcome.error;
    }
    const data = outcome.value.data.items;
    const paths = outcome.value.errors?.map(error => error.path) ?? [];
    observe('result', { paths, data });
    assert.deepEqual(paths, listAlive ? [] : [failure]);
    if (listAlive)
      assert.deepEqual(
        data.map(row => row.n),
        children.map(index => index + 1),
      );
    else assert.equal(data, null);
  } finally {
    child.resolve(0);
    for (const gate of pulls) gate.resolve({ done: true });
    await turn();
  }
  assert.equal(closed, steps.at(-1).returnCalls);
  assert.equal(pulls.length, steps.at(-1).pulls);
}
