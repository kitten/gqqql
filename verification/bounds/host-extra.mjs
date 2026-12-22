// @ref LLP 0016#decisions
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { setImmediate as turn } from 'node:timers/promises';
import fc from 'fast-check';
import { createNodeHandler } from '@gqqql/runtime/node';
import { extraBuilderProperties } from './host-extra-builder.mjs';
import { responseProperties } from './host-extra-response.mjs';
import { matrix } from '../harness/property.mjs';

const query = '/graphql?query=%7Bone%7D';
const json = 'application/json';
const modern = 'application/graphql-response+json';

function request(method, url, headers, version, chunks = [], paused = false, failure) {
  const incoming = Object.assign(new EventEmitter(), {
    method,
    url,
    httpVersionMajor: version,
    stream: { endAfterHeaders: !chunks.length },
    headers,
    rawHeaders: Object.entries(headers).flat(),
    readableFlowing: paused ? false : null,
    pulls: 0,
    discarded: false,
    resume() {
      this.discarded = true;
    },
    async *iterator({ destroyOnReturn }) {
      assert.equal(destroyOnReturn, false);
      for (const chunk of chunks) {
        this.pulls++;
        yield chunk;
      }
      this.readableEnded = true;
    },
  });
  incoming.on('newListener', name => {
    if (name !== 'data') return;
    queueMicrotask(() => {
      for (const chunk of chunks) {
        if (!incoming.listenerCount('data')) return;
        incoming.pulls++;
        incoming.emit('data', chunk);
      }
      if (!incoming.listenerCount('end')) return;
      if (failure)
        incoming.emit(failure, failure === 'error' ? new Error('disconnect') : undefined);
      else {
        incoming.readableEnded = true;
        incoming.emit('end');
      }
    });
  });
  return incoming;
}

function response() {
  return Object.assign(new EventEmitter(), {
    headers: {},
    writeHead(status, fields = []) {
      this.status = status;
      this.headersSent = true;
      for (let i = 0; i < fields.length; i += 2) this.headers[fields[i]] = fields[i + 1];
      return this;
    },
    end(body) {
      this.body = body;
      this.writableEnded = this.writableFinished = true;
    },
    destroy() {
      this.destroyed = true;
      this.emit('close');
    },
  });
}

export function hostExtraProperties({ api, schema, property }) {
  extraBuilderProperties({ property });
  responseProperties({ property });
  // @ref LLP 0018#adapter
  const frames = ['fixed', 'duplicate', 'truncated', 'chunked', 'unproven', 'h2'];
  const uploads = ['single', 'split', 'invalid', 'over', 'declared', 'empty', 'bom'];
  property({
    name: 'host extra node upload limits',
    states: ['headers', 'chunks', 'admission', 'cleanup'],
    examples: matrix({ frame: frames, mode: uploads, paused: [true, false] }).examples.map(row => ({
      ...row,
      padding: 0,
      offset: 1,
    })),
    arbitrary: fc.record({
      frame: fc.constantFrom(...frames),
      mode: fc.constantFrom(...uploads),
      paused: fc.boolean(),
      padding: fc.nat(32),
      offset: fc.integer({ min: 1, max: 3 }),
    }),
    async predicate({ frame, mode, paused, padding, offset }, observe) {
      const text = JSON.stringify({ query: '{one} # 🚀' }) + ' '.repeat(padding);
      const body = Buffer.from(mode === 'empty' ? '' : (mode === 'bom' ? '\ufeff' : '') + text);
      const split = body.indexOf('🚀') + offset;
      if (mode === 'invalid') body[split] = 255;
      const chunks =
        mode === 'split' || mode === 'over'
          ? [body.subarray(0, split), body.subarray(split)]
          : [body];
      const limit = Math.max(1, body.length - Number(mode === 'over'));
      const declared =
        mode === 'declared'
          ? limit + 1
          : mode === 'over' && !['fixed', 'chunked'].includes(frame)
            ? 1
            : body.length;
      const headers = {
        'content-type': ' application/json\t',
        accept: [' text/plain ', '\t' + json],
      };
      if (frame === 'chunked' && mode !== 'declared') headers['transfer-encoding'] = 'chunked';
      else headers['content-length'] = String(declared);
      const input = request('POST', '/', headers, frame === 'h2' ? 2 : 1, chunks, paused);
      if (frame !== 'unproven') {
        input.socket = { server: { maxHeadersCount: frame === 'truncated' ? 1 : 1000 } };
        if (frame === 'duplicate') input.rawHeaders.push('Content-Length', String(declared));
      }
      const output = response();
      let calls = 0;
      const runner = api.createRunner({ schema, plainResolvers: { 'Query.one': () => ++calls } });
      await createNodeHandler(runner, { http: { maxBodyBytes: limit } })(input, output);
      const oversized = mode === 'over' || mode === 'declared';
      const rejected = mode === 'invalid' || mode === 'empty';
      const early = Number(headers['content-length']) > limit;
      observe(early ? 'headers' : 'chunks', input.pulls);
      const framed = frame === 'h2' || frame === 'chunked' || declared > 0;
      assert.equal(input.pulls, early || !framed ? 0 : chunks.length);
      observe('admission', [output.status, calls]);
      assert.equal(output.status, oversized ? 413 : rejected ? 400 : 200);
      assert.equal(calls, Number(!oversized && !rejected));
      if (calls) {
        assert.deepEqual(JSON.parse(output.body), { data: { one: 1 } });
        assert.equal(output.headers['content-type'].split(';')[0], json);
      }
      observe('cleanup', input.discarded);
      assert.equal(input.discarded, !input.readableEnded);
      assert.equal(output.listenerCount('close'), 0);
      for (const name of ['end', 'data', 'close', 'error'])
        assert.equal(input.listenerCount(name), 0);
    },
  });

  const targets = [
    ['GET', query, 200],
    ['get', query, 200],
    ['HEAD', query, 200],
    ['GET', 'https://example.org' + query, 200],
    ['GET', 'https://u:p@example.org' + query, 400],
    ['GET', '/?query=mutation%7Bone%7D', 405],
    ['PUT', '*', 405],
    ['options', '/', 405],
    ['TRACK', query, 400],
    ['bad method', query, 400],
    ['GET', query + '&v=λ', 414],
  ];
  const hosts = [
    '[::1]:443',
    '127.0.0.1:9000',
    '127.1',
    '127.00.1.1',
    'test:01',
    'host.example',
    '[::2]',
    '1.2.3.4.5',
    'host:99999',
    'bad:xyz',
  ];
  property({
    name: 'host extra node target and discarded body',
    states: ['handler', 'wire', 'discarded'],
    examples: targets.flatMap((target, i) =>
      [1, 2].map(version => ({
        target,
        version,
        host: hosts[i % 7],
        overflow: false,
      })),
    ),
    arbitrary: fc.record({
      target: fc.constantFrom(...targets),
      version: fc.constantFrom(1, 2),
      host: fc.constantFrom(...hosts),
      overflow: fc.boolean(),
    }),
    async predicate({ target: [method, url, expected], version, host, overflow }, observe) {
      const headers = {
        [version === 2 ? ':authority' : 'host']: host,
        'graphql-require-preflight': ' 1 ',
        ...(version === 1 && { 'transfer-encoding': 'chunked' }),
      };
      const input = request(method, url, headers, version, [Buffer.of(1), Buffer.of(2)]);
      input.socket = { encrypted: version === 2 };
      const output = response();
      let calls = 0;
      const runner = api.createRunner({ schema, plainResolvers: { 'Query.one': () => ++calls } });
      const http = {
        maxBodyBytes: overflow ? 1 : 2,
        maxRequestTargetBytes: Buffer.byteLength(url) - Number(expected === 414),
      };
      await createNodeHandler(runner, { http })(input, output);
      const validHost = URL.canParse('https://' + host);
      const status = !validHost
        ? 400
        : overflow
          ? 413
          : method === 'get' && version === 1
            ? 400
            : expected;
      observe('handler', [calls, output.status]);
      assert.equal(output.status, status);
      assert.equal(calls, Number(status === 200));
      observe('wire', output.writableEnded);
      assert.ok(output.writableEnded);
      if (method === 'HEAD') assert.equal(output.body, undefined);
      else if (status === 200) {
        assert.deepEqual(JSON.parse(output.body), { data: { one: 1 } });
        assert.equal(output.headers['content-type'].split(';')[0], modern);
      }
      observe('discarded', input.pulls);
      assert.equal(input.pulls, validHost ? 2 : 0);
      if (!input.readableEnded) assert.ok(input.discarded);
    },
  });

  property({
    name: 'host extra node subscription backpressure',
    states: ['pending', 'released', 'closed'],
    ...matrix({
      version: [1, 2],
      action: ['finish', 'drain', 'close', 'error'],
      pressure: [true, false],
    }),
    async predicate({ version, action, pressure }, observe) {
      const runner = api.createRunner({
        schema,
        subscribeResolvers: {
          'Subscription.one': async function* () {
            try {
              pulls++;
              yield { one: 1 };
              pulls++;
              yield { one: 2 };
            } finally {
              closes++;
            }
          },
        },
      });
      const input = request(
        'GET',
        '/?query=subscription%7Bone%7D',
        {
          accept: 'text/event-stream',
          'graphql-require-preflight': '1',
        },
        version,
      );
      const output = response();
      let callback,
        pulls = 0,
        closes = 0;
      const frames = [];
      output.flushHeaders = () => {};
      output.write = (frame, written) => {
        frames.push(Buffer.from(frame).toString());
        if (frames.length === 1) callback = written;
        else written();
        return !pressure;
      };
      let settled = false;
      const pending = Promise.resolve(createNodeHandler(runner)(input, output)).then(() => {
        settled = true;
      });
      try {
        await turn();
        observe('pending', [pulls, frames.length, settled]);
        assert.deepEqual([pulls, frames.length, settled], [1, 1, false]);
        assert.equal(frames[0], 'event: next\ndata: {"data":{"one":1}}\n\n');
        if (action === 'close') {
          if (version === 2) input.stream.closed = true;
          output.destroy();
        } else if (action === 'error') callback(new Error('socket failed'));
        else if (action === 'drain' && pressure) output.emit('drain');
        else callback();
        await turn();
        observe('released', [pulls, frames.length, settled]);
        assert.ok(settled);
        await pending;
        if (action === 'close' || action === 'error') {
          assert.deepEqual([pulls, frames.length, output.destroyed], [1, 1, true]);
          assert.ok(!output.writableEnded);
        } else {
          assert.equal(pulls, 2);
          assert.deepEqual(frames.slice(1), [
            'event: next\ndata: {"data":{"one":2}}\n\n',
            'event: complete\ndata:\n\n',
          ]);
          assert.ok(output.writableEnded);
        }
        observe('closed', closes);
        assert.equal(closes, 1);
        assert.equal(output.listenerCount('drain'), 0);
        assert.equal(output.listenerCount('close'), 0);
      } finally {
        if (!settled) {
          output.destroy();
          callback?.();
        }
      }
    },
  });

  // @ref LLP 0016#decisions
  property({
    name: 'host extra node incomplete upload',
    states: ['body', 'detached'],
    ...matrix({ failure: ['close', 'error'], version: [1, 2], prefix: [0, 1, 5] }),
    async predicate({ failure, version, prefix }, observe) {
      const body = Buffer.from(JSON.stringify({ query: '{one}' }));
      const headers = { 'content-type': json, 'content-length': String(body.length) };
      const input = request(
        'POST',
        '/',
        headers,
        version,
        [body.subarray(0, prefix)],
        false,
        failure,
      );
      const output = response();
      let calls = 0;
      const runner = api.createRunner({ schema, plainResolvers: { 'Query.one': () => ++calls } });
      await createNodeHandler(runner)(input, output);
      observe('body', [output.status, calls]);
      assert.equal(output.status, 400);
      assert.equal(calls, 0);
      observe('detached', input.discarded);
      assert.ok(input.discarded);
      for (const name of ['data', 'end', 'error', 'close'])
        assert.equal(input.listenerCount(name), 0);
    },
  });

  property({
    name: 'host extra node pending disconnect',
    states: ['pending', 'settled', 'abort'],
    ...matrix({ version: [1, 2], phase: ['context', 'resolver'], batched: [true, false] }),
    async predicate({ version, phase, batched }, observe) {
      const operation = { query: '{ one }' };
      const body = Buffer.from(JSON.stringify(batched ? [operation, operation] : operation));
      const headers = { 'content-type': json, 'content-length': String(body.length) };
      const input = request('POST', '/', headers, version, [body]);
      const output = response();
      const signals = [];
      const gate = Promise.withResolvers();
      function suspend(signal) {
        signals.push(signal);
        return gate.promise;
      }
      const runner = api.createRunner({
        schema,
        batching: { maxOperations: 2, maxConcurrency: 2 },
        createContext: phase === 'context' ? ({ signal }) => suspend(signal) : undefined,
        resolvers: { 'Query.one': (_root, _args, _ctx, field) => suspend(field.signal) },
      });
      let settled = false;
      const pending = Promise.resolve(
        createNodeHandler(runner, { batching: true })(input, output),
      ).then(() => {
        settled = true;
      });
      try {
        await turn();
        // @ref LLP 0016#http-batching
        if (batched) await turn();
        observe('pending', [signals.length, settled]);
        assert.equal(signals.length, batched ? 2 : 1);
        assert.ok(signals.every(signal => !signal.aborted));
        assert.ok(!settled);
        if (version === 2) input.stream.closed = true;
        output.destroy();
        await turn();
        observe('settled', settled);
        assert.ok(settled);
        await pending;
        observe(
          'abort',
          signals.map(signal => signal.aborted),
        );
        assert.ok(signals.every(signal => signal.aborted));
        assert.ok(!output.headersSent);
        assert.equal(output.listenerCount('close'), 0);
      } finally {
        if (!output.destroyed) output.destroy();
        gate.resolve(1);
      }
    },
  });
}
