// @ref LLP 0004#model-derived-schedules
// @ref LLP 0018#execution-and-delivery
import assert from 'node:assert/strict';
import { setImmediate as turn } from 'node:timers/promises';
import { vi } from 'vitest';
import { createLoader, lazy } from '@gqqql/execution';
import { createGraphQL } from '@gqqql/runtime';
import { createFetchHandler } from '@gqqql/runtime/fetch';
import { deferredPromise } from '../helpers/deferred';

export const deliveryDeadline = {
  states: ['started', 'inputTimeout', 'listExpiry', 'completed', 'disconnected'],
  run(_, plan, delays, observe) {
    const api = createGraphQL({ features: { incrementalDelivery: true } });
    return runDeliveryDeadline(api, plan, delays, observe);
  },
};

function parseSseFrames(text) {
  return text
    .split('\n\n')
    .map(block => block.split('\n').find(line => line.startsWith('data: ')))
    .filter(Boolean)
    .map(line => JSON.parse(line.slice(6)));
}

export async function runDeliveryDeadline(api, plan, _delays, observe) {
  const {
    mode,
    executing,
    listStarted,
    listRequired,
    itemRequired,
    loadableList,
    genericList,
    pendingSibling,
    crossesDeadline,
    readFailure,
    childPending,
    expired,
    disconnect,
    listNulled,
    rootNulled,
  } = plan;

  const listType = `[Item${itemRequired ? '!' : ''}]${listRequired ? '!' : ''}`;
  const sdl = `
    type Query {
      first: String
      pending: String
      items: ${listType}
      tail: String
    }
    type Subscription {
      events: Event!
    }
    type Event {
      first: String
      pending: String
      items: ${listType}
    }
    type Item {
      id: Int!
      child: String
    }
  `;
  const schema = api.schemaFromSDL(sdl);

  let now = 0;
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const spy = vi.spyOn(performance, 'now').mockImplementation(() => now);
  const expireNow = () => {
    now = 25;
    vi.advanceTimersByTime(25);
  };
  try {
    observe('started', mode);

    if (!executing && expired) {
      const runner = api.createRunner({
        schema,
        security: { deadlines: { queryMs: 10 }, maskErrors: false },
        createContext() {
          now = 25;
          return {};
        },
        plainResolvers: { 'Query.first': () => 'ok' },
      });
      const { phase, result } = await runner.run({ query: '{ first }' });
      assert.equal(phase, 'input');
      assert.equal(result.errors?.[0]?.extensions?.code, 'OPERATION_TIMEOUT');
      assert.equal('data' in result, false);
      observe('inputTimeout', true);
      return;
    }

    const controller = new AbortController();
    const pendingGate = deferredPromise();
    const childGate = deferredPromise();
    let descendantCalls = 0;

    const loader = loadableList
      ? createLoader({
          cache: true,
          batch: keys => keys.map(id => ({ id, kind: id === 0 ? childPending : 'none' })),
        })
      : undefined;

    function makeEntries() {
      const raw0 = loadableList ? 0 : { id: 0, kind: childPending };
      const raw1 = loadableList ? 1 : { id: 1, kind: 'none' };
      if (!genericList) {
        const arr = [raw0, raw1];
        if (crossesDeadline || readFailure !== 'none') {
          Object.defineProperty(arr, 1, {
            enumerable: true,
            configurable: true,
            get() {
              if (crossesDeadline) expireNow();
              if (readFailure === 'throw') throw new Error('entry read throw');
              if (readFailure === 'reject') return Promise.reject(new Error('entry read reject'));
              return raw1;
            },
          });
        }
        return arr;
      }
      return {
        [Symbol.iterator]() {
          let i = 0;
          return {
            next() {
              if (i === 0) {
                i++;
                return { done: false, value: raw0 };
              }
              if (i === 1) {
                i++;
                if (crossesDeadline) expireNow();
                if (readFailure === 'throw') throw new Error('iter read throw');
                if (readFailure === 'reject') {
                  return { done: false, value: Promise.reject(new Error('iter read reject')) };
                }
                return { done: false, value: raw1 };
              }
              return { done: true, value: undefined };
            },
          };
        },
      };
    }

    const plainResolvers = {
      'Query.first': () => 'ok-first',
      'Event.first': () => 'ok-first',
      'Query.pending': () => (pendingSibling ? pendingGate.promise : 'ok-pending'),
      'Event.pending': () => (pendingSibling ? pendingGate.promise : 'ok-pending'),
      'Query.items': () => (listStarted ? Promise.resolve(makeEntries()) : []),
      'Event.items': () => (listStarted ? Promise.resolve(makeEntries()) : []),
      'Query.tail': () => 'ok-tail',
      'Item.child': item => {
        descendantCalls++;
        if (item.kind === 'lazy') return lazy(() => 'lazy-val');
        if (item.kind === 'promise') return childGate.promise;
        return 'child-' + item.id;
      },
    };

    const objectLoaders = loadableList
      ? { Item: { loader, isKey: v => typeof v === 'number' } }
      : undefined;

    const queryText =
      mode === 'subscription'
        ? 'subscription { events { first pending items { id child } } }'
        : '{ first pending items { id child } ... @defer { tail } }';

    const runner = api.createRunner({
      schema,
      security: {
        deadlines: { queryMs: 10, subscriptionEventMs: 10 },
        maskErrors: false,
      },
      plainResolvers,
      objectLoaders,
      ...(mode === 'subscription'
        ? {
            subscribeResolvers: {
              'Subscription.events': async function* () {
                yield { events: {} };
              },
            },
          }
        : {}),
    });

    const handle = createFetchHandler(runner);
    const req = new Request('http://localhost/graphql', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'text/event-stream',
      },
      body: JSON.stringify({ query: queryText }),
      signal: controller.signal,
    });

    if (disconnect) {
      controller.abort();
      const response = await handle(req);
      await response.body?.cancel();
      observe('disconnected', true);
      return;
    }

    const responsePromise = handle(req);
    await turn();
    if (expired && !crossesDeadline) expireNow();
    pendingGate.resolve('ok-pending');
    childGate.resolve('ok-child');
    const response = await responsePromise;
    const text = await response.text();
    const frames = parseSseFrames(text);
    const first = frames[0];
    assert.ok(first, 'Expected at least one SSE frame');

    if (crossesDeadline && listStarted) {
      observe('listExpiry', descendantCalls > 0);
      const allErrors = frames.flatMap(f => [
        ...(f.errors ?? []),
        ...(f.incremental ?? []).flatMap(p => p.errors ?? []),
        ...(f.completed ?? []).flatMap(c => c.errors ?? []),
      ]);
      assert.ok(
        allErrors.some(e => e.extensions?.code === 'OPERATION_TIMEOUT'),
        'Expected OPERATION_TIMEOUT in ' + JSON.stringify(frames),
      );
      if (rootNulled) assert.equal(first.data, null);
      else if (listNulled && first.data) {
        const container = mode === 'subscription' ? first.data.events : first.data;
        if (container) assert.equal(container.items, null);
      }
    } else {
      observe('completed', frames.length > 0);
    }
  } finally {
    spy.mockRestore();
    vi.useRealTimers();
    await turn();
  }
}
