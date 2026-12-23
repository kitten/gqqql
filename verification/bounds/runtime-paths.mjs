// @ref LLP 0015#runner-admission-policy
import assert from 'node:assert/strict';
import { setImmediate as turn } from 'node:timers/promises';
import fc from 'fast-check';
import { createGraphQL, graphqlTransportWs } from '@gqqql/runtime';
import { createFetchHandler } from '@gqqql/runtime/fetch';
import { matrix } from '../harness/property.mjs';

const rejected = [
  ['', '{ one }', /nonempty/],
  ['empty', null, /string sources/],
  ['sha256:invalid', '{ one }', /SHA-256/],
  ['unknown', '{ missing }', /Invalid trusted document/],
  ['fragment', 'fragment F on Query { one }', /at least one operation/],
  [
    'hidden',
    '{ ...F } fragment F on Query { ... on Query { a: __schema { types { name } } } }',
    /introspection/i,
  ],
];

const closeCases = [
  ['protocol', 4406],
  ['early', 4401],
  ['repeated', 4429],
  ['forbidden', 4403],
  ['duplicate', 4409],
  ['unknown', 4400],
  ['id', 4400],
  ['json', 4400],
  ['message', 4400],
  ['params', 4400],
  ['payload', 4400],
];

export function runtimePathProperties({ api, schema, property }) {
  property({
    name: 'runtime paths trusted manifest rejection',
    states: ['registration', 'no work'],
    draws: 8,
    ...matrix({ transport: ['runner', 'ws'], index: rejected.map((_, index) => index) }),
    predicate({ transport, index }, observe) {
      const [id, text, reason] = rejected[index];
      let calls = 0;
      const config = {
        schema,
        trustedDocuments: new Map([
          ['valid', '{ one }'],
          [id, text],
        ]),
        security: { introspection: { mode: 'deny' } },
        plainResolvers: { 'Query.one': () => ++calls },
      };
      observe('registration', index);
      assert.throws(
        () =>
          transport === 'runner' ? api.createRunner(config) : api.createWebSocketRunner(config),
        reason,
      );
      observe('no work', calls);
      assert.equal(calls, 0);
    },
  });

  const profiles = matrix({
    incremental: [true, false],
    cached: [true, false],
    mixed: [true, false],
  });
  property({
    name: 'runtime paths trusted profile reuse',
    states: ['admitted', 'dispatched', 'refused'],
    draws: 10,
    examples: profiles.examples.map(row => ({ ...row, n: 0 })),
    arbitrary: fc.record({
      incremental: fc.boolean(),
      cached: fc.boolean(),
      mixed: fc.boolean(),
      n: fc.nat(500),
    }),
    async predicate({ incremental, cached, mixed, n }, observe) {
      const runtime = createGraphQL({ features: { incrementalDelivery: incremental } });
      const source =
        'fragment F on Query { one } query A { ...F } query B { one }' +
        (mixed ? ' subscription S { one }' : '');
      const documentId = 'Allowed' + n;
      const trustedDocuments = new Map([[documentId, source]]);
      let visits = 0,
        calls = 0;
      const runner = runtime.createRunner({
        schema: runtime.schemaFromSDL('type Query { one: Int } type Subscription { one: Int }'),
        ...(cached ? {} : { parseCache: false }),
        trustedDocuments,
        plainResolvers: { 'Query.one': () => ++calls },
        additionalRules: [
          () => {
            visits++;
            return {};
          },
        ],
      });
      const expected = incremental && mixed ? 2 : 1;
      observe('admitted', [visits, calls]);
      assert.deepEqual([visits, calls], [expected, 0]);
      trustedDocuments.clear();
      const handle = createFetchHandler(runner);
      for (const operationName of ['A', 'B']) {
        const body = { documentId, operationName };
        const request = new Request('https://test.invalid/graphql?' + new URLSearchParams(body), {
          headers: { 'graphql-require-preflight': '1' },
        });
        const response = await handle(request);
        observe('dispatched', [response.status, visits, calls]);
        assert.equal(response.status, 200);
        assert.deepEqual(await response.json(), { data: { one: operationName === 'A' ? 1 : 2 } });
      }
      const denied = await runner.run({ documentId: documentId.toLowerCase(), operationName: 'A' });
      observe('refused', denied.phase);
      assert.equal(denied.phase, 'request');
      assert.deepEqual([visits, calls], [expected, 2]);
    },
  });

  // @ref LLP 0016#websocket-adapter
  property({
    name: 'runtime paths socket admission',
    states: ['closed', 'control frames', 'terminal'],
    examples: closeCases.map(pair => ({ pair, key: 'x' })),
    draws: 16,
    arbitrary: fc.record({
      pair: fc.constantFrom(...closeCases),
      key: fc.string({ maxLength: 10 }),
    }),
    async predicate({ pair: [fault, code], key }, observe) {
      const messages = [],
        closes = [];
      const attach = api.createWebSocketRunner({
        schema,
        connectionInitWaitTimeout: 0,
        onConnectionInit(payload) {
          if (fault === 'forbidden') throw new Error('private');
          return payload;
        },
      });
      const socket = attach({
        protocol: fault === 'protocol' ? 'invalid' : graphqlTransportWs,
        send(text) {
          messages.push(JSON.parse(text));
        },
        close(status) {
          closes.push(status);
        },
      });
      const send = (type, fields) => socket.receive(JSON.stringify({ type, ...fields }));
      const payload = { key };
      const op = { id: key, payload: { query: '{ one }' } };
      try {
        if (fault !== 'protocol') {
          await send('ping', { payload });
          await send('ping');
          await send('pong');
          observe('control frames', messages.slice());
          assert.deepEqual(messages.splice(0), [{ type: 'pong', payload }, { type: 'pong' }]);
          if (fault === 'early') await send('subscribe', op);
          else {
            await send('connection_init', { payload });
            if (fault !== 'forbidden') {
              assert.deepEqual(messages.splice(0), [{ type: 'connection_ack' }]);
              switch (fault) {
                case 'repeated':
                  await send('connection_init');
                  break;
                case 'duplicate': {
                  const first = send('subscribe', op);
                  await send('subscribe', op);
                  await first;
                  break;
                }
                case 'unknown':
                  await send('result');
                  break;
                case 'id':
                  await send('complete', { id: 2 });
                  break;
                case 'json':
                  await socket.receive('{');
                  break;
                case 'message':
                  await socket.receive('[]');
                  break;
                case 'params':
                  await send('subscribe', { id: key, payload: {} });
                  break;
                case 'payload':
                  await send('pong', { payload: 2 });
                  break;
              }
            }
          }
        }
        await turn();
        observe('closed', closes);
        assert.deepEqual(closes, [code]);
        await send('ping');
        observe('terminal', messages.length);
        assert.deepEqual(messages, []);
      } finally {
        socket.closed();
      }
    },
  });

  // @ref LLP 0018#static-limit-checks
  property({
    name: 'runtime paths coordinate ceilings',
    states: ['snapshot', 'rejected', 'invalid'],
    ...matrix({
      count: [1, 2, 3],
      coordinate: ['Unknown.child', 'Item.absent', 'Item.child.extra'],
    }),
    draws: 6,
    async predicate({ count, coordinate }, observe) {
      const override = { maxSelfReferences: count };
      const runner = api.createRunner({
        schema,
        security: {
          limits: { maxSelfReferences: 0, coordinateOverrides: { 'Item.child': override } },
        },
      });
      override.maxSelfReferences = 0;
      // NOTE(@kitten): Only repetitions after the first Item.child count toward its ceiling.
      for (const depth of [count, count + 1]) {
        const query =
          '{ child { ' + 'child { '.repeat(depth + 1) + 'value' + ' }'.repeat(depth + 3);
        const outcome = await runner.run({ query });
        observe(depth === count ? 'snapshot' : 'rejected', outcome.phase);
        assert.equal(outcome.phase, depth === count ? 'execution' : 'validation');
        if (depth > count) assert.match(outcome.result.errors[0].message, /maxSelfReferences/);
      }
      observe('invalid', coordinate);
      assert.throws(
        () =>
          api.createRunner({
            schema,
            security: {
              limits: { coordinateOverrides: { [coordinate]: override } },
            },
          }),
        /Unknown security coordinate/,
      );
    },
  });

  // @ref LLP 0016#decisions
  const cases = [
    ['{', 'parse', 400],
    ['query A { one } query B { two }', 'operation', 422],
    ['mutation { one }', 'operation', 405],
    ['{ missing }', 'validation', 422],
    ['{ one }', 'request', 422],
    ['subscription { missing }', 'validation', 422],
    ['subscription { one }', 'request', 422],
  ];
  const sse = 'text/event-stream';
  const modern = 'application/graphql-response+json';
  const multipart = 'multipart/mixed';
  const runtime = createGraphQL({ features: { incrementalDelivery: true } });
  const active = runtime.schemaFromSDL(
    'type Query { one: Int two: Int } type Mutation { one: Int } type Subscription { one: Int }',
  );
  property({
    name: 'runtime paths formatted HTTP failures',
    states: ['transport', 'formatted', 'wire', 'blocked'],
    draws: 8,
    ...matrix({ example: cases, format: [true, false], accept: [modern, sse, multipart] }),
    axes: ({ example: [, phase], format, accept }) => ({ phase, format, accept }),
    outcome: (_, events) => events.find(e => e.checkpoint === 'transport')?.value ?? null,
    async predicate({ example: [query, phase, code], format, accept }, observe) {
      const phases = [];
      let calls = 0;
      const runner = runtime.createRunner({
        schema: active,
        createContext() {
          calls++;
          throw new Error('private context');
        },
        formatResult: format
          ? ({ phase, result }) => {
              phases.push(phase);
              return { ...result, extensions: { phase } };
            }
          : undefined,
      });
      const handle = createFetchHandler(runner);
      const response = await handle(
        new Request('https://test.invalid/graphql?' + new URLSearchParams({ query }), {
          headers: { accept, 'graphql-require-preflight': 'yes' },
        }),
      );
      const text = await response.text();
      const blocked = query.startsWith('subscription') && accept !== sse;
      const streaming = accept === sse && code !== 405;
      observe('transport', response.status);
      assert.equal(response.status, blocked ? 406 : streaming ? 200 : code);
      observe('formatted', phases);
      assert.deepEqual(phases, format && !blocked ? [phase] : []);
      assert.equal(calls, Number(!blocked && phase === 'request'));
      if (blocked) {
        observe('blocked', text);
        assert.match(text, /text\/event-stream/);
        return;
      }
      assert.ok(!text.includes('private context'));
      observe('wire', response.headers.get('content-type'));
      if (accept === sse && !streaming) {
        assert.equal(response.headers.get('allow'), 'POST');
        return;
      }
      assert.equal(response.headers.get('content-type').split(';')[0], accept);
      let payload;
      if (streaming) {
        const frames = text.split('\n\n');
        assert.equal(frames.length, 3);
        assert.equal(frames[1], 'event: complete\ndata:');
        assert.ok(frames[0].startsWith('event: next\ndata: '));
        payload = JSON.parse(frames[0].split('data: ')[1]);
      } else if (accept === multipart)
        payload = JSON.parse(text.split('\r\n\r\n')[1].split('\r\n')[0]);
      else payload = JSON.parse(text);
      assert.ok(payload.errors.length > 0);
      if (format) assert.deepEqual(payload.extensions, { phase });
    },
  });
}
