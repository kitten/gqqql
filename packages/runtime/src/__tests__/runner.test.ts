import { buildTestSchema } from '../../../../verification/helpers/schema';
// @ref LLP 0016#decoded-operations
import { responseErrorCause } from '@gqqql/errors';
import { AsyncLocalStorage } from 'node:async_hooks';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { withIncrementalDirectives } from '@gqqql/schema/internal';
import type { ValidationRule } from '@gqqql/validation';
import { expect, test, vi } from 'vitest';
import { createRunner, markSafeError, type RunnerOptions } from '../runner';
import { createNodeHandler } from '../node';

type Formatter<Context> = NonNullable<RunnerOptions<Context>['formatResult']>;

const schema = buildTestSchema(`
  type Query { echo(text: String!): String!, failure: String }
  type Mutation { change: Int }
  type Subscription { changes: Int }
`);

test('labels decoded outcomes and passes the original resolver error to formatting', async () => {
  const failure = new Error('private error');
  const host = { context: { prefix: 'Hello ', requestId: 'example' } };
  const format = vi.fn<Formatter<typeof host.context>>(({ result }, actual) => {
    expect(actual).toBe(host);
    const error = result.errors?.[0];
    if (!error || responseErrorCause(error) !== failure) return result;
    return {
      ...result,
      errors: [markSafeError({ message: actual.context!.requestId, path: error.path })],
    };
  });
  const { runOperation: run } = createRunner({
    schema,
    context: () => host.context,
    resolvers: {
      'Query.echo': (_, args, context) => context.prefix + args.text,
      'Query.failure': () => {
        throw failure;
      },
      'Mutation.change': () => 1,
    },
    formatResult: format,
  });
  const query = 'query Echo($text: String!) { echo(text: $text) failure }';
  expect(
    await run({ query, operationName: 'Echo', variables: { text: 'World' } }, host),
  ).toMatchObject({
    phase: 'execution',
    operation: { name: 'Echo' },
    result: {
      data: { echo: 'Hello World', failure: null },
      errors: [{ message: 'example', path: ['failure'] }],
    },
  });
  for (const [input, phase] of [
    [[{ query }], 'request'],
    [{ query: '{' }, 'parse'],
    [{ query, operationName: 'Missing' }, 'operation'],
    [{ query: '{ absent }' }, 'validation'],
    [{ query }, 'input'],
    [{ query: 'subscription { changes }' }, 'operation'],
  ] as const) {
    // @ts-expect-error
    expect(await run(input, host)).toMatchObject({
      phase,
      result: { errors: [expect.any(Object)] },
    });
  }
  expect(await run({ query: 'mutation { change }' }, host)).toMatchObject({
    phase: 'execution',
    result: { data: { change: 1 } },
  });
  expect(format).toHaveBeenCalledTimes(8);
});

test('reports the selected definition synchronously in each concurrent host scope', async () => {
  const scope = new AsyncLocalStorage<string>();
  const observed: unknown[] = [];
  const { runOperation } = createRunner({
    schema,
    onOperation(operation) {
      observed.push([scope.getStore(), operation]);
    },
    resolvers: {
      'Query.echo': async (_, args) => args.text,
      'Mutation.change': () => 1,
    },
  });
  const query = 'query Read($text: String!) { echo(text: $text) } mutation Write { change }';
  const read = scope.run('first', () =>
    runOperation({ query, operationName: 'Read', variables: { text: 'private' } }, {}),
  );
  const write = scope.run('second', () => runOperation({ query, operationName: 'Write' }, {}));
  expect(observed).toStrictEqual([
    ['first', { name: 'Read', kind: 'query' }],
    ['second', { name: 'Write', kind: 'mutation' }],
  ]);
  expect((await write).result).toEqual({ data: { change: 1 } });
  expect((await read).result).toEqual({ data: { echo: 'private' } });
  expect(observed).toHaveLength(2);
});

test('runs additional checks on invalid documents and retries rejections', async () => {
  const policy = vi.fn<ValidationRule>(context => {
    context.report('Request rejected by this policy.');
    return {};
  });
  const context = undefined;
  const rules = [policy];
  const resolvers = { 'Query.echo': () => 'ok' };
  const { runOperation: restricted } = createRunner({ schema, resolvers, additionalRules: rules });
  const { runOperation: ordinary } = createRunner({ schema, resolvers });
  const query = { query: '{ echo(text: "x") }' };
  expect(await restricted({ query: '{ absent }' }, { context })).toMatchObject({
    phase: 'validation',
  });
  expect(policy).toHaveBeenCalledOnce();
  for (let i = 0; i < 2; i++) {
    expect(await restricted(query, { context })).toMatchObject({
      phase: 'validation',
      result: { errors: [{ message: 'Request rejected by this policy.' }] },
    });
    expect(await ordinary(query, { context })).toMatchObject({
      phase: 'execution',
      result: { data: { echo: 'ok' } },
    });
  }
  expect(policy).toHaveBeenCalledTimes(3);
});

test('visits invalid fields with their paths and owners and keeps successful checks across selection changes', async () => {
  const visits: unknown[] = [];
  const inspect = vi.fn<ValidationRule>(context => ({
    enter(node, info) {
      if ('name' in node && (node.name === 'failure' || node.name === 'absent')) {
        visits.push([context.frame.owner, ...info.path]);
      }
      return 0;
    },
  }));
  const { runOperation } = createRunner({ schema, additionalRules: [inspect] });
  const host = { context: undefined };
  for (let n = 0; n < 2; n++) {
    expect((await runOperation({ query: '{ absent }' }, host)).phase).toBe('validation');
  }
  const query = 'query A { failure } query B { failure }';
  for (const operationName of ['A', 'B', 'A']) {
    expect((await runOperation({ query, operationName }, host)).phase).toBe('execution');
  }
  expect(inspect).toHaveBeenCalledTimes(2);
  expect(visits).toEqual([
    [undefined, 'definitions', 0, 'selectionSet', 'selections', 0],
    ['Query.failure', 'definitions', 0, 'selectionSet', 'selections', 0],
    ['Query.failure', 'definitions', 1, 'selectionSet', 'selections', 0],
  ]);
});

test('reuses the first parse of exact source in the shared FIFO without refreshing its insertion position', async () => {
  const rule = vi.fn<ValidationRule>(() => ({}));
  const run = createRunner({ schema, additionalRules: [rule] });
  const host = { context: undefined };
  const first = { query: '{ failure }' };
  const request = () =>
    new Request('http://localhost/graphql?' + new URLSearchParams(first), {
      headers: { 'GraphQL-Require-Preflight': '1' },
    });

  await run.runOperation(first, host);
  const firstDocument = rule.mock.calls[0][0].document;
  for (let index = 0; index < 255; index++) {
    await run.runOperation({ query: 'query Case' + index + ' { failure }' }, host);
  }
  expect((await run.runOperation({ query: '{' }, host)).phase).toBe('parse');
  expect((await run(request())).status).toBe(200);
  expect(rule).toHaveBeenCalledTimes(256);
  expect(Object.isFrozen(firstDocument.definitions[0])).toBe(
    process.env.NODE_ENV === 'development',
  );

  const differentText = { query: '  { failure }' };
  await run.runOperation(differentText, host);
  expect(rule.mock.lastCall?.[0].document).not.toBe(firstDocument);
  expect((await run(request())).status).toBe(200);
  expect(rule.mock.lastCall?.[0].document).not.toBe(firstDocument);
});

test('evicts the oldest source through repeated full FIFO turnovers', async () => {
  const { runOperation } = createRunner({ schema });
  const host = { context: undefined };
  const source = (index: number) => ({ query: 'query Case' + index + ' { failure }' });
  for (let block = 0; block < 5; block++) {
    const start = block * 1024;
    const first = source(start);
    const firstDocument = (await runOperation(first, host)).operation;
    for (let index = 1; index < 256; index++) await runOperation(source(start + index), host);
    expect((await runOperation(first, host)).operation).toBe(firstDocument);
    await runOperation(source(start + 256), host);
    expect((await runOperation(first, host)).operation).not.toBe(firstDocument);
  }
});

test('propagates a host abort signal and lets formatter failures reject', async () => {
  const controller = new AbortController();
  controller.abort();
  const resolve = vi.fn();
  const { runOperation: run } = createRunner({ schema, resolvers: { 'Query.failure': resolve } });
  const input = { query: '{ failure }' };
  expect(await run(input, { context: undefined, signal: controller.signal })).toMatchObject({
    phase: 'execution',
    result: { data: null, errors: [{ message: 'Execution was aborted.' }] },
  });
  expect(resolve).not.toHaveBeenCalled();
  const formatResult = vi.fn(() => {
    throw new Error('formatter failed');
  });
  const { runOperation: formatting } = createRunner({ schema, formatResult });
  await expect(formatting({ query: '{' }, { context: undefined })).rejects.toThrow(
    'formatter failed',
  );
  expect(formatResult).toHaveBeenCalledTimes(1);
});

test('returns one completed result for an incremental query on an enabled schema', async () => {
  const schema = withIncrementalDirectives(buildTestSchema('type Query { values: [Int!]! }'));
  const { runOperation: run } = createRunner({ schema, root: { values: [1, 2] } });
  expect(
    await run({ query: '{ values @stream(initialCount: 1) }' }, { context: undefined }),
  ).toMatchObject({
    phase: 'execution',
    result: { data: { values: [1, 2] } },
  });
});

test('shares validation policy and formats decoded, Fetch, and native Node results', async () => {
  const context = { requestId: 'masked' };
  const failure = new Error('private message');
  const rule = vi.fn<ValidationRule>(context => ({
    enter(node) {
      if ('name' in node && node.name === 'Denied') context.report('private policy');
      return 0;
    },
  }));
  const createContext = vi.fn(() => context);
  const onOperation = vi.fn();
  const formatResult = vi.fn<Formatter<typeof context>>((outcome, host) => {
    expect(host.context).toBe(context);
    expect(host.signal).toBeInstanceOf(AbortSignal);
    const { phase, operation, result } = outcome;
    if (phase === 'execution') {
      expect(responseErrorCause(result.errors![0])).toBe(failure);
      expect(operation?.name).toBe('Broken');
    }
    if (phase === 'validation') expect(['Denied', null]).toContain(operation?.name);
    if (!result.errors) return result;
    return {
      ...result,
      errors: result.errors.map(error =>
        markSafeError({ message: host.context!.requestId, path: error.path }),
      ),
    };
  });
  const run = createRunner({
    schema,
    context: createContext,
    onOperation,
    resolvers: {
      'Query.failure': () => {
        throw failure;
      },
    },
    additionalRules: [rule],
    formatResult,
  });

  const server = createServer(createNodeHandler(run)).listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Expected a TCP address');
    const endpoint = 'http://127.0.0.1:' + address.port + '/graphql';
    const headers = { 'Content-Type': 'application/json' };
    const signal = new AbortController().signal;
    for (const [parsedBody, status, phase] of [
      [{ query: 'query Broken { failure }' }, 294, 'execution'],
      [{ query: 'query Denied { failure }' }, 422, 'validation'],
      [{ query: '{' }, 400, 'parse'],
      [{ query: 'query Broken { failure }', operationName: 'Missing' }, 422, 'operation'],
      [{ query: '{ echo }' }, 422, 'validation'],
      [{ query: 'query ($x: String!) { echo(text: $x) }' }, 422, 'input'],
      [[], 422, 'request'],
    ] as const) {
      // @ts-expect-error
      const decoded = await run.runOperation(parsedBody, { context, signal });
      expect(decoded.phase).toBe(phase);
      const init = { method: 'POST', headers, body: JSON.stringify(parsedBody) };
      const local = await run(new Request(endpoint, init));
      const remote = await fetch(endpoint, init);
      const expected = JSON.parse(JSON.stringify(decoded.result));
      expect(local.status).toBe(status);
      expect(remote.status).toBe(status);
      expect(await local.json()).toEqual(expected);
      expect(await remote.json()).toEqual(expected);
      expect(expected.errors[0].message).toBe('masked');
      if (phase === 'execution' || phase === 'input') {
        const name = phase === 'execution' ? 'Broken' : null;
        expect(onOperation.mock.calls).toStrictEqual(Array(3).fill([{ name, kind: 'query' }]));
      } else {
        expect(onOperation).not.toHaveBeenCalled();
      }
      onOperation.mockClear();
    }
    expect(rule).toHaveBeenCalledTimes(6);
    expect(createContext).toHaveBeenCalledTimes(14);
    expect(formatResult).toHaveBeenCalledTimes(21);
  } finally {
    const closed = new Promise<void>((resolve, reject) =>
      server.close(error => (error ? reject(error) : resolve())),
    );
    server.closeAllConnections();
    await closed;
  }
});

test('enforces trusted-document admission and policy for decoded requests', async () => {
  const query = '{ failure }';
  const trustedDocuments = new Map([['allowed', query]]);
  const run = createRunner({ schema, trustedDocuments, root: { failure: 'ok' } });
  const host = { context: undefined };
  expect(await run.runOperation({ documentId: 'allowed' }, host)).toMatchObject({
    result: { data: { failure: 'ok' } },
  });
  for (const body of [{ query }, { documentId: 'unknown' }, { documentId: 'allowed', query }]) {
    // @ts-expect-error
    expect(await run.runOperation(body, host)).toMatchObject({
      phase: 'request',
      result: { errors: [expect.any(Object)] },
    });
  }
  expect(() =>
    createRunner({
      schema,
      trustedDocuments,
      additionalRules: [
        context => {
          context.report('Registration policy');
          return {};
        },
      ],
    }),
  ).toThrow('Registration policy');
});

test('formats subscription events and later incremental errors', async () => {
  const schema = withIncrementalDirectives(
    buildTestSchema(`
    type Query { greeting: String!, detail: Detail }
    type Detail { value: String }
    type Subscription { changes: String }
  `),
  );
  const run = createRunner({
    schema,
    root: { greeting: 'hi', detail: {} },
    resolvers: {
      'Detail.value': () => {
        throw new Error('private deferred error');
      },
      'Subscription.changes': () => {
        throw new Error('private event error');
      },
    },
    subscribeResolvers: {
      'Subscription.changes': async function* () {
        yield null;
        throw new Error('private source error');
      },
    },
    formatResult: ({ result }) =>
      result.errors
        ? {
            ...result,
            errors: result.errors.map(error =>
              markSafeError({ message: 'masked', path: error.path }),
            ),
          }
        : result,
  });
  function request(query: string) {
    const url = 'http://localhost/graphql?' + new URLSearchParams({ query });
    return run(
      new Request(url, {
        headers: { Accept: 'text/event-stream', 'GraphQL-Require-Preflight': '1' },
      }),
    );
  }
  const subscription = await (await request('subscription { changes }')).text();
  expect(subscription.match(/"message":"masked"/g)).toHaveLength(2);
  expect(subscription).not.toMatch(/private|source failed/);

  const incremental = await (await request('{ greeting detail { ... @defer { value } } }')).text();
  expect(incremental).toContain('"incremental"');
  expect(incremental).toContain('"message":"masked"');
  expect(incremental).not.toContain('private');
});

test('closes incremental work when formatting replaces the initial result with a request error', async () => {
  const schema = withIncrementalDirectives(
    buildTestSchema(`
    type Query { values: [Int!]! }
  `),
  );
  const close = vi.fn();
  const values = {
    *[Symbol.iterator]() {
      try {
        yield 1;
        yield 2;
      } finally {
        close();
      }
    },
  };
  const run = createRunner({
    schema,
    root: { values },
    formatResult: () => ({ errors: [markSafeError({ message: 'Replaced' })] }),
  });
  const response = await run(
    new Request(
      'http://localhost/graphql?' +
        new URLSearchParams({ query: '{ values @stream(initialCount: 1) }' }),
      { headers: { Accept: 'multipart/mixed', 'GraphQL-Require-Preflight': '1' } },
    ),
  );
  expect(response.status).toBe(422);
  const body = await response.text();
  expect(body).toContain('{"errors":[{"message":"Replaced"}]}');
  expect(body).not.toContain('"pending"');
  expect(close).toHaveBeenCalledOnce();
});

test.each([2, 20])('masks only new unmarked errors in a reordered list of %i', async count => {
  const query = '{ ' + Array.from({ length: count }, (_, i) => 'missing' + i).join(' ') + ' }';
  const replacement = { message: 'private', path: ['field'] };
  const run = createRunner({
    schema,
    formatResult({ result }) {
      const errors = result.errors!;
      expect(errors).toHaveLength(count);
      return {
        errors: [
          errors.at(-1)!,
          errors[0],
          errors[0],
          replacement,
          markSafeError({ message: 'safe' }),
        ],
      };
    },
  });
  const {
    result: { errors },
  } = await run.runOperation({ query }, { context: undefined });
  expect(errors?.map(error => error.message)).toEqual([
    expect.stringContaining('missing' + (count - 1)),
    expect.stringContaining('missing0'),
    expect.stringContaining('missing0'),
    'Invalid GraphQL input.',
    'safe',
  ]);
  expect(errors![3].path).toEqual(['field']);
  expect(responseErrorCause(errors![3])).toBe(replacement);
});
