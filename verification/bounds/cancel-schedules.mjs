// @ref LLP 0004#model-derived-schedules
// @ref LLP 0009#discarded-resolver-values
import assert from 'node:assert/strict';
import { setImmediate as turn } from 'node:timers/promises';
import { createGraphQL } from '@gqqql/runtime';
import { deferredPromise } from '../helpers/deferred';
import { beforeNextTurn } from './schedule-helpers.mjs';

export const cancel = {
  states: ['start', 'stop', 'arrival', 'pull', 'return', 'result'],
  async run(_, plan, delays, observe) {
    const api = createGraphQL({ features: { incrementalDelivery: true } });
    for (const route of ['field', 'batch', 'row', 'nested'])
      await runCancel(api, route, plan, delays, observe);
  },
};

export async function runCancel(api, route, { steps }, delays, observe) {
  const controller = new AbortController();
  const source = deferredPromise();
  const sibling = deferredPromise();
  const pull = deferredPromise();
  const close = deferredPromise();
  const calls = { starts: 0, acquisitions: 0, pulls: 0, returns: 0, values: 0 };
  const cursor = {
    [Symbol.asyncIterator]() {
      calls.acquisitions++;
      return this;
    },
    next() {
      calls.pulls++;
      return pull.promise;
    },
    return() {
      calls.returns++;
      return close.promise;
    },
  };
  const factory = {
    [Symbol.asyncIterator]() {
      calls.acquisitions++;
      return cursor;
    },
  };
  const type = route === 'nested' ? '[[Int]]' : '[Int]';
  const schema = api.schemaFromSDL(`type Query { box: Box } type Box { items: ${type} must: Int! }`);
  const items = () => {
    calls.starts++;
    if (route === 'batch') return source.promise.then(value => [value]);
    if (route === 'row' || route === 'nested') return [source.promise];
    return source.promise;
  };
  const batch = route === 'batch' || route === 'row';
  const result = api.execute({
    schema,
    document: api.parse('{ box { items must } }'),
    root: { box: { must: sibling.promise } },
    signal: controller.signal,
    ...(batch ? { batchResolvers: { 'Box.items': items } } : { resolvers: { 'Box.items': items } }),
  });
  let expectedPulls = 0;
  try {
    await turn();
    observe('start', { route, ...calls });
    assert.equal(calls.starts, 1);
    for (const [i, step] of steps.entries()) {
      if (delays[i]) await turn();
      const { action, stopped, returns } = step;
      switch (action) {
        case 'stop("abort")':
        case 'stop("abandoned")': {
          observe('stop', { route, stopped });
          if (stopped === 'abort') controller.abort();
          else sibling.resolve(null);
          const outcome = await beforeNextTurn(result, route + ' waited for discarded work');
          observe('result', { route, data: outcome.data, errors: outcome.errors });
          if (stopped === 'abort') {
            assert.equal(outcome.data, null);
            assert.deepEqual(outcome.errors, [{ message: 'Execution was aborted.' }]);
          } else {
            assert.equal(outcome.data.box, null);
            assert.deepEqual(outcome.errors.map(error => error.path), [['box', 'must']]);
          }
          break;
        }
        case 'arrive("cursor")':
        case 'arrive("factory")':
          observe('arrival', { route, action, stopped });
          source.resolve(action === 'arrive("cursor")' ? cursor : factory);
          if (stopped === 'none') expectedPulls = 1;
          break;
        case 'pull':
          observe('pull', { route, pulls: calls.pulls });
          break;
        case 'exhaust':
          pull.resolve({ done: true });
          break;
        case 'yieldValue':
          pull.resolve({
            done: false,
            get value() {
              calls.values++;
              return 1;
            },
          });
          break;
        case 'returnSettles':
          close.resolve({ done: true });
          break;
        default:
          assert.fail('Unknown cancellation action ' + action);
      }
      await turn();
      observe('return', { route, action, ...calls });
      assert.equal(calls.acquisitions, expectedPulls, route + ' unexpected iterator acquisition');
      assert.equal(calls.pulls, expectedPulls, route + ' unexpected pull');
      assert.equal(calls.values, step.values, route + ' unexpected late value read');
      assert.equal(calls.returns, returns, route + ' unexpected return count after ' + action);
    }
  } finally {
    controller.abort();
    sibling.resolve(1);
    source.resolve([]);
    pull.resolve({ done: true });
    close.resolve({ done: true });
    await turn();
  }
}
