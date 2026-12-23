// @ref LLP 0018#execution-and-delivery
import assert from 'node:assert/strict';
import { setImmediate as turn } from 'node:timers/promises';
import { createGraphQL } from '@gqqql/runtime';
import { createFetchHandler } from '@gqqql/runtime/fetch';
import fc from 'fast-check';
import { vi } from 'vitest';
import { deferredPromise } from '../helpers/deferred';

export function cancellationProperties({ api, schema, methods, inputs, property }) {
  const actions = [null, ...methods];
  const listeners = actions.map(action => action ?? 'listener only');
  const stagger = async count => {
    for (let i = 0; i < count; i++) await Promise.resolve();
  };
  const arbitrary = fc.record({
    action: fc.constantFrom(...actions),
    offset: fc.nat(6),
    width: fc.integer({ min: 2, max: 5 }),
  });
  const examples = actions.map(action => ({ action, offset: 0, width: 2 }));
  function observe(stage, expected, run, domain) {
    for (const [key, value] of Object.entries(expected)) {
      const boundary = stage === 'serial mutation' ? 'write' : 'pending';
      property({
        name: stage + ' ' + key,
        states: [boundary, ...listeners, 'after abort'],
        inputs: domain,
        arbitrary,
        examples,
        predicate: async (input, record, invoke, args) => {
          let ran = false;
          const watch = signal =>
            signal.addEventListener(
              'abort',
              event => {
                ran = true;
                if (input.action) event[input.action]();
                record(input.action ?? 'listener only', event.type);
              },
              { once: true },
            );
          const result = await run({ ...input, watch, record, invoke, args });
          record('after abort', result);
          assert.ok(ran, 'Did not reach abort listener');
          assert.equal(result[key], value);
        },
      });
    }
  }

  // @ref LLP 0016#scope
  for (const stage of ['opening', 'reading']) {
    observe(stage, { field: true, settled: true, closed: stage === 'opening' ? 0 : 1 }, x =>
      subscription(stage, x),
    );
  }

  async function subscription(stage, { watch, record, offset, width }) {
    const controller = new AbortController();
    const alias = 'v'.repeat(width);
    const request = new Request('https://example.invalid/graphql', {
      method: 'POST',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
      body: JSON.stringify({ query: 'subscription{' + alias + ':one}' }),
    });
    const entered = deferredPromise();
    const blocked = deferredPromise();
    let settled = false,
      closed = 0;
    watch(request.signal);
    const handler = createFetchHandler(
      api.createRunner({
        schema,
        subscribeResolvers: {
          async 'Subscription.one'(_root, _args, _context, field) {
            const signal = field.signal;
            if (stage === 'opening') {
              entered.resolve(signal);
              await Promise.race([
                blocked.promise,
                new Promise(resolve => signal.addEventListener('abort', resolve, { once: true })),
              ]);
              throw new Error('stopped');
            }
            return {
              [Symbol.asyncIterator]() {
                return this;
              },
              next() {
                entered.resolve(signal);
                return blocked.promise;
              },
              async return() {
                closed++;
                return { done: true };
              },
            };
          },
        },
      }),
    );
    const response = handler(request)
      .then(r => r.text())
      .finally(() => {
        settled = true;
      });
    try {
      const signal = await Promise.race([
        entered.promise,
        response.then(() => assert.fail('Stage not reached')),
      ]);
      await stagger(offset);
      assert.equal(settled, false);
      record('pending', stage);
      controller.abort('stop');
      await turn();
      assert.equal(request.signal.aborted, true);
      return { field: signal.aborted, settled, closed };
    } finally {
      blocked.resolve({ done: true });
      await response.catch(() => {});
    }
  }

  for (const phase of ['context', 'resolver']) {
    for (const deadline of [false, true]) {
      observe(
        phase + (deadline ? ' deadline' : ' caller'),
        { settled: true },
        async ({ watch, record, offset, width, invoke, args }) => {
          const controller = new AbortController();
          const blocked = deferredPromise();
          const entered = deferredPromise();
          const pause = () => {
            entered.resolve();
            return blocked.promise;
          };
          if (deadline) vi.useFakeTimers({ toFake: ['performance', 'setTimeout', 'clearTimeout'] });
          else watch(controller.signal);
          try {
            let metadata;
            const runner = api.createRunner({
              schema,
              security: { deadlines: { queryMs: deadline ? width : Infinity } },
              createContext(context) {
                const { signal } = context;
                metadata = context.metadata;
                if (deadline) watch(signal);
                return phase === 'context' ? pause() : 1;
              },
              plainResolvers: { 'Query.one': pause },
            });
            const body = { query: '{one}' };
            const request = deadline
              ? invoke(runner.run, body)
              : runner.run(body, { signal: controller.signal });
            const work = request.then(
              () => true,
              () => true,
            );
            await Promise.race([
              entered.promise,
              work.then(() => assert.fail('Phase not reached')),
            ]);
            if (deadline) assert.equal(metadata, args[0]?.metadata);
            await stagger(offset);
            assert.equal(await Promise.race([work, false]), false);
            record('pending', phase);
            if (deadline) await vi.advanceTimersByTimeAsync(width);
            else controller.abort('stop');
            await turn();
            return { settled: await Promise.race([work, false]) };
          } finally {
            blocked.resolve(1);
            if (deadline) vi.useRealTimers();
          }
        },
        deadline ? inputs.host : undefined,
      );
    }
  }

  observe('serial mutation', { writes: 1 }, async ({ watch, record, width, offset }) => {
    const controller = new AbortController();
    watch(controller.signal);
    let writes = 0;
    const runner = api.createRunner({
      schema,
      security: { deadlines: { mutationMs: offset % 2 ? Infinity : 1000 } },
      plainResolvers: {
        'Mutation.one': () => {
          record('write', writes + 1);
          controller.abort('stop');
          return ++writes;
        },
      },
    });
    const fields = Array.from({ length: width }, (_, i) => 'a' + i + ':one').join(' ');
    await runner.run({ query: 'mutation{' + fields + '}' }, { signal: controller.signal });
    return { writes };
  });

  // @ref LLP 0015#runner-admission-policy
  for (const batch of [false, true]) {
    observe(
      (batch ? 'batch' : 'single') + ' registration',
      { cancelled: true },
      async ({ watch, record, width, offset }) => {
        const digest = deferredPromise();
        const spy = vi.spyOn(crypto.subtle, 'digest').mockReturnValueOnce(digest.promise);
        try {
          const documentId = 'sha256:' + '0'.repeat(64);
          const runner = api.createRunner({
            schema,
            batching: { maxOperations: width },
            trustedDocuments: new Map([[documentId, '{one}']]),
          });
          assert.ok(spy.mock.calls.length);
          const controller = new AbortController();
          watch(controller.signal);
          const body = batch ? Array(width).fill({ documentId }) : { documentId };
          const work = runner.run(body, { signal: controller.signal }).catch(reason => reason);
          await stagger(offset);
          assert.equal(await Promise.race([work, 'pending']), 'pending');
          record('pending', 'registration');
          controller.abort('stop');
          await turn();
          const cancelled = (await Promise.race([work, null])) === 'stop';
          digest.resolve(new ArrayBuffer(32));
          await runner.ready;
          await work;
          return { cancelled };
        } finally {
          digest.resolve(new ArrayBuffer(32));
          spy.mockRestore();
        }
      },
    );
  }

  // @ref LLP 0010#scope
  // @ref LLP 0009#subscription-source-failures
  const incremental = createGraphQL({ features: { incrementalDelivery: true } });
  const streamSchema = incremental.schemaFromSDL('type Query { list: [Int] }');
  for (const stream of [false, true]) {
    observe(
      stream ? 'incremental' : 'subscription',
      { settled: true, closed: 1 },
      async ({ watch, record, offset, width }) => {
        const controller = new AbortController();
        const { signal } = controller;
        watch(signal);
        const entered = deferredPromise();
        const blocked = deferredPromise();
        let closed = 0;
        const source = {
          [Symbol.asyncIterator]() {
            return this;
          },
          next() {
            entered.resolve();
            return blocked.promise;
          },
          async return() {
            closed++;
            return { done: true };
          },
        };
        const output = stream
          ? await incremental.executeIncrementally({
              schema: streamSchema,
              document: incremental.parse('{list @stream}'),
              signal,
              root: { list: source },
            })
          : await api.subscribe({
              schema,
              document: api.parse('subscription{one}'),
              signal,
              subscribeResolvers: { 'Subscription.one': () => source },
            });
        if (stream) await output.next();
        const work = Promise.allSettled(Array.from({ length: width }, () => output.next()));
        try {
          await Promise.race([entered.promise, work.then(() => assert.fail('No pending read'))]);
          await stagger(offset);
          assert.equal(await Promise.race([work, null]), null);
          record('pending', 'next');
          controller.abort('stop');
          await turn();
          return { settled: (await Promise.race([work, null])) !== null, closed };
        } finally {
          blocked.resolve({ done: true });
          await work;
        }
      },
    );
  }

  // @ref LLP 0018#execution-and-delivery
  property({
    name: 'deadline guarded execution observation',
    states: ['midField', 'duringContext', 'timeout', 'guarded', 'unguarded'],
    examples: [
      { contextAsync: true, finiteDeadline: true, abortTiming: 'midField', transport: 'runner' },
      { contextAsync: false, finiteDeadline: true, abortTiming: 'midField', transport: 'runner' },
      { contextAsync: true, finiteDeadline: true, abortTiming: 'duringContext', transport: 'runner' },
      { contextAsync: true, finiteDeadline: true, abortTiming: 'midField', transport: 'fetch' },
      { contextAsync: true, finiteDeadline: true, abortTiming: 'timeout', transport: 'runner' },
      { contextAsync: true, finiteDeadline: false, abortTiming: 'midField', transport: 'runner' },
    ],
    arbitrary: fc.record({
      contextAsync: fc.boolean(),
      finiteDeadline: fc.boolean(),
      abortTiming: fc.constantFrom('midField', 'duringContext', 'timeout'),
      transport: fc.constantFrom('runner', 'fetch'),
    }),
    draws: 0,
    async predicate({ contextAsync, finiteDeadline, abortTiming, transport }, observe) {
      const controller = new AbortController();
      const contextGate = deferredPromise();
      const enteredField = deferredPromise();
      const fieldGate = deferredPromise();
      let fieldCalls = 0;
      let fieldSignal;
      let now = 0;
      const useFake = abortTiming === 'timeout' && finiteDeadline;
      if (useFake) vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      const clock = useFake ? vi.spyOn(performance, 'now').mockImplementation(() => now) : undefined;
      try {
        const runner = api.createRunner({
          schema,
          security: {
            deadlines: { queryMs: finiteDeadline ? 5000 : Infinity },
            maskErrors: false,
          },
          createContext: contextAsync ? () => contextGate.promise : () => ({}),
          resolvers: {
            'Query.one': (_parent, _args, _ctx, field) => {
              fieldCalls++;
              fieldSignal = field.signal;
              enteredField.resolve();
              return fieldGate.promise;
            },
          },
        });
        const work =
          transport === 'fetch'
            ? createFetchHandler(runner)(
                new Request('https://example.invalid/graphql', {
                  method: 'POST',
                  signal: controller.signal,
                  headers: { 'content-type': 'application/json' },
                  body: JSON.stringify({ query: '{ one }' }),
                }),
              ).then(async r => ({ status: r.status, body: await r.text() }))
            : runner.run({ query: '{ one }' }, { signal: controller.signal });

        if (abortTiming === 'duringContext' && contextAsync) {
          await turn();
          controller.abort('stop-ctx');
          contextGate.resolve({});
          const outcome = await work.catch(reason => ({ rejected: reason }));
          assert.equal(fieldCalls, 0);
          assert.ok(outcome);
          observe('duringContext', transport);
          observe('guarded', true);
          return;
        }

        contextGate.resolve({});
        await enteredField.promise;
        observe(contextAsync && finiteDeadline ? 'guarded' : 'unguarded', transport);

        if (abortTiming === 'timeout' && finiteDeadline) {
          now = 6000;
          vi.advanceTimersByTime(6000);
          const outcome = await work;
          assert.equal(fieldSignal.aborted, true);
          const code =
            transport === 'fetch'
              ? JSON.parse(outcome.body).errors?.[0]?.extensions?.code
              : outcome.result.errors?.[0]?.extensions?.code;
          assert.equal(code, 'OPERATION_TIMEOUT');
          observe('timeout', transport);
        } else {
          controller.abort('stop-field');
          await turn();
          assert.equal(fieldSignal.aborted, true);
          const outcome = await Promise.race([
            work.catch(reason => ({ rejected: reason })),
            turn().then(() => 'stalled'),
          ]);
          assert.notEqual(outcome, 'stalled', 'Execution stalled after caller abort');
          observe('midField', transport);
        }
      } finally {
        contextGate.resolve({});
        fieldGate.resolve(1);
        clock?.mockRestore();
        if (useFake) vi.useRealTimers();
        await turn();
      }
    },
  });
}
