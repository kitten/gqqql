// @ref LLP 0016#http-batching
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { setImmediate as turn } from 'node:timers/promises';
import { matrix } from '../harness/property.mjs';
import { deferredPromise } from '../helpers/deferred';

function rejectionOf(work) {
  return work.then(
    () => assert.fail('Expected batch rejection'),
    reason => reason,
  );
}

export function batchProperties({ api, schema, property, batch }) {
  const { inputs, members } = batch;
  const batches = matrix(inputs);
  for (const observation of ['starts', 'concurrency', 'outcome']) {
    property({
      name: 'batch ' + observation,
      states: ['initial', 'release', 'completed', 'rejected', 'disconnected'],
      arbitrary: fc.tuple(
        batches.arbitrary,
        fc.shuffledSubarray(members, { minLength: members.length }),
      ),
      axes: ([{ bad, limit, mayDisconnect }, order]) => ({
        bad,
        limit,
        mayDisconnect,
        firstDone: order[0],
      }),
      examples: batches.examples.map(x => [x, members]),
      predicate: async ([{ bad, limit, mayDisconnect }, order], observe) => {
        const parent = new AbortController();
        const gates = members.map(() => deferredPromise());
        const starts = [];
        let active = 0,
          peak = 0;
        const runner = api.createRunner({
          schema,
          batching: { maxOperations: members.length, maxConcurrency: limit },
          createContext: ({ batchIndex }) => batchIndex,
          plainResolvers: {
            'Mutation.one': async (_r, _args, index) => {
              starts.push(index);
              peak = Math.max(peak, ++active);
              await gates[index].promise;
              active--;
              return index;
            },
          },
        });
        const body = members.map(n => (n === bad ? null : { query: 'mutation{one}' }));
        const firstTurn = turn();
        const work = runner.run(body, { signal: parent.signal }).then(
          rows => ({ rows }),
          error => ({ error }),
        );
        await firstTurn;
        const initial = starts.length;
        observe('initial', initial);
        if (mayDisconnect) parent.abort('end');
        await turn();
        for (const n of order) {
          gates[n - 1].resolve();
          await turn();
          observe('release', { n, active, starts: [...starts] });
        }
        const { rows, error } = await work;
        observe(error === 'end' ? 'disconnected' : error ? 'rejected' : 'completed', {
          starts,
          peak,
        });
        if (observation === 'starts') {
          if (bad) assert.deepEqual(starts, []);
          else if (mayDisconnect) assert.equal(starts.length, initial);
          else
            assert.deepEqual(
              starts,
              members.map(n => n - 1),
            );
        } else if (observation === 'concurrency') {
          assert.equal(initial, bad ? 0 : 1);
          assert.ok(peak <= limit);
          if (!bad && !mayDisconnect) assert.ok(peak > 0);
        } else if (bad) assert.equal(error?.reason, 'member');
        else if (mayDisconnect) assert.equal(error, 'end');
        else
          assert.deepEqual(
            rows.map(r => r.result.data.one),
            members.map(n => n - 1),
          );
      },
    });
  }

  const envelopes = matrix({ fault: ['empty', 'oversized', 'hole', 'getter'], slot: members });
  property({
    name: 'batch envelope before writes',
    states: ['rejected'],
    arbitrary: fc.tuple(envelopes.arbitrary, fc.nat(6)),
    axes: ([{ fault, slot }, extra]) => ({ fault, slot, extra: extra === 0 ? '0' : 'extra' }),
    examples: envelopes.examples.map(input => [input, 0]),
    predicate: async ([{ fault, slot }, extra], observe) => {
      let writes = 0;
      const maxOperations = members.length + extra;
      const runner = api.createRunner({
        schema,
        batching: { maxOperations },
        plainResolvers: { 'Mutation.one': () => ++writes },
      });
      const body = Array.from({ length: maxOperations }, () => ({ query: 'mutation{one}' }));
      const cause = new Error('host');
      if (fault === 'empty') body.length = 0;
      if (fault === 'oversized') body.push(body[0]);
      if (fault === 'hole') delete body[extra + slot - 1];
      if (fault === 'getter')
        Object.defineProperty(body[extra + slot - 1], 'query', {
          get() {
            throw cause;
          },
        });
      const error = await rejectionOf(runner.run(body));
      observe('rejected', { index: error.batchIndex, writes });
      assert.equal(writes, 0);
      if (fault === 'getter') assert.equal(error, cause);
      else if (fault === 'hole') {
        assert.equal(error.reason, 'member');
        assert.equal(error.batchIndex, extra + slot - 1);
      } else assert.equal(error.reason, 'size');
    },
  });

  const formatting = matrix({
    fault: ['throw', 'null', 'message'],
    pending: members,
    prefix: [false, true],
  });
  property({
    name: 'batch formatter cancels siblings',
    states: ['format', 'rejected'],
    arbitrary: fc.tuple(formatting.arbitrary, fc.integer({ min: 1, max: members.length })),
    axes: ([{ fault, pending, prefix }, queued]) => ({ fault, pending, prefix, queued }),
    examples: formatting.examples.map(input => [input, 1]),
    predicate: async ([{ fault, pending, prefix }, queued], observe) => {
      const active = [];
      const blocked = deferredPromise();
      const cause = new Error('host');
      let writes = 0;
      const body = [
        ...(prefix ? [{ query: '{two}' }] : []),
        ...Array.from({ length: pending }, () => ({ query: '{one}' })),
        { query: '{' },
        ...Array.from({ length: queued }, () => ({ query: 'mutation{one}' })),
      ];
      const runner = api.createRunner({
        schema,
        batching: { maxOperations: body.length, maxConcurrency: pending + 1 },
        resolvers: {
          'Query.one': (_root, _args, _context, { signal }) => {
            active.push(signal);
            return blocked.promise;
          },
          'Mutation.one': () => ++writes,
        },
        formatError() {
          observe('format', active.length);
          if (fault === 'throw') throw cause;
          return fault === 'null' ? null : { message: 1 };
        },
      });
      try {
        const error = await rejectionOf(runner.run(body));
        const aborted = active.filter(signal => signal.aborted).length;
        observe('rejected', { aborted, writes });
        assert.equal(active.length, pending);
        assert.equal(aborted, pending);
        assert.equal(writes, 0);
        if (fault === 'throw') assert.equal(error, cause);
        else assert.ok(error instanceof TypeError);
      } finally {
        blocked.resolve(1);
      }
    },
  });

  const finalFormat = matrix({ width: members, perError: [false, true] });
  property({
    name: 'batch abort during final formatting',
    states: ['disconnect', 'rejected'],
    arbitrary: finalFormat.arbitrary,
    examples: finalFormat.examples,
    draws: 0,
    predicate: async ({ width, perError }, observe) => {
      const controller = new AbortController();
      const cause = new Error('disconnected');
      const finish = index => {
        if (index === width - 1) {
          controller.abort(cause);
          observe('disconnect', index);
        }
      };
      const runner = api.createRunner({
        schema,
        batching: { maxOperations: width },
        ...(perError
          ? {
              formatError(error, host) {
                finish(host.batchIndex);
                return error;
              },
            }
          : {
              formatResult(outcome, host) {
                finish(host.batchIndex);
                return outcome.result;
              },
            }),
      });
      const body = Array.from({ length: width }, () => ({ query: perError ? '{' : '{one}' }));
      await assert.rejects(
        runner.run(body, { signal: controller.signal }),
        error => error === cause,
      );
      observe('rejected', width);
    },
  });
}
