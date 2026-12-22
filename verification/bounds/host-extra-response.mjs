// @ref LLP 0016#scope
import assert from 'node:assert/strict';
import fc from 'fast-check';
import {
  encodeIncrementalEventStream,
  encodeMultipart,
  encodeSubscriptionEventStream,
  httpStatus,
  mediaType,
  negotiateMediaType,
  serialize,
} from '@gqqql/runtime/response';
import { matrix } from '../harness/property.mjs';

const modern = 'application/graphql-response+json';
const json = 'application/json';
const offers = [
  { mediaType: 'text/event-stream', explicit: true },
  { mediaType: 'text/plain', parameters: { title: 'a";,b', charset: 'utf-8' } },
  { mediaType: 'image/png' },
];

const choices = [
  [undefined, 'text/plain'],
  ['*/*', 'text/plain'],
  ['text/*', 'text/plain'],
  ['image/*', 'image/png'],
  [' IMAGE/* ', 'image/png'],
  ['text/event-stream', 'text/event-stream'],
  ['*/png', null],
  ['', null],
  ['broken/extra/name', null],
  ['text/plain;q=0, */*', 'image/png'],
  ['text/plain;charset=UTF-8;title="a\\";,b";q=0, text/plain, image/*', 'image/png'],
  ['text/plain;title="a\\";,b";charset=ascii, image/*', 'image/png'],
  ['text/plain;charset=ascii;title="a\\";,b";charset=utf-8', 'text/plain'],
  ['text/plain;unknown=yes, image/png;charset=utf-8', null],
  ['text/plain;q=0.0001, image/png;q=1.001', null],
  ['text/plain;unused, */*', 'text/plain'],
  ['image/png;q=0.1, text/plain;q=0.1', 'image/png'],
];

export function responseProperties({ property }) {
  property({
    name: 'host extra media range precedence',
    states: ['offers', 'weighted', 'ties'],
    examples: choices.map((pair, i) => ({ pair, q: i, r: i, reverse: false })),
    arbitrary: fc.record({
      pair: fc.constantFrom(...choices),
      q: fc.nat(1000),
      r: fc.nat(1000),
      reverse: fc.boolean(),
    }),
    predicate({ pair: [accept, expected], q, r, reverse }, observe) {
      const choice = negotiateMediaType(accept, offers);
      observe('offers', choice);
      assert.equal(choice, expected);
      if (accept !== undefined)
        assert.equal(negotiateMediaType(' ' + accept + ' ,', offers), expected);
      const a = reverse ? json : modern;
      const b = reverse ? modern : json;
      const header =
        a.toUpperCase() + '; q=' + q / 1000 + ', ' + b + ';charset="UTF-8";q=' + r / 1000;
      const winner = mediaType(header);
      observe(q === r ? 'ties' : 'weighted', winner);
      assert.equal(winner, q + r === 0 ? null : q >= r ? a : b);
      assert.equal(mediaType(a + ';q=0, application/*'), b);
    },
  });

  property({
    name: 'host extra response status',
    states: ['status', 'wire'],
    ...matrix({ data: ['missing', 'null', 'object'], errors: [0, 1, 2], request: [400, 422] }),
    predicate({ data, errors, request }, observe) {
      const result = Object.create({ data: { inherited: true } });
      if (data !== 'missing') result.data = data === 'object' ? { id: 7 } : null;
      if (errors) result.errors = Array.from({ length: errors }, () => ({ message: 'invalid' }));
      observe('status', httpStatus(result, request));
      assert.equal(httpStatus(result, request), data === 'missing' ? request : errors ? 294 : 200);
      const wire = serialize(result);
      observe('wire', wire);
      assert.deepEqual(JSON.parse(wire), { ...result });
    },
  });

  const formats = ['multipart', 'incremental', 'subscription'];
  property({
    name: 'host extra queued frame bytes',
    states: ['queued', 'cancel', 'closed'],
    examples: matrix({ format: formats, count: [0, 1, 4], cancel: [true, false] }).examples.map(
      row => ({ ...row, truncated: row.count === 1, text: 'é⛵\n', boundary: 'part-1' }),
    ),
    arbitrary: fc.record({
      format: fc.constantFrom(...formats),
      count: fc.nat(7),
      cancel: fc.boolean(),
      truncated: fc.boolean(),
      text: fc.string({ maxLength: 14 }),
      boundary: fc.constantFrom('-', 'abc def', 'a'.repeat(70)),
    }),
    async predicate({ format, count, cancel, truncated, text, boundary }, observe) {
      const rows = Array.from({ length: count }, (_, id) => ({
        data: { id, text },
        ...(format === 'subscription' ? {} : { hasNext: truncated || id + 1 < count }),
      }));
      let pulls = 0,
        closes = 0;
      const source = {
        [Symbol.asyncIterator]() {
          return this;
        },
        async next() {
          const value = rows[pulls++];
          return value ? { done: false, value } : { done: true };
        },
        async return() {
          closes++;
          return { done: true };
        },
      };
      const stream =
        format === 'multipart'
          ? encodeMultipart(source, boundary)
          : format === 'incremental'
            ? encodeIncrementalEventStream(source)
            : encodeSubscriptionEventStream(source);
      const reads = Array.from({ length: count + 3 }, () => stream.next());
      if (cancel) await stream.return();
      const results = await Promise.all(reads);
      const frames = results.filter(r => !r.done).map(r => Buffer.from(r.value).toString());
      const expected = rows.map(row => {
        const body = JSON.stringify(row);
        if (format === 'subscription') return 'event: next\ndata: ' + body + '\n\n';
        if (format === 'incremental') return 'data: ' + body + '\n\n';
        return (
          '--' +
          boundary +
          '\r\nContent-Type: application/json; charset=utf-8\r\n\r\n' +
          body +
          '\r\n'
        );
      });
      if (format === 'subscription') expected.push('event: complete\ndata:\n\n');
      if (format === 'multipart' && count) expected.push('--' + boundary + '--\r\n');
      observe(cancel ? 'cancel' : 'queued', [pulls, frames.length]);
      assert.equal(frames.join(''), cancel ? '' : expected.join(''));
      assert.deepEqual(
        results.map(r => r.done),
        results.map((_, i) => i >= frames.length),
      );
      await stream.return();
      const early = format === 'multipart' && count > 0 && !truncated;
      observe('closed', closes);
      assert.equal(closes, Number(cancel || early));
      assert.equal(pulls, cancel ? 0 : count + Number(!early));
      assert.ok((await stream.next()).done);
    },
  });

  property({
    name: 'host extra multipart boundary rejection',
    states: ['rejected', 'cleanup'],
    ...matrix({ boundary: ['', 'x'.repeat(71), 'a ', 'a\r\nb', '😀', ';'] }),
    async predicate({ boundary }, observe) {
      let pulls = 0,
        closes = 0;
      const stream = encodeMultipart(
        {
          [Symbol.asyncIterator]() {
            return this;
          },
          async next() {
            pulls++;
            return { done: true };
          },
          async return() {
            closes++;
            return { done: true };
          },
        },
        boundary,
      );
      const first = stream.next();
      const later = stream.next();
      await assert.rejects(first, TypeError);
      observe('rejected', pulls);
      assert.equal(pulls, 0);
      assert.ok((await later).done);
      await stream.return();
      observe('cleanup', closes);
      assert.equal(closes, 1);
    },
  });

  property({
    name: 'host extra queued source failures',
    states: ['source', 'closed', 'remaining'],
    ...matrix({
      format: ['multipart', 'incremental'],
      mode: ['read', 'encode', 'cancel', 'late rejection'],
    }),
    async predicate({ format, mode }, observe) {
      let reads = 0,
        closes = 0;
      const error = new Error('source failure');
      const blocked = Promise.withResolvers();
      const source = {
        [Symbol.asyncIterator]() {
          return this;
        },
        async next() {
          reads++;
          if (mode === 'read') throw error;
          if (mode === 'cancel' || mode === 'late rejection') return blocked.promise;
          return {
            done: false,
            value: {
              toJSON() {
                throw error;
              },
            },
          };
        },
        async return() {
          closes++;
          return { done: true };
        },
      };
      const frames =
        format === 'multipart' ? encodeMultipart(source) : encodeIncrementalEventStream(source);
      const first = frames.next();
      const queued = frames.next();
      try {
        await Promise.resolve();
        observe('source', reads);
        assert.equal(reads, 1);
        if (mode === 'cancel' || mode === 'late rejection') {
          await frames.return();
          if (mode === 'late rejection') blocked.reject(error);
          assert.ok((await first).done);
        } else await assert.rejects(first, reason => reason === error);
        observe('closed', closes);
        assert.equal(closes, 1);
        observe('remaining', reads);
        assert.ok((await queued).done);
        assert.ok((await frames.next()).done);
        assert.equal(reads, 1);
      } finally {
        blocked.resolve({ done: true });
      }
    },
  });
}
