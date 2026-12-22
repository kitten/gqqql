// @ref LLP 0009#subscription-source-failures
import assert from 'node:assert/strict';
import { setImmediate as turn } from 'node:timers/promises';
import fc from 'fast-check';
import { deferredPromise } from '../helpers/deferred';

export function subscriptionProperties({ api, schema, property }) {
  const document = api.parse('subscription{one}');
  property({
    name: 'subscription overlapping reads',
    states: ['pulls', 'later event first', 'delivered'],
    arbitrary: fc.uniqueArray(fc.integer({ min: 0, max: 7 }), { minLength: 2, maxLength: 8 }),
    examples: [
      [0, 1],
      [1, 0],
    ],
    predicate: async (order, observe) => {
      const ids = order.toSorted((a, b) => a - b);
      const events = new Map(ids.map(id => [id, deferredPromise()]));
      let pulls = 0;
      let active = 0;
      let peak = 0;
      const source = {
        [Symbol.asyncIterator]() {
          return this;
        },
        async next() {
          const id = ids[pulls++];
          peak = Math.max(peak, ++active);
          await Promise.resolve();
          active--;
          return { done: false, value: { one: events.get(id).promise } };
        },
      };
      const output = await api.subscribe({
        schema,
        document,
        subscribeResolvers: { 'Subscription.one': () => source },
      });
      const delivered = [];
      const reads = ids.map(id =>
        output.next().then(
          item => delivered.push([id, item.value?.data?.one]),
          reason => delivered.push([id, { reason }]),
        ),
      );
      try {
        await turn();
        observe('pulls', { pulls, peak });
        assert.equal(peak, 1);
        let firstPending = true;
        for (const id of order) {
          if (id === ids[0]) firstPending = false;
          events.get(id).resolve(id);
          await turn();
          if (firstPending) {
            observe('later event first', id);
            assert.equal(delivered.length, 0);
          }
        }
        await Promise.all(reads);
        observe('delivered', delivered);
        assert.equal(peak, 1);
        assert.equal(pulls, ids.length);
        assert.deepEqual(
          delivered,
          ids.map(id => [id, id]),
        );
      } finally {
        for (const [id, event] of events) event.resolve(id);
        await output.return();
      }
    },
  });
}
