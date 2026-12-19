import { createFetchHandler } from '@gqqql/runtime/fetch';
// @ref LLP 0016#decoded-operations
import { responseErrorCause } from '@gqqql/errors';
import { deadlineExceeded } from '@gqqql/execution/internal';
import { expect, test, vi } from 'vitest';
import { buildTestSchema } from '../../../../verification/helpers/schema';
import { HostCallbackFailure } from '../operation';
import { createRunner, markSafeError, type OperationResult } from '../runner';

const schema = buildTestSchema('type Query { one: Int }');
function post(query: string, signal?: AbortSignal) {
  return new Request('https://example.test/graphql', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query }),
    signal,
  });
}

test('discloses only the extensions selected for a marked context exception', async () => {
  const cause = Object.freeze(
    Object.assign(new Error('Sign in.'), { extensions: { secret: 'private' } }),
  );
  const run = createFetchHandler(
    createRunner({
      schema,
      createContext() {
        throw markSafeError(cause, { code: 'SIGN_IN' });
      },
    }),
  );
  const response = await run(post('{ one }'));
  expect(response.status).toBe(422);
  expect(await response.json()).toEqual({
    errors: [{ message: 'Sign in.', extensions: { code: 'SIGN_IN' } }],
  });
});

test('formats a rejected context once', async () => {
  const cause = new Error('private');
  const context = vi.fn(async () => {
    throw cause;
  });
  const run = createFetchHandler(
    createRunner({
      schema,
      createContext: context,
      formatResult({ phase, result }, host) {
        expect(phase).toBe('request');
        expect(host.context).toBeUndefined();
        expect(responseErrorCause(result.errors![0])).toBe(cause);
        return { errors: [markSafeError({ message: 'Sign in.' }, { code: 'SIGN_IN' })] };
      },
    }),
  );
  const response = await run(post('{ one }'));
  expect(await response.json()).toEqual({
    errors: [{ message: 'Sign in.', extensions: { code: 'SIGN_IN' } }],
  });
  expect(context).toHaveBeenCalledOnce();
});

test('masks a context error cloned by the formatter without a fresh safe mark', async () => {
  const run = createFetchHandler(
    createRunner({
      schema,
      createContext() {
        throw markSafeError(new Error('Sign in.'));
      },
      formatResult: ({ result }) => ({ errors: [{ ...result.errors![0] }] }),
    }),
  );
  const response = await run(post('{ one }'));
  expect(await response.json()).toMatchObject({ errors: [{ message: 'Internal server error.' }] });
});

test('keeps a marked abort reason out of context error formatting', async () => {
  const reason = markSafeError(new Error('private'), { code: 'PRIVATE' });
  const controller = new AbortController();
  const formatResult = vi.fn(({ result }: OperationResult) => result);
  const run = createFetchHandler(
    createRunner({
      schema,
      formatResult,
      async createContext(request) {
        controller.abort(reason);
        request.signal.throwIfAborted();
      },
    }),
  );
  const response = await run(post('{ one }', controller.signal));
  expect(await response.text()).toBe('Unable to produce a GraphQL response.');
  expect(response.status).toBe(500);
  expect(formatResult).not.toHaveBeenCalled();
});

test.each([deadlineExceeded, new HostCallbackFailure(new Error('private'))])(
  'keeps internal failures out of context error formatting %#',
  async cause => {
    const formatResult = vi.fn(({ result }: OperationResult) => result);
    const run = createFetchHandler(
      createRunner({
        schema,
        formatResult,
        createContext() {
          throw cause;
        },
      }),
    );
    const response = await run(post('{ one }'));
    expect(response.status).toBe(cause === deadlineExceeded ? 408 : 500);
    expect(formatResult).not.toHaveBeenCalled();
  },
);

test('retains a marked abort reason for the host without disclosing it', async () => {
  const reason = markSafeError(new Error('private'), { code: 'PRIVATE' });
  const { run } = createRunner({ schema, formatResult: ({ result }) => result });
  const { result } = await run({ query: '{ one }' }, { signal: AbortSignal.abort(reason) });
  expect(result.errors).toEqual([{ message: 'Execution was aborted.' }]);
  expect(responseErrorCause(result.errors![0])).toBe(reason);
});

test('cancels an unresolved Fetch context when the request ends', async () => {
  const controller = new AbortController();
  const createContext = vi.fn(() => {
    controller.abort(new Error('private'));
    return new Promise(() => {});
  });
  const run = createFetchHandler(createRunner({ schema, createContext }));
  const response = await run(post('{ one }', controller.signal));
  expect(response.status).toBe(500);
  expect(await response.text()).not.toContain('private');
  expect(createContext).toHaveBeenCalledOnce();
});

test('decoded context creates an isolated signal only on first access', async () => {
  const createContext = vi.fn();
  const runner = createRunner({ schema, root: { one: 1 }, createContext });
  const controller = vi.spyOn(AbortController.prototype, 'signal', 'get');
  try {
    await Promise.all([runner.run({ query: '{one}' }), runner.run({ query: '{one}' })]);
    expect(controller).not.toHaveBeenCalled();
    const [[first], [second]] = createContext.mock.calls;
    expect(first.signal).toBeInstanceOf(AbortSignal);
    expect(first.signal).toBe(first.signal);
    expect(controller).toHaveBeenCalledOnce();
    expect(first.signal).not.toBe(second.signal);
    expect(controller).toHaveBeenCalledTimes(2);
  } finally {
    controller.mockRestore();
  }
});
