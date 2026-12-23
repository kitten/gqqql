// @ref LLP 0004#model-derived-schedules
// @ref LLP 0010#execution-and-validation-decisions
import assert from 'node:assert/strict';
import { setImmediate as turn } from 'node:timers/promises';
import { createLoader } from '@gqqql/execution';
import { createGraphQL } from '@gqqql/runtime';
import { deferredPromise } from '../helpers/deferred';
import { beforeNextTurn } from './schedule-helpers.mjs';

export const streamStates = [
  'pending',
  'loaded',
  'started',
  'blocked',
  'signals',
  'prefix',
  'patch errors',
  'complete',
  'children',
  'drained',
];

function loaderBatch({ nulls }, delays, observe) {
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
  return {
    request: {
      root: { items: keys },
      objectLoaders: { Item: { loader, isKey: n => typeof n === 'number' } },
    },
    values: rows.map(row => row?.n ?? null),
    async release() {
      observe('loaded', loaded.slice());
      assert.deepEqual(loaded, [keys]);
      for (const delay of delays) if (delay) await turn();
      gate.resolve();
    },
    cleanup() {
      gate.resolve();
    },
    check() {
      assert.deepEqual(loaded, [keys]);
    },
  };
}

function itemBatch({ steps, errors, child, published }, delays, observe) {
  const gates = steps[0].signals.map(() => deferredPromise());
  const signals = [];
  const starts = [];
  let children = 0;
  return {
    request: {
      root: { items: gates.map((_, i) => ({ i, child: child && !i ? {} : null })) },
      resolvers: {
        'Item.n': ({ i }, _args, _context, { signal }) => {
          starts.push(i);
          signals[i] = signal;
          return gates[i].promise;
        },
        'Child.value': () => ++children,
      },
    },
    values: gates.map((_, i) => (errors.includes(i) ? null : i + 1)),
    async release(checkBlocked) {
      observe('started', starts.slice());
      assert.deepEqual(
        starts,
        gates.map((_, i) => i),
      );
      for (const [i, step] of steps.entries()) {
        if (delays[i]) await turn();
        gates[step.index].resolve(step.fail ? null : step.index + 1);
        if (i + 1 < steps.length) await checkBlocked();
        else await turn();
        const active = step.signals.map((expected, j) =>
          expected === null ? null : signals[j]?.aborted,
        );
        observe('signals', { index: step.index, active });
        assert.deepEqual(active, step.signals);
      }
    },
    cleanup() {
      for (const gate of gates) gate.resolve(0);
    },
    check() {
      assert.equal(children, Number(published));
      assert.equal(starts.length, gates.length);
    },
  };
}

export async function streamBatch(_, plan, delays, observe) {
  const { required, emittedPrefix, terminalErrorAt, errors = [], published = false } = plan;
  const api = createGraphQL({ features: { incrementalDelivery: true } });
  const schema = api.schemaFromSDL(
    'type Query { items: [Item' +
      (required ? '!' : '') +
      '] } type Item { n: Int! child: Child } type Child { value: Int }',
  );
  const batch = (plan.nulls ? loaderBatch : itemBatch)(plan, delays, observe);
  const document = api.parse(
    plan.child
      ? '{ items @stream { n child { ... @defer { value } } } }'
      : '{ items @stream { n } }',
  );
  const output = await beforeNextTurn(
    api.executeIncrementally({ schema, document, ...batch.request }),
    'Stream setup stalled',
  );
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
    async function checkBlocked() {
      const waiting = Symbol();
      const blocked = (await Promise.race([read, turn(waiting)])) === waiting;
      observe('blocked', blocked);
      assert.ok(blocked, 'Published before batch settlement');
    }
    await checkBlocked();
    await batch.release(checkBlocked);
    const { value: last } = await beforeNextTurn(read, 'Batch did not finish');
    const prefix = last?.incremental ?? [];
    observe('prefix', prefix.length);
    assert.equal(prefix.length, emittedPrefix ? 1 : 0);
    if (emittedPrefix) {
      assert.equal(prefix[0].id, id);
      assert.deepEqual(prefix[0].subPath, [0]);
      assert.deepEqual(
        prefix[0].items.map(item => (item === null ? null : item.n)),
        batch.values.slice(0, emittedPrefix),
      );
    }
    const paths = prefix[0]?.errors?.map(error => error.path).sort() ?? [];
    observe('patch errors', paths);
    assert.deepEqual(
      paths,
      errors.map(index => ['items', index, 'n']),
    );
    const terminal = last?.completed?.[0]?.errors?.map(error => error.path) ?? [];
    observe(terminalErrorAt ? 'failure' : 'complete', terminal);
    assert.equal(last?.completed?.length, 1);
    assert.equal(last.completed[0].id, id);
    assert.deepEqual(
      terminal,
      terminalErrorAt ? [['items', terminalErrorAt - 1, ...(plan.nulls ? [] : ['n'])]] : [],
    );
    const pending = last.pending ?? [];
    observe('children', pending);
    assert.equal(last.hasNext, published);
    assert.deepEqual(
      pending.map(entry => entry.path),
      published ? [['items', 0, 'child']] : [],
    );
    if (published) {
      const { value } = await beforeNextTurn(output.next(), 'Deferred child stalled');
      const child = pending[0].id;
      assert.notEqual(child, id);
      assert.equal(value?.hasNext, false);
      assert.deepEqual(value.completed, [{ id: child }]);
      assert.equal(value.incremental.length, 1);
      assert.equal(value.incremental[0].id, child);
      assert.equal(value.incremental[0].data.value, 1);
    }
    const drained = await beforeNextTurn(output.next(), 'Stream stayed open');
    observe('drained', drained.done);
    assert.equal(drained.done, true);
    finished = true;
  } finally {
    batch.cleanup();
    if (!finished)
      await beforeNextTurn(
        Promise.resolve().then(() => output.return()),
        'Cleanup stalled',
      ).catch(() => {});
    await turn();
  }
  batch.check();
}
