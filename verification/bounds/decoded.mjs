// @ref LLP 0004#typescript-inputs
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { createFetchHandler } from '@gqqql/runtime/fetch';
import { matrix } from '../harness/property.mjs';
import { queryText, target } from './fixtures.mjs';

const endpoint = 'https://example.invalid';
const defaultHeader = 'GraphQL-Require-Preflight';

function requestRunner(api, schema, options) {
  const events = [];
  function resolve() {
    events.push('resolve');
    return 1;
  }
  const runner = api.createRunner({
    schema,
    ...options,
    onOperation({ name, kind, documentId, batchIndex }) {
      events.push([kind, name, documentId, batchIndex]);
    },
    plainResolvers: { 'Query.one': resolve, 'Mutation.one': resolve },
  });
  return { runner, events };
}

async function fetchRequest(api, schema, invoke, request) {
  const { runner, events } = requestRunner(api, schema, { batching: { maxOperations: 2 } });
  const handler = invoke(createFetchHandler, runner);
  const response = await handler(request);
  return { response, events };
}

function assertError(result) {
  assert.ok(Array.isArray(result?.errors) && result.errors.length);
  assert.equal(typeof result.errors[0]?.message, 'string');
  assert.equal(result.data, undefined);
}

// @ref LLP 0016#decoded-operations
export function decodedProperties({ api, schema, inputs, property }) {
  // @ref LLP 0016#operation-observation
  property({
    name: 'decoded operation body',
    inputs: inputs.body,
    axes: ({ args: [body] }) => ({
      kind: typeof body.documentId === 'string' ? 'trusted' : body.query.split(' ', 1)[0],
      hasQuery: Object.hasOwn(body, 'query'),
      op: body.operationName ?? 'none',
      skip: typeof body.variables?.skip,
    }),
    states: [
      'query',
      'mutation',
      'subscription',
      'registered',
      'invalid',
      'unknown operation',
      'invalid variable',
      'events',
    ],
    async predicate(_, observe, invoke, [body]) {
      const trusted = typeof body.documentId === 'string';
      const kind = trusted ? 'query' : body.query.split(' ', 1)[0];
      const { runner, events } = requestRunner(api, schema, {
        trustedDocuments: trusted ? new Map([['registered', queryText]]) : undefined,
      });
      const { phase, result } = await invoke(runner.run);
      observe('events', events);
      if (trusted && Object.hasOwn(body, 'query')) {
        observe('invalid', phase);
        assert.deepEqual(events, []);
        assert.equal(phase, 'request');
        return assertError(result);
      }
      if (body.operationName === 'Other' || kind === 'subscription') {
        observe(body.operationName === 'Other' ? 'unknown operation' : kind, phase);
        assert.deepEqual(events, []);
        assert.equal(phase, 'operation');
        return assertError(result);
      }

      const skip = body.variables?.skip;
      const expected = [[kind, 'Q', body.documentId, undefined]];
      if (typeof skip === 'string') {
        observe('invalid variable', phase);
        assert.deepEqual(events, expected);
        assert.equal(phase, 'input');
        return assertError(result);
      }
      observe(trusted ? 'registered' : kind, phase);
      if (!skip) expected.push('resolve');
      assert.deepEqual(events, expected);
      assert.equal(phase, 'execution');
      assert.equal(result.errors, undefined);
      assert.deepEqual({ ...result.data }, skip ? {} : { one: 1 });
    },
  });

  // @ref LLP 0018#execution-and-delivery
  property({
    name: 'nested runner options',
    inputs: inputs.policy,
    states: ['accepted', 'rejected', 'batch', 'masked', 'unmasked'],
    async predicate(_, observe, invoke, [settings]) {
      if (settings.security?.introspection?.mode === 'manifest') {
        observe('rejected', 'manifest');
        assert.throws(() => invoke(api.createRunner), TypeError);
        return;
      }
      const runner = invoke(api.createRunner);
      observe('accepted', true);
      const query = { query: '{one}' };
      const batch = Boolean(settings.batching);
      const result = await runner.run(batch ? [query] : query);
      if (batch) {
        observe('batch', result?.length);
        assert.ok(Array.isArray(result) && result.length === 1);
      }
      const outcome = batch ? result[0] : result;
      assert.equal(outcome.phase, 'execution');
      if (settings.plainResolvers) {
        const masked = settings.security?.maskErrors !== false;
        observe(masked ? 'masked' : 'unmasked', true);
        assert.equal(
          outcome.result.errors?.[0]?.message,
          masked ? 'Internal server error.' : 'resolver detail',
        );
      } else assert.equal(outcome.result.errors, undefined);
      assert.equal(outcome.result.data.one, null);
    },
  });

  // @ref LLP 0016#http-batching
  property({
    name: 'Fetch binding options',
    inputs: inputs.http,
    states: ['single', 'batch', 'oversized', 'disabled', 'events'],
    examples: [false, true],
    arbitrary: fc.boolean(),
    axes: ({ args: [settings], sample: batch }) => ({
      batch,
      bodyLimit: settings?.http?.maxBodyBytes ?? 'default',
      batching: Boolean(settings?.batching),
      hasHttp: Boolean(settings?.http),
    }),
    async predicate(batch, observe, invoke, [settings]) {
      const query = { query: '{one}' };
      const body = JSON.stringify(batch ? [query, query] : query);
      const request = new Request(endpoint + '/graphql', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
      });
      const { response, events } = await fetchRequest(api, schema, invoke, request);
      const oversized = Buffer.byteLength(body) > (settings?.http?.maxBodyBytes ?? Infinity);
      const disabled = batch && !settings?.batching;
      observe('events', events);
      assert.deepEqual(events, oversized || disabled ? [] : queryEvents(batch));
      if (oversized) {
        observe('oversized', response.status);
        assert.equal(response.status, 413);
        await response.text();
      } else if (disabled) {
        observe('disabled', response.status);
        assert.equal(response.status, 422);
        assertError(await response.json());
      } else {
        observe(batch ? 'batch' : 'single', response.status);
        assert.equal(response.status, 200);
        const expected = { data: { one: 1 } };
        assert.deepEqual(await response.json(), batch ? [expected, expected] : expected);
      }
    },
  });

  // @ref LLP 0016#scope
  property({
    name: 'Fetch request target and preflight',
    inputs: inputs.http,
    states: ['target', 'preflight', 'accepted', 'events'],
    ...matrix({ method: ['GET', 'HEAD'], header: [null, defaultHeader, 'X-Preflight'] }),
    axes: ({ args: [settings], sample: { method, header } }) => ({
      method,
      header: header ?? 'none',
      target: settings?.http?.maxRequestTargetBytes ?? 'default',
      preflight: settings?.http?.preflightHeader ?? 'default',
    }),
    async predicate({ method, header }, observe, invoke, [settings]) {
      const request = new Request(endpoint + target, {
        method,
        headers: header ? { [header]: '1' } : {},
      });
      const { response, events } = await fetchRequest(api, schema, invoke, request);
      const { maxRequestTargetBytes, preflightHeader = defaultHeader } = settings?.http ?? {};
      const oversized = Buffer.byteLength(target) > (maxRequestTargetBytes ?? Infinity);
      const accepted = !oversized && header === preflightHeader;
      observe('events', events);
      assert.deepEqual(events, accepted ? queryEvents(false) : []);
      observe(oversized ? 'target' : accepted ? 'accepted' : 'preflight', response.status);
      assert.equal(response.status, oversized ? 414 : accepted ? 200 : 400);
      if (method === 'HEAD') assert.equal(response.body, null);
      else if (accepted) assert.deepEqual(await response.json(), { data: { one: 1 } });
      else if (!oversized) assert.ok((await response.text()).includes(preflightHeader));
      else await response.text();
    },
  });
}

function queryEvents(batch) {
  const indices = batch ? [0, 1] : [undefined];
  return indices.flatMap(index => [['query', null, undefined, index], 'resolve']);
}
