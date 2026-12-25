// @ref LLP 0004#model-derived-schedules
// @ref LLP 0009#subscription-source-failures
// @ref LLP 0011#subscription-boundary
import assert from 'node:assert/strict';
import { setImmediate as turn } from 'node:timers/promises';
import { responseErrorCause } from '@gqqql/errors';
import {
  buildSchema,
  createSourceEventStream,
  parse,
  subscribe,
  validateSubscriptionArgs,
} from '@gqqql/graphql-js';
import { deferredPromise } from '../helpers/deferred';
import { beforeNextTurn } from './schedule-helpers.mjs';

const query = 'subscription { one }';
const shim = {
  schema: buildSchema('type Query { one: Int } type Subscription { one: Int }'),
  document: parse(query),
};

export const subscriptionSource = {
  states: ['native', 'shim', 'split', 'cancelled', 'handed', 'error', 'cleanupSettles'],
  async run(suite, plan, delays, observe) {
    for (const mode of ['native', 'shim', 'split'])
      await runOpening(mode, suite, plan, delays, observe);
  },
};

async function runOpening(mode, { api, schema }, { steps }, delays, observe) {
  const controller = new AbortController();
  const cancelled = new Error('cancelled');
  const failed = new Error('source failed');
  const resolver = deferredPromise();
  const cleanup = deferredPromise();
  const counts = { acquisitions: 0, returns: 0, pulls: 0 };
  const source = {
    [Symbol.asyncIterator]() {
      counts.acquisitions++;
      return this;
    },
    async next() {
      counts.pulls++;
      return { done: true };
    },
    return() {
      counts.returns++;
      return cleanup.promise;
    },
  };
  let started = 0;
  const root = {
    one() {
      started++;
      return resolver.promise;
    },
  };
  const args = { ...shim, rootValue: root, abortSignal: controller.signal };
  const opening = mode === 'native'
    ? api.subscribe({ schema, document: api.parse(query), root, signal: controller.signal })
    : mode === 'shim'
      ? subscribe(args)
      : createSourceEventStream(validateSubscriptionArgs(args));
  observe(mode, started);
  assert.equal(started, 1);
  try {
    for (const [i, step] of steps.entries()) {
      if (delays[i]) await turn();
      const { action, result, acquisitions, returns, pulls } = step;
      if (action === 'abort') controller.abort(cancelled);
      else if (action === 'resolve') resolver.resolve(source);
      else if (action === 'reject') resolver.reject(failed);
      else {
        assert.equal(action, 'cleanupSettles');
        cleanup.resolve({ done: true });
        observe(action, mode);
      }
      const outcome = await beforeNextTurn(opening, mode + ' setup pending after ' + action);
      await turn();
      observe(result, { mode, action, ...counts });
      const managed = result === 'handed' && mode !== 'split';
      if (result === 'handed') {
        if (managed) assert.equal(typeof outcome.next, 'function');
        else assert.equal(outcome, source);
      } else {
        assert.equal(outcome.errors.length, 1);
        const [error] = outcome.errors;
        assert.equal(error.path, undefined);
        assert.equal(
          mode === 'native' ? responseErrorCause(error) : error.originalError,
          result === 'cancelled' ? cancelled : failed,
        );
      }
      assert.deepEqual(counts, {
        acquisitions: managed ? 1 : acquisitions,
        returns: managed && action === 'abort' ? 1 : returns,
        pulls,
      });
    }
  } finally {
    cleanup.resolve({ done: true });
    resolver.resolve(source);
  }
}
