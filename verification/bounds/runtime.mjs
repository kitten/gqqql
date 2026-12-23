// @ref LLP 0016#operation-observation
import assert from 'node:assert/strict';
import { setImmediate as turn } from 'node:timers/promises';
import fc from 'fast-check';
import { graphqlTransportWs, markSafeError } from '@gqqql/runtime';
import { createFetchHandler } from '@gqqql/runtime/fetch';
import { matrix } from '../harness/property.mjs';
import { deferredPromise } from '../helpers/deferred';
import { deliveryProperties } from './runtime-delivery.mjs';
import { fetchProperties, post } from './runtime-fetch.mjs';

export function runtimeProperties(suite) {
  fetchProperties(suite);
  deliveryProperties(suite);
  const { api, schema, property } = suite;
  const selections = matrix({
    transport: ['decoded', 'Fetch'],
    batch: [false, true],
    trusted: [false, true],
    failure: [false, true],
  });
  property({
    name: 'runtime operation observation',
    states: ['cold', 'warm', 'host failure', 'success'],
    arbitrary: fc.tuple(selections.arbitrary, fc.integer({ min: 1, max: 4 })),
    axes: ([{ transport, batch, trusted, failure }, width]) => ({
      transport,
      batch,
      trusted,
      failure,
      width,
    }),
    examples: selections.examples.map(row => [row, 2]),
    async predicate([{ transport, batch, trusted, failure }, width], observe) {
      const query = 'query Read { two } mutation Write { one }';
      const keys = ['Doc', 'doc'];
      const cause = markSafeError(new Error('private observer'));
      const events = [];
      let metadata;
      let fail;
      const runner = api.createRunner({
        schema,
        batching: { maxOperations: width },
        trustedDocuments: trusted ? new Map(keys.map(key => [key, query])) : undefined,
        onPhase(phase, _, actual, index) {
          if (phase === 'plan') events.push([phase, actual === metadata, index]);
        },
        onOperation({ name, kind, metadata: actual, documentId, batchIndex, operationId }) {
          events.push([kind, name, actual === metadata, documentId, batchIndex, operationId]);
          if (fail) throw cause;
        },
        createContext(host) {
          events.push(['context', host.metadata === metadata, host.documentId, host.batchIndex]);
          return host.batchIndex ?? 0;
        },
        plainResolvers: {
          'Mutation.one': (_, __, index) => {
            events.push(['write', index]);
            return index;
          },
        },
      });
      const fetch = createFetchHandler(runner, { batching: true });
      for (const [pass, key] of keys.entries()) {
        metadata = { pass };
        fail = failure && pass === 1;
        const request = { ...(trusted ? { documentId: key } : { query }), operationName: 'Write' };
        const body = batch ? Array(width).fill(request) : request;
        const indices = batch ? body.map((_, i) => i) : [undefined];
        const data = indices.map(i => ({ data: { one: i ?? 0 } }));
        const expected = batch ? data : data[0];
        const id = trusted ? key : undefined;
        const trace = (fail ? indices.slice(0, 1) : indices).flatMap(index => [
          ['plan', true, index],
          ['mutation', 'Write', true, id, index, undefined],
          ...(fail
            ? []
            : [
                ['context', true, id, index],
                ['write', index ?? 0],
              ]),
        ]);
        let result;
        if (transport === 'Fetch') {
          const response = await fetch(post(body, 'application/json'), metadata);
          result = { status: response.status, text: await response.text() };
        } else {
          const work = runner.run(body, { metadata });
          if (fail)
            result = await work.then(
              () => undefined,
              error => error,
            );
          else {
            const output = await work;
            result = batch ? output.map(row => row.result) : output.result;
          }
        }
        observe(pass ? 'warm' : 'cold', events.slice());
        assert.deepEqual(events.splice(0), trace);
        observe(fail ? 'host failure' : 'success', { transport, status: result?.status });
        if (transport === 'Fetch') {
          assert.equal(result.status, fail ? 500 : 200);
          if (fail) assert.equal(result.text, 'Unable to produce a GraphQL response.');
          else assert.deepEqual(JSON.parse(result.text), expected);
        } else if (fail) assert.equal(result, cause);
        else assert.deepEqual(JSON.parse(JSON.stringify(result)), expected);
      }
    },
  });

  // @ref LLP 0018#execution-and-delivery
  const contexts = matrix({
    transport: ['decoded', 'Fetch'],
    batch: [false, true],
    timed: [false, true],
    late: ['resolve', 'reject'],
    format: [false, true],
  });
  property({
    name: 'runtime context disconnect',
    states: ['context', 'abort', 'settled', 'released'],
    ...contexts,
    draws: 0,
    async predicate({ transport, batch, timed, late, format }, observe) {
      const parent = new AbortController();
      const cause = markSafeError(new Error('private disconnect'));
      const gate = deferredPromise();
      const events = [];
      let signal;
      const runner = api.createRunner({
        schema,
        batching: { maxOperations: 2 },
        security: { deadlines: { mutationMs: timed ? 60000 : Infinity } },
        createContext(input) {
          events.push(['context', input.batchIndex]);
          signal = input.signal;
          signal.addEventListener('abort', event => {
            event.stopImmediatePropagation();
            events.push('abort');
          });
          return gate.promise;
        },
        plainResolvers: { 'Mutation.one': () => events.push('write') },
        formatResult: format
          ? ({ result }) => {
              events.push('format');
              return result;
            }
          : undefined,
      });
      const member = { query: 'mutation { one }' };
      const body = batch ? [member, member] : member;
      const work =
        transport === 'Fetch'
          ? createFetchHandler(runner, { batching: true })(
              post(body, 'application/json', parent.signal),
            ).then(r => r.text())
          : runner.run(body, { signal: parent.signal });
      const outcome = work.then(
        value => ({ value }),
        error => ({ error }),
      );
      try {
        await turn();
        const entered = [['context', batch ? 0 : undefined]];
        observe('context', events.slice());
        assert.deepEqual(events, entered);
        assert.equal(await Promise.race([outcome, null]), null);
        parent.abort(cause);
        observe('abort', events.slice());
        assert.equal(signal.reason, cause);
        assert.deepEqual(events, [...entered, 'abort']);
        await turn();
        const finished = await Promise.race([outcome, null]);
        observe('settled', !!finished);
        assert.ok(finished);
        if (transport === 'decoded') assert.equal(finished.error, cause);
        else assert.equal(finished.value, 'Unable to produce a GraphQL response.');
      } finally {
        if (!signal || late === 'resolve') gate.resolve({});
        else gate.reject(new Error('late failure'));
        await turn();
      }
      observe('released', events);
      assert.deepEqual(events, [['context', batch ? 0 : undefined], 'abort']);
    },
  });

  // @ref LLP 0016#websocket-adapter
  const publications = matrix({
    mode: ['input', 'observer', 'resolver', 'cancel', 'backpressure'],
    phases: [false, true],
  });
  property({
    name: 'runtime WebSocket publication',
    states: ['selection', 'input', 'observer', 'resolver', 'cancel', 'backpressure', 'reuse'],
    arbitrary: fc.tuple(publications.arbitrary, fc.string({ minLength: 1, maxLength: 8 })),
    axes: ([row, id]) => ({
      ...row,
      special: /["\\\s]/.test(id),
    }),
    examples: [' ', 'id"\\'].flatMap(id => publications.examples.map(row => [row, id])),
    async predicate([{ mode, phases }, id], observe) {
      const metadata = {};
      const frames = [],
        calls = [],
        closes = [];
      const gate = deferredPromise();
      const attach = api.createWebSocketRunner({
        schema,
        onPhase: phases
          ? (phase, _, meta, index, key) => {
              if (phase === 'plan') calls.push([phase, meta === metadata, index, key]);
            }
          : undefined,
        onOperation(event) {
          calls.push([event.name, event.kind, event.metadata === metadata, event.operationId]);
          if (mode === 'observer' && event.name) throw markSafeError(new Error('private observer'));
        },
        plainResolvers: {
          'Query.one': () => {
            calls.push('resolve');
            if (mode === 'resolver') throw new Error('private field');
            return 1;
          },
        },
      });
      const socket = attach(
        {
          protocol: graphqlTransportWs,
          send(text) {
            const frame = JSON.parse(text);
            frames.push(frame);
            if (mode === 'backpressure' && frame.type === 'next') return gate.promise;
          },
          close(code) {
            closes.push(code);
          },
        },
        undefined,
        metadata,
      );
      const subscribe = (query, variables) =>
        socket.receive(
          JSON.stringify({
            type: 'subscribe',
            id,
            payload: { query, variables },
          }),
        );
      try {
        await socket.receive('{"type":"connection_init"}');
        assert.deepEqual(frames.splice(0), [{ type: 'connection_ack' }]);
        const work = subscribe(
          'query Q($x: Boolean!) { one @skip(if: $x) }',
          mode === 'input' ? {} : { x: false },
        );
        if (mode === 'cancel') await socket.receive(JSON.stringify({ type: 'complete', id }));
        await work;
        await turn();
        observe('selection', calls.slice());
        assert.deepEqual(calls, [
          ...(phases ? [['plan', true, undefined, id]] : []),
          ['Q', 'query', true, id],
          ...(['input', 'observer'].includes(mode) ? [] : ['resolve']),
        ]);
        const mask = {
          message: 'Internal server error.',
          extensions: { code: 'INTERNAL_SERVER_ERROR' },
        };
        const complete = { type: 'complete', id };
        const expected = {
          input: [
            {
              type: 'error',
              id,
              payload: [
                { message: 'Expected a non-null input value.', extensions: { inputPath: ['x'] } },
              ],
            },
          ],
          observer: [{ type: 'error', id, payload: [mask] }],
          resolver: [
            {
              type: 'next',
              id,
              payload: { data: { one: null }, errors: [{ ...mask, path: ['one'] }] },
            },
            complete,
          ],
          cancel: [],
          backpressure: [{ type: 'next', id, payload: { data: { one: 1 } } }],
        };
        observe(mode, frames.slice());
        assert.deepEqual(frames.splice(0), expected[mode]);
        if (mode === 'backpressure') await socket.receive(JSON.stringify({ type: 'complete', id }));
        await subscribe('{ __typename }');
        gate.resolve();
        await turn();
        observe('reuse', { frames, closes });
        assert.deepEqual(closes, []);
        assert.deepEqual(frames, [
          { type: 'next', id, payload: { data: { __typename: 'Query' } } },
          complete,
        ]);
      } finally {
        socket.closed();
        gate.resolve();
      }
    },
  });
}
