// @ref LLP 0004#model-derived-schedules
import assert from 'node:assert/strict';
import { setImmediate as turn } from 'node:timers/promises';
import { createLoader } from '@gqqql/execution';
import { createGraphQL } from '@gqqql/runtime';
import { deferredPromise } from '../helpers/deferred';

export const drivers = {
  StreamRequired: {
    run: streamBatch,
    states: ['pending', 'loaded', 'prefix', 'complete', 'failure'],
  },
  StreamNullable: { run: streamBatch, states: ['pending', 'loaded', 'prefix', 'complete'] },
  SubscriptionOverlap: {
    run: readEvents,
    states: ['pulls', 'buffered', 'unsubscribe', 'closed', 'delivered'],
  },
  HttpBatch: { run: runBatch, states: ['release', 'disconnected', 'completed'] },
};

async function beforeNextTurn(work, message) {
  const pending = Symbol();
  const result = await Promise.race([work, turn(pending)]);
  assert.notEqual(result, pending, message);
  return result;
}

// @ref LLP 0009#subscription-source-failures
export async function readEvents({ api, schema }, { order, expected }, delays, observe) {
  const gates = [deferredPromise(), deferredPromise()];
  let pulls = 0;
  let closed = 0;
  const source = {
    [Symbol.asyncIterator]() {
      return this;
    },
    async next() {
      return { done: false, value: { one: gates[pulls++].promise } };
    },
    async return() {
      closed++;
      return { done: true };
    },
  };
  const stream = await api.subscribe({
    schema,
    document: api.parse('subscription{one}'),
    subscribeResolvers: { 'Subscription.one': () => source },
  });
  const results = [];
  const reads = gates.map((_, i) =>
    stream.next().then(item => {
      results.push(item.done ? { read: i, done: true } : { read: i, value: item.value?.data?.one });
      if (i + 1 === expected.length) return stream.return();
    }),
  );
  const work = Promise.allSettled(reads);
  let complete = false;
  try {
    await turn();
    observe('pulls', pulls);
    assert.equal(pulls, gates.length);
    assert.deepEqual(results, []);
    for (const [i, id] of order.entries()) {
      if (delays[i]) await turn();
      gates[id - 1].resolve(id * 10);
      await turn();
      if (!i && id === 2) {
        observe('buffered', [...results]);
        assert.deepEqual(results, []);
      }
    }
    observe('unsubscribe', expected.length);
    if (!expected.length) await beforeNextTurn(stream.return(), 'Unsubscribe still pending');
    const outcomes = await beforeNextTurn(work, 'Reads still pending after unsubscribe');
    for (const outcome of outcomes) if (outcome.status === 'rejected') throw outcome.reason;
    observe('closed', closed);
    assert.equal(closed, 1);
    complete = true;
  } finally {
    for (const [i, gate] of gates.entries()) gate.resolve((i + 1) * 10);
    if (!complete) {
      // NOTE(@kitten): Preserve the original failure if cleanup also stalls.
      const cleanup = Promise.resolve().then(() => stream.return());
      await beforeNextTurn(cleanup, 'Stream cleanup still pending').catch(() => {});
    }
    await turn();
  }
  assert.equal(closed, 1);
  observe('delivered', results);
  assert.deepEqual(
    results,
    gates.map((_, i) =>
      i < expected.length ? { read: i, value: expected[i] } : { read: i, done: true },
    ),
  );
}

// @ref LLP 0016#http-batching
async function runBatch({ api, schema }, plan, delays, observe) {
  const gates = Array.from({ length: plan.size }, () => deferredPromise());
  const controller = new AbortController();
  const starts = [];
  const signals = [];
  const runner = api.createRunner({
    schema,
    batching: { maxOperations: plan.size, maxConcurrency: plan.limit },
    createContext: ({ batchIndex, signal }) => ({ batchIndex, signal }),
    plainResolvers: {
      'Mutation.one': async (_, args, { batchIndex, signal }) => {
        starts.push(batchIndex + 1);
        signals[batchIndex] = signal;
        await gates[batchIndex].promise;
        return batchIndex + 1;
      },
    },
  });
  let outcome;
  const body = gates.map(() => ({ query: 'mutation{one}' }));
  const work = runner.run(body, { signal: controller.signal }).then(
    rows => {
      outcome = { rows };
    },
    error => {
      outcome = { error };
    },
  );
  try {
    await turn();
    await turn();
    for (const [i, { starts: count, released }] of plan.steps.entries()) {
      if (delays[i]) await turn();
      observe('release', { starts: [...starts], released });
      assert.equal(outcome, undefined);
      assert.equal(starts.length, count);
      gates[released - 1].resolve();
      await turn();
    }
    if (plan.stoppedAt) {
      assert.equal(outcome, undefined);
      assert.equal(starts.length, plan.stoppedAt - 1);
      for (const n of plan.active) assert.equal(signals[n - 1]?.aborted, false);
      controller.abort('disconnected');
      for (const n of plan.active) assert.equal(signals[n - 1].aborted, true);
      await turn();
    }
    assert.ok(outcome, 'Batch still pending');
    await work;
  } finally {
    for (const gate of gates) gate.resolve();
    await turn();
  }
  const count = plan.stoppedAt ? plan.stoppedAt - 1 : plan.size;
  assert.deepEqual(
    starts,
    Array.from({ length: count }, (_, i) => i + 1),
  );
  if (plan.stoppedAt) {
    observe('disconnected', starts);
    assert.equal(outcome.error, 'disconnected');
  } else {
    observe('completed', starts);
    if ('error' in outcome) throw outcome.error;
    assert.deepEqual(
      outcome.rows.map(row => row.result.data.one),
      plan.expected,
    );
  }
}

// @ref LLP 0010#execution-and-validation-decisions
async function streamBatch(
  _,
  { required, nulls, emittedPrefix, terminalErrorAt },
  delays,
  observe,
) {
  const api = createGraphQL({ features: { incrementalDelivery: true } });
  const schema = api.schemaFromSDL(
    'type Query { items: [Item' + (required ? '!' : '') + '] } type Item { n: Int! }',
  );
  const keys = nulls.map((_, i) => i + 1);
  const rows = keys.map(n => (nulls[n - 1] ? null : { n }));
  const gate = deferredPromise();
  const loaded = [];
  const loader = createLoader({
    async batch(batch) {
      loaded.push([...batch]);
      await gate.promise;
      return batch.map(n => rows[n - 1]);
    },
  });
  const output = await api.executeIncrementally({
    schema,
    document: api.parse('{ items @stream { n } }'),
    root: { items: keys },
    objectLoaders: { Item: { loader, isKey: n => typeof n === 'number' } },
  });
  let finished = false;
  try {
    const { value: initial } = await beforeNextTurn(output.next(), 'Missing initial payload');
    observe('pending', initial?.pending);
    assert.equal(initial?.hasNext, true);
    assert.deepEqual(initial.data.items, []);
    assert.equal(initial.pending.length, 1);
    const [{ id, path }] = initial.pending;
    assert.deepEqual(path, ['items']);
    const read = output.next();
    const waiting = Symbol();
    assert.equal(
      await Promise.race([read, turn(waiting)]),
      waiting,
      'Published before loader release',
    );
    observe('loaded', loaded);
    assert.deepEqual(loaded, [keys]);
    for (const delay of delays) if (delay) await turn();
    gate.resolve();
    const { value: last } = await beforeNextTurn(read, 'Loader batch did not finish');
    assert.deepEqual(loaded, [keys]);
    assert.equal(last?.hasNext, false);
    const prefix = last.incremental ?? [];
    observe('prefix', prefix.length);
    assert.equal(prefix.length, emittedPrefix ? 1 : 0);
    if (emittedPrefix) {
      assert.equal(prefix[0].id, id);
      assert.deepEqual(prefix[0].subPath, [0]);
      assert.deepEqual(
        prefix[0].items.map(item => item?.n ?? null),
        rows.slice(0, emittedPrefix).map(row => row?.n ?? null),
      );
    }
    assert.equal(last.completed?.length, 1);
    assert.equal(last.completed[0].id, id);
    const paths = last.completed[0].errors?.map(error => error.path) ?? [];
    observe(terminalErrorAt ? 'failure' : 'complete', paths);
    assert.deepEqual(paths, terminalErrorAt ? [['items', terminalErrorAt - 1]] : []);
    assert.equal((await beforeNextTurn(output.next(), 'Stream stayed open')).done, true);
    finished = true;
  } finally {
    gate.resolve();
    if (!finished)
      await beforeNextTurn(
        Promise.resolve().then(() => output.return()),
        'Cleanup stalled',
      ).catch(() => {});
  }
}
