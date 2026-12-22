// @ref LLP 0018#adapter
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import fc from 'fast-check';
import { createFetchHandler } from '@gqqql/runtime/fetch';
import { createNodeHandler } from '@gqqql/runtime/node';
import { matrix } from '../harness/property.mjs';

const url = 'https://example.invalid/graphql';
const modern = 'application/graphql-response+json';
const json = 'application/json';

export function post(body, accept = modern, signal) {
  return new Request(url, {
    method: 'POST',
    headers: { 'Content-Type': json, Accept: accept },
    body: JSON.stringify(body),
    signal,
  });
}

export function fetchProperties({ api, schema, property }) {
  const uploads = matrix({
    mode: ['json', 'charset', 'encoding', 'invalid utf8', 'ignored'],
    length: ['absent', 'short', 'exact', 'over'],
    margin: [-13, -1, 0, 1],
  });
  property({
    name: 'runtime Fetch byte cutoff',
    states: ['declared', 'cancel', 'drain', 'reply', 'headers'],
    arbitrary: fc.tuple(uploads.arbitrary, fc.nat(32), fc.integer({ min: 1, max: 12 })),
    examples: uploads.examples.map(row => [row, 0, 1]),
    async predicate([{ mode, length, margin }, spaces, stride], observe) {
      const text = JSON.stringify({ query: '{one} # λ' }) + ' '.repeat(spaces);
      const bytes = new TextEncoder().encode(text);
      if (mode === 'invalid utf8') bytes[bytes.indexOf(0xce)] = 0xff;
      const maxBodyBytes = bytes.length + margin;
      const headers = {
        Accept: modern,
        'Content-Type': mode === 'charset' ? json + '; charset=utf-16' : json + '; charset="UTF-8"',
      };
      if (mode === 'encoding') headers['Content-Encoding'] = 'gzip';
      const sizes = { short: 1, exact: bytes.length, over: maxBodyBytes + 1 };
      if (length !== 'absent') headers['Content-Length'] = String(sizes[length]);
      let offset = 0,
        pulls = 0,
        cancels = 0,
        calls = 0;
      const body = new ReadableStream(
        {
          pull(controller) {
            pulls++;
            if (offset === bytes.length) return controller.close();
            const chunk = bytes.subarray(offset, offset + stride);
            offset += chunk.length;
            controller.enqueue(chunk);
          },
          cancel() {
            cancels++;
          },
        },
        { highWaterMark: 0 },
      );
      const request = new Request(url, {
        method: mode === 'ignored' ? 'PUT' : 'POST',
        headers,
        body,
        duplex: 'half',
      });
      const runner = api.createRunner({ schema, plainResolvers: { 'Query.one': () => ++calls } });
      const response = await createFetchHandler(runner, { http: { maxBodyBytes } })(request);
      const declared = sizes[length] > maxBodyBytes;
      const cutoff = !declared && margin < 0;
      observe(declared ? 'declared' : cutoff ? 'cancel' : 'drain', { pulls, offset, cancels });
      assert.equal(
        pulls,
        declared
          ? 0
          : cutoff
            ? Math.floor(maxBodyBytes / stride) + 1
            : Math.ceil(bytes.length / stride) + 1,
      );
      assert.equal(cancels, Number(cutoff));
      assert.equal(body.locked, false);
      const expected = {
        json: 200,
        charset: 415,
        encoding: 415,
        'invalid utf8': 400,
        ignored: 405,
      };
      const status = declared || cutoff ? 413 : expected[mode];
      observe('reply', { status: response.status, calls });
      assert.equal(response.status, status);
      assert.equal(calls, Number(status === 200));
      if (status !== 200) {
        await response.text();
        return;
      }
      const fields = ['content-type', 'cache-control', 'vary'].map(key =>
        response.headers.get(key),
      );
      observe('headers', fields);
      assert.deepEqual(fields, [modern + '; charset=utf-8', 'no-store', 'Accept']);
      assert.deepEqual(await response.json(), { data: { one: 1 } });
    },
  });

  // @ref LLP 0016#http-batching
  const batches = matrix({
    fault: [
      'valid',
      'nested',
      'query',
      'variables',
      'extensions',
      'operationName',
      'size',
      'media',
    ],
    slot: ['last', 'first'],
  });
  property({
    name: 'runtime Fetch admission before writes',
    states: ['dispatch', 'response', 'members'],
    arbitrary: fc.tuple(batches.arbitrary, fc.integer({ min: 2, max: 8 })),
    examples: batches.examples.map(row => [row, 2]),
    async predicate([{ fault, slot }, width], observe) {
      const member = { query: 'mutation Write { one }' };
      const body = Array(width).fill(member);
      const index = slot === 'first' ? 0 : width - 1;
      if (fault === 'nested') body[index] = [member];
      if (['query', 'variables', 'extensions', 'operationName'].includes(fault))
        body[index] = { ...member, [fault]: [] };
      const starts = [];
      const writes = [];
      const runner = api.createRunner({
        schema,
        batching: { maxOperations: fault === 'size' ? width - 1 : width },
        onPhase(phase, _, __, batchIndex) {
          if (phase === 'parse') starts.push(batchIndex);
        },
        createContext: ({ batchIndex }) => batchIndex,
        plainResolvers: { 'Mutation.one': (_, __, index) => writes.push(index) },
      });
      const handler = createFetchHandler(runner, { batching: true });
      const response = await handler(post(body, fault === 'media' ? modern : json));
      const indices = fault === 'valid' ? body.map((_, i) => i) : [];
      observe('dispatch', { starts, writes });
      assert.deepEqual(starts, indices);
      assert.deepEqual(writes, indices);
      observe('response', response.status);
      assert.equal(response.status, fault === 'valid' ? 200 : fault === 'media' ? 406 : 400);
      if (fault !== 'valid') {
        await response.text();
        return;
      }
      const rows = await response.json();
      observe('members', rows);
      assert.equal(response.headers.get('Content-Type'), json + '; charset=utf-8');
      assert.deepEqual(
        rows,
        indices.map(i => ({ data: { one: i + 1 } })),
      );
    },
  });

  // @ref LLP 0018#adapter
  property({
    name: 'runtime GET request target hash ordering',
    states: ['accepted', 'hashBeforeQuery', 'hashAtZero'],
    ...matrix({
      target: [
        '/graphql?query=%7Bone%7D#frag',
        '/graphql#frag?query=%7Bone%7D',
        '#frag?query=%7Bone%7D',
      ],
    }),
    draws: 0,
    async predicate({ target }, observe) {
      const runner = api.createRunner({ schema, root: { one: 1 } });
      const nodeHandler = createNodeHandler(runner);
      let status = 0;
      let body = '';
      await new Promise((resolve, reject) => {
        const req = Object.assign(Readable.from([]), {
          method: 'GET',
          url: target,
          headers: {
            accept: modern,
            host: 'example.invalid',
            'graphql-require-preflight': '1',
          },
        });
        const res = {
          statusCode: 200,
          headersSent: false,
          setHeader() {},
          writeHead(code) {
            status = code;
            res.statusCode = code;
            res.headersSent = true;
            return res;
          },
          write(chunk) {
            body += Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk);
            return true;
          },
          end(chunk) {
            if (chunk) body += Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk);
            if (!status) status = res.statusCode;
            resolve();
          },
          on() {},
          once() {},
          off() {},
          removeListener() {},
        };
        Promise.resolve(nodeHandler(req, res)).catch(reject);
      });
      if (target.startsWith('/graphql?')) {
        assert.equal(status, 200);
        assert.deepEqual(JSON.parse(body), { data: { one: 1 } });
        observe('accepted', status);
      } else {
        assert.equal(status, target.startsWith('#') ? 400 : 422);
        observe(target.startsWith('#') ? 'hashAtZero' : 'hashBeforeQuery', status);
      }
    },
  });
}
