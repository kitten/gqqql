import { createFetchHandler } from '@gqqql/runtime/fetch';
// @ref LLP 0016#decoded-operations
import { once } from 'node:events';
import { createServer } from 'node:http';
import { formatError, responseErrorCause } from '@gqqql/errors';
import { expect, test, vi } from 'vitest';
import { createGraphQL } from '../index';
import { createNodeHandler } from '../node';
import { createRunner, markSafeError, type RunnerOptions } from '../runner';

const graphql = createGraphQL({ features: { incrementalDelivery: true } });
const schema = graphql.schemaFromSDL(`
  scalar Token
  type Query { ok: Int rows: [Row] fail(token: Token): Int required: [Row!] }
  type Row { value: Int! }
  type Subscription { tick: Int }
  type Mutation { write: Int }
`);
const endpoint = 'http://example.test/graphql';
const masked = { message: 'Internal server error.', extensions: { code: 'INTERNAL_SERVER_ERROR' } };

function post(body: unknown, accept = 'application/graphql-response+json') {
  return new Request(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept },
    body: JSON.stringify(body),
  });
}

test('maps errors in response order, retaining each cause independently of disclosure', async () => {
  const first = markSafeError(new Error('Approved'), { code: 'APPROVED' });
  const second = new Error('private');
  const third = markSafeError(new Error('Do not inherit'));
  const fourth = new Error('other');
  const replacementCause = markSafeError(new Error('private replacement cause'));
  const shared = markSafeError(
    Object.freeze(
      formatError({ message: 'Retry', extensions: { secret: true }, cause: replacementCause }),
    ),
    { code: 'RETRY' },
  );
  const unmarked = formatError({ message: 'private', cause: replacementCause });
  const context = { id: 1 };
  const signal = new AbortController().signal;
  const seen: unknown[] = [];
  const runner = graphql.createRunner({
    schema,
    createContext: () => context,
    root: { ok: 1, rows: [first, second, third, fourth] },
    resolvers: {
      'Row.value': row => {
        throw row;
      },
    },
    formatError(error, info) {
      expect(info.context).toBe(context);
      expect(info.signal).toBe(signal);
      expect(info.operation?.name).toBe('Read');
      expect(info.phase).toBe('execution');
      expect(info.cause).toBe(responseErrorCause(error));
      seen.push(info.cause);
      if (info.cause === first) return error;
      if (info.cause === third) return unmarked;
      return shared;
    },
  });
  const { result } = await runner.run(
    { query: 'query Read { ok items: rows { n: value } }' },
    { signal },
  );
  expect(seen).toEqual([first, second, third, fourth]);
  expect(result).toEqual({
    data: { ok: 1, items: [null, null, null, null] },
    errors: [
      { message: 'Approved', extensions: { code: 'APPROVED' }, path: ['items', 0, 'n'] },
      { message: 'Retry', extensions: { code: 'RETRY' }, path: ['items', 1, 'n'] },
      { ...masked, path: ['items', 2, 'n'] },
      { message: 'Retry', extensions: { code: 'RETRY' }, path: ['items', 3, 'n'] },
    ],
  });
  result.errors!.forEach((error, index) => expect(responseErrorCause(error)).toBe(seen[index]));
  expect(responseErrorCause(shared)).toBe(replacementCause);
  expect(responseErrorCause(unmarked)).toBe(replacementCause);
  expect(JSON.stringify(result)).not.toMatch(/private|secret|inherit|cause/);
});

test('retains omitted syntax locations and respects explicit placement without masking', async () => {
  const cause = new Error('private');
  const replacement = Object.freeze({ message: 'Syntax', cause });
  const runner = createRunner({
    schema,
    security: { maskErrors: false },
    root: {
      fail() {
        throw cause;
      },
    },
    formatError(_error, { phase }) {
      return phase === 'parse' ? replacement : { message: 'Field', path: [], locations: [] };
    },
  });
  expect((await runner.run({ query: '{' })).result.errors).toEqual([
    { message: 'Syntax', locations: [{ line: 1, column: 2 }] },
  ]);
  const { result } = await runner.run({ query: '{ fail }' });
  expect(result.errors).toEqual([{ message: 'Field', path: [], locations: [] }]);
  expect(responseErrorCause(result.errors![0])).toBe(cause);
});

test('masks fresh validation and input errors, including those carrying a marked private cause', async () => {
  const cause = new Error('private');
  const replacementCause = markSafeError(new Error('private replacement'));
  function reject() {
    throw cause;
  }
  const runner = createRunner({
    schema,
    scalars: new Map([['Token', { coerceLiteral: reject, coerceInput: reject }]]),
    formatError(_error, info) {
      expect(info.cause).toBe(cause);
      return formatError({ message: 'private', cause: replacementCause });
    },
  });
  for (const [phase, query] of [
    ['validation', '{ fail(token: "x") }'],
    ['input', 'query($t: Token) { fail(token: $t) }'],
  ]) {
    const outcome = await runner.run({ query, variables: { t: 'x' } });
    expect(outcome.phase).toBe(phase);
    expect(outcome.result.errors).toEqual([{ ...masked, message: 'Invalid GraphQL input.' }]);
    expect(responseErrorCause(outcome.result.errors![0])).toBe(cause);
  }
});

test('a marked private cause on a new response error cannot authorize it', async () => {
  const cause = markSafeError(new Error('private'));
  const replacement = formatError({ message: 'replacement', cause });
  const runner = createRunner({ schema, formatError: () => replacement });
  const { result } = await runner.run({ query: '{ missing }' });
  expect(result.errors).toEqual([{ ...masked, message: 'Invalid GraphQL input.' }]);
  expect(responseErrorCause(result.errors![0])).toBe(cause);
});

test('formats a rejected context once without exposing an abort reason', async () => {
  const cause = new Error('private');
  const controller = new AbortController();
  const reason = markSafeError(new Error('private abort'));
  const seen: unknown[] = [];
  const run = createFetchHandler(
    createRunner({
      schema,
      createContext(request) {
        if (seen.length) {
          controller.abort(reason);
          request.signal.throwIfAborted();
        }
        throw cause;
      },
      formatError(error, info) {
        seen.push(info);
        return error;
      },
    }),
  );
  const request = post({ query: '{ok}' });
  expect(await (await run(request)).json()).toEqual({ errors: [masked] });
  expect(seen).toEqual([
    expect.objectContaining({ cause, phase: 'request', signal: request.signal }),
  ]);
  const aborted = new Request(post({ query: '{ok}' }), { signal: controller.signal });
  aborted.headers.set('abort', 'true');
  const response = await run(aborted);
  expect(response.status).toBe(500);
  expect(await response.text()).not.toContain('private');
  expect(seen).toHaveLength(1);
});

test('keeps a marked abort reason private even if returned by identity', async () => {
  const reason = markSafeError(new Error('private'));
  const runner = createRunner({ schema, formatError: () => reason });
  const { result } = await runner.run({ query: '{ ok }' }, { signal: AbortSignal.abort(reason) });
  expect(result.errors).toEqual([{ message: 'Execution was aborted.' }]);
  expect(responseErrorCause(result.errors![0])).toBe(reason);
});

test('shares early errors and member context across Fetch and the direct Node adapter', async () => {
  const failure = new Error('private');
  const seen: unknown[] = [];
  const runner = createRunner({
    schema,
    batching: { maxOperations: 3 },
    createContext({ batchIndex: index }) {
      if (index === 2) throw failure;
      return index ?? -1;
    },
    formatError(error, info) {
      expect(info.signal).toBeInstanceOf(AbortSignal);
      seen.push([info.phase, info.operation?.name, info.context, info.cause]);
      return info.phase === 'validation' ? error : markSafeError({ message: info.phase });
    },
  });
  const server = createServer(createNodeHandler(runner, { batching: true })).listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Expected TCP address');
    for (const send of [
      createFetchHandler(runner, { batching: true }),
      (request: Request) => fetch('http://127.0.0.1:' + address.port, request),
    ]) {
      const one = await send(post({ query: 'query Invalid { unknown }' }));
      expect(one.status).toBe(422);
      expect(await one.text()).toContain('unknown');
      const batch = await send(
        post(
          [{ query: '{' }, { query: '{ ok }' }, { query: 'query Read { ok }' }],
          'application/json',
        ),
      );
      expect(batch.status).toBe(200);
      expect(await batch.json()).toEqual([
        { errors: [{ message: 'parse', locations: [{ line: 1, column: 2 }] }] },
        { data: { ok: null } },
        { errors: [{ message: 'request' }] },
      ]);
      expect(seen.splice(0)).toEqual([
        ['validation', 'Invalid', undefined, undefined],
        ['parse', undefined, undefined, undefined],
        ['request', 'Read', undefined, failure],
      ]);
    }
  } finally {
    server.close();
    server.closeAllConnections();
  }
});

test('skips successes and adapter rejections and treats formatter throws as host failures', async () => {
  const failure = new Error('private');
  const format = vi.fn<NonNullable<RunnerOptions['formatError']>>(() => {
    throw failure;
  });
  expect(() =>
    createRunner({ schema, formatError: format, formatResult: ({ result }) => result }),
  ).toThrow(/formatError.*formatResult/);
  const runner = createRunner({ schema, formatError: format });
  const runFetch = createFetchHandler(runner);
  expect((await runner.run({ query: '{ ok }' })).result.data).toEqual({ ok: null });
  expect((await runFetch(post({ query: '{ ok }' }))).status).toBe(200);
  expect((await runFetch(new Request(endpoint, { method: 'PUT' }))).status).toBe(405);
  expect((await runFetch(post({}, 'text/plain'))).status).toBe(406);
  expect((await runFetch(new Request(endpoint, { method: 'POST', body: 'text' }))).status).toBe(
    415,
  );
  const malformed = new Request(endpoint, {
    method: 'POST',
    body: '{',
    headers: { 'content-type': 'application/json' },
  });
  expect((await runFetch(malformed)).status).toBe(400);
  const mutation = new Request(endpoint + '?query=mutation%20%7Bwrite%7D', {
    headers: { 'GraphQL-Require-Preflight': '1' },
  });
  expect((await runFetch(mutation)).status).toBe(405);
  expect(format).not.toHaveBeenCalled();
  await expect(runner.run({ query: '{ unknown }' })).rejects.toBe(failure);
  const response = await runFetch(post({ query: '{ unknown }' }));
  expect(response.status).toBe(500);
  expect(await response.text()).not.toContain('private');
  expect(format).toHaveBeenCalledTimes(2);
});

test('keeps subscription and incremental errors in their original delivery slots', async () => {
  const metadata = { id: 'private' };
  const cause = new Error('private');
  const seen: unknown[] = [];
  function fail() {
    throw cause;
  }
  const run = createFetchHandler(
    createRunner<unknown, typeof metadata>({
      schema,
      root: { ok: 1, rows: [{}], required: [{}] },
      resolvers: { 'Query.fail': fail, 'Row.value': fail, 'Subscription.tick': fail },
      subscribeResolvers: {
        'Subscription.tick': async function* () {
          yield null;
          throw cause;
        },
      },
      formatError(error, info) {
        expect(info.metadata).toBe(metadata);
        expect(info.errorIndex).toBe(0);
        expect(info.errors).toEqual([error]);
        expect(info.cause).toBe(cause);
        expect(info.phase).toBe('execution');
        seen.push([info.operation?.name, error.path]);
        return markSafeError({ message: 'Retry' });
      },
    }),
  );
  const events = async (query: string) => {
    const response = await run(post({ query }, 'text/event-stream'), metadata);
    const text = await response.text();
    expect(text).not.toContain('private');
    return text
      .split('\n')
      .filter(line => line.startsWith('data: '))
      .map(line => JSON.parse(line.slice(6)));
  };
  expect(await events('subscription Watch { event: tick }')).toEqual([
    { data: { event: null }, errors: [{ message: 'Retry', path: ['event'] }] },
    { errors: [{ message: 'Retry' }] },
  ]);
  expect(seen.splice(0)).toEqual([
    ['Watch', ['event']],
    ['Watch', undefined],
  ]);
  const frames = await events(`query Read {
    ok now: fail ... @defer { later: fail }
    rows @stream(initialCount: 0) { value }
    required @stream(initialCount: 0) { value }
  }`);
  expect(frames[0]).toMatchObject({
    data: { ok: 1, now: null, rows: [], required: [] },
    errors: [{ message: 'Retry', path: ['now'] }],
    hasNext: true,
  });
  const id = (field?: string) =>
    frames[0].pending.find((entry: { path: string[] }) => entry.path[0] === field).id;
  expect(frames.flatMap(frame => frame.incremental ?? [])).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        id: id(),
        data: { later: null },
        errors: [{ message: 'Retry', path: ['later'] }],
      }),
      expect.objectContaining({
        id: id('rows'),
        subPath: [0],
        items: [null],
        errors: [{ message: 'Retry', path: ['rows', 0, 'value'] }],
      }),
    ]),
  );
  expect(frames.flatMap(frame => frame.completed ?? [])).toContainEqual({
    id: id('required'),
    errors: [{ message: 'Retry', path: ['required', 0, 'value'] }],
  });
  expect(frames.at(-1).hasNext).toBe(false);
  expect(seen).toHaveLength(4);
  expect(seen).toContainEqual(['Read', ['later']]);
});

// @ref LLP 0016#decoded-operations
test('skips only per-error formatting on successful decoded operations and batch members', async () => {
  const options = { schema, root: { ok: 1 }, batching: { maxOperations: 2 } };
  const formatError = vi.fn(() => ({ message: 'unexpected error' }));
  const errors = createRunner({ ...options, formatError });
  const whole = createRunner({ ...options, formatResult: () => ({ data: { ok: 2 } }) });
  const body = { query: '{ ok }' };
  for (const [runner, ok] of [
    [errors, 1],
    [whole, 2],
  ] as const) {
    const expected = { result: { data: { ok } } };
    expect(await runner.run(body)).toMatchObject(expected);
    expect(await runner.run([body, body])).toMatchObject([expected, expected]);
  }
  expect(formatError).not.toHaveBeenCalled();
});
