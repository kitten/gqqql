// @ref LLP 0018#execution-and-delivery
import assert from 'node:assert/strict';
import { setImmediate as turn } from 'node:timers/promises';
import fc from 'fast-check';
import { createGraphQL, markSafeError, responseErrorCause } from '@gqqql/runtime';
import { createFetchHandler } from '@gqqql/runtime/fetch';
import { matrix } from '../harness/property.mjs';
import { deferredPromise } from '../helpers/deferred';
import { post } from './runtime-fetch.mjs';

const internal = {
  message: 'Internal server error.',
  extensions: { code: 'INTERNAL_SERVER_ERROR' },
};
const safe = { message: 'Retry', extensions: { code: 'RETRY' } };
const sse = 'text/event-stream';

export function deliveryProperties({ api, schema, property }) {
  // @ref LLP 0016#decoded-operations
  const modes = ['original', 'replace', 'marked'];
  property({
    name: 'runtime formatted error ownership',
    states: ['formatter', 'output', 'causes'],
    arbitrary: fc.record({
      mode: fc.constantFrom(...modes),
      width: fc.integer({ min: 2, max: 18 }),
    }),
    axes: ({ mode, width }) => ({
      mode,
      band: width <= 4 ? 'small' : width <= 10 ? 'mid' : 'wide',
    }),
    examples: matrix({ mode: modes, width: [2, 16] }).examples,
    async predicate({ mode, width }, observe) {
      const causes = Array.from({ length: width }, (_, i) =>
        i % 2
          ? new Error('private ' + i)
          : markSafeError(new Error('public ' + i), { code: 'APPROVED' }),
      );
      const replacement = Object.freeze({ message: 'Retry', extensions: { private: true } });
      if (mode === 'marked') markSafeError(replacement, safe.extensions);
      const seen = [];
      const runner = api.createRunner({
        schema,
        root: { list: causes },
        plainResolvers: {
          'Item.value': row => {
            throw row;
          },
        },
        formatError(error, info) {
          const { errorIndex, errors, cause } = info;
          seen.push([
            errorIndex,
            errors.length,
            errors[errorIndex] === error,
            cause === causes[errorIndex],
            responseErrorCause(error) === cause,
          ]);
          return mode === 'original' ? error : replacement;
        },
      });
      const { result } = await runner.run({ query: '{ list { n: value } }' });
      observe('formatter', seen);
      assert.deepEqual(
        seen,
        causes.map((_, i) => [i, width, true, true, true]),
      );
      const expected = causes.map((_, i) => {
        const visible =
          mode === 'original' && i % 2 === 0
            ? { message: 'public ' + i, extensions: { code: 'APPROVED' } }
            : mode === 'marked'
              ? safe
              : internal;
        return { ...visible, path: ['list', i, 'n'] };
      });
      observe('output', result.errors);
      assert.deepEqual(JSON.parse(JSON.stringify(result)), {
        data: { list: causes.map(() => ({ n: null })) },
        errors: expected,
      });
      const retained = result.errors.map((error, i) => responseErrorCause(error) === causes[i]);
      observe('causes', retained);
      assert.deepEqual(
        retained,
        causes.map(() => true),
      );
    },
  });

  // @ref LLP 0010#scope
  // @ref LLP 0016#decoded-operations
  const incremental = createGraphQL({ features: { incrementalDelivery: true } });
  const streamSchema = incremental.schemaFromSDL(
    'type Query { rows: [Row] required: [Row!] } type Row { value: Int! }',
  );
  const formats = matrix({ required: [false, true], mode: ['original', 'clone', 'marked'] });
  property({
    name: 'runtime streamed error placement',
    states: ['initial', 'formatter', 'patch', 'completion'],
    arbitrary: fc.tuple(formats.arbitrary, fc.nat(6)),
    axes: ([{ required, mode }, start]) => ({
      required,
      mode,
      start: start === 0 ? '0' : start <= 2 ? 'small' : 'late',
    }),
    examples: formats.examples.flatMap(row => [
      [row, 0],
      [row, 1],
    ]),
    async predicate([{ required, mode }, start], observe) {
      const field = required ? 'required' : 'rows';
      const query =
        'query Read { items: ' + field + ' @stream(initialCount: ' + start + ') { value } }';
      const prefix = Array.from({ length: start }, (_, value) => ({ value }));
      const cause = markSafeError(new Error('Retry'), safe.extensions);
      const formatted = [];
      const selected = [];
      const runner = incremental.createRunner({
        schema: streamSchema,
        root: { [field]: [...prefix, { fail: true }] },
        plainResolvers: {
          'Row.value': row => {
            if (row.fail) throw cause;
            return row.value;
          },
        },
        onOperation({ name }) {
          selected.push(name);
        },
        formatResult({ result }) {
          const error = result.errors?.[0];
          formatted.push([
            Object.hasOwn(result, 'data'),
            error ? responseErrorCause(error) === cause : null,
          ]);
          if (!error) return result;
          const clone = { ...error, message: 'private copy' };
          const next =
            mode === 'original'
              ? error
              : mode === 'clone'
                ? clone
                : markSafeError({ ...clone, message: 'Retry' }, safe.extensions);
          return { errors: [next], extensions: { slot: start } };
        },
      });
      const response = await createFetchHandler(runner)(post({ query }, sse));
      const text = await response.text();
      observe('initial', response.status);
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('content-type'), sse + '; charset=utf-8');
      const frames = text
        .trim()
        .split('\n\n')
        .map(event => {
          assert.ok(event.startsWith('data: '));
          return JSON.parse(event.slice(6));
        });
      const [first, ...later] = frames;
      const id = first.pending?.[0]?.id;
      assert.equal(typeof id, 'string');
      assert.deepEqual(first, {
        data: { items: prefix },
        pending: [{ id, path: ['items'] }],
        hasNext: true,
      });
      assert.deepEqual(selected, ['Read']);
      observe('formatter', formatted);
      assert.deepEqual(formatted, [
        [true, null],
        [false, true],
      ]);
      const errors = [{ ...(mode === 'clone' ? internal : safe), path: ['items', start, 'value'] }];
      const patches = later.flatMap(frame => frame.incremental ?? []);
      observe('patch', patches);
      assert.deepEqual(
        patches,
        required
          ? []
          : [{ id, subPath: [start], items: [null], errors, extensions: { slot: start } }],
      );
      const completed = later.flatMap(frame => frame.completed ?? []);
      observe('completion', completed);
      assert.deepEqual(completed, [required ? { id, errors } : { id }]);
      assert.deepEqual(
        frames.map(frame => frame.hasNext),
        frames.map((_, i) => i < frames.length - 1),
      );
    },
  });

  // @ref LLP 0016#scope
  const ownership = matrix({ owner: ['reader', 'request'], cleanup: ['return', 'reject'] });
  property({
    name: 'runtime Fetch stream ownership',
    states: ['delivery', 'blocked', 'closed', 'late'],
    arbitrary: fc.tuple(ownership.arbitrary, fc.integer({ min: 1, max: 4 })),
    axes: ([{ owner, cleanup }, count]) => ({ owner, cleanup, count }),
    examples: ownership.examples.map(row => [row, 1]),
    async predicate([{ owner, cleanup }, count], observe) {
      const controller = new AbortController();
      const request = post({ query: 'subscription Watch { one }' }, sse, controller.signal);
      const gate = deferredPromise();
      const closes = [];
      const events = [];
      let pulls = 0;
      const runner = api.createRunner({
        schema,
        onOperation({ name }) {
          events.push(name);
        },
        formatResult({ result }, host) {
          events.push(host.signal === request.signal);
          return result;
        },
        subscribeResolvers: {
          'Subscription.one': (_, __, ___, { signal }) => ({
            [Symbol.asyncIterator]() {
              return this;
            },
            async next() {
              if (++pulls > count) return gate.promise;
              return { value: { one: pulls }, done: false };
            },
            async return() {
              closes.push(signal.aborted);
              if (cleanup === 'reject') throw new Error('private cleanup');
              return { done: true };
            },
          }),
        },
      });
      const response = await createFetchHandler(runner)(request);
      assert.equal(response.status, 200);
      assert.ok(response.body);
      const reader = response.body.getReader();
      try {
        const decoder = new TextDecoder();
        for (let i = 1; i <= count; i++) {
          const chunk = await reader.read();
          const frame = decoder.decode(chunk.value);
          observe('delivery', frame);
          assert.equal(chunk.done, false);
          assert.equal(frame, 'event: next\ndata: {"data":{"one":' + i + '}}\n\n');
          assert.equal(pulls, i);
        }
        const pending = reader.read().catch(error => ({ error }));
        await turn();
        observe('blocked', pulls);
        assert.equal(pulls, count + 1);
        assert.equal(await Promise.race([pending, null]), null);
        const cancel = owner === 'reader' ? reader.cancel() : controller.abort();
        const done = Promise.all([cancel, pending]).catch(error => ({ error }));
        await turn();
        observe('closed', { closes: closes.slice(), aborted: request.signal.aborted });
        assert.deepEqual(await Promise.race([done, null]), [
          undefined,
          { done: true, value: undefined },
        ]);
        assert.equal(request.signal.aborted, owner === 'request');
        assert.deepEqual(closes, [true]);
        gate.resolve({ value: { one: 999 }, done: false });
        controller.abort();
        await turn();
        observe('late', { events, pulls, closes });
        assert.deepEqual(events, ['Watch', ...Array(count).fill(true)]);
        assert.equal(pulls, count + 1);
        assert.deepEqual(closes, [true]);
        assert.equal((await reader.read()).done, true);
      } finally {
        gate.resolve({ done: true });
        controller.abort();
        reader.releaseLock();
      }
    },
  });
}
