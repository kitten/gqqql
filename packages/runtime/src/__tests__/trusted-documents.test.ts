import { deferredPromise } from '../../../../verification/helpers/deferred';
import { createFetchHandler } from '@gqqql/runtime/fetch';
import { buildTestSchema } from '../../../../verification/helpers/schema';
import { parse } from '@gqqql/query-parser';
import { withIncrementalDirectives } from '@gqqql/schema/internal';
import { expect, test, vi } from 'vitest';
import { BatchRequestError, createRunner, type Runner } from '../runner';

const schema = buildTestSchema(`
  type Query { greeting: String echo(text: String!): String }
  type Mutation { write: String }
  type Subscription { greeting: String }
`);
const endpoint = 'https://example.test/graphql';

function post(body: object, accept = 'application/graphql-response+json') {
  return new Request(endpoint, {
    method: 'POST',
    body: JSON.stringify(body),
    headers: { accept, 'content-type': 'application/json' },
  });
}

async function result(run: Runner, body: object) {
  const response = await createFetchHandler(run)(post(body));
  return [response.status, await response.json()];
}

test('a trusted runner takes an immutable snapshot and reuses admitted source and skips request validation', async () => {
  const sources = new Map([
    ['read', 'query Echo($text: String!) { echo(text: $text) } query Greeting { greeting }'],
  ]);
  const phases = new Set<string>();
  const onOperation = vi.fn();
  const runner = createRunner({
    schema,
    trustedDocuments: sources,
    onOperation,
    onPhase: phase => phases.add(phase),
    root: { greeting: 'Hello', echo: ({ text }: { text: string }) => text },
  });
  expect(onOperation).not.toHaveBeenCalled();
  sources.set('read', '{ greeting }');
  sources.set('new', '{ greeting }');
  expect(
    await result(runner, { documentId: 'read', operationName: 'Echo', variables: { text: 'Hi' } }),
  ).toEqual([200, { data: { echo: 'Hi' } }]);
  expect(await result(runner, { documentId: 'read', operationName: 'Greeting' })).toEqual([
    200,
    { data: { greeting: 'Hello' } },
  ]);
  expect(await result(runner, { documentId: 'new' })).toEqual([
    422,
    { errors: [{ message: 'Unknown documentId.' }] },
  ]);
  expect(phases).toEqual(new Set(['parse', 'plan', 'execute', 'serialize']));
  expect(onOperation.mock.calls).toEqual([
    [{ name: 'Echo', kind: 'query', documentId: 'read' }],
    [{ name: 'Greeting', kind: 'query', documentId: 'read' }],
  ]);
});

test('query text, missing identifiers, and unregistered identifiers never reach execution', async () => {
  const resolve = vi.fn(() => 'Hello');
  const context = vi.fn();
  const runner = createRunner({
    schema,
    trustedDocuments: new Map([['read', '{ greeting }']]),
    createContext: context,
    resolvers: { 'Query.greeting': resolve },
  });
  const runFetch = createFetchHandler(runner);
  for (const body of [
    { query: '{ greeting }' },
    { query: null, documentId: 'read' },
    { query: '', documentId: 'read' },
    { documentId: 'unknown' },
    { documentId: '__proto__' },
    { documentId: '' },
    { documentId: 1 },
    {},
  ]) {
    expect((await result(runner, body))[0]).toBe(422);
  }
  for (const search of [
    'query=&documentId=read',
    'documentId=read&documentId=read',
    'documentId=',
  ]) {
    expect(
      (
        await runFetch(
          new Request(endpoint + '?' + search, { headers: { 'GraphQL-Require-Preflight': '1' } }),
        )
      ).status,
    ).toBe(422);
  }
  expect(context).not.toHaveBeenCalled();
  expect(resolve).not.toHaveBeenCalled();
});

test('ordinary runners continue to require query text', async () => {
  const runner = createRunner({ schema, root: { greeting: 'Hello' } });
  expect(await result(runner, { documentId: 'read', query: '{ greeting }' })).toEqual([
    200,
    { data: { greeting: 'Hello' } },
  ]);
  expect((await result(runner, { documentId: 'read' }))[0]).toBe(422);
});

test('trusted HTTP requests share the runner FIFO and bypass the host parse cache', async () => {
  const source = '{ greeting }';
  const parseCache = new Map([['2:' + source, parse('{ __typename }')]]);
  const read = vi.spyOn(parseCache, 'get');
  const write = vi.spyOn(parseCache, 'set');
  const operations: unknown[] = [];
  const runner = createRunner({
    schema,
    root: { greeting: 'Hello' },
    trustedDocuments: new Map([['read', source]]),
    parseCache,
    formatResult(outcome) {
      operations.push(outcome.operation);
      return outcome.result;
    },
  });
  for (let i = 0; i < 2; i++) {
    expect(await result(runner, { documentId: 'read' })).toEqual([
      200,
      { data: { greeting: 'Hello' } },
    ]);
  }
  expect(operations[0]).toBeDefined();
  expect(operations[1]).toBe(operations[0]);
  expect(read).not.toHaveBeenCalled();
  expect(write).not.toHaveBeenCalled();
});

test('registration verifies the SHA-256 of exact UTF-8 source text before serving any entry', async () => {
  const source = '# é\r\n{ greeting }';
  const bytes = new Uint8Array(
    await crypto.subtle.digest('SHA-256', new TextEncoder().encode(source)),
  );
  const id = 'sha256:' + Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
  const root = { greeting: 'Hello' };
  const valid = createRunner({ schema, root, trustedDocuments: new Map([[id, source]]) });
  const invalid = createRunner({
    schema,
    root,
    trustedDocuments: new Map([
      [id, source + '\n'],
      ['other', '{ greeting }'],
    ]),
  });
  const invalidFetch = createFetchHandler(invalid);
  await expect(valid.ready).resolves.toBeUndefined();
  await expect(invalid.ready).rejects.toThrow(/SHA-256/);
  for (let i = 0; i < 2; i++) {
    expect(await result(valid, { documentId: id })).toEqual([200, { data: { greeting: 'Hello' } }]);
    const response = await invalidFetch(post({ documentId: 'other' }));
    expect(response.status).toBe(500);
    expect(await response.text()).toBe('Unable to produce a GraphQL response.');
    await expect(invalid.run({ documentId: 'other' })).rejects.toThrow(/SHA-256/);
  }
  expect(() =>
    createRunner({ schema, trustedDocuments: new Map([['sha256:bad', source]]) }),
  ).toThrow(/SHA-256/);
});

test('registration rejects invalid documents and revalidates against a replacement schema', async () => {
  const sources = new Map([['read', '{ greeting }']]);
  const runner = createRunner({ schema, root: { greeting: 'Hello' }, trustedDocuments: sources });
  const replacement = buildTestSchema('type Query { other: String }');
  expect(() => createRunner({ schema: replacement, trustedDocuments: sources })).toThrow(
    /Invalid trusted document/,
  );
  expect(() => createRunner({ schema, trustedDocuments: new Map([['malformed', '{']]) })).toThrow();
  expect(await result(runner, { documentId: 'read' })).toEqual([
    200,
    { data: { greeting: 'Hello' } },
  ]);
});

test('registration rejects the entire manifest when a later operation has no root', () => {
  const schema = buildTestSchema('type Query { greeting: String }');
  for (const kind of ['mutation', 'subscription']) {
    const trustedDocuments = new Map([
      ['first', '{ greeting }'],
      ['mixed', 'query Read { greeting } ' + kind + ' Missing { greeting }'],
    ]);
    expect(() => createRunner({ schema, trustedDocuments })).toThrow(
      'The schema has no ' + kind + ' root.',
    );
  }
  expect(() =>
    createRunner({
      schema,
      trustedDocuments: new Map([['fragment', 'fragment F on Query { greeting }']]),
    }),
  ).toThrow(/at least one operation/);
});

test('trusted requests retain method, coercion and incremental execution behavior', async () => {
  const sources = new Map([
    ['write', 'mutation { write }'],
    ['echo', 'query Echo($text: String!) { echo(text: $text) }'],
    ['defer', '{ ... @defer(label: "later") { greeting } }'],
  ]);
  const root = { greeting: 'Hello', write: 'Saved', echo: ({ text }: { text: string }) => text };
  expect(() => createRunner({ schema, root, trustedDocuments: sources })).toThrow(
    /Unknown directive @defer/,
  );
  const runner = createRunner({
    schema: withIncrementalDirectives(schema),
    root,
    trustedDocuments: sources,
  });
  const runFetch = createFetchHandler(runner);
  expect(
    (
      await runFetch(
        new Request(endpoint + '?documentId=write', {
          headers: { 'GraphQL-Require-Preflight': '1' },
        }),
      )
    ).status,
  ).toBe(405);
  expect(await result(runner, { documentId: 'write' })).toEqual([
    200,
    { data: { write: 'Saved' } },
  ]);
  expect((await result(runner, { documentId: 'echo' }))[0]).toBe(422);
  expect(await result(runner, { documentId: 'defer' })).toEqual([
    200,
    { data: { greeting: 'Hello' } },
  ]);
});

test('registers additional rules once per required profile and never replays a trusted pass', async () => {
  const rule = vi.fn(() => ({}));
  const active = withIncrementalDirectives(schema);
  const source = 'query A { greeting } subscription S { greeting } query B { greeting }';
  const runner = createRunner({
    schema: active,
    additionalRules: [rule],
    trustedDocuments: new Map([['both', source]]),
  });
  expect(rule).toHaveBeenCalledTimes(2);
  for (const operationName of ['A', 'B']) {
    expect((await result(runner, { documentId: 'both', operationName }))[0]).toBe(200);
  }
  expect(rule).toHaveBeenCalledTimes(2);
  expect(() =>
    createRunner({
      schema,
      additionalRules: [rule],
      trustedDocuments: new Map([['bad', '{ missing }']]),
    }),
  ).toThrow(/Invalid trusted document/);
  expect(rule).toHaveBeenCalledTimes(3);
});

test('trusted subscriptions are registered under the ordinary profile and stream normally', async () => {
  const run = createFetchHandler(
    createRunner({
      schema: withIncrementalDirectives(schema),
      trustedDocuments: new Map([['sub', 'subscription { greeting }']]),
      subscribeResolvers: {
        'Subscription.greeting': async function* () {
          yield { greeting: 'Hello' };
        },
      },
    }),
  );
  const response = await run(post({ documentId: 'sub' }, 'text/event-stream'));
  expect(await response.text()).toBe(
    'event: next\ndata: {"data":{"greeting":"Hello"}}\n\nevent: complete\ndata:\n\n',
  );
});

test.each(['single', 'batch'])(
  'aborting a decoded %s detaches it from pending registration',
  async shape => {
    const digest = deferredPromise<ArrayBuffer>();
    const spy = vi.spyOn(crypto.subtle, 'digest').mockReturnValueOnce(digest.promise);
    const documentId = 'sha256:' + '0'.repeat(64);
    const createContext = vi.fn();
    try {
      const runner = createRunner({
        schema,
        trustedDocuments: new Map([[documentId, '{ greeting }']]),
        batching: { maxOperations: 1 },
        createContext,
      });
      const controller = new AbortController();
      const reason = new Error('caller stopped');
      controller.signal.addEventListener('abort', event => event.stopImmediatePropagation());
      const body = shape === 'batch' ? [{ documentId }] : { documentId };
      const result = runner.run(body, { signal: controller.signal });
      controller.abort(reason);
      const cancelled = result.catch(error => error);
      await new Promise(resolve => setTimeout(resolve, 0));
      expect(await Promise.race([cancelled, 'pending'])).toBe(reason);
      await expect(runner.run(body, { signal: controller.signal })).rejects.toBe(reason);
      const failure = new Error('registry failed');
      digest.reject(failure);
      await expect(runner.ready).rejects.toBe(failure);
      expect(createContext).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  },
);

test('a cancelled Fetch request stops waiting while another request finishes registration', async () => {
  const digest = deferredPromise<ArrayBuffer>();
  const spy = vi.spyOn(crypto.subtle, 'digest').mockReturnValueOnce(digest.promise);
  const dependent = vi.spyOn(AbortSignal, 'any');
  const documentId = 'sha256:' + '0'.repeat(64);
  const createContext = vi.fn();
  try {
    const runner = createRunner({
      schema,
      root: { greeting: 'hello' },
      trustedDocuments: new Map([[documentId, '{ greeting }']]),
      createContext,
    });
    const fetch = createFetchHandler(runner);
    const survivorSignal = new AbortController().signal;
    const survivor = runner.run({ documentId }, { signal: survivorSignal });
    const watcher = dependent.mock.results.at(-1)!.value as AbortSignal;
    const removed = vi.spyOn(watcher, 'removeEventListener');
    const controller = new AbortController();
    const request = new Request(post({ documentId }), { signal: controller.signal });
    request.signal.addEventListener('abort', event => event.stopImmediatePropagation());
    const response = fetch(request);
    await vi.waitFor(() =>
      expect(dependent.mock.calls.some(([sources]) => sources[0] === request.signal)).toBe(true),
    );
    controller.abort(new BatchRequestError('member', 'private'));
    const failure = await response;
    expect(failure.status).toBe(500);
    expect(await failure.text()).not.toContain('private');
    expect(createContext).not.toHaveBeenCalled();
    digest.resolve(new ArrayBuffer(32));
    await runner.ready;
    expect((await survivor).result.data).toEqual({ greeting: 'hello' });
    expect(removed).toHaveBeenCalledWith('abort', expect.any(Function));
    expect(createContext).toHaveBeenCalledOnce();
  } finally {
    dependent.mockRestore();
    spy.mockRestore();
  }
});
