// @ref LLP 0004#host-resources
import assert from 'node:assert/strict';
import { setImmediate as turn } from 'node:timers/promises';
import { vi } from 'vitest';
import { graphqlTransportWs, markSafeError } from '@gqqql/runtime';
import { matrix } from '../harness/property.mjs';
import { deferredPromise } from '../helpers/deferred';

export async function resourceProperties({ api, schema, property }) {
  // @ref LLP 0018#execution-and-delivery
  property({
    name: 'suspended deadline resources',
    states: ['suspended', 'released'],
    ...matrix({
      parent: [false, true],
      timed: [false, true],
      failure: [false, true],
      operation: ['query', 'mutation'],
    }),
    async predicate({ parent, timed, failure, operation }, observe) {
      const gate = deferredPromise();
      const host = parent ? { signal: new AbortController().signal } : undefined;
      const ms = timed ? 100 : Infinity;
      const runner = api.createRunner({
        schema,
        security: { deadlines: { queryMs: ms, mutationMs: ms } },
        plainResolvers: { 'Query.one': () => gate.promise, 'Mutation.one': () => gate.promise },
      });
      vi.useFakeTimers({ toFake: ['performance', 'setTimeout', 'clearTimeout'] });
      const controllers = vi.spyOn(globalThis, 'AbortController');
      try {
        const request = runner.run({ query: operation + ' { one }' }, host);
        const timers = vi.getTimerCount();
        const allocations = controllers.mock.calls.length;
        if (failure) gate.reject(new Error('failure'));
        else gate.resolve(1);
        const { result } = await request;
        observe('suspended', { timers, allocations });
        assert.equal(timers, timed ? 1 : 0);
        assert.equal(allocations, 0);
        observe('released', vi.getTimerCount());
        assert.equal(vi.getTimerCount(), 0);
        assert.equal(controllers.mock.calls.length, 0);
        assert.equal(result.data.one, failure ? null : 1);
        assert.equal(Boolean(result.errors), failure);
      } finally {
        gate.resolve(1);
        controllers.mockRestore();
        vi.useRealTimers();
      }
    },
  });

  // @ref LLP 0016#websocket-adapter
  property({
    name: 'WebSocket terminal ownership',
    states: ['error', 'unencodable', 'reused'],
    ...matrix({
      phase: ['validation', 'input', 'subscription'],
      encoding: ['json', 'bigint', 'cycle'],
      asyncSend: [false, true],
    }),
    async predicate({ phase, encoding, asyncSend }, observe) {
      const frames = [];
      const closes = [];
      let failures = 0;
      function fail() {
        failures++;
        const value = encoding === 'bigint' ? 1n : {};
        if (encoding === 'cycle') value.self = value;
        throw markSafeError({ message: 'failed', extensions: { value } });
      }
      const attach = api.createWebSocketRunner({
        schema: api.schemaFromSDL(
          'scalar Key type Query { field(key: Key!): Int } type Subscription { event: Int }',
        ),
        subscribeResolvers: { 'Subscription.event': fail },
        scalars: new Map([['Key', { coerceInput: fail, coerceLiteral: fail }]]),
      });
      const connection = attach({
        protocol: graphqlTransportWs,
        send(text) {
          frames.push(JSON.parse(text));
          if (asyncSend) return Promise.resolve();
        },
        close(code) {
          closes.push(code);
        },
      });
      const payloads = {
        validation: { query: '{ field(key: "x") }' },
        input: { query: 'query($key: Key!) { field(key: $key) }', variables: { key: 'x' } },
        subscription: { query: 'subscription { event }' },
      };
      const id = 'same';
      const send = payload =>
        connection.receive(JSON.stringify({ type: 'subscribe', id, payload }));
      try {
        await connection.receive('{"type":"connection_init"}');
        assert.deepEqual(frames.splice(0), [{ type: 'connection_ack' }]);
        await send(payloads[phase]);
        await turn();
        const encodable = encoding === 'json';
        observe(
          encodable ? 'error' : 'unencodable',
          frames.map(f => f.type),
        );
        assert.equal(failures, 1);
        assert.deepEqual(
          frames.map(f => [f.type, f.id]),
          encodable ? [['error', id]] : [],
        );
        frames.length = 0;
        await send({ query: '{ __typename }' });
        await turn();
        observe(
          'reused',
          frames.map(f => f.type),
        );
        assert.deepEqual(closes, []);
        assert.deepEqual(frames, [
          { type: 'next', id, payload: { data: { __typename: 'Query' } } },
          { type: 'complete', id },
        ]);
      } finally {
        connection.closed();
      }
    },
  });

  // @ref LLP 0018#adapter
  const bun = await bunBinding();
  property({
    name: 'Fetch host framing',
    states: ['fixed', 'counted', 'oversized', 'accepted'],
    ...matrix({
      host: ['wire', 'missing', 'synthetic', 'throwing', 'getter'],
      framing: ['fixed', 'padded', 'long', 'signed', 'chunked', 'absent'],
      oversized: [false, true],
    }),
    async predicate({ host, framing, oversized }, observe) {
      const body = JSON.stringify({ query: '{one}' });
      const headers = { 'Content-Type': 'application/json' };
      if (framing !== 'absent') headers['Content-Length'] = String(body.length);
      if (framing === 'padded') headers['Content-Length'] = String(body.length).padStart(16, '0');
      if (framing === 'long') headers['Content-Length'] = String(body.length).padStart(17, '0');
      if (framing === 'signed') headers['Content-Length'] = '+' + body.length;
      if (framing === 'chunked') headers['Transfer-Encoding'] = 'chunked';
      const bytes = new TextEncoder().encode(body + (oversized ? ' ' : ''));
      const request = new Request('https://example.invalid/graphql', {
        method: 'POST',
        headers,
        body: bytes,
      });
      const buffer = vi.spyOn(request, 'arrayBuffer');
      const metadata =
        host === 'missing'
          ? undefined
          : {
              get [Symbol.toStringTag]() {
                if (host === 'getter') throw new TypeError('blocked');
                return 'HTTPServer';
              },
              requestIP() {
                if (host === 'throwing') throw new TypeError('not a wire request');
                return host === 'wire' ? { address: '127.0.0.1' } : null;
              },
            };
      const handler = bun(body.length);
      try {
        const response = await handler(request, metadata);
        const fixed = host === 'wire' && (framing === 'fixed' || framing === 'padded');
        observe(fixed ? 'fixed' : 'counted', buffer.mock.calls.length);
        assert.equal(buffer.mock.calls.length, fixed ? 1 : 0);
        observe(oversized ? 'oversized' : 'accepted', response.status);
        assert.equal(response.status, oversized ? 413 : 200);
        if (oversized) await response.text();
        else assert.deepEqual(await response.json(), { data: { one: 1 } });
      } finally {
        buffer.mockRestore();
      }
    },
  });
}

// NOTE(@kitten): Framing support is selected when the runtime module loads.
async function bunBinding() {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'Bun');
  vi.resetModules();
  Object.defineProperty(globalThis, 'Bun', { value: {}, configurable: true });
  try {
    const { createGraphQL } = await import('@gqqql/runtime');
    const { createFetchHandler: bind } = await import('@gqqql/runtime/fetch');
    const api = createGraphQL();
    return maxBodyBytes => {
      const schema = api.schemaFromSDL('type Query { one: Int }');
      return bind(api.createRunner({ schema, root: { one: 1 } }), { http: { maxBodyBytes } });
    };
  } finally {
    if (previous) Object.defineProperty(globalThis, 'Bun', previous);
    else delete globalThis.Bun;
    vi.resetModules();
  }
}
