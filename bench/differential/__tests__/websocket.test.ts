// @ref LLP 0004#seeded-differential-corpus
import assert from 'node:assert/strict';
import { createWebSocketRunner } from '@gqqql/runtime/websocket';
import { createGraphQL } from '@gqqql/runtime';
import * as stock from 'graphql';
import { makeServer } from 'graphql-ws';
import { test, vi } from 'vitest';

import { differentialSeeds } from '../seeds';

const sdl = `
  type Query { greeting(who: String!): String! }
  type Mutation { add(by: Int!): Int! }
  type Subscription { readings(channel: Int!, count: Int!): Reading }
  type Reading { value: Int! detail: String! }
`;
const nativeSchema = createGraphQL().schemaFromSDL(sdl);
const stockSchema = stock.buildSchema(sdl);
const protocol = 'graphql-transport-ws';
const implementations = ['native', 'stock'] as const;
type Implementation = typeof implementations[number];

type ErrorShape = { message: string; path?: (string | number)[] };
interface Frame {
  type: string;
  id?: string;
  payload?: {
    data?: Record<string, unknown> | null;
    errors?: ErrorShape[];
  } | ErrorShape[];
}

function operation(id: string, query: string, variables?: object, operationName?: string) {
  return { type: 'subscribe', id, payload: { query, variables, operationName } };
}
const init = { type: 'connection_init' };
const watch = 'subscription Watch($channel: Int!, $count: Int!) { feed: readings(channel: $channel, count: $count) { value detail } }';
const greet = 'query Other { greeting(who: "unused") } query Chosen($who: String!) { salutation: greeting(who: $who) }';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

function turn(): Promise<void> {
  return new Promise(resolve => setImmediate(resolve));
}

function open(implementation: Implementation, seed: number, options: {
  protocol?: string;
  timeout?: number;
  onFrame?: (frame: Frame) => void | Promise<void>;
  greeting?: () => string | Promise<string>;
  rejectSource?: boolean;
} = {}) {
  const frames: Frame[] = [];
  const closes: number[] = [];
  const faults: unknown[] = [];
  const pulls: [number, number][] = [];
  const returned: number[] = [];
  const setup: number[] = [];
  const failureAt = 1 + ((seed >>> 12) % 2);
  let balance = seed % 100;
  let receive: (text: string) => Promise<void>;
  let closed: () => void | Promise<void>;
  let closing: void | Promise<void>;
  const socket = {
    protocol: options.protocol ?? protocol,
    send(text: string) {
      if (closes.length) return;
      const frame: Frame = JSON.parse(text);
      frames.push(frame);
      return options.onFrame?.(frame);
    },
    close(code = 1000) {
      closes.push(code);
      if (closed) closing = closed();
    },
  };
  function readings(channel: number, count: number) {
    setup.push(channel);
    let index = 0;
    return {
      [Symbol.asyncIterator]() { return this; },
      async next() {
        pulls.push([channel, index]);
        if (index === count) {
          if (options.rejectSource) throw new Error('source rejected');
          return { done: true, value: undefined } as const;
        }
        const value = channel + index;
        const fail = index++ === failureAt;
        return {
          done: false,
          value: { readings: {
            value,
            detail() {
              if (fail) throw new Error('reading failed');
              return 'value:' + value;
            },
          } },
        } as const;
      },
      async return() {
        returned.push(channel);
        return { done: true, value: undefined } as const;
      },
    };
  }
  const greeting = (who: unknown) => options.greeting?.() ?? 'hello ' + who;
  const add = (by: unknown) => balance += Number(by);
  const connectionInitWaitTimeout = options.timeout ?? 0;
  if (implementation === 'native') {
    const result = createWebSocketRunner({
      schema: nativeSchema, connectionInitWaitTimeout, security: { maskErrors: false },
      resolvers: {
        'Query.greeting': (_source, args) => greeting(args.who),
        'Mutation.add': (_source, args) => add(args.by),
      },
      subscribeResolvers: {
        'Subscription.readings': (_source, args) => readings(Number(args.channel), Number(args.count)),
      },
    })(socket);
    receive = result.receive;
    closed = result.closed;
  } else {
    let message: ((text: string) => Promise<void>) | undefined;
    const end = makeServer({
      schema: stockSchema, connectionInitWaitTimeout,
      parse: stock.parse, validate: stock.validate, execute: stock.execute, subscribe: stock.subscribe,
      roots: {
        query: { greeting: ({ who }: { who: string }) => greeting(who) },
        mutation: { add: ({ by }: { by: number }) => add(by) },
        subscription: { readings: ({ channel, count }: { channel: number; count: number }) => readings(channel, count) },
      },
    }).opened({ ...socket, onMessage: callback => { message = callback; } }, undefined);
    receive = text => message ? message(text) : Promise.resolve();
    closed = () => end(1000, 'Normal closure');
  }
  return {
    frames, closes, pulls, returned, setup, failureAt,
    send(frame: string | object) {
      if (closes.length === 0) void receive(typeof frame === 'string' ? frame : JSON.stringify(frame)).catch(error => {
        faults.push(error);
      });
    },
    async verify() {
      await turn();
      assert.deepEqual(faults, []);
    },
    async disconnect() {
      if (closes.length === 0) await closed();
      else await closing;
    },
  };
}

const closeCases = ['before-init', 'invalid', 'duplicate-init', 'duplicate-id', 'wrong-protocol', 'timeout'] as const;
type CloseCase = typeof closeCases[number];
async function closesWith(implementation: Implementation, seed: number, kind: CloseCase) {
  const holding = deferred<string>();
  const id = seed.toString(36);
  const query = operation(id, '{ greeting(who: "reader") }');
  const badFrames = ['{', [], { type: 'subscribe', id: 123, payload: { query: '{ greeting(who: "reader") }' } },
    { type: 'subscribe', id, payload: { query: '{ greeting(who: "reader") }', variables: [] } },
    { type: 'ping', payload: 'bad' }, { type: 'complete' }, { type: 'unrecognised', id }];
  const cases: Record<CloseCase, { code: number; frames: (object | string)[] }> = {
    'before-init': { code: 4401, frames: [query] },
    invalid: { code: 4400, frames: [badFrames[(seed >>> 3) % badFrames.length]] },
    'duplicate-init': { code: 4429, frames: [init] },
    'duplicate-id': { code: 4409, frames: [query, query] },
    'wrong-protocol': { code: 4406, frames: [] },
    timeout: { code: 4408, frames: [] },
  };
  const acknowledged = kind === 'duplicate-id' || kind === 'duplicate-init';
  if (kind === 'timeout') vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const socket = open(implementation, seed, {
    protocol: kind === 'wrong-protocol' ? 'graphql-ws' : undefined,
    timeout: kind === 'timeout' ? 50 : 0,
    greeting: () => holding.promise,
  });
  const label = `${implementation}, ${kind}, seed ${seed}`;
  try {
    if (acknowledged) {
      socket.send(init);
      await socket.verify();
    }
    for (const frame of cases[kind].frames) socket.send(frame);
    if (kind === 'timeout') {
      await vi.advanceTimersByTimeAsync(49);
      assert.deepEqual(socket.closes, [], label);
      await vi.advanceTimersByTimeAsync(1);
    }
    await socket.verify();
    assert.deepEqual(socket.closes, [cases[kind].code], label);
    assert.deepEqual(socket.frames, acknowledged ? [{ type: 'connection_ack' }] : [], label);
  } finally {
    holding.resolve('ignored');
    await socket.disconnect();
    if (kind === 'timeout') vi.useRealTimers();
  }
}

async function operations(implementation: Implementation, seed: number) {
  const socket = open(implementation, seed);
  const id = 'op-' + seed.toString(36);
  const who = 'café ' + seed;
  const by = 1 + ((seed >>> 5) % 37);
  const stamp = { nonce: seed, nested: { values: [null, who] } };
  const label = `${implementation}, operations, seed ${seed}`;
  try {
    socket.send({ type: 'ping', payload: stamp });
    await socket.verify();
    assert.deepEqual(socket.frames.splice(0), [{ type: 'pong', payload: stamp }], label);
    socket.send({ ...init, payload: { key: who } });
    await socket.verify();
    assert.deepEqual(socket.frames.splice(0), [{ type: 'connection_ack' }], label);

    socket.send(operation(id, greet, { who }, 'Chosen'));
    await socket.verify();
    assert.deepEqual(socket.frames.splice(0), [
      { type: 'next', id, payload: { data: { salutation: 'hello ' + who } } },
      { type: 'complete', id },
    ], label);

    socket.send(operation(id, 'mutation Adjust($by: Int!) { add(by: $by) }', { by }, 'Adjust'));
    await socket.verify();
    assert.deepEqual(socket.frames.splice(0), [
      { type: 'next', id, payload: { data: { add: seed % 100 + by } } },
      { type: 'complete', id },
    ], label);

    socket.send(operation(id, '{ missing }'));
    await socket.verify();
    assert.equal(socket.frames.length, 1, label);
    const [error] = socket.frames.splice(0);
    assert.equal(error.type, 'error', label);
    assert.equal(error.id, id, label);
    assert.ok(Array.isArray(error.payload) && error.payload.length === 1, label);
    assert.match(error.payload[0].message, /missing/, label);
    assert.equal(error.payload[0].path, undefined, label);

    socket.send(operation(id, greet, { who: null }, 'Chosen'));
    await socket.verify();
    // @ref LLP 0016#websocket-adapter
    const frames = socket.frames.splice(0);
    assert.deepEqual(frames.map(({ type, id: frameId }) => [type, frameId]), implementation === 'native'
      ? [['error', id]] : [['next', id], ['complete', id]], label);
    const payload = frames[0].payload;
    const errors = Array.isArray(payload) ? payload : payload?.errors;
    assert.ok(errors && errors.length === 1, label);
    assert.match(errors[0].message, /non-null|null/, label);
    assert.equal(errors[0].path, undefined, label);
    assert.ok(Array.isArray(payload) || !Object.hasOwn(payload ?? {}, 'data'), label);

    socket.send({ type: 'complete', id: 'not-active' });
    socket.send({ type: 'pong', payload: stamp });
    socket.send({ type: 'ping' });
    await socket.verify();
    assert.deepEqual(socket.frames, [{ type: 'pong' }], label);
    assert.deepEqual(socket.closes, [], label);
  } finally {
    await socket.disconnect();
  }
}

function resultView(frame: Frame) {
  const { payload } = frame;
  if (payload === undefined || Array.isArray(payload)) return frame;
  if (payload.errors === undefined) return frame;
  return {
    ...frame, payload: {
      ...payload, errors: payload.errors.map(({ message, path }) => ({ message, path })),
    },
  };
}

async function multiplex(implementation: Implementation, seed: number, cancel: boolean) {
  const pause = deferred<void>();
  const channel = seed % 1000;
  const count = 3 + ((seed >>> 8) % 4);
  const holding = 'hold-' + seed.toString(36);
  const running = 'run-' + seed.toString(36);
  const socket = open(implementation, seed, {
    onFrame: frame => frame.type === 'next' && frame.id === holding ? pause.promise : undefined,
  });
  const label = `${implementation}, ${cancel ? 'cancel' : 'disconnect'}, seed ${seed}`;
  try {
    socket.send(init);
    await socket.verify();
    assert.deepEqual(socket.frames.splice(0), [{ type: 'connection_ack' }], label);
    socket.send(operation(holding, watch, { channel, count }, 'Watch'));
    await socket.verify();
    assert.deepEqual(socket.frames.splice(0), [
      { type: 'next', id: holding, payload: { data: { feed: { value: channel, detail: 'value:' + channel } } } },
    ], label);
    assert.deepEqual(socket.pulls, [[channel, 0]], label);

    const other = channel + 1000;
    socket.send(operation(running, watch, { channel: other, count }, 'Watch'));
    await socket.verify();
    const expected: Frame[] = Array.from({ length: count }, (_, index) => {
      const value = other + index;
      return {
        type: 'next', id: running, payload: index === socket.failureAt
          ? { data: { feed: null }, errors: [{ message: 'reading failed', path: ['feed', 'detail'] }] }
          : { data: { feed: { value, detail: 'value:' + value } } },
      };
    });
    expected.push({ type: 'complete', id: running });
    assert.deepEqual(socket.frames.splice(0).map(resultView), expected, label);
    const expectedPulls = [[channel, 0], ...Array.from({ length: count + 1 }, (_, index) => [other, index])];
    assert.deepEqual(socket.setup, [channel, other], label);
    assert.deepEqual(socket.pulls, expectedPulls, label);
    assert.deepEqual(socket.returned, [], label);

    if (cancel) socket.send({ type: 'complete', id: holding });
    else await socket.disconnect();
    await socket.verify();
    // @ref LLP 0009#subscription-source-failures
    if (implementation === 'native') assert.deepEqual(socket.returned, [channel], label);
    else assert.ok(socket.returned.length > 0 && socket.returned.every(value => value === channel), label);
    pause.resolve();
    await socket.verify();
    assert.deepEqual(socket.frames, [], label);
    assert.deepEqual(socket.pulls, expectedPulls, label);
    assert.deepEqual(socket.closes, [], label);
    if (cancel) {
      socket.send(operation(holding, '{ greeting(who: "replacement") }'));
      await socket.verify();
      assert.deepEqual(socket.frames, [
        { type: 'next', id: holding, payload: { data: { greeting: 'hello replacement' } } },
        { type: 'complete', id: holding },
      ], label);
    }
  } finally {
    pause.resolve();
    await socket.disconnect();
  }
}

async function sourceFailure(implementation: Implementation, seed: number) {
  const socket = open(implementation, seed, { rejectSource: true });
  const id = seed.toString(36);
  const channel = seed % 1000;
  const label = `${implementation}, source failure, seed ${seed}`;
  try {
    socket.send(init);
    await socket.verify();
    socket.send(operation(id, watch, { channel, count: 1 }, 'Watch'));
    await socket.verify();
    socket.send({ type: 'ping' });
    await socket.verify();
    // @ref LLP 0016#websocket-adapter
    assert.deepEqual(socket.frames, [
      { type: 'connection_ack' },
      { type: 'next', id, payload: { data: { feed: { value: channel, detail: 'value:' + channel } } } },
      {
        type: 'error', id, payload: [{
          message: implementation === 'native' ? 'Unable to execute the GraphQL operation.' : 'source rejected',
        }],
      },
      { type: 'pong' },
    ], label);
    assert.deepEqual(socket.closes, [], label);
    assert.deepEqual(socket.pulls, [[channel, 0], [channel, 1]], label);
    assert.deepEqual(socket.returned, implementation === 'native' ? [channel] : [], label);
  } finally {
    await socket.disconnect();
  }
}

async function pendingAcknowledgement(implementation: Implementation, seed: number) {
  const pause = deferred<void>();
  const socket = open(implementation, seed, {
    onFrame: ({ type }) => type === 'connection_ack' ? pause.promise : undefined,
  });
  const id = seed.toString(36);
  const label = `${implementation}, pending acknowledgement write, seed ${seed}`;
  try {
    socket.send(init);
    await socket.verify();
    assert.deepEqual(socket.frames, [{ type: 'connection_ack' }], label);
    socket.send(operation(id, '{ greeting(who: "ready") }'));
    await socket.verify();
    if (implementation === 'native') assert.deepEqual(socket.frames, [{ type: 'connection_ack' }], label);
    pause.resolve();
    await socket.verify();
    assert.deepEqual(socket.closes, [], label);
    assert.deepEqual(socket.frames, [
      { type: 'connection_ack' },
      { type: 'next', id, payload: { data: { greeting: 'hello ready' } } },
      { type: 'complete', id },
    ], label);
  } finally {
    pause.resolve();
    await socket.disconnect();
  }
}

const fixedSeed = 0x5e918a;
test.each(closeCases)(`fixed WebSocket close %s with seed ${fixedSeed}`, async kind => {
  for (const implementation of implementations) await closesWith(implementation, fixedSeed, kind);
});
test.each(Array.from({ length: 7 }, (_, index) => fixedSeed + 8 * index))(
  'fixed invalid WebSocket message with seed %i', async seed => {
    for (const implementation of implementations) await closesWith(implementation, seed, 'invalid');
  },
);
test(`fixed WebSocket source rejection with seed ${fixedSeed}`, async () => {
  for (const implementation of implementations) await sourceFailure(implementation, fixedSeed);
});
test('fixed WebSocket initialisation acknowledges before authorizing', async () => {
  for (const implementation of ['stock', 'native'] as const) {
    const socket = open(implementation, fixedSeed);
    try {
      socket.send(init);
      socket.send(operation('early', '{ greeting(who: "reader") }'));
      await socket.verify();
      assert.deepEqual(socket.closes, [4401], implementation);
      assert.deepEqual(socket.frames, [], implementation);
    } finally {
      await socket.disconnect();
    }
  }
});
test('fixed WebSocket write backpressure does not invalidate a delivered acknowledgement', async () => {
  for (const implementation of implementations) await pendingAcknowledgement(implementation, fixedSeed);
});
test.each(differentialSeeds(32))('WebSocket with seed %i', async seed => {
  for (const implementation of implementations) {
    await operations(implementation, seed);
    await multiplex(implementation, seed, Boolean(seed & 1));
    await closesWith(implementation, seed, closeCases[(seed >>> 14) % (closeCases.length - 1)]);
    if (((seed >>> 21) & 7) === 0) await sourceFailure(implementation, seed);
  }
});
