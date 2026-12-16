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
  const run = createRunner({
    schema,
    context() {
      throw markSafeError(cause, { code: 'SIGN_IN' });
    },
  });
  const response = await run(post('{ one }'));
  expect(response.status).toBe(422);
  expect(await response.json()).toEqual({
    errors: [{ message: 'Sign in.', extensions: { code: 'SIGN_IN' } }],
  });
});

test.each(['{ one }', '{ unknown }', '{'])(
  'formats a rejected context once for %s',
  async query => {
    const cause = new Error('private');
    const context = vi.fn(async () => {
      throw cause;
    });
    const run = createRunner({
      schema,
      context,
      formatResult({ phase, result }, host) {
        expect(phase).toBe('request');
        expect(host.context).toBeUndefined();
        expect(responseErrorCause(result.errors![0])).toBe(cause);
        return { errors: [markSafeError({ message: 'Sign in.' }, { code: 'SIGN_IN' })] };
      },
    });
    const response = await run(post(query));
    expect(await response.json()).toEqual({
      errors: [{ message: 'Sign in.', extensions: { code: 'SIGN_IN' } }],
    });
    expect(context).toHaveBeenCalledOnce();
  },
);

test('masks a context error cloned by the formatter without a fresh safe mark', async () => {
  const run = createRunner({
    schema,
    context() {
      throw markSafeError(new Error('Sign in.'));
    },
    formatResult: ({ result }) => ({ errors: [{ ...result.errors![0] }] }),
  });
  const response = await run(post('{ one }'));
  expect(await response.json()).toMatchObject({ errors: [{ message: 'Internal server error.' }] });
});

test.each(['{', '{ unknown }'])(
  'keeps a marked abort reason out of early error formatting for %s',
  async query => {
    const reason = markSafeError(new Error('private'), { code: 'PRIVATE' });
    const controller = new AbortController();
    const formatResult = vi.fn(({ result }: OperationResult) => result);
    const run = createRunner({
      schema,
      formatResult,
      async context(request) {
        controller.abort(reason);
        request.signal.throwIfAborted();
      },
    });
    const response = await run(post(query, controller.signal));
    expect(await response.text()).toBe('Unable to produce a GraphQL response.');
    expect(response.status).toBe(500);
    expect(formatResult).not.toHaveBeenCalled();
  },
);

test.each([deadlineExceeded, new HostCallbackFailure(new Error('private'))])(
  'keeps internal failures out of early error formatting %#',
  async cause => {
    const formatResult = vi.fn(({ result }: OperationResult) => result);
    const run = createRunner({
      schema,
      formatResult,
      context() {
        throw cause;
      },
    });
    const response = await run(post('{ unknown }'));
    expect(response.status).toBe(500);
    expect(formatResult).not.toHaveBeenCalled();
  },
);

test('retains a marked abort reason for the host without disclosing it', async () => {
  const reason = markSafeError(new Error('private'), { code: 'PRIVATE' });
  const { runOperation } = createRunner({ schema, formatResult: ({ result }) => result });
  const { result } = await runOperation(
    { query: '{ one }' },
    { context: undefined, signal: AbortSignal.abort(reason) },
  );
  expect(result.errors).toEqual([{ message: 'Execution was aborted.' }]);
  expect(responseErrorCause(result.errors![0])).toBe(reason);
});
